# Diagnostic 2026-11-13_diag-04

**BM-05 profiling of the reworked renderOpt: the mechanism check before the rendering before/after's
sessions** (docs/benchmarking.md §6, amended in `10cf4ed`). A diagnostic, not a measured session: nothing
from it goes into the rule. It ran 22:5x local.

**In short:** the reworked change cuts the JS thread's React work in replay runs by 28–38%, and the JS
thread's total busy time by 19–25%. The batch-driven part shrinks more than the totals show, since the
totals also include navigation (below). The commit (Fabric's `completeRoot`, ~12–15 ms per batch) doesn't
shrink: every changed price still has to be laid out. The sessions can go ahead.

## Code and setup
- **Perf APKs:** built from `10cf4ed`. The phone is the vivo V2538 (33.4–34.0 °C).
- **Capture:** `bm-05-profile.sh <dir> replay-100 2 2`, which runs 2 iterations of renderOpt off, then 2 of
  on, per build, alternating builds, with jittered taps. The replay runs use the fitted history (§6
  amendment) in both conditions.
- **Attempt 1 failed** (`attempt-1/`). kmpCore's second off iteration failed verify: the core's socket
  closed after 8,088 of 20,000 messages and reconnected ~10 s later ("2 connections"), and the script
  stopped. It happened with renderOpt off (the shipped code), and none of the earlier 330 BM-05 iterations
  did it, so it's kept as evidence and not explained. Attempt 2 is the one below: 8 of 8 iterations
  verified, 81 batches each.

## Result (replay 1,000; 2 runs per build and condition)

| per batch | jsCore off → on | kmpCore off → on |
|---|---:|---:|
| JS thread busy, all tasks | 94.9 → 76.3 ms (378 → 305 ms/s) | 70.2 → 52.4 ms (280 → 209 ms/s) |
| React, all | 66.1 → 41.4 | 67.1 → 48.3 |
| render, synchronous | 49.3 → 10.4 | 50.1 → 10.7 |
| render, concurrent (the transition) | 0 → 16.4 | 0 → 20.3 |
| commit: mutation (mostly `completeRoot`) | 14.4 → 12.4 | 13.9 → 14.9 |
| React's own work loop (no component frame) | 21.9 → 13.7 | 23.5 → 16.3 |
| jsCore's WebSocket messages | 25.6 → 31.7 | — |

- **"Per batch" includes navigation.** The script divides every sample by the run's 81 batches. With
  renderOpt on, the ~10 ms of synchronous render left is almost all navigation, not batches: opening the
  detail mounts its 96-candle chart, and Back resumes the paused rows. That's about 60 ms per tap over 14
  taps per run. With renderOpt off the same navigation is inside the 49–50 ms. So a batch itself costs
  roughly 30–35 ms of React work with renderOpt on (the concurrent render plus the commit), against roughly
  50 ms off.
- **jsCore's socket work** reads 6 ms higher with renderOpt on. It's the same 20,000 messages, so this is
  sampling and timing noise, not more work. Over two runs, a few hundred samples move like this.
- **The commit doesn't move,** as expected: the same prices change and have to be laid out.

`summary.md` has the full tables (`bm05_profile.py`).
