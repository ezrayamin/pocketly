# Workarounds

Things in this repo that exist only to get around a bug or a device limitation. Each one has a
trigger for removing it and a way to check. Review this list when upgrading React Native,
react-native-svg, Nitro, Xcode, CocoaPods, the CI images or the test device.

| # | Workaround | Where | Remove when |
|---|---|---|---|
| 1 | `androidx.collection` forced to 1.4.4 | `apps/mobile/android/app/build.gradle` | React Native ≥ 0.88 |
| 2 | iOS: React Native's core built from source | `apps/mobile/ios/Podfile` (`RCT_USE_PREBUILT_RNCORE=0`) | The prebuilt core exposes the symbols react-native-svg needs |
| 3 | BM-01: `am start` + platform startup logs instead of Macrobenchmark (vivo) | `benchmarks/scripts/bm-01-startup.sh` | Macrobenchmark stops hanging on this ROM |
| 4 | BM-02: `adb` swipes instead of Maestro (vivo) | `benchmarks/scripts/bm-02-scroll.sh` | Maestro's driver works on this device |
| 5 | Nitro `resetData(DatasetSeed, Transaction[])` instead of `resetData(DatasetConfig)` | `packages/core-kmp/src/specs/PocketlyCore.nitro.ts`, `src/index.ts` | Swift's C++ interop handles an optional array of structs inside a struct |
| 6 | react-native-sensitive-info patched: iOS `WhenUnlockedThisDeviceOnly`, Android `commit()` | `patches/react-native-sensitive-info+6.1.5.patch`, applied by `scripts/apply-patches.js` (root `postinstall`) | The library offers both itself (an accessibility option for unprompted items, synchronous writes) |
| 7 | @sbaiahmed1/react-native-biometrics patched: Android `KEY_INVALIDATED` error code | `patches/@sbaiahmed1+react-native-biometrics+0.16.1.patch`, applied by `scripts/apply-patches.js` | The library reports `KeyPermanentlyInvalidatedException` with its own code |
| 8 | Baseline profiles recorded over adb (`bm-09-profile.sh`) instead of `BaselineProfileRule` (vivo) | `benchmarks/scripts/bm-09-profile.sh`; ADR-0022 §3 | `BaselineProfileRule` runs to the end on this ROM (same cause as #3) |
| 9 | BM-07 and NFR-PERF-02 marks rendered in an accessibility element and read with `uiautomator`, not logged | `apps/mobile/src/bench/flowMarks.tsx` | The test device stops rate-limiting app logs, or the runs move to a device that doesn't |
| 10 | CI emulator: error and ANR dialogs hidden and closed before the flows | `apps/mobile/e2e/run-ci.sh` | Three `main` runs in a row with those lines removed show no "not responding" dialog over the app |
| 11 | iOS simulator builds from the command line pass `ARCHS=arm64` | `.github/workflows/ios.yml`; README, iOS | `shared/` builds an `iosX64` target too, or the project states it doesn't support Intel simulators |
| 12 | After `pod install`, restore `PrivacyInfo.xcprivacy` (and, after a jsCore install, `Podfile.lock`) | README, iOS (a manual step, no code) | `pod install` leaves `PrivacyInfo.xcprivacy` unchanged, and each core has a committed lockfile |
| 13 | jsCore's iOS CI job runs a plain `pod install` (no `--deployment`) | `.github/workflows/ios.yml` | A lockfile is committed per core (or one resolves both), so both jobs can use `--deployment` |
| 14 | Jest suites that unlock or confirm with the PIN raise the timeout to 20 s | `apps/mobile/__tests__/{Auth,Notifications,Qr,Send,TopUp}.test.tsx` | The app's tests stop running the real PBKDF2 (600,000 iterations), e.g. with a test-only hasher behind the core's contract |

## 1. `androidx.collection` 1.4.4 (Android, both builds)

**Why.** React Native 0.87 keeps the native view registry in a `MutableIntObjectMap`.
`androidx.collection` 1.4.0–1.4.2 can corrupt it ([Google bug 352560465](https://issuetracker.google.com/issues/352560465)),
and the app resolved 1.4.2 through other AndroidX libraries. Views went missing ("Unable to find
viewState for tag N") and fast list scrolling crashed with "Unable to find parentView". Found by
BM-02; see [reactwg/react-native-releases#1426](https://github.com/reactwg/react-native-releases/issues/1426).

**Check before removing.** After the React Native upgrade, delete the override and run
`./gradlew :app:dependencyInsight --configuration jsCorePerfRuntimeClasspath --dependency androidx.collection:collection`:
it must resolve ≥ 1.4.3. Then run one `benchmarks/scripts/bm-02-scroll.sh <package>` iteration per
build and count `MissingViewState` lines in `adb logcat`: expect 0.

## 2. iOS: React Native core from source

**Why.** React Native 0.87 links a prebuilt `React.xcframework` by default. It's a dynamic
library that keeps React's C++ type info private (`typeinfo`/`vtable for facebook::react::Props`
and others). react-native-svg's Fabric props inherit from those classes, so the app fails to link
(23 undefined symbols from `libRNSVG.a`). react-native-svg 15.15.5 was the latest release when
this was added.

**Cost.** Clean iOS builds compile React Native too: a clean Debug build on this Mac takes about
5 minutes instead of about 1 minute (see README, iOS). Third-party dependencies stay prebuilt.

**Check before removing.** Delete the `ENV['RCT_USE_PREBUILT_RNCORE'] = '0'` line, run
`bundle exec pod install`, and build. It's fixed when the link succeeds; then also run the app.

## 3. BM-01 without Macrobenchmark (vivo V2538)

**Why.** On this phone (Android 16), Macrobenchmark 1.4.1 and 1.5.0 hang after measuring, in a
`cmd package dump` call that returns about 1 MB on this ROM. The test process is killed with an
empty results file, and time to full display is never recorded. BM-01 and BM-09 measure cold
starts with `am start -W` and ActivityTaskManager's `Displayed` / `Fully drawn` log lines instead
(the definitions Android vitals uses). See [benchmarking.md](benchmarking.md) §5.

**Check before removing.** Run the `benchmarks/macrobenchmark` module against both flavors on the
device. It's fixed when it finishes and writes results with `timeToFullDisplayMs`.

## 4. BM-02 without Maestro (vivo V2538)

**Why.** Maestro 2.11's on-device driver hangs (120 s timeouts) or fails on the view-hierarchy
call on this phone, while `adb shell uiautomator dump` of the same screen takes about 3 s. BM-02
drives the flings with `adb shell input swipe` and reads the screen with `uiautomator` only
outside the measured window. The Maestro flow `benchmarks/maestro/bm-02-scroll.yaml` stays for
other devices. See [benchmarking.md](benchmarking.md) §5.

**Check before removing.** With the app idle on History, run `maestro hierarchy` three times; each
should return within a few seconds. Then run `maestro test -e APP_ID=com.pocketly.kmp
benchmarks/maestro/bm-02-scroll.yaml` to the end. Note that the two drivers make different
gestures, so frame rates from a Maestro run aren't comparable with earlier `adb` runs.

## 5. Nitro: `resetData(DatasetSeed, Transaction[])`

**Why.** With `extraTransactions?: Transaction[]` inside the bridged `DatasetConfig` struct,
Nitrogen generates `std::optional<std::vector<Transaction>>`, and Swift's C++ interop (Xcode 16.4,
Swift 6.1) then loses the `std::vector<Transaction>` collection conformance everywhere, including
`TransactionPage.items`. The spec therefore takes `DatasetSeed` (the generated fields) and a
plain `Transaction[]`; `KmpCore.resetData` splits the config. The `Core` contract is unchanged.
See ADR-0009.

**Check before removing.** After a Nitro or Xcode upgrade, change the spec back to
`resetData(config: DatasetConfig)`, run `yarn nitrogen`, update both adapters, and build iOS. It's
fixed when the generated Swift compiles.

## 6. react-native-sensitive-info 6.1.5: two patched defaults

**Why.** jsCore's secure storage must match kmpCore's (ADR-0010 §4). Stock 6.1.5 stores items
that need no prompt (our PIN record and attempt counter) as `kSecAttrAccessibleAfterFirstUnlock`:
readable while the phone is locked, and allowed to travel in an encrypted backup to another
device. The patch makes those, and the simulator fallback, `WhenUnlockedThisDeviceOnly`. On
Android it writes with `SharedPreferences.commit()` instead of `apply()`, so the attempt counter
is on disk before the PIN is hashed (`apply()` writes in the background; killing the app at the
right moment could lose the count).

**How it's applied.** `scripts/apply-patches.js` runs after every `yarn install` and applies
`patches/<package>+<version>.patch` with the system `patch`. It skips a patch that's already in,
and fails the install if the installed version differs from the file name.

**Check before removing.** On a library upgrade, read the new version's
`ios/Internal/Security/AccessControlResolver.swift` (the `.none` policy's `accessible`) and
`android/.../internal/storage/SecureStorage.kt` (`apply` vs `commit`). Drop each change once the
library does the same, delete the patch, and re-check ADR-0010 §4.

## 7. @sbaiahmed1/react-native-biometrics 0.16.1: a code for invalidated keys

**Why.** ADR-0012 routes every permanent loss of the biometric key (biometrics enrolled or
removed, screen lock removed) to "biometrics off, PIN, offer again", and treats everything else
as temporary. On Android, 0.16.1 reports `KeyPermanentlyInvalidatedException` (thrown by
`initSign`) as a generic `SIGNATURE_CREATION_FAILED`, indistinguishable from other failures. The
patch gives it the code `KEY_INVALIDATED` (in `verifyKeySignature`'s outer catch).

**Check before removing.** On a library upgrade, look at `ReactNativeBiometricsSharedImpl.kt`'s
`verifyKeySignature` error handling. Drop the patch once a permanently invalidated key gets its
own code, and update `INVALIDATED` in `packages/core-js/src/security/rnBiometricsSigner.ts`.

## 8. Baseline profiles without `BaselineProfileRule` (vivo V2538)

**Why.** `BaselineProfileRule` is part of the Macrobenchmark library and hangs on this ROM the same
way (#3): in `2026-11-20_diag-06` it stopped after its first shell call and never launched the
app. `bm-09-profile.sh` runs the same steps over adb (clear the profiles, run the journey, ask the
app to save its profile, dump it) and was re-run on 2026-12-11 with the PIN unlock in the journey
(ADR-0022 §6).

**Check before removing.** Run `BaselineProfileGenerator` in `benchmarks/macrobenchmark` against
the kmpCore perf APK. It's fixed when it finishes and writes a profile. Then compare its method
count with the committed `baseline-prof.txt`: a large gap means the journeys differ, so record
both builds with the new tool before replacing either profile.

## 9. Marks on screen, not in the log (vivo V2538)

**Why.** This phone rate-limits app logs (`persist.log.ratelimit`) and dropped BM-07's
`console.log` marks. The bench build renders the marks as text in an accessibility element, and
the runner reads them with `uiautomator dump` once the measured part is over, so reading them
costs nothing inside the measurement. NFR-PERF-02's unlock marks use the same element. Store and
demo builds have none of it: `@pocketly/bench-app` resolves to `disabled.ts` outside perf builds.

**Check before removing.** On the device, `adb shell getprop persist.log.ratelimit` and a burst
of 200 `console.log` lines from a perf build, read with `adb logcat -d`. It's fixed when all 200
arrive. Then switch the runners to `logcat` and remove the text element.

## 10. CI emulator: error and ANR dialogs

**Why.** A CI emulator is slow right after boot. While the APK installs and compiles, the
launcher can go "not responding", and its dialog covered the app and failed the Maestro flows (M5
Phase 3). `run-ci.sh` waits for the boot, sets `hide_error_dialogs` on that throwaway emulator
only, and closes open dialogs after the install.

**Check before removing.** After an emulator image or runner change, remove the
`hide_error_dialogs` and `close_dialogs` lines on a branch and run the E2E job three times. Keep
them if any run shows a dialog over the app in its failure screenshot.

## 11. `ARCHS=arm64` for iOS simulator builds

**Why.** `shared/` builds `iosArm64` and `iosSimulatorArm64` only. A build for the generic iOS
simulator destination asks for arm64 and x86_64, CocoaPods finds no x86_64 slice of
`PocketlyShared`, and the kmpCore build fails with "no such module PocketlyShared". The CI runners
and our Macs are Apple silicon.

**Check before removing.** Not needed while Intel simulators are unsupported. If they become
supported, add `iosX64()` to `shared/`, rebuild the framework, and build the generic simulator
destination without `ARCHS`.

## 12. Restoring `PrivacyInfo.xcprivacy` after `pod install`

**Why.** `pod install` (React Native's post-install step) rewrites the app's tracked
`PrivacyInfo.xcprivacy` with the reasons its pods declare, and only kmpCore's `Podfile.lock` is committed (see #13), so a jsCore install rewrites
that too. Neither change belongs in a commit. Restore both with `git checkout --` after
`pod install`.

**Check before removing.** After a CocoaPods upgrade, run `pod install` for each core and then
`git status apps/mobile/ios`. It's fixed when neither file has changed.

## 13. jsCore's iOS CI job without `--deployment`

**Why.** The two cores resolve different pods (kmpCore leaves op-sqlite out, jsCore leaves
`PocketlyShared` out), and the committed `Podfile.lock` is kmpCore's. `--deployment` fails when the
lockfile doesn't match, so the jsCore job runs a plain `pod install` (chosen in M5 Phase 3). Its
pods can drift from what a local build resolves.

**Check before removing.** Commit a second lockfile for jsCore (or make one Podfile resolve both
cores), point the job at it, and run it with `--deployment`. It's fixed when both jobs pass.

## 14. 20 s Jest timeouts in the app's flow tests

**Why.** These suites run the real jsCore, so each PIN entry hashes 600,000 PBKDF2 iterations
(FR-AUTH-05, ADR-0010) on the libuv pool. With coverage on, a loaded machine went over Jest's 5 s default
(M5 Phase 3). The iteration count stays: it's a security requirement, not a test setting.

**Check before removing.** Only with a test-only hasher behind the core's contract (and a
contract test that the real one uses 600,000 iterations). Then remove each `jest.setTimeout`
and run `yarn test --coverage` twice under load.

## Not a workaround: the Hermes engine swap (local only)

During the iOS fix, a Debug build failed on undefined `facebook::hermes::cdp::…` symbols because
`Pods/` held the Release Hermes engine from an earlier Release build, without the marker file that
tells the build which engine is installed. That was local state in a git-ignored folder, fixed
locally. A fresh clone with a clean `pod install` doesn't need it; see README, iOS, for the
recovery step if it happens again.
