# Session 2026-11-14_mid-01

**BM-05 rendering before/after, session 2 of 2.** The same method, APKs and rule as session 1
(`2026-11-13_mid-02`; docs/benchmarking.md §6, "BM-05 rendering before/after", `1de24e4` amended in
`10cf4ed`). Each build is compared with itself, `renderOpt=off` against `on`. This is not a build comparison.
It ran 2026-11-14 00:3x to 01:4x local.

**Verdict by the rule, both sessions (`render-both.md`):**
- **kmpCore: renderOpt helps.** All four findings are better: slow taps and Back-tap p90, at 200 and 1,000
  messages/s, in both sessions.
- **jsCore: helps partly.** Three of four findings are better. Its slow taps at 200 messages/s were better
  in session 2 (19 → 2, p = 0.0001) but not in session 1 (15 → 6, p = 0.067), so they aren't a finding.
- **Nothing is worse.** Idle doesn't differ in either session.

## Code and setup
- **Perf APKs:** built from `10cf4ed`, the same installs as session 1 (lastUpdateTime 2026-11-13 22:49).
- **Phone:** vivo V2538, same build. The user did the checklist, and I checked it over adb: restarted (uptime
  65 s), airplane mode on, Bluetooth off, battery 100%, 31.8 °C at the start. `expectedHz: 120`, enforced.
- **Command:** as session 1, `RENDER_AB=1 TAP_JITTER_MS=250 bm-05-run.sh <dir> 5 2 "idle replay-20 replay-100"`.
- **Battery:** 31.5–36.4 °C (idle 31.5–33.9, 200: 33.6–35.5, 1,000: 34.8–36.4). The gate never waited.

## Integrity
- **All 120 iterations verified:** drops=0 and timeout=0, one full connection per replay iteration. Every
  probe reported its launched renderOpt.
- All 3,360 taps have an Event Timing entry.
- `render.md` is this session alone; `render-both.md` is both sessions and the verdict (`bm05_render.py`).

## Result

| build | run | slow taps of 140, off / on | Fisher p | Back p90 off / on | off − on [95% bootstrap] | session 2 | session 1 |
|---|---|---:|---:|---:|---:|---|---|
| jsCore | idle | 0 / 0 | 1 | 21.3 / 20.7 ms | +0.6 [−1.6, +2.7] | no difference | no difference |
| jsCore | 200 | 19 / 2 | 0.0001 | 53.2 / 22.6 | **+30.6** [+19.1, +40.1] | slow ✓, Back ✓ | slow –, Back ✓ |
| jsCore | 1,000 | 19 / 3 | 0.0005 | 48.6 / 24.4 | **+24.2** [+11.9, +32.3] | slow ✓, Back ✓ | slow ✓, Back ✓ |
| kmpCore | idle | 0 / 0 | 1 | 21.8 / 21.4 | +0.4 [−1.1, +3.2] | no difference | no difference |
| kmpCore | 200 | 19 / 5 | 0.005 | 44.3 / 25.4 | **+18.9** [+9.0, +24.6] | slow ✓, Back ✓ | slow ✓, Back ✓ |
| kmpCore | 1,000 | 22 / 1 | <0.001 | 46.0 / 23.7 | **+22.3** [+12.5, +31.6] | slow ✓, Back ✓ | slow ✓, Back ✓ |

**Also reported (no rule)**, as medians per iteration, off → on:

| build | run | gap p95 | lag p95 | lag max | JS-thread CPU |
|---|---|---:|---:|---:|---:|
| jsCore | 200 | 297.2 → 283.1 ms | 38.2 → 23.9 | 102.8 → 59.5 | 25.4 → 19.4% |
| jsCore | 1,000 | 307.8 → 280.3 | 30.1 → 23.7 | 102.6 → 64.5 | 29.4 → 23.8% |
| kmpCore | 200 | 300.9 → 282.2 | 37.2 → 24.1 | 109.5 → 60.0 | 20.3 → 15.0% |
| kmpCore | 1,000 | 301.0 → 293.8 | 35.6 → 24.2 | 115.8 → 68.0 | 20.5 → 14.5% |

- **The two sessions agree closely.** In both builds, renderOpt cuts the Back-tap p90 from ~44–54 ms to
  ~22–32 ms, and the slow taps from 15–25 to 1–6 of 140.
- **jsCore's missing finding is a matter of power, not direction.** Its slow taps at 200 fell in both
  sessions (15 → 6, 19 → 2), but session 1's drop missed p < 0.05. By the rule, it isn't a finding.
- **Costs: none, in either session.** Cadence p95 is lower with renderOpt on, the JS-thread worst stall is
  ~40–50 ms shorter, and JS-thread CPU is 5–6 points lower.

## What follows (from the pre-registration)
- **kmpCore** meets "helps", **jsCore** "helps partly". The pre-registration ships `renderOpt=on` as the
  default rendering only if it helps in both builds. Shipping it is a separate change, and whether to read
  jsCore's near-miss as enough is the user's call.
- **Either way, the report gets its own BM-05 subsection** for this before/after. The H2 verdict is
  untouched: this compares rendering, not cores.
