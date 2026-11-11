package com.pocketly.shared.sync

import com.pocketly.shared.domain.NetworkMode
import com.pocketly.shared.domain.PriceBatch
import com.pocketly.shared.domain.PriceConnection
import com.pocketly.shared.domain.PriceSource
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import kotlin.concurrent.Volatile
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The live source (ADR-0019 §5–§6) through the real OkHttp transport, against MockWebServer in
 * place of Binance: first connect, a healthy connection closed by the server, OFFLINE, unsubscribe.
 * Real time (the feed's clock is monotonic); the jsCore twin is core-js/__tests__/priceSources.test.ts.
 */
class LivePriceFeedTest {
    private val server = MockWebServer()
    private val sockets = CopyOnWriteArrayList<WebSocket>()
    private val requests = CopyOnWriteArrayList<String>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val transport = OkHttpPriceTransport(OkHttpClient.Builder().callTimeout(5, TimeUnit.SECONDS).build())
    private val batches = CopyOnWriteArrayList<PriceBatch>()

    @Volatile private var mode = NetworkMode.NORMAL
    private val env = object : PriceEnv {
        override fun networkMode() = mode
    }

    private fun trade(s: String, t: Long, p: String) =
        """{"stream":"${s.lowercase()}@trade","data":{"e":"trade","E":1,"s":"$s","t":$t,"p":"$p","q":"0.01000000","T":1,"m":false,"M":true}}"""

    @BeforeTest
    fun start() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                requests += request.path!!
                return if (request.path!!.startsWith("/stream")) {
                    MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
                        override fun onOpen(webSocket: WebSocket, response: Response) {
                            sockets += webSocket
                        }
                    })
                } else {
                    MockResponse().setBody("""[{"symbol":"ETHUSDT","price":"2000.00000000"}]""")
                }
            }
        }
        server.start()
    }

    @AfterTest
    fun stop() {
        scope.cancel()
        server.shutdown()
    }

    private fun feed(): PriceFeedHandle {
        val config = FeedConfig.of(listOf("BTC", "ETH"), PriceSource.LIVE, batchIntervalMs = 100, seed = 1)
        val ws = server.url("/stream?streams=btcusdt@trade/ethusdt@trade").toString().replaceFirst("http", "ws")
        return liveFeed(config, env, transport, scope, url = ws, snapshotUrl = server.url("/api/v3/ticker/price").toString()) { batches += it }
    }

    private suspend fun until(what: String, check: () -> Boolean) {
        withTimeout(5_000) { while (!check()) delay(10) }
        assertTrue(check(), what)
    }

    @Test
    fun turnsLiveOnTheFirstTradeWithTheSnapshot() = runBlocking {
        feed()
        until("connected") { sockets.size == 1 }
        until("snapshot fetched") { requests.any { it.startsWith("/api/v3/ticker/price") } }
        delay(50)
        sockets[0].send(trade("BTCUSDT", 10, "70000.12345678"))
        until("a LIVE batch") { batches.any { it.connection == PriceConnection.LIVE } }
        val first = batches.first { it.connection == PriceConnection.LIVE }
        assertEquals(listOf("BTC" to 7_000_012L, "ETH" to 200_000L), first.ticks.map { it.symbol to it.price.minor })
        assertEquals(listOf(10L, 0L), first.ticks.map { it.tradeId })
    }

    @Test
    fun aHealthyConnectionClosedByTheServerReconnectsWithoutADuplicateTick() = runBlocking {
        feed()
        until("connected") { sockets.size == 1 }
        sockets[0].send(trade("BTCUSDT", 10, "70000.00"))
        until("LIVE") { batches.any { it.connection == PriceConnection.LIVE } }
        sockets[0].close(1000, "periodic close") // what Binance does to long-lived connections
        until("RECONNECTING") { batches.last().connection == PriceConnection.RECONNECTING }
        assertTrue(batches.last().ticks.isEmpty())
        until("reconnected after the backoff") { sockets.size == 2 }
        delay(50)
        sockets[1].send(trade("BTCUSDT", 10, "70000.00")) // the same trade again
        sockets[1].send(trade("BTCUSDT", 11, "70001.00"))
        until("LIVE again") { batches.last().connection == PriceConnection.LIVE && batches.last().ticks.any { it.tradeId == 11L } }
        val btc = batches.flatMap { it.ticks }.filter { it.symbol == "BTC" && it.tradeId != 0L }.map { it.tradeId }
        assertEquals(listOf(10L, 11L), btc)
        assertEquals(1, batches.last().messagesRejected)
    }

    @Test
    fun offlineKeepsTheSocketDownUntilTheModeChanges() = runBlocking {
        val feed = feed()
        until("connected") { sockets.size == 1 }
        sockets[0].send(trade("BTCUSDT", 1, "1.00"))
        until("LIVE") { batches.any { it.connection == PriceConnection.LIVE } }
        mode = NetworkMode.OFFLINE
        feed.networkChanged()
        until("RECONNECTING") { batches.last().connection == PriceConnection.RECONNECTING }
        delay(2_500) // past two backoffs: still down
        assertEquals(1, sockets.size)
        mode = NetworkMode.NORMAL
        until("reconnected") { sockets.size == 2 }
    }

    @Test
    fun unsubscribeClosesTheSocket() = runBlocking {
        val feed = feed()
        until("connected") { sockets.size == 1 }
        feed.unsubscribe()
        delay(1_500)
        assertEquals(1, sockets.size)
        assertEquals(0, batches.size)
    }

    /** OkHttpPriceTransport.kt is one file kept in androidMain and jvmMain; these tests run the jvmMain copy. */
    @Test
    fun okHttpTransportTwinsAreIdentical() {
        val src = File(System.getProperty("user.dir"), "src")
        val android = File(src, "androidMain/kotlin/com/pocketly/shared/sync/OkHttpPriceTransport.kt").readText()
        val jvm = File(src, "jvmMain/kotlin/com/pocketly/shared/sync/OkHttpPriceTransport.kt").readText()
        assertEquals(android, jvm)
    }
}
