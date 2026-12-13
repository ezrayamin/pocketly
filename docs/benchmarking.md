# Pocketly — Benchmarking Plan

**Status:** In use (sessions since 2026-10-04; changes are dated where they are made) · **Related:** `product.md`, `requirements.md`, `performance-report.md`, ADR-0009, ADR-0020, ADR-0021, ADR-0022 · **Last updated:** 2026-11-21
**Primary platform:** Android (most target users). iOS results are optional and reported separately.

---

## 1. Goal

Compare the performance of two builds of the **same app**:

| Build | Business logic runs in | UI |
|---|---|---|
| **`jsCore`** (bare React Native) | TypeScript on the JS thread (Hermes) | React Native |
| **`kmpCore`** (React Native + KMP) | Kotlin compiled to native code, called through a native module | React Native |

Both builds share identical screens, navigation, dependencies and fake-backend behavior. **The only variable is where the core logic runs.**

## 2. Hypotheses

Written before any measurement, then confirmed or rejected in the report.

| ID | Hypothesis | Expected winner |
|---|---|---|
| H1 | CPU-heavy work (aggregations, large parsing) is faster in Kotlin | `kmpCore` |
| H2 | Moving logic to Kotlin lowers JS-thread CPU during streams, so JS FPS stays higher | `kmpCore` |
| H3 | Many tiny calls are slower in `kmpCore` because each one crosses the bridge | `jsCore` |
| H4 | List scrolling and animation performance are the same in both builds (control) | Tie |
| H5 | `kmpCore` has a slightly larger app size (Kotlin stdlib, Ktor, SQLDelight) | `jsCore` |
| H6 | Cold start differs by less than 10% | Tie / slight `jsCore` |
| H7 | A Baseline Profile improves `kmpCore` startup more than it improves `jsCore` | `kmpCore` + profile |

> **Note (2026-11-12, before any BM-05 session): how H2 is measured.** H2's text above is kept as
> written. Flashlight has no JS FPS on Android, so "JS FPS stays higher" can't be measured as
> such. BM-05 measures H2 through **JS-thread CPU** (Flashlight, `mqt_v_js`), the **JS-thread lag
> probe** (how late a 16 ms timer fires) and **tap input delay** (Event Timing), each also as its
> effect against the idle control (§6, BM-05 note).
>
> **Note (2026-11-12): H5's libraries.** The table says Ktor; kmpCore uses OkHttp (React Native's
> copy, `compileOnly`, ADR-0019 §6) for the price stream and no HTTP client for the fake backend,
> next to the Kotlin stdlib, kotlinx.coroutines and kotlinx.serialization, SQLDelight and Koin.
> H5 is unchanged: kmpCore is expected to be larger.

## 3. Repository Setup

### 3.1 Layout

```
pocketly/
├── apps/mobile/                     # single RN app (screens import only core-contract)
│   └── android/app/build.gradle     # productFlavors: jsCore, kmpCore
├── packages/
│   ├── core-contract/               # TS interface + shared types (the only thing UI imports)
│   ├── core-js/                     # TypeScript implementation
│   └── core-kmp/                    # TS wrapper around the Kotlin native module
├── shared/                          # KMP module
├── benchmarks/
│   ├── maestro/                     # flows: bm-01-start.yaml, bm-02-scroll.yaml, ...
│   ├── macrobenchmark/              # Android Gradle module (startup, frame timing)
│   ├── scripts/                     # run-all.sh, collect.ts, charts.ts
│   ├── fixtures/                    # seeded datasets (200 / 1k / 10k transactions)
│   └── results/
│       └── 2026-10-xx_<device>/     # raw JSON/CSV per run session
└── docs/performance-report.md
```

### 3.2 Android product flavors

```groovy
// apps/mobile/android/app/build.gradle
android {
    flavorDimensions "core"
    productFlavors {
        jsCore {
            dimension "core"
            applicationIdSuffix ".js"
            resValue "string", "app_name", "Pocketly JS"
        }
        kmpCore {
            dimension "core"
            applicationIdSuffix ".kmp"
            resValue "string", "app_name", "Pocketly KMP"
        }
    }
}

dependencies {
    kmpCoreImplementation project(":shared")   // jsCore ships with no Kotlin shared code
}
```

- Both builds install side by side: `com.pocketly.js` and `com.pocketly.kmp`.
- **JS bundle:** select the core at bundle time with an inlined env variable (e.g. `CORE_IMPL=kmp`), so the unused core is removed from the JS bundle. Otherwise `kmpCore` would also ship `core-js` code and the size comparison would be off.

```ts
// packages/core-contract/src/index.ts
export interface Core {
  getWallet(): Promise<Wallet>;
  getTransactions(cursor?: string, limit?: number): Promise<Page<Transaction>>;
  computeSpendingSummary(month: string): Promise<SpendingSummary>;
  ingestTransactions(json: string): Promise<number>;
  priceStream(symbols: string[]): Subscription<PriceTick[]>;
  // ...
}

// apps/mobile/src/core.ts
export const core: Core =
  process.env.CORE_IMPL === 'kmp' ? require('core-kmp').core : require('core-js').core;
```

### 3.3 Parity rules (both cores)

| ID | Rule |
|---|---|
| BM-PAR-01 | Both cores pass the **same contract test suite** (same inputs → same outputs) before any benchmark counts |
| BM-PAR-02 | Same algorithms. No "optimized in one, naive in the other" |
| BM-PAR-03 | Same storage engine underneath (SQLite), or storage is benchmarked as a separate scenario |
| BM-PAR-04 | Same fixtures, same random seed, same fake API latency |
| BM-PAR-05 | Same React Native version, Hermes on, minification on, release signing |

> **BM-PAR-03 in practice (ADR-0009):** both cores store data in SQLite, but through different
> libraries: `jsCore` uses op-sqlite (its own bundled SQLite, over JSI), `kmpCore` uses
> SQLDelight on the platform's SQLite. Same schema (generated from the same `.sq` files),
> different engine builds. So every scenario that touches storage reports it separately:
> `bench.lastStorageMs()` next to `bench.lastComputeMs()` (§5.2). Bulk writes follow the same
> pattern in both: one transaction, one prepared statement bound and stepped per row (from
> 2026-10-11; before that, `jsCore` re-prepared the statement for every row).

## 4. Environment & Test Rules

### 4.1 Devices

| Tier | Spec guideline | Why |
|---|---|---|
| **Low-end (required → dropped 2026-10-17)** | ≤ 4 GB RAM, entry-level chipset | Most target users are on Android, and differences are largest here |
| **Mid-range (required)** | 6–8 GB RAM | Typical modern device |
| High-end (optional) | Flagship | Shows the ceiling |

Record each device's **model, chipset, RAM, Android version and build number** in the results folder.

> **Known limitation (decided 2026-10-17): one mid-range device.** Every session runs on the vivo
> V2538 (Snapdragon SM7750, 8 GB, Android 16). The low-end phone was dropped from the plan; the
> report says so wherever a result could depend on the tier (performance-report.md,
> Limitations), and differences on a low-end phone are expected to be larger, not smaller.

### 4.2 Pre-run checklist

- [ ] **Release-optimized** builds of both flavors, freshly installed: `release`, or `perf` when the scenario needs launch arguments (§5.3). Never debug
- [ ] Device restarted at the start of the session
- [ ] Airplane mode on (the fake API is local), Wi-Fi/Bluetooth off
- [ ] **Do Not Disturb on, with notification pop-ups hidden** (added 2026-11-14, after
  `2026-11-14_diag-05`). A heads-up notification covers the top of the screen, where the runner
  taps Back. The vivo posts "battery full" while charging at 100%, and in diag-05 a runner tap on it
  opened the power-saving manager. `device-info.sh` fails unless DND is on and its policy hides
  pop-ups (`SUPPRESSED_EFFECT_PEEK`); `ALLOW_NO_DND=1` records the state and goes on.
- [ ] **Foreground check** (automatic): the tap-driven runners (`bm-05-stream.sh`, `bm-07-flow.sh`,
  `bm-02-scroll.sh`) fail an iteration if, during its measured steps, any input went to a window
  that isn't the app's or another activity was resumed (`foreground.sh`, from the system event
  log). Such an iteration is a failed iteration (§4.3), kept as evidence
