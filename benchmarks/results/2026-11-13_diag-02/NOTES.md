# Check 2026-11-13_diag-02

**BM-05 jittered-tap check. A check, not a measured session:** nothing from it goes into the comparison
tables; it decides how the report words the slow-tap tail. The question, the one change and the rule were
pre-registered in docs/benchmarking.md §6 ("BM-05 jittered-tap check", `61dfc7c`) before any jittered run.
It ran 10:47–11:14 local.

**Verdict, by the rule: timing explains the tail.** With each tap moved by its own random 0–250 ms, the
two builds' slow taps no longer differ (p = 0.25 and 0.58, kmpCore at most 1.44× jsCore). jsCore's count
went up about fourfold, from 4–5 to 15–18 of 140. kmpCore's stayed where it was, at 19–26 against 23–29 in
the sessions.

## Code and setup
- Same perf APKs as 2026-11-13_diag-01: the BM-05 sessions' code plus the `PocketlyBenchTrace` markers,
  which stay off here because there's no `trace=true`. Scripts at `61dfc7c`.
- `TAP_JITTER_MS=250 bm-05-run.sh <dir> 5 2 "replay-20 replay-100"`: the sessions' runner under Flashlight,
  with calibration and warm-up, and 5 alternating blocks × 2 iterations per build (n = 10, 140 taps per build
  and run). Each iteration's 14 offsets are saved as `probe/<block>-<build>/<n>.jitter`, and `meta.json`
  records `tapJitterMs: 250`.
- Phone: vivo V2538, same build. The user did the checklist (restart, airplane mode on, Bluetooth off), and
  I checked it over adb: airplane mode on, Bluetooth off, battery 100%, 35.7 °C at the start. Peak refresh
  was 120 (`expectedHz: 120`, enforced). The battery stayed at 36.8–39.5 °C and the 40 °C gate never waited.
- Smoke test before it, in the scratchpad and not counted: one jittered idle iteration on kmpCore. All 14
  taps landed with Event Timing entries.

## Integrity
- 40 iterations, none failed verify. Every one had drops=0 and timeout=0, and the replay server saw one
  connection that took in the whole feed.
- All 560 taps have an Event Timing entry.
- Counted with `bm05_slow_taps.py`, which also reproduces both sessions' slow-tap tables exactly.

## Result

Taps with input delay over two frames (33.4 ms), of 140 per build and run (in brackets: iterations with any,
of 10):

| | sessions s1 / s2 | jittered |
|---|---:|---:|
| replay 200, jsCore | 4 / 4 | **18** (8) |
| replay 200, kmpCore | 29 / 23 | **26** (10) |
| replay 1,000, jsCore | 5 / 4 | **15** (8) |
| replay 1,000, kmpCore | 23 / 24 | **19** (10) |

The rule (Fisher's exact test, two-sided, per level):

| level | kmpCore / jsCore | ratio | p | |
|---|---:|---:|---:|---|
| 200 | 26 / 18 | 1.44 | 0.25 | same |
| 1,000 | 19 / 15 | 1.27 | 0.58 | same |

Both levels pass, so the verdict is **timing explains the tail**. The sessions had p ≤ 0.0005 at both levels.

- **What changed is jsCore, not kmpCore.** That fits what the trace showed. jsCore's batches keep a steady
  timing relative to Start, and in 6 of its 8 traced iterations its taps landed
  213–239 ms after a batch, which is mostly clear of renders. kmpCore's timing varied between iterations (230, 30 and 128 ms in
  the trace), and in the sessions its slow taps were spread over 9–10 of 10 iterations. So the sessions'
  tap schedule mostly kept jsCore's taps clear of renders, rather than making kmpCore's land in them. That
  reading is inferred from the trace's few iterations. This check shows only that the gap goes when the
  timing is random.
- **The slow taps are mostly Back taps**, made on the asset detail screen, whose renders are the long ones
  (p90 about 192 ms in the trace):

| | slow row taps / Back taps | Back taps' input delay p50 / p90 |
|---|---:|---:|
| 200, jsCore | 3 / 15 | 17.4 / 45.9 ms |
| 200, kmpCore | 3 / 23 | 19.7 / 59.7 ms |
| 1,000, jsCore | 3 / 12 | 16.8 / 49.4 ms |
| 1,000, kmpCore | 2 / 17 | 17.5 / 52.3 ms |

  Row taps' medians and p90s are the same in both builds: 16.8–17.4 ms and 24.1–27.9 ms.

## What the result doesn't settle
- **"No difference found" is not "no difference".** Pooled over both levels, kmpCore has 45 slow taps and
  jsCore 33 of 280 (1.36×, p = 0.18), and kmpCore is ahead at both levels. The ratio's 95% interval is
  about 0.9–2.1×, so a remaining excess in kmpCore of up to about 2× can't be ruled out. The sessions' gap
  can be: the same interval for their pooled replay 200 and 1,000 counts (99 against 17 of 560, 5.8×) is
  3.5–9.6×.
- This check used one random draw of offsets per tap. A second sitting would tighten the pooled figure. The
  rule doesn't call for one.

## What follows (from the pre-registration)
The report's tail line says the tap schedule made the gap: both sessions' counts, this check's counts, and
the remaining excess (1.36×, up to about 2×) that can't be ruled out. The rendering before/after (`startTransition`, lighter rows)
goes ahead, aimed at the detail screen's long renders, in both builds.
