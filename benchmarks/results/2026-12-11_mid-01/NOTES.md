# Session 2026-12-11_mid-01: NFR-PERF-02, unlock to Home (a requirement check)

M5 Phase 4. A requirement check, not a benchmark: no hypothesis, and nothing here changes the
report's claims, which stay pinned to `67a9c71`. The rule, the exclusions and the audit status for
a miss were written in benchmarking.md §6 ("NFR-PERF-02: unlock to Home") and committed
(`7a36836`) before any counted round. The session is named after the day the builds were prepared
(2026-12-11); the counted rounds ran on 2026-12-13.

## Result (`nfr-perf-02/summary.md`, generated)

| Path | Build | n | Measured | Median / p90 / max (ms) | Rule (< 500 ms median) |
|---|---|---:|---|---|---|
| PIN | jsCore | 10 | `unlock-start` → `home-drawn` | 394 / 407 / 415 | **met** |
| PIN | kmpCore | 10 | `unlock-start` → `home-drawn` | 777 / 792 / 795 | **not met** |
| Biometric | jsCore | 5 | `biometric-verified` → `home-drawn` | 149 / 169 / 169 | **met** |
| Biometric | kmpCore | 5 | `biometric-verified` → `home-drawn` | 136 / 148 / 148 | **met** |

**Audit status, as decided before the run:** one row not met, so NFR-PERF-02 stays **Partial**,
with these medians and the miss named: kmpCore, PIN path, the verify step.

**Where kmpCore's PIN time goes.** Verify (`unlock-start` → `pin-verified`) has a median of
639 ms in kmpCore and 226 ms in jsCore. Home (`pin-verified` → `home-drawn`) is 141 vs 166 ms. The
whole gap is in verifying the PIN. BM-11 put the hash alone at ~550 vs ~200 ms, so the 600,000
PBKDF2 iterations (NFR-SEC-01) are most of it; secure storage and the bridge are the rest. The
iteration count was not changed. kmpCore's Home step alone (141 ms) is well under 500 ms, so only
the PIN path misses.

**Biometric.** The rule times what the app does once the system says yes. The prompt itself
(`biometric-start` → `biometric-verified`: sensor, signature, and the time a person takes to
touch) was 2.7–4.0 s in counted rounds. That is reported in `biometric.csv`, not judged: it's a
person's time. Only 5 rounds per build were run, so the p90 is the max.

**Scope.** Cold start to the lock screen, then one unlock. Unlocking after the app re-locked in
the background (Home already mounted) was **not measured**. A cold start is the worst case, so
the PIN miss stands for both.

## Builds and phone

- Perf APKs (arm64-v8a) built from `bench/nfr-perf-02` at `7a36836`. No app file changed after the
  build. SHA-256 is in `nfr-perf-02/compile-<build>.json`. Profiles are those of ADR-0022 §6
  (`2026-12-11_diag-01`).
- `prepare` (2026-12-11): fresh install, onboarding through the app's screens (biometrics
  skipped), profiles cleared, `INSTALL_PROFILE` result 1, compiled `speed-profile` from the APK's
  profile. The filter was checked again after each mode's rounds: still `speed-profile` in both
  builds (also read by hand after the PIN rounds).
- vivo V2538, Android 16 (`device.json`). Before the rounds (2026-12-13, read over adb, nothing
  changed by the runner):
  - restarted by the user (uptime 91 s);
  - airplane mode on, Bluetooth off;
  - Do Not Disturb on, with pop-ups hidden (`device-info.sh`);
  - font size 100%;
  - battery 94% on AC, 33.1 °C.

  The script idled until `MIN_UPTIME_S=600`. Battery stayed at 31.1–31.6 °C, far under the 40 °C
  gate. Dark theme in both builds (system night mode, `phone.txt`).
  - `phone.txt` was written at `prepare` (airplane off then). The measured state is the list
    above.
- **Airplane mode and Home.** The app reads no connectivity (the fake backend is in-process), so
  Home should look the same. Every round, warm-up included, checked Home for the notice
  (`home-error`): none showed.
- **Biometric unlock** was off for the PIN rounds. The user turned it on in both builds' Profile
  just before the biometric rounds.

## All runs

- **Dry run (not counted).** The runner was dry-run in a scratch folder on 2026-12-11, before
  `7a36836` was committed. It found harness bugs (the probe was off-screen, and `seq 1 0` counted
  down on macOS). Its numbers were close to these: jsCore 398.8 ms, kmpCore 808.7 ms median total.
  The rule was written before it and did not change after it.
- **PIN** (`pin-warmup.csv`, `pin.csv`): 2 warm-up rounds + 10 counted rounds per build, builds
  alternating with the order flipped each round. All 24 reached Home with no notice and passed the
  foreground check. Warm-up totals were 413 / 424 ms (jsCore) and 789 / 768 ms (kmpCore).
- **Biometric, attempt 1:** stopped at its first warm-up round (jsCore). The unlock worked and
  Home was drawn, but `foreground.sh` counted the touch on the system fingerprint prompt
  (`BiometricPrompt`, window type 2009) as input to another window. That's a runner bug, not a
  phone event. Fix: `foreground.sh check` takes an optional regex of expected lines, and biometric
  rounds allow only that prompt. Nothing was counted from attempt 1 (its log: `nfr-perf-02/biometric-attempt1.log`).
- **Biometric, attempt 2** (`biometric-warmup.csv`, `biometric.csv`): 1 warm-up + 5 counted rounds
  per build. All 12 reached Home with no notice and passed the check. Warm-up `verified → drawn`
  was 147 ms (jsCore) and 138 ms (kmpCore).

Raw `uiautomator` dumps for each round are in `nfr-perf-02/raw/`.
