#!/usr/bin/env bash
# BM-05: writes <raw>/meta.json for one run (called by bm-05-run.sh after the run's blocks).
#
#   benchmarks/scripts/bm-05-meta.sh <raw-dir> <run> <blocks> <iterations-per-block> <cool-C> <port> [at]
#
# `at` defaults to now (UTC). Separate from bm-05-run.sh so a meta.json can be rewritten from the
# same code without rerunning: 2026-11-12_mid-02's were, after a quoting bug in the old inline
# heredoc garbled feed.source and feed.transport (NOTES there).
set -euo pipefail

RAW="${1:?usage: bm-05-meta.sh <raw-dir> <run> <blocks> <per-block> <cool-C> <port> [at]}"
RUN="${2:?}"
BLOCKS="${3:?}"
PER_BLOCK="${4:?}"
COOL_C="${5:?}"
PORT="${6:?}"
AT="${7:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"

feed="${RUN%-*}"
rate="${RUN##*-}"
case "$RUN" in idle | idle-end) feed=idle; rate=0 ;; esac
case "$feed" in
  replay) source=LIVE; transport="the core's WebSocket to replay-server.ts over adb reverse :$PORT" ;;
  staged) source=SIMULATED; transport="BenchCore.prepareStream, the core's 10 ms timer" ;;
  *) source=none; transport="none: the control, the same taps with no stream" ;;
esac
stress=false
[ "$rate" = 400 ] && stress=true

cat >"$RAW/meta.json" <<JSON
{ "scenario": "BM-05-$RUN", "warmup": 1, "blocks": $BLOCKS, "iterationsPerBlock": $PER_BLOCK,
  "builds": "${BUILDS:-jsCore kmpCore}", "order": "alternating blocks: ${BUILDS:-jsCore kmpCore}", "coolDownToC": $COOL_C,
  "tool": "Flashlight test (--skipRestart, prepare/verify outside the measured command) + adb input at fixed times (bm-05-stream.sh); taps, cadence and lag from the Invest tab's bench probe",
  "measured": "Start → 7 × (row → detail at +1.5 s + 2.5 s·k, Back 1.25 s later) → until +22 s; the 20 s stream ends inside it",
  "feed": { "kind": "$feed", "source": "$source", "transport": "$transport",
            "markets": 10, "ticksPerSymbolPerSecond": $rate, "messagesPerSecond": $((rate * 10)),
            "batchIntervalMs": 250, "durationMs": 20000, "seed": 1, "stressTest": $stress },
  "statsAndHistory": "SIMULATED; each market's DAY history generated before Start (ADR-0020 §5)",
  "build": "perf", "adbTransport": "${ANDROID_SERIAL:-default}", "tapJitterMs": ${TAP_JITTER_MS:-0}, "renderAB": $([ "${RENDER_AB:-0}" = 1 ] && echo true || echo false),
  "at": "$AT" }
JSON
