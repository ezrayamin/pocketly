package com.pocketly.shared.sync

import com.pocketly.shared.data.fake.SeededRandom
import com.pocketly.shared.domain.CoreException
import com.pocketly.shared.domain.ErrorCode
import com.pocketly.shared.domain.Money
import com.pocketly.shared.domain.PriceBatch
import com.pocketly.shared.domain.PriceConnection
import com.pocketly.shared.domain.PriceMarket
import com.pocketly.shared.domain.PriceCandle
import com.pocketly.shared.domain.PriceRange
import com.pocketly.shared.domain.PriceSource
import com.pocketly.shared.domain.PriceStats
import com.pocketly.shared.domain.PriceTick
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/**
 * The price stream (ADR-0018, ADR-0019): a seeded fake exchange that sends Binance's combined
 * trade messages as JSON text, the parser that validates them (trades, ticker snapshots, klines),
 * and the windows that batch them. Integer arithmetic only, so it gives the same strings and batches
 * as packages/core-js/src/sync/priceFeed.ts (fixtures/stream.json).
 */
internal object PriceFeedLimits {
    /** FR-INV-01, in watchlist order. Mirrors core-contract's PRICE_MARKETS. */
    val MARKETS: List<PriceMarket> = listOf(
        PriceMarket("BTC", "Bitcoin", "BTCUSDT", Money(7_360_401)),
        PriceMarket("ETH", "Ethereum", "ETHUSDT", Money(205_478)),
        PriceMarket("BNB", "BNB", "BNBUSDT", Money(68_073)),
        PriceMarket("SOL", "Solana", "SOLUSDT", Money(8_418)),
        PriceMarket("PAXG", "Gold (PAXG)", "PAXGUSDT", Money(400_890)),
        PriceMarket("BCH", "Bitcoin Cash", "BCHUSDT", Money(23_040)),
        PriceMarket("LTC", "Litecoin", "LTCUSDT", Money(5_096)),
        PriceMarket("AAVE", "Aave", "AAVEUSDT", Money(12_307)),
        PriceMarket("LINK", "Chainlink", "LINKUSDT", Money(1_033)),
        PriceMarket("AVAX", "Avalanche", "AVAXUSDT", Money(852)),
    )
    const val MAX_SYMBOLS = 10
    const val DEFAULT_TICKS_PER_SYMBOL_PER_SECOND = 10
    const val MAX_TICKS_PER_SYMBOL_PER_SECOND = 400
    const val DEFAULT_BATCH_INTERVAL_MS = 250
    const val MIN_BATCH_INTERVAL_MS = 50
    const val MAX_BATCH_INTERVAL_MS = 5_000
    const val MIN_DURATION_MS = 100
    const val MAX_DURATION_MS = 60_000
    /** How often the simulated source takes the messages that are due. */
    const val FEED_TIMER_MS = 10L
    const val SIM_EPOCH_MS = 1_790_856_000_000L
    const val BINANCE_STREAM_URL = "wss://data-stream.binance.vision/stream"
    const val BINANCE_REST_URL = "https://data-api.binance.vision"
    /** A price GET gives up after this long (NFR-REL-01; core-contract's READ_TIMEOUT_MS). */
    const val READ_TIMEOUT_MS = 10_000L
    val RECONNECT_BACKOFF_MS = longArrayOf(1_000, 2_000, 4_000, 8_000, 16_000, 30_000)
    const val RECONNECT_JITTER_PERCENT = 20

    fun market(code: String): PriceMarket =
        MARKETS.firstOrNull { it.code == code } ?: throw CoreException(ErrorCode.INVALID_ARGUMENT, "unknown market \"$code\"")
}

