# ADR-0022: Each build ships its own baseline profile, recorded on the device over adb

**Status:** Accepted · 2026-11-20 · Amended 2026-12-11 (§6: the journey includes the PIN unlock) · Builds on ADR-0009 (two flavors), benchmarking.md §5 (platform startup logs) · Method: benchmarking.md §6, "BM-09"

## Context

BM-09 measures H7 ("a Baseline Profile improves kmpCore startup more than it improves jsCore"):
BM-01's cold start, compiled `speed-profile` from the APK's baseline profile. Before this ADR the
app had no profile of its own, and BM-09 could not have measured what it claims:

- **The APKs' profile held only androidx's rules.** AGP merges the `baseline-prof.txt` files that
  libraries ship in their AARs. Here that is 1,342 rules, mostly androidx.fragment and
  androidx.appcompat (widgets, fragment manager), code React Native's startup barely touches.
  React Native, Hermes' Java side, Nitro and the whole Kotlin core had no rules.
- **profileinstaller couldn't install anything on the test phone.** androidx pulls in
  profileinstaller 1.3.1, whose `DeviceProfileWriter.desiredVersion()` returns `null` above SDK 34.
  On the vivo V2538 (Android 16, SDK 36), the `INSTALL_PROFILE` broadcast that
  `bm-01-startup.sh … baselineProfile` sent answers "unsupported ART version". The runner ignored
  the answer. (Corrected 2026-11-21: this said `speed-profile` would have compiled from an empty
  profile. Android 16 seeds the reference profile from the APK's embedded profile at install, so
  it would have compiled androidx's rules, which barely change startup; `2026-11-20_diag-06` §2
  and §3, variant C. Still a BM-01 rerun under another name, in effect.)
- **Macrobenchmark hangs on this ROM** (benchmarking.md §5, change of 2026-10-03), and the
  usual generator, `BaselineProfileRule`, is part of the same library.

## Decisions

### 1. profileinstaller 1.4.1, declared by the app

1.4.x uses the S profile format for every SDK from 31 up, with no upper limit. Declared in
`app/build.gradle` for both flavors, so neither build gets it through a different dependency.

### 2. One profile per build, recorded from its own startup

`apps/mobile/android/app/src/<jsCore|kmpCore>/baselineProfiles/baseline-prof.txt`. AGP 9.2 reads
a flavor's `baselineProfiles` folder for that flavor only (checked: a rule placed in kmpCore's
folder reached kmpCorePerf's merged profile, not jsCorePerf's). Each file covers the code its build
runs: a shared file would give jsCore rules for code it doesn't have (dropped, harmless) and,
worse, hide how much each build's own startup is covered. AGP merges it with the libraries' rules,
R8 rewrites it for the minified APK, and it ships in `release` as well as `perf`.

The journey is BM-01's: cold start → Home fully drawn, the same launch arguments
(`pocketly.skipLock=true`), 10 cold starts, each held 8 s after Fully drawn. The profile covers
what BM-09 measures, which is what a startup-oriented baseline profile is for. Code that runs only
on other screens is not in it.

### 3. Recorded with `bm-09-profile.sh`, not `BaselineProfileRule`

`BaselineProfileRule` was tried first on the vivo (`benchmarks/macrobenchmark`,
`BaselineProfileGenerator`, against the non-minified kmpCore APK; `2026-11-20_diag-06`). **It
hangs like Macrobenchmark does:** 3 s in, after its first shell call, the test stopped making
progress and never launched the app; it was killed at the 10-minute cap. The generator stays in
the module for devices where it works.

The script runs over adb the steps `BaselineProfileRule` takes on Android 13+ without root, and
writes the same thing (the reference profile's human-readable dump, unedited; the rule drops only
lines starting with `[` or containing `+`, and there are none here):

1. Fresh install of a **non-minified** perf APK (`-PperfNoMinify`), so rules carry source names,
   **with its embedded profile removed** (`assets/dexopt`, re-signed with the debug key).
   Found on the first recording: Android 16 seeds the reference profile from that embedded
   profile at install, so the dump held androidx's 912 hot rules and 200 classes for code that
   never ran, and profileinstaller's `SKIP_FILE` doesn't prevent it. The script now checks the
   reference profile is empty before the first launch. That recording was discarded.
2. Compile `verify`, then 10 cold starts of the journey, each held 8 s after Fully drawn (past
   ART's own save ~5 s after launch), then `SAVE_PROFILE`.
3. Compile `speed-profile` (merges the recording into the reference profile) and dump it.

**What ART records on this phone:** startup methods (`S`, with `P` when they also ran later),
almost none marked hot (8 in kmpCore, 9 in jsCore) and no class rules. This ROM's profile saver
doesn't mark startup code hot. Rewriting the flags was considered (every method `H`, a class rule
per owning class) and **not done**, because the check below showed it isn't needed: on Android 16,
`speed-profile` compiles the startup-flagged methods. The files ship as recorded: kmpCore 9,411
methods, jsCore 7,568.

