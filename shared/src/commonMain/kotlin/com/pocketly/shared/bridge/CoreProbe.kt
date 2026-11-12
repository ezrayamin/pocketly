package com.pocketly.shared.bridge

import com.pocketly.shared.domain.CoreException
import com.pocketly.shared.domain.IngestResult
import kotlinx.coroutines.CancellationException

/**
 * Benchmark-only access to one core, for the `pocketly-shared-bench` module (perf builds,
 * benchmarking.md §5.2). It reaches the core's replica and timings, which the core keeps internal.
 * Release code never calls it, so R8 removes it, and the ingest path only it reaches, from
 * release APKs (benchmarks/scripts/check-release-clean.sh checks the mapping).
 */
class CoreProbe(private val core: PocketlyCore) {
    /** Time inside the core of the most recent computeSpendingSummary, ingest or batch format. */
    fun lastComputeMs(): Double = core.computeMs

    /** Database time of that same call (ADR-0009: the engines differ between builds). */
    fun lastStorageMs(): Double = core.storageMs

    /** BM-04: the core's validator, then its replica; compute and storage timed separately. */
    @Throws(CoreException::class, CancellationException::class)
    suspend fun ingestTransactions(json: String): IngestResult = core.ingestTransactions(json)

    /** BM-06 batched: the core's formatMoney over every amount, timed as compute. */
    fun formatMoneyBatch(minors: LongArray): List<String> = core.formatMoneyBatch(minors)

    /** BM-05 staged feed: generates it now, for the next matching SIMULATED subscription (ADR-0020 §2). */
    @Throws(CoreException::class)
    fun prepareStream(symbols: List<String>, ticksPerSymbolPerSecond: Int?, batchIntervalMs: Int?, durationMs: Int?, seed: Int?) =
        core.stagePriceFeed(symbols, ticksPerSymbolPerSecond, batchIntervalMs, durationMs, seed)

    /** BM-05 replay: LIVE goes to this localhost server from now on (ADR-0020 §4). */
    @Throws(CoreException::class)
    fun usePriceServer(streamUrl: String, restUrl: String) = core.usePriceServer(streamUrl, restUrl)
}