internal data class FeedConfig(
    val markets: List<PriceMarket>,
    val source: PriceSource,
    val ticksPerSymbolPerSecond: Int,
    val batchIntervalMs: Int,
    /** null: endless. */
    val durationMs: Int?,
    val seed: Int,
) {
    /** Time of simulated message [i] (0-based) since the start: round-robin over the markets at the configured rate. */
    fun messageTime(i: Int): Long = i.toLong() * 1000 / (markets.size.toLong() * ticksPerSymbolPerSecond)

    /** Simulated messages with a time below durationMs; null for an endless feed. */
    fun messageCount(): Int? =
        durationMs?.let { ((it.toLong() * markets.size * ticksPerSymbolPerSecond + 999) / 1000).toInt() }

    companion object {
        private fun intIn(name: String, value: Int, min: Int, max: Int): Int {
            if (value < min || value > max) throw CoreException(ErrorCode.INVALID_ARGUMENT, "$name must be an integer $min..$max, got $value")
            return value
        }

        /** Validates `subscribePrices`' arguments; throws CoreException(INVALID_ARGUMENT). */
        fun of(
            symbols: List<String>,
            source: PriceSource? = null,
            ticksPerSymbolPerSecond: Int? = null,
            batchIntervalMs: Int? = null,
            durationMs: Int? = null,
            seed: Int? = null,
        ): FeedConfig {
            if (symbols.size !in 1..PriceFeedLimits.MAX_SYMBOLS) {
                throw CoreException(ErrorCode.INVALID_ARGUMENT, "symbols must have 1..${PriceFeedLimits.MAX_SYMBOLS} entries, got ${symbols.size}")
            }
            if (symbols.toSet().size != symbols.size) throw CoreException(ErrorCode.INVALID_ARGUMENT, "symbols must be distinct")
            return FeedConfig(
                markets = symbols.map(PriceFeedLimits::market),
                source = source ?: PriceSource.SIMULATED,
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

/** [units] (an integer of 10^-decimals) as `<whole>.<decimals digits>`: no String.format, no locale. */
internal fun formatDecimal(units: Long, decimals: Int): String {
    var unit = 1L
    repeat(decimals) { unit *= 10 }
    return "${units / unit}.${(units % unit).toString().padStart(decimals, '0')}"
}

private fun trade(stream: String, e: String, s: String, t: Int, p: String, q: String, time: Long, m: Boolean): String =
    """{"stream":"$stream","data":{"e":"$e","E":$time,"s":"$s","t":$t,"p":$p,"q":"$q","T":$time,"m":$m,"M":true}}"""

/** The fake exchange: message i's JSON text, in order (ADR-0018 §1, ADR-0019 §3). */
internal class FeedGenerator(private val config: FeedConfig) {
    private val rng = SeededRandom(config.seed)
    private val prices = LongArray(config.markets.size) { config.markets[it].basePrice.minor }
    private val tradeIds = IntArray(config.markets.size)
    private var index = 0
    private var previousClean: String? = null

    /** Each market's latest price (cents), for a snapshot after a simulated reconnect. */
    fun currentPrices(): List<Pair<PriceMarket, Long>> = config.markets.mapIndexed { k, m -> m to prices[k] }

    fun next(): String {
        val i = index++
        val k = i % config.markets.size
        val bps = rng.nextInt(2 * MAX_STEP_BPS + 1) - MAX_STEP_BPS
        val price = prices[k]
        val next = max(1L, price + price * bps / 10_000)
        prices[k] = next
        val subCent = rng.nextInt(100) // digits past the cent, which the parser truncates
        val qty = rng.nextInt(QTY_BOUND) + 1L
        val maker = rng.nextInt(2) == 1
        var kind = if (rng.nextInt(CORRUPT_ONE_IN) == 0) rng.nextInt(CORRUPT_KINDS) else -1
        if (kind == 5 && previousClean == null) kind = 0 // a replay needs a clean message before it

        val symbol = config.markets[k].symbol
        val stream = "${symbol.lowercase()}@trade"
        val t = ++tradeIds[k]
        val p = formatDecimal(next, 2) + subCent.toString().padStart(2, '0') + "0000"
        val q = formatDecimal(qty, 8)
        val time = PriceFeedLimits.SIM_EPOCH_MS + config.messageTime(i)
        val clean = trade(stream, "trade", symbol, t, "\"$p\"", q, time, maker)
        val text = when (kind) {
            0 -> clean.substring(0, clean.length / 2)
            1 -> trade(stream, "trade", symbol, t, "\"${p.replace('.', ',')}\"", q, time, maker)
            2 -> trade("zzzusdt@trade", "trade", "ZZZUSDT", t, "\"$p\"", q, time, maker)
            3 -> trade(stream, "aggTrade", symbol, t, "\"$p\"", q, time, maker)
            4 -> trade(stream, "trade", symbol, t, p, q, time, maker)
            5 -> previousClean!! // a stale trade id
            else -> clean
        }
        previousClean = if (kind == -1) clean else null
        return text
    }

    private companion object {
        const val QTY_BOUND = 1_000_000
        const val CORRUPT_ONE_IN = 200
        const val CORRUPT_KINDS = 6
    }
}

private const val MAX_STEP_BPS = 50

/** A finite simulated feed's messages, generated ahead (fixtures; BM-05 staging). */
internal fun generateMessages(config: FeedConfig): List<String> {
    val count = config.messageCount()
        ?: throw CoreException(ErrorCode.INVALID_ARGUMENT, "durationMs is required to generate a feed")
    val generator = FeedGenerator(config)
    return List(count) { generator.next() }
}

private val PRICE_RE = Regex("""(0|[1-9][0-9]{0,8})\.([0-9]{2})[0-9]{0,6}""")
private val QTY_RE = Regex("""(0|[1-9][0-9]{0,9})\.[0-9]{1,8}""")
private const val MAX_SAFE_INTEGER = 9_007_199_254_740_991.0

private fun JsonElement?.string(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

/** A JSON number with an integer value within ±2^53−1, as JS's Number.isSafeInteger. */
private fun JsonElement?.feedInteger(): Long? {
    val prim = this as? JsonPrimitive ?: return null
    if (prim.isString || prim is JsonNull) return null
    val d = prim.content.toDoubleOrNull() ?: return null
    if (d.isNaN() || d != floor(d) || abs(d) > MAX_SAFE_INTEGER) return null
    return d.toLong()
}

private fun parseJson(text: String): JsonElement? = try {
    Json.parseToJsonElement(text)
} catch (e: IllegalArgumentException) { // SerializationException, and anything else the parser rejects
    null
}

/** An exchange price string → cents, truncated; null unless it follows ADR-0019 §3. matchEntire: Java's `$` also matches before a final newline. */
internal fun parsePrice(value: JsonElement?): Long? {
    val p = value.string()?.let { PRICE_RE.matchEntire(it) } ?: return null
    val cents = p.groupValues[1].toLong() * 100 + p.groupValues[2].toLong()
    return if (cents > 0) cents else null
}

/**
 * Validates messages (ADR-0019 §3) for the subscribed markets; keeps each market's last accepted
 * price (for changeBps) and trade id (to drop duplicates and replays).
 */
internal class TradeParser(markets: List<PriceMarket>) {
    /** Binance symbol → code, in subscription order. */
    private val bySymbol = LinkedHashMap<String, String>().apply { for (m in markets) put(m.symbol, m.code) }
    private val lastPrice = HashMap<String, Long>()
    private val lastTradeId = HashMap<String, Long>()

    /** One trade message: the tick, or null if it is rejected. */
    fun parse(text: String): PriceTick? {
        val m = parseJson(text) as? JsonObject ?: return null
        val d = m["data"] as? JsonObject ?: return null
        if (d["e"].string() != "trade") return null
        val code = d["s"].string()?.let { bySymbol[it] } ?: return null
        val price = parsePrice(d["p"]) ?: return null
        if (d["q"].string()?.let { QTY_RE.matchEntire(it) } == null) return null
        val t = d["T"].feedInteger()
        if (t == null || t < 0) return null
        val tradeId = d["t"].feedInteger()
        if (tradeId == null || tradeId <= (lastTradeId[code] ?: 0L)) return null
        lastTradeId[code] = tradeId
        return accept(code, price, tradeId)
    }

    /**
     * A ticker snapshot after a (re)connect (`[{"symbol","price"}…]`, ADR-0019 §5): ticks with
     * tradeId 0, in subscription order. Invalid entries are skipped; trade ids don't move.
     */
    fun snapshot(text: String): List<PriceTick> {
        val m = parseJson(text) as? JsonArray ?: return emptyList()
        val prices = HashMap<String, Long>()
        for (entry in m) {
            val o = entry as? JsonObject ?: continue
            val code = o["symbol"].string()?.let { bySymbol[it] } ?: continue
            val price = parsePrice(o["price"]) ?: continue
            prices[code] = price
        }
        return bySymbol.values.mapNotNull { code -> prices[code]?.let { accept(code, it, 0) } }
    }

    private fun accept(code: String, price: Long, tradeId: Long): PriceTick {
        val prev = lastPrice[code]
        val changeBps = if (prev == null) 0 else ((price - prev) * 10_000 / prev).toInt()
        lastPrice[code] = price
        return PriceTick(code, Money(price), changeBps, tradeId)
    }
}

private val QUOTE_RE = Regex("""(0|[1-9][0-9]{0,12})\.([0-9]{1,8})""")
private val BASE_VOLUME_RE = Regex("""(0|[1-9][0-9]{0,14})\.[0-9]{1,8}""")

/** An exchange turnover string (USDT) → cents, truncated; up to 13 integer digits. 0 is a valid turnover. */
internal fun parseQuoteVolume(value: JsonElement?): Long? {
    val q = value.string()?.let { QUOTE_RE.matchEntire(it) } ?: return null
    return q.groupValues[1].toLong() * 100 + (q.groupValues[2] + "0").substring(0, 2).toLong()
}

/** A base-asset volume string → whole units, truncated. */
internal fun parseBaseVolume(value: JsonElement?): Long? =
    value.string()?.let { BASE_VOLUME_RE.matchEntire(it) }?.groupValues?.get(1)?.toLong()

private fun consistent(open: Long, high: Long, low: Long, close: Long) = low <= minOf(open, close) && high >= maxOf(open, close)

/**
 * FR-INV-02: Binance klines (`[[openTime, open, high, low, close, volume, closeTime, quoteVolume, …]…]`)
 * → candles, oldest first. A row with a bad field, low/high that don't hold open and close, or a
 * time not after the previous row is skipped; SERVER_ERROR if none is valid.
 */
internal fun parseKlines(text: String): List<PriceCandle> {
    val m = parseJson(text) ?: throw CoreException(ErrorCode.SERVER_ERROR, "price history is not JSON")
    if (m !is JsonArray) throw CoreException(ErrorCode.SERVER_ERROR, "price history is not a list")
    val candles = ArrayList<PriceCandle>()
    for (row in m) {
        if (row !is JsonArray) continue
        val t = row.getOrNull(0).feedInteger()
        if (t == null || t < 0) continue
        val open = parsePrice(row.getOrNull(1)) ?: continue
        val high = parsePrice(row.getOrNull(2)) ?: continue
        val low = parsePrice(row.getOrNull(3)) ?: continue
        val close = parsePrice(row.getOrNull(4)) ?: continue
        val quoteVolume = parseQuoteVolume(row.getOrNull(7)) ?: continue
        if (!consistent(open, high, low, close)) continue
        if (candles.isNotEmpty() && t <= candles.last().t) continue
        candles += PriceCandle(t, Money(open), Money(high), Money(low), Money(close), Money(quoteVolume))
    }
    if (candles.isEmpty()) throw CoreException(ErrorCode.SERVER_ERROR, "price history has no valid candles")
    return candles
}

/**
 * Binance /ticker/24hr for several symbols → PriceStats in subscription order; entries for other
 * symbols or with a bad field are skipped. SERVER_ERROR if nothing is valid.
 */
internal fun parseStats(text: String, markets: List<PriceMarket>): List<PriceStats> {
    val m = parseJson(text) ?: throw CoreException(ErrorCode.SERVER_ERROR, "price statistics are not JSON")
    if (m !is JsonArray) throw CoreException(ErrorCode.SERVER_ERROR, "price statistics are not a list")
    val byCode = HashMap<String, PriceStats>()
    for (e in m) {
        val o = e as? JsonObject ?: continue
        val market = o["symbol"].string()?.let { s -> markets.firstOrNull { it.symbol == s } } ?: continue
        val open = parsePrice(o["openPrice"]) ?: continue
        val high = parsePrice(o["highPrice"]) ?: continue
        val low = parsePrice(o["lowPrice"]) ?: continue
        val last = parsePrice(o["lastPrice"]) ?: continue
        val volume = parseBaseVolume(o["volume"]) ?: continue
        val quoteVolume = parseQuoteVolume(o["quoteVolume"]) ?: continue
        if (!consistent(open, high, low, last)) continue
        byCode[market.code] = PriceStats(market.code, Money(open), Money(high), Money(low), Money(last), volume, Money(quoteVolume))
    }
    val stats = markets.mapNotNull { byCode[it.code] }
    if (stats.isEmpty()) throw CoreException(ErrorCode.SERVER_ERROR, "price statistics have no valid market")
    return stats
}

/** FNV-1a 32-bit as a signed Int (a seed); the feed is ASCII. */
internal fun fnv1aSeed(text: String): Int {
    var h = 0x811c9dc5.toInt()
    for (c in text) {
        h = h xor c.code
        h *= 0x01000193
    }
    return h
}

private const val SIM_SUBSTEPS = 4

/**
 * FR-INV-02, SIMULATED: `limit` candles ending at the step that contains [nowMs], walking from the
 * market's base price; each candle opens at the previous close and takes SIM_SUBSTEPS steps.
 */
internal fun simulatedHistory(market: PriceMarket, range: PriceRange, nowMs: Long): List<PriceCandle> {
    val rng = SeededRandom(fnv1aSeed("${market.code}:${range.name}"))
    val end = nowMs.floorDiv(range.stepMs) * range.stepMs
    var price = market.basePrice.minor
    return List(range.limit) { i ->
        val open = price
        var high = open
        var low = open
        repeat(SIM_SUBSTEPS) {
            val bps = rng.nextInt(2 * MAX_STEP_BPS + 1) - MAX_STEP_BPS
            price = max(1L, price + price * bps / 10_000)
            high = maxOf(high, price)
            low = minOf(low, price)
        }
        val quoteVolume = price * (rng.nextInt(900) + 100)
        PriceCandle(end - (range.limit - 1 - i) * range.stepMs, Money(open), Money(high), Money(low), Money(price), Money(quoteVolume))
    }
}

/** SIMULATED 24 hours: the simulated DAY history, summed up, so the chart and the stats agree. */
internal fun simulatedStats(market: PriceMarket, nowMs: Long): PriceStats {
    val day = simulatedHistory(market, PriceRange.DAY, nowMs)
    val last = day.last().close.minor
    val quoteVolume = day.sumOf { it.quoteVolume.minor }
    return PriceStats(
        market.code,
        day.first().open,
        Money(day.maxOf { it.high.minor }),
        Money(day.minOf { it.low.minor }),
        Money(last),
        quoteVolume / last,
        Money(quoteVolume),
    )
}

/** FR-INV-03: delay before reconnect attempt [attempt] (0-based), ± jitter from [rng]. */
internal fun backoffDelay(attempt: Int, rng: SeededRandom): Long {
    val delays = PriceFeedLimits.RECONNECT_BACKOFF_MS
    val base = delays[min(attempt, delays.size - 1)]
    val j = PriceFeedLimits.RECONNECT_JITTER_PERCENT
    val jitter = rng.nextInt(2 * j + 1) - j
    return base + base * jitter / 100
}

/** Where a simulated stream's messages come from, in time order. */
internal interface MessageSource {
    /** The next message's time since the start, or null if none is left. */
    fun peekTime(): Long?
    fun take(): String
}

/** The generator (endless or finite) or a prepared list, scheduled at messageTime. */
internal fun feedSource(config: FeedConfig, generator: FeedGenerator, prepared: List<String>? = null): MessageSource {
    val count = prepared?.size ?: config.messageCount()
    return object : MessageSource {
        var i = 0
        override fun peekTime(): Long? = if (count != null && i >= count) null else config.messageTime(i)
        override fun take(): String = prepared?.get(i++) ?: run { i++; generator.next() }
    }
}

/** Explicit (T, text) messages, T = receive time (fixture window cases). */
internal fun listSource(messages: List<Pair<Long, String>>): MessageSource = object : MessageSource {
    var i = 0
    override fun peekTime(): Long? = messages.getOrNull(i)?.first
    override fun take(): String = messages[i++].second
}

/**
 * Cuts what the core receives into windows of its own time since subscribing (ADR-0018 §3,
 * ADR-0019 §4–§5). Events arrive in time order; [closeDue] returns the batches of every window
 * that ended by t, [finish] closes all and marks the last `final`. A window sends a batch if it has
 * a tick, if the connection changed since the last batch, or if it is final. Not thread-safe: one
 * coroutine owns it.
 */
internal class PriceStream(markets: List<PriceMarket>, private val intervalMs: Int, initial: PriceConnection) {
    private class OpenWindow(var connection: PriceConnection) {
        val ticks = HashMap<String, PriceTick>()
        var parsed = 0
        var rejected = 0
    }

    private val parser = TradeParser(markets)
    private val codes = markets.map { it.code }
    /** Opened in time order, so it iterates in window order. */
    private val open = LinkedHashMap<Long, OpenWindow>()
    private var parsed = 0
    private var rejected = 0
    private var lastSent = initial
    private var lastWindow = -1L
    private var lastClosed = -1L

    var connection = initial
        private set
    var finished = false
        private set

    /** One message received at [at] ms; returns whether it was accepted. */
    fun receive(text: String, at: Long): Boolean {
        val win = window(at)
        val tick = parser.parse(text)
        if (tick != null) {
            win.parsed++
            win.ticks[tick.symbol] = tick
        } else {
            win.rejected++
        }
        return tick != null
    }

    /** A ticker snapshot (JSON text) received at [at]. */
    fun snapshot(text: String, at: Long) {
        val ticks = parser.snapshot(text)
        if (ticks.isEmpty()) return
        val win = window(at)
        for (tick in ticks) win.ticks[tick.symbol] = tick
    }

    fun setConnection(next: PriceConnection, at: Long) {
        if (next == connection) return
        connection = next
        window(at).connection = next
    }

    /** The next window end after [at], for a timer (live sources). */
    fun nextBoundary(at: Long): Long = (at.floorDiv(intervalMs.toLong()) + 1) * intervalMs

    fun hasOpenWindows(): Boolean = open.isNotEmpty()

    fun closeDue(elapsedMs: Long): List<PriceBatch> {
        if (finished) return emptyList()
        val batches = ArrayList<PriceBatch>()
        for (w in open.keys.toList()) {
            if ((w + 1) * intervalMs > elapsedMs) break
            close(w, final = false, batches)
        }
        return batches
    }

    /** The end of a finite feed: every window closes now; the last one (the last event's) is final. */
    fun finish(): List<PriceBatch> {
        if (finished) return emptyList()
        val batches = ArrayList<PriceBatch>()
        if (open.isEmpty()) window(if (lastWindow < 0) 0 else (lastWindow + 1) * intervalMs)
        val last = open.keys.max()
        for (w in open.keys.toList()) close(w, final = w == last, batches)
        finished = true
        return batches
    }

    private fun window(at: Long): OpenWindow {
        // A late event for a window that already closed goes into the next one; windows stay in order.
        val w = maxOf(at.floorDiv(intervalMs.toLong()), lastClosed + 1, lastWindow)
        val win = open.getOrPut(w) { OpenWindow(connection) }
        lastWindow = w
        return win
    }

    private fun close(w: Long, final: Boolean, out: MutableList<PriceBatch>) {
        val win = open.remove(w)!!
        lastClosed = w
        parsed += win.parsed
        rejected += win.rejected
        if (win.ticks.isNotEmpty() || win.connection != lastSent || final) {
            out += PriceBatch(w, codes.mapNotNull { win.ticks[it] }, parsed, rejected, win.connection, final)
            lastSent = win.connection
        }
    }
}
