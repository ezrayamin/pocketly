package com.pocketly.shared.data

import com.pocketly.shared.security.MemorySecureStore
import com.pocketly.shared.bridge.CoreProbe
import com.pocketly.shared.bridge.PocketlyCore
import com.pocketly.shared.data.db.JvmDatabaseDrivers
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import com.pocketly.shared.domain.CoreException
import com.pocketly.shared.domain.DatasetConfig
import com.pocketly.shared.domain.ErrorCode
import com.pocketly.shared.domain.NetworkMode
import com.pocketly.shared.domain.NetworkSimulation
import com.pocketly.shared.domain.PriceBatch
import com.pocketly.shared.domain.PriceConnection
import com.pocketly.shared.domain.PriceRange
import com.pocketly.shared.domain.TransactionStatus
import com.pocketly.shared.domain.TxFilter
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.test.runTest
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/** Behaviour checks on in-memory SQLite. Exact-value parity is in contract/ContractFixturesTest. */
class PocketlyCoreTest {
    private val core = PocketlyCore.create(JvmDatabaseDrivers(), MemorySecureStore())

    /** On the test scheduler, so latencies and timeouts run on virtual time. */
    private fun TestScope.virtualTimeCore() = PocketlyCore.create(JvmDatabaseDrivers(), DatasetConfig.DEFAULT, StandardTestDispatcher(testScheduler), MemorySecureStore())

    @Test
    fun walletBalanceMatchesLedger() = runTest {
        core.getWallet() // cached
        core.getTransactions(null, 20, null) // replica synced
        val summary = core.computeSpendingSummary("2026-09")
        assertTrue(summary.balanceCheck.consistent)
        assertEquals(core.getWallet().balance, summary.balanceCheck.walletBalance)
    }

    @Test
    fun paginationHasNoDuplicates() = runTest {
        val ids = mutableListOf<String>()
        var cursor: String? = null
        do {
            val page = core.getTransactions(cursor, 17, null)
            ids += page.items.map { it.id }
            cursor = page.nextCursor
        } while (cursor != null)
        assertEquals(DatasetConfig.DEFAULT.transactionCount, ids.size)
        assertEquals(ids.size, ids.toSet().size)
    }

    @Test
    fun filterAppliesToEveryItem() = runTest {
        val page = core.getTransactions(null, 100, TxFilter(statuses = listOf(TransactionStatus.PENDING)))
        assertTrue(page.items.all { it.status == TransactionStatus.PENDING })
    }

    @Test
    fun errorsCarryCodes() = runTest {
        assertEquals(ErrorCode.NOT_FOUND, assertFailsWith<CoreException> { core.getTransaction("nope") }.code)
        assertEquals(ErrorCode.INVALID_ARGUMENT, assertFailsWith<CoreException> { core.getTransactions(null, 0, null) }.code)
        assertEquals(ErrorCode.INVALID_ARGUMENT, assertFailsWith<CoreException> { core.getTransactions("x", 20, null) }.code)
        assertEquals(ErrorCode.INVALID_ARGUMENT, assertFailsWith<CoreException> { CoreProbe(core).ingestTransactions("{") }.code)
        assertEquals(ErrorCode.INVALID_ARGUMENT, assertFailsWith<CoreException> { core.computeSpendingSummary("2026-13") }.code)
    }

    // Prices (ADR-0018, ADR-0019). Real time: the feed's clock is TimeSource.Monotonic, not runTest's.

    @Test
    fun priceStreamEndsWithOneFinalBatch() = runBlocking {
        val batches = withTimeout(10_000) { core.priceBatches(listOf("BTC", "ETH"), null, 50, 100, 500, 3).toList() }
        assertEquals(1, batches.count { it.final })
        assertTrue(batches.last().final)
        assertTrue(batches.dropLast(1).all { it.ticks.isNotEmpty() })
        assertTrue(batches.all { it.connection == PriceConnection.LIVE })
        assertEquals(batches.map { it.window }.sorted(), batches.map { it.window })
        // 2 markets × 50/s × 0.5 s
        assertEquals(50, batches.last().messagesParsed + batches.last().messagesRejected)
    }

