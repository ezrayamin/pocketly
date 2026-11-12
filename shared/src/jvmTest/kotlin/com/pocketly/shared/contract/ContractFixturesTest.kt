package com.pocketly.shared.contract

import com.pocketly.shared.security.MemorySecureStore
import com.pocketly.shared.bridge.BridgeConversions
import com.pocketly.shared.bridge.CoreProbe
import com.pocketly.shared.bridge.PocketlyCore
import com.pocketly.shared.data.TransactionDtoValidator
import com.pocketly.shared.data.db.JvmDatabaseDrivers
import com.pocketly.shared.data.fake.SeededRandom
import com.pocketly.shared.domain.BalanceCheck
import com.pocketly.shared.domain.CategoryTotal
import com.pocketly.shared.domain.Counterparty
import com.pocketly.shared.domain.CoreException
import com.pocketly.shared.domain.DatasetConfig
import com.pocketly.shared.domain.DayTotal
import com.pocketly.shared.domain.ErrorCode
import com.pocketly.shared.domain.IngestResult
import com.pocketly.shared.domain.MoneyParseResult
import com.pocketly.shared.domain.NetworkMode
import com.pocketly.shared.domain.NetworkSimulation
import com.pocketly.shared.domain.PriceBatch
import com.pocketly.shared.domain.PriceConnection
import com.pocketly.shared.domain.PriceMarket
import com.pocketly.shared.domain.PriceCandle
import com.pocketly.shared.domain.PriceRange
import com.pocketly.shared.domain.PriceStats
import com.pocketly.shared.domain.PriceTick
import com.pocketly.shared.domain.SpendingSummary
import com.pocketly.shared.domain.Transaction
import com.pocketly.shared.domain.TransactionPage
import com.pocketly.shared.domain.TransactionStatus
import com.pocketly.shared.domain.TransactionType
import com.pocketly.shared.domain.TransferEvent
import com.pocketly.shared.domain.TransferState
import com.pocketly.shared.domain.TransferStateMachine
import com.pocketly.shared.domain.TxFilter
import com.pocketly.shared.domain.Wallet
import com.pocketly.shared.sync.FeedConfig
import com.pocketly.shared.sync.FeedGenerator
import com.pocketly.shared.sync.PriceFeedLimits
import com.pocketly.shared.sync.PriceStream
import com.pocketly.shared.sync.TradeParser
import com.pocketly.shared.sync.backoffDelay
import com.pocketly.shared.sync.feedSource
import com.pocketly.shared.sync.generateMessages
import com.pocketly.shared.sync.parseKlines
import com.pocketly.shared.sync.parseStats
import com.pocketly.shared.sync.simulatedHistory
import com.pocketly.shared.sync.simulatedStats
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import java.io.File
import java.util.Locale
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

/**
 * BM-PAR-01, Kotlin side. Runs the SAME fixture files as the TypeScript contract suite
 * (packages/core-contract/src/testing/contractSuite.ts) against the SAME facade the
 * native adapters call. If core-js and the KMP core ever disagree, one of the two fails.
 */
class ContractFixturesTest {
    private val dir = File(System.getProperty("pocketly.fixtures") ?: error("pocketly.fixtures not set"))
    private fun fixture(name: String) = Json.parseToJsonElement(File(dir, name).readText()).jsonObject

    private val money = fixture("money.json")
    private val stateMachine = fixture("state-machine.json")
    private val ingest = fixture("ingest.json")
    private val golden = fixture("golden.json")
    private val timeZones = fixture("time-zones.json")
    private val network = fixture("network.json")

    private lateinit var core: PocketlyCore

    @BeforeTest
    fun setUp() = runTest {
        core = PocketlyCore.create(JvmDatabaseDrivers(), MemorySecureStore())
        core.setTimeZone("UTC")
        core.resetData(DatasetConfig.DEFAULT)
    }

    // ── money ──────────────────────────────────────────────────────────────

    @Test
    fun formatMoney() {
        for (case in money["format"]!!.jsonArray.map { it.jsonObject }) {
            val minor = case["minor"]!!.jsonPrimitive.long
            assertEquals(case["expected"]!!.jsonPrimitive.content, core.formatMoney(minor), "formatMoney($minor)")
        }
        val minors = money["format"]!!.jsonArray.map { it.jsonObject["minor"]!!.jsonPrimitive.long }.toLongArray()
        assertEquals(minors.map { core.formatMoney(it) }, CoreProbe(core).formatMoneyBatch(minors))
    }

