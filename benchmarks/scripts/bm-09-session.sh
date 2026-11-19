#!/usr/bin/env bash
# BM-09 session (benchmarking.md §6, BM-09 note): a BM-01 block (`verify`) and a BM-09 block
# (`speed-profile` from the APK's baseline profile) on the same perf APKs, in the pre-registered
# order, 2 min apart (§4.2 cooldown). Each block fresh-installs both builds and runs 2 warm-up +
# 20 measured cold starts per build, alternating (bm-01-startup.sh).
#
#   benchmarks/scripts/bm-09-session.sh <results-dir> <none-first|profile-first>
#
# Session 1 is none-first, session 2 profile-first. Run device-info.sh into the same folder first.
# A block that stops (a failed check, adb lost) stops the session: move the block's folder to
# attempt-<n>/ (kept, not counted) and rerun that block from the start (§6, BM-09 note).
set -euo pipefail

OUT="${1:?usage: bm-09-session.sh <results-dir> <none-first|profile-first>}"
ORDER="${2:?order: none-first|profile-first}"
COOLDOWN_S="${COOLDOWN_S:-120}"
HERE="$(cd "$(dirname "$0")" && pwd)"
case "$ORDER" in
  none-first) BLOCKS=(none baselineProfile) ;;
  profile-first) BLOCKS=(baselineProfile none) ;;
  *) echo "order must be none-first|profile-first" >&2; exit 1 ;;
esac
[ -f "$OUT/device.json" ] || { echo "✗ run device-info.sh into $OUT first" >&2; exit 1; }

for i in "${!BLOCKS[@]}"; do
  mode=${BLOCKS[$i]}
  dir=$([ "$mode" = none ] && echo bm-01 || echo bm-09)
  [ ! -e "$OUT/$dir" ] || { echo "✗ $OUT/$dir exists: move it to attempt-<n>/ first" >&2; exit 1; }
  if [ "$i" -gt 0 ]; then echo "▸ cooldown ${COOLDOWN_S}s"; sleep "$COOLDOWN_S"; fi
  echo "▸ block $((i + 1))/2: $dir ($mode) at $(date -u +%H:%M:%SZ)"
  mkdir -p "$OUT/$dir"
  "$HERE/bm-01-startup.sh" "$OUT" 20 2 "$mode" 2>&1 | tee "$OUT/$dir/run.log"
done
echo "▸ session done: npx tsx benchmarks/scripts/collect.ts $OUT"
