@file:OptIn(ExperimentalForeignApi::class)

package com.pocketly.shared.sync

import com.pocketly.shared.domain.NetworkMode
import com.pocketly.shared.domain.PriceBatch
import com.pocketly.shared.domain.PriceConnection
import com.pocketly.shared.domain.PriceSource
import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.cinterop.toKString
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import platform.posix.getenv
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The iOS transport (NSURLSession, ADR-0019 §6) against the real exchange. Off by default: tests
 * don't touch the network. Run it with
 *   SIMCTL_CHILD_POCKETLY_LIVE_PRICES=1 ./gradlew iosSimulatorArm64Test --tests '*LiveBinanceIosTest*'
 * on a network without a TLS-intercepting proxy (the simulator rejects its certificate).
 */
class LiveBinanceIosTest {
    private val enabled = getenv("POCKETLY_LIVE_PRICES")?.toKString() == "1"

    @Test
    fun streamsAndReadsStatsFromBinance() = runBlocking {
        if (!enabled) return@runBlocking
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val config = FeedConfig.of(listOf("BTC", "ETH", "PAXG"), PriceSource.LIVE, batchIntervalMs = 250, seed = 1)
            println("LiveBinanceIosTest: GET ${UrlSessionPriceTransport.get(snapshotUrl(config)).take(120)}")
            val batches = Channel<PriceBatch>(Channel.UNLIMITED)
            val env = object : PriceEnv {
                override fun networkMode() = NetworkMode.NORMAL
            }
            val feed = liveFeed(config, env, UrlSessionPriceTransport, scope) { batches.trySend(it) }
            var last: PriceBatch? = null
            withTimeout(20_000) {
                while (true) {
                    val b = batches.receive()
                    last = b
                    if (b.connection == PriceConnection.LIVE && b.ticks.isNotEmpty()) break
                }
            }
            withTimeoutOrNull(3_000) { while (true) last = batches.receive() }
            feed.unsubscribe()
            val l = last!!
            println("LiveBinanceIosTest: parsed ${l.messagesParsed}, rejected ${l.messagesRejected}, last ${l.ticks}")
            assertTrue(l.messagesParsed > 0)
            assertEquals(0, l.messagesRejected)

            val stats = parseStats(UrlSessionPriceTransport.get(snapshotUrl(config).replace("ticker/price", "ticker/24hr")), config.markets)
            println("LiveBinanceIosTest: stats $stats")
            assertEquals(listOf("BTC", "ETH", "PAXG"), stats.map { it.symbol })
        } finally {
            scope.cancel()
        }
    }
}

