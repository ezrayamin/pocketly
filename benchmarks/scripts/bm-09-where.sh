#!/usr/bin/env bash
# BM-09 mechanism check (ADR-0022; not a measurement of H7): where does a cold start's code run,
# with and without the baseline profile? For each build × compilation (verify, speed-profile from
# the APK's profile), a fresh install, one launch, then N cold starts sampled with simpleperf
# (cpu-clock 4 kHz, 4 s from just before `am start`, all of the app's threads; perf builds are
# profileable). Samples are grouped by shared object: the app's compiled code is base.odex, the
# interpreter is libart.so, JIT code is the jit cache.
#
#   benchmarks/scripts/bm-09-where.sh <results-dir> [n=2]
#
# Writes <results-dir>/bm-09-where/<build>-<compilation>-<i>.txt (simpleperf report --sort dso)
# and summary.txt. Uses the arm64 perf APKs in the build folder, like bm-01-startup.sh.
set -euo pipefail

OUT="${1:?usage: bm-09-where.sh <results-dir> [n]}/bm-09-where"
N="${2:-2}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
APK_DIR="$ROOT/apps/mobile/android/app/build/outputs/apk"
mkdir -p "$OUT"
: > "$OUT/summary.txt"

pkg_of() { [ "$1" = jsCore ] && echo com.pocketly.js || echo com.pocketly.kmp; }
launch() { adb shell am start -W -n "$1/com.pocketly.MainActivity" -e pocketly.skipLock true >/dev/null; }

for build in jsCore kmpCore; do
  pkg=$(pkg_of $build)
  for mode in verify speed-profile; do
    adb uninstall "$pkg" >/dev/null 2>&1 || true
    adb install "$APK_DIR/$build/perf/app-$build-arm64-v8a-perf.apk" >/dev/null
    if [ "$mode" = speed-profile ]; then
      r=$(adb shell am broadcast -a androidx.profileinstaller.action.INSTALL_PROFILE \
        "$pkg/androidx.profileinstaller.ProfileInstallReceiver" | tr -d '\r' | sed -nE 's/.*result=(-?[0-9]+).*/\1/p')
      [ "$r" = 1 ] || { echo "✗ $build: INSTALL_PROFILE returned '$r'" >&2; exit 1; }
    fi
    adb shell cmd package compile -f -m "$mode" "$pkg" >/dev/null
    launch "$pkg"; sleep 4 # first launch: replica seed/sync, as BM-01's warm-up
    for i in $(seq 1 "$N"); do
      adb shell am force-stop "$pkg"; sleep 2
      adb shell rm -f /data/local/tmp/bm09.perf.data
      adb shell "simpleperf record --app $pkg -e cpu-clock -f 4000 --duration 4 -o /data/local/tmp/bm09.perf.data" >/dev/null 2>&1 &
      sleep 1.5
      launch "$pkg"
      wait
      f="$OUT/$build-$mode-$i.txt"
      adb shell "simpleperf report -i /data/local/tmp/bm09.perf.data --sort dso" 2>/dev/null | tr -d '\r' > "$f"
      awk -v id="$build $mode $i" '/Samples:/{s=$2} /base\.odex/{o+=$1} /libart\.so/{a+=$1} /jit/{j+=$1}
        END{printf "%-28s samples=%5s  base.odex=%5.1f%%  libart (interpreter)=%5.1f%%  jit=%4.1f%%\n", id, s, o, a, j}' "$f" | tee -a "$OUT/summary.txt"
    done
    adb shell am force-stop "$pkg"
  done
done
