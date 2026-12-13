# Pocketly

A portfolio e-wallet built to answer one question with data: **does moving business logic from
JS into Kotlin Multiplatform make a React Native app faster?**

The same app ships as two builds that differ only in where the core runs:

| Build | Business logic runs in | Package id |
|---|---|---|
| `jsCore` | TypeScript on the JS thread (Hermes) | `com.pocketly.js` |
| `kmpCore` | Kotlin (KMP), called through a [Nitro](https://nitro.margelo.com) HybridObject | `com.pocketly.kmp` |

> **Status: M2 in progress.** Home and History (list, filters, detail, offline) run on both
> cores, with data persisted in SQLite (ADR-0009), on Android and iOS. Startup and size have
> interim results; the other benchmarks are next.

## Repository layout

```
apps/mobile/              React Native 0.87 app (flavors: jsCore, kmpCore)
packages/core-contract/   Core interface, shared types, contract tests, parity fixtures
packages/core-js/         TypeScript core
packages/core-kmp/        Nitro spec + Kotlin/Swift adapters + TS wrapper
shared/                   Kotlin Multiplatform core: domain/ data/ sync/ security/ bridge/
benchmarks/               fixtures, scripts, maestro, macrobenchmark, results
docs/                     product, requirements, benchmarking plan, architecture, ADRs, report
```

**Specs:** [product](docs/product.md) · [requirements](docs/requirements.md) · [benchmarking plan](docs/benchmarking.md)

Start with [docs/architecture.md](docs/architecture.md), then read the ADRs:
[0001 two cores](docs/adr/0001-one-contract-two-cores.md) ·
[0002 Nitro](docs/adr/0002-nitro-modules-bridge.md) ·
[0003 linking](docs/adr/0003-linking-and-build-selection.md) ·
[0004 parity](docs/adr/0004-parity-rules-in-practice.md) ·
[0005 where state lives](docs/adr/0005-where-state-lives.md) ·
[0006 time zones & clocks](docs/adr/0006-time-zones-and-clocks.md) ·
[0007 timeouts](docs/adr/0007-timeouts-and-late-responses.md) ·
[0008 dev tools in release](docs/adr/0008-developer-tools-in-release-builds.md) ·
[0009 storage](docs/adr/0009-storage-two-databases-two-engines.md).
Temporary workarounds, and when to remove each one, are listed in [docs/workarounds.md](docs/workarounds.md).

## Prerequisites

Node ≥ 22.13, Yarn 1.22, JDK 17, Android SDK (API 36/37, NDK 27.1), Xcode 16.4+ and Ruby for iOS.

```bash
yarn install
```
```bash
cd apps/mobile && bundle install   # iOS: CocoaPods 1.15.2, pinned by Gemfile/Gemfile.lock
```

### First-time setup

Two machine-local files are git-ignored and must be created once per clone:

```bash
keytool -genkeypair -v -keystore apps/mobile/android/app/debug.keystore -storepass android -alias androiddebugkey -keypass android -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US"
```
```bash
echo 'export NODE_BINARY=$(command -v node)' > apps/mobile/ios/.xcode.env
```

The keystore signs debug *and* benchmark release builds (`app/build.gradle`). Each clone gets its
own key, so reinstall the apps if you switch machines.

## Everyday commands

| What | Command |
|---|---|
| All TS tests (core-js contract suite + app) | `yarn test` |
| Kotlin tests (incl. the same contract fixtures) | `yarn test:shared` |
| Typecheck everything | `yarn typecheck` |
| Regenerate `golden.json` after an intentional algorithm change | `yarn contract:golden` |
| Regenerate Nitro bindings after changing the spec or a contract type | `yarn nitrogen` |
| Regenerate the JS SQL after changing a `.sq` file (CI runs `sql:check`) | `yarn sql:generate` |
| Benchmark datasets | `yarn fixtures` |

### Android

```bash
# Debug: each flavor has its own Metro port, so both can run at the same time
yarn workspace @pocketly/mobile android:js     # Metro :8081 → core-js
yarn workspace @pocketly/mobile android:kmp    # Metro :8082 → core-kmp

# Release (the bundle picks the right core automatically)
cd apps/mobile/android && ./gradlew assembleJsCoreRelease assembleKmpCoreRelease

# Perf: release + benchmark launch arguments (docs/benchmarking.md §5.3)
cd apps/mobile/android && ./gradlew assembleJsCorePerf assembleKmpCorePerf
adb shell am start -W -n com.pocketly.kmp/com.pocketly.MainActivity \
  -e pocketly.tab history --ei pocketly.transactionCount 1000
```

Data persists across launches (`pocketly-server.db` + `pocketly-cache.db`). Clear the app's
storage, or use **Reset data** in the developer menu, to start over.

### iOS

iOS has no flavors. The core is chosen at `pod install` time, and both builds share the
bundle id `com.pocketly`, so only one is installed at a time:

```bash
yarn ios:framework                                         # builds shared/ → PocketlyShared.xcframework
cd apps/mobile/ios && CORE_IMPL=kmp bundle exec pod install  # kmpCore (also leaves op-sqlite out)
cd apps/mobile/ios && bundle exec pod install                # jsCore
yarn workspace @pocketly/mobile start:kmp                    # Metro :8082 for kmpCore
yarn workspace @pocketly/mobile ios --port 8082
```

A Release build bundles the core that the installed Pods link: the bundle build phase sources
`apps/mobile/scripts/ios-core-impl.sh`, which reads `Pods/Manifest.lock`, so no `CORE_IMPL` is
needed when building. A `CORE_IMPL` that disagrees with the Pods fails the build with a message
saying which `pod install` to run. Before this check, it built an app that crashed at launch with
"Base module not found".

React Native's core is built from source on iOS (`RCT_USE_PREBUILT_RNCORE=0` in the
Podfile): the prebuilt `React.xcframework` hides the C++ type info that react-native-svg's
Fabric props need, and the app fails to link against it ([workaround 2](docs/workarounds.md)).
**This makes clean iOS builds much slower:** a clean Debug build takes about 5 minutes instead
of about 1 minute on an Apple-silicon Mac. Incremental builds are unaffected, and the other
dependencies stay prebuilt.