    @Test
    fun formatMoneyRejectsNonSafeIntegersAtTheBridge() {
        for (value in money["formatInvalid"]!!.jsonArray) {
            val e = assertFailsWith<CoreException> { BridgeConversions.toLongExact(value.jsonPrimitive.double) }
            assertEquals(ErrorCode.INVALID_ARGUMENT, e.code)
        }
    }

    @Test
    fun parseMoney() {
        for (case in money["parse"]!!.jsonArray.map { it.jsonObject }) {
            val input = case["input"]!!.jsonPrimitive.content
            assertEquals(case["expected"], core.parseMoney(input).toJson(), "parseMoney(\"$input\")")
        }
    }

    // ── state machine ──────────────────────────────────────────────────────

    @Test
    fun stateMachineMatchesFixtureExhaustively() {
        val allowed = stateMachine["transitions"]!!.jsonArray.associate {
            val t = it.jsonObject
            (t["from"]!!.jsonPrimitive.content to t["event"]!!.jsonPrimitive.content) to t["to"]!!.jsonPrimitive.content
        }
        assertEquals(stateMachine["states"]!!.jsonArray.map { it.jsonPrimitive.content }, TransferState.entries.map { it.name })
        assertEquals(stateMachine["events"]!!.jsonArray.map { it.jsonPrimitive.content }, TransferEvent.entries.map { it.name })
        for (state in TransferState.entries) {
            for (event in TransferEvent.entries) {
                assertEquals(allowed[state.name to event.name], TransferStateMachine.next(state, event)?.name, "$state --$event-->")
            }
        }
    }

    // ── fake backend dataset ───────────────────────────────────────────────

    @Test
    fun defaultDataset() = runTest {
        val expected = golden["defaultDataset"]!!.jsonObject
        assertEquals(expected["wallet"], core.getWallet().toJson())
        assertEquals(expected["firstPage"], core.getTransactions(null, 20, null).toJson())

        val ids = mutableListOf<String>()
        var cursor: String? = null
        do {
            val page = core.getTransactions(cursor, 17, null)
            ids += page.items.map { it.id }
            cursor = page.nextCursor
        } while (cursor != null)
        assertEquals(expected["allIds"]!!.jsonArray.map { it.jsonPrimitive.content }, ids)

        val filtered = core.getTransactions(
            null, 100,
            TxFilter(types = listOf(TransactionType.TRANSFER_OUT), statuses = listOf(TransactionStatus.PENDING, TransactionStatus.FAILED)),
        )
        assertEquals(expected["pendingOrFailedTransferOutIds"]!!.jsonArray.map { it.jsonPrimitive.content }, filtered.items.map { it.id })
    }

    @Test
    fun rowAddedMidScrollCausesNoDuplicatesOrGaps() = runTest {
        val ids = mutableListOf<String>()
        var cursor: String? = null
        repeat(3) {
            val p = core.getTransactions(cursor, 20, null)
            ids += p.items.map { it.id }
            cursor = p.nextCursor
        }
        val added = core.simulateIncomingTransfer()
        while (cursor != null) {
            val p = core.getTransactions(cursor, 20, null)
            ids += p.items.map { it.id }
            cursor = p.nextCursor
        }
        assertEquals(ids.size, ids.toSet().size)
        assertEquals(golden["defaultDataset"]!!.jsonObject["allIds"]!!.jsonArray.map { it.jsonPrimitive.content }, ids)
        kotlin.test.assertFalse(added.id in ids)
    }

    @Test
    fun spendingSummaries() = runTest {
        for ((month, expected) in golden["summaries"]!!.jsonObject) {
            assertEquals(expected, core.computeSpendingSummary(month).toJson(), month)
        }
    }

    @Test
    fun largeBenchmarkDataset() = runTest {
        val large = golden["largeDataset"]!!.jsonObject
        val config = large["config"]!!.jsonObject
        core.resetData(
            DatasetConfig(
                seed = config["seed"]!!.jsonPrimitive.int,
                transactionCount = config["transactionCount"]!!.jsonPrimitive.int,
                nowMillis = config["nowMillis"]!!.jsonPrimitive.long,
            ),
        )
        assertEquals(large["wallet"], core.getWallet().toJson())
        assertEquals(large["summary"], core.computeSpendingSummary(large["month"]!!.jsonPrimitive.content).toJson())
    }

