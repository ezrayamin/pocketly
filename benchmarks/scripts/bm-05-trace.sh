#!/usr/bin/env bash
# BM-05's diagnostic trace (docs/benchmarking.md §6, "BM-05 diagnostic trace"): atrace around each
# iteration of the perf builds launched with `trace=true` (bench/benchTrace.ts markers). A
# diagnostic, not a measured session: no Flashlight, nothing goes into the comparison tables.
#
#   benchmarks/scripts/bm-05-trace.sh <results-dir> [smoke | runs]
#
#   smoke    one replay-100 iteration per build, to check that the markers and ART's GC sections
#            are in the trace (benchmarks/scripts/trace/bm05_check.py); not classified
#   runs     (default) idle × IDLE_N per build, then replay-100 alternating js, kmp until each build
#            has SLOW_TARGET slow taps (input delay > 33.4 ms, from the probe) or MAX_N iterations
#
# - Install the perf APKs with the trace markers first; same checklist as a session (§4.2). The
#   replay server runs on this Mac (caffeinate), the 40 °C gate (COOL_C) runs before every iteration.
# - Per iteration, in <results-dir>/bm-05-trace-<run>/<build>/: <n>.txt (the probe), <n>.atrace.gz
#   (atrace text: sched, freq, idle, dalvik, view, input, the app's own sections), <n>.cpufreq
#   (every core's current and max frequency just before the trace starts).
# - Then: python3 benchmarks/scripts/trace/bm05_taps.py <results-dir>
#
# Env: IDLE_N (default 3), MAX_N (default 10), SLOW_TARGET (default 20), COOL_C (default 40),
# PORT (default 8765), ATRACE_KB (per-CPU buffer, default 16384).
set -euo pipefail

OUT_DIR="${1:?usage: bm-05-trace.sh <results-dir> [smoke|runs]}"
MODE="${2:-runs}"
IDLE_N="${IDLE_N:-3}"
MAX_N="${MAX_N:-10}"
SLOW_TARGET="${SLOW_TARGET:-20}"
COOL_C="${COOL_C:-40}"
PORT="${PORT:-8765}"
ATRACE_KB="${ATRACE_KB:-16384}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
STREAM="$HERE/bm-05-stream.sh"
CATEGORIES="sched freq idle dalvik view input"
case "$MODE" in smoke | runs) ;; *) echo "mode must be smoke or runs" >&2; exit 1 ;; esac

adb get-state >/dev/null
mkdir -p "$OUT_DIR"
[ -f "$OUT_DIR/device.json" ] || EXPECTED_HZ="${EXPECTED_HZ:-120}" "$HERE/device-info.sh" "$OUT_DIR"
caffeinate -dimsu -w $$ &

pkg_of() { [ "$1" = jsCore ] && echo com.pocketly.js || echo com.pocketly.kmp; }
battery_c() { adb shell dumpsys battery | awk -F': ' '/^ *temperature:/ {printf "%.1f", $2 / 10}'; }

cool_down() {
  local t
  t=$(battery_c)
  while awk -v t="$t" -v c="$COOL_C" 'BEGIN {exit !(t > c)}'; do
    echo "  cooling: battery $t °C > $COOL_C °C"
    adb shell input keyevent KEYCODE_HOME
    sleep 30
    t=$(battery_c)
  done
  echo "  battery $t °C"
}

SERVER_PID=""
stop_server() {
  adb shell atrace --async_stop >/dev/null 2>&1 || true
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
    SERVER_PID=""
  fi
  adb reverse --remove "tcp:$PORT" >/dev/null 2>&1 || true
}
trap stop_server EXIT

start_server() { # <rate> <log>
  (cd "$ROOT" && exec "$ROOT/node_modules/.bin/tsx" benchmarks/scripts/replay-server.ts --rate "$1" --port "$PORT") >"$2" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 40); do
    curl -fsS "http://localhost:$PORT/health" >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  echo "✗ the replay server didn't start (see $2)" >&2
  exit 1
}

