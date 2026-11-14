package com.pocketly.benchtrace

import android.os.Trace
import com.facebook.hermes.instrumentation.HermesSamplingProfiler
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

/**
 * BM-05's diagnostic trace markers (docs/benchmarking.md §6, "BM-05 diagnostic trace"): perf
 * builds only (this source set), in both flavors, so jsCore and kmpCore mark the same points.
 * JS calls these synchronously on the JS thread (apps/mobile/src/bench/benchTrace.ts), so each
 * section lands on that thread in `atrace -a <package>`. Called only with the `trace=true` launch
 * argument; release has neither this class nor its package (check-release-clean.sh).
 */
@ReactModule(name = PocketlyBenchTraceModule.NAME)
class PocketlyBenchTraceModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = NAME

  /** A section on the calling thread; sections nest, so every begin needs its end in order. */
  @ReactMethod(isBlockingSynchronousMethod = true)
  fun begin(name: String): Boolean {
    Trace.beginSection(name)
    return true
  }

  @ReactMethod(isBlockingSynchronousMethod = true)
  fun end(): Boolean {
    Trace.endSection()
    return true
  }

  /** A section that needn't nest (a render that may end in a later task): matched by name and cookie. */
  @ReactMethod(isBlockingSynchronousMethod = true)
  fun beginAsync(name: String, cookie: Double): Boolean {
    Trace.beginAsyncSection(name, cookie.toInt())
    return true
  }

  @ReactMethod(isBlockingSynchronousMethod = true)
  fun endAsync(name: String, cookie: Double): Boolean {
    Trace.endAsyncSection(name, cookie.toInt())
    return true
  }

  @ReactMethod(isBlockingSynchronousMethod = true)
  fun counter(name: String, value: Double): Boolean {
    Trace.setCounter(name, value.toLong())
    return true
  }

  /**
   * BM-05 profiling (the `profile=true` launch argument): Hermes's sampling profiler for the run's
   * stream, written as Chrome trace JSON to the app's external files dir (`adb pull`-able:
   * /sdcard/Android/data/<package>/files/bm05.cpuprofile). Returns the path.
   */
  @ReactMethod(isBlockingSynchronousMethod = true)
  fun profileStart(): Boolean {
    HermesSamplingProfiler.enable()
    return true
  }

  @ReactMethod(isBlockingSynchronousMethod = true)
  fun profileStop(): String {
    val dir = reactApplicationContext.getExternalFilesDir(null) ?: reactApplicationContext.filesDir
    val path = java.io.File(dir, "bm05.cpuprofile").path
    HermesSamplingProfiler.disable()
    HermesSamplingProfiler.dumpSampledTraceToFile(path)
    return path
  }

  companion object {
    const val NAME = "PocketlyBenchTrace"
  }
}

/** Registered by MainApplication from BuildConfig.TRACE_PACKAGE (perf builds). */
class PocketlyBenchTracePackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    if (name == PocketlyBenchTraceModule.NAME) PocketlyBenchTraceModule(reactContext) else null

  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
    mapOf(
      PocketlyBenchTraceModule.NAME to
        ReactModuleInfo(PocketlyBenchTraceModule.NAME, PocketlyBenchTraceModule::class.java.name, false, false, false, false),
    )
  }
}