    @Test
    fun callbackSubscriptionCancels() = runBlocking {
        val first = CompletableDeferred<PriceBatch>()
        val count = AtomicInteger()
        val sub = core.subscribePrices(listOf("SOL"), null, 100, 50, null, 1) {
            count.incrementAndGet()
            first.complete(it)
        }
        assertEquals("SOL", withTimeout(5_000) { first.await() }.ticks.first().symbol)
        sub.cancel()
        delay(50) // a batch already handed over may still land
        val seen = count.get()
        delay(300)
        assertEquals(seen, count.get())
    }

    @Test
    fun dropReconnectsASimulatedFeedWithASnapshot() = runBlocking {
        val got = java.util.concurrent.CopyOnWriteArrayList<PriceBatch>()
        // 1 trade/s per market: without the snapshot, the first LIVE batch would rarely have both.
        val sub = core.subscribePrices(listOf("BTC", "PAXG"), null, 1, 50, null, 1) { got += it }
        delay(200)
        core.dropPriceConnection()
        delay(1_600) // the first backoff for seed 1 is 1,090 ms
        sub.cancel()
        val down = got.indexOfFirst { it.connection == PriceConnection.RECONNECTING }
        assertTrue(down > 0)
        assertTrue(got[down].ticks.isEmpty())
        val back = got.withIndex().first { (i, b) -> i > down && b.connection == PriceConnection.LIVE }.value
        // The snapshot gives every market a price at once (a trade in the same window may replace it).
        assertEquals(listOf("BTC", "PAXG"), back.ticks.map { it.symbol })
    }

    @Test
    fun priceHistoryFollowsTheDeveloperMenu() = runTest {
        assertEquals(60, core.getPriceHistory("BTC", PriceRange.HOUR, null).candles.size)
        assertEquals(listOf("PAXG", "BTC"), core.getPriceStats(listOf("PAXG", "BTC"), null).map { it.symbol })
        core.setNetworkSimulation(NetworkSimulation(NetworkMode.OFFLINE, failureRatePercent = 0))
        assertEquals(ErrorCode.NETWORK_UNAVAILABLE, assertFailsWith<CoreException> { core.getPriceHistory("BTC", PriceRange.HOUR, null) }.code)
        core.setNetworkSimulation(NetworkSimulation(NetworkMode.ALWAYS_FAIL, failureRatePercent = 0))
        assertEquals(ErrorCode.SERVER_ERROR, assertFailsWith<CoreException> { core.getPriceHistory("BTC", PriceRange.HOUR, null) }.code)
        assertEquals(ErrorCode.SERVER_ERROR, assertFailsWith<CoreException> { core.getPriceStats(listOf("BTC"), null) }.code)
        core.setNetworkSimulation(NetworkSimulation(NetworkMode.NORMAL, failureRatePercent = 0))
        assertEquals(ErrorCode.INVALID_ARGUMENT, assertFailsWith<CoreException> { core.getPriceHistory("DOGE", PriceRange.HOUR, null) }.code)
    }

    // BM-05 bench entry points (ADR-0020): the staged feed and the replay server.

    @Test
    fun stagedFeedGivesTheSameBatchesOnce() = runBlocking {
        val fresh = withTimeout(10_000) { core.priceBatches(listOf("PAXG"), null, 20, 100, 300, 9).toList() }
        CoreProbe(core).prepareStream(listOf("PAXG"), 20, 100, 300, 9)
        val staged = withTimeout(10_000) { core.priceBatches(listOf("PAXG"), null, 20, 100, 300, 9).toList() }
        assertEquals(fresh, staged)
        assertEquals(6, staged.last().messagesParsed + staged.last().messagesRejected) // 1 market × 20/s × 0.3 s
    }

    @Test
    fun benchPriceArgumentsAreChecked() {
        val probe = CoreProbe(core)
        val bad = listOf<() -> Unit>(
            { probe.prepareStream(listOf("BTC"), null, null, null, null) }, // no durationMs
            { probe.prepareStream(listOf("DOGE"), null, null, 1_000, null) },
            { probe.usePriceServer("wss://data-stream.binance.vision/stream", "https://data-api.binance.vision") },
            { probe.usePriceServer("ws://example.com:8765/stream", "http://localhost:8765") },
            { probe.usePriceServer("ws://localhost:8765/stream", "http://localhost:8765/api") },
            { probe.usePriceServer("ws://localhost:8765/stream?streams=x", "http://localhost:8765") },
        )
        for (call in bad) assertEquals(ErrorCode.INVALID_ARGUMENT, assertFailsWith<CoreException> { call() }.code)
        probe.usePriceServer("ws://127.0.0.1:8765/stream", "http://127.0.0.1:8765")
    }

