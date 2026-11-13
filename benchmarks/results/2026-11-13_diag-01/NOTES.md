# Diagnostic 2026-11-13_diag-01

**BM-05 diagnostic trace. A diagnostic, not a measured session:** it uses perf builds with trace markers and
`atrace` running, and nothing from it goes into the comparison tables. The questions, method and tap
categories were pre-registered in docs/benchmarking.md §6 ("BM-05 diagnostic trace", `f2687ca`). They were
amended after the smoke capture and before any tap was classified (`c5053c3`: 4G includes ART's suspension of the
JS thread, plus a new 4L for Java lock contention). It ran 07:23–07:39 local.

## Code and setup
- The perf APKs were built from the working tree committed as `f2687ca` (`c5053c3` changed only the classifier
  and docs) and installed 2026-11-13 07:03. They are the BM-05 sessions' code plus the `PocketlyBenchTrace`
  markers, switched on by the `trace=true` launch argument.
- Phone: vivo V2538, same build as the sessions. The user did the checklist (restart, airplane mode on,
  Bluetooth off), and I checked it over adb: Wi-Fi off, battery 100% on AC, peak refresh 120 (`expectedHz: 120`,
  enforced). The run started at uptime 323 s with load1 4.46.
- `bm-05-trace.sh runs`: idle × 3 per build, then replay-100, alternating, until each build had 20 slow taps
  or 10 iterations. jsCore took 8 iterations (24 slow taps) and kmpCore 3 (20). The battery was 33.6–34.3 °C
  and the gate never waited.
- Smoke capture before it (scratchpad, not classified): every marker was present in both builds, and Hermes's
  GC stats are available in release.

## Integrity
- 17 iterations, none failed. All took in the whole feed, and every probe had 14 of 14 taps paired with 14
  trace markers in the same order.
- **The trace's wait matches Event Timing:** each wait is 7–12 ms shorter than the tap's input delay, which is the
  time from the hardware touch to its delivery on the UI thread.
- 18 taps (2 of them slow) had no `deliverInputEvent` within 1 s before the handler, all among each
  iteration's first five taps. They are left as "no touch", not classified.
- **Tracing changes how often taps are slow.** On replay-100, 24 of 112 jsCore taps and 20 of 42 kmpCore taps
  were slow, against about 4 and 23 of 140 in the sessions. The section below explains why: tracing shifts the
  timing of the taps against the batches. So these rates aren't comparable with the sessions; the categories
  and the mechanism are what this run shows.
- The raw traces (`<n>.atrace.gz`, 248 MB in all) stay on the Mac next to these files and are not in git
  (`.gitignore`, as for Perfetto traces). The probes, `<n>.cpufreq`, `taps.csv`, `summary.md` and `run.log`
  are committed.

## What the slow taps waited behind

| replay-100, slow taps | taps | 1 priceBatch | 2 render | 3H | 3U | 4G | 4L | 4R | 5 | no touch |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| jsCore | 24 | 0 | **24** | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| kmpCore | 20 | 0 | **17** | 0 | 1 | 0 | 0 | 0 | 0 | 2 |

Idle had no slow taps. Its 84 taps are almost all category 5: the JS thread was idle, and about 7–8 ms of each
wait is the touch travelling from the UI thread.

- **Both builds' slow taps wait behind a render task**, `investRender` or `detailRender`, which runs as a
  separate task about 1 ms after the batch (median; p90 3–4 ms). It is never nested in `priceBatch`, so React
  schedules the render and doesn't run it inside the callback.
- **Neither candidate cause holds:**
  - **No large per-batch task:** `priceBatch` takes 0.13–0.14 ms (median; max 1.5 ms) in both builds, and kmpCore's
    bridge conversion is too small to show up. The one 3U tap had 37 ms of unmarked running.
  - **No GC stall:** ART's pauses come to at most 1.2 ms per second, and no slow tap is 4G or 4L.
- **The render tasks are the same in both builds:** about 80 a run in each.

  | render task | jsCore median | p90 | max | kmpCore median | p90 | max |
  |---|---:|---:|---:|---:|---:|---:|
  | `investRender` | 44.5 ms | 83.3 | 128.2 | 42.8 ms | 83.8 | 150.9 |
  | `detailRender` | 44.7 ms | 193.1 | 246.1 | 42.4 ms | 191.9 | 234.1 |

  The JS thread is running for 93–100% of each render, so it isn't waiting for a CPU. Back taps wait longest,
  because the detail screen re-renders its candle chart.

