package com.pocketly.shared.sync

import com.pocketly.shared.data.fake.SeededRandom
import com.pocketly.shared.domain.CoreException
import com.pocketly.shared.domain.ErrorCode
import com.pocketly.shared.domain.Money
import com.pocketly.shared.domain.PriceBatch
import com.pocketly.shared.domain.PriceTick
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.time.TimeSource

/**
 * The live price stream (ADR-0018): a seeded fake feed that sends every trade as JSON text, the
 * parser that validates it, and the batcher that cuts it into windows of feed time. Integer
 * arithmetic only, so it gives the same strings and batches as
 * packages/core-js/src/sync/priceFeed.ts (fixtures/stream.json).
 */
internal object PriceFeedLimits {
    /** The feed's 20 assets and their starting prices in minor units. Mirrors core-contract's PRICE_SYMBOLS. */
    val SYMBOLS: Map<String, Long> = linkedMapOf(
        "BTC" to 6_500_000L,
        "ETH" to 350_000L,
        "SOL" to 15_000L,
        "BNB" to 60_000L,
        "BCH" to 45_000L,
        "LTC" to 8_500L,
        "AVAX" to 3_500L,
        "LINK" to 1_800L,
        "DOT" to 1_200L,
        "ATOM" to 1_000L,
        "UNI" to 1_100L,
        "AAVE" to 15_000L,
        "XMR" to 16_000L,
        "ETC" to 2_600L,
        "MKR" to 200_000L,
        "COMP" to 6_000L,
        "XAU" to 240_000L,
        "XAG" to 3_000L,
        "XPT" to 95_000L,
        "XPD" to 100_000L,
    )
    const val MAX_SYMBOLS = 20
    const val DEFAULT_TICKS_PER_SYMBOL_PER_SECOND = 10
    const val MAX_TICKS_PER_SYMBOL_PER_SECOND = 200
    const val DEFAULT_BATCH_INTERVAL_MS = 250
    const val MIN_BATCH_INTERVAL_MS = 50
    const val MAX_BATCH_INTERVAL_MS = 5_000
    const val MIN_DURATION_MS = 100
    const val MAX_DURATION_MS = 60_000
    /** How often the core takes the messages that are due. */
    const val FEED_TIMER_MS = 10L
}

internal data class FeedConfig(
    val symbols: List<String>,
    val ticksPerSymbolPerSecond: Int,
    val batchIntervalMs: Int,
    /** null: endless. */
    val durationMs: Int?,
    val seed: Int,
) {
    /** Feed time of message [i] (0-based): round-robin over the symbols at the configured rate. */
    fun messageTime(i: Int): Long = i.toLong() * 1000 / (symbols.size.toLong() * ticksPerSymbolPerSecond)

    /** Messages with T < durationMs; null for an endless feed. */
    fun messageCount(): Int? =
        durationMs?.let { ((it.toLong() * symbols.size * ticksPerSymbolPerSecond + 999) / 1000).toInt() }

    companion object {
        private fun intIn(name: String, value: Int, min: Int, max: Int): Int {
            if (value < min || value > max) throw CoreException(ErrorCode.INVALID_ARGUMENT, "$name must be an integer $min..$max, got $value")
            return value
        }

        /** Validates `subscribePrices`' arguments; throws CoreException(INVALID_ARGUMENT). */
        fun of(
            symbols: List<String>,
            ticksPerSymbolPerSecond: Int? = null,
            batchIntervalMs: Int? = null,
            durationMs: Int? = null,
            seed: Int? = null,
        ): FeedConfig {
            if (symbols.size !in 1..PriceFeedLimits.MAX_SYMBOLS) {
                throw CoreException(ErrorCode.INVALID_ARGUMENT, "symbols must have 1..${PriceFeedLimits.MAX_SYMBOLS} entries, got ${symbols.size}")
            }
            if (symbols.toSet().size != symbols.size) throw CoreException(ErrorCode.INVALID_ARGUMENT, "symbols must be distinct")
            for (s in symbols) {
                if (s !in PriceFeedLimits.SYMBOLS) throw CoreException(ErrorCode.INVALID_ARGUMENT, "unknown symbol \"$s\"")
            }
            return FeedConfig(
                symbols = symbols.toList(),
                ticksPerSymbolPerSecond = intIn(
                    "ticksPerSymbolPerSecond",
                    ticksPerSymbolPerSecond ?: PriceFeedLimits.DEFAULT_TICKS_PER_SYMBOL_PER_SECOND,
                    1,
                    PriceFeedLimits.MAX_TICKS_PER_SYMBOL_PER_SECOND,
                ),
                batchIntervalMs = intIn(
                    "batchIntervalMs",
                    batchIntervalMs ?: PriceFeedLimits.DEFAULT_BATCH_INTERVAL_MS,
                    PriceFeedLimits.MIN_BATCH_INTERVAL_MS,
                    PriceFeedLimits.MAX_BATCH_INTERVAL_MS,
                ),
                durationMs = durationMs?.let { intIn("durationMs", it, PriceFeedLimits.MIN_DURATION_MS, PriceFeedLimits.MAX_DURATION_MS) },
                seed = seed ?: 1,
            )
        }
    }
}