    @Test
    fun usePriceServerSendsLiveToTheReplayServer() = runBlocking {
        val urls = java.util.concurrent.CopyOnWriteArrayList<String>()
        val gotSnapshot = CompletableDeferred<Unit>()
        core.priceTransportOverride = object : com.pocketly.shared.sync.PriceTransport {
            override fun connect(url: String, listener: com.pocketly.shared.sync.PriceSocketListener): com.pocketly.shared.sync.PriceSocket {
                urls += url
                listener.onOpen()
                return com.pocketly.shared.sync.PriceSocket { }
            }
            override suspend fun get(url: String): String {
                urls += url
                gotSnapshot.complete(Unit)
                return "[]"
            }
        }
        CoreProbe(core).usePriceServer("ws://localhost:8765/stream", "http://localhost:8765")
        val sub = core.subscribePrices(listOf("BTC", "ETH"), com.pocketly.shared.domain.PriceSource.LIVE, null, null, null, null) { }
        withTimeout(5_000) { gotSnapshot.await() }
        sub.cancel()
        assertEquals(
            listOf(
                "ws://localhost:8765/stream?streams=btcusdt@trade/ethusdt@trade",
                "http://localhost:8765/api/v3/ticker/price?symbols=%5B%22BTCUSDT%22%2C%22ETHUSDT%22%5D",
            ),
            urls.toList(),
        )
    }

    @Test
    fun badPriceArgumentsAreInvalid() {
        val bad = listOf<() -> Unit>(
            { core.priceBatches(emptyList(), null, null, null, null, null) },
            { core.priceBatches(listOf("BTC", "BTC"), null, null, null, null, null) },
            { core.priceBatches(listOf("DOGE"), null, null, null, null, null) },
            { core.priceBatches(listOf("BTCUSDT"), null, null, null, null, null) },
            { core.priceBatches(listOf("BTC"), null, 401, null, null, null) },
            { core.priceBatches(listOf("BTC"), null, null, 49, null, null) },
            { core.priceBatches(listOf("BTC"), null, null, null, 60_001, null) },
        )
        for (call in bad) assertEquals(ErrorCode.INVALID_ARGUMENT, assertFailsWith<CoreException> { call() }.code)
    }

    // Timing on runTest's virtual clock (the JS mirror uses Jest fake timers).

    @Test
    fun slowModeAnswersAfterTwoToFiveSeconds() = runTest {
        val core = virtualTimeCore()
        core.setNetworkSimulation(NetworkSimulation(NetworkMode.SLOW, failureRatePercent = 0))
        core.getTransactions(null, 1, null) // let the databases open first
        val start = testScheduler.currentTime
        core.getWallet()
        assertTrue(testScheduler.currentTime - start in 2_000L..5_000L)
    }

    @Test
    fun timeoutModeFailsWithNetworkTimeoutAfterTenSeconds() = runTest {
        val core = virtualTimeCore() // nothing cached yet, so the timeout is an error
        core.setNetworkSimulation(NetworkSimulation(NetworkMode.TIMEOUT, failureRatePercent = 0))
        val start = testScheduler.currentTime
        assertEquals(ErrorCode.NETWORK_TIMEOUT, assertFailsWith<CoreException> { core.getWallet() }.code)
        assertEquals(10_000L, testScheduler.currentTime - start)
    }

    @Test
    fun normalLatencyIsExact() = runTest {
        val core = virtualTimeCore()
        core.setNetworkSimulation(NetworkSimulation(NetworkMode.NORMAL, failureRatePercent = 0, normalLatencyMs = 300))
        val start = testScheduler.currentTime
        core.getWallet()
        assertEquals(300L, testScheduler.currentTime - start)
    }

    @Test
    fun computeTimingIsRecorded() = runTest {
        core.resetData(DatasetConfig(seed = 7, transactionCount = 10_000, nowMillis = DatasetConfig.DEFAULT.nowMillis))
        core.computeSpendingSummary("2026-09")
        assertTrue(CoreProbe(core).lastComputeMs() > 0.0)
    }
}