    // ── ingest ─────────────────────────────────────────────────────────────

    @Test
    fun ingestTransactions() = runTest {
        val before = core.getWallet().balance.minor
        assertEquals(ingest["expected"], CoreProbe(core).ingestTransactions(ingest["input"].toString()).toJson())
        assertEquals(ingest["expectedBalanceDelta"]!!.jsonPrimitive.long, core.getWallet().balance.minor - before)
        assertEquals("Iced latte", core.getTransaction("ing-0001").note)

        val second = CoreProbe(core).ingestTransactions(ingest["input"].toString())
        assertEquals(0, second.accepted)
    }

    // ── developer menu (F11) ───────────────────────────────────────────────

    private fun simulation(o: JsonObject) = NetworkSimulation(
        mode = NetworkMode.entries.firstOrNull { it.name == o["mode"]!!.jsonPrimitive.content }
            ?: throw CoreException(ErrorCode.INVALID_ARGUMENT, "Unknown network mode"),
        failureRatePercent = o["failureRatePercent"]!!.jsonPrimitive.double.let {
            if (it != kotlin.math.floor(it)) throw CoreException(ErrorCode.INVALID_ARGUMENT, "not an integer") else it.toInt()
        },
        normalLatencyMs = o["normalLatencyMs"]?.jsonPrimitive?.int ?: 0,
        readTimeoutMs = o["readTimeoutMs"]?.jsonPrimitive?.int ?: 10_000,
        seed = o["seed"]?.jsonPrimitive?.int ?: 1,
        writeTimeoutMs = o["writeTimeoutMs"]?.jsonPrimitive?.int ?: 15_000,
        declineTopUps = o["declineTopUps"]?.jsonPrimitive?.boolean ?: false,
        topUpProcessingMs = o["topUpProcessingMs"]?.jsonPrimitive?.double?.let {
            if (it != kotlin.math.floor(it)) throw CoreException(ErrorCode.INVALID_ARGUMENT, "not an integer") else it.toInt()
        },
    )

    @Test
    fun networkSimulationDefaultsAndValidation() {
        val d = network["defaultSimulation"]!!.jsonObject
        assertEquals(simulation(d), core.getNetworkSimulation())
        for (bad in network["invalid"]!!.jsonArray) {
            val e = assertFailsWith<CoreException> { core.setNetworkSimulation(simulation(bad.jsonObject)) }
            assertEquals(ErrorCode.INVALID_ARGUMENT, e.code)
        }
    }

    @Test
    fun networkModeErrorsFallBackToTheReplica() = runTest {
        for (case in network["modeErrors"]!!.jsonArray.map { it.jsonObject }) {
            core.setNetworkSimulation(NetworkSimulation.NORMAL)
            val fresh = core.getWallet()
            core.setNetworkSimulation(simulation(case))
            val expected = case["error"]!!.jsonPrimitive.content
            val wallet = core.getWallet()
            assertEquals(expected, wallet.stale?.reason?.name)
            assertEquals(fresh, wallet.copy(stale = null))
            val page = core.getTransactions(null, 20, null)
            assertEquals(expected, page.stale?.reason?.name)
            assertEquals(golden["defaultDataset"]!!.jsonObject["firstPage"], page.copy(stale = null).toJson())
            core.getTransactions(page.nextCursor, 20, null) // later pages never touch the server
            core.computeSpendingSummary("2026-09")
        }
    }

    @Test
    fun withNothingCachedAnUnreachableServerIsAnError() = runTest {
        core.setNetworkSimulation(NetworkSimulation(NetworkMode.OFFLINE, failureRatePercent = 0))
        core.resetData(DatasetConfig.DEFAULT) // replica cleared, sync fails
        assertEquals(ErrorCode.NETWORK_UNAVAILABLE, assertFailsWith<CoreException> { core.getWallet() }.code)
        assertEquals(ErrorCode.NETWORK_UNAVAILABLE, assertFailsWith<CoreException> { core.getTransactions(null, 20, null) }.code)
    }

