package com.pocketly.shared.sync

import com.pocketly.shared.data.fake.SeededRandom
import com.pocketly.shared.domain.CoreException
import com.pocketly.shared.domain.ErrorCode
import com.pocketly.shared.domain.NetworkMode
import com.pocketly.shared.domain.PriceBatch
import com.pocketly.shared.domain.PriceConnection
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.onTimeout
import kotlinx.coroutines.selects.select
import kotlin.concurrent.Volatile
import kotlin.time.TimeSource

/**
 * The two ends of a price stream (ADR-0019 §3–§6), mirroring packages/core-js/src/sync/priceSources.ts.
 * Both cut windows with the same [PriceStream]; they differ in where messages come from. kmpCore
 * runs both on Dispatchers.Default: parsing and batching stay off the JS thread (H2).
 */

/** What a socket reports; called on the transport's own threads. */
internal interface PriceSocketListener {
    fun onOpen()
    fun onMessage(text: String)
    /** Closed by the server, failed, or never opened. */
    fun onClosed()
}

internal fun interface PriceSocket {
    fun close()
}

/** The exchange's socket and HTTP (androidMain/jvmMain: OkHttp; iosMain: NSURLSession). */
internal interface PriceTransport {
    fun connect(url: String, listener: PriceSocketListener): PriceSocket

    /** GET [url] → body text. CoreException NETWORK_UNAVAILABLE, NETWORK_TIMEOUT (READ_TIMEOUT_MS) or SERVER_ERROR (non-2xx). */
    suspend fun get(url: String): String
}

internal expect fun platformPriceTransport(): PriceTransport

internal interface PriceEnv {
    /** FR-DEV-02: OFFLINE and ALWAYS_FAIL keep price connections down (ADR-0019 §5). */
    fun networkMode(): NetworkMode
}

private fun PriceEnv.isDown() = networkMode().let { it == NetworkMode.OFFLINE || it == NetworkMode.ALWAYS_FAIL }

/** A running price feed the core can reach: the developer menu drops it, a network change re-checks it. */
internal interface PriceFeedHandle {
    fun unsubscribe()
    fun drop()
    fun networkChanged()
}

/**
 * The core's open feeds (dropPriceConnection and setNetworkSimulation reach them all). Every call
 * comes through the bridge on the JS thread, so it needs no lock; it iterates over a copy, as an
 * unsubscribe may arrive from inside a callback.
 */
internal class PriceHub {
    private val feeds = LinkedHashSet<PriceFeedHandle>()

    fun add(feed: PriceFeedHandle): () -> Unit {
        feeds += feed
        return {
            feeds -= feed
            feed.unsubscribe()
        }
    }

    fun drop() = feeds.toList().forEach { it.drop() }

    fun networkChanged() = feeds.toList().forEach { it.networkChanged() }
}

private fun snapshotText(generator: FeedGenerator): String =
    generator.currentPrices().joinToString(",", "[", "]") { (m, price) -> """{"symbol":"${m.symbol}","price":"${formatDecimal(price, 2)}000000"}""" }

/**
 * SIMULATED (ADR-0018 §4): every FEED_TIMER_MS a coroutine takes the messages due since the start.
 * A drop or a down network mode loses what's due until the backoff reconnects, then a snapshot of
 * the exchange's current prices arrives, as with a real socket.
 */
