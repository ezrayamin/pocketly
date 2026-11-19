#!/usr/bin/env bash
# simpleperf one cold start of the installed com.pocketly.kmp, report samples by dso
PKG=com.pocketly.kmp
adb shell am force-stop $PKG; sleep 2
adb shell rm -f /data/local/tmp/perf.data
adb shell "simpleperf record --app $PKG -e cpu-clock -f 4000 --duration 4 -o /data/local/tmp/perf.data" > /dev/null 2>&1 &
sleep 1.5
adb shell am start -W -n $PKG/com.pocketly.MainActivity -e pocketly.skipLock true >/dev/null
wait
adb shell "simpleperf report -i /data/local/tmp/perf.data --sort dso" 2>/dev/null | tr -d '\r' | awk '/Samples:/{s=$2} /base.odex/{o+=$1} /libart.so/{a+=$1} /jit/{j+=$1} /boot.*\.oat/{b+=$1} END{printf "samples=%s odex=%.1f%% libart=%.1f%% jit=%.1f%% boot.oat=%.1f%%\n", s,o,a,j,b}'
