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
# - device.json is written with EXPECTED_HZ (default 120), so it stops here unless the refresh
#   rate setting is exactly that (§7 checklist).
# - Raw: <results-dir>/bm-05-<run>/<block>-<build>.json (Flashlight),
#   bm-05-<run>/probe/<block>-<build>/<n>.txt (+ <n>.server.json), temperatures.csv, meta.json.
#   Never edited by hand.
# - TAP_JITTER_MS (§4.4: 250 from the jittered-tap check on) reaches bm-05-stream.sh through
#   Flashlight's environment and is recorded in meta.json.
# - RENDER_AB=1 (the rendering before/after, §6): every build runs as two conditions from the same
#   APK, renderOpt=off and renderOpt=on, alternating inside each block (off, on in odd blocks; on,
#   off in even ones), each with its own warm-up; raw files are <block>-<build>-<off|on>. Needs perf
#   builds from before ADR-0021 (the tags bench/2026-11-13_mid-02 to bench/2026-11-14_mid-02): the
#   app has one rendering since, and rejects the renderOpt launch argument.
# - BUILDS (default "jsCore kmpCore"): the builds each block runs, in order. The rendering
#   confirmatory test (§6) runs BUILDS=jsCore only.
set -euo pipefail

OUT_DIR="${1:?usage: bm-05-run.sh <results-dir> [blocks] [iterations-per-block] [runs]}"
BLOCKS="${2:-5}"
PER_BLOCK="${3:-2}"
RUNS="${4:-idle replay-20 replay-100 replay-400 staged-20 staged-100 staged-400 idle-end}"
COOL_C="${COOL_C:-40}"
BUILDS="${BUILDS:-jsCore kmpCore}"
PORT="${PORT:-8765}"
FLASHLIGHT="${FLASHLIGHT:-$HOME/.flashlight/bin/flashlight}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
STREAM="$HERE/bm-05-stream.sh"

adb get-state >/dev/null
[ -f "$OUT_DIR/device.json" ] || EXPECTED_HZ="${EXPECTED_HZ:-120}" "$HERE/device-info.sh" "$OUT_DIR"
# The replay server runs on this Mac: keep it awake (display, idle, disk, system, user) while this runs.
caffeinate -dimsu -w $$ &

# The conditions a build runs in a block: one (no renderOpt argument) unless RENDER_AB=1, then
# off and on, in an order that alternates with the block.
conditions() { # <block> → "none" (one condition, no argument), or "off on" / "on off"
  if [ "${RENDER_AB:-0}" != 1 ]; then echo none
  elif [ $(($1 % 2)) = 1 ]; then echo "off on"
  else echo "on off"; fi
}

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
  for build in $BUILDS; do
    pkg=$(pkg_of $build)
    COORDS="$raw/coords-$build.txt" PORT="$PORT" "$STREAM" "$pkg" "$run" calibrate
    for opt in $(conditions 1); do
      [ "$opt" = none ] && opt=""
      COORDS="$raw/coords-$build.txt" PORT="$PORT" RENDER_OPT="$opt" "$STREAM" "$pkg" "$run" all
    done
  done

  for block in $(seq 1 "$BLOCKS"); do
    for build in $BUILDS; do
      pkg=$(pkg_of $build)
      for opt in $(conditions "$block"); do
        [ "$opt" = none ] && opt=""
        tag="$(printf '%02d' "$block")-$build${opt:+-$opt}"
        echo "▸ $run block $block/$BLOCKS $build${opt:+ renderOpt=$opt} × $PER_BLOCK"
        cool_down "$raw" "$block" "$build${opt:+-$opt}"
        COORDS="$raw/coords-$build.txt" PROBE_DIR="$raw/probe/$tag" PORT="$PORT" RENDER_OPT="$opt" "$FLASHLIGHT" test \
          --bundleId "$pkg" \
          --skipRestart \
          --beforeEachCommand "$STREAM $pkg $run prepare" \
          --testCommand "$STREAM $pkg $run run" \
          --afterEachCommand "$STREAM $pkg $run verify" \
          --iterationCount "$PER_BLOCK" \
          --resultsFilePath "$raw/$tag.json" \
          --resultsTitle "BM-05 $run $build${opt:+ renderOpt=$opt} (block $block)"
      done
    done
  done
  stop_server

  BUILDS="$BUILDS" "$HERE/bm-05-meta.sh" "$raw" "$run" "$BLOCKS" "$PER_BLOCK" "$COOL_C" "$PORT"
  echo "▸ raw results in $raw"
done