**Check that the profile is applied** (`2026-11-20_diag-06`; simpleperf, one cold start sampled
at 4 kHz over 4 s, two per variant, kmpCore's minified perf APK):

| Variant | Samples | Interpreter (`libart.so`) | App code compiled (`base.odex`) |
|---|---:|---:|---:|
| `verify` | 2,379–2,430 | 32.6–33.6% | 0.0% |
| `speed-profile`, androidx's rules only (the APKs before this ADR) | 2,452–2,501 | 34.7–35.8% | 0.2% |
| `speed-profile`, the recorded profile (shipped) | 1,854–2,000 | 20.0–22.1% | 3.8% |
| `speed-profile`, the recorded profile with every rule hot and class rules | 1,736–1,846 | 17.0–18.4% | 3.6–4.4% |

The libraries' rules alone compile almost nothing React Native's startup uses. The recorded
profile moves about a third of the interpreter's work into compiled code. Marking everything hot
adds a little more, inside the spread of two starts. These are CPU samples, not startup times:
BM-09 measures those. `bm-09-where.sh` repeats the check for both builds on the session APKs.

### 4. BM-09 checks that the profile is there and applied, or it stops

`bm-01-startup.sh … baselineProfile` requires the `INSTALL_PROFILE` broadcast to answer 1
(installed), the compiler filter to read `speed-profile` afterwards (`pm art dump`), and the
reference profile to hold at least 90% of the method rules AGP compiled into the APK. BM-01 blocks
require `verify`. Both check at the end that background dexopt hasn't recompiled the app.

### 5. A third session for §4.3's CV rule, not for H7 (added 2026-11-20, after session 2)

Session 2's BM-09 block had jsCore CVs over 10%. In both sessions, the first block after the
restart was slow for about 8 rounds. §4.3 says to fix the environment and rerun. Session 3 waits
until the phone has been up 10 minutes and runs an uncounted settle block first. It replaces
session 2 only for whether the profile helps each build. H7 stays "not confirmed (open)": session 1
was inconclusive, so no third session can change it, and session 3's Δgain is description. If
session 3 is noisy too, there is no fourth. The rule is in benchmarking.md §6 ("Session 3"). The
cost: this gives the per-build gains a second chance after a session that weakened them; all three
sessions are reported.

## Consequences

- Release APKs carry the profile (`assets/dexopt/baseline.prof`, a few KB more per build; BM-08's
  next run includes it). A Play install compiles from it at install time. A sideloaded one gets it
  from profileinstaller on first launch and compiles at the next background dexopt.
- The profiles are recorded on one phone from one journey. When startup code changes, rerun
  `bm-09-profile.sh` for both builds, or the profile slowly stops covering startup (rules for
  removed code are dropped; new code has none).
- BM-09 compares the same APKs under two compilations, so it measures the profile, not the
  dependency change. BM-01 sessions from before this ADR ran without profileinstaller 1.4.1.

## 6. Amendment (2026-12-11, M5 Phase 4): the journey unlocks with the PIN

**Why.** Startup code changed after `67a9c71`: the themed splash and launch screen (ADR-0023),
text scaling (ADR-0024), the lock screen's biometric icon, dev links listened for from app start,
and the app icon. The consequence above applies: re-record both builds. Also, the journey in §2
started with `pocketly.skipLock=true`, so neither profile covered the lock screen. A release
install always cold-starts into the lock screen (BM-01-lock measures it), and NFR-PERF-02
measures unlock → Home.

**The journey now** (`bm-09-profile.sh`, both builds alike):

1. Before recording, onboard through the app's own screens (phone, OTP, the PIN twice, biometrics
   skipped) and read the lock screen's keypad positions. Then clear the app's profiles
   (`pm art clear-app-profiles`) and check the reference profile is empty, as before.
2. 10 cold starts of BM-01's journey to Home, as in §2.
3. 10 cold starts to the lock screen, the PIN typed by adb taps, to Home with its balance on screen.
   Each is held 8 s, then `SAVE_PROFILE`. Home is confirmed only after the save, and the process
   is killed right after, so the check's accessibility dump never reaches a saved profile.

This covers the lock screen's startup code, the PIN hash (PBKDF2 in each core) and the path from
unlock to Home. That is legitimate, not tuning to a measurement: the shipped release APKs carry
the same profile, so a real user's first unlock runs the same compiled code. NFR-PERF-02 is
measured on these profiles.

**What doesn't change.** The published numbers stay pinned to `67a9c71` and its profiles (the
performance report's status line). BM-01, BM-01-lock and BM-09 aren't rerun, and no number in the
report comes from the new profiles. Recorded on `chore/baseline-profiles`; the counts are in
"Re-recorded" below.

### Re-recorded (2026-12-11)

Session `2026-12-11_diag-01` (NOTES there; the profile-applied check is in its
`bm-09-where/`). The reference profile was empty before each journey, and all 20 cold starts per
build reached their screen.

| Build | Methods (before → now) | Hot | Classes |
|---|---:|---:|---:|
| kmpCore | 9,411 → 9,901 | 10 | 0 |
| jsCore | 7,568 → 8,413 | 19 | 0 |

kmpCore now has rules for `verifyPin` and its PBKDF2 (none before). jsCore's PIN hash runs in
react-native-quick-crypto's C++ and its check in JS, so its lock path adds secure-storage and
biometric-check rules instead.
