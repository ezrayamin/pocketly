#!/usr/bin/env bash
# BM-05: the Invest tab's price stream (docs/benchmarking.md §6, ADR-0020), driven with plain adb
# input. bm-05-run.sh runs it under Flashlight as three steps:
#
#   bm-05-stream.sh <package> <run> prepare     cold start on the Invest tab with `stream=<run>`;
#                                               wait until the bench panel says Start (replay:
#                                               the core points at the replay server; staged: the
#                                               feed is staged) (--beforeEachCommand, not measured)
#   bm-05-stream.sh <package> <run> run         Start, then 7 × (a row → its detail, Back), then
#                                               wait past the stream's 20 s (--testCommand: measured)
#   bm-05-stream.sh <package> <run> verify      fails unless the run took in the whole feed with no
#                                               drop; saves the probe (and the replay server's
#                                               stats) (--afterEachCommand, not measured)
#   bm-05-stream.sh <package> <run> calibrate   one cold start and one detail, with screen dumps,
#                                               to find Start, the rows and Back
#   bm-05-stream.sh <package> <run> [all]       prepare, run, verify
#
# <run> is idle (the control: the same taps, no stream), idle-end (the same, at the end of a session:
# the drift check) or <feed>-<rate>: replay-20 | replay-100 | replay-400 | staged-20 | staged-100 |
# staged-400.
# Replay needs the replay server running on the Mac (bm-05-run.sh starts it); prepare sets up
# `adb reverse` for it.
#
# As in BM-07 (Maestro dies on the vivo V2538), `run` never reads the phone: everything is tapped
# at coordinates `calibrate` found, at fixed times, so every iteration makes the same gestures.
# The probe is read after the run with uiautomator (not logcat: this ROM rate-limits app logging).
# No PIN: skipLock.
#
# Env: COORDS (default $TMPDIR/bm-05-<package>.coords), PROBE_DIR (verify saves each iteration's
# probe there as <n>.txt, and the server's stats as <n>.server.json), ROWS (the 7 markets tapped,
# in order; default below), PORT (default 8765), TRACE (set: launch with `trace=true`, the
# diagnostic trace markers; bm-05-trace.sh only, never in a measured session), TAP_JITTER_MS (the
# jittered-tap check only, §6: each tap moved later by a uniform random 0–TAP_JITTER_MS; offsets
# saved as <n>.jitter in PROBE_DIR), RENDER_OPT (on | off: launch with `renderOpt=<value>`, the
# rendering before/after, §6; verify fails unless the probe reports the same), PROFILE (set: launch
# with `profile=true`, Hermes's sampling profiler around the run; a diagnostic only).
set -euo pipefail

PKG="${1:?usage: bm-05-stream.sh <package> <run> [prepare|run|verify|calibrate|all]}"
RUN="${2:?usage: bm-05-stream.sh <package> <feed>-<rate> [step]}"
STEP="${3:-all}"
PORT="${PORT:-8765}"
COORDS="${COORDS:-${TMPDIR:-/tmp}/bm-05-$PKG.coords}"
ACTIVITY="com.pocketly.MainActivity"
# The foreground check (foreground.sh, §4.2): marked when the measured steps start, checked in verify.
FG="$(cd "$(dirname "$0")" && pwd)/foreground.sh"
FG_FILE="${TMPDIR:-/tmp}/fg-$PKG.since"
# 7 rounds, each a different market, top and bottom of the list alternating.
read -r -a ROWS <<<"${ROWS:-BTC LTC ETH BCH BNB PAXG SOL}"
# Seconds after Start: round k opens at OPEN0 + k·ROUND, Back follows BACK_AFTER later. The last
# Back is at +17.75 s, inside the 20 s stream; the run ends at END_S.
OPEN0=1.5
ROUND=2.5
BACK_AFTER=1.25
END_S=22
case "$RUN" in idle | idle-end | replay-20 | replay-100 | replay-400 | staged-20 | staged-100 | staged-400) ;; *) echo "run must be idle, idle-end or replay|staged-20|100|400" >&2; exit 1 ;; esac
# What the app is launched with: idle-end is the idle run again.
APP_RUN="$RUN"
[ "$RUN" = idle-end ] && APP_RUN=idle
FEED="${APP_RUN%-*}"

launch() {
  adb shell am force-stop "$PKG"
  adb shell input keyevent KEYCODE_WAKEUP
  adb shell am start -W -n "$PKG/$ACTIVITY" \
    -e pocketly.stream "$APP_RUN" -e pocketly.tab invest -e pocketly.skipLock true \
    ${TRACE:+-e pocketly.trace true} ${PROFILE:+-e pocketly.profile true} ${RENDER_OPT:+-e pocketly.renderOpt "$RENDER_OPT"} >/dev/null
}

