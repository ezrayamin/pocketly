package com.pocketly.benchmark

import androidx.benchmark.macro.junit4.BaselineProfileRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * BM-09's profile, the Jetpack way: cold start → Home rendered (the BM-01 journey), recorded with
 * BaselineProfileRule. Run it against a non-minified perf APK (`-PperfNoMinify`) so the rules carry
 * source names.
 *
 * On the vivo V2538 (Android 16) this hangs like Macrobenchmark does (checked 2026-11-20,
 * benchmarks/results/2026-11-20_diag-06: no progress after 3 s, app never launched), so the
 * profiles in the repo come from `benchmarks/scripts/bm-09-profile.sh`, which runs the same steps
 * over adb (ADR-0022). Kept for devices where it works. On Android 14+ also strip the APK's
 * embedded profile first, or the dump includes the libraries' rules (ADR-0022 §3).
 *
 * Instrumentation args: targetPackage com.pocketly.js | com.pocketly.kmp (required).
 */
@RunWith(AndroidJUnit4::class)
class BaselineProfileGenerator {
    @get:Rule
    val rule = BaselineProfileRule()

    private val targetPackage = requireNotNull(InstrumentationRegistry.getArguments().getString("targetPackage")) {
        "-e targetPackage is required"
    }

    @Test
    fun startup() = rule.collect(packageName = targetPackage, maxIterations = 10, stableIterations = 3) {
        pressHome()
        // perf builds read launch arguments (benchmarking.md §5.3); without this the PIN gate shows.
        startActivityAndWait { it.putExtra("pocketly.skipLock", "true") }
        val drawn = device.wait(Until.hasObject(By.res("balance").textStartsWith("$")), 10_000)
        assertTrue("Home never rendered a balance in $targetPackage", drawn)
    }
}
