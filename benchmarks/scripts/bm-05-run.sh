#!/usr/bin/env bash
# BM-05: Flashlight over bm-05-stream.sh, both builds, every run (docs/benchmarking.md §4.3, §6;
# ADR-0020).
#
#   benchmarks/scripts/bm-05-run.sh <results-dir> [blocks=5] [iterations-per-block=2] \
#     [runs="idle replay-20 replay-100 replay-400 staged-20 staged-100 staged-400 idle-end"]
#
# - Install the perf APKs first (launch arguments, §5.3). No PIN: skipLock. USB only: replay goes
#   over `adb reverse` (re-created and checked every iteration), and the bench checklist keeps
#   airplane mode on. The Mac is kept awake (caffeinate) for as long as this runs.
# - About two hours with the default runs (7 × (calibration + warm-up + 20 measured) at ~45 s,
#   plus cooling, most of it at 4,000/s). A session may be split into sittings by passing a
#   subset of runs, on the same builds and setup.
# - Replay runs start the replay server (replay-server.ts) on the Mac for their rate and stop it
#   after; its log is <run dir>/replay-server.log.
# - Each iteration: cold start on the Invest tab with `stream=<run>`, until the bench panel says
#   Start, as Flashlight's --beforeEachCommand; Start, 7 × (row → detail, Back) and the rest of
#   the 20 s stream as the measured --testCommand; the probe as --afterEachCommand.
# - Per run, in the order given: one calibration and one unrecorded warm-up per build, then
#   blocks alternating js, kmp, js, kmp… (§4.2), each after the battery is at most COOL_C °C
#   (default 40).
# - Raw: <results-dir>/bm-05-<run>/<block>-<build>.json (Flashlight),
#   bm-05-<run>/probe/<block>-<build>/<n>.txt (+ <n>.server.json), temperatures.csv, meta.json.
#   Never edited by hand.
set -euo pipefail

OUT_DIR="${1:?usage: bm-05-run.sh <results-dir> [blocks] [iterations-per-block] [runs]}"
BLOCKS="${2:-5}"
PER_BLOCK="${3:-2}"
RUNS="${4:-idle replay-20 replay-100 replay-400 staged-20 staged-100 staged-400 idle-end}"
COOL_C="${COOL_C:-40}"
PORT="${PORT:-8765}"
FLASHLIGHT="${FLASHLIGHT:-$HOME/.flashlight/bin/flashlight}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
STREAM="$HERE/bm-05-stream.sh"

adb get-state >/dev/null
[ -f "$OUT_DIR/device.json" ] || "$HERE/device-info.sh" "$OUT_DIR"
# The replay server runs on this Mac: keep it awake (display, idle, disk, system, user) while this runs.
caffeinate -dimsu -w $$ &

pkg_of() { [ "$1" = jsCore ] && echo com.pocketly.js || echo com.pocketly.kmp; }
battery_c() { adb shell dumpsys battery | awk -F': ' '/^ *temperature:/ {printf "%.1f", $2 / 10}'; }

cool_down() { # <raw> <block> <build>: wait until ≤ COOL_C, then record the start temperature
  local t
  t=$(battery_c)
  while awk -v t="$t" -v c="$COOL_C" 'BEGIN {exit !(t > c)}'; do
    echo "  cooling: battery $t °C > $COOL_C °C"
    adb shell input keyevent KEYCODE_HOME
    sleep 30
    t=$(battery_c)
  done
  echo "  battery $t °C"
  echo "$2,$3,$t,$(date -u +%Y-%m-%dT%H:%M:%SZ)" >>"$1/temperatures.csv"
}

SERVER_PID=""
stop_server() {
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

for run in $RUNS; do
  feed="${run%-*}"
  rate="${run##*-}"
  case "$run" in idle | idle-end) feed=idle; rate=0 ;; esac
  raw="$OUT_DIR/bm-05-$run"
  mkdir -p "$raw"
  [ -f "$raw/temperatures.csv" ] || echo "block,build,startC,at" >"$raw/temperatures.csv"
  [ "$feed" = replay ] && start_server "$rate" "$raw/replay-server.log"

  echo "▸ $run: calibration + warm-up (not recorded)"
  for build in jsCore kmpCore; do
    pkg=$(pkg_of $build)
    COORDS="$raw/coords-$build.txt" PORT="$PORT" "$STREAM" "$pkg" "$run" calibrate
    COORDS="$raw/coords-$build.txt" PORT="$PORT" "$STREAM" "$pkg" "$run" all
  done

  for block in $(seq 1 "$BLOCKS"); do
    for build in jsCore kmpCore; do
      pkg=$(pkg_of $build)
      tag="$(printf '%02d' "$block")-$build"
      echo "▸ $run block $block/$BLOCKS $build × $PER_BLOCK"
      cool_down "$raw" "$block" "$build"
      COORDS="$raw/coords-$build.txt" PROBE_DIR="$raw/probe/$tag" PORT="$PORT" "$FLASHLIGHT" test \
        --bundleId "$pkg" \
        --skipRestart \
        --beforeEachCommand "$STREAM $pkg $run prepare" \
        --testCommand "$STREAM $pkg $run run" \
        --afterEachCommand "$STREAM $pkg $run verify" \
        --iterationCount "$PER_BLOCK" \
        --resultsFilePath "$raw/$tag.json" \
        --resultsTitle "BM-05 $run $build (block $block)"
    done
  done
  stop_server

  cat >"$raw/meta.json" <<JSON
{ "scenario": "BM-05-$run", "warmup": 1, "blocks": $BLOCKS, "iterationsPerBlock": $PER_BLOCK,
  "order": "alternating blocks js,kmp", "coolDownToC": $COOL_C,
  "tool": "Flashlight test (--skipRestart, prepare/verify outside the measured command) + adb input at fixed times (bm-05-stream.sh); taps, cadence and lag from the Invest tab's bench probe",
  "measured": "Start → 7 × (row → detail at +1.5 s + 2.5 s·k, Back 1.25 s later) → until +22 s; the 20 s stream ends inside it",
  "feed": { "kind": "$feed", "source": "$(case $feed in replay) echo LIVE ;; staged) echo SIMULATED ;; *) echo none ;; esac)",
            "transport": "$(case $feed in replay) echo "the core's WebSocket to replay-server.ts over adb reverse :$PORT" ;; staged) echo "BenchCore.prepareStream, the core's 10 ms timer" ;; *) echo "none: the control, the same taps with no stream" ;; esac)",
            "markets": 10, "ticksPerSymbolPerSecond": $rate, "messagesPerSecond": $((rate * 10)),
            "batchIntervalMs": 250, "durationMs": 20000, "seed": 1, "stressTest": $([ "$rate" = 400 ] && echo true || echo false) },
  "statsAndHistory": "SIMULATED; each market's DAY history generated before Start (ADR-0020 §5)",
  "build": "perf", "adbTransport": "${ANDROID_SERIAL:-default}",
  "at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)" }
JSON
  echo "▸ raw results in $raw"
done
