# Session 2026-11-12_mid-02

**BM-05, session 1 of 2** (ADR-0020, benchmarking.md §6 BM-05 note): idle, replay 200 / 1,000 / 4,000,
staged 200 / 1,000 / 4,000, idle-end. `bm-05-run.sh` with the defaults (calibration and warm-up per build
per run, then 5 alternating blocks × 2 iterations, n = 10 per build per run, 40 °C gate). 16:50–18:35 UTC.
One session can't produce a finding (§4.3): everything below is **open** until session 2 agrees.

## Code and setup
- Ran from `ae700f1` (`bench/bm-05-stream`; the pre-registration, `23b1816`, was pushed before it). Perf APKs
  built at 23:18 local from the same app code.
- vivo V2538 (SM7750, Android 16), 120 Hz (`device.json`). Checklist done by the user (fresh restart, airplane
  mode on, Wi-Fi and Bluetooth off), checked over adb: battery 100% on AC, battery saver off, animations 1×,
  manual brightness, 10 min timeout. Started once the post-boot load had settled (load1 4.9).
- Mac: replay server per replay rate (`replay-server.ts`), `adb reverse` re-created every iteration,
  `caffeinate`.

## What changed after the run (no measurement change)
- **`meta.json` regenerated.** The inline heredoc in `bm-05-run.sh` nested `case … )` in `$(…)`, which bash
  misparses inside a heredoc: every run's `meta.json` had a garbled `feed.source` / `feed.transport` and
  wasn't valid JSON, so `collect.ts` couldn't read it. The writing moved to `bm-05-meta.sh`, and the eight
  files were rewritten with it, keeping each run's original `at`. Nothing the phone ran depends on it.
- **Thread metrics in `collect.ts`.** Flashlight keeps 15 characters of a thread name, and OkHttp's
  WebSocket reader is named `OkHttp <url>`, kept as its tail (`alhost:8765/...`), so `cpuOkHttp` matched
  nothing and read 0 in every run. It is now `cpuSocket` (matched by the port). Also added:
  `cpuDefaultExecutor`, kotlinx's timer thread, which runs kmpCore's window deadlines (`select`'s
  `onTimeout`) and was counted nowhere. Raw files unchanged; session 2 uses the same collector.

## Integrity
- 160 of 160 measured iterations kept: no drops, no timeouts, no missing tap entries (14 of 14 every
  iteration), one connection per replay iteration, every feed finished, no unexpected requests.
- Both builds parsed the same totals: 3,983 + 17 rejected of 4,000; 19,885 + 115 of 20,000;
  79,578 + 422 of 80,000. kmpCore lost none (the `select` fix, `68bbabd`).
- Battery at block start 34.2–36.9 °C; the gate never waited.
- Replay server send lateness: p99 ≤ 1.6 ms in every iteration but one, **replay-100 block 3 kmpCore #1**
  (p99 16.9 ms, max 165 ms: a stall on the Mac). Kept, because no exclusion rule was set for it. Its feed
  still arrived complete, and its lag p95 (33.5 ms) is the lowest of kmpCore's ten in that run. Leaving it
  out would make kmpCore's lag a little worse, and no verdict would change. Max lateness elsewhere ≤ 27 ms.
- **idle-end: stable.** Every tap and lag median within one frame of idle, both builds (e.g. tapOpen
  duration 95.3 → 95.7 ms jsCore, 95.2 → 92.7 ms kmpCore), so the effects aren't mixed with heat.

## Results (medians, IQR in brackets; n = 10 iterations, taps n = 70)

**JS-thread CPU** (`mqt_v_js`, %):

| | idle | 200 | 1,000 | 4,000 (stress) |
|---|---:|---:|---:|---:|
| replay jsCore | 5.4 | 27.1 (27.0–27.2) | 30.4 (30.1–30.6) | 34.1 (33.4–34.7) |
| replay kmpCore | 5.4 | **22.0** (21.6–22.1) | **21.2** (20.2–22.4) | **21.0** (20.2–21.9) |
| staged jsCore | | 23.4 (22.7–24.0) | 24.5 (24.0–24.6) | 26.2 (26.1–26.9) |
| staged kmpCore | | 22.1 (21.5–22.6) | 22.5 (22.5–22.9) | 22.4 (21.9–22.6) |

kmpCore − jsCore on replay: −5.1, −9.0, −13.0 points, meaningful at every level. kmpCore stays flat as the
rate rises; jsCore climbs. Most of the JS thread's stream cost is rendering, not parsing: even kmpCore goes
from 5.4% idle to ~22% with a stream (four batches a second re-rendering ten rows).