/** [minor] as `<whole>.<decimals digits>`, integer arithmetic only (no String.format, no locale). */
internal fun formatDecimal(minor: Long, decimals: Int): String {
    val unit = if (decimals == 2) 100L else 10_000L
    return "${minor / unit}.${(minor % unit).toString().padStart(decimals, '0')}"
}

private fun trade(e: String, s: String, p: String, q: String, t: Long, seq: Int): String =
    """{"e":"$e","s":"$s","p":$p,"q":"$q","T":$t,"seq":$seq}"""

/** The fake exchange: message i's JSON text, in order (ADR-0018 §1). */
internal class FeedGenerator(private val config: FeedConfig) {
    private val rng = SeededRandom(config.seed)
    private val prices = LongArray(config.symbols.size) { PriceFeedLimits.SYMBOLS.getValue(config.symbols[it]) }
    private var index = 0
    private var previousClean: String? = null

    fun next(): String {
        val i = index++
        val k = i % config.symbols.size
        val bps = rng.nextInt(2 * MAX_STEP_BPS + 1) - MAX_STEP_BPS
        val price = prices[k]
        val next = max(1L, price + price * bps / 10_000)
        prices[k] = next
        val qty = rng.nextInt(QTY_BOUND) + 1L
        var kind = if (rng.nextInt(CORRUPT_ONE_IN) == 0) rng.nextInt(CORRUPT_KINDS) else -1
        if (kind == 5 && previousClean == null) kind = 0 // a replay needs a clean message before it

        val s = config.symbols[k]
        val p = formatDecimal(next, 2)
        val q = formatDecimal(qty, 4)
        val t = config.messageTime(i)
        val clean = trade("trade", s, "\"$p\"", q, t, i + 1)
        val text = when (kind) {
            0 -> clean.substring(0, clean.length / 2)
            1 -> trade("trade", s, "\"${p.replace('.', ',')}\"", q, t, i + 1)
            2 -> trade("trade", "ZZZ", "\"$p\"", q, t, i + 1)
            3 -> trade("quote", s, "\"$p\"", q, t, i + 1)
            4 -> trade("trade", s, p, q, t, i + 1)
            5 -> previousClean!!
            else -> clean
        }
        previousClean = if (kind == -1) clean else null
        return text
    }

    private companion object {
        const val MAX_STEP_BPS = 50
        const val QTY_BOUND = 1_000_000
        const val CORRUPT_ONE_IN = 200
        const val CORRUPT_KINDS = 6
    }
}

/** A finite feed's messages, generated ahead (BenchCore.prepareStream, ADR-0018 §5). */
internal fun generateMessages(config: FeedConfig): List<String> {
    val count = config.messageCount()
        ?: throw CoreException(ErrorCode.INVALID_ARGUMENT, "durationMs is required to prepare a feed")
    val generator = FeedGenerator(config)
    return List(count) { generator.next() }
}

/** Validates one message (ADR-0018 §2); keeps each symbol's last accepted price and the last seq. */
internal class TradeParser(private val symbols: List<String>) {
    private val lastPrice = HashMap<String, Long>()
    private var lastSeq = 0L

    /** The tick, or null if the message is rejected. */
    fun parse(text: String): PriceTick? {
        val o = try {
            Json.parseToJsonElement(text)
        } catch (e: IllegalArgumentException) { // SerializationException, and anything else the parser rejects
            return null
        } as? JsonObject ?: return null
        if (o["e"].string() != "trade") return null
        val s = o["s"].string()
        if (s == null || s !in symbols) return null
        // matchEntire: Java's `$` would also match before a trailing newline.
        val p = o["p"].string()?.let { PRICE_RE.matchEntire(it) } ?: return null
        if (o["q"].string()?.let { QTY_RE.matchEntire(it) } == null) return null
        val t = o["T"].feedInteger()
        if (t == null || t < 0) return null
        val seq = o["seq"].feedInteger()
        if (seq == null || seq <= lastSeq) return null
        val price = p.groupValues[1].toLong() * 100 + p.groupValues[2].toLong()
        if (price <= 0) return null

        val prev = lastPrice[s]
        val changeBps = if (prev == null) 0 else ((price - prev) * 10_000 / prev).toInt()
        lastPrice[s] = price
        lastSeq = seq
        return PriceTick(s, Money(price), changeBps, seq)
    }

