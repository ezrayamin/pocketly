# iOS status

Moved here from the README in M5 Phase 5 (2026-12-14), unchanged. The README keeps a summary.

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

