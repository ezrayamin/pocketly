# Session 2026-11-20_diag-06: BM-09 profile set-up (not a measurement)

How BM-09's baseline profiles were made and checked before any BM-09 session (ADR-0022;
benchmarking.md §6, BM-09 note). Nothing here measures startup time or decides H7.

Device: vivo V2538, Android 16 (SDK 36), over USB. Not restarted for this work, no airplane mode:
none of it is a timed comparison.

## 1. `BaselineProfileRule` hangs (`hang-check/`)

`benchmarks/macrobenchmark` `BaselineProfileGenerator` (benchmark-macro-junit4 1.5.0), against
the non-minified kmpCore perf APK, `-e androidx.benchmark.enabledRules BaselineProfile`. The test
started at 00:16:30 (device time), logged UiDevice creation and a frame-stats dump at 00:16:33,
and made no progress after that; Pocketly never launched. The host's `timeout 600` ended it
(`host.txt`: exit 124 after 600 s), and the on-device test was force-stopped. No shell command was
still running on the device; Java stacks need root (`debuggerd -j`: "root is required"), so where
it waits isn't known. Same picture as Macrobenchmark on this ROM (benchmarking.md §5).

## 2. Recording (`recording/`)

`bm-09-profile.sh`, non-minified perf APKs (`-PperfNoMinify`), 10 cold starts per build.

- **First recording, discarded** (`discarded-v1/`; fresh install, profileinstaller's `SKIP_FILE`,
  save 2 s after Fully drawn): kmpCore 10,388 methods, jsCore 8,555, each with exactly 911 `HSP`
  + 1 `HP` method rules and 200 class rules. 894 of the hot rules match androidx's library
  profile: Android 16 seeds the reference profile from the APK's embedded profile at install
  (`pm art dump`: `[status=speed-profile] [reason=install]`), and `SKIP_FILE` doesn't stop it.
  ART's own recording had no hot methods and no classes.
- **Kept recording** (the script now strips `assets/dexopt` from a copy of the APK, re-signs it
  with the debug key, checks the reference profile is empty before the first launch, and saves
  8 s after Fully drawn): kmpCore 9,411 methods (8 hot), jsCore 7,568 (9 hot), no class rules,
  reference profile empty before (`referenceMethodsBefore: 0`). Waiting past ART's ~5 s startup
  save didn't add hot flags or classes: this ROM's profile saver marks startup code `S`, not `H`.
  Committed as recorded: `apps/mobile/android/app/src/<flavor>/baselineProfiles/baseline-prof.txt`.

kmpCore's file by package (method rules): React Native 2,412, the Kotlin core
(`com/pocketly/shared`) 743, react-native-screens 682, react-native-svg 451, Fresco 416,
androidx.fragment 377 (react-native-screens runs on fragments), Nitro 216, Hermes 117, Koin 115,
SQLDelight 110. jsCore's has the same React Native side (2,420) and none of the Kotlin core.

## 3. Does `speed-profile` compile startup-flagged methods? (`mechanism/`)

ART compiling only hot methods would make a recording with startup flags almost useless. Checked
on kmpCore's minified perf APK with simpleperf (cpu-clock 4 kHz, 4 s from just before `am start`,
all of the app's threads, two cold starts each), against three profiles: A as recorded (shipped),
B the same methods all marked hot plus a class rule per owning class, C androidx's rules only
(the APKs before ADR-0022). Scripts as run and their output are in `mechanism/`.

| Variant | Samples | Interpreter (`libart.so`) | App code compiled (`base.odex`) |
|---|---:|---:|---:|
| A, `verify` | 2,379–2,430 | 32.6–33.6% | 0.0% |
| C, `speed-profile` | 2,452–2,501 | 34.7–35.8% | 0.2% |
| A, `speed-profile` | 1,854–2,000 | 20.0–22.1% | 3.8% |
| B, `speed-profile` | 1,736–1,846 | 17.0–18.4% | 3.6–4.4% |

So startup-flagged methods are compiled. The libraries' rules alone do almost nothing for this
app, and marking everything hot adds little (within two starts' spread). Decision: ship A, as
recorded. dex2oat time (`dumpsys package` "Compiler stats"): verify 243 ms, A 597 ms, B 580 ms;
`.oat mmap` showed no private pages in any variant, so meminfo can't see the app's odex here.

## 4. The session APKs (`bm-09-where/`)

The minified perf APKs built for BM-09's sessions (jsCore `2ac9c520…`, kmpCore `c3929eb9…`):
4,098 and 4,876 method rules after R8 (`assets/dexopt/baseline.prof` 5.8 KB and 6.6 KB).
`bm-01-startup.sh` smoke, one round per mode (not kept): `INSTALL_PROFILE` = 1, filter
`speed-profile`, reference profile 4,098 / 4,876 methods = 100% of the APK's rules; `verify` blocks
read `verify`; filters unchanged at the end. `bm-09-where.sh`, two cold starts each:

| Build | Compilation | Interpreter | `base.odex` | Samples |
|---|---|---:|---:|---:|
| jsCore | verify | 32.0–32.3% | 0.0% | 2,215–2,393 |
| jsCore | speed-profile | 18.4–18.6% | 4.0% | 1,956–2,022 |
| kmpCore | verify | 33.0–33.4% | 0.0% | 2,272–2,431 |
| kmpCore | speed-profile | 18.4% | 4.0–4.2% | 1,914–1,945 |

This ran after H7's rule was drafted and before it was committed. It doesn't change the rule,
which is about startup time, measured in the sessions. The sample counts are CPU time in a
fixed window, not startup time.
