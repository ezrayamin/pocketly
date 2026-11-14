# Diagnostic 2026-11-14_diag-05

**BM-05 stuck-tap check, before shipping the lighter rendering (ADR-0021).** In the confirmatory
test's attempt 1 (`2026-11-14_mid-02/attempt-1/`), one renderOpt=on iteration ended with the asset
detail still open. This check looks for a tap that can go missing. It's a check, not a measured
session: no Flashlight, no rule. It ran 2026-11-14 12:4x to 13:3x local.

**In short: clean.** 700 quick open/Back cycles under the replay stream, 348 in jsCore and 352 in
kmpCore over 50 runs, with the lighter rendering (the new default):
- every tap the runner sent got its handler mark, in order;
- no touch reached JS without one;
- no run ended on the detail.

One more run was disturbed by the phone itself: a "battery full" heads-up notification covered the
top of the screen, where the detail's Back button is (below). That fits attempt 1, but its logs are
gone. So attempt 1 is recorded as an observed one-off, probably the same interruption, not an app
fault. The lighter rendering ships.

## Code and setup
- **Perf APKs** built from the working tree committed as `617d8b2` (feature/invest-lighter-rendering):
  the lighter rendering by default, the perf-only `renderOpt=off` switch, and the stuck-tap probes.
- **Probes:**
  - the probe is shown on the asset detail too (`;screen=detail`), so a stuck run is readable;
  - `marks=` lists each handler mark, `kind@ms` after Start;
  - `touches=` lists each Event Timing touchend, `ms+` if a handler marked it, `ms-` if not;
  - the runner logs the taps it sent (`<n>.sent`).
- **Runner:** `bm-05-stress.sh <pkg> 25 <dir>` runs 25 cold starts with `stream=replay-20`. Each
  one does quick cycles (`QUICK=1`): open a row, Back 0.5–0.9 s later, the next open 0.35–0.75 s
  after that, about 14 cycles in the 20 s stream. Each run is checked:
  - the marks must equal the taps sent;
  - no touch may lack a mark;
  - the run must end on the Invest tab.
- **Phone:** vivo V2538, the session's setup carried over from `2026-11-14_mid-02` (airplane mode
  on, Bluetooth off), USB-powered at 100% battery, 37–39 °C.

## Result

| build | runs (clean) | open/Back cycles | ended on the detail | touches without a handler mark |
|---|---:|---:|---:|---:|
| jsCore | 25 (`jsCore/` runs 1–10, `jsCore-2/` runs 1–15) | 348 | 0 | 0 |
| kmpCore | 25 (`kmpCore/`) | 352 | 0 | 0 |

`jsCore/` run 11 isn't in the table. Its stream broke (the replay server saw 2 connections), and
the script stopped. It was changed afterwards to log such runs and carry on, and the rest of
jsCore ran as `jsCore-2/`.

## `jsCore/` run 11: the phone interrupted the run

The probe shows taps going missing from about 12.4 s to 17 s after Start. In the same window, the
JS thread stalled for 2.4 s (lag max 2,390 ms, batch gap 2,732 ms), the socket closed after 2,726
of 4,000 messages, and the core reconnected at about 16 s. The event log shows why:

| local time | what happened |
|---|---|
| 12:55:13.09 | the system posts a "battery full" (`FULL_BAT`) heads-up notification (the phone is on USB at 100%) |
| 12:55:13.72 | a runner tap lands on the notification shade, not Pocketly |
| 12:55:15.1 | a tap on the notification opens `com.iqoo.powersaving/.PowerSavingManagerActivity`; Pocketly gets `onUserLeaveHint` and `onHostPause` |
| 12:55:15–17.5 | the runner's taps land in the power-saving screen, and one closes it at 17.5 |
| from 17.07 (app clock) | Pocketly is back, its marks resume, and the stream reconnects |

Going to the background stops the price stream by design (ADR-0019 §8), which explains the
dropped socket. The heads-up notification covers the top of the screen, which is where the
detail's Back button is.

**Attempt 1 fits this.** The phone was charging at 100% then too, the run ended with the detail
still open, as after a swallowed Back tap, and the screenshot taken at verify showed no
notification any more. But logcat only reaches back to 12:28, so attempt 1 (11:24–11:29) can't be
checked. It stays an observed one-off, probably the same interruption.

## What follows
- **The lighter rendering ships** (ADR-0021), with the stuck-tap probes kept: a measured run that
  ends on the detail now fails with its probe and the screen as evidence.
- **Checklist:** Do Not Disturb on for sessions (benchmarking.md §4.2), so heads-up notifications
  can't cover the screen. It's a phone setting, so the user sets it.
- **Component test** (`Invest.test.tsx`): rapid open/Back while batches stream ends on the Invest tab
  with every row caught up, including Back in the same tick as the open. It fails if the rows' catch-up
  on resume is removed.
