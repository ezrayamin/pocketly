# Perf builds only (app/build.gradle): MainApplication loads BuildConfig.TRACE_PACKAGE by name.
-keep class com.pocketly.benchtrace.PocketlyBenchTracePackage { <init>(); }