dump() { # → the screen's XML on stdout, or nothing: uiautomator gives up while the screen keeps
  # changing (prices flash during a run), so the old file is removed first and never read again
  adb shell rm -f /sdcard/bm05.xml
  adb shell uiautomator dump /sdcard/bm05.xml >/dev/null 2>&1 || true
  adb shell cat /sdcard/bm05.xml 2>/dev/null || true
}

wait_probe() { # → the probe text once the run is over (up to <tries> × 0.5 s), or nothing. The
  # asset detail shows it too, with ";screen=detail" (a run that ended with the detail open), and
  # that one wins over the Invest tab's.
  local xml probe
  for _ in $(seq 1 "$1"); do
    xml=$(dump)
    probe=$(python3 -c '
import html, re, sys
found = [html.unescape(m) for m in re.findall(r"content-desc=\"stream-probe ([^\"]*)\"", sys.stdin.read())]
print(next((p for p in found if p.endswith(";screen=detail")), found[0] if found else ""))' <<<"$xml")
    [ -n "$probe" ] && { echo "$probe"; return 0; }
    sleep 0.5
  done
}

center() { # <resource-id> < xml → "x y", or nothing
  python3 -c '
import re, sys
xml, rid = sys.stdin.read(), sys.argv[1]
m = re.search(r"resource-id=\"%s\"[^>]*?bounds=\"\[(\d+),(\d+)\]\[(\d+),(\d+)\]\"" % re.escape(rid), xml)
if m: print((int(m[1]) + int(m[3])) // 2, (int(m[2]) + int(m[4])) // 2)' "$1"
}

row_point() { # <code> < xml → "x y" on the row's name (left quarter: clear of the Pay button), or
  # nothing if the row isn't fully clear of the tab bar (its top minus 40 px)
  python3 -c '
import re, sys
xml, code = sys.stdin.read(), sys.argv[1]
def box(rid):
    m = re.search(r"resource-id=\"%s\"[^>]*?bounds=\"\[(\d+),(\d+)\]\[(\d+),(\d+)\]\"" % re.escape(rid), xml)
    return tuple(map(int, m.groups())) if m else None
row, tab = box("invest-row-" + code), box("tab-home")
if row and tab and row[3] < tab[1] - 40:
    print(row[0] + (row[2] - row[0]) // 4, (row[1] + row[3]) // 2)' "$1"
}

evidence() { # <why>: what the phone showed when an iteration failed
  local dir="${PROBE_DIR:-${TMPDIR:-/tmp}}/failures/$(date +%H%M%S)"
  mkdir -p "$dir"
  echo "$1" >"$dir/why.txt"
  dump >"$dir/screen.xml"
  adb exec-out screencap -p >"$dir/screen.png"
  echo "  evidence in $dir" >&2
}

server_stats() { # [reset] → the replay server's stats JSON
  curl -fsS "http://localhost:$PORT/stats${1:+?reset=1}"
}

wait_ready() { # the bench panel says Start once replay is pointed / the feed is staged
  local xml
  for _ in $(seq 1 60); do
    xml=$(dump)
    grep -q 'resource-id="stream-start"' <<<"$xml" && grep -q 'text="Start"' <<<"$xml" && return 0
    if grep -q 'resource-id="stream-failed"' <<<"$xml"; then
      echo "✗ $PKG $RUN: the bench panel failed before Start" >&2
      evidence "stream-failed before Start"
      exit 1
    fi
    if grep -q 'resource-id="launch-args-error"' <<<"$xml"; then
      echo "✗ $PKG: launch arguments rejected (a release build, or an old perf build?)" >&2
      evidence "launch arguments rejected"
      exit 1
    fi
    sleep 0.5
  done
  echo "✗ $PKG $RUN: Start never appeared" >&2
  evidence "no Start"
  exit 1
}

tap() { # <name>: from the calibrated coordinates
  local xy
  xy=$(awk -v id="$1" '$1 == id {print $2, $3; exit}' "$COORDS")
  [ -n "$xy" ] || { echo "✗ $PKG: no coordinates for $1 (run calibrate)" >&2; exit 1; }
  adb shell input tap $xy
}

adb_alive() { # adbd on the vivo V2538 sometimes stops answering while USB stays attached
  timeout 15 adb shell true >/dev/null 2>&1 && return 0
  echo "  adb not answering, reconnecting" >&2
  adb reconnect >/dev/null 2>&1
  sleep 5
  timeout 15 adb shell true >/dev/null 2>&1 || { echo "✗ adb lost the device" >&2; exit 1; }
}

prepare() {
  adb_alive
  # The previous app goes first, so nothing it does lands in this iteration's server stats.
  adb shell am force-stop "$PKG"
  if [ "$FEED" = replay ]; then
    # Every iteration: an `adb reconnect` (here or anywhere) drops reverse mappings.
    adb reverse "tcp:$PORT" "tcp:$PORT" >/dev/null
    adb reverse --list | grep -q "tcp:$PORT tcp:$PORT" || { echo "✗ adb reverse tcp:$PORT is missing" >&2; exit 1; }
    server_stats reset >/dev/null || { echo "✗ no replay server on :$PORT (bm-05-run.sh starts it)" >&2; exit 1; }
  fi
  launch
  wait_ready
  sleep 1 # the first render settles; a tap right after it was sometimes lost (BM-07)
}

calibrate() {
  rm -f "$COORDS"
  prepare
  local xml
  xml=$(dump)
  echo "start $(center stream-start <<<"$xml")" >>"$COORDS"
  # The rows are found once a run is over, laid out as while streaming: before Start a replay
  # run shows "Reconnecting…", which goes once the stream is live and moves every row up (and
  # uiautomator can't read the screen while prices flash).
  tap start
  sleep 20
  [ -n "$(wait_probe 30)" ] || { echo "✗ $PKG $RUN: the calibration run never finished" >&2; evidence "calibration run"; exit 1; }
  xml=$(dump)
  for code in "${ROWS[@]}"; do echo "row-$code $(row_point "$code" <<<"$xml")" >>"$COORDS"; done
  # Back: open the first row's detail, find Back, go back.
  tap "row-${ROWS[0]}" 2>/dev/null || true
  sleep 2
  xml=$(dump)
  echo "back $(center asset-back <<<"$xml")" >>"$COORDS"
  tap back 2>/dev/null || true # the on-screen Back: a hardware BACK on the tab would background the app
  sleep 1
  adb shell am force-stop "$PKG"
  if awk 'NF != 3 {bad = 1} END {exit !bad}' "$COORDS"; then
    echo "✗ $PKG: a control was not found (rows must be on screen, clear of the tab bar; set ROWS)" >&2
    cat "$COORDS" >&2
    exit 1
  fi
  echo "✓ $PKG: calibrated $(wc -l <"$COORDS" | tr -d ' ') controls → $COORDS"
}

# QUICK=1 (bm-05-stress.sh only, never in a measured session): instead of the 7 rounds, quick
# open/Back cycles through ROWS until +18.5 s, Back 0.5–0.9 s after its open and the next open
# 0.35–0.75 s after that (uniform).
sent() { # <kind>: log a tap the runner sent, in seconds after Start, to <n>.sent in PROBE_DIR
  [ -n "${SENT_FILE:-}" ] && python3 -c 'import sys, time; print("%s@%.0f" % (sys.argv[1], (time.time() - float(sys.argv[2])) * 1000))' "$1" "$t0" >>"$SENT_FILE"
  return 0
}

run() {
  local t0 k n offsets=()
  SENT_FILE=""
  if [ -n "${PROBE_DIR:-}" ]; then
    mkdir -p "$PROBE_DIR"
    n=$(printf '%02d' $(($(find "$PROBE_DIR" -maxdepth 1 -name '[0-9]*.txt' | wc -l | tr -d ' ') + 1)))
    SENT_FILE="$PROBE_DIR/$n.sent"
    : >"$SENT_FILE"
  fi
  # TAP_JITTER_MS (the jittered-tap check only): each tap moved later by its own uniform offset in
  # [0, TAP_JITTER_MS), drawn before Start and saved as <n>.jitter in PROBE_DIR (seconds, in tap order).
  if [ "${TAP_JITTER_MS:-0}" != 0 ]; then
    read -r -a offsets <<<"$(python3 -c 'import random, sys; print(" ".join("%.3f" % random.uniform(0, float(sys.argv[1]) / 1000) for _ in range(int(sys.argv[2]))))' "$TAP_JITTER_MS" $((2 * ${#ROWS[@]})))"
    [ -n "${PROBE_DIR:-}" ] && echo "${offsets[*]}" >"$PROBE_DIR/$n.jitter"
  fi
  "$FG" mark >"$FG_FILE"
  t0=$(python3 -c 'import time; print(time.time())')
  at() { # <seconds after Start>: sleep until then
    python3 -c 'import sys, time; d = float(sys.argv[1]) + float(sys.argv[2]) - time.time(); time.sleep(max(0, d))' "$t0" "$1"
  }
  tap start
  if [ "${QUICK:-0}" = 1 ]; then
    local t=$OPEN0 i=0
    while python3 -c "import sys; sys.exit(not float(sys.argv[1]) < 18.5)" "$t"; do
      at "$t"
      tap "row-${ROWS[$((i % ${#ROWS[@]}))]}"; sent open
      t=$(python3 -c "import random; print($t + random.uniform(0.5, 0.9))")
      at "$t"
      tap back; sent back
      t=$(python3 -c "import random; print($t + random.uniform(0.35, 0.75))")
      i=$((i + 1))
    done
  else
    for k in $(seq 0 $((${#ROWS[@]} - 1))); do
      at "$(python3 -c "print($OPEN0 + $k * $ROUND + ${offsets[$((2 * k))]:-0})")"
      tap "row-${ROWS[$k]}"; sent open
      at "$(python3 -c "print($OPEN0 + $k * $ROUND + $BACK_AFTER + ${offsets[$((2 * k + 1))]:-0})")"
      tap back; sent back
    done
  fi
  at "$END_S"
}

verify() {
  local probe n
  if [ -f "$FG_FILE" ] && ! "$FG" check "$PKG" "$(cat "$FG_FILE")"; then
    evidence "left the foreground (a pop-up or another app took input)"
    exit 1
  fi
  # The run may end a little after END_S (a backlog in jsCore at 4,000/s): give it up to 8 s.
  probe=$(wait_probe 16)
  if [ -z "$probe" ] || ! grep -q "^run=$APP_RUN;" <<<"$probe"; then
    echo "✗ $PKG $RUN: no probe after the stream" >&2
    evidence "no probe after the stream"
    exit 1
  fi
  if [[ "$probe" == *";screen=detail" ]]; then
    # A tap went missing: the detail was still open when the run ended. The probe's marks= and
    # touches= against <n>.sent say which (benchmarking.md §6, confirmatory test, attempt 1).
    echo "✗ $PKG $RUN: the run ended on the asset detail" >&2
    evidence "ended on the asset detail"
    echo "$probe" >"$(ls -d "${PROBE_DIR:-${TMPDIR:-/tmp}}"/failures/* | tail -1)/probe.txt"
    exit 1
  fi
  if [ -n "${RENDER_OPT:-}" ] && ! grep -q ";renderOpt=$RENDER_OPT\(;\|\$\)" <<<"$probe"; then
    echo "✗ $PKG $RUN: the probe doesn't say renderOpt=$RENDER_OPT (an old perf build?)" >&2
    evidence "renderOpt mismatch"
    exit 1
  fi
  local server=""
  [ "$FEED" = replay ] && server=$(server_stats reset)
  if [ -n "${PROBE_DIR:-}" ]; then
    mkdir -p "$PROBE_DIR"
    n=$(printf '%02d' $(($(find "$PROBE_DIR" -maxdepth 1 -name '[0-9]*.txt' | wc -l | tr -d ' ') + 1)))
    echo "$probe" >"$PROBE_DIR/$n.txt"
    [ -n "$server" ] && echo "$server" >"$PROBE_DIR/$n.server.json"
  fi
  if [ -n "$server" ]; then
    # One connection that got the whole feed, and no request the server doesn't serve.
    local problem
    problem=$(python3 -c '
import json, sys
s = json.loads(sys.argv[1])
c = s["connections"]
if len(c) != 1: print("%d connections" % len(c))
elif not c[0]["finished"]: print("sent %d/%d" % (c[0]["sent"], c[0]["expected"]))
elif s["unexpected"]: print("unexpected requests: " + ", ".join(s["unexpected"]))' "$server")
    if [ -n "$problem" ]; then
      echo "✗ $PKG $RUN: replay server: $problem (kept in the raw results)" >&2
      exit 1
    fi
  fi
  field() { tr ';' '\n' <<<"$probe" | awk -F= -v k="$1" '$1 == k {print $2}'; }
  if [ "$(field drops)" != 0 ] || [ "$(field timeout)" != 0 ]; then
    echo "✗ $PKG $RUN: drops=$(field drops) timeout=$(field timeout) (kept in the raw results; collect.ts excludes it)" >&2
    exit 1
  fi
  echo "✓ $PKG $RUN: $(tr ';' '\n' <<<"$probe" | grep -E '^(expected|parsed|rejected|endAt|gapMax)=' | tr '\n' ' ')"
}

case "$STEP" in
  prepare) prepare ;;
  run) run ;;
  verify) verify ;;
  calibrate) calibrate ;;
  all) prepare; run; verify ;;
  *) echo "step must be prepare|run|verify|calibrate|all" >&2; exit 1 ;;
esac
