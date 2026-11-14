# Session 2026-11-14_mid-02

**BM-05 rendering confirmatory test: a follow-up added after the gate failed.** It covers one
criterion: jsCore's slow taps at 200 messages a second, `renderOpt` off against on. The rendering
before/after gave jsCore "helps partly", because that criterion missed p < 0.05 in session 1. The
test was pre-registered in docs/benchmarking.md §6, "BM-05 rendering confirmatory test", and the
decision is ADR-0021. Both were committed in `4f3944e` before any run, and the outcome is binding.
Attempt 2 ran 2026-11-14 11:41 to 12:15 local.

**Result: pass.** With renderOpt on, slow taps went from 45 of 420 to 14 of 420 (Fisher two-sided
p = 3.6 × 10⁻⁵). By ADR-0021, the gate is met and the lighter rendering ships in both builds, in a
separate change. jsCore's "helps partly" from the two sessions stays as recorded.

## The criterion in all three sessions

| session | slow taps of all, off → on | Fisher p | by its rule |
|---|---:|---:|---|
| `2026-11-13_mid-02` (before/after, session 1) | 15 → 6 of 140 (10.7 → 4.3%) | 0.067 | not better: missed p < 0.05 |
| `2026-11-14_mid-01` (before/after, session 2) | 19 → 2 of 140 (13.6 → 1.4%) | 0.0001 | better |
| **`2026-11-14_mid-02` (this test, added after the gate failed)** | **45 → 14 of 420 (10.7 → 3.3%)** | **3.6 × 10⁻⁵** | **pass** |

**Robustness (not the rule).** Fisher's test treats the 420 taps as independent, but the 14 taps of
one iteration share its conditions. Comparing whole iterations (slow taps per iteration, 30 against
30, Mann-Whitney U, two-sided; `confirm.md`) gives the same answer: median 1 against 0, mean 1.50
against 0.47, p = 0.0003.

The before/after's verdict for jsCore is still "helps partly" (3 of 4 findings), since session 1's
miss stands. This test answers the one criterion it was set for, once, and the gate is met by
ADR-0021's rule.

## Code and setup
- **Perf APKs:** the ones the two sessions used, built from `10cf4ed` (lastUpdateTime 2026-11-13
  22:49, checked before attempt 1). They include the fitted history.
- **Phone:** vivo V2538, build PD2529DF_EX_A_16.0.22.2.W20, `expectedHz: 120` enforced. Before
  each attempt the user did the checklist, and I checked it over adb. Attempt 2: uptime 79 s,
  airplane mode on, Bluetooth off, battery 100%, 37.3 °C.
- **Command:** `BUILDS=jsCore RENDER_AB=1 TAP_JITTER_MS=250 bm-05-run.sh <dir> 10 3 replay-20`.
  One calibration and one warm-up per condition, then 10 blocks: off then on in odd blocks, on then
  off in even ones, 3 iterations each, so n = 30 per condition. Under Flashlight, with taps
  jittered over 0–250 ms.
- **Battery:** 38.1–39.9 °C at the start of each condition's iterations. The 40 °C gate never
  waited, but the phone ran warmer than in the two sessions (31.5–37.4 °C). The conditions alternated
  within each block, so both ran equally warm. It may explain why the Back-tap gain (+17.0 ms) is at
  the low end of the sessions' 18–31 ms.
- **Analysis:** `bm05_render.py --confirm`, whose output is `confirm.md`.

## Attempt 1 (stopped; `attempt-1/`, not counted)
- It started 11:2x and stopped in block 1, in the third renderOpt=on iteration. After the stream
  the app was still on the Gold (PAXG) asset detail, the sixth of seven rounds, so the probe on
  the Invest tab couldn't be read and verify failed ("no probe after the stream").
- Logcat shows no crash, only verify polling for the probe. One of the round's taps (the PAXG row,
  its Back, or the next row) didn't take effect, and nothing left shows which. The jitter
  offsets were ordinary: at least 1.04 s between each open and its Back.
- **Flashlight retries a failed iteration by default.** The pre-registration says a failed verify
  stops the attempt, so I stopped it (11:29). Its 5 verified iterations (3 off, 2 on), the log,
  and the failure's screenshot and screen dump are kept. Their slow taps weren't counted.
- None of the 240 iterations in the two sessions did this. Across attempt 2 and the sessions, it's 1
  failure in about 100 renderOpt=on iterations and none in about 100 off ones, too few to tell
  chance from cause. It's recorded as unexplained.
- In attempt 2 a watcher would have stopped the run at the first failed verify. None failed.

## Integrity (attempt 2)
- **All 60 iterations verified:** drops=0 and timeout=0, 3,983 parsed and 17 rejected of 4,000 in
  each (the replay's own malformed messages, as in every replay-20 run), one connection per
  iteration. Every probe reported the renderOpt it was launched with.
- All 840 taps have an Event Timing entry (`tapsMissing=0`). No retries.

## Also reported (no rule)

| jsCore, replay-20, off → on | |
|---|---:|
| Back-tap input delay p90 | 42.7 → 25.7 ms (off − on +17.0 [+10.9, +23.2]) |
| Row-tap p90 | 25.7 → 23.4 ms |
| Batch cadence, gap p95 (median per iteration) | 301.2 → 283.7 ms |
| JS-thread lag p95 / max (median per iteration) | 37.3 → 24.7 / 100.6 → 61.9 ms |
| JS-thread CPU (Flashlight) | 25.7 → 20.0% |

These match the two sessions: the same direction and similar sizes. The Back-tap gain (+17.0 ms) is
at the low end of their 18–31 ms.