- [ ] Battery > 50%, same charging state for every run
- [ ] Fixed screen brightness, screen timeout disabled
- [ ] Refresh rate **pinned** in display settings (not adaptive), and recorded: run `device-info.sh` with `EXPECTED_HZ=<rate>`, which fails if the setting differs. The ROM can still run the app at a lower rate (the vivo V2538 runs Pocketly at 60 Hz with the setting at 120); BM-02 records the in-app rate per iteration
- [ ] Developer-option animation scales at **1x**
- [ ] No other apps open, and battery-saver / performance modes off
- [ ] Device temperature checked (`adb shell dumpsys battery` → temperature); 2 min cooldown between scenario batches. Record the temperature at the start of every block or run (BM-01: per launch; BM-02: `temperatures.csv`). Temperatures depend on the scenario (BM-01 sessions ran at ~35 °C; BM-02's continuous flinging needs a 40 °C gate), so compare builds within a scenario, never temperatures across scenarios
- [ ] Builds run **alternately** (js, kmp, js, kmp…) rather than all-js then all-kmp, so device drift affects both equally

### 4.3 Iterations & statistics

| Measurement type | Warm-up runs (discarded) | Measured runs |
|---|---|---|
| Startup (BM-01) | 2 | 20 |
| Flow-based (Flashlight) | 1 | 10 |
| Micro / operation timing (in-app harness) | 5 | 50 |

- Report **median, p90 and IQR**, plus the number of runs. Don't report averages alone.
- Report the **coefficient of variation** (CV). If CV is > 10%, the environment is too noisy: fix it and rerun.
  **For timings, the CV rule applies only to metrics with a median above 2 ms.** Below that, the
  spread is set by timer precision and scheduling jitter rather than by the environment: a
  0.1–0.3 ms wobble (a thread wake-up, a GC tick, clock granularity) is already more than 10% of
  a 1 ms median, and derived timings (bridge overhead = end-to-end − compute − storage) add up
  the jitter of three clocks. Sub-2 ms timings are still reported with their CV, IQR and CI;
  they just don't trigger a rerun. Non-time metrics (frame rate, CPU %, memory) keep the plain
  10% rule. (Added 2026-10-11, before the 2026-10-11 session; earlier summaries flag all rows.)
  **For rate metrics under 5% (e.g. janky frames), judge differences in absolute percentage
  points, not by CV.** A few frames move a 0.8% rate by a third, so its CV says nothing about
  the environment. `collect.ts` doesn't flag their CV; the shift and its CI are in points.
  (Added 2026-10-11, during that session's write-up.)
- **Rates under 5% are judged in absolute percentage points, for meaningfulness too** (added
  2026-10-17, before the BM-07 rerun). The rule above covered only the CV; a relative change
  still decided "meaningful", so a thread's CPU going from 4.6% to 4.2% (−0.4 points, −8.9%)
  counted as a difference. Now, when both builds' medians are under 5% (janky frames, a thread's
  CPU), a difference is meaningful only if the medians differ by **at least 1 point** and the
  IQRs don't overlap.
- **Short BM-07 steps are frame-quantized** (added 2026-10-17, before the BM-07 rerun). A step
  shorter than ~3 frames (median under 50 ms at the app's 60 Hz) moves by whole frames: a frame
  or two of scheduling is a large share of 20–30 ms. The CV rule doesn't apply to them, and a
  difference is meaningful only if the shift is **at least one frame (16.7 ms)** with
  non-overlapping IQRs. Longer steps follow the normal rules.
- **A difference becomes a finding only when it is meaningful in two sessions** (added
  2026-10-17, after BM-07's `mid-04` and `mid-05`). One session that passes the rule above (>5%
  with non-overlapping IQRs, or a special case) is reported as *open*, with both sessions' numbers,
  until a second session on the same code (or a trace that explains it) agrees. Example: BM-07's
  amount step, kmpCore −13 ms in `mid-04` (not meaningful) and −33 ms in `mid-05` (meaningful):
  open. Results already confirmed across sessions (for instance BM-02's control) stay as they are.
- **Keep every iteration that completed; exclude only failed ones**, and report how many were
  excluded. Flashlight: status `SUCCESS` is kept even if its trace lost events (that affects
  the frame-time trace of that iteration, not whether it ran). Harness: a cold start whose
  result was logged. Never drop an iteration because its numbers look odd. (`collect.ts` has
  worked this way since the first BM-02 session; written down 2026-10-11.)
- Treat a difference as meaningful only if it's **> 5%** *and* the IQRs don't overlap. Optional: a Mann-Whitney U test.

### 4.4 Input timing under periodic work

*Added 2026-11-13, after BM-05's jittered-tap check (`2026-11-13_diag-02`).*

**When a scenario measures responsiveness while the app does periodic work (a stream, a timer, a
polling loop), the scripted input must be timed at random over at least one period of that work.**
A fixed schedule can fall into step with it. Every input then lands at the same point in the
cycle, and where that point falls (inside the periodic work or clear of it) decides the result,
not the build. BM-05's sessions tapped 250 ms apart against 250 ms batches, and that alone made
kmpCore's 2–7× heavier tail of slow taps. With each tap moved by a random 0–250 ms, the two builds
didn't differ. Scripts take the offsets from a fresh random draw for each input and save them with
the iteration's results.

The scripted scenarios, checked against the rule:
- **BM-05** (taps during a stream): taps jittered over one batch interval (`TAP_JITTER_MS=250`)
  from the jittered-tap check on. The two sessions before it used fixed times. Their medians and
  effects vs idle stand (within 7 ms of the check's), and their slow-tap counts are reported with
  the check next to them. **Not affected:** JS-thread lag (p95, max) is sampled continuously by a
  16 ms timer for the whole run, not at tap times. So the input schedule can't explain kmpCore's
  longer worst stall at 4,000 messages a second (lag max +14 / +21 ms, meaningful in both
  sessions). It stays a small open item.
- **BM-07** (transfer flow, fixed `STEP_S`): **fixed timing is fine.** Nothing periodic runs on the
  JS thread during the flow. The processing spinner is a native-driver animation, so it runs on
  the UI thread. The result screen's status poll runs only while a transfer is pending, and every
  BM-07 transfer is Sent at once. The recipient search delay fires once per query. Notifications
  arrive as events, not by polling. The fake backend's latency is fixed, not periodic.
- **BM-02** (scrolling): fixed swipe cadence. It measures frame rate and CPU, not the response to
  an input, and the list loads pages on demand, not on a timer. The rule doesn't apply.
- **BM-01, BM-09, BM-03, BM-04, BM-06**: no scripted input during the measurement.

## 5. Tools

| Tool | Used for | Notes |
|---|---|---|
| **Flashlight** (`flashlight test`) | FPS, JS FPS, CPU per thread, RAM across Maestro flows | Main tool. No app setup needed. RAM is RSS only |
| **Maestro** | Repeatable user flows that drive Flashlight runs | One YAML per scenario in `benchmarks/maestro/` |
| **Jetpack Macrobenchmark** | Cold/warm startup (`StartupTimingMetric`), frame timing (`FrameTimingMetric`), Baseline Profile comparison | Targets each flavor by package name |
| **In-app benchmark harness** | Timing of individual core operations (BM-03, BM-04, BM-06) | Hidden screen inside the developer menu (FR-DEV) |
| **Perfetto** | Deep dives when a result is surprising | Add `Trace.beginSection()` in Kotlin |
| `adb shell dumpsys meminfo <pkg>` | PSS memory | Complements Flashlight's RSS |
| APK Analyzer, `bundletool get-size total` | App size | Compare per-ABI download size |

> **Change (2026-10-03): BM-01/BM-09 use platform startup logs, not Macrobenchmark.**
> On the mid-range device (vivo V2538, Android 16) Macrobenchmark 1.5.0 and 1.4.1 both hang
> after measuring (in a `cmd package dump` call that returns ~1 MB on this ROM), the test
> process is SIGKILLed with an empty results file, and `timeToFullDisplayMs` is never
> recorded. `benchmarks/scripts/bm-01-startup.sh` instead measures each cold start with
> `am start -W` and reads ActivityTaskManager's `Displayed` / `Fully drawn` lines, which use
> the same definitions as Android vitals. Compilation is set with `cmd package compile`
> (`verify` = `CompilationMode.None`; `speed-profile` for BM-09). Page cache can't be dropped
> without root, the same as Macrobenchmark on non-rooted devices. The Macrobenchmark module
> stays in `benchmarks/macrobenchmark/` for devices where it works. **The same goes for
> `BaselineProfileRule`** (checked 2026-11-20, `2026-11-20_diag-06`): it hangs too, so BM-09's
> profiles are recorded over adb by `bm-09-profile.sh` (ADR-0022).
>
> **Time to fully drawn** is reported natively in the draw pass of the first frame that
> contains `<FullyDrawnMarker />` (rendered once Home has data). Calling `reportFullyDrawn()`
> from a JS effect is too early: it runs before Fabric mounts the native views, so Android
> stamps an earlier, sometimes empty, frame.
>
> **Change (2026-10-05): BM-02 drives flings with `adb shell input`, not Maestro.** On the same
> device, Maestro 2.11's driver hangs or fails on the view-hierarchy call (120 s timeouts), while
> `uiautomator dump` takes ~3 s. `benchmarks/scripts/bm-02-scroll.sh` makes a fixed number of
> flings per pass (no screen reads while scrolling), and `bm-02-run.sh` runs it under Flashlight
> as three steps so that only the scrolling is measured: the cold start with launch arguments is
> `--beforeEachCommand`, the end-of-list check `--afterEachCommand` (with `--skipRestart`).
> Blocks of 2 iterations alternate builds and each waits until the battery is ≤ 40 °C: a first
> run without the gate drifted from 39 to 45 °C and skewed one build. The Maestro flow
> (`bm-02-scroll.yaml`) stays for devices where Maestro works.
>
> **Live feeds stay out of other scenarios.** Home has no price feed (Invest/F10 is hidden
> until it ships). When a live feed returns, it must not run during BM-01/BM-02: start it only
> after "fully drawn" and give it a launch flag that disables it. BM-05 measures it alone.

### 5.1 Example Flashlight run

Maestro's driver dies on the vivo V2538 (BM-02, BM-07), so the Flashlight scenarios drive the
app with adb input from shell scripts, one step per Flashlight hook. One BM-05 block, as
`bm-05-run.sh` runs it:

```bash
flashlight test \
  --bundleId com.pocketly.kmp \
  --skipRestart \
  --beforeEachCommand "benchmarks/scripts/bm-05-stream.sh com.pocketly.kmp replay-100 prepare" \
  --testCommand "benchmarks/scripts/bm-05-stream.sh com.pocketly.kmp replay-100 run" \
  --afterEachCommand "benchmarks/scripts/bm-05-stream.sh com.pocketly.kmp replay-100 verify" \
  --iterationCount 2 \
  --resultsFilePath benchmarks/results/<session>/bm-05-replay-100/01-kmpCore.json \
  --resultsTitle "BM-05 replay-100 kmpCore (block 1)"

# collect.ts turns every block of both builds into summary.md / summary.csv:
npx tsx benchmarks/scripts/collect.ts benchmarks/results/<session>
```

### 5.2 In-app benchmark harness

A screen in the developer menu that runs core operations N times and exports the results as JSON (shared to a file or logged to `adb logcat`).

It records **two timings** for every `kmpCore` operation:

| Timing | Measured where | Meaning |
|---|---|---|
| **End-to-end** | In JS with `performance.now()` around the `core.*` call | What the user actually experiences |
| **Compute only** | In Kotlin, inside the function | Pure native work |

**Bridge overhead = end-to-end − compute only.** For `jsCore`, end-to-end and compute are the same thing.

Operations that also touch SQLite record a third timing, **storage** (`bench.lastStorageMs()`),
which is kept out of compute in both cores:

| Operation | `lastComputeMs()` | `lastStorageMs()` |
|---|---|---|
| `computeSpendingSummary` (BM-03) | the calculation | reading the month's ledger from the replica |
| `ingestTransactions` (BM-04) | parse + validate | writing the accepted rows to the replica |
| `formatMoneyBatch` (BM-06) | formatting | 0 |

For `kmpCore`, bridge overhead is then end-to-end − compute − storage.

The timing getters, `formatMoneyBatch`, the ingest entry points and `echo` are `BenchCore`
methods (`packages/core-contract/src/bench.ts`), not `Core` methods: benchmark-only code is in
perf builds only (ADR-0003, "Benchmark-only code"; CI's `check-release-clean.sh`). They work on
the running core's own replica and timings, and BM-03 still times `Core.computeSpendingSummary`.

**Implementation** (`apps/mobile/src/bench/`, run by `benchmarks/scripts/bm-harness.sh`). A perf
build started with `pocketly.bench=BM-03|BM-04|BM-04b|BM-06` (plus `benchRuns`, `benchWarmup`, `benchMemory`) renders
only the harness screen, runs the scenario in-process and logs the result to logcat, where the
runner collects it. Inputs are built through the `Core` API rather than bundled files, so both
builds get byte-identical inputs (each result carries input and output checksums, compared by
`collect.ts`) and neither bundle grows (BM-08):

| Scenario | Setup (not timed) | Timed per run |
|---|---|---|
| BM-03 | `resetData({ seed: 7, transactionCount: 10000 })` (syncs the replica) | `computeSpendingSummary('2026-09')` |
| BM-04 | payload: the seed-2026 × 5,000 dataset paged out of the core, ids `in-…`, canonical JSON; before every run `resetData(DEFAULT_DATASET)` | `ingestTransactions(payload)` |
| BM-04b | as BM-04, plus `stageIngestPayload(payload)` before every run: the payload is already on the core's side, as a network response would be in a core that owns the network | `ingestStaged()` |
| BM-06 | 10,000 deterministic amounts | 10,000 × `formatMoney`, then 1 × `formatMoneyBatch`, then 10,000 × `echo` (call cost with no work: `echoEndToEndMs`) |

Each cold start runs the warm-up and measured iterations; rounds alternate builds and wait for
the battery to cool (`temperatures.csv`), as BM-02 does.

**Memory rounds** (`MEMORY=1 bm-harness.sh …`, BM-04's peak memory) are separate from the
timing rounds and go to `<scenario>/memory/`; their timings are not used. The app gets
`pocketly.benchMemory=true`, idles 1 s after the warm-up and logs `bench-mark` lines:
`measure-start`, `op-start <i>`/`op-end <i>` around each measured call (outside the timed
span), `measure-end`. Meanwhile `rss-sampler.sh`, running on the device, appends VmRSS and
VmSwap from `/proc/<pid>/status` every ~2–4 ms, timestamped with the shell's `$EPOCHREALTIME`,
the clock `logcat -v epoch` uses. After the run the runner saves `/proc/<pid>/status` (VmHWM)
and `dumpsys meminfo`. `collect.ts` reports, in MB:

| Metric | Per | Meaning |
|---|---|---|
| `rssStart` | cold start | median RSS over the first second of samples (~0.5 s after launch, before setup and warm-up) |
| `rssBaseline` | cold start | median RSS over the idle second before `measure-start`, i.e. **after** setup and the warm-up runs: it includes whatever the warm-up left behind |
| `rssPeak`, `rssPeakOverBaseline` | cold start | max RSS from `measure-start` to `measure-end`, and minus the baseline |
| `rssOpDelta` | measured call | max RSS during the call − the last sample before it |
| `vmHwm` | cold start | kernel peak RSS since process start (includes startup and setup) |
| `meminfoTotalPss`, `meminfoTotalRss`, `meminfoJavaHeapPss`, `meminfoNativeHeapPss` | cold start | `dumpsys meminfo` App Summary after the run |

RSS leaves out swapped pages, and this phone swaps to zram, so the verdict line counts rounds in
which VmSwap moved more than 1 MB. A peak shorter than the sampling interval can be missed.

```json
{
  "scenario": "BM-03",
  "build": "kmpCore",
  "device": "low-end-01",
  "warmup": 5,
  "runs": 50,
  "endToEndMs": [12.4, 11.9, ...],
  "computeMs": [9.8, 9.6, ...]
}
```

### 5.3 The `perf` build and launch arguments

Benchmarks install the **`perf`** build type (`assembleJsCorePerf`, `assembleKmpCorePerf`).
It is `release` in every respect (R8, bundled JS, Hermes, profileable, release signing, the
same package ids, so it installs over a release build) with one addition: it reads
**launch arguments**. A `release` build ignores them.

Launch arguments are `pocketly.*` intent extras. They are applied **before the first screen
loads**, so a cold start measures exactly the requested setup. (Dev links can't do that:
they arrive after the first load has started.) Unknown keys and bad values stop the app with a
visible error (`launch-args-error`) rather than letting it run on defaults.

| Extra | Values | Effect |
|---|---|---|
| `pocketly.tab` | `home`, `history`, `profile` | Start tab |
| `pocketly.seed`, `pocketly.transactionCount`, `pocketly.nowMillis` | integers | `resetData()` with this dataset before anything loads (unset fields: `LIVE_DATASET`'s) |
| `pocketly.network.mode`, `pocketly.network.normalLatencyMs`, `pocketly.network.failureRatePercent`, `pocketly.network.readTimeoutMs`, `pocketly.network.seed` | as `setNetworkSimulation` | Fake backend, same rules as the dev link |
| `pocketly.skipLock` | `true`, `false` | No PIN gate (FR-LOCK-01): the app opens straight to its tabs. BM-01/BM-09 and BM-02 always pass `true`; each session's NOTES says so. The harness (`pocketly.bench`) never shows the gate |

```bash
adb shell am start -W -n com.pocketly.kmp/com.pocketly.MainActivity \
  -e pocketly.tab history --ei pocketly.transactionCount 1000
```

Maestro's `launchApp: arguments:` sends the same extras (see `bm-02-scroll.yaml`). Arguments
are read at cold start only. A dataset argument resets the databases on **every** launch, so
leave it out of startup scenarios (BM-01/BM-09) unless the reset is part of what is measured.
iOS has no equivalent yet.

> **Change (2026-10-12, slice 5): BM-01/BM-09 run on `perf` builds with `pocketly.skipLock=true`.**
> With the PIN gate, a cold start on a release build stops at the lock screen, so Home's "fully
> drawn" never fires. `perf` differs from `release` only in reading launch arguments, so BM-01
> numbers stay comparable with earlier `release` sessions; the NOTES of the first session after
> the change should still say so. A later metric could time "cold start → lock screen", which is
> what users see first.

## 6. Scenarios

| ID | Scenario | Metrics | Tool | Tests |
|---|---|---|---|---|
| **BM-01** | **Cold start → Home rendered** with 200 cached transactions | Time to initial display, time to fully drawn | Platform startup logs (§5 note) | H6 |
| **BM-01-lock** | **Cold start → lock screen drawn** (added 2026-10-16), **release** builds, onboarded installs, biometrics off | Time to initial display, time to fully drawn (the lock screen's marker) | Platform startup logs, `TARGET=lock bm-01-startup.sh` | H6 |
| **BM-02** | **Scroll History, 1,000 items** (fling top → bottom ×3) | UI FPS, CPU per thread (JS, UI, Render), RAM. Flashlight has no JS FPS or frame overrun on Android | Flashlight + adb input (§5 note) | H4 (control) |
| **BM-03** | **Spending summary from 10,000 ledger entries** (group by category and day, totals, balance check) | End-to-end ms, compute ms | In-app harness | H1 |
| **BM-04** | **Ingest 5,000 transactions** from JSON → validate → write to SQLite cache | End-to-end ms, peak memory | In-app harness + `dumpsys meminfo` | H1 |
| **BM-04b** | BM-04 with the payload **already in the core** (staged before the timed call), as if the core had fetched it | End-to-end ms | In-app harness | H1 |
| **BM-05** | **Live price stream on the Invest tab** (ADR-0020): 10 markets at **20 / 100 / 400** trades/s each (200 / 1,000 / 4,000 messages/s; the last a stress test) for 20 s, every trade a JSON message the core parses, one batch to the UI per 250 ms. Two feeds: **replay** (the core's real socket to a local replay server; primary) and **staged** (`prepareStream`, the core's timer; secondary), plus an **idle** control (no stream, same taps). 7 × (row → detail, Back) during the stream | CPU per thread (JS thread first), UI FPS, RAM; tap response (`tapOpen`, `tapBack`: Event Timing input delay and duration, and their effect vs idle); JS-thread lag (16 ms timer); batch cadence; messages parsed | Flashlight + adb input (notes below) | H2 |
| **BM-06** | **Bridge stress**: 10,000 sequential tiny calls (e.g. `formatMoney`) and 1 batched call with 10,000 items | Total ms, ms per call | In-app harness | H3 |
| **BM-07** | **Full transfer flow** (Home → Send → amount → review → PIN → result), fake latency fixed at 300 ms | Flow duration, FPS during transitions, CPU | Flashlight + Maestro | H4 |
| **BM-08** | **App size** | APK size per ABI, download size, JS bundle size | APK Analyzer, bundletool | H5 |
| **BM-09** | **Startup with Baseline Profile** (BM-01 rerun, compiled `speed-profile` from the APK's baseline profile, the equivalent of `CompilationMode.Partial(BaselineProfileMode.Require)`). Each build's own profile, recorded by `bm-09-profile.sh` (ADR-0022); each session runs a BM-01 block on the same APKs (notes below) | Same as BM-01; per build, the profile's gain; Δgain (kmp − js) | Platform startup logs (`bm-01-startup.sh … baselineProfile`; §5, change of 2026-10-03) | H7 |
| **BM-10** | **What-if: PBKDF2 without crypto libraries** (added 2026-10-16, ADR-0010 §8): `pbkdf2WhatIf` on the pin.json **60,000**-iteration vector, scaled ×10 to the PIN's 600,000 (notes below); pure JS (@noble/hashes, JS thread) vs pure Kotlin (KotlinCrypto HMAC, `Dispatchers.Default`). Never the PIN | Hash ms; longest JS-thread stall (4 ms timer probe); every run's hash checked | In-app harness | H1 (labelled what-if: the shipped PIN uses BM-11's libraries) |
| **BM-11** | **PIN unlock** (added 2026-10-12): `verifyPin` with the right PIN, PBKDF2-HMAC-SHA256 × 600,000 (ADR-0010) | Unlock ms; longest JS-thread stall while hashing (4 ms timer probe) | In-app harness | — (platform crypto in both builds: a cost check, not a hypothesis test) |

### Scenario notes

- **BM-02 is the control.** If the two builds differ noticeably, the setup is skewed (different dependencies, a debug build, etc.). Fix it before trusting any other result.
- **BM-04 vs BM-04b** (added 2026-10-11): BM-04 passes the 1.3 MB payload from JS into the core inside the timed call, which is the path when data starts in JS. In a KMP app whose core owns the network, the response arrives in Kotlin and never crosses the bridge; BM-04b measures that path. Report both.
- **BM-04 must follow BM-PAR-03.** The storage libraries differ (§3.3), so report "parse + validate" (`lastComputeMs`) and "write to DB" (`lastStorageMs`) as separate numbers.
- **BM-01-lock is what users see first** (decided 2026-10-16, before any BM-01-lock session).
  Since slice 5 every cold start opens on the lock screen (FR-LOCK-01), which is the same screen
  in both builds, while BM-01 needs `pocketly.skipLock` on perf builds to reach Home. Release
  builds ignore launch arguments, so BM-01-lock measures them as shipped: the lock screen renders
  `<FullyDrawnMarker />` and reports "fully drawn" (Home mounts only after unlock, so nothing
  else can report first). Before it reaches the screen, each core reads its auth state from
  secure storage (`getAuthState`). Both builds must be onboarded with biometrics off, or the
  biometric prompt would sit over the screen; the runner installs the release APKs over the
  onboarded apps (`adb install -r`, same ids and signing key) and never uninstalls. Same rounds
  and order as BM-01 (alternating, 2 warm-up + 20 measured, compilation `verify`). The PIN entry
  itself is not timed here (BM-11).
- **BM-01 reads the replica.** Data persists across launches (ADR-0009). The first launch after a fresh install seeds the fake server and syncs all 200 entries into an empty replica; later launches show the cached data, then sync a zero-entry delta. That first launch is one of the discarded warm-up runs, so the measured runs are all "cached" starts.
- **BM-02** uses the perf build with `pocketly.tab=history` and `pocketly.transactionCount=1000` (§5.3). Pages of 20 load from the replica while scrolling, as in normal use. Only the scrolling is measured (§5 note); its frame rate reflects the fling cadence as well as rendering, so compare builds within a run, not against 60 fps.
- **BM-06** compares the cost of chatty and batched bridge calls. The batched result tells you how to design the bridge API, which belongs in an ADR.
- **BM-11** times the shipped design: library or platform crypto in both builds (quick-crypto/OpenSSL vs javax.crypto on Android, CommonCrypto on iOS), so it answers "is 600,000 iterations fast enough on the slowest phone?" and "does the lock screen stay responsive?", not "JS vs Kotlin". BM-10 is that what-if. BM-11 replaces the install's PIN; run it on benchmark installs only.
- **BM-10 runs at 60,000 iterations, a tenth of the PIN's** (decided 2026-10-16, before any BM-10
  session). At 600,000, one jsCore run took 122.5 s on the vivo (kmpCore: 0.97 s; single-run
  check, 2026-10-16), so a standard session (5 rounds × (10 + 5 warm-up) per build) would keep
  jsCore busy for ~2.5 hours, with every run at risk of the screen timing out. PBKDF2's cost is
  linear in the iteration count (the same HMAC repeated), so `collect.ts` also reports
  `hashMsAt600k` = `hashMs` × 10, which is the number to set against BM-11's unlock time, always
  labelled as scaled. `jsMaxGapMs` is not scaled. Sessions use **3 rounds × 5 measured runs (+ 1
  warm-up per round) for both builds**, n = 15, smaller than usual (kmpCore could do more, but
  both builds get the same n); the session NOTES say so. jsCore holds one CPU core at full load
  for ~4 minutes, so builds alternate every round and the cooling check runs between blocks.
- **BM-10** answers "what does keeping crypto in the core's own language cost?", without native libraries on either side. Both are libraries, so neither side is hand-tuned by us: @noble/hashes 1.8.0 and KotlinCrypto 0.8.0 (only the PBKDF2 loop is ours, checked against pin.json). In jsCore it blocks the JS thread for the whole hash (noble's async variant yields only to microtasks), so `jsMaxGapMs` ≈ `hashMs` there: in a real app the lock screen would freeze. The freeze itself
  could be avoided by hashing in chunks that yield to the event loop (e.g. via `setTimeout`),
  which keeps the UI responsive but makes the total longer; the total time is the real problem
  either way. Report it as a what-if next to BM-11, never as the shipped unlock time. Touches no secrets, so any install works.
- **BM-07 drives the flow with adb input, and the app times its own steps** (decided 2026-10-17,
  before any BM-07 session). Maestro 2.11's driver died on the first tap on the vivo V2538, as in
  BM-02. `bm-07-run.sh` runs `bm-07-flow.sh` under Flashlight: the cold start with launch
  arguments (dataset reset to seed 42 / 200 entries, `normalLatencyMs` 300) and an unlock on the
  lock screen with the in-app PIN, as every real session starts (`skipLock` until
  `2026-10-17_mid-03`; changed with ADR-0014's in-memory phone, which the lock screen's auth read
  fills), is the `--beforeEachCommand`; the measured `--testCommand` taps Send → Andi → 150 → Review → Confirm
  → PIN at fixed times (1.5 s apart, 4 s after the PIN), reading nothing from the phone, so every
  iteration makes the same gestures and FPS/CPU cover the same window; the `--afterEachCommand`
  checks the result is Sent. Because the pacing is fixed, `flowMs` (Flashlight's iteration time)
  says little; the comparison is in the **step latencies** the app records itself with
  `performance.now()` (perf bundles only, `src/bench/flowMarks.tsx`): Send tap → recipients on
  screen, contact tap → amount screen, Review tap → review screen, Confirm tap → PIN screen, and
  PIN complete → result (PBKDF2 × 600,000, as BM-11, plus the 300 ms submit), with `appTotal`
  their sum. The result screen renders the marks in a hidden element that the runner reads with
  `uiautomator` after the measured window: logcat is not used because this ROM rate-limits app
  logging (`persist.log.ratelimit=1`) and dropped the marks. Biometrics stay off (the prompt
  needs a finger). Same rounds as BM-02: 5 alternating blocks × 2 iterations per build, one
  calibration flow and one warm-up per build first, the 40 °C gate between blocks.
- **BM-05 measures the Invest tab's own stream** (decided 2026-11-12, before any BM-05 session
  on F10; ADR-0020; the idle control, preloaded history and tap pairing added after review the
  same day, still before any session). The October design (a perf-only screen fed by a staged
  timer) is replaced.
  - **What runs:** the perf build opens on the Invest tab (`pocketly.tab=invest`,
    `pocketly.skipLock=true`, `pocketly.stream=idle` or `<feed>-<rate>`, e.g. `replay-100`). The
    tab loads its stats and sparklines and generates each market's DAY candles (the range a
    detail opens on), all simulated (ADR-0020 §5), and holds the subscription until the runner
    taps the bench Start button; then the 20 s feed runs (~80 windows of 250 ms). A detail
    opened during the run reads the preloaded candles, so `tapOpen` is navigation and rendering
    under stream load, not candle generation (which runs on the JS thread in jsCore and in
    Kotlin in kmpCore, a difference that has nothing to do with the stream). **replay** (primary):
    `source: LIVE` to `ws://localhost:8765` (`replay-server.ts`, `adb reverse`), so jsCore pays
    one `onmessage` per message on the JS thread and kmpCore's OkHttp thread parses. **staged**
    (secondary): `source: SIMULATED` with the feed staged by `BenchCore.prepareStream` before
    Start, delivered by the core's 10 ms timer. Same messages in both (core-js generator, seed 1).
    **idle** (the control): Start begins the run with no subscription; the rows show the
    simulated 24h last prices, the same taps follow, and the run ends after 20 s.
  - **Gestures:** 7 rounds, each a tap on a row (a different market each round) and, 1.25 s
    later, a tap on the detail's on-screen Back; rounds 2.5 s apart from +1.5 s, so the last Back
    is at +17.75 s, inside the 20 s stream. adb input at fixed times, reading nothing from the
    phone (as BM-07).
  - **Measured:** Flashlight's CPU per thread (JS thread first; kmpCore's OkHttp and
    `Dispatchers.Default` threads reported: work moved, not removed; *2026-11-13, after session 1,
    collector only:* the OkHttp socket thread, in both builds, is matched by its URL tail because
    Flashlight keeps 15 characters of a name, and kotlinx's `DefaultExecutor`, which runs kmpCore's
    window deadlines, is reported too; 2026-11-12_mid-02 NOTES), UI FPS, RAM. From the
    probe: **tapOpen** (row → detail) and **tapBack** (Back → tab), each as two Event Timing
    numbers for the tap's `touchend`, not a marker of our own: **input delay**
    (`processingStart − startTime`: how long the JS thread kept the touch waiting) and
    **duration** (`startTime`, the native touch, to the mount of the first commit that holds the
    handler's update, i.e. the detail's or the tab's views mounted, before the frame that draws
    them; RN 0.87, `EventPerformanceLogger`). The row and Back handlers mark each tap, and the
    probe pairs each mark with the entry whose processing covers it; RN 0.87's default duration
    threshold is 0 (not the web's 16 ms), so every tap should have one, and a mark without one
    is counted per build and kind and reported, not dropped. Also **JS-thread lag** (p95, max),
    **batch cadence** (gap between batch commits; target 250 ms; p95, max), and
    `parsed + rejected` against the messages sent (backlog). Taps under 50 ms and lag follow the
    frame-quantized rule (§4.3).
  - **Stream effect (vs idle):** for every run but idle, each tap value (input delay and
    duration, open and back) and each iteration's lag p95, minus **that build's idle median in
    the same session**: `tapOpen(level) − tapOpen(idle)` per build. This removes what the builds
    differ in with no stream (navigation, rendering, bridge), so what is left is the stream's
    cost. The two builds' effects are compared with the frame rule at every size (a shift of at
    least one frame, 16.7 ms, with non-overlapping IQRs; no CV rule: the values sit near 0).
    Reported per level as the line idle → 200 → 1,000 → 4,000.
  - **Rounds:** per run, one calibration and one warm-up per build, then 5 alternating blocks ×
    2 iterations per build (n = 10), the 40 °C gate between blocks. Order: idle, replay 200,
    1,000, 4,000, staged 200, 1,000, 4,000, then **idle again** (`idle-end`). About two hours
    per session; the 4,000 level heats the phone most, so expect the gate to wait there. A
    session may be split into sittings on the same builds and setup.
  - **Thermal drift:** the levels run later, so warmer, than the first idle that their effects
    subtract. Both builds share that, so comparing their effects holds, but the line idle → 200
    → 1,000 → 4,000 would mix heat into load. `idle-end` checks it: the baseline is **stable** if
    every tap and lag median at the end is within one frame (16.7 ms) of the start, per build;
    otherwise the drift is reported next to the line. The effects always use the first idle
    (decided before the sessions, not chosen after).
  - **Session setup** (on top of §4.2): the Mac runs the replay server, so it is kept awake
    (`bm-05-run.sh` runs `caffeinate -dimsu`); `adb reverse tcp:8765 tcp:8765` is re-created and
    checked at the start of every iteration, because an `adb reconnect` drops it; free disk
    space is checked before any rebuild. Each session ends with `collect.ts`, a `NOTES.md` and a
    tag `bench/<date>_mid-NN`. Two sessions (§4.3: a finding needs
    both), BM-08 rerun before the first.
  - **Expected, idle:** taps may differ between builds (navigation and the bridge, not H2); lag
    and CPU the same. Whatever idle shows is the baseline, not a result.
  - **Expected, 200 messages/s:** UI FPS the same; JS-thread CPU lower in kmpCore by at least 1
    point; the tap and lag effects vs idle **not meaningfully different** between builds (the JS
    thread is far from busy); total CPU similar or higher in kmpCore.
  - **Expected, 1,000 messages/s:** jsCore's JS-thread CPU clearly higher; its tap input-delay
    and lag effects vs idle, and its cadence, meaningfully worse than kmpCore's, which stay near
    their 200-level values; kmpCore's own threads use more CPU.
  - **Expected, 4,000 messages/s (stress test):** jsCore falls behind: cadence max well over
    250 ms, a backlog at the end of the stream, taps visibly late; kmpCore's JS-thread numbers
    still near their 200-level values. Reported, labelled a stress test, and **not part of the
    verdict** (no real watchlist sees it).
  - **Expected, replay vs staged:** jsCore is **worse on replay than on staged** at every level
    (one native → JS event per message instead of groups every 10 ms), most at 4,000; kmpCore
    is **about the same** on both (its JS thread sees only batches either way). If jsCore's
    replay and staged rows don't differ, the hop costs less than expected; that is reported,
    not explained away.
  - **H2 verdict (replay rows, 200 and 1,000 only):** **confirmed** if kmpCore's JS-thread CPU is
    lower at both levels *and* its tap or JS-thread-lag **effect vs idle** is meaningfully
    smaller at 1,000; **confirmed for CPU only** if the CPU is lower but nothing a user feels differs;
    **rejected** if JS-thread CPU doesn't differ. "No difference at 200, kmpCore ahead at 1,000"
    is a valid result.
  - **Limitations known in advance:** the Mac and USB are in the path (shared by both builds,
    alternating; the server logs its own send lateness). On the phone, `adbd` relays every replay
    message and uses some CPU that Flashlight doesn't count (it measures the app only); both
    builds pay it, in alternating blocks, so the comparison holds, but the phone is busier than
    the app's numbers say. Stats and history are simulated during runs, and the detail's
    candles are generated before Start. Android only.
- **BM-05 diagnostic trace** (decided 2026-11-13, after both BM-05 sessions and before any trace is
  taken). **A diagnostic, not a measured session:** it explains what the benchmarked builds did,
  and nothing from it enters the comparison tables. Results in `benchmarks/results/<date>_diag-NN`
  with their own NOTES.
  - **Questions:** what kmpCore's slow taps wait behind (its 2–7× heavier tail of taps with input
    delay over two frames, 2026-11-13_mid-01 NOTES), and why taps were faster under a stream than
    at idle in both builds (the CPU governor is the guess).
  - **Builds:** the perf APKs plus a perf-only marker module (`PocketlyBenchTrace`, Android
    `Trace`), called at the same points in both builds and only when the launch argument
    `trace=true` is set, so BM-05 runs without it are unchanged:
    `priceBatch`, a section from the first to the last line of InvestProvider's `onBatch` callback
    (covering its `setState`); `investRender` and `detailRender`, from the top of the Invest
    screen's and the asset detail's render function to their `useLayoutEffect` (the commit; React's
    `Profiler` is stripped in production); `tap:open` and `tap:back`, instant markers in the row and
    Back handlers; and Hermes's own GC count and time (`HermesInternal.getInstrumentedStats()`),
    sampled at each `priceBatch`, each tap and each 16 ms lag tick and written as trace counters
    when they change. If release Hermes lacks the stats, category 3 below isn't split, and NOTES
    say so. About six marker calls per batch (4 batches a second).
  - **Capture:** `atrace` on the phone (`sched freq idle dalvik view input`, plus the app's own
    sections), started after `prepare` and stopped after the run, one trace per iteration. A smoke
    capture (one iteration per build) first checks that every marker and ART's GC sections are
    there; its taps are not classified or counted. The names of ART's pause sections are taken
    from it and listed in NOTES.
  - **Runs:** idle and replay-100, both builds alternating, same checklist, gate and replay server
    as the sessions, until each build has **about 20 slow taps on replay-100** (cap 10 iterations
    per build and run; idle as the reference).
  - **Slow tap:** as in the sessions, Event Timing input delay over two frames (33.4 ms), from the
    probe; probe taps and trace tap markers are paired in order (14 each per iteration, or the
    iteration is not used).
  - **The wait:** from the native touch (the UI thread's last `deliverInputEvent` before the tap's
    marker, i.e. the touch-up) to the handler's marker on the JS thread, both in the trace's clock.
    The JS thread's time in that window is split into: (a) running inside `priceBatch`, with or
    without render markers nested in it; (b) running inside `investRender` or `detailRender`
    outside any `priceBatch`; (c) running in no marked section; (d) asleep during an ART GC
    pause in the app's process and woken by the thread that ran the pause (ART's suspend-all
    stops a thread only when it is in or enters Java, e.g. a JNI call into the Kotlin core, so
    a sleep that merely overlaps a pause isn't counted); (e) runnable, waiting for a CPU
    (preempted, or woken and not yet running); (f) asleep otherwise (the touch still on its way
    from the UI thread).
  - **Amended 2026-11-13, after the smoke capture and before any tap was classified:** the smoke
    traces showed ART writing sections on the JS thread itself when it makes that thread wait,
    which (f) would have absorbed. (d) also counts the JS thread asleep inside its own
    `FullSuspendCheck` or `Run checkpoint function` section (suspended for a GC or a checkpoint).
    New state (l): asleep inside an ART lock-contention section on the JS thread (`monitor
    contention with owner …`, `Lock contention on …`), the lock's owner recorded. ART's pause
    sections, from the smoke capture: `ThreadFlipSuspendAll`, `FlipThreadSuspension`,
    `ThreadListFlip`, `FlipThreadRoots` and the `(Paused)…` phases.
  - **Classification (each tap, by the largest share of its wait):**
    **1** = (a), inside `priceBatch`; **2** = (b), a separate render task; **3** = (c), running
    with no marker, split into **3H** if the Hermes GC count rose between the last sample before
    the touch and the handler's own sample, else **3U** (in kmpCore, most likely the bridge
    conversion of a batch, which runs before `onBatch`'s first line); **4G** = (d), suspended for
    an ART GC pause or ART's suspension of the JS thread; **4L** = (l), blocked on a Java lock
    (amended, above); **4R** = (e), waiting for a CPU; **5** = (f), the JS thread idle. Ties go
    to the earlier category in the order 1, 2, 3, 4G, 4L, 4R, 5. Every tap
    is classified; slow taps are the result, the others the contrast. Counted per build and run,
    with each slow tap's shares listed in NOTES.
  - **What each candidate cause predicts:** one large per-batch task (bridge conversion plus a
    render that doesn't yield) → kmpCore's slow taps mostly in 1, 2 or 3U, and in 1 with nested
    render markers if React renders inside the callback; ART GC pauses stalling the JS thread →
    mostly 4G, and more ART pauses per second in kmpCore. No prediction between them is made.
  - **Also from the same traces:** per build and run, the JS thread's running time per CPU
    cluster (clusters from each core's `cpuinfo_max_freq`) and the mean frequency of the core it
    ran on, weighted by running time; ART GC pauses per second; Hermes GCs per second. If the
    governor explains the faster taps, the JS thread runs at higher clocks (or on bigger cores)
    on replay-100 than at idle.
- **BM-05 jittered-tap check** (decided 2026-11-13, after the diagnostic trace 2026-11-13_diag-01
  and before any jittered run). **A check, not a measured session:** nothing from it enters the
  comparison tables; it decides how the report words the slow-tap tail. Results in
  `benchmarks/results/<date>_diag-NN` with their own NOTES.
  - **Question:** is kmpCore's heavier tail of slow taps on replay (23–29 against 4–5 of 140 at
    200 and 1,000 messages/s, both sessions) set by where the taps land between batches, not by
    work kmpCore does? In the trace, every classified slow tap in both builds waited behind a
    render task, the renders were the same in both builds, and slow taps were mostly the ones
    landing 0–50 ms after a batch started. The runner taps at fixed times 250 ms apart and the
    batches come every 250 ms, so all of an iteration's taps land at about the same point between
    batches, set by when the stream happens to start.
  - **The one change:** `TAP_JITTER_MS=250` (bm-05-stream.sh): each of the 14 taps is moved later
    by its own uniform random offset in 0–250 ms (one batch interval), so each tap's point between
    batches is uniform whatever the batches' timing. The offsets are saved per iteration
    (`<n>.jitter` next to the probe). Back now follows its row by 1.0–1.5 s; the last Back is at
    most +18.0 s, inside the 20 s stream. Everything else as in the sessions: `bm-05-run.sh` under
    Flashlight, the perf builds (with the trace markers, off: no `trace=true`), the checklist, the
    40 °C gate, the replay server, 5 alternating blocks × 2 iterations per build (n = 10, 140 taps
    per build and run). No trace.
  - **Runs:** replay-20 and replay-100 (200 and 1,000 messages/s: the H2 levels, where the
    sessions' gap is largest). No idle: it has no batches to land between, and both sessions had
    0–1 slow taps there.
  - **Slow tap:** input delay over two frames (33.4 ms), from the probe, as in the sessions; a tap
    with no Event Timing entry is counted apart, as in the sessions.
  - **Rule, per level:** kmpCore's and jsCore's slow taps of 140, compared with Fisher's exact test
    (two-sided). **Timing explains the tail** if at both levels p ≥ 0.05 and kmpCore's count is at
    most 1.5× jsCore's. **The tail is kmpCore's own** if at both levels kmpCore has more and
    p < 0.05. Anything else is **mixed**: reported as it is, with no verdict.
  - **Expected if timing explains it:** both builds at roughly the same count, near the share of
    the time a render is running, which puts jsCore well above its sessions' 4–5. If kmpCore stays
    near 23–29 and jsCore near 4–5, timing doesn't explain it.
  - **What follows:** timing → the report's tail line says the tap schedule made it, with both
    sessions' counts and this check; kmpCore's own → the line stays as a replicated observation,
    and the rendering before/after is where it's looked at next; mixed → the line stays, with
    this check next to it.
- **BM-05 rendering before/after** (decided 2026-11-13, after the jittered-tap check and before
  any run). **Measured sessions, but not a build comparison:** each build is compared with itself,
  rendering as shipped against lighter rendering. Results go in their own session folders with
  NOTES, and in the report as their own BM-05 subsection, not in the jsCore-vs-kmpCore tables.
  - **Question:** does rendering less per price batch make taps answer sooner during a stream, in
    both builds? The trace put every slow tap behind a React render, the same in both builds, and
    the jittered check put most of them on the asset detail's Back button, the screen with the
    longest renders (its p90 about 192 ms in the trace).
  - **Amended 2026-11-13, after the profiling diagnostic (`2026-11-13_diag-03`) and before any
    session:** the first version of the change saved only ~7 ms of a ~72 ms batch, because the
    batch's cost is React re-rendering every screen that reads the stream. While the detail is
    open, that includes the hidden Invest tab (~38 ms of ~70). The change is now items 1–5 below;
    the question, design, metrics and rule are unchanged.
  - **The change, `renderOpt=on`** (perf-only launch argument, `pocketly.renderOpt`; default off):
    1. **Prices go to a per-market store, not the provider's state** (`priceStore`). InvestProvider's
       state then changes only with the connection, so a batch no longer re-renders the Invest
       screen, its header, chips and quick-trade card, or the detail around its price. Each row,
       each ticker chip and the detail subscribe to their own market (`useMarketPrice`).
    2. **Nothing under the detail renders.** The Invest rows and chips pause their subscription
       while their screen isn't focused (the detail on top) and catch up with the latest price in
       one update on Back.
    3. **The batch's update in `startTransition`.** React renders the subscribers at transition
       priority, in slices that a tap's handler can run between (diag-03: most of the render then
       runs in the concurrent work loop).
    4. **The detail's chart redraws only the live candle** (`LiveCandleChart`): the 95 past candles
       are memoized and only the newest is drawn again, unless the live price moves a scale. The
       drawing is the same: a test checks that both charts produce identical elements.
    5. **The parts a batch doesn't change are memoized:** each row's avatar, code, dot and name;
       the detail's identity, 24h strip, 24h grid and trade bar.

    `renderOpt=off` is the code as shipped. The same blocks are called inline as plain functions,
    which produces the same native views as before. The probe records the condition
    (`renderOpt=on|off`), and verify fails if it isn't the one launched. The batch-cadence probe
    counts one commit per batch in both conditions: the provider's state when off, the store's
    batch count when on.
  - **The benchmark's history, both conditions (amended with the change):** in replay runs, the
    detail's simulated 1D history is fitted, before Start, to the feed's own price range (the
    replay server's `/bench/range`). Its lowest low becomes the feed's lowest price, and its
    highest high the feed's highest. This keeps the live price inside the chart's scale, as with
    real prices. Before this, BM-05's history didn't cover 10–80% of each market's replayed prices
    (diag-03), so the chart rescaled on almost every batch. Idle runs have no feed and are
    unchanged. This differs from the two BM-05 sessions, which used the unfitted history.
  - **Design:** the same perf APKs for both conditions, so before and after run in one session,
    and device drift can't pass for a gain. Separate before and after APKs would share package
    names and need separate sittings. `RENDER_AB=1 TAP_JITTER_MS=250 bm-05-run.sh <dir> 5 2
    "idle replay-20 replay-100"`. Per run, one calibration per build and one warm-up per
    condition. Then 5 blocks: in each block both builds run, js then kmp, and each build runs both
    conditions, off then on in odd blocks and on then off in even ones. That gives n = 10 per
    condition (140 taps, 70 Back taps), under Flashlight, with the 40 °C gate before every
    condition's iterations. Taps are jittered from the start (§4.4). About 75 minutes per session.
    **Two sessions** on the same APKs (§4.3).
  - **Metrics, per build, run and condition:** **slow taps** (input delay over 33.4 ms) of 140, and
    the **Back taps' input-delay p90** (70 taps).
  - **Rule, per build and level (replay 200 and 1,000), on vs off, in each session:**
    - Slow taps: **better** if on has fewer and Fisher's exact test (two-sided) gives p < 0.05;
      **worse** if on has more and p < 0.05.
    - Back p90: **better** if off − on is at least one frame (16.7 ms) and its 95% bootstrap
      interval (resampling iterations, 10,000 draws, seed 1) lies above 0; **worse** if on − off
      is at least a frame and the interval lies below 0.
    - A metric and level is a **finding** when the same result holds in both sessions (§4.3).
  - **Verdict, per build:**
    - **renderOpt helps:** all four findings (two metrics × two levels) are better.
    - **Helps partly:** at least one finding is better and none is worse.
    - **No effect:** no finding either way.
    - **Worse:** at least one finding is worse and none is better.
    - **Trade-off:** findings in both directions.

    `bm05_render.py` applies the rule and computes every number below.
  - **Guards and costs (reported next to the verdict, no rule):**
    - **Idle:** should not differ. A slow-tap or Back p90 result at idle is a confound.
    - **Batch cadence p95:** a transition can commit later. If on is a frame or more slower in a
      session, that's a cost.
    - **Also reported:** JS-thread lag p95 and max, JS-thread CPU (Flashlight), and the row taps'
      p90.
  - **Expected:** with the detail open, a batch should render only the detail's price, change and
    live candle, instead of both screens (~70 ms in diag-01's traces). On the Invest tab, it should
    render only the rows and chips, not the screen. So a Back tap waits behind a much shorter
    render, and with transitions often behind none. Expected: fewer slow taps and a lower Back p90
    in both builds, by about as much in each (their React work is the same), and lower JS-thread
    CPU. Fabric's commit and layout (~14 ms per batch in diag-03) shrink less, since every
    changed price still has to be laid out. The rule makes no prediction about cadence.
  - **Before the sessions:** a profiling run (`bm-05-profile.sh`, as in diag-03) checks that the
    change cuts the per-batch React work. It's a check of the mechanism; nothing from it goes into
    the rule.
  - **What follows:**
    - **Helps, in both builds:** `renderOpt=on` becomes the shipped rendering, in a separate
      change, and the report says so.
    - **Helps partly:** the report says which part helped.
    - **No effect or worse:** the change stays off and is reported as tried.

    In every case the H2 verdict is untouched: this compares rendering, not cores.
- **BM-05 rendering confirmatory test** (decided 2026-11-14, after both rendering sessions and
  their verdict, before any run; the decision is ADR-0021). **A follow-up added after the gate
  failed,** on the one criterion that failed it.
  - **Why:** by the rule above, jsCore's verdict is "helps partly", so "helps, in both builds" isn't
    met. Its one missing finding is the slow taps at 200 messages a second. They fell in both
    sessions (15 → 6 and 19 → 2 of 140), but session 1's drop missed p < 0.05 (p = 0.067).
    Resampling session 1's own iterations, a session of 10 per condition passes about 40% of the
    time at that effect, so the miss looks like too few taps. This test checks that, once.
  - **jsCore's verdict stays "helps partly", as recorded.** The test doesn't rewrite the rule's
    result, and the two sessions aren't reanalysed.
  - **The test:** jsCore only, replay at 200 messages a second (`replay-20`), `renderOpt` off
    against on, from the same perf APKs as the two sessions (built from `10cf4ed`), with the fitted
    history and taps jittered over 0–250 ms. One session:
    `BUILDS=jsCore RENDER_AB=1 TAP_JITTER_MS=250 bm-05-run.sh <dir> 10 3 replay-20`. That's one
    calibration and one warm-up per condition, then 10 blocks with off then on in odd blocks and
    on then off in even ones, 3 iterations each: **n = 30 per condition (420 taps)**. Under
    Flashlight, with the 40 °C gate and the checklist, as in every session. About 50 minutes.
  - **Metric and rule:** slow taps (input delay over 33.4 ms) of all taps with an Event Timing
    entry, per condition. **Pass** if on has fewer slow taps than off and Fisher's exact test
    (two-sided) gives p < 0.05. Anything else is a **fail**, including more slow taps with
    renderOpt on. No other metric decides it. `bm05_render.py --confirm` applies the rule.
  - **Size: 30 per condition** (`bm05_power.py`). Resampling whole iterations (each keeps its 14
    taps, so the clustering Fisher's test ignores is counted), the test passes 92% of the time at 20
    per condition and 99% at 30 at session 1's effect (15 → 6), the smaller of the two; at
    session 2's, 100% either way. 30 costs about 15 minutes more than 20.
  - **A session that doesn't finish isn't a test.** If an iteration fails verify or the phone drops
    off adb, the attempt is stopped and kept under `attempt-<k>/` as evidence, and its slow taps
    aren't counted. The session starts again from the checklist. There are at most three attempts;
    if none finishes, the test is reported as not run, which counts as a fail. Only a session with
    exactly 30 iterations per condition is the test.
  - **Binding (ADR-0021):**
    - **Pass:** the gate is met. The lighter rendering ships as the app's rendering in both
      builds, in a separate change, and the report says so.
    - **Fail:** it doesn't ship. `renderOpt` stays a perf-only argument and the report has the
      change as tried. This criterion isn't tested again.
  - **Also reported, no rule:** the Back taps' p90 and its interval, row taps' p90, cadence,
    JS-thread lag and CPU, as in the sessions.
  - **What a second chance costs:** if renderOpt did nothing for jsCore's slow taps, this test
    would pass at most ~2.5% of the time (fewer on, p < 0.05). A second chance raises the odds of
    passing the gate by luck on this criterion by that much at most.
  - **Reporting:** the report gives all three sessions for this criterion, session 1's miss
    included. It says that this test was added after the gate failed, and keeps the rule's
    "helps partly" for jsCore next to the test's outcome.
  - **Outcome (2026-11-14, `2026-11-14_mid-02`): pass,** 45 → 14 slow taps of 420, p = 3.6 × 10⁻⁵,
    in the second attempt (the first was stopped by the rule above). The lighter rendering ships
    as the default (ADR-0021); `renderOpt=off` stays as a perf-only switch back to the old one, so
    `RENDER_AB=1` still runs the before/after. Robustness (not the rule): per iteration, Mann-Whitney
    p = 0.0003.
- **BM-09** is reported as extra rows ("jsCore + profile", "kmpCore + profile"), not mixed into BM-01.
- **BM-09: how the profile is made, and H7's rule** (decided 2026-11-20, before any BM-09
  session; ADR-0022). Written and committed before the first measured run.
  - **The gap it closes.** Until now the APKs' only profile was the 1,342 rules androidx's AARs
    ship (mostly fragment and appcompat), and the profileinstaller androidx pulls in (1.3.1)
    supports SDK 24–34 only: on the vivo (SDK 36) `INSTALL_PROFILE` fails, and the runner didn't
    check. A BM-09 run would have been BM-01 under another name.
  - **The profile.** Each build gets its own, `app/src/<flavor>/baselineProfiles/baseline-prof.txt`,
    recorded once on the vivo, before session 1 (2026-11-20, `2026-11-20_diag-06`), by
    `bm-09-profile.sh`: fresh install of the non-minified perf APK (`-PperfNoMinify`) with its
    embedded profile removed (Android 16 seeds the reference profile from it; the script checks
    the reference profile is empty), compile `verify`, **10 cold starts of BM-01's journey**
    (`pocketly.skipLock=true`, to Fully drawn + 8 s), `SAVE_PROFILE` after each, then compile
    `speed-profile` and dump the reference profile (`pm dump-profiles --dump-classes-and-methods`).
    Committed sorted and unedited: kmpCore 9,411 methods, jsCore 7,568 (startup flags; this ROM
    marks almost none hot and records no classes, and `speed-profile` compiles them anyway:
    ADR-0022 §3). Both builds get the same procedure. AGP merges it with the libraries' rules and
    R8 rewrites it for the minified APKs, which are the ones measured. profileinstaller is 1.4.1
    (no SDK upper limit). `BaselineProfileRule` was tried first and **hangs** on the vivo like
    Macrobenchmark (no progress after 3 s, app never launched, killed at 10 min; diag-06).
    A first recording with library rules in it was discarded (ADR-0022 §3).
    **Re-recorded 2026-12-11 (M5 Phase 4, ADR-0022 §6)**, after startup code changed. The
    journey adds 10 cold starts to the lock screen, unlocked with the PIN, to Home. Onboarding runs
    first and the app's profiles are cleared before recording. The numbers this section reports
    (BM-09, the final pass) stay those of `67a9c71`'s profiles; the new ones measure nothing here.
  - **The comparison.** Same APKs (built once from this commit's profiles; SHA-256 in each
    block's `compile-<build>.json`, the same in all four blocks), two compilations: `verify` (the BM-01 block) and
    `speed-profile` from the APK's profile (the BM-09 block). Each block is a fresh install and
    the usual 2 warm-up + 20 measured cold starts per build, alternating js, kmp (§4.3, §4.2),
    `bm-01-startup.sh <dir> 20 2 none|baselineProfile`. 2 min between the blocks. **Order:**
    session 1 runs BM-01 then BM-09, session 2 BM-09 then BM-01, so drift within a session can't
    favour one compilation in both. §4.2 checklist before each session (restart, airplane mode,
    Wi-Fi and Bluetooth off, DND with pop-ups hidden, battery > 50%).
  - **Checks, or the block stops.** BM-09: `INSTALL_PROFILE` answers 1, the compiler filter reads
    `speed-profile` (`pm art dump`), and the reference profile holds ≥ 90% of the method rules AGP
    compiled into the APK. BM-01: the filter reads `verify`. Both: the filter is unchanged after
    the last round (no background dexopt). A stopped block is rerun from the start; the stopped
    attempt is kept (`attempt-<n>/`) and not counted.
  - **Metrics.** Time to fully drawn (TTFD, Home with data) is primary; time to initial display
    (TTID) is secondary and reported by the same computation, outside the rule. Per build, the
    profile's **gain** = BM-01 median − BM-09 median. "The profile helps build X" uses §4.3 (>5%
    and non-overlapping IQRs), within the build.
  - **H7's statistic.** **Δgain = kmpCore's gain − jsCore's gain** (ms), with a percentile
    bootstrap 95% CI: 10,000 resamples, seed 9, each of the four groups (build × compilation)
    resampled on its own (`collect.ts`).
  - **Each session's outcome (TTFD):** *kmpCore gains more* if Δgain ≥ one frame (16.7 ms) and the
    CI's lower bound > 0; *jsCore gains more* if Δgain ≤ −16.7 ms and the CI's upper bound < 0;
    *same* if the whole CI lies within ±16.7 ms; otherwise *inconclusive*. One frame, as in §4.3's
    frame rule: the smallest change a user could see, about 3% of TTFD here.
  - **H7's verdict.** **Confirmed** if both sessions give *kmpCore gains more*. **Rejected** if both
    give *same* ("the profile helps both builds about equally") or both give *jsCore gains more*.
    Anything else is **not confirmed (open)**, reported with both sessions' numbers. No third
    session, unless it is pre-registered separately first.
  - **Also reported, outside the rule:** each build's gain in ms and %, TTID's Δgain, BM-01's
    kmp − js in these sessions (H6 context on the shipped app; the final pass decides H6 there),
    each profile's size (rules, and bytes in the APK), and what a Play or sideloaded install
    gets (ADR-0022).
  - **Session 3, for §4.3's CV rule** (added 2026-11-20, after session 2, before session 3;
    ADR-0022 §5). Session 2's BM-09 block had jsCore CVs over 10% (TTID 15.0%, TTFD 11.5%), and
    §4.3 says a noisy environment is fixed and rerun. Per round, the first block after the restart
    was slow for about 8 rounds (about 4 minutes after boot) in both sessions, more in session 2
    (`2026-11-20_mid-02` NOTES). Session 3 is that rerun, written down before it runs:
    - **Same as session 2:** the same APKs (jsCore `2ac9c520…`, kmpCore `c3929eb9…`, not rebuilt;
      checked in `compile-<build>.json`), the same checks, the same order (**BM-09 block, then
      BM-01**), so sessions 1 and 3 stay counterbalanced, and the §4.2 checklist.
    - **The fix:** after the restart, the session waits until the phone has been up **10 minutes**,
      then runs a **settle block**: a fresh install and 10 cold starts per build, alternating,
      compiled like the first measured block, written to `settle/`, kept and never counted. Then
      the usual 2 min cooldown and the two measured blocks.
      `MIN_UPTIME_S=600 SETTLE_ROUNDS=10 bm-09-session.sh <dir> profile-first`. `/proc/loadavg`
      is logged before every block (description only).
    - **What it decides:** only whether the profile helps each build (TTFD, §4.3: >5% with
      non-overlapping IQRs). **Session 3 replaces session 2 for this:** a build's gain is a
      finding if it is meaningful in sessions 1 and 3; otherwise it stays open. Session 2 is
      reported in full and not counted, as §4.3 does with a noisy session. Sessions aren't pooled.
    - **What it doesn't decide:** **H7's verdict stays "not confirmed (open)"**. Session 1 was
      inconclusive, so no later session can make both sessions agree. Session 3's Δgain and
      outcome are reported next to the others as description, not a third try at H7.
    - **If session 3's CV is over 10% in any TTFD or TTID row too:** no fourth session. The gains
      stay open, reported with all three sessions, and the post-boot effect goes under
      Limitations. A block stopped by a check is rerun from the start as above (`attempt-<n>/`);
      that is not a new session.
- **Final pass: H6 on the shipped app, with BM-08 and the BM-02 control** (decided 2026-11-21,
  before any final-pass session; committed and pushed before the first measured run).
  - **What is measured.** The app as merged on `main` (`67a9c71`, BM-09 merged): the lighter
    Invest rendering (ADR-0021) and each build's baseline profile (ADR-0022). Its app code is the
    same as `9ab2efb`, which the BM-09 sessions ran (`git diff 9ab2efb 67a9c71 -- apps packages
    shared` is empty). APKs are built **once**, from the commit with this note: perf, arm64,
    `-PsplitApksByAbi` (BM-01/BM-09, BM-02), and release split APKs and bundles (BM-08,
    `check-release-clean.sh release`). The same perf APKs in every block of both sessions (SHA-256 in
    each block's `compile-<build>.json`). perf is release plus launch arguments (§5.3).
  - **Sessions, in this order.**
    1. **BM-08** (host only, no phone): `apk-size.ts` and `bm-08-download-size.sh` on the release
       builds, `collect.ts`. Sizes are deterministic, so one run.
    2. **Startup session 1, then BM-02,** after the §4.2 checklist (restart, airplane mode, Wi-Fi and
       Bluetooth off, DND with pop-ups hidden, battery > 50%) checked over adb and
       `EXPECTED_HZ=120 device-info.sh`:
       `MIN_UPTIME_S=600 SETTLE_ROUNDS=10 bm-09-session.sh <dir> none-first`. That waits until the
       phone has been up 10 minutes, runs an uncounted settle block (fresh install, 10 cold starts
       per build, alternating, compiled `verify` like the first measured block, written to
       `settle/`, kept and never counted), then the BM-01 block (`verify`) and the BM-09 block
       (`speed-profile` from the APK's profile), 2 min apart: each a fresh install and 2 warm-up +
       20 measured cold starts per build, alternating js, kmp, with the checks of the BM-09 note.
       Then 2 min cooldown, a fresh install of both perf APKs (`adb uninstall`, `adb install`; the
       compiler filter Android applies at install is recorded from `pm art dump`) and **BM-02**:
       `bm-02-run.sh <dir> 5 2` (1 unrecorded warm-up per build, 5 alternating blocks × 2 per
       build, n = 10, the 40 °C gate before every block).
    3. **Startup session 2,** on another day or after another restart, the same checklist:
       `MIN_UPTIME_S=600 SETTLE_ROUNDS=10 bm-09-session.sh <dir> profile-first` (settle block
       compiled `speed-profile`, then BM-09, then BM-01), so the two sessions are counterbalanced.
       BM-02 runs here only under the control rule below.
  - **Why the settle block from the start.** The first block after a restart runs slow for about
    8 rounds on the vivo (`2026-11-20_mid-02` NOTES); BM-09's session 3 showed the wait and the
    settle block remove it.
  - **H6's statistic.** Per session, compilation (`verify` = BM-01, `speed-profile` = BM-09) and
    metric (time to fully drawn, time to initial display): **ρ = kmpCore median / jsCore median
    − 1**, with a percentile bootstrap 95% CI (10,000 resamples, seed 6, each build resampled on
    its own; `collect.ts`). Four cells per session.
  - **Each cell:** *within 10%* if the whole CI lies inside ±10%; *outside 10%* if it lies wholly
    at or beyond +10% or at or beyond −10%; otherwise *inconclusive*. **Each session:** *within* if
    all four cells are within; *outside* if any cell is outside; otherwise *inconclusive*.
  - **H6's verdict.** **Confirmed** if both sessions are *within*. **Rejected** if both are
    *outside*. Anything else is **not confirmed (open)**, reported with both sessions' numbers.
    The ±10% bound is H6's own text (§2), not chosen from data.
  - **The headline cell** is `speed-profile` time to fully drawn: what users get. Android 16
    compiles the APK's profile at install (`[reason=install]`, `2026-11-20_diag-06`), and a Play
    install gets the profile too. `verify` is the worst case (no profile compiled) and is in the
    rule as well.
  - **Direction (H6's "expected winner": tie / slight jsCore), outside the verdict.** Per cell, the
    §4.3 rule (> 5% and non-overlapping IQRs) on kmpCore − jsCore. A direction is a finding if it
    is meaningful the same way in both final-pass sessions, else open (§4.3).
  - **Known before writing this.** The three BM-09 sessions measured both compilations on the same
    app code: time to fully drawn kmp − js −2.2% to −5.8% (`verify`) and −4.7% to −5.2%
    (`speed-profile`). While writing `collect.ts`'s H6 section, its rule was run on them as a
    check of the code: *within*, *inconclusive* (session 2, the noisy one: `speed-profile` TTFD CI
    −10.9% to −2.3%) and *within*. They are reported next to the final pass as context, not
    counted: their APKs were built from `9ab2efb`, and only session 3 had the settle block.
  - **Noise.** A session with CV > 10% in any BM-01 or BM-09 row (§4.3) is reported in full and not
    counted for H6, and **one** replacement session runs with the same protocol and order. If that
    one is noisy too, H6 stays open, with every session reported. A block stopped by a check is
    rerun from the start (`attempt-<n>/`, kept, not counted); that is not a new session.
  - **BM-02 (the control).** The metrics of `2026-10-11_mid-01`: frame rate, janky frames, frame
    time p90/p99, CPU (whole app, JS, UI, RenderThread), peak RAM. **The control holds** if no
    metric is meaningful (§4.3). If any is, BM-02 runs again in startup session 2, after its two
    blocks, the same way; a difference meaningful in both is reported as a control failure that
    qualifies every other comparison, and a difference in one only is reported as open.
  - **BM-08.** arm64: bundletool download size (max), APK file size, and `collect.ts`'s split
    (storage choice, PIN crypto choice, secure-storage library, KMP architecture). H5's rule is
    unchanged: confirmed for the architecture if its APK cost is positive. Reported as the current
    numbers, with slice 4's table moved into the history.
  - **No rerunning for results.** Nothing else is rerun. At most one binding confirmatory test
    follows, only if it is pre-registered first with an ADR.
  - **Each session** ends with its NOTES, `collect.ts` and a tag `bench/<session>`.
  - **Amended 2026-11-21, after startup session 1 (`2026-11-21_mid-02`) and before session 2:
    the lock screen (BM-01-lock) joins session 2.** Why: every real cold start opens on the lock
    screen, and the one BM-01-lock session (`2026-10-17_mid-01`, slice 5) found kmpCore 17.9%
    faster there, outside H6's 10% (jsCore's secure-storage library: 22 more Keystore calls). The
    rules above decide H6 on Home only and are unchanged; session 1 isn't reanalysed.
    - **Builds:** the release APKs built from `4b7d343` (the same build as BM-08), installed with
      `adb install -r` over both apps, **onboarded** before the restart (phone, OTP `123456`, the
      in-app test PIN, biometrics skipped), as BM-01-lock requires. Onboarding persists across the
      restart.
    - **Session 2's order:** the §4.2 checklist and restart as before; wait until uptime ≥ 10
      minutes; a **lock settle block** (10 cold starts per build, alternating, `speed-profile`,
      written to `settle-lock/`, kept and never counted); 2 min; **BM-01-lock-profile**
      (`TARGET=lock bm-01-startup.sh <dir> 20 2 baselineProfile`: the release APK's profile
      compiled, with BM-09's checks; `bm-01-lock-profile/`); 2 min; **BM-01-lock**
      (`TARGET=lock … 20 2 none`, `verify`; `bm-01-lock/`); 2 min; then the startup part exactly as
      above (`MIN_UPTIME_S=600 SETTLE_ROUNDS=10 bm-09-session.sh <dir> profile-first`: its own
      settle block, BM-09, BM-01; its fresh installs end the onboarded state, which is why the lock
      blocks come first). So session 2's startup blocks run ~20 minutes later after boot than
      session 1's, after their own settle block as before.
    - **Statistic and cells:** as for Home (ρ, bootstrap CI, seed 6; `collect.ts`, "H6, lock
      screen"): time to the lock screen fully drawn (its `<FullyDrawnMarker />`) and to initial
      display, under `speed-profile` and `verify`, four cells; *within* / *outside* /
      *inconclusive* as above.
    - **What it decides:** one session, so by §4.3 it is not a verdict of its own. **H6's verdict
      stays the Home rule's.** The lock-screen outcome is reported next to it, with the slice-5
      session quoted, not pooled: *outside* → the report says H6 holds for Home but not for the
      lock screen, with the cause as measured in slice 5 (not re-traced); *within* → H6 holds
      for both screens, the lock screen from one session; *inconclusive* → reported as such. No
      second lock session.
    - **Checks:** as BM-01-lock and BM-09: COLD launches, `INSTALL_PROFILE` = 1, filter and ≥ 90%
      of the APK's rules for the profile block, filter unchanged at the end. A stopped block is
      rerun from the start (`attempt-<n>/`). If a lock block can't run (e.g. onboarding lost), the
      lock part is reported as not run, and the startup part goes ahead as pre-registered. A lock
      row with CV > 10% makes the lock outcome *noisy*: reported, not used to qualify H6, no rerun.
      The lock part doesn't affect whether session 2 counts for the Home rule.
  - **Outcome (2026-11-21):** session 1 (`2026-11-21_mid-02`) and session 2 (`2026-11-21_mid-03`)
    both *within* → **H6 confirmed** (Home). Lock screen (session 2): *outside* (kmpCore −16.5% /
    −18.8% to the drawn lock screen) → H6 holds for Home, not for the lock screen. BM-02: the
    control holds (no metric meaningful), so it ran once. BM-08: `2026-11-21_mid-01`.

- **NFR-PERF-02: unlock to Home, a requirement check** (M5 Phase 4, decided 2026-12-11 and
  committed before any counted round; `requirements-audit.md`, Decisions). Not a benchmark: no
  hypothesis, nothing for the report's claims, which stay pinned to `67a9c71`.
  - **What is measured.** NFR-PERF-02 asks "unlock to Home with cached data < 500 ms". Each round
    is a cold start (no launch arguments) to the lock screen, then one unlock to Home, on perf
    builds of `bench/nfr-perf-02` (the profiles of ADR-0022 §6), each installed fresh, onboarded
    through its screens, and compiled `speed-profile` from the APK's profile (`INSTALL_PROFILE` =
    1, filter checked before and after). The wallet is the one onboarding seeds, read from the
    core's local database (the "cached data"). The app marks the steps itself
    (`bench/flowMarks.tsx`, perf bundles only), all with `performance.now()` in JS:
    `unlock-start` (the 6th digit handled) or `biometric-start` (the system prompt asked for),
    `pin-verified` / `biometric-verified` (the core says UNLOCKED), `home-shown` (Home's first
    effect with its data), `home-drawn` (the next frame). Home shows them for the runner
    (`uiautomator`).
  - **Not in the numbers.** Touch → JS dispatch before `unlock-start` (about one frame), the frame
    after `home-drawn`, and for biometrics the system prompt itself (sensor, signature and the
    person's touch sit inside `biometric-start` → `biometric-verified`). Unlocking after the app
    re-locked in the background (Home already mounted) is **not measured**: a cold start is the
    worst case, and the result says so.
  - **Runs.** `nfr-perf-02-unlock.sh … prepare`, then `pin` (2 warm-up rounds, then 10 counted
    rounds per build), then `biometric` (1 warm-up, then 5 counted per build), builds alternating
    with the order flipped every round. Biometric unlock is on only for the biometric rounds: you
    turn it on in each build's Profile and touch the sensor when the prompt shows, then turn it off.
  - **The rule.** Per build and path, met if the **median** is under 500 ms. PIN:
    `unlock-start` → `home-drawn`. Biometric: `biometric-verified` → `home-drawn` (what the app
    does once the system says yes; the prompt's time is a person's). The p90 (nearest rank) and
    max are reported next to it; with 10 rounds the p90 is the second-slowest, so it doesn't
    decide. The split (verify vs Home) is reported for each, so a miss is explained by
    measurement, not by BM-11. PBKDF2 iterations are not changed to pass.
  - **The audit status, decided now.** All four rows met → NFR-PERF-02 **Done**. Any row not met →
    it stays **Partial** (the audit's own meaning: built, part of the criteria unmet), with the
    measured medians in its row and the miss named (build, path, which part). No new status.
  - **Phone state (§4.2, plus what earlier sessions taught).** Restarted; airplane mode on,
    Bluetooth off; Do Not Disturb with pop-ups hidden (`device-info.sh` checks it: the
    "battery full" heads-up took a runner tap in `2026-11-14_diag-05`); battery > 50%; the
    `MIN_UPTIME_S=600` wait after boot (the script idles until then) and the warm-up rounds as the
    settle block; the 40 °C gate (`COOL_C`) before every round, temperatures in the CSVs; a
    foreground check before the taps and over each round (`foreground.sh`); font size 100% and the
    same theme for both builds (recorded in `phone.txt`; large text would also move the keypad).
    Airplane mode: the app reads no connectivity (the fake backend is in-process), so Home must
    look the same; the first warm-up round checks Home has no notice (`home-error`), and the NOTES
    say so.
  - **Output.** `benchmarks/results/<session>/nfr-perf-02/`; `nfr-perf-02-summary.py` writes
    `summary.md` with the verdicts. Every session's rounds are reported.
  - **Result** (`2026-12-11_mid-01`, rounds on 2026-12-13). PIN: jsCore 394 ms met, kmpCore
    777 ms **not met** (the verify step is 639 ms). Biometric: jsCore 149 ms, kmpCore 136 ms, met.
    NFR-PERF-02 stays Partial. An exclusion stated after the run: `biometric-verified` is marked
    when the core's whole biometric unlock returns, so besides the signature (named above) the
    rule leaves out the core's signature check and its storage reads (NOTES). The verdict
    stands as measured. A runner fix came after the rule and before any counted biometric
    round: `foreground.sh` had counted the touch on the system fingerprint prompt as input to
    another window, so biometric rounds now allow that one window (the session's NOTES).

## 7. Results Storage

```
benchmarks/results/2026-10-xx_low-end-01/
├── device.json            # model, chipset, RAM, Android version, temperature log
├── bm-01-js.json          # raw Macrobenchmark output
├── bm-01-kmp.json
├── bm-02-js.json          # raw Flashlight output
├── ...
├── summary.csv            # one row per scenario × build: median, p90, IQR, CV, n
└── charts/                # generated by benchmarks/scripts/charts.ts
```

- Raw files are committed, never edited by hand.
- `summary.csv` and the charts are generated from raw files by script, so anyone can reproduce them.

## 8. Report Template (`docs/performance-report.md`)

```markdown
# Performance Report: bare RN vs RN + KMP

## TL;DR
3–5 bullets: where KMP won, where it lost, and the recommendation.

## Setup
Devices (from device.json), app version, RN/Kotlin/Hermes versions, methodology link.

## Hypotheses vs results
| ID | Hypothesis | Result | Confirmed? |

## Results by scenario
For each BM-xx: a table (median / p90 / IQR / n per build), one chart, 2–3 sentences of interpretation.

## Bridge overhead
Compute vs end-to-end breakdown (BM-03, BM-04, BM-06).

## App size
BM-08 table with a breakdown of what added the bytes.

## Limitations
Fake backend, limited devices, Android-focused, anything that went wrong.

## When I'd choose each
Concrete guidance: which kinds of apps/features justify KMP, and which don't.
```

## 9. Definition of Done

- [ ] BM-PAR-01 contract tests pass for both cores
- [ ] BM-02 control shows no meaningful difference
- [ ] All scenarios run on the mid-range device (the low-end device was dropped on 2026-10-17: a known limitation, §4.1)
- [ ] Every result has CV ≤ 10%, or is rerun with the noise explained
- [ ] `summary.csv` and charts are generated by script from the raw results
- [ ] `performance-report.md` is written, with every hypothesis marked confirmed or rejected
- [ ] Key findings are linked from the main README