A fresh clone needs no manual iOS steps: a clean `pod install` sets up the Debug Hermes engine,
and the build switches engines when you change configuration. Only if a Debug build fails to
link with undefined `facebook::hermes::cdp::…` symbols (Pods kept the Release engine after a
Release build followed by `pod install`) run
`echo -n Release > apps/mobile/ios/Pods/hermes-engine/.last_build_configuration` and rebuild.

A build made without the RN CLI loads JS from Metro's default port 8081. To point it at the
kmpCore Metro instead:
`xcrun simctl spawn booted defaults write com.pocketly RCT_jsLocation localhost:8082`.

### Developer menu (F11)

In every build we produce except store builds (debug, demo, benchmarks; ADR-0008, ADR-0025): **Profile → tap the app version 7 times**. It drives the fake backend
(network mode: normal / slow 2–5 s / always fail / timeout / offline, a failure-rate slider,
"Trigger incoming transfer", "Reset data"). Settings last for the app session. Both cores
implement the same controls (`setNetworkSimulation`, `simulateIncomingTransfer`) with the
same seeded failure sequence, and every backend read times out after 10 s (NFR-REL-01);
late responses are discarded (ADR-0007). An incoming transfer arrives as an in-app notification (ADR-0017).
Scriptable: `pocketly://dev/network?normalLatencyMs=300`, `pocketly://dev/reset`, `pocketly://dev/incoming`.

**Invest (F10) prices come from Binance's public market data** (`data-stream.binance.vision`,
`data-api.binance.vision`; ADR-0019), in USDT. If Binance can't be reached from your network, or
for an offline demo, turn on **Simulated prices** in the developer menu (or
`pocketly://dev/prices?source=SIMULATED`): the core's seeded feed sends the same message format.
**Drop price connection** (`pocketly://dev/prices?drop=1`) shows the reconnect with backoff, and
the offline and always-fail modes hold the connection down.

### Demo vs store build

Every build above is a **demo build**: the developer menu, the `pocketly://dev/…` links and the
OTP hint are in it. A **store build** is what would go to Google Play or the App Store: the same
app with the developer tools **left out of the JS bundle at bundle time** (not just hidden), and
the developer link scheme unregistered (ADR-0025).

| | Demo build | Store build |
|---|---|---|
| Developer menu (7 taps on the version) | yes | not in the bundle |
| `pocketly://dev/…` links | handled | not in the bundle; Android has no intent filter, iOS no `pocketly` URL type |
| OTP screen | "Demo build: the code is 123456." | no hint |
| Native switch (`pocketly_dev_tools` / `PocketlyDevTools`) | on | off |
| Benchmark code | perf builds only | none |

**The OTP is `123456` in every build.** The backend is a fake (ADR-0013), and the store build
doesn't say so on screen, so this is how you get past onboarding.

