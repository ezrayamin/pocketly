# Diagnostic 2026-11-13_diag-03

**BM-05 profiling: where a price batch's JS-thread time goes. A diagnostic, not a measured session:** it
was taken to aim the rendering before/after (docs/benchmarking.md §6) before any of its sessions run, and
nothing from it goes into the comparison tables. It ran at 22:2x local.

**In short:** with renderOpt off, each batch costs about 72 ms of React work on the JS thread, the same in
both builds:
- **Render, ~53 ms:** about half of it is React's own work loop (~25 ms, including ~8 ms of native node
  creation and cloning), plus prop diffing (~4.5 ms). Component code is spread thinly; no component
  reaches 3 ms.
- **Commit, ~15 ms:** almost all of it is Fabric's native `completeRoot` (~14 ms), the commit and layout,
  which also runs on the JS thread.

The trace's renders show where to cut. While the asset detail is open, each batch renders **both** screens:
the detail (~32 ms) and the hidden Invest tab (~38 ms), about 70 ms in total, with a p90 of 97–110 ms.
That's what Back taps wait behind. renderOpt as built saves only ~7 ms per batch (~10%), so it can't move
the pre-registered metrics much.

## Code and setup
- **Perf APKs:** built from `1de24e4` plus the profiler switch committed with this NOTES. That's the
  `profile=true` launch argument: Hermes's sampling profiler (`HermesSamplingProfiler`, present and working
  in release React Native 0.87) from Start to the run's end, written to the app's external files dir.
- **Phone:** vivo V2538, same build. Battery 36.9–37.2 °C, so the gate never waited. Not the full bench
  checklist: a diagnostic.
- **Runs:** `bm-05-profile.sh <dir>` ran replay-100 (1,000 messages/s) with jittered taps, alternating
  builds: renderOpt off × 3, then on × 2. That's 10 iterations, all verified, each with 81 batches.
- **Profiles:** symbolicated with each build's source map (`metro-symbolicate`) and stored gzipped as
  `<build>-<opt>-<n>.cpuprofile.gz` (Chrome trace JSON: they open in Perfetto). Samples every ~10.5 ms,
  ~1,900 per run.
- **`summary.md`:** `bm05_profile.py`'s tables. A sample is bucketed by its stack: React (render or commit
  phase), the native events (jsCore's WebSocket messages), touch dispatch, timers, GC. Within React's
  render, it's attributed to the first non-React frame under the work loop (the component), or to
  "React's own reconciliation" if there's none.
- **The render split by screen** comes from diag-01's traces (replay-100, renderOpt didn't exist yet): JS
  running time inside each `investRender` section, split by whether a `detailRender` section overlapped it.

## Where a batch's time goes (renderOpt off, 3 runs per build)

| per batch | jsCore | kmpCore |
|---|---:|---:|
| JS thread busy (all tasks) | 99.0 ms (395 ms/s) | 76.5 ms (305 ms/s) |
| React, all | 71.0 | 72.5 |
| render | 52.7 | 55.2 |
| … React's own work loop (no component frame) | 24.9 | 25.3 |
| … … of which native node creation and cloning (`createNode`, `cloneNode…`, `appendChild`) | ~8.6 | ~9.1 |
| … prop diffing (`diff`, inclusive) | 4.6 | 4.4 |
| … components (largest: Sparkline 1.8–2.3, Animated.View 1.5–1.8, SVG Rect/Line/Path ~3–4, Text ~1, icons ~1.5) | the rest | the rest |
| commit: mutation | 15.4 | 14.0 |
| … `completeRoot` (Fabric commit + layout, native) | 14.5 | 13.5 |
| native events (jsCore: the WebSocket's messages and JSON parsing) | 24.1 | 1.3 |
| GC outside React | 1.6 | 0.2 |

- **The only difference between the builds is the socket.** About 24 ms per batch (~97 ms/s) of jsCore's
  WebSocket messages, which kmpCore parses in Kotlin. That's H2's CPU saving, seen from the inside. React's
  work is the same in both builds.
- **The work is spread out.** React touches the whole Invest tree on every batch, because its context value
  changes, and every row's price, sparkline and flash animation change. The commit then lays out and mounts
  the changed text and paths natively, on the JS thread (`completeRoot`).

## Both screens render on every batch while the detail is open (diag-01's traces)

| JS work per batch render | Invest tab alone | Invest tab + detail open |
|---|---:|---:|
| jsCore p50 / p90 (n = 181 / 139) | 39.0 / 48.7 ms | 70.5 / 110.0 ms |
| kmpCore p50 / p90 (n = 137 / 104) | 36.5 / 53.1 ms | 69.9 / 97.4 ms |

The detail stays above the Invest tab, which stays mounted under it and keeps re-rendering on every batch,
since both read the same context. So a Back tap waits behind about 70 ms, of which roughly 38 ms is a screen
nobody can see.

## renderOpt as built (2 runs per build)

| per batch | jsCore off → on | kmpCore off → on |
|---|---:|---:|
| React, all | 71.0 → 64.5 ms | 72.5 → 66.2 ms |
| render: sync / concurrent | 52.7 / 0 → 9.8 / 38.0 | 55.2 / 0 → 9.3 / 38.9 |
| commit: mutation | 15.4 → 13.9 | 14.0 → 14.9 |

- **`startTransition` works:** with renderOpt on, most of the render runs in React's concurrent work loop,
  so a tap can run between its slices. The commit (~14 ms) can't be split, and the ~10 ms that stays
  synchronous is renders not wrapped in the transition (navigation, taps).
- **The saving is ~7 ms per batch (~10%).** The memoized identities and static detail blocks were never
  large.
- **The chart change saves almost nothing in BM-05, because of the benchmark's own data.** `PastCandles`
  still renders on most batches. The detail's 1D history is simulated before Start (ADR-0020 §5), but the
  replayed prices come from the generated feed. For 10–80% of each market's messages (BTC 63%, SOL 80%,
  LTC 10%), the price is outside the history's range, so every batch moves the scale and redraws all 96
  candles. That's true in both conditions, and it's a BM-05 artifact: with real Binance data the live price
  is nearly always inside the day's range. It's small either way (all SVG elements: ~4 ms per batch).

## What it means for the rendering before/after
- **The biggest single lever is to stop rendering the hidden Invest tab while the detail is open.** That's
  ~38 ms of a ~70 ms render, so a Back tap's wait could roughly halve. One way is react-native-screens'
  `freezeOnBlur` on the tabs under the detail; another is to read the stream through a store the hidden
  screen doesn't subscribe to.
- **Next, render only what a batch changes:** each row subscribes to its own market (a selector over a price
  store), so the Invest screen, its header, its chips and its quick-trade card don't re-render. That
  attacks the ~25 ms of reconciliation, and the commit shrinks with it.
- **Keep `startTransition`:** it already slices the render.
- **Fix the BM-05 artifact:** generate the detail's simulated history around the feed's starting prices, so
  the chart's scale stays put as it would in use. That's a bench-only change (ADR-0020 §5) and has to be
  pre-registered.

Proposed: amend the pre-registration in §6 to this change before any session runs, keeping the rule and
metrics as written.