    @Test
    fun theReplicaIsSeparateFromTheServer() = runTest {
        core.getTransactions(null, 20, null) // synced
        core.setNetworkSimulation(NetworkSimulation(NetworkMode.OFFLINE, failureRatePercent = 0))
        core.simulateIncomingTransfer() // server-side change; its event can't reach the core offline
        kotlin.test.assertFalse("sim-000001" in core.getTransactions(null, 20, null).items.map { it.id })
        core.setNetworkSimulation(NetworkSimulation.NORMAL)
        assertEquals("sim-000001", core.getTransactions(null, 20, null).items.first().id)
    }

    @Test
    fun networkFailureSequenceMatchesGolden() = runTest {
        val g = golden["network"]!!.jsonObject
        core.setNetworkSimulation(simulation(g["simulation"]!!.jsonObject))
        val outcomes = g["outcomes"]!!.jsonArray.map { it.jsonPrimitive.content }
        val actual = outcomes.map { core.getWallet().stale?.reason?.name ?: "OK" }
        assertEquals(outcomes, actual)
    }

    @Test
    fun lateResponsesHaveNoEffect() = runTest {
        val late = network["lateResponse"]!!.jsonObject
        for (failureRate in listOf(0, 100)) {
            val c = PocketlyCore.create(JvmDatabaseDrivers(), MemorySecureStore())
            c.resetData(DatasetConfig.DEFAULT)
            val before = c.getWallet()
            c.setNetworkSimulation(simulation(late["simulation"]!!.jsonObject).copy(failureRatePercent = failureRate))
            assertEquals(ErrorCode.NETWORK_TIMEOUT, c.getWallet().stale?.reason) // answered from the replica
            kotlinx.coroutines.delay(late["waitAfterTimeoutMs"]!!.jsonPrimitive.long) // backend would answer now
            c.setNetworkSimulation(NetworkSimulation.NORMAL)
            assertEquals(before, c.getWallet(), "failureRate=$failureRate")
        }
    }

    @Test
    fun simulatedIncomingTransfers() = runTest {
        val before = core.getWallet().balance.minor
        val made = listOf(core.simulateIncomingTransfer(), core.simulateIncomingTransfer())
        val expected = network["incoming"]!!.jsonArray.map { it.jsonObject }
        assertEquals(expected.map { it["id"]!!.jsonPrimitive.content }, made.map { it.id })
        assertEquals(expected.map { it["amount"]!!.jsonPrimitive.long }, made.map { it.amount.minor })
        assertEquals(expected.map { it["counterpartyId"]!!.jsonPrimitive.content }, made.map { it.counterparty?.id })
        assertEquals(network["incomingBalanceDelta"]!!.jsonPrimitive.long, core.getWallet().balance.minor - before)
        assertEquals(listOf("sim-000002", "sim-000001"), core.getTransactions(null, 2, null).items.map { it.id })
        core.resetData(DatasetConfig.DEFAULT)
        assertEquals("sim-000001", core.simulateIncomingTransfer().id)
    }

    // ── time zones (ADR-0006) ──────────────────────────────────────────────

    @Test
    fun timeZoneEdges() = runTest {
        for (case in timeZones["cases"]!!.jsonArray.map { it.jsonObject }) {
            val name = case["name"]!!.jsonPrimitive.content
            val c = PocketlyCore.create(JvmDatabaseDrivers(), MemorySecureStore())
            c.setTimeZone(case["zone"]!!.jsonPrimitive.content)
            val txs = case["transactions"]!!.jsonArray.map {
                (TransactionDtoValidator.validate(it) as TransactionDtoValidator.Result.Valid).value
            }
            c.resetData(
                DatasetConfig(seed = 1, transactionCount = 1, nowMillis = case["nowMillis"]!!.jsonPrimitive.long, extraTransactions = txs),
            )

            val expected = case["expected"]!!.jsonObject
            assertEquals(expected["usedToday"]!!.jsonPrimitive.long, c.getWallet().usedToday.minor, "$name usedToday")
            for ((month, want) in expected["months"]!!.jsonObject) {
                val s = c.computeSpendingSummary(month)
                val w = want.jsonObject
                assertEquals(w["totalSpent"]!!.jsonPrimitive.long, s.totalSpent.minor, "$name $month totalSpent")
                assertEquals(w["transactionCount"]!!.jsonPrimitive.int, s.transactionCount, "$name $month count")
                val wantDays = w["byDay"]!!.jsonArray.map { d -> d.jsonArray.let { it[0].jsonPrimitive.content to it[1].jsonPrimitive.long } }
                assertEquals(wantDays, s.byDay.map { it.date to it.spent.minor }, "$name $month byDay")
            }
        }
    }

