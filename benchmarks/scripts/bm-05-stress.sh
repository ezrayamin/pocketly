#!/usr/bin/env bash
# BM-05 stuck-tap stress: quick row → detail → Back cycles under the replay stream, to see whether
# a tap can go missing (the confirmatory test's attempt 1 ended with the asset detail still open;
# docs/benchmarking.md §6, ADR-0021). A check, not a measured session: no Flashlight, no rule.
#
#   benchmarks/scripts/bm-05-stress.sh <package> <runs> <out-dir> [run=replay-20]
#
# - Install a perf APK first. RENDER_OPT (on | off) is passed through; unset is the app's default.
# - Each run: cold start with the stream, Start, QUICK=1 cycles (bm-05-stream.sh: ~13 cycles in the
#   20 s stream, taps jittered), then verify. Every run's probe and the taps the runner sent are
#   kept in <out-dir>/probe/ (<n>.txt, <n>.sent).
# - A run fails if it ends on the asset detail (verify keeps the screen and the probe as evidence),
#   or if its handler marks don't match the taps sent (count, and open/back in turn). The script
#   stops at the first such failure. A run that was interrupted isn't a tap result: the stream broke
#   (the replay server saw more than one connection, or the probe a drop), or the app left the
#   foreground (foreground.sh). It's logged, not counted, and the next run starts.
set -euo pipefail

PKG="${1:?usage: bm-05-stress.sh <package> <runs> <out-dir> [run]}"
RUNS="${2:?}"
OUT="${3:?}"
RUN="${4:-replay-20}"
PORT="${PORT:-8765}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
STREAM="$HERE/bm-05-stream.sh"
mkdir -p "$OUT/probe"
export COORDS="$OUT/coords-$PKG.txt" PORT PROBE_DIR="$OUT/probe" QUICK=1 TAP_JITTER_MS=0

SERVER_PID=""
cleanup() { [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null; adb reverse --remove "tcp:$PORT" >/dev/null 2>&1 || true; }
trap cleanup EXIT
if [ "${RUN%-*}" = replay ]; then
  (cd "$ROOT" && exec "$ROOT/node_modules/.bin/tsx" benchmarks/scripts/replay-server.ts --rate "${RUN##*-}" --port "$PORT") >"$OUT/replay-server.log" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 40); do curl -fsS "http://localhost:$PORT/health" >/dev/null 2>&1 && break; sleep 0.5; done
fi
caffeinate -dimsu -w $$ &

[ -f "$COORDS" ] || "$STREAM" "$PKG" "$RUN" calibrate
cycles=0
transport=0
for r in $(seq 1 "$RUNS"); do
  if ! "$STREAM" "$PKG" "$RUN" all >>"$OUT/stress.log" 2>&1; then
    if grep -qE "replay server: |: drops=[0-9]+ timeout=|left the foreground" <(tail -40 "$OUT/stress.log"); then
      transport=$((transport + 1))
      echo "⚠ run $r: interrupted ($(grep -E "^✗" "$OUT/stress.log" | tail -1 | sed 's/^✗ //')); not counted"
      continue
    fi
    echo "✗ run $r failed (see $OUT/stress.log and $OUT/probe/failures/)"
    tail -3 "$OUT/stress.log"
    exit 1
  fi
  f=$(ls "$OUT"/probe/[0-9]*.txt | tail -1) # verify's numbering skips runs that saved no probe
  check=$(python3 - "$f" "${f%.txt}.sent" <<'PY'
import re, sys
probe, sent = open(sys.argv[1]).read().strip(), open(sys.argv[2]).read().split()
field = lambda k: (re.search(rf'(?:^|;){k}=([^;]*)', probe) or [None, ''])[1]
marks = [m.split('@')[0] for m in field('marks').split(',') if m]
kinds = [s.split('@')[0] for s in sent]
touches = [t for t in field('touches').split(',') if t]
problems = []
if marks != kinds:
    problems.append(f'marks {len(marks)} vs sent {len(kinds)}: ' + ','.join(marks))
unmarked = [t for t in touches if t.endswith('-') and float(t[:-1]) >= 0]  # the Start tap is before 0
if unmarked:
    problems.append('touches with no handler mark: ' + ','.join(unmarked))
print(f"{len(kinds) // 2} " + ('; '.join(problems) if problems else 'ok'))
PY
)
  c=${check%% *}
  cycles=$((cycles + c))
  if [ "${check#* }" != ok ]; then
    echo "✗ run $r: ${check#* }"
    exit 1
  fi
  echo "✓ run $r/$RUNS: $c cycles, every tap marked (total $cycles)"
done
echo "✓ $PKG $RUN renderOpt=${RENDER_OPT:-default}: $((RUNS - transport)) runs, $cycles open/Back cycles, none stuck ($transport interrupted, not counted)"