**Where kmpCore's work went** (replay 200 / 1,000 / 4,000, % of a core): `DefaultDispatch` 6.2 / 11.0 /
11.6, `DefaultExecutor` 1.5 / 3.8 / 1.3; the socket thread is jsCore 3.5 / 9.3 / 7.7, kmpCore 2.8 / 6.6 /
3.4. Total CPU: replay 74.7 / 79.9 / 82.0 jsCore vs 75.8 / 83.4 / 80.6 kmpCore (no meaningful difference);
staged, kmpCore +4.0 / +5.7 / +6.8 points (meaningful). Work moved, not removed.

**What a user would feel** (stream effect vs idle, kmpCore − jsCore shift; frame rule):

| replay | tapOpen input delay | tapOpen duration | tapBack duration | lag p95 |
|---|---:|---:|---:|---:|
| 200 | +3.3 ms | −10.1 ms | −1.5 ms | +2.9 ms |
| 1,000 | +1.6 ms | −2.4 ms | +6.5 ms | +5.4 ms |
| 4,000 | −0.3 ms | −5.3 ms | +3.0 ms | +8.6 ms |

None of the comparisons reaches a frame (16.7 ms), at any level or on either feed. In raw values, lag p95
is jsCore 41.9 / 34.4 / 31.6 ms vs kmpCore 44.6 / 38.2 / 39.0 ms on replay: kmpCore is a little *higher*,
not lower, though under a frame. It is higher in all six stream runs (by 3–8 ms).

**kmpCore has the heavier tail of slow taps** (an observation that runs against H2, outside the
pre-registered rule, which judges medians and effects and stays as written). The medians are close, but
the slow end isn't:

| input delay, p90 | replay 200 | 1,000 | 4,000 | staged 200 | 1,000 | 4,000 |
|---|---:|---:|---:|---:|---:|---:|
| tapOpen jsCore | 31.2 ms | 30.6 | 32.0 | 43.6 | 39.3 | 49.9 |
| tapOpen kmpCore | 49.0 ms | 33.8 | 33.6 | 40.9 | 47.0 | 42.4 |
| tapBack jsCore | 20.9 ms | 20.4 | 19.7 | 20.4 | 20.7 | 21.1 |
| tapBack kmpCore | 34.3 ms | 51.3 | 48.9 | 24.2 | 26.0 | 47.3 |
| **taps over two frames (33.4 ms), of 140: jsCore** | **4** | **5** | **7** | 17 | 12 | 16 |
| **kmpCore** | **29** | **23** | **17** | 19 | 27 | 26 |

Idle has none over two frames in either build. kmpCore's slow taps are spread over all ten of its
iterations in every replay run (not one bad run, and not the Mac-stall iteration). In short, kmpCore's
JS thread does less work but has a heavier tail of slow responses, and a user notices the occasional
slow tap more than a median.

