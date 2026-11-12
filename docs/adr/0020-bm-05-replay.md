# ADR-0020: BM-05 on the Invest tab, fed by a local replay server

**Status:** Accepted · 2026-11-12 · Decides what ADR-0019 §6 and its Consequences left to BM-05 · Restores ADR-0018 §5 (`prepareStream`) · Builds on ADR-0003, ADR-0018, ADR-0019

## Context

BM-05 tests H2: moving the stream's work into Kotlin keeps the JS thread free, so the app stays
responsive. The first BM-05 design (October, branch `bench/bm-05-stream-v1`) ran before F10
existed: a perf-only stream screen, a feed staged in the core and handed over by a 10 ms timer.
ADR-0018 already noted that this favours jsCore: a real `WebSocket` costs a native → JS event per
message, and the timer hands JS a group of strings at once.

F10 now ships the real path (ADR-0019): the Invest tab subscribes with `source: LIVE`, jsCore
parses every `WebSocket.onmessage` on the JS thread, kmpCore parses OkHttp's messages on a
background thread. That is what H2 is about, so BM-05 should measure it. Binance itself can't be
the feed: its rate isn't ours to set, it changes from run to run, and a benchmark mustn't depend
on the internet.

## Decisions

### 1. BM-05 runs on the Invest tab, with probes from `@pocketly/bench-app`

- The perf-only stream screen is deleted. The runner opens the app on the Invest tab
  (`pocketly.tab=invest`, `pocketly.skipLock=true`) and taps through its real rows and the real
  asset detail, so the measured work includes everything F10 renders.
- Perf bundles get three hooks from `@pocketly/bench-app` (release resolves it to `disabled.ts`,
  where they do nothing):
  - `useStreamBench()` in `InvestProvider`: with a `pocketly.stream` launch argument it **holds
    the subscription until Start**, passes the run's stream options (none for idle, §2), forces
    the 24-hour stats and history to `SIMULATED` (§5) and hands each batch to the probe.
  - `benchHistory()` in `AssetDetailScreen` (the candles preloaded before Start, §5) and
    `streamTap()` in the row and Back handlers (a mark per tap).
  - `StreamBenchPanel` on the Invest tab: a small Start button and the probe element, read with
    `uiautomator` after the run (as BM-07's flow marks: this ROM rate-limits app logging).
  - The probe measures what v1 measured, now per gesture: the Event Timing `touchend` entry of
    the row tap (`tapOpen`) and of the Back tap (`tapBack`), JS-thread lag (a 16 ms timer),
    batch cadence (gap between batch commits) and the core's message counts.
  - **What a tap number is:** Event Timing's own fields, not a marker of ours. Input delay is
    `processingStart − startTime`; duration runs from `startTime` (the native touch) to the mount
    of the first commit holding the handler's update (RN 0.87 `EventPerformanceLogger`: the
    detail's, or the tab's, views mounted, before the frame that draws them), or to the end of
    the task if nothing rendered.
  - **Every tap is accounted for.** RN 0.87's default `durationThreshold` is 0, not the web's
    16 ms, and the probe observes with 0, so short taps are reported too; the first device runs
    had 14 of 14 entries every time. Still, each handler marks its tap and the probe pairs the
    mark with the entry whose processing covers it, so a missing entry is counted (per build and
    kind) instead of shifting every later tap into the wrong kind.
- Holding until Start keeps the tab's first render and its stats/history load out of the
  measured window in both builds.

### 2. Two feeds, the same messages

| Feed | Source | Where messages come from | Role |
|---|---|---|---|
| **replay** | `LIVE` | the replay server (§3) over the core's real socket: RN `WebSocket` in jsCore, OkHttp in kmpCore | **primary**: the H2 verdict |
| **staged** | `SIMULATED` | `BenchCore.prepareStream` (ADR-0018 §5) before Start; the core's 10 ms timer delivers them | secondary row: the v1 method, for comparison |
| **idle** | none | no subscription: the rows show the simulated 24h last prices | the control: the same taps with no stream; each build's stream effect is a run's value minus its idle median |

Both feeds carry core-js's generated messages for the run's level (`generateMessages`, seed 1,
the six corruption kinds included), so both builds and both feeds parse the same strings.
`prepareStream` returns to `BenchCore` in both cores (jsCore `stagePriceFeed`; kmpCore
`CoreProbe` → `PocketlyCore.stagePriceFeed`, through `PocketlyBench`).

### 3. The replay server

- `benchmarks/scripts/replay-server.ts` (Node, `ws`), run on the Mac; the phone reaches it at
  `ws://localhost:8765` through `adb reverse tcp:8765 tcp:8765` (USB, no Wi-Fi: the bench
  checklist keeps airplane mode on).