# One traced iteration: prepare (not traced), atrace on, run, atrace off and pulled, verify (probe).
# Prints the iteration's slow taps; a failed iteration's files are removed and it prints nothing.
iteration() { # <build> <run> <dir>
  local pkg dir n remote
  pkg=$(pkg_of "$1")
  dir="$3"
  mkdir -p "$dir"
  n=$(printf '%02d' $(($(find "$dir" -maxdepth 1 -name '[0-9]*.txt' | wc -l | tr -d ' ') + 1)))
  remote=/data/local/tmp/bm05-trace.txt
  cool_down >&2
  COORDS="$dir/../coords-$1.txt" PORT="$PORT" TRACE=1 "$STREAM" "$pkg" "$2" prepare >&2
  adb shell 'for c in /sys/devices/system/cpu/cpu[0-9]*; do echo "${c##*/} $(cat $c/cpufreq/scaling_cur_freq) $(cat $c/cpufreq/cpuinfo_max_freq)"; done' >"$dir/$n.cpufreq"
  adb shell atrace --async_start -b "$ATRACE_KB" -a "$pkg" $CATEGORIES >/dev/null
  COORDS="$dir/../coords-$1.txt" PORT="$PORT" TRACE=1 "$STREAM" "$pkg" "$2" run >&2
  adb shell atrace --async_stop -o "$remote" >/dev/null
  adb pull "$remote" "$dir/$n.atrace" >/dev/null
  adb shell rm -f "$remote"
  gzip -f "$dir/$n.atrace"
  if ! COORDS="$dir/../coords-$1.txt" PROBE_DIR="$dir" PORT="$PORT" TRACE=1 "$STREAM" "$pkg" "$2" verify >&2; then
    echo "  ✗ iteration failed verify: not used" >&2
    rm -f "$dir/$n.atrace.gz" "$dir/$n.cpufreq"
    return 0
  fi
  python3 - "$dir/$n.txt" <<'PY'
import re, sys
taps = re.search(r'(?:^|;)taps=([^;]*)', open(sys.argv[1]).read())[1].split(',')
print(sum(1 for t in taps if t.split(':')[1] != '-' and float(t.split(':')[1]) > 33.4))
PY
}

calibrate() { # <build> <run> <raw>
  COORDS="$3/coords-$1.txt" PORT="$PORT" TRACE=1 "$STREAM" "$(pkg_of "$1")" "$2" calibrate
}

traced_run() { # <run> <per-build iterations, or 0 = until SLOW_TARGET>
  local run="$1" n="$2" raw slow_js=0 slow_kmp=0 i_js=0 i_kmp=0 s failed=0
  raw="$OUT_DIR/bm-05-trace-$run"
  mkdir -p "$raw"
  [ "${run%-*}" = replay ] && start_server "${run##*-}" "$raw/replay-server.log"
  echo "▸ $run: calibration (not traced)"
  for build in jsCore kmpCore; do calibrate "$build" "$run" "$raw"; done
  while :; do
    local more=0
    for build in jsCore kmpCore; do
      if [ "$build" = jsCore ]; then i=$i_js; slow=$slow_js; else i=$i_kmp; slow=$slow_kmp; fi
      if [ "$n" -gt 0 ]; then [ "$i" -lt "$n" ] || continue
      else [ "$i" -lt "$MAX_N" ] && [ "$slow" -lt "$SLOW_TARGET" ] || continue; fi
      more=1
      echo "▸ $run $build iteration $((i + 1))"
      s=$(iteration "$build" "$run" "$raw/$build")
      if [ -z "$s" ]; then
        failed=$((failed + 1))
        [ "$failed" -lt 3 ] || { echo "✗ three iterations failed verify: stopping" >&2; exit 1; }
        continue
      fi
      echo "  slow taps: $s"
      if [ "$build" = jsCore ]; then i_js=$((i_js + 1)); slow_js=$((slow_js + s)); else i_kmp=$((i_kmp + 1)); slow_kmp=$((slow_kmp + s)); fi
    done
    [ "$more" = 1 ] || break
  done
  stop_server
  echo "▸ $run done: jsCore $i_js iterations, $slow_js slow taps; kmpCore $i_kmp, $slow_kmp"
}

if [ "$MODE" = smoke ]; then
  traced_run replay-100 1
else
  traced_run idle "$IDLE_N"
  traced_run replay-100 0
fi