The comparison of feeds narrows it: kmpCore's tail is about the same on replay (17–29) as on staged
(19–27). What changes is jsCore's, which nearly vanishes on replay (4–7) and is there on staged (12–17).
On replay jsCore's work comes as many small `onmessage` tasks a tap can slip between. In kmpCore, on
either feed, each batch arrives as one large JS task, and so do staged jsCore's 10 ms groups. Candidate
causes in kmpCore, untested: that per-batch task (converting the batch through the bridge, then
rendering), or a garbage-collection pause stalling the JS thread's JNI call while Kotlin parses on the
ART heap (staged-400, where Kotlin holds the most, +60 MB, has kmpCore's worst staged tapBack tail).
One trace tells them apart (follow-ups).

**Cadence and backlog:** batch gap p95 medians 290–299 ms in every stream run and build (target 250 ms; no
difference); gap max medians at 4,000 are 312–325 ms. No backlog at any level: at 4,000/s jsCore took in
all 80,000 messages and its taps weren't late. UI FPS 54.5–
56.4 everywhere, no meaningful difference. RAM: replay, kmpCore −21 / −23 MB at 1,000 / 4,000 (meaningful,
−12 at 200 not); staged, kmpCore +18 / +60 MB at 1,000 / 4,000 (the staged feed is held in Kotlin).

## Against the pre-registered expectations (§6)
- **200:** FPS the same ✓; JS-thread CPU lower in kmpCore by ≥ 1 point ✓ (5.1); tap and lag effects not
  meaningfully different ✓; total CPU similar ✓.
- **1,000:** jsCore's JS-thread CPU clearly higher ✓ (+9.0 points). Its tap input-delay and lag effects
  meaningfully worse than kmpCore's ✗: not different, and lag leans the other way. Cadence worse ✗: the
  same. kmpCore's own threads use more CPU ✓.
- **4,000 (stress, not in the verdict):** jsCore falls behind ✗: no backlog, cadence max like kmpCore's,
  taps not late. kmpCore's JS-thread numbers near their 200 values ✓.
- **Replay vs staged:** jsCore worse on replay at every level, most at 4,000 ✓ (JS thread +3.7 / +5.9 /
  +7.9 points; the native → JS event per message). kmpCore about the same ✓ (−0.1 / −1.3 / −1.4).
  jsCore's *lag* is lower on replay than staged at 1,000 and 4,000 (34.4 vs 40.9, 31.6 vs 41.4 ms): many
  small `onmessage` tasks delay a timer less than the staged timer's groups do.

## H2, after one session (open)
By the pre-registered rule (replay, 200 and 1,000): kmpCore's JS-thread CPU is lower at both, and no tap or
lag effect differs, so session 1 reads **"confirmed for CPU only"**. It becomes the verdict only if session
2 agrees. Reported next to it, whatever session 2 shows: kmpCore's heavier tail of slow taps on replay
(above), which the report states plainly as running against H2.

## Open questions (not explained, not tested here)
- **Taps are faster during a stream than at idle**, in both builds: tapOpen duration −15 to −32 ms,
  tapBack −15 to −28 ms vs idle, while input delay is 3–8 ms longer. idle-end rules out heat. Likely
  explanation, unchecked: the CPU governor keeps the cores at higher clocks under a 70–80% load than at
  31%, so rendering finishes sooner. Both builds share it, so comparing their effects holds, but an effect
  vs idle is "stream load minus idle", not only the stream's cost. CPU frequencies weren't recorded; this
  stays a limitation for both sessions rather than changing the protocol between them.
- **jsCore's lag and socket CPU fall from 1,000 to 4,000** (lag p95 34.4 → 31.6 ms; socket 9.3 → 7.7%),
  as kmpCore's socket and timer threads do. Possibly fewer, fuller socket reads at the higher rate.
- **Rendering is most of the JS thread's stream cost, in both builds.** kmpCore goes from 5.4% idle to
  ~22% with a stream at any rate: ~16.6% of a core, about 40 ms of JS work per batch at four batches a
  second. Lag p95 during streams is 31–46 ms (two to three frames) in both builds. The tab already
  memoizes its rows, so it isn't the whole tab re-rendering. Every batch really changes all ten rows (at
  20+ trades a second per market, every 250 ms window has a new price for each), and each changed row
  re-renders in full (avatar and names included), rebuilds its sparkline's SVG path for the live point
  and starts a new flash animation: 40 path updates and 40 animation starts a second. While a detail is
  open, its candle chart also redraws once per batch. A product optimization (memoized static parts of a
  row, the sparkline's live point updated less often, fewer animation starts) would likely help both
  builds more than the core does. As in BM-07, the rendering outweighs the architecture.

## Follow-ups, after session 2 (not before: session 2 must repeat this one)
1. **Diagnostic run, not a measured session.** kmpCore and jsCore replay-100, plus an idle run, with one
   trace each and `/sys/devices/system/cpu/cpu*/cpufreq/scaling_cur_freq` sampled throughout.
   - **Task boundaries on the JS thread**, not only GC: RN's `RuntimeScheduler` task slices, the Nitro
     callback that delivers a batch (kmpCore) or the `onmessage` tasks (jsCore), and the React commit,
     alongside GC events and the JS thread's states.
   - **For each slow tap, which task it waited behind.** That separates the three candidates at once:
     the bridge conversion, a render inside the callback's own task (a tap waits behind conversion plus
     the whole ~40 ms render), or a GC pause. If React schedules the render as a task of its own, the
     scheduler can run the tap between the two, as it likely does between jsCore's small tasks.
     (Expected, to confirm rather than assume: an update from outside an event is scheduled as its own
     task at default priority, but that render doesn't yield once started; only a transition does.)
   - **Check first** that the perf build emits those trace sections. If it takes a tracing-enabled
     build, that build is a different build, so the trace explains the sessions' numbers; it doesn't
     replace them.
   - It also answers the governor question: are the clocks higher under a stream than at idle?
2. **Rendering, as its own before/after**, in both builds with the same BM-05 runs, reported separately
   from H2:
   - the price-update `setState` in `InvestProvider` wrapped in `startTransition` (price ticks aren't
     urgent, so React renders them as interruptible, low-priority work a tap can cut into);
   - the row changes above (memoized static parts, fewer sparkline path updates and animation starts).
   Likely to shrink the tail in both builds, probably more than the choice of core does.

## Tag
`bench/2026-11-12_mid-02`.