    @Test
    fun unknownTimeZonesAreRejected() {
        for (zone in timeZones["invalidZones"]!!.jsonArray) {
            val e = assertFailsWith<CoreException> { core.setTimeZone(zone.jsonPrimitive.content) }
            assertEquals(ErrorCode.INVALID_ARGUMENT, e.code)
        }
    }

    @Test
    fun liveClockReportsCurrentTime() = runTest {
        core.resetData(DatasetConfig(seed = 42, transactionCount = 10, nowMillis = null))
        val before = System.currentTimeMillis()
        val updatedAt = core.getWallet().updatedAt
        kotlin.test.assertTrue(updatedAt in before..System.currentTimeMillis())
    }

    // ── Invest prices (stream.json, ADR-0018, ADR-0019) ─────────────────────

    private val stream = fixture("stream.json")

    @Test
    fun priceMarkets() {
        assertEquals(stream["markets"], JsonArray(PriceFeedLimits.MARKETS.map { it.toJson() }))
    }

    @Test
    fun priceStreamFixtures() = priceStreamChecks()

    /** ADR-0019 §3: no locale anywhere. On an Indonesian phone String.format would write "64123,45". */
    @Test
    fun priceStreamFixturesInIndonesianLocale() {
        val saved = Locale.getDefault()
        try {
            Locale.setDefault(Locale.forLanguageTag("id-ID"))
            assertEquals("1,50", String.format("%.2f", 1.5)) // the locale really is in effect
            priceStreamChecks()
        } finally {
            Locale.setDefault(saved)
        }
    }

