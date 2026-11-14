# ADR-0021: Shipping the lighter per-batch rendering is decided by one confirmatory test

**Status:** Accepted · 2026-11-14 · Outcome: **pass** (`2026-11-14_mid-02`); shipped on `feature/invest-lighter-rendering` · Builds on ADR-0019, ADR-0020 · Method: benchmarking.md §6, "BM-05 rendering before/after" and "BM-05 rendering confirmatory test"

## Context

The BM-05 rendering before/after compared each build with itself: the Invest tab's rendering as
shipped (`renderOpt=off`) against a lighter per-batch rendering (`renderOpt=on`). The lighter
version keeps prices in a per-market store, pauses the rows under the asset detail, runs the
batch's update in `startTransition`, redraws only the live candle, and memoizes the parts a batch
doesn't change. Its rule was written before any session: a metric and level is a finding when it
is better in both sessions, and the change ships only if all four findings are better ("helps") in
**both** builds.

Two sessions (`2026-11-13_mid-02`, `2026-11-14_mid-01`) gave:

- **kmpCore: helps.** Four of four findings.
- **jsCore: helps partly.** Three of four. Its slow taps at 200 messages a second fell in both
  sessions, 15 → 6 and 19 → 2 of 140, but session 1's drop missed p < 0.05 (p = 0.067), so it
  isn't a finding.
- **No costs in either build:** idle unchanged, batch cadence slightly better, JS-thread CPU 5–6
  points lower.

So the gate isn't met, on one criterion. Resampling session 1's own iterations, a session of 10
iterations per condition had about a 40% chance of passing at that session's effect: the miss
looks more like too few taps than no effect. Shipping anyway would ignore the rule written before
the sessions. Dropping the change for good would treat a test that was too small as evidence
against it.

## Decisions

### 1. jsCore's verdict stays "helps partly"

The verdict is what the pre-registered rule gave, and it stays in the report as recorded. The two
sessions aren't reanalysed or pooled to change it.

### 2. One confirmatory test, on the failed criterion only, pre-registered before it runs

benchmarking.md §6, "BM-05 rendering confirmatory test", written and committed before the run:

- jsCore, replay at 200 messages a second, `renderOpt` off against on, from the same perf APKs,
  alternating in one session, with taps jittered over 0–250 ms;
- **30 iterations per condition (420 taps)** instead of 10, sized so the test passes 99% of the
  time at session 1's effect (`bm05_power.py`);
- **pass:** renderOpt on has fewer slow taps (input delay over 33.4 ms) and Fisher's exact test
  (two-sided) gives p < 0.05; anything else fails;
- a session that doesn't finish isn't a test: at most three attempts, and none finishing counts as
  a fail.

### 3. The outcome is binding

- **Pass:** the gate is met, and the lighter rendering ships as the app's rendering in both builds,
  in a separate change.
- **Fail:** it doesn't ship. `renderOpt` stays a perf-only launch argument, and the report has the
  change as tried. This criterion isn't tested again: no further session, larger n or other
  metric reopens it.

### 4. All three sessions are reported

The report shows the criterion in all three sessions, session 1's miss included. It states that
the confirmatory test was added after the gate failed, and gives the rule's "helps partly" for
jsCore next to the test's outcome.

## Consequences

- **A second chance has a cost, and it's bounded.** If the change did nothing for jsCore's slow
  taps, the test would pass at most ~2.5% of the time. That's how much this follow-up can raise
  the chance of the gate passing by luck on this criterion.
- **The criterion is answered once.** Pass or fail, there's no third look, so the result can't be
  chased by rerunning.
- **The rendering decision stays separate from H2.** This compares rendering within each build,
  not the cores, and the H2 verdict doesn't depend on it.
- **If it ships,** the lighter rendering becomes the default in both builds, and `renderOpt=off`
  stays as a perf-only switch back to the old rendering, so the before/after can be rerun.

## Outcome

**Pass** (`2026-11-14_mid-02`, 2026-11-14 11:41–12:15). With renderOpt on, jsCore's slow taps at
200 messages a second went from 45 of 420 to 14 of 420 (Fisher two-sided p = 3.6 × 10⁻⁵).
All 60 iterations were verified and all 840 taps have an Event Timing entry.

| session | slow taps, off → on | Fisher p | by its rule |
|---|---:|---:|---|
| `2026-11-13_mid-02` (before/after 1) | 15 → 6 of 140 | 0.067 | not better (the miss) |
| `2026-11-14_mid-01` (before/after 2) | 19 → 2 of 140 | 0.0001 | better |
| `2026-11-14_mid-02` (this test) | 45 → 14 of 420 | 3.6 × 10⁻⁵ | pass |

- **It took two attempts.** Attempt 1 was stopped in its first block, as §6 requires, when one
  renderOpt=on iteration ended on the asset detail instead of the Invest tab (a tap that didn't
  take effect, cause unknown). It's kept as evidence in `attempt-1/` and wasn't counted.
- **By Decision 3, the gate is met,** and the lighter rendering ships in both builds, in a separate
  change. jsCore's before/after verdict stays "helps partly" (Decision 1).

## Shipped (`feature/invest-lighter-rendering`)

- **The lighter rendering is the default in both builds.** `renderOptOn()` is true unless a perf
  build is launched with `renderOpt=off`; release builds have no switch (`disabled.ts`: always true).
- **The off switch stays, perf only.** It brings back the rendering before this ADR (prices in the
  provider's state), so the before/after can run again from one APK (`RENDER_AB=1`). Release
  bundles still contain the old path, unreachable.
- **One difference from what was measured, with the same rendering.** The measured version wrapped
  the whole batch in one `startTransition`. That updates 12 subscribers on the Invest tab, and React
  logs a development warning on every batch for more than ten updates in one transition. Now each
  subscriber starts its own transition (`useMarketPrice`, and the bench's `usePriceVersion`). They
  all start in the same batch callback, and React gives every transition in one event the same lane
  (`requestTransitionLane` in the RN 0.87 renderer resets it only in the next microtask). So they
  render and commit together, as before. Release builds never showed the warning.
- **Stuck-tap check before shipping** (attempt 1's iteration that ended on the detail):
  - the probe is readable from the detail too (`screen=detail`), with each handler mark (`marks=`)
    and each touch that reached JS (`touches=`), and the runner logs the taps it sent (`<n>.sent`);
  - `bm-05-stress.sh` runs quick open/Back cycles under the replay stream;
  - a component test runs rapid open/Back while batches stream and rows resume mid-navigation.

  **Result: clean** (`2026-11-14_diag-05`). Over 700 quick open/Back cycles under the replay
  stream (348 jsCore, 352 kmpCore, 50 runs), every tap sent got its handler mark, no touch lacked
  one, and no run ended on the detail. One more run was interrupted by the phone: a "battery
  full" heads-up notification covered the top of the screen (the detail's Back button), and a tap
  on it opened vivo's power-saving manager. Attempt 1 fits that pattern, but its logs are gone, so
  it's recorded as an observed one-off, probably the same interruption. The lighter rendering
  ships, and sessions now run with Do Not Disturb on (benchmarking.md §4.2).
