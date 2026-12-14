# Pocketly

[![CI](https://github.com/ezrayamin/pocketly/actions/workflows/ci.yml/badge.svg)](https://github.com/ezrayamin/pocketly/actions/workflows/ci.yml)
[![iOS](https://github.com/ezrayamin/pocketly/actions/workflows/ios.yml/badge.svg)](https://github.com/ezrayamin/pocketly/actions/workflows/ios.yml)
[![E2E Android](https://github.com/ezrayamin/pocketly/actions/workflows/e2e-android.yml/badge.svg)](https://github.com/ezrayamin/pocketly/actions/workflows/e2e-android.yml)

A portfolio e-wallet built to answer one question with data: **does moving business logic from
JS into Kotlin Multiplatform make a React Native app faster?**

The same app ships as two builds. They have the same screens, navigation and fake backend, and
differ only in where the core runs:

| Build | Business logic runs in | Android package |
|---|---|---|
| `jsCore` | TypeScript on the JS thread (Hermes) | `com.pocketly.js` |
| `kmpCore` | Kotlin (KMP), called through a [Nitro](https://nitro.margelo.com) HybridObject | `com.pocketly.kmp` |

**The short answer**, from nine scenarios and two cost checks of the PIN hash (BM-10, BM-11) on
one mid-range Android phone ([performance report](docs/performance-report.md)):

- **KMP pays off when the work happens where the data already is, and only results cross the
  bridge.** A spending summary over 10,000 entries runs 20% faster end to end in kmpCore. When
  megabytes have to cross the bridge first, kmpCore is 10–25% slower.
- **Everyday use is the same in both builds.** kmpCore reaches Home about 4% sooner on a cold
  start, inside the 10% the hypothesis allowed, and scrolling and screen transitions match.
  kmpCore is 3.9 MB (30%) smaller to download, but none of that comes from KMP: KMP itself adds
  about 240 KB.
- **For startup and unlock, library and build choices mattered more than where the core runs**:
  PIN crypto, secure storage and a baseline profile.

The report's claims are pinned to `67a9c71`, the app the final benchmark pass measured. Later
work (themes, accessibility, iOS parity, CI, store builds) wasn't re-measured.

<p>
  <img src="docs/images/demo.gif" width="300" alt="A 26-second screen recording on Android: Home hides and shows the balance; Send picks Andi, enters $25 on the keypad, reviews, confirms and shows the success screen; History scrolls; Invest prices update live; the Bitcoin chart opens">
</p>
<p>
  <img src="docs/images/android-home.png" width="200" alt="Home in the dark theme: balance card, quick actions and recent transactions">
  <img src="docs/images/android-history.png" width="200" alt="History grouped by day, with type and status filters">
  <img src="docs/images/android-send-review.png" width="200" alt="Send money: the review screen with recipient, amount, fee and resulting balance">
</p>
<p>
  <img src="docs/images/android-send-success.png" width="200" alt="Send money: the success screen with the transaction ID and a share button">
  <img src="docs/images/android-invest.png" width="200" alt="Invest: ten markets with prices and the direction of the last change">
  <img src="docs/images/ios-home.png" width="200" alt="Home on the iOS Simulator, in the dark theme">
</p>

The recording and the first five screenshots are Android (vivo V2538, the kmpCore demo build); the
last screenshot is the iOS Simulator. Dark theme; the app follows the system theme. The recording is
silent, with live Binance prices; the system fingerprint prompt records as black, so that second is
cut.

## Contents

- [What's in the app](#whats-in-the-app)
- [Findings](#findings)
- [Architecture](#architecture)
- [How the benchmarking works](#how-the-benchmarking-works)
- [Where to read next](#where-to-read-next)
- [Build and run from a fresh clone](#build-and-run-from-a-fresh-clone)
- [Demo vs store build](#demo-vs-store-build)
- [Everyday commands](#everyday-commands)
- [Tests and CI](#tests-and-ci)
- [iOS status](#ios-status)
- [Limitations](#limitations)
- [Repository layout](#repository-layout)

## What's in the app

- **Onboarding and auth:** phone number, OTP, a 6-digit PIN (a salted PBKDF2 hash, 600,000
  iterations, kept in the Keystore or Keychain) and optional biometrics, which sign a challenge with a hardware-backed key.
- **App lock:** on every cold start and after 60 s in the background, a lockout after 5 wrong PINs,
  and a cover in the app switcher.
- **Home and History:** balance (which can be hidden), quick actions, recent activity; History with
  day headers, filters, paging and offline reads from a local replica.
- **Send money:** recipient, amount, review, approval by biometrics or PIN, then success, failure,
  retry with the same idempotency key, or "still processing" after 15 s.
- **Top-Up, QR Pay and My QR**, and **notifications** for incoming transfers and settled payments.
- **Invest:** ten markets on live Binance prices over a WebSocket, batched 4 times a second in the
  core, with reconnect and backoff.
- **A developer menu** that drives the fake backend: slow, failing, timing-out or offline network,
  incoming transfers, a data reset.
- **Polish:** light and dark themes (text contrast meets WCAG AA in both), TalkBack-checked
  labels, text up to 200% on iOS and 154% on Android (the test phone's largest setting), and
  reduced motion.

The backend is a fake that runs inside each core, with its own database, so the app works with no
server ([ADR-0009](docs/adr/0009-storage-two-databases-two-engines.md),
[ADR-0013](docs/adr/0013-phone-and-otp-onboarding.md)).

## Findings

The seven hypotheses were written before any measurement ([benchmarking plan](docs/benchmarking.md) §2).
One device, release builds, both builds alternated in every session.

| | Hypothesis | Result | Verdict |
|---|---|---|---|
| H1 | CPU-heavy work is faster in Kotlin | Spending summary over 10,000 entries (BM-03): the calculation 4.7 → 0.4 ms, end to end 53 → 42 ms (−20%). Importing 1.3 MB of JSON (BM-04): kmpCore 10–25% slower, because the payload crosses the bridge first | **Confirmed for the calculation**; end to end only when the data is already native |
| H2 | JS-thread CPU is lower during streams in kmpCore | Live price stream (BM-05): JS-thread CPU −5 points at 200 messages/s, −9 at 1,000. No tap-response or JS-lag metric moved by a frame | **Confirmed for CPU only** |
| H3 | Many tiny calls are slower in kmpCore | An empty bridge call costs 0.42 µs vs 0.12 µs in JS (BM-06). With real work behind it Kotlin wins: 10,000 money formats take 10.6 vs 13.3 ms | **Confirmed for trivial calls**, rejected for realistic ones |
| H4 | Scrolling and animation are the same (control) | History scroll over 1,000 entries (BM-02): −0.1 fps, −0.1 points of janky frames. Transfer flow (BM-07): 58.4 fps in both | **Confirmed** |
| H5 | kmpCore is slightly larger | KMP itself: +877 KB of APK, about +240 KB of download (BM-08). With each build's libraries, kmpCore is 3.9 MB *smaller to download*: jsCore ships its own SQLite, OpenSSL and secure-storage library | **Confirmed for the architecture** |
| H6 | Cold start differs by less than 10% | Cold start to Home fully drawn: −3.9% and −3.7% in kmpCore, every 95% CI inside ±6% (two pre-registered sessions). The lock screen (one session): 16–19% sooner in kmpCore, consistent with a secure-storage library effect | **Confirmed for Home** |
| H7 | A baseline profile helps kmpCore more | The profile cuts time to fully drawn by 7–10% in **both** builds (BM-09); kmpCore's extra gain is inconclusive in three sessions | **Not confirmed** (open) |

**When I'd choose each:** move work to Kotlin when it can run where the data lives and send only
results back, and when it saves more than ~0.3 µs per call. Don't expect it to speed up startup,
scrolling or a thin "format and forward" core. For a stream, render less per update before moving
the parsing: in BM-05, rendering less cut slow taps in both builds and moving the parsing didn't
([ADR-0021](docs/adr/0021-render-opt-ship-decision.md)). The full argument is in the report's
[When I'd choose each](docs/performance-report.md#when-id-choose-each).

Benchmarking also found two bugs that would have shipped: a React Native view-registry crash in
both builds, and a kmpCore price-feed race that dropped about 1 trade in 2,000
([Found by benchmarking](docs/performance-report.md#found-by-benchmarking)). And the requirements
audit found an iOS crash path at the KMP bridge, fixed before it shipped
([Found by the audit](docs/requirements-audit.md#found-by-the-audit)).

## Architecture

The UI only knows a `Core` interface. Which implementation it gets is decided at build time, by a
Metro alias (JS) and an Android flavor or a `pod install` switch (native).

```mermaid
flowchart TB
  subgraph App["apps/mobile: React Native 0.87, Hermes, New Architecture"]
    Screens["Screens<br/>(features/*)"] --> CoreTs["src/core.ts<br/>imports @pocketly/core-impl"]
  end

  CoreTs -. "jsCore build" .-> CJS["packages/core-js<br/>TypeScript core"]
  CoreTs -. "kmpCore build" .-> CKMP["packages/core-kmp<br/>TS adapter"]

  CJS --> OpSqlite[("op-sqlite<br/>bundled SQLite")]
  CKMP -- "Nitro HybridObject (JSI)" --> Adapter["Kotlin (Android) ·<br/>Swift (iOS) adapter"]
  Adapter --> Bridge

  subgraph Shared["shared/: Kotlin Multiplatform"]
    Bridge["bridge/"] --> Data["data/<br/>fake backend · replica"]
    Bridge --> Sync["sync/<br/>ledger sync · price feed"]
    Bridge --> Security["security/<br/>PIN · Keystore / Keychain"]
    Data --> Domain["domain/<br/>money · state machine"]
    Sync --> Domain
  end
  Data --> SqlDelight[("SQLDelight<br/>platform SQLite")]

  Contract["packages/core-contract<br/>Core interface · types · shared fixtures"]
  CJS -. implements .-> Contract
  CKMP -. implements .-> Contract
```

- **One contract, two cores** ([ADR-0001](docs/adr/0001-one-contract-two-cores.md)). Both cores
  have the same layers and file names. They run the same JSON fixtures (money, the transfer state
  machine, ingest, PIN hashing, and a golden file generated from `core-js`), so if they disagree a
  test fails.
- **Neither build contains the other core's code.** CI checks the release APKs for it. The one
  exception is the Nitro runtime, which ships in both ([ADR-0003](docs/adr/0003-linking-and-build-selection.md)).
- **Coarse calls across the bridge**: one call per user action, and Flows for prices and
  notifications ([ADR-0002](docs/adr/0002-nitro-modules-bridge.md)). Money is always integer minor units.

[docs/architecture.md](docs/architecture.md) has the packages, layers, storage and parity rules.

## How the benchmarking works

- **One variable.** Both builds have the same UI, fake-backend behavior and algorithms (parity
  rules BM-PAR-01…05, [ADR-0004](docs/adr/0004-parity-rules-in-practice.md)). Where a core uses a
  different library (SQLite, PIN crypto, secure storage), the report says so, and the core's own
  timers separate compute from storage.
- **Hypotheses first.** H1–H7 were written before the first run. Where a result decides
  something, the rule was committed before the session that tests it: H2, H6's final pass, H7, the
  rendering change ([ADR-0021](docs/adr/0021-render-opt-ship-decision.md)) and NFR-PERF-02.
- **One phone, controlled.** A vivo V2538 (Snapdragon SM7750, 8 GB, Android 16). Release builds
  with R8, or `perf` builds (release plus launch arguments). A checklist before every session:
  restarted, airplane mode, Do Not Disturb, battery over 50%, a temperature gate.
- **Statistics.** The builds alternate (js, kmp, js…). Warm-up runs are discarded, then 20 cold
  starts, 10 flow runs or 50 in-app runs are measured per build. Reported as medians with p90,
  IQR, CV and 95% bootstrap CIs. A difference is meaningful only if it's over 5% with IQRs that
  don't overlap, and it becomes a finding only when a second session agrees. A result from one
  session is reported as such (like H6's lock screen).
- **Tools.** Platform startup logs (Macrobenchmark hangs on this ROM), Flashlight for frames and
  CPU, an in-app harness for timings inside the core, Perfetto traces, and bundletool for download
  size.
- **Raw data is in the repo.** Every session is in `benchmarks/results/<date>_<tier>-NN/`, with
  its `NOTES.md`. `benchmarks/scripts/collect.ts` writes each `summary.md`, and the report quotes
  those numbers; none are typed by hand.

Scenarios: BM-01 cold start (and the lock screen), BM-02 scrolling, BM-03 aggregation, BM-04
ingest, BM-05 live price stream, BM-06 bridge calls, BM-07 transfer flow, BM-08 app size, BM-09
baseline profile. Two cost checks of the PIN hash have no hypothesis of their own: BM-10 (pure JS
vs pure Kotlin PBKDF2, a what-if) and BM-11 (the libraries each build ships). Their results are
in their sessions' `NOTES.md`, and BM-07 quotes BM-11. To try a scenario without a phone, measure
the APK sizes (BM-08):

```bash
(cd apps/mobile/android && ./gradlew assembleJsCoreRelease assembleKmpCoreRelease -PsplitApksByAbi)
```
```bash
mkdir -p /tmp/bm-08 && npx tsx benchmarks/scripts/apk-size.ts /tmp/bm-08 && npx tsx benchmarks/scripts/collect.ts /tmp/bm-08
```

The second command writes `summary.md` with each build's size per ABI and where the bytes go.

The device scenarios are in [benchmarks/README.md](benchmarks/README.md).

## Where to read next

| Read | For |
|---|---|
| [docs/performance-report.md](docs/performance-report.md) | Every result, with its session, method, limitations and "When I'd choose each" |
| [docs/architecture.md](docs/architecture.md) | Packages, layers, storage, how a build picks its core, parity |
| [docs/adr/README.md](docs/adr/README.md) | 25 decisions, with status, date and what each refines or amends |
| [docs/benchmarking.md](docs/benchmarking.md) | The benchmarking plan: hypotheses, rules, scenarios, pre-registrations |
| [docs/requirements-audit.md](docs/requirements-audit.md) | Every requirement marked Done, Partial or Missing, with evidence |
| [docs/workarounds.md](docs/workarounds.md) | 14 temporary workarounds, each with when to remove it |
| [docs/ios-status.md](docs/ios-status.md) | What ran on iOS, and what was never tested there |
| [docs/product.md](docs/product.md) · [docs/requirements.md](docs/requirements.md) | What the app is for, and what it must do |

## Build and run from a fresh clone

### Prerequisites

- **Node** 22.13 or later (`.nvmrc`) and **Yarn 1.22**.
- **Android:** JDK 17, and the Android SDK with platform 37, build tools 37.0.0 and NDK
  27.1.12297006, with `ANDROID_HOME` set (or `sdk.dir` in `apps/mobile/android/local.properties`).
- **iOS:** a Mac with Apple silicon, Xcode 16.4 or later, and Ruby with Bundler (CocoaPods is
  pinned by `apps/mobile/Gemfile.lock`). Intel simulators aren't supported.

```bash
git clone https://github.com/ezrayamin/pocketly.git && cd pocketly
```
```bash
yarn install
```

`yarn install` also applies the two library patches in `patches/`. Every command below runs from
the repository root.

### Android

A debug keystore signs debug and release builds. It's git-ignored, so create it once per clone:

```bash
keytool -genkeypair -v -keystore apps/mobile/android/app/debug.keystore -storepass android -alias androiddebugkey -keypass android -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US"
```

Build both release APKs and install them. They have different package ids, so both fit on one
phone:

```bash
(cd apps/mobile/android && ./gradlew assembleJsCoreRelease assembleKmpCoreRelease)
```
```bash
adb install -r apps/mobile/android/app/build/outputs/apk/jsCore/release/app-jsCore-release.apk
```
```bash
adb install -r apps/mobile/android/app/build/outputs/apk/kmpCore/release/app-kmpCore-release.apk
```

Add `-PreactNativeArchitectures=arm64-v8a` to build for 64-bit ARM phones only, which is faster.

Each clone creates its own key, so if the phone has a build from another clone or machine,
`adb install` fails with `INSTALL_FAILED_UPDATE_INCOMPATIBLE`: uninstall that app first (its data
goes with it).

For development, each flavor runs with its own Metro server, so both can run at once:

```bash
yarn android:js     # Metro on :8081, core-js
```
```bash
yarn android:kmp    # Metro on :8082, core-kmp
```

### iOS

iOS has no flavors. The core is chosen at `pod install` time, and both builds use the bundle id
`com.pocketly`, so only one is installed at a time.

```bash
(cd apps/mobile && bundle install)
```

`pod install` (below) writes `apps/mobile/ios/.xcode.env` and `.xcode.env.local`, both git-ignored,
pointing Xcode at the `node` you ran it with. If Xcode later can't find node, fix the path in
`.xcode.env.local`.

**kmpCore:** build the Kotlin framework, then install the pods with `CORE_IMPL=kmp`:

```bash
yarn ios:framework
```
```bash
(cd apps/mobile/ios && LANG=en_US.UTF-8 CORE_IMPL=kmp bundle exec pod install)
```

**jsCore:** a plain `pod install` instead:

```bash
(cd apps/mobile/ios && LANG=en_US.UTF-8 bundle exec pod install)
```

Then build and run a Release build on a booted simulator. It bundles its JS, so no Metro is needed:

```bash
(cd apps/mobile/ios && xcodebuild -workspace Pocketly.xcworkspace -scheme Pocketly -configuration Release -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath build ARCHS=arm64 build)
```
```bash
xcrun simctl install booted apps/mobile/ios/build/Build/Products/Release-iphonesimulator/Pocketly.app && xcrun simctl launch booted com.pocketly
```

Things to know:

- **The first iOS build is slow**: about 5 minutes for Debug on an Apple-silicon Mac, and a clean
  Release build from a fresh clone took 13 minutes. React Native's core is built from source,
  because the prebuilt one hides type info that react-native-svg needs
  ([workaround 2](docs/workarounds.md)). Later builds are incremental.
- `LANG=en_US.UTF-8` keeps CocoaPods from failing on Ruby's encoding, and `ARCHS=arm64` is needed
  because `shared/` has no Intel simulator slice ([workaround 11](docs/workarounds.md)).
- **`pod install` rewrites two tracked files**: `Pocketly/PrivacyInfo.xcprivacy`, and, for jsCore,
  `Podfile.lock` (the committed one is kmpCore's). Restore them with `git checkout --` before
  committing ([workaround 12](docs/workarounds.md)).
- A Release build bundles the core that the installed pods link, so `CORE_IMPL` isn't needed when
  building. A `CORE_IMPL` that disagrees with the pods fails the build, and says which
  `pod install` to run.
- For a Debug build with Metro: `yarn workspace @pocketly/mobile start:kmp` (port 8082) and
  `yarn workspace @pocketly/mobile ios --port 8082` for kmpCore, or `start` and `ios` for jsCore.
  If a Debug build fails to link with undefined `facebook::hermes::cdp::…` symbols, run
  `echo -n Release > apps/mobile/ios/Pods/hermes-engine/.last_build_configuration` and rebuild
  ([the Hermes engine swap](docs/workarounds.md#not-a-workaround-the-hermes-engine-swap-local-only)).

### Getting in

**The OTP is `123456`** in every build, because the backend is a fake. Pick any 6-digit PIN that
isn't all one digit and isn't a straight run up or down (`000000`, `123456` and `987654` are
refused). Data persists across launches; to start over,
clear the app's storage or use **Reset data** in the developer menu.

## Demo vs store build

Every build above is a **demo build**: the developer menu, the `pocketly://dev/…` links and the
OTP hint are in it. A **store build** is what would go to Google Play or the App Store: the same
app with the developer tools **left out of the JS bundle at bundle time** (not just hidden), and
the developer link scheme unregistered ([ADR-0025](docs/adr/0025-store-builds-strip-developer-tools.md)).

| | Demo build | Store build |
|---|---|---|
| Developer menu (7 taps on the version) | yes | not in the bundle |
| `pocketly://dev/…` links | handled | not in the bundle; Android has no intent filter, iOS no `pocketly` URL type |
| OTP screen | "Demo build: the code is 123456." | no hint (the code is still 123456) |
| Native switch (`pocketly_dev_tools` / `PocketlyDevTools`) | on | off |
| Benchmark code | perf builds only | none |

```bash
# Android: both store APKs, built into app/build-store/ (never the demo build/ folder)
(cd apps/mobile/android && ./gradlew assembleJsCoreRelease assembleKmpCoreRelease -PproductionBuild)
#   → app/build-store/outputs/apk/{jsCore,kmpCore}/release/*.apk
```
```bash
benchmarks/scripts/check-release-clean.sh store   # CI runs it on every PR
```
```bash
# iOS: a Release build with the store switch (the core follows the installed pods, as above)
(cd apps/mobile/ios && xcodebuild -workspace Pocketly.xcworkspace -scheme Pocketly -configuration Release -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath build ARCHS=arm64 POCKETLY_DEV_TOOLS=NO build)
```

These store builds are signed with this repo's debug key on Android, and the iOS simulator build
isn't signed. A real Google Play or App Store release needs its own signing setup (an upload key,
or an Apple team and provisioning profile). Store and demo Android builds of a flavor share the
package id and the signing key, so one installs over the other with its data. On iOS only Release builds bundle JS; a Debug build with
`POCKETLY_DEV_TOOLS=NO` loads the demo bundle from Metro, and the native switch keeps the tools shut.

## Everyday commands

| What | Command |
|---|---|
| All TS tests (the core-js contract suite and the app) | `yarn test` |
| Kotlin tests (JVM, plus the iOS simulator on a Mac), on the same fixtures | `yarn test:shared` |
| Typecheck everything | `yarn typecheck` |
| Lint the app | `yarn workspace @pocketly/mobile lint --max-warnings 0` |
| Regenerate `golden.json` after an intentional algorithm change | `yarn contract:golden` |
| Regenerate the Nitro bindings after changing the spec or a contract type | `yarn nitrogen` |
| Regenerate the JS SQL after changing a `.sq` file (CI runs `sql:check`) | `yarn sql:generate` |
| Benchmark datasets | `yarn fixtures` |

**Perf builds** are release builds that also read benchmark launch arguments
([benchmarking.md](docs/benchmarking.md) §5.3). Android only:

```bash
(cd apps/mobile/android && ./gradlew assembleJsCorePerf assembleKmpCorePerf)
```
```bash
adb shell am start -W -n com.pocketly.kmp/com.pocketly.MainActivity -e pocketly.tab history --ei pocketly.transactionCount 1000
```

### Developer menu

In every demo build (debug, release, perf; [ADR-0008](docs/adr/0008-developer-tools-in-release-builds.md)):
**Profile → tap the app version 7 times**. It drives the fake backend: network mode (normal, slow
2–5 s, always fail, timeout, offline), a failure rate, "Trigger incoming transfer" and "Reset
data". Both cores implement the same controls with the same seeded failure sequence. Every backend
read times out after 10 s, and late responses are discarded
([ADR-0007](docs/adr/0007-timeouts-and-late-responses.md)). The same controls are scriptable:
`pocketly://dev/network?normalLatencyMs=300`, `pocketly://dev/reset`, `pocketly://dev/incoming`.

**Invest prices come from Binance's public market data** (`data-stream.binance.vision`,
`data-api.binance.vision`; [ADR-0019](docs/adr/0019-invest-live-prices.md)), in USDT. If Binance
can't be reached from your network, or for an offline demo, turn on **Simulated prices** in the
developer menu (or `pocketly://dev/prices?source=SIMULATED`): the core's seeded feed sends the same
message format. **Drop price connection** (`pocketly://dev/prices?drop=1`) shows the reconnect.

## Tests and CI

- **Both cores pass one contract suite**: Jest for `core-js`, JUnit for `shared/` on the JVM, and
  Kotlin/Native tests on the iOS simulator. The app has its own Jest tests for every flow,
  including screen readers, text scaling, themes and the store build.
- **Coverage**, enforced in CI (measured 2026-12-07): `shared/` `domain/` 98.2% of lines (target 90%), all of `shared/`
  95.2% (target 70%), `core-js` 94.1%, the app 88.3%.
- **On every pull request**, with no path filters ([`ci.yml`](.github/workflows/ci.yml),
  [`ios.yml`](.github/workflows/ios.yml), [`e2e-android.yml`](.github/workflows/e2e-android.yml)):
  lint with no warnings, typecheck, the SQL drift check, both test suites with coverage, Android
  release and store builds of both flavors checked for leftover benchmark or developer code, iOS
  Release simulator builds of both cores, and four Maestro flows on an Android emulator
  (onboarding, offline Home, a transfer, a failed transfer and its retry; kmpCore on pull requests,
  both builds on `main`). Dependency changes are audited, the lockfile is linted, and actions are
  pinned by SHA.

## iOS status

Checked in the iOS Simulator (iPhone 16 Pro, iOS 18.6) on kmpCore, in Debug: onboarding, the PIN
lock, Send, Top-Up, QR Pay (through the developer link), My QR, notifications, Invest on simulated
prices, the app-switcher cover, the camera permission text, the Keychain classes, light mode and
large text. The Release build ran onboarding, unlock, Send, Invest and the Pay screen. There's no iPhone, so these were **never tested on
iOS**: scanning a code with the camera, My QR's brightness, Face ID (the simulator has no Secure
Enclave), the screen-recording cover (`UIScreen.isCaptured` never turns on in the simulator) and
live Binance prices. Slices 6–8 ran on kmpCore only. iOS has no benchmark launch arguments, so
every benchmark is Android. Details: [docs/ios-status.md](docs/ios-status.md).

## Limitations

The [audit](docs/requirements-audit.md) leaves six requirements Partial or Missing, and these are
the six:

- **NFR-PERF-02, unlock to Home under 500 ms: not met by kmpCore's PIN path.** kmpCore takes 777 ms
  from the last digit to Home drawn, against 394 ms in jsCore (median of 10 cold starts). Biometric
  unlock meets it in both builds, timed after the system prompt: 149 and 136 ms from the core
  accepting the signed challenge to Home drawn (the prompt and the signing aren't counted). Almost all of the PIN gap is checking the
  PIN (639 vs 226 ms): PBKDF2-HMAC-SHA256 at 600,000 iterations, in javax.crypto for kmpCore and
  in OpenSSL (react-native-quick-crypto) for jsCore. That's a library effect, not KMP. The
  iterations weren't lowered to pass; a faster PBKDF2 for kmpCore is future work.
- **NFR-PERF-03, scrolling at 60 fps: not measured against 60 fps.** BM-02 averages 46.9 fps,
  because each `adb` fling is a separate call (Maestro's driver hangs on the test phone). Janky
  frames are 0.6–0.8%, with no difference between the builds, which is what the control needed.
- **NFR-PERF-05, the price stream: "JS frame drops" weren't measured as such.** Flashlight has no
  JS frame rate on Android. The batching holds (4 batches a second over 10 markets) and the UI
  thread ran at 54.7–55.9 fps at 200 messages a second. The JS thread was measured by its CPU, a
  lag probe and tap delay instead.
- **NFR-SEC-03, screenshots and recording blocked on sensitive screens:** done on Android
  (`FLAG_SECURE` on the PIN and OTP screens). The iOS screen-recording cover is built but untested: `UIScreen.isCaptured`
  never turns on in the simulator.
- **NFR-A11Y-03:** text contrast is tested in both themes, but the non-text contrast of borders and
  input outlines (WCAG 1.4.11, 3:1) was never checked.
- **FR-SYNC-01, queuing transfers made offline (P2): not built**, and out of scope. Transfers are
  blocked offline with a clear message.

Other limits:

- **iOS hardware:** with no iPhone, camera scanning, My QR's brightness and Face ID were never
  tested on iOS. Their requirements are Done on Android; see [iOS status](#ios-status).
- **The benchmarks:** one mid-range phone (the low-end one was dropped from the plan; differences
  there could go either way, and weren't measured), Android only, and an in-process fake backend
  instead of a network. H7 is still open. Every number is pinned to `67a9c71`: M5's later changes
  weren't re-measured. The report's [Limitations](docs/performance-report.md#limitations) list
  the rest.

## Repository layout

```
apps/mobile/              React Native 0.87 app (Android flavors jsCore and kmpCore)
packages/core-contract/   Core interface, shared types, contract tests, parity fixtures
packages/core-js/         TypeScript core
packages/core-kmp/        Nitro spec, Kotlin and Swift adapters, TS wrapper
packages/core-*-bench/    Benchmark-only code for each core (perf builds only)
packages/native-*/        Small native modules both builds share (preferences, brightness, secure screen, build info)
shared/                   Kotlin Multiplatform core: domain/ data/ sync/ security/ bridge/
benchmarks/               fixtures, scripts, Maestro flows, results of every session
docs/                     product, requirements, benchmarking plan, architecture, ADRs, report
```