internal fun simulatedFeed(
    config: FeedConfig,
    env: PriceEnv,
    scope: CoroutineScope,
    prepared: List<String>? = null,
    onBatch: (PriceBatch) -> Unit,
): PriceFeedHandle {
    val requests = object {
        @Volatile var drop = false
    }
    val job = scope.launch {
        val generator = FeedGenerator(config)
        val source = feedSource(config, generator, prepared)
        val stream = PriceStream(config.markets, config.batchIntervalMs, PriceConnection.LIVE)
        val finite = prepared != null || config.durationMs != null
        val rng = SeededRandom(config.seed)
        val start = TimeSource.Monotonic.markNow()
        var downUntil: Long? = null // elapsed ms of the next reconnect attempt, while down
        var attempt = 0
        fun goDown(at: Long) {
            stream.setConnection(PriceConnection.RECONNECTING, at)
            downUntil = at + backoffDelay(attempt++, rng)
        }
        if (env.isDown()) goDown(0)

        while (!stream.finished) {
            delay(PriceFeedLimits.FEED_TIMER_MS)
            val elapsed = start.elapsedNow().inWholeMilliseconds
            if (requests.drop || env.isDown()) {
                requests.drop = false
                if (downUntil == null) goDown(elapsed)
            }
            val until = downUntil
            if (until != null && elapsed >= until) {
                if (env.isDown()) {
                    downUntil = elapsed + backoffDelay(attempt++, rng)
                } else {
                    downUntil = null
                    attempt = 0
                    stream.setConnection(PriceConnection.LIVE, elapsed)
                    stream.snapshot(snapshotText(generator), elapsed)
                }
            }
            var t = source.peekTime()
            while (t != null && t <= elapsed) {
                val text = source.take()
                if (downUntil == null) stream.receive(text, t)
                t = source.peekTime()
            }
            val batches = if (finite && t == null) stream.finish() else stream.closeDue(elapsed)
            for (batch in batches) onBatch(batch)
        }
    }
    return object : PriceFeedHandle {
        override fun unsubscribe() = job.cancel()
        override fun drop() {
            requests.drop = true
        }
        override fun networkChanged() = Unit // the loop reads the mode on every tick
    }
}

/**
 * Where LIVE goes: Binance, or BM-05's replay server in perf builds (BenchCore.usePriceServer,
 * ADR-0020 §4). [stream] is the combined-stream path without `?streams=`; [rest] has no trailing slash.
 */
internal data class PriceEndpoints(val stream: String, val rest: String) {
    companion object {
        val BINANCE = PriceEndpoints(PriceFeedLimits.BINANCE_STREAM_URL, PriceFeedLimits.BINANCE_REST_URL)

        /** core-contract's BM05_STREAM_URL_RE / BM05_REST_URL_RE (benchConstants.ts). */
        private val STREAM_RE = Regex("""^ws://(localhost|127\.0\.0\.1)(:\d{1,5})?(/[A-Za-z0-9._~/-]*)?$""")
        private val REST_RE = Regex("""^http://(localhost|127\.0\.0\.1)(:\d{1,5})?$""")

        @Throws(CoreException::class)
        fun benchServer(stream: String, rest: String): PriceEndpoints {
            if (!STREAM_RE.matches(stream) || !REST_RE.matches(rest)) {
                throw CoreException(ErrorCode.INVALID_ARGUMENT, "price server must be ws:// and http:// on localhost, got $stream $rest")
            }
            return PriceEndpoints(stream, rest)
        }
    }
}

/** Binance's combined trade stream for these markets (ADR-0019 §2). */
internal fun streamUrl(config: FeedConfig, endpoints: PriceEndpoints = PriceEndpoints.BINANCE): String =
    "${endpoints.stream}?streams=" + config.markets.joinToString("/") { "${it.symbol.lowercase()}@trade" }

internal fun snapshotUrl(config: FeedConfig, endpoints: PriceEndpoints = PriceEndpoints.BINANCE): String {
    // URL-encoded ["BTCUSDT","ETHUSDT"]: symbols are A–Z and 0–9, so only the brackets, quotes and commas need it.
    val list = config.markets.joinToString("%2C", "%5B", "%5D") { "%22${it.symbol}%22" }
    return "${endpoints.rest}/api/v3/ticker/price?symbols=$list"
}

private sealed interface SocketEvent {
    val generation: Int
    data class Opened(override val generation: Int) : SocketEvent
    data class Message(override val generation: Int, val text: String) : SocketEvent
    data class Snapshot(override val generation: Int, val text: String) : SocketEvent
    data class Lost(override val generation: Int) : SocketEvent
    data object Drop : SocketEvent { override val generation = -1 }
    data object NetworkChanged : SocketEvent { override val generation = -1 }
}

/**
 * LIVE (ADR-0019 §5–§6): the exchange's socket. One coroutine owns the stream: it parses each
 * message the transport hands over, closes each window at its end, and after a close or an error
 * goes RECONNECTING, waits the backoff, opens a new socket and fetches a ticker snapshot; the first
 * accepted message makes it LIVE again and resets the backoff.
 */
