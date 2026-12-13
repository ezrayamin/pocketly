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

**Where kmpCore's PIN time goes.** The verify step (`unlock-start` → `pin-verified`) has a
median of 639 ms in kmpCore and 226 ms in jsCore; the table in `summary.md` has the Home step
too. The step checks the PIN with PBKDF2-HMAC-SHA256 at 600,000 iterations (FR-AUTH-05,
ADR-0010). BM-11 timed the same core call, `verifyPin` (554 / 201 ms), in another session on
another build (2026-10-12, in-app harness). It accounts for most of the step; the remaining
~85 / ~25 ms wasn't split. The gap is the PBKDF2 library, as in ADR-0010: kmpCore uses
javax.crypto (BouncyCastle in Java on ART), jsCore quick-crypto (OpenSSL in C). The iteration
count was not lowered to pass.

While the PIN is checked, the screen doesn't look frozen: the dots give way to a spinner
(`pin-busy`), "Checking…" shows under them, the keypad is disabled, and TalkBack hears "Checking
your PIN" (`UnlockScreen.tsx`, `PinPad.tsx`; `Auth.test.tsx` waits on `pin-busy`). This was read
from the code and tests, not captured on the phone during the rounds.

**Biometric.** The rule times `biometric-verified` → `home-drawn`. `biometric-verified` is
marked when `core.unlockWithBiometrics` returns UNLOCKED, and in both cores that call does all of
the following before it returns:
1. Read the stored public key.
2. Show the system prompt.
3. Sign the challenge in the Keystore, which is the app's work.
4. Check the signature in the core (P-256).
5. Read the PIN lockout state.

So the rule leaves out the app's own signing, signature check and storage reads, not only the
person's touch. The pre-registered text named the signature among what's left out, but not the
core's signature check or the storage reads. That's **an exclusion of the rule as pre-registered**:
the verdict stands as measured. The left-out time is probably small (the lock-screen trace put
jsCore's 22 extra Keystore calls at +78 ms, ~3.5 ms each), but this session didn't measure it.

`biometric-start` → `biometric-verified`, mostly the time a person took to touch the sensor, is
in `biometric.csv`. Only 5 rounds per build were run, so the p90 is the max.

**Scope.** Cold start to the lock screen, then one unlock. Unlocking after the app re-locked in
the background (Home already mounted) was **not measured**.
- kmpCore's verify step alone (639 ms) is over 500 ms, and verifying runs the same hash whether
  or not Home is mounted. So the miss very likely holds after a re-lock too.
- jsCore passed in the worst case, so it very likely passes there as well.

Both remain unmeasured.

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