    private companion object {
        val PRICE_RE = Regex("""(0|[1-9][0-9]{0,8})\.([0-9]{2})""")
        val QTY_RE = Regex("""(0|[1-9][0-9]{0,9})\.[0-9]{1,8}""")
        const val MAX_SAFE_INTEGER = 9_007_199_254_740_991.0

        fun JsonElement?.string(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

        /** A JSON number with an integer value within ±2^53−1, as JS's Number.isSafeInteger. */
        fun JsonElement?.feedInteger(): Long? {
            val prim = this as? JsonPrimitive ?: return null
            if (prim.isString || prim is JsonNull) return null
            val d = prim.content.toDoubleOrNull() ?: return null
            if (d.isNaN() || d != floor(d) || abs(d) > MAX_SAFE_INTEGER) return null
            return d.toLong()
        }
    }
}

/** Where the stream's messages come from, in feed-time order. */
internal interface MessageSource {
    /** The next message's feed time, or null if none is left. */
    fun peekTime(): Long?
    fun take(): String
}

/** The generator (endless or finite) or a prepared list, scheduled at messageTime. */
internal fun feedSource(config: FeedConfig, prepared: List<String>? = null): MessageSource {
    val count = prepared?.size ?: config.messageCount()
    val generator = if (prepared == null) FeedGenerator(config) else null
    return object : MessageSource {
        var i = 0
        override fun peekTime(): Long? = if (count != null && i >= count) null else config.messageTime(i)
        override fun take(): String = prepared?.get(i++) ?: run { i++; generator!!.next() }
    }
}

/** Explicit (T, text) messages (fixture window cases). */
internal fun listSource(messages: List<Pair<Long, String>>): MessageSource = object : MessageSource {
    var i = 0
    override fun peekTime(): Long? = messages.getOrNull(i)?.first
    override fun take(): String = messages[i++].second
}

/**
 * Cuts the parsed feed into windows of feed time (ADR-0018 §3). `step(t)` takes every message due
 * by elapsed time t, then returns the batches of every window that closed, in order.
 */
internal class PriceStream(
    private val symbols: List<String>,
    private val intervalMs: Int,
    private val source: MessageSource,
    /** True when the source ends: the final flush is sent once it does. */
    private val finite: Boolean,
) {
    private class OpenWindow {
        val ticks = HashMap<String, PriceTick>()
        var parsed = 0
        var rejected = 0
    }

    private val parser = TradeParser(symbols)
    /** Opened in feed-time order, so it iterates in window order. */
    private val open = LinkedHashMap<Long, OpenWindow>()
    private var parsed = 0
    private var rejected = 0
    private var lastWindow = -1L

    var finished = false
        private set

    fun step(elapsedMs: Long): List<PriceBatch> {
        if (finished) return emptyList()
        var t = source.peekTime()
        while (t != null && t <= elapsedMs) {
            val text = source.take()
            val w = t / intervalMs
            val win = open.getOrPut(w) { OpenWindow() }
            val tick = parser.parse(text)
            if (tick != null) {
                win.parsed++
                win.ticks[tick.symbol] = tick
            } else {
                win.rejected++
            }
            lastWindow = w
            t = source.peekTime()
        }
        val batches = ArrayList<PriceBatch>()
        val ended = finite && t == null
        val it = open.entries.iterator()
        while (it.hasNext()) {
            val (w, win) = it.next()
            if (!ended && (w + 1) * intervalMs > elapsedMs) break
            it.remove()
            parsed += win.parsed
            rejected += win.rejected
            val final = ended && w == lastWindow
            if (win.ticks.isNotEmpty() || final) {
                batches += PriceBatch(w, symbols.mapNotNull { win.ticks[it] }, parsed, rejected, final)
            }
        }
        if (ended) finished = true
        return batches
    }
}

/**
 * NFR-ARCH-04: the stream leaves the core as a Flow. Every FEED_TIMER_MS it takes what's due
 * (ADR-0018 §4: kmpCore does this off the JS thread; the caller picks the dispatcher).
 */
internal fun priceBatchFlow(config: FeedConfig, prepared: List<String>?): Flow<PriceBatch> = flow {
    val stream = PriceStream(config.symbols, config.batchIntervalMs, feedSource(config, prepared), config.durationMs != null)
    val start = TimeSource.Monotonic.markNow()
    while (!stream.finished) {
        delay(PriceFeedLimits.FEED_TIMER_MS)
        for (batch in stream.step(start.elapsedNow().inWholeMilliseconds)) emit(batch)
    }
}
