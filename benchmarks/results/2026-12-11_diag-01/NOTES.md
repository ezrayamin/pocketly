# Session 2026-12-11_diag-01: baseline profiles re-recorded (not a measurement)

M5 Phase 4. Startup code changed after `67a9c71` (themed splash, text scaling, the lock screen's
biometric icon, dev links listened for from app start, the app icon), so both builds' baseline
profiles are re-recorded, now with the lock screen and the PIN unlock in the journey (ADR-0022 §6).
Nothing here measures startup time. The published numbers (BM-01, BM-01-lock, BM-09, the final
pass) stay those of `67a9c71` and its profiles.

Device: vivo V2538, Android 16 (SDK 36), over USB. Not restarted, no airplane mode: a recording,
not a timed comparison. Font size 100%. Branch `chore/baseline-profiles` from `main` `e29992c`.

## Recording (`recording/`)

`PIN=<in-app test PIN> bm-09-profile.sh <build> <apk> recording 10 10`, non-minified perf APKs
(`-PperfNoMinify`, arm64-v8a), SHA-256 in `<build>-record.json`. For each build:

1. Fresh install with the APK's embedded profile stripped (as before).
2. Onboarding through the app's screens (phone, OTP, PIN twice, biometrics skipped), the lock
   screen's keypad read once, then `pm art clear-app-profiles`; the reference profile was empty
   before the journey (`referenceMethodsBefore: 0`).
3. 10 cold starts to Home (`pocketly.skipLock=true`), then 10 cold starts to the lock screen,
   unlocked with the PIN to Home; each held 8 s, then `SAVE_PROFILE`. All 20 reached their screen.
4. `speed-profile`, then the dump, committed unedited as each build's
   `apps/mobile/android/app/src/<build>/baselineProfiles/baseline-prof.txt`.

| Build | Methods (before → now) | Hot | Classes |
|---|---:|---:|---:|
| kmpCore | 9,411 → 9,901 | 10 | 0 |
| jsCore | 7,568 → 8,413 | 19 | 0 |

What the lock journey added, by rule names (case-insensitive substring counts, old → new):

| Build | `verifyPin` | `pbkdf` | `Unlock` | `Biometric` | `SensitiveInfo` |
|---|---:|---:|---:|---:|---:|
| kmpCore | 0 → 14 | 0 → 1 | 2 → 22 | 16 → 65 | — |
| jsCore | 0 → 0 | 0 → 0 | 0 → 0 | 6 → 44 | 20 → 247 |

jsCore hashes the PIN in JavaScript through react-native-quick-crypto's C++ (no dex code to
profile) and checks it in JS, so its lock path shows up as secure-storage reads
(react-native-sensitive-info) and the biometric availability check. kmpCore's hash and check run
in Kotlin, so they are in its profile now.

Failed attempts before the kept recording (kmpCore, nothing written): a `uiautomator` dump stopped
by hand ended the script (the dump helper now tolerates a failed dump and never reads an older
screen's dump), and `cmd package clear-app-profiles` doesn't exist on this ROM (`pm art
clear-app-profiles` does). The onboarding helpers also now wait for the PIN screens by their
titles: the OTP screen has the same keypad ids.

## Check that the profiles are applied (`bm-09-where/`)

`bm-09-where.sh benchmarks/results/2026-12-11_diag-01 2`, the minified arm64 perf APKs built
with the new profiles (`-PsplitApksByAbi`): fresh install, one warm-up launch, then 2 cold starts
(`pocketly.skipLock=true`) sampled with simpleperf (cpu-clock 4 kHz, 4 s) per build and compilation.
CPU samples, not startup times.

| Build | Compilation | Samples | Interpreter (`libart.so`) | App code compiled (`base.odex`) |
|---|---|---:|---:|---:|
| jsCore | `verify` | 2,182–2,329 | 32.3–33.8% | 0.0% |
| jsCore | `speed-profile` (new profile) | 1,738–1,827 | 18.6–20.7% | 3.9–4.1% |
| kmpCore | `verify` | 2,250–2,315 | 32.5–34.2% | 0.0% |
| kmpCore | `speed-profile` (new profile) | 1,768–1,883 | 19.4–20.8% | 3.9–4.4% |

The same picture as ADR-0022 §3's check of the first profiles (kmpCore: 20.0–22.1% interpreter,
3.8% compiled): the profiles install, compile and move about a third of the interpreter's work
into compiled code. This checks the cold start to Home; the lock path's rules are checked by name
above.
