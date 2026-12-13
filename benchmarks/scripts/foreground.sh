#!/usr/bin/env bash
# Did the app stay in front for the whole measured window? (benchmarking.md §4.2, after
# 2026-11-14_diag-05: a "battery full" heads-up notification took a runner tap, and a second tap on
# it opened the vivo's power-saving manager over the app.)
#
#   benchmarks/scripts/foreground.sh mark                  → the phone's clock (epoch s.ms), for check
#   benchmarks/scripts/foreground.sh check <package> <since> [allowed]
#
# check reads the system event log since <since> and fails, listing the lines, if any input went to
# a window that isn't the app's (`input_interaction`: the notification shade, another app, a
# system dialog), or if another activity was resumed (`wm_set_resumed_activity`). Read-only: it
# changes no setting on the phone. [allowed] is an extended regex for lines the round expects, such
# as the system fingerprint prompt in NFR-PERF-02's biometric rounds.
set -euo pipefail

case "${1:-}" in
  mark)
    adb shell date +%s.%N | tr -d '\r' | cut -c1-14
    ;;
  check)
    PKG="${2:?usage: foreground.sh check <package> <since>}"
    SINCE="${3:?usage: foreground.sh check <package> <since> [allowed]}"
    ALLOWED="${4:-}"
    lines=$(adb logcat -d -b events -T "$SINCE" 2>/dev/null | tr -d '\r' |
      grep -E " (input_interaction|wm_set_resumed_activity): " | grep -vF "$PKG/" |
      { if [ -n "$ALLOWED" ]; then grep -vE "$ALLOWED"; else cat; fi; } || true)
    if [ -n "$lines" ]; then
      echo "✗ $PKG left the foreground or lost input:" >&2
      cut -c1-180 <<<"$lines" >&2
      exit 1
    fi
    ;;
  *)
    echo "usage: foreground.sh mark | check <package> <since> [allowed]" >&2
    exit 1
    ;;
esac