    private fun priceStreamChecks() {
        val parse = stream["parse"]!!.jsonObject
        val parseMarkets = parse["symbols"]!!.strings().map(PriceFeedLimits::market)
        for (case in parse["cases"]!!.jsonArray.map { it.jsonObject }) {
            val parser = TradeParser(parseMarkets)
            val actual = JsonArray(
                case["steps"]!!.jsonArray.map { step ->
                    if (step is JsonObject) {
                        JsonArray(parser.snapshot(step["snapshot"]!!.jsonPrimitive.content).map { it.toJson() })
                    } else {
                        parser.parse(step.jsonPrimitive.content)?.toJson() ?: JsonNull
                    }
                },
            )
            assertEquals(case["expect"], actual, "parse: ${case["name"]}")
        }

        val windows = stream["windows"]!!.jsonObject
        val windowMarkets = windows["symbols"]!!.strings().map(PriceFeedLimits::market)
        val interval = windows["intervalMs"]!!.jsonPrimitive.int
        for (case in windows["cases"]!!.jsonArray.map { it.jsonObject }) {
            val events = case["events"]!!.jsonArray.map { it.jsonObject }
            val finite = case["finite"]!!.jsonPrimitive.boolean
            for (stepped in listOf(false, true)) {
                val got = runWindows(windowMarkets, interval, events, finite, stepped)
                assertEquals(case["expect"], JsonArray(got.map { it.toJson() }), "windows${if (stepped) " in 10 ms steps" else ""}: ${case["name"]}")
            }
        }

        for (case in stream["klines"]!!.jsonArray.map { it.jsonObject }) {
            val text = case["text"]!!.jsonPrimitive.content
            val expect = case["expect"]!!
            if (expect is JsonPrimitive) {
                assertEquals(ErrorCode.valueOf(expect.content), assertFailsWith<CoreException> { parseKlines(text) }.code, "klines: ${case["name"]}")
            } else {
                assertEquals(expect, JsonArray(parseKlines(text).map { it.toJson() }), "klines: ${case["name"]}")
            }
        }

        val stats = stream["stats"]!!.jsonObject
        val statsMarkets = stats["symbols"]!!.strings().map(PriceFeedLimits::market)
        for (case in stats["cases"]!!.jsonArray.map { it.jsonObject }) {
            val text = case["text"]!!.jsonPrimitive.content
            val expect = case["expect"]!!
            if (expect is JsonPrimitive) {
                assertEquals(ErrorCode.valueOf(expect.content), assertFailsWith<CoreException> { parseStats(text, statsMarkets) }.code, "stats: ${case["name"]}")
            } else {
                assertEquals(expect, JsonArray(parseStats(text, statsMarkets).map { it.toJson() }), "stats: ${case["name"]}")
            }
        }

        val simStats = stream["simulatedStats"]!!.jsonObject
        val simNow = simStats["nowMs"]!!.jsonPrimitive.long
        assertEquals(simStats["stats"], JsonArray(PriceFeedLimits.MARKETS.map { simulatedStats(it, simNow).toJson() }), "simulated stats")

        for (h in stream["history"]!!.jsonArray.map { it.jsonObject }) {
            val points = simulatedHistory(
                PriceFeedLimits.market(h["symbol"]!!.jsonPrimitive.content),
                PriceRange.valueOf(h["range"]!!.jsonPrimitive.content),
                h["nowMs"]!!.jsonPrimitive.long,
            )
            assertEquals(h["candles"], JsonArray(points.map { it.toJson() }), "history ${h["symbol"]} ${h["range"]}")
        }

        val backoff = stream["backoff"]!!.jsonObject
        val rng = SeededRandom(backoff["seed"]!!.jsonPrimitive.int)
        val delays = backoff["delaysMs"]!!.jsonArray.map { it.jsonPrimitive.long }
        assertEquals(delays, delays.indices.map { backoffDelay(it, rng) }, "backoff")

        for (feed in stream["feeds"]!!.jsonArray.map { it.jsonObject }) {
            val name = feed["name"]!!.jsonPrimitive.content
            val options = feed["options"]!!.jsonObject
            fun option(key: String) = options[key]?.jsonPrimitive?.int
            val config = FeedConfig.of(
                feed["symbols"]!!.strings(),
                null,
                option("ticksPerSymbolPerSecond"),
                option("batchIntervalMs"),
                option("durationMs"),
                option("seed"),
            )
            val messages = generateMessages(config)
            assertEquals(feed["messageCount"]!!.jsonPrimitive.int, messages.size, name)
            assertEquals(feed["messagesHash"]!!.jsonPrimitive.long, fnv1a(messages.joinToString("\n")), name)
            val first = (feed["messages"] ?: feed["firstMessages"])!!.strings()
            assertEquals(first, messages.take(first.size), name)
            for (r in feed["rejected"]!!.jsonArray.map { it.jsonObject }) {
                assertEquals(r["text"]!!.jsonPrimitive.content, messages[r["i"]!!.jsonPrimitive.int], name)
            }
            val s = PriceStream(config.markets, config.batchIntervalMs, PriceConnection.LIVE)
            val source = feedSource(config, FeedGenerator(config))
            while (true) {
                val t = source.peekTime() ?: break
                s.receive(source.take(), t)
            }
            assertEquals(feed["batches"], JsonArray(s.finish().map { it.toJson() }), name)
        }
    }

    private fun runWindows(markets: List<PriceMarket>, interval: Int, events: List<JsonObject>, finite: Boolean, stepped: Boolean): List<PriceBatch> {
        val s = PriceStream(markets, interval, PriceConnection.LIVE)
        fun apply(e: JsonObject) {
            val at = e["T"]!!.jsonPrimitive.long
            when {
                "text" in e -> s.receive(e["text"]!!.jsonPrimitive.content, at)
                "connection" in e -> s.setConnection(PriceConnection.valueOf(e["connection"]!!.jsonPrimitive.content), at)
                else -> s.snapshot(e["snapshot"]!!.jsonPrimitive.content, at)
            }
        }
        if (!stepped) {
            events.forEach(::apply)
            return if (finite) s.finish() else s.closeDue(Long.MAX_VALUE)
        }
        val last = events.last()["T"]!!.jsonPrimitive.long
        val out = ArrayList<PriceBatch>()
        var i = 0
        for (t in 0L..1000L step 10) {
            while (i < events.size && events[i]["T"]!!.jsonPrimitive.long <= t) apply(events[i++])
            out += if (finite && t >= last) s.finish() else s.closeDue(t)
        }
        return out
    }
}