- **WebSocket** `/stream?streams=…` (Binance's combined-stream path): from the moment a
  connection opens, it sends each message at its scheduled time, then stays open and silent.
  Each connection gets the whole feed from the start, so a reconnect mid-run is visible: the
  probe counts drops (LIVE → RECONNECTING), the server counts connections, and `verify` fails
  the iteration (kept in the raw results, excluded by `collect.ts`).
- **REST** `/api/v3/ticker/price` answers the reconnect snapshot from the generator's base
  prices. Every other path is a 404 and is counted: the runner fails a run that asked for one.
- **Pacing:** a 1 ms loop sends every message due. The server logs how late it sent (p99, max)
  per run so a slow Mac shows in the raw results, not in the phone's numbers.
- Batches are cut by **receive time** (ADR-0019 §4), so their contents vary a little from run
  to run. The parity check is on totals: at the end, `messagesParsed + messagesRejected` equals
  the messages sent, in both builds.

### 4. The endpoint is chosen through BenchCore, cleartext in perf only

- `BenchCore.usePriceServer(streamUrl, restUrl)` points the core's `LIVE` feed (stream URL and
  snapshot) at the replay server for the rest of the process. It accepts only `ws://` / `http://`
  URLs whose host is `localhost` or `127.0.0.1`, else `INVALID_ARGUMENT`. Release has no
  BenchCore, so release can only reach Binance's `wss://` and `https://` hosts (NFR-SEC-04).
- Android: the **perf build type** gets its own `network_security_config.xml` that permits
  cleartext to `localhost` and `127.0.0.1` only (`src/perf`). Release keeps
  `usesCleartextTraffic=false` and no config. `check-release-clean.sh` checks both directions in
  the merged manifests.
- iOS isn't benchmarked (ADR-0003: the benches are Android); nothing changes there.

### 5. Stats and history are simulated, and the detail's candles are ready before Start

`getPriceStats` and `getPriceHistory` (the tab's sparklines, the detail's chart) run with
`SIMULATED` during a BM-05 run, in every run. The REST path is one request per screen, not the
stream H2 is about, and serving it would mean recording Binance responses.

Generating simulated candles runs on the JS thread in jsCore and in Kotlin in kmpCore, so it
would make `tapOpen` differ between the builds with no stream at all. Before Start, the bench
generates each market's DAY candles (the range a detail opens on) once; a detail opened during
the run reads them and calls nothing. `tapOpen` is then navigation and rendering under load.
What is left of the builds' difference without a stream (navigation, the bridge) is measured by
the idle run (§2) and subtracted (benchmarking.md §6).

### 6. Levels: 10 markets × 20 / 100 / 400 trades per second

200, 1,000 and 4,000 messages a second, for 20 s per run (~80 windows of 250 ms), between the
idle control at the start of a session and the same idle run at its end (the thermal-drift
check, benchmarking.md §6). The 4,000 level is a **stress test**,
labelled that way: busy Binance markets peak at a few hundred trades a second for one symbol,
not ten. The pre-registered expectations and the verdict rule are in benchmarking.md §6, written
before any session.

## Consequences

- The primary row includes the native → JS hop per message that the v1 design skipped, so a
  jsCore number is no longer an upper bound; a gap between replay and staged in jsCore is that
  hop's cost, reported as a finding of its own.
- The Mac and USB are now in the measurement path. Both builds share them in alternating blocks,
  and the server's own lateness is in the raw results. On the phone, `adbd` relays every replay
  message and uses some CPU; Flashlight measures only the app, so that cost is in neither build's
  numbers, and the phone is busier during replay runs than they show.
- `InvestProvider` gets one bench hook; in release it is a constant and the subscription starts
  as before (Jest covers both).
- **The parity check found a kmpCore bug on its first device run (2026-11-12).** kmpCore's live
  feed waited for the next message with `withTimeoutOrNull { events.receive() }`; when a window
  deadline fired just after `receive` took a message, the cancellation dropped it, uncounted:
  10–11 of 20,000 trades per run on the vivo, none in jsCore. It is now a `select` with
  `onReceive` and `onTimeout`, which can't lose one (PriceSources.kt). `LivePriceFeedTest`
  reproduces it with every CPU core busy (39,996 of 40,000 before the fix). The shipped F10 lost
  the same trades, so this is a product fix, not a bench change.
- The bridge grows by two `PocketlyBench` methods (perf library only): BM-08 is rerun before the
  sessions anyway (ADR-0019), and the release size doesn't change.
