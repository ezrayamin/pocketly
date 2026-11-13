#!/usr/bin/env bash
# BM-05 profiling: Hermes's sampling profiler (`profile=true`) around replay runs of the perf
# builds, symbolicated with each build's source map. A diagnostic, not a measured session: no
# Flashlight, nothing goes into the comparison tables.
#
#   benchmarks/scripts/bm-05-profile.sh <out-dir> [run=replay-100] [off-iterations=3] [on-iterations=2]
#
# - Install the perf APKs built with profileStart/profileStop first, and keep their source maps
#   (apps/mobile/android/app/build/generated/sourcemaps/react/<flavor>Perf/): the symbolication
#   needs the maps of the installed bundles.
# - Per build: calibrate, then the iterations (renderOpt off, then on), alternating builds, with
#   jittered taps (§4.4) and the 40 °C gate. Each iteration: <out>/<build>-<opt>-<n>.cpuprofile.gz
#   (symbolicated Chrome trace JSON, opens in Perfetto or chrome://tracing) and <n>.txt (the probe).
# - Then: python3 benchmarks/scripts/bm05_profile.py <out-dir>
set -euo pipefail

OUT="${1:?usage: bm-05-profile.sh <out-dir> [run] [off] [on]}"
RUN="${2:-replay-100}"
OFF_N="${3:-3}"
ON_N="${4:-2}"
PORT="${PORT:-8765}"
COOL_C="${COOL_C:-40}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
STREAM="$HERE/bm-05-stream.sh"
MAPS="$ROOT/apps/mobile/android/app/build/generated/sourcemaps/react"

adb get-state >/dev/null
mkdir -p "$OUT"
caffeinate -dimsu -w $$ &
pkg_of() { [ "$1" = jsCore ] && echo com.pocketly.js || echo com.pocketly.kmp; }
battery_c() { adb shell dumpsys battery | awk -F': ' '/^ *temperature:/ {printf "%.1f", $2 / 10}'; }

SERVER_PID=""
stop_server() {
  [ -n "$SERVER_PID" ] && { kill "$SERVER_PID" 2>/dev/null || true; wait "$SERVER_PID" 2>/dev/null || true; }
  adb reverse --remove "tcp:$PORT" >/dev/null 2>&1 || true
}
trap stop_server EXIT
if [ "${RUN%-*}" = replay ]; then
  (cd "$ROOT" && exec "$ROOT/node_modules/.bin/tsx" benchmarks/scripts/replay-server.ts --rate "${RUN##*-}" --port "$PORT") >"$OUT/replay-server.log" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 40); do curl -fsS "http://localhost:$PORT/health" >/dev/null 2>&1 && break; sleep 0.5; done
fi

for build in jsCore kmpCore; do
  COORDS="$OUT/coords-$build.txt" PORT="$PORT" "$STREAM" "$(pkg_of $build)" "$RUN" calibrate
done

one() { # <build> <opt> <n>
  local pkg remote t
  pkg=$(pkg_of "$1")
  remote="/sdcard/Android/data/$pkg/files/bm05.cpuprofile"
  t=$(battery_c)
  while awk -v t="$t" -v c="$COOL_C" 'BEGIN {exit !(t > c)}'; do
    echo "  cooling: $t °C"; adb shell input keyevent KEYCODE_HOME; sleep 30; t=$(battery_c)
  done
  echo "▸ $1 renderOpt=$2 #$3 (battery $t °C)"
  adb shell rm -f "$remote"
  COORDS="$OUT/coords-$1.txt" PROBE_DIR="$OUT/probe-$1-$2" PORT="$PORT" PROFILE=1 TAP_JITTER_MS=250 RENDER_OPT="$2" \
    "$STREAM" "$pkg" "$RUN" all
  adb pull "$remote" "$OUT/$1-$2-$3.cpuprofile" >/dev/null
  node "$ROOT/node_modules/metro-symbolicate/src/index.js" "$MAPS/${1}Perf/index.android.bundle.map" "$OUT/$1-$2-$3.cpuprofile" >/dev/null
  gzip -f "$OUT/$1-$2-$3.cpuprofile"
}

for opt in off on; do
  n=$([ "$opt" = off ] && echo "$OFF_N" || echo "$ON_N")
  for i in $(seq 1 "$n"); do
    for build in jsCore kmpCore; do one "$build" "$opt" "$i"; done
  done
done
echo "▸ profiles in $OUT"