private fun JsonElement.strings(): List<String> = jsonArray.map { it.jsonPrimitive.content }

/** FNV-1a 32-bit over UTF-16 code units, as stream.json's generator. */
private fun fnv1a(text: String): Long {
    var h = 0x811c9dc5.toInt()
    for (c in text) {
        h = h xor c.code
        h *= 0x01000193
    }
    return h.toLong() and 0xFFFF_FFFFL
}

// ── Domain → JSON, in exactly the shape core-contract's TS types use (absent = omitted) ──

private fun JsonObject.Companion.of(vararg pairs: Pair<String, Any?>): JsonObject = buildJsonObject {
    for ((k, v) in pairs) {
        when (v) {
            null -> Unit
            is JsonElement -> put(k, v)
            is String -> put(k, v)
            is Number -> put(k, v)
            is Boolean -> put(k, v)
            is Enum<*> -> put(k, v.name)
            else -> error("unsupported $v")
        }
    }
}

private fun Counterparty.toJson() = JsonObject.of("kind" to kind, "id" to id, "name" to name, "phone" to phone)

private fun Wallet.toJson() = JsonObject.of(
    "id" to id, "balance" to balance.minor, "dailyLimit" to dailyLimit.minor,
    "usedToday" to usedToday.minor, "updatedAt" to updatedAt,
)

private fun Transaction.toJson() = JsonObject.of(
    "id" to id, "idempotencyKey" to idempotencyKey, "type" to type, "category" to category,
    "amount" to amount.minor, "counterparty" to counterparty?.toJson(), "note" to note, "status" to status,
    "failureReason" to failureReason, "createdAt" to createdAt, "updatedAt" to updatedAt,
)

private fun TransactionPage.toJson() =
    JsonObject.of("items" to JsonArray(items.map { it.toJson() }), "nextCursor" to nextCursor)

private fun CategoryTotal.toJson() = JsonObject.of("category" to category, "total" to total.minor, "count" to count)
private fun DayTotal.toJson() = JsonObject.of("date" to date, "spent" to spent.minor, "income" to income.minor)
private fun BalanceCheck.toJson() = JsonObject.of(
    "ledgerBalance" to ledgerBalance.minor, "walletBalance" to walletBalance.minor, "consistent" to consistent,
)

private fun SpendingSummary.toJson() = JsonObject.of(
    "month" to month, "totalSpent" to totalSpent.minor, "totalIncome" to totalIncome.minor, "net" to net.minor,
    "transactionCount" to transactionCount,
    "byCategory" to JsonArray(byCategory.map { it.toJson() }),
    "byDay" to JsonArray(byDay.map { it.toJson() }),
    "balanceCheck" to balanceCheck.toJson(),
)

private fun IngestResult.toJson() = JsonObject.of(
    "accepted" to accepted, "rejected" to rejected, "duplicates" to duplicates,
    "errors" to buildJsonArray { errors.forEach { add(JsonObject.of("index" to it.index, "reason" to it.reason)) } },
)

private fun MoneyParseResult.toJson() = JsonObject.of("ok" to ok, "minor" to minor?.minor, "error" to error)

private fun PriceTick.toJson() =
    JsonObject.of("symbol" to symbol, "price" to price.minor, "changeBps" to changeBps, "tradeId" to tradeId)

private fun PriceCandle.toJson() = JsonObject.of(
    "t" to t,
    "open" to open.minor,
    "high" to high.minor,
    "low" to low.minor,
    "close" to close.minor,
    "quoteVolume" to quoteVolume.minor,
)

private fun PriceStats.toJson() = JsonObject.of(
    "symbol" to symbol,
    "open" to open.minor,
    "high" to high.minor,
    "low" to low.minor,
    "last" to last.minor,
    "volume" to volume,
    "quoteVolume" to quoteVolume.minor,
)

private fun PriceMarket.toJson() = JsonObject.of("code" to code, "name" to name, "symbol" to symbol, "basePrice" to basePrice.minor)

private fun PriceBatch.toJson() = JsonObject.of(
    "window" to window,
    "ticks" to JsonArray(ticks.map { it.toJson() }),
    "messagesParsed" to messagesParsed,
    "messagesRejected" to messagesRejected,
    "connection" to connection,
    "final" to final,
)

