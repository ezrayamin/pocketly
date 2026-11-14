# Session 2026-11-13_mid-02

**BM-05 rendering before/after, session 1 of 2.** Each build is compared with itself, `renderOpt=off`
(rendering as shipped) against `renderOpt=on` (the lighter per-batch rendering), from the same APK, in
alternation. This is not a build comparison. Method, metrics and rule: docs/benchmarking.md §6, "BM-05
rendering before/after", pre-registered in `1de24e4` and amended in `10cf4ed` (after diag-03, before any
session). It ran 2026-11-13 23:06 to 2026-11-14 00:19 local.

**Session 1 alone, by the rule** (a finding needs both sessions, §4.3): with renderOpt on, Back-tap p90 is
better at both levels in both builds (−18 to −28 ms). Slow taps are better at 1,000 messages/s in both builds
and at 200 in kmpCore. jsCore at 200 is 15 → 6, p = 0.067, which misses the rule. Idle doesn't differ. Batch
cadence got slightly better, not worse.

## Code and setup
- **Perf APKs:** built from `10cf4ed` and installed 2026-11-13 22:5x, the same ones as diag-04. They include
  the fitted history for replay runs in both conditions (§6 amendment).
- **Phone:** vivo V2538, build PD2529DF_EX_A_16.0.22.2.W20. The user did the checklist (restart, airplane
  mode on, Bluetooth off), and I checked it over adb. Bluetooth first read on; the user switched it off and
  it read 0 before the start. Battery 100%, 34.0 °C at the start, uptime ~2 min. Peak refresh 120
  (`expectedHz: 120`, enforced).
- **Command:** `RENDER_AB=1 TAP_JITTER_MS=250 bm-05-run.sh <dir> 5 2 "idle replay-20 replay-100"`. Per run,
  one calibration per build and one warm-up per condition. Then 5 blocks, js then kmp, with off/on in odd
  blocks and on/off in even ones. That gives 10 iterations per build and condition (140 taps, 70 of them
  Back), under Flashlight, with taps jittered over 0–250 ms.
- **Battery:** 34.5–37.4 °C over the session (idle 34.5–35.6, 200: 35.1–36.5, 1,000: 36.0–37.4). The 40 °C
  gate never waited.

## Integrity
- **All 120 iterations verified:** drops=0 and timeout=0, one full connection per replay iteration. Every
  probe reported the renderOpt it was launched with.
- All 3,360 taps have an Event Timing entry.
- `render.md` is `bm05_render.py`'s output (the numbers below). `collect.ts` doesn't read the
  `<block>-<build>-<off|on>` files, so there is no `summary.md`.

## Result

| build | run | slow taps of 140, off / on | Fisher p | Back p90 off / on | off − on [95% bootstrap] | session 1 by the rule |
|---|---|---:|---:|---:|---:|---|
| jsCore | idle | 0 / 0 | 1 | 19.8 / 20.7 ms | −0.9 [−1.6, +0.9] | no difference (guard) |
| jsCore | 200 | 15 / 6 | 0.067 | 50.0 / 31.7 | **+18.3** [+4.4, +26.4] | slow: –; Back: better |
| jsCore | 1,000 | 21 / 6 | 0.004 | 48.8 / 22.6 | **+26.2** [+8.3, +36.5] | slow: better; Back: better |
| kmpCore | idle | 0 / 1 | 1 | 20.7 / 21.0 | −0.3 [−1.9, +3.2] | no difference (guard) |
| kmpCore | 200 | 25 / 6 | 0.0004 | 54.0 / 28.5 | **+25.5** [+16.6, +50.4] | slow: better; Back: better |
| kmpCore | 1,000 | 24 / 1 | <0.001 | 53.1 / 25.6 | **+27.5** [+16.2, +35.0] | slow: better; Back: better |

**Also reported (no rule)**, as medians per iteration, off → on:

| build | run | gap p95 | lag p95 | lag max | JS-thread CPU | row-tap p90 |
|---|---|---:|---:|---:|---:|---:|
| jsCore | 200 | 300.4 → 282.9 ms | 38.0 → 24.6 | 104.7 → 61.1 | 25.4 → 19.7% | 23.2 → 22.6 |
| jsCore | 1,000 | 304.5 → 282.0 | 30.9 → 24.4 | 101.5 → 61.4 | 29.2 → 23.9% | 25.7 → 22.5 |
| kmpCore | 200 | 298.0 → 279.8 | 40.0 → 24.6 | 106.2 → 60.9 | 20.2 → 15.0% | 25.5 → 22.0 |
| kmpCore | 1,000 | 303.6 → 291.1 | 36.0 → 24.6 | 113.9 → 66.1 | 20.6 → 14.1% | 25.9 → 23.0 |

- **The Back taps are where it shows,** as predicted. Their p90 falls from ~50 ms to ~23–32 ms, and the slow
  taps from 15–25 to 1–6 of 140, in both builds by about as much. Row taps barely move: they're made on the
  Invest tab, where the render was already shorter.
- **Costs:** none seen. Cadence p95 is lower with renderOpt on, not higher: the transition didn't delay
  commits. JS-thread lag falls (p95 −6 to −15 ms, max −40 to −48 ms) and JS-thread CPU 5–6 points.
- **Idle doesn't differ,** so the change does nothing without a stream, as it should.
- **jsCore at 200 is the one level short of the rule on slow taps** (15 → 6, p = 0.067). Session 2 decides.

Session 2 follows on the same APKs, after the checklist (restart).