## Why one build gets more slow taps: when the taps land
The runner taps at fixed times: rounds 2.5 s apart from +1.5 s, Back 1.25 s later. Every tap is therefore a
multiple of 250 ms after Start, and the batches also come every 250 ms. **Within an iteration, all 14 taps land at
about the same point between batches.** That point is set by how long the stream takes to start after Start, plus
the adb timing. A tap that lands while a render is running waits for it.

| touch, ms after the latest batch started | jsCore taps / slow | kmpCore taps / slow |
|---|---:|---:|
| 0–25 | 27 / 20 | 10 / 8 |
| 25–50 | 4 / 3 | 7 / 5 |
| 175–250 | 67 / 0 | 18 / 5 |
| 250+ | 1 / 1 | 2 / 0 |

- Median offset per iteration: jsCore 221, 213, 239, 227, 225, **39**, 217, **31** ms; kmpCore 230, **30**, 128 ms.
  Most slow taps come from the iterations whose taps land just after a batch.
- The kmpCore slow taps at 225–250 ms are Back taps caught by a long detail render.
- So **the sessions' heavier kmpCore tail (2–7× the slow taps) is most likely this timing effect**, not work kmpCore
  does per tap. Both builds render the same tasks at the same rate, and a tap is slow when it lands inside one.
  This is inferred, not shown: the sessions didn't record batch times, so I can't check their taps' timing
  directly. Nor does this run establish why kmpCore's taps would land near a batch more often in the sessions.
- **How to check it:** rerun the sessions' tap measurement without the trace and with each tap's time spread
  uniformly over 0–250 ms. If timing explains the tail, both builds' slow-tap rates come out about the same, near
  the share of time the JS thread spends rendering. Until that check runs, the report's line on the tail should
  stand as it is, with a note pointing here.
- *Ran 2026-11-13* (`2026-11-13_diag-02`): with random tap times the builds' slow-tap counts don't differ
  (26 vs 18, 19 vs 15 of 140), so by its pre-registered rule timing explains the tail; the report says so.

## Why taps were faster under a stream: core placement, not clocks

| | jsCore idle | jsCore replay-100 | kmpCore idle | kmpCore replay-100 |
|---|---:|---:|---:|---:|
| JS thread's time on the 1.84 GHz cluster (0–2) | 51% | 10% | 49% | 12% |
| on the 2.4 GHz cluster (3–6) | 45% | 86% | 47% | 80% |
| on the 2.8 GHz core (7) | 4% | 4% | 4% | 8% |
| JS thread's clock, time-weighted mean (per-iteration median) | 1,257 MHz | 1,290 | 1,225 | 1,408 |
| tap handlers on the 1.84 GHz cluster | 41 of 42 | 5 of 112 | 36 of 42 | 2 of 42 |
| on the 2.4 GHz cluster or the 2.8 GHz core | 1 of 42 | 107 of 112 | 6 of 42 | 40 of 42 |
| non-slow taps' input delay (median) | 19.6 ms | 17.8 | 18.1 | 17.1 |

- At idle, the JS thread and the tap handlers run on the little cluster. Under a stream, the scheduler moves the
  busy JS thread to the bigger cores. Its average clock barely changes, 1.23–1.26 GHz against 1.29–1.41 GHz.
- So the faster taps under a stream (sessions: tapOpen duration 15–32 ms shorter) come mostly from which cores do the
  work, not from the governor raising clocks.
- Input delay alone moves only 1–2 ms. Most of the gain is in the render and mount the duration covers.

## Other numbers (per iteration, `summary.md`)
- **JS thread running:** about 74 ms/s at idle in both builds. On replay-100, jsCore 420–432 ms/s and kmpCore
  275–279 ms/s, under tracing, with RN's own Java sections on.
- **ART GC pauses:** 1.8/s at idle in both builds. On replay-100, jsCore 4.3–4.9/s and kmpCore 7.4–8.0/s, totalling
  0.4–0.7 against 0.9–1.15 ms per second. kmpCore allocates more on the ART heap, as expected, but the pauses are
  short.
- **Hermes GCs:** 0.32/s at idle. On replay-100, jsCore 1.76/s and kmpCore 1.22/s.

## Slow taps, every one (ms; a–f and l as in benchmarking.md §6)

