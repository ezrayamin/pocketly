#!/usr/bin/env bash
# BM-09 session (benchmarking.md §6, BM-09 note): a BM-01 block (`verify`) and a BM-09 block
# (`speed-profile` from the APK's baseline profile) on the same perf APKs, in the pre-registered
# order, 2 min apart (§4.2 cooldown). Each block fresh-installs both builds and runs 2 warm-up +
# 20 measured cold starts per build, alternating (bm-01-startup.sh).
#
#   benchmarks/scripts/bm-09-session.sh <results-dir> <none-first|profile-first>
#
# Session 1 is none-first, session 2 profile-first. Run device-info.sh into the same folder first.
#
# Session 3 (§6, BM-09 note, "Session 3", added after session 2): profile-first, with
#   MIN_UPTIME_S=600 SETTLE_ROUNDS=10
# The session waits until the phone has been up MIN_UPTIME_S, then runs an unrecorded settle block
# (SETTLE_ROUNDS cold starts per build, alternating, in the first block's compilation, written to
# <results-dir>/settle/: kept, not counted; collect.ts reads only bm-01/ and bm-09/) and the usual
# cooldown before the first measured block. /proc/loadavg is logged before every block.
# A block that stops (a failed check, adb lost) stops the session: move the block's folder to
# attempt-<n>/ (kept, not counted) and rerun that block from the start (§6, BM-09 note).
set -euo pipefail

OUT="${1:?usage: bm-09-session.sh <results-dir> <none-first|profile-first>}"
ORDER="${2:?order: none-first|profile-first}"
COOLDOWN_S="${COOLDOWN_S:-120}"
MIN_UPTIME_S="${MIN_UPTIME_S:-0}"
SETTLE_ROUNDS="${SETTLE_ROUNDS:-0}"
HERE="$(cd "$(dirname "$0")" && pwd)"
case "$ORDER" in
  none-first) BLOCKS=(none baselineProfile) ;;
  profile-first) BLOCKS=(baselineProfile none) ;;
  *) echo "order must be none-first|profile-first" >&2; exit 1 ;;
esac
[ -f "$OUT/device.json" ] || { echo "✗ run device-info.sh into $OUT first" >&2; exit 1; }

uptime_s() { adb shell cat /proc/uptime | awk '{ printf "%d", $1 }'; }
loadavg() { echo "  loadavg: $(adb shell cat /proc/loadavg | tr -d '\r')"; }

if [ "$MIN_UPTIME_S" -gt 0 ]; then
  up=$(uptime_s)
  if [ "$up" -lt "$MIN_UPTIME_S" ]; then
    echo "▸ uptime ${up}s: idle $((MIN_UPTIME_S - up))s until ${MIN_UPTIME_S}s"
    sleep $((MIN_UPTIME_S - up))
  fi
  echo "▸ uptime $(uptime_s)s"
fi
if [ "$SETTLE_ROUNDS" -gt 0 ]; then
  [ ! -e "$OUT/settle" ] || { echo "✗ $OUT/settle exists" >&2; exit 1; }
  echo "▸ settle block (not counted): ${BLOCKS[0]}, $SETTLE_ROUNDS rounds at $(date -u +%H:%M:%SZ)"
  loadavg
  mkdir -p "$OUT/settle"
  "$HERE/bm-01-startup.sh" "$OUT/settle" "$SETTLE_ROUNDS" 0 "${BLOCKS[0]}" 2>&1 | tee "$OUT/settle/run.log"
  echo "▸ cooldown ${COOLDOWN_S}s"; sleep "$COOLDOWN_S"
fi

for i in "${!BLOCKS[@]}"; do
  mode=${BLOCKS[$i]}
  dir=$([ "$mode" = none ] && echo bm-01 || echo bm-09)
  [ ! -e "$OUT/$dir" ] || { echo "✗ $OUT/$dir exists: move it to attempt-<n>/ first" >&2; exit 1; }
  if [ "$i" -gt 0 ]; then echo "▸ cooldown ${COOLDOWN_S}s"; sleep "$COOLDOWN_S"; fi
  echo "▸ block $((i + 1))/2: $dir ($mode) at $(date -u +%H:%M:%SZ)"
  loadavg
  mkdir -p "$OUT/$dir"
  "$HERE/bm-01-startup.sh" "$OUT" 20 2 "$mode" 2>&1 | tee "$OUT/$dir/run.log"
done
echo "▸ session done: npx tsx benchmarks/scripts/collect.ts $OUT"