@OptIn(ExperimentalCoroutinesApi::class) // select's onTimeout
internal fun liveFeed(
    config: FeedConfig,
    env: PriceEnv,
    transport: PriceTransport,
    scope: CoroutineScope,
    url: String = streamUrl(config),
    snapshotUrl: String = snapshotUrl(config),
    onBatch: (PriceBatch) -> Unit,
): PriceFeedHandle {
    val events = Channel<SocketEvent>(Channel.UNLIMITED)
    val job = scope.launch {
        val stream = PriceStream(config.markets, config.batchIntervalMs, PriceConnection.RECONNECTING)
        val rng = SeededRandom(config.seed)
        val start = TimeSource.Monotonic.markNow()
        fun elapsed() = start.elapsedNow().inWholeMilliseconds
        var socket: PriceSocket? = null
        var generation = 0
        var attempt = 0
        var reconnectAt: Long? = 0 // connect now

        fun lost() {
            socket?.close()
            socket = null
            generation++ // the old socket's late callbacks are ignored
            stream.setConnection(PriceConnection.RECONNECTING, elapsed())
            reconnectAt = elapsed() + backoffDelay(attempt++, rng)
        }

        try {
            while (true) {
                val due = reconnectAt
                if (socket == null && due != null && elapsed() >= due) {
                    if (env.isDown()) {
                        reconnectAt = elapsed() + backoffDelay(attempt++, rng)
                    } else {
                        reconnectAt = null
                        val g = ++generation
                        socket = transport.connect(url, object : PriceSocketListener {
                            override fun onOpen() { events.trySend(SocketEvent.Opened(g)) }
                            override fun onMessage(text: String) { events.trySend(SocketEvent.Message(g, text)) }
                            override fun onClosed() { events.trySend(SocketEvent.Lost(g)) }
                        })
                    }
                }
                val now = elapsed()
                val deadlines = listOfNotNull(
                    if (stream.hasOpenWindows()) stream.nextBoundary(now) else null,
                    reconnectAt,
                )
                // select, not withTimeoutOrNull { receive() }: a timeout that fires just after receive took
                // a message cancels it, and that message is lost (BM-05 found ~10 in 20,000 on the vivo).
                // select's clauses are atomic: either the message or the deadline.
                val event: SocketEvent? = if (deadlines.isEmpty()) {
                    events.receive()
                } else {
                    select {
                        events.onReceive { it }
                        onTimeout((deadlines.min() - now).coerceAtLeast(1)) { null }
                    }
                }
                when (event) {
                    null -> Unit // a deadline
                    SocketEvent.Drop -> if (socket != null) lost()
                    SocketEvent.NetworkChanged -> if (socket != null && env.isDown()) lost()
                    else -> if (event.generation == generation && socket != null) {
                        when (event) {
                            is SocketEvent.Opened -> {
                                val g = event.generation
                                launch { // a child: unsubscribing cancels it too
                                    runCatching { transport.get(snapshotUrl) }
                                        .onSuccess { events.trySend(SocketEvent.Snapshot(g, it)) } // trades catch up otherwise
                                }
                            }
                            is SocketEvent.Message -> {
                                val at = elapsed()
                                if (stream.receive(event.text, at) && stream.connection != PriceConnection.LIVE) {
                                    stream.setConnection(PriceConnection.LIVE, at)
                                    attempt = 0
                                }
                            }
                            is SocketEvent.Snapshot -> stream.snapshot(event.text, elapsed())
                            is SocketEvent.Lost -> lost()
                            else -> Unit
                        }
                    }
                }
                for (batch in stream.closeDue(elapsed())) onBatch(batch)
            }
        } finally {
            socket?.close()
            events.close()
        }
    }
    return object : PriceFeedHandle {
        override fun unsubscribe() = job.cancel()
        override fun drop() {
            events.trySend(SocketEvent.Drop)
        }
        override fun networkChanged() {
            events.trySend(SocketEvent.NetworkChanged)
        }
    }
}
