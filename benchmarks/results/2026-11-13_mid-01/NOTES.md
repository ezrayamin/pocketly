# Session 2026-11-13_mid-01

**BM-05, session 2 of 2**: a straight repeat of `2026-11-12_mid-02` (same runs, order, rounds and gate;
method in ADR-0020 and benchmarking.md §6, BM-05 note). 02:51–04:35 local (19:51–21:35 UTC).
With session 1, this decides what becomes a finding (§4.3: meaningful in both sessions).

## Code and setup
- Ran from `b816bfc`. Since session 1's `ae700f1`, only `bm-05-meta.sh` (meta.json writer), `collect.ts`
  (thread metrics) and notes changed; app, cores, `bm-05-stream.sh` and `replay-server.ts` are the same.
  Same perf APKs on the phone (installed 2026-11-12 23:20 and 23:21, not reinstalled).
- vivo V2538, the same build number as session 1. Checklist redone by the user (restart, airplane mode on,
  Bluetooth off), checked over adb: Wi-Fi off, battery 100% on AC, 32 °C, battery saver off, animations
  1×, manual brightness, 10 min timeout, peak refresh 120. Started automatically once uptime ≥ 3 min and
  load1 < 5 (uptime 314 s, load1 4.47; session 1 started at 4.9).
- `device.json` was written by `bm-05-run.sh` this time, without `EXPECTED_HZ`, so `expectedHz` is null;
  it recorded 120 Hz set and rendering, the same as session 1's.

## Integrity
- 160 of 160 measured iterations kept: no drops, timeouts or missing tap entries (14 of 14 each), one
  connection per replay iteration, every feed finished, no unexpected requests. All eight `meta.json`
  valid (the fixed writer).
- The same totals as session 1 in both builds (3,983 + 17; 19,885 + 115; 79,578 + 422).
- Battery at block start 30.7–35.6 °C; the gate never waited.
- Replay server: p99 ≤ 2 ms in every iteration, max ≤ 21 ms. No Mac stall this time.
- **idle-end: stable**, every tap and lag median within one frame of idle in both builds.

## Results against session 1 (medians; s1 → s2)

| replay | JS-thread CPU jsCore | kmpCore | lag p95 jsCore | kmpCore |
|---|---:|---:|---:|---:|
| idle | 5.4 → 5.3% | 5.4 → 5.4% | 18.9 → 18.6 ms | 18.4 → 18.4 ms |
| 200 | 27.1 → 26.6 | 22.0 → 22.0 | 41.9 → 41.8 | 44.6 → 43.6 |
| 1,000 | 30.4 → 30.4 | 21.2 → 21.8 | 34.4 → 34.0 | 38.2 → 38.0 |
| 4,000 (stress) | 34.1 → 35.0 | 21.0 → 20.8 | 31.6 → 33.9 | 39.0 → 37.3 |

Every other metric repeats about as closely (`summary.md`; staged JS thread within 0.5 points, RAM
within 8 MB, FPS within 0.2).

**Meaningful in both sessions (kmpCore − jsCore; s1 / s2):**
- Replay, JS-thread CPU: **−5.1 / −4.7** points at 200, **−9.0 / −8.7** at 1,000, −13.0 / −13.8 at 4,000.
- Replay, work moved off the JS thread: `DefaultDispatch` +6.2 / +6.0, +11.0 / +10.8, +11.6 / +11.6;
  `DefaultExecutor` +1.5 / +1.4, +3.8 / +3.6, +1.3 / +1.6; socket thread −2.6 / −2.6 at 1,000 and
  −4.4 / −4.7 at 4,000 (jsCore's RN WebSocket thread does more per message). Render thread −1.3 / −1.2
  at 200. Total CPU: no meaningful difference on replay.
- Replay 200, end lateness: −31.5 / −26.0 ms (kmpCore's last batch commits sooner after the stream ends).
- Replay 4,000, lag max: +14.0 / +21.4 ms (kmpCore's worst stall per run is longer).
- Staged: total CPU +4.0 / +5.2, +5.7 / +4.9, +6.8 / +6.5 points; JS thread −1.6 / −2.3 at 1,000 and
  −4.2 / −4.3 at 4,000; UI and render threads −1.1 to −1.7; RAM +18 / +19 MB at 1,000 and +60 / +63 MB
  at 4,000 (the staged feed held in Kotlin).
- **No tap number and no effect vs idle is meaningful in either session**, at any level, on either feed.

**Meaningful in one session only (open):** RAM on replay 1,000 and 4,000 (s1), staged 200 (s2) and
idle-end (s2); lag max on replay 1,000 (s2) and staged 1,000 / 4,000 (s1); staged 200 JS thread (s1).

## The slow-tap tail repeats

Taps with input delay over two frames (33.4 ms), of 140 per build and run (in brackets: iterations with
any, of 10):

| | idle | replay 200 | 1,000 | 4,000 | staged 200 | 1,000 | 4,000 | idle-end |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| s1 jsCore | 0 | 4 (4) | 5 (3) | 7 (5) | 17 (8) | 12 (7) | 16 (7) | 0 |
| s1 kmpCore | 0 | 29 (10) | 23 (10) | 17 (7) | 19 (8) | 27 (10) | 26 (10) | 0 |
| s2 jsCore | 1 | 4 (3) | 4 (4) | 4 (3) | 12 (7) | 16 (7) | 17 (10) | 0 |
| s2 kmpCore | 0 | 23 (10) | 24 (9) | 14 (8) | 32 (10) | 18 (6) | 30 (9) | 0 |

On replay, kmpCore has 2–7× jsCore's slow taps in both sessions, spread over most iterations. On staged,
both builds have a tail, kmpCore's somewhat heavier. The per-kind p90 moves more between sessions than
these counts (kmpCore's replay-200 tapBack p90 was 34.3 ms in s1, 22.0 ms in s2), so the counts are the
number to report. It is a replicated observation, not part of the pre-registered test, reported next to
the verdict as running against H2. Replay 4,000's lag max (+14.0 / +21.4 ms, meaningful in both sessions)
fits the same picture of an occasional long stall (session 1 NOTES has the candidate causes and the
planned trace).

*Follow-up, 2026-11-13, after this session:* the diagnostic trace (`2026-11-13_diag-01`) found the slow
taps waiting behind a render in both builds, and the pre-registered jittered-tap check
(`2026-11-13_diag-02`) found the replay tail came from the fixed tap schedule: with each tap timed at
random, 26 vs 18 and 19 vs 15 of 140, not different. The counts above stand as measured.

## H2 (both sessions)
Pre-registered rule, replay 200 and 1,000: kmpCore's JS-thread CPU is lower at both levels in both
sessions; no tap or lag effect vs idle is meaningfully smaller at 1,000 in either. **H2: confirmed for CPU
only.** The rest of the expectations came out as in session 1: jsCore didn't fall behind at 4,000, and
jsCore costs more on replay than staged (JS thread +3.5 / +5.8 / +8.7 points here) while kmpCore is the
same on both.

## Next (unchanged from session 1's NOTES)
The diagnostic trace run (JS-thread task boundaries, GC, CPU frequency) and the rendering before/after
(`startTransition`, row work), each separate from these sessions.

## Tag
`bench/2026-11-13_mid-01`.