| build | iter | tap | kind | input delay | wait | a | b | c | d | l | e | f | category |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| jsCore | 01 | 5 | open | 41.6 | 31.7 | 0.0 | 29.8 | 1.6 | 0.0 | 0.0 | 0.2 | 0.0 | 2 |
| jsCore | 01 | 8 | back | 66.6 | 57.0 | 0.0 | 54.2 | 2.6 | 0.0 | 0.0 | 0.2 | 0.0 | 2 |
| jsCore | 02 | 6 | back | 64.3 | 55.5 | 0.0 | 53.3 | 2.1 | 0.0 | 0.0 | 0.0 | 0.0 | 2 |
| jsCore | 02 | 8 | back | 82.5 | 76.0 | 0.0 | 73.2 | 2.5 | 0.0 | 0.0 | 0.2 | 0.0 | 2 |
| jsCore | 02 | 10 | back | 66.3 | 54.9 | 0.0 | 52.0 | 2.8 | 0.0 | 0.0 | 0.1 | 0.0 | 2 |
| jsCore | 03 | 8 | back | 46.6 | 35.6 | 0.0 | 29.5 | 2.0 | 0.0 | 0.0 | 0.6 | 3.6 | 2 |
| jsCore | 04 | 5 | open | 36.1 | 27.4 | 0.0 | 25.1 | 2.3 | 0.0 | 0.0 | 0.1 | 0.0 | 2 |
| jsCore | 04 | 6 | back | 38.4 | 33.5 | 0.0 | 32.0 | 1.2 | 0.0 | 0.0 | 0.4 | 0.0 | 2 |
| jsCore | 05 | 8 | back | 73.5 | 65.5 | 0.0 | 63.0 | 2.3 | 0.0 | 0.0 | 0.1 | 0.1 | 2 |
| jsCore | 05 | 14 | back | 126.6 | 113.2 | 0.0 | 71.5 | 2.3 | 0.0 | 0.0 | 0.9 | 38.6 | 2 |
| jsCore | 06 | 3 | open | 35.2 | 23.5 | 0.0 | 22.0 | 1.5 | 0.0 | 0.0 | 0.0 | 0.0 | 2 |
| jsCore | 06 | 8 | back | 83.2 | 74.1 | 0.0 | 71.4 | 2.1 | 0.0 | 0.0 | 0.5 | 0.1 | 2 |
| jsCore | 06 | 10 | back | 77.1 | 69.6 | 0.0 | 67.5 | 1.4 | 0.0 | 0.0 | 0.7 | 0.0 | 2 |
| jsCore | 06 | 12 | back | 87.5 | 78.7 | 0.0 | 74.5 | 4.2 | 0.0 | 0.0 | 0.0 | 0.0 | 2 |
| jsCore | 06 | 14 | back | 55.7 | 48.6 | 0.0 | 44.0 | 4.5 | 0.0 | 0.0 | 0.0 | 0.0 | 2 |
| jsCore | 07 | 6 | back | 35.9 | 28.2 | 0.0 | 26.5 | 1.7 | 0.0 | 0.0 | 0.0 | 0.0 | 2 |
| jsCore | 07 | 7 | open | 48.5 | 35.8 | 0.0 | 33.3 | 2.3 | 0.0 | 0.0 | 0.2 | 0.0 | 2 |
| jsCore | 07 | 10 | back | 76.6 | 69.7 | 0.0 | 66.7 | 1.9 | 0.0 | 0.0 | 1.1 | 0.0 | 2 |
| jsCore | 07 | 14 | back | 64.7 | 57.2 | 0.0 | 53.7 | 3.5 | 0.0 | 0.0 | 0.0 | 0.0 | 2 |
| jsCore | 08 | 6 | back | 60.3 | 52.8 | 0.0 | 50.0 | 2.4 | 0.0 | 0.0 | 0.4 | 0.0 | 2 |
| jsCore | 08 | 8 | back | 79.6 | 72.6 | 0.0 | 69.3 | 2.4 | 0.0 | 0.0 | 0.4 | 0.5 | 2 |
| jsCore | 08 | 10 | back | 65.2 | 54.9 | 0.0 | 52.9 | 2.0 | 0.0 | 0.0 | 0.0 | 0.0 | 2 |
| jsCore | 08 | 12 | back | 87.2 | 80.7 | 0.0 | 76.6 | 4.1 | 0.0 | 0.0 | 0.0 | 0.0 | 2 |
| jsCore | 08 | 14 | back | 41.2 | 33.9 | 0.0 | 31.7 | 2.2 | 0.0 | 0.0 | 0.0 | 0.0 | 2 |
| kmpCore | 01 | 6 | back | 63.4 | 57.4 | 0.0 | 56.2 | 1.2 | 0.0 | 0.0 | 0.0 | 0.0 | 2 |
| kmpCore | 01 | 8 | back | 60.4 | 53.4 | 0.1 | 47.6 | 1.8 | 0.0 | 0.0 | 0.0 | 3.8 | 2 |
| kmpCore | 01 | 10 | back | 105.5 | 98.3 | 0.0 | 66.2 | 1.0 | 0.0 | 0.0 | 0.3 | 30.8 | 2 |
| kmpCore | 01 | 11 | open | 36.5 | 29.6 | 0.1 | 24.4 | 1.9 | 0.0 | 0.0 | 0.5 | 2.7 | 2 |
| kmpCore | 02 | 1 | open | 41.4 | — | — | — | — | — | — | — | — | no touch |
| kmpCore | 02 | 5 | open | 59.0 | 47.0 | 0.0 | 0.0 | 37.3 | 0.0 | 0.0 | 0.7 | 9.0 | 3U |
| kmpCore | 02 | 6 | back | 42.9 | 36.1 | 0.0 | 35.1 | 1.0 | 0.0 | 0.0 | 0.0 | 0.0 | 2 |
| kmpCore | 02 | 8 | back | 70.2 | 62.3 | 0.0 | 60.9 | 1.1 | 0.0 | 0.0 | 0.3 | 0.0 | 2 |
| kmpCore | 02 | 10 | back | 71.7 | 64.9 | 0.0 | 62.8 | 1.1 | 0.0 | 0.0 | 1.0 | 0.0 | 2 |
| kmpCore | 02 | 12 | back | 76.1 | 65.7 | 0.0 | 64.0 | 1.6 | 0.0 | 0.0 | 0.1 | 0.0 | 2 |
| kmpCore | 02 | 13 | open | 43.0 | 27.6 | 0.0 | 22.1 | 0.9 | 0.0 | 0.0 | 4.5 | 0.0 | 2 |
| kmpCore | 02 | 14 | back | 45.3 | 38.3 | 0.0 | 36.8 | 1.5 | 0.0 | 0.0 | 0.0 | 0.0 | 2 |
| kmpCore | 03 | 2 | back | 49.4 | — | — | — | — | — | — | — | — | no touch |
| kmpCore | 03 | 6 | back | 37.5 | 30.0 | 0.0 | 29.0 | 1.0 | 0.0 | 0.0 | 0.0 | 0.0 | 2 |
| kmpCore | 03 | 9 | open | 50.2 | 41.7 | 0.1 | 27.7 | 1.6 | 0.0 | 0.0 | 0.2 | 12.1 | 2 |
| kmpCore | 03 | 10 | back | 69.2 | 61.3 | 0.0 | 60.5 | 0.8 | 0.0 | 0.0 | 0.0 | 0.0 | 2 |
| kmpCore | 03 | 11 | open | 53.5 | 43.4 | 0.0 | 40.1 | 1.4 | 0.0 | 0.0 | 1.9 | 0.0 | 2 |
| kmpCore | 03 | 12 | back | 40.4 | 33.8 | 0.0 | 32.1 | 1.7 | 0.0 | 0.0 | 0.0 | 0.0 | 2 |
| kmpCore | 03 | 13 | open | 39.4 | 26.8 | 0.1 | 21.3 | 1.3 | 0.0 | 0.0 | 0.1 | 4.0 | 2 |
| kmpCore | 03 | 14 | back | 73.8 | 66.0 | 0.0 | 64.3 | 1.5 | 0.1 | 0.0 | 0.1 | 0.0 | 2 |

## What this means
- What a tap waits behind, in both builds, is the app's render after each batch. That's 45 ms typically and up to
  about 190 ms on the detail screen, as one task the tap can't interrupt. Lighter rows and a lighter chart, or
  `startTransition` so React yields, are the levers (the planned rendering before/after).
- Where the core runs doesn't change this: kmpCore's JS thread is less busy, about 35% less running time under
  tracing, but its renders are the same.
- The tail reported against H2 needs the check above before the report changes.
