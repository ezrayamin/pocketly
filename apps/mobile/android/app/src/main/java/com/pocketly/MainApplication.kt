package com.pocketly

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactPackage
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages
          // Flavor-specific (src/jsCore | src/kmpCore): each core's own packages in, the other's out.
          .filterNot { it.javaClass.name in CorePackages.excludedPackageClasses }
          .toMutableList()
          .apply {
            addAll(CorePackages.packages)
            addAll(benchPackages())
          },
    )
  }

  /**
   * Perf builds only (app/build.gradle): the benchmark Nitro object (BuildConfig.BENCH_PACKAGE,
   * kmpCorePerf) and BM-05's trace markers (BuildConfig.TRACE_PACKAGE, both perf builds). Release
   * has neither, and no benchmark code to load.
   */
  private fun benchPackages(): List<ReactPackage> =
    listOfNotNull(BuildConfig.BENCH_PACKAGE, BuildConfig.TRACE_PACKAGE)
      .map { Class.forName(it).getDeclaredConstructor().newInstance() as ReactPackage }

  override fun onCreate() {
    super.onCreate()
    loadReactNative(this)
  }
}