```bash
# Android: both store APKs, built into app/build-store/ (never the demo build/ folder)
cd apps/mobile/android && ./gradlew assembleJsCoreRelease assembleKmpCoreRelease -PproductionBuild
#   → app/build-store/outputs/apk/{jsCore,kmpCore}/release/*.apk
benchmarks/scripts/check-release-clean.sh store   # from the repo root; CI runs it on every PR

# iOS: a Release build with the store switch (the core follows the installed Pods, as above)
cd apps/mobile/ios && LANG=en_US.UTF-8 xcodebuild -workspace Pocketly.xcworkspace -scheme Pocketly \
  -configuration Release -sdk iphonesimulator ARCHS=arm64 POCKETLY_DEV_TOOLS=NO build
```

Store and demo Android builds of a flavor share the package id and the debug signing key, so one
installs over the other with its data. On iOS only Release builds bundle JS. A Debug build with
`POCKETLY_DEV_TOOLS=NO` loads the demo bundle from Metro, and the native switch keeps the tools shut.

## Verified so far

- Both cores pass the shared contract fixtures, including persistence, offline fallback and
  mid-scroll inserts: 615 Jest tests for `core-js` and 221 JVM tests for the KMP core (slice 7, 2026-11-01).
  The app has 100 Jest tests (Home, History, launch arguments, auth, Send, Top-Up, QR, notifications).
- Android release and perf builds of both flavors (R8 on), on a vivo V2538: same balance and
  history on both cores, data survives a restart, an offline cold start shows the replica
  with the offline banner, and History scrolls through 1,000 entries to the end.
- `jsCore`'s APK and JS bundle contain no KMP core code; `kmpCore`'s contain no op-sqlite.
  The exception is the Nitro runtime; see [ADR-0003](docs/adr/0003-linking-and-build-selection.md).
- iOS (simulator, Debug): both cores show the same seeded balance on Home, and History and
  the transaction detail work on `kmpCore`. Slice 5 (2026-10-16, iPhone 16 Pro simulator, iOS
  18.6): both cores onboard (phone, OTP, PIN in the Keychain), lock on cold start, count a wrong
  PIN, re-lock after the auto-lock timeout (jsCore), and log out ("Forgot PIN" in jsCore, Profile
  in kmpCore) leaving an empty replica with only the install id. Kotlin/Native's iOS tests
  (CommonCrypto PBKDF2 against `pin.json`) pass. **Not verified on iOS:** biometric unlock (needs
  a real iPhone: the simulator has no Secure Enclave, and both cores report biometrics
  unavailable there) and the screen-capture cover (`UIScreen.isCaptured` never turns on in the
  simulator).
- Slice 7 (2026-10-30/31, vivo V2538, release builds of both cores, identical results):
  - **Top-Up:** card and bank top-ups, a declined one, and one still processing that the status check settles.
  - **QR Pay and My QR:** static and dynamic codes, an already-paid code rescanned, a user's code opening Send, and
    My QR raising the screen brightness while it's open.
  - **Notifications:** an incoming transfer shows a banner, a bell badge and a list entry; View opens the
    transaction; opening the list clears the badge; a banner waits while the app is locked and shows after
    unlocking; a held top-up settled by the server's timer notifies, and its result screen agrees.
  - The installs were upgraded in place, so the server schema 4 → 5 and cache 1 → 2 migrations ran on the device.
  - **Not verified:** the Maestro flows for slice 7 (Maestro's driver dies on the vivo; the same checks ran with
    adb input). For slice 7 on iOS, see [iOS status](#ios-status).

## iOS status

Checked on 2026-12-04 in the iOS Simulator (iPhone 16 Pro, iOS 18.6) on `kmpCore`, with the Kotlin
framework rebuilt from `main`: the full run in a Debug build, then a shorter pass in a Release build
of the merged fixes. There is no iPhone, so anything that needs real hardware is listed under
"Not tested on iOS". The minimum is iOS 16.0, which VisionKit's scanner needs anyway.

**Works on iOS (simulator):**

- **Release build:** Hermes bytecode bundle, optimized Kotlin framework, developer menu on (the demo
  build). Checked: reinstall → onboarding (phone, demo OTP, PIN), the biometric offer, Send, relaunch
  → PIN unlock, Invest on simulated prices, and the Pay screen. Top-Up, QR Pay, My QR and
  notifications ran in the Debug build only.
- **Slices 6–8 on `kmpCore` (Debug):**
  - Send: recent recipients, review, PIN, result.
  - An incoming transfer: banner, balance, notification list, transaction detail; the badge clears.
  - Top-Up by bank transfer.
  - QR Pay through the developer link: amount, review, PIN, result.
  - My QR.
  - Invest on simulated prices: the list ticks and the asset detail opens. Buy and Sell say
    "Trading is coming soon".
- **App switcher (FR-LOCK-03):** the snapshot shows only the theme's background, in dark and in light
  mode, and with My QR open too. The app shows again when it becomes active.
- **Camera permission text (FR-QR-01):** "Pocketly uses the camera to scan payment codes." Where
  VisionKit can't scan, the Pay screen says "This device can't scan codes."
- **Keychain classes (NFR-SEC-01):** read from the simulator's Keychain database.
  - `kmpCore`'s secrets are `WhenUnlockedThisDeviceOnly` and never synced.
  - The biometric key is `WhenPasscodeSetThisDeviceOnly` and needs the currently enrolled biometrics
    (`.biometryCurrentSet`). This is from the code: the simulator can't create the key.
  - `jsCore` stores its secrets with the same class through
    `patches/react-native-sensitive-info+6.1.5.patch`. The library's own metadata-integrity key is
    `AfterFirstUnlockThisDeviceOnly`; it holds no wallet data.
- **Reinstalling (ADR-0010):** iOS keeps Keychain items when the app is deleted, and they were still
  there after deleting it. The reinstalled app started at onboarding, not at the lock screen: the
  install id kept in the replica (deleted with the app) didn't match, so the old secrets were wiped
  at first launch. The one item left was `jsCore`'s library key above, under its own service.
- **Turning on Face ID when it can't work:** the screen says "Face ID unlock couldn't be turned on.
  You can try again from Profile." (from onboarding) or "Face ID unlock couldn't be turned on right
  now." (from Profile), and the PIN keeps working.
- **Light mode and large text:** Home, Send review and Invest in light mode, and at the
  accessibility-large text size.
- **Fixed in this run:**
  - The Pay screen's header sat under the status bar when opened from the tab bar.
  - iOS showed Android wording ("fingerprint", "face"). It now says Face ID and Touch ID, and the
    review caption mentions biometrics only when they're on.
  - The biometric buttons always showed a fingerprint. They now show a face for Face ID. Android
    keeps the fingerprint: `jsCore`'s library doesn't name the sensor there, and `kmpCore` reports a
    face only on a phone whose single biometric is face and strong enough to sign. On the vivo V2538
    (fingerprint and face) `kmpCore` shows the fingerprint and says "biometrics" on the lock and Send
    PIN screens.
  - The minimum was iOS 15.1, so on iOS 15 Pay could only say that scanning needs iOS 16. That path
    never ran anywhere; the minimum is now iOS 16.

**Not tested on iOS** (needs an iPhone, or couldn't run here):

- **Scanning a code (FR-QR-01):** the simulator has no camera, and VisionKit reports that it isn't
  supported, so only the "This device can't scan codes" path ran.
- **My QR brightness (FR-QR-05):** the simulator ignores screen brightness. The code puts the previous
  brightness back when My QR closes and when the app leaves the foreground, but the effect wasn't seen.
- **Biometrics (FR-AUTH-04):**
  - Face ID can be enrolled in the simulator, but there's no Secure Enclave to create the key, so
    turning it on fails (with the message above).
  - Only the PIN path was tested, for unlocking and for approving payments. The Face ID button on the
    lock and Send PIN screens and the Face ID wording of the review caption are only covered by Jest.
- **Screen-recording cover (NFR-SEC-03):** `UIScreen.isCaptured` never turns on in the simulator.
- **Live prices:** the Binance feed couldn't connect from this machine (TLS proxy). Invest showed
  "Reconnecting…", so it was checked on simulated prices.
- **`jsCore` on iOS for slices 6–8:** only `kmpCore` ran (one core is installed at a time).

## Known issues

- **iOS has no benchmark launch arguments yet** (Android perf builds only).
- **kmpCore's PIN unlock misses NFR-PERF-02's 500 ms** on the vivo: 777 ms from the last digit to
  Home drawn, against 394 ms in jsCore (median of 10 cold starts, `2026-12-11_mid-01`). Biometric
  unlock meets it in both builds. Almost all of the gap is checking the PIN: PBKDF2-HMAC-SHA256 at
  600,000 iterations (OWASP's figure, ADR-0010). javax.crypto's PBKDF2 (BouncyCastle in Java) takes
  about 550 ms there, quick-crypto's OpenSSL about 200 ms. That's a library effect, not KMP, as with
  SQLite (ADR-0009). The iterations were not lowered to pass, and the lock screen shows a spinner
  while it checks. A faster PBKDF2 for kmpCore is future work.
