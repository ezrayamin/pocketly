# Requirements audit (M5, Phase 0)

**Last updated 2026-12-14** (after M5 Phase 6). **Audited:** 2026-11-22, `main` at `b355aa6` (the code the benchmarks describe is `67a9c71`; nothing
between the two changes the app). **Against:** [requirements.md](requirements.md) as of that commit.

One pass over every FR and NFR, using the code, the tests, the ADRs, the README's "Verified so far"
and the performance report. **Status:** **Done** = built, tested and checked on the vivo V2538.
**Partial** = built, but part of the acceptance criteria is unmet or unchecked. **Missing** = not built.
"iOS" means checked in the iOS Simulator (there is no iPhone). Unless a row says otherwise, iOS has
only been checked for slices 1–5 (README); everything later is Phase 2's iOS run.

**This is the current status of every requirement**, not a snapshot. The Status columns are kept
up to date as M5's phases land, and each change has its evidence in its row. The **Gap / M5**
column says what was open at the audit and the phase that closed it ("done in Phase N"), or what
is still open. Only the Definition of Done table and the lint line at the end are left as audited
at `b355aa6`, and they say so.

## Summary

| | Done | Partial | Missing |
|---|---:|---:|---:|
| Functional (FR-*, FR-FAKE-*) | 57 | 0 | 1 (FR-SYNC-01, P2) |
| Non-functional (NFR-*) | 26 | 5 | 0 |

Phase 4 changed no status: FR-DEV-01 stays Done (amended, ADR-0025) and NFR-PERF-02 stays Partial
(measured; kmpCore's PIN unlock misses 500 ms). Phase 1's rows were brought up to date on
2026-12-13: NFR-A11Y-01, -02 and -04 are Done; NFR-A11Y-03 stays Partial (borders and input
outlines not checked). Phase 5 (2026-12-14) marked NFR-ARCH-04 and NFR-MONEY-04 Done: both were
amended after the audit so the requirement says what the code does, and the code meets the new
text. Still Partial: NFR-PERF-02, -03, -05, NFR-SEC-03, NFR-A11Y-03; Missing: FR-SYNC-01.

What M5 has to close:

- **Accessibility (NFR-A11Y-01..03):** labels exist on most controls but were never checked with
  TalkBack or VoiceOver, amounts have no spoken form, `textMuted` fails WCAG AA, and nothing
  respects reduced motion. → Phase 1 (done, except the non-text contrast of borders: NFR-A11Y-03).
- **Light mode (NFR-A11Y-04):** missing; built in Phase 1 ([ADR-0023](adr/0023-light-and-dark-themes.md)): done.
- **End-to-end flows (NFR-TEST-04):** 9 Maestro flows exist but have **never run** (the driver dies
  on the vivo). Of the 4 required, onboarding and offline Home aren't written. → Phase 3 (done:
  all 4 pass on an emulator in CI).
- **CI (NFR-TEST-05):** no lint step and no iOS build. ESLint reports 1 error (`App.tsx`) and 9
  warnings, 7 of them from slice 8's Invest code. → Phase 3 (done: lint 0/0 and both iOS
  builds run on every PR).
- **Coverage (NFR-TEST-01/02):** both targets are met, but this is the first time they've been
  measured, and CI doesn't report them. → Phase 3 (done: JaCoCo in the build, CI fails under
  either target and reports the figures).
- **iOS:** slices 6–8 (transfers, top-up, QR, notifications, Invest) have only been built for the
  simulator, not run. → Phase 2 (done: run in the simulator on kmpCore, [ios-status.md](ios-status.md);
  what needs an iPhone is listed there as untested).
- **Small requirement mismatches** (the code and an ADR agree, the requirement text doesn't):
  NFR-ARCH-04, NFR-MONEY-04, NFR-PERF-04, FR-DEV-01, FR-HIST-05. → Decided below (done: all five
  amended, and all five are Done).

## Found by the audit

Checking a requirement against the code before amending its wording found a real bug, much as
benchmarking found the kmpCore feed bug (performance-report.md, "Found by benchmarking").

- **iOS crash path at the KMP bridge (NFR-MONEY-04, NFR-REL-02).** The Kotlin bridge's entry points
  declare `@Throws(CoreException::class, CancellationException::class)`, and Kotlin/Native ends the
  process when any other exception escapes into Swift. kmpCore's `InvalidTransitionException` was an
  `IllegalStateException`, so an invalid transaction state change would have closed the app on iOS.
  Android (Nitro catches any `Throwable`) and jsCore (a rejected promise) showed "Something went
  wrong". The same held for any unexpected exception: an SQLite error or a failed `require` inside
  an entry point. No public call is known to reach it (`PaymentFlow` checks state before moving),
  and iOS had never run slices 6–8, so nothing would have shown it.
  **Fixed:** `InvalidTransitionException` is a `CoreException` (`SERVER_ERROR`), and jsCore's
  `InvalidTransitionError` a `CoreError`. Every `@Throws` entry point of `PocketlyCore` runs through
  `boundary { }` (`bridge/BridgeBoundary.kt`), which turns anything else into
  `CoreException(SERVER_ERROR)`. A `CancellationException` passes through unchanged (`@Throws`
  declares it): converting it would turn a call that was cancelled on purpose into an error the
  app shows. **Tests:** both state-machine suites; `BridgeBoundaryTest` (JVM and Kotlin/Native;
  `cancellationPassesUnchanged` forces a cancellation through it); `BridgeBoundaryCoverageTest`,
  which fails if an entry point skips the boundary; and `Send.test`, which shows the error on the
  PIN screen with nothing sent, for either core's form of it.

## Decisions after the audit (2026-11-22)

What was decided after the audit (the rows below carry the current status):

| ID | Decision | Done |
|---|---|---|
| NFR-ARCH-04 | Amended: streams (prices, notifications) are Flows; everything else is coarse request/response (ADR-0002) | `requirements.md` |
| FR-HIST-05 | Amended: copy ID through the share sheet plus selectable text; no clipboard library | `requirements.md` |
| NFR-MONEY-04 | Checked first, then amended to "rejected with a typed error (`SERVER_ERROR`) in every build". The check found an iOS crash path ("Found by the audit" above), now fixed with a bridge-wide catch-all | code, tests, `requirements.md` |
| NFR-PERF-04 | Amended: animations run on the UI thread through the native driver (`useNativeDriver`), not Reanimated. Same intent, no extra dependency; transitions held 58.4 fps in BM-07 | `requirements.md` |
| FR-DEV-01 | **Amended (Phase 4).** The switch alone only hid the tools: the menu, the links and the OTP hint shipped in the store bundle, unreachable. Now store builds leave them out of the JS bundle at bundle time (`@pocketly/dev-tools`, as perf-only code is kept out of release), Android drops the `pocketly://dev` intent filter and iOS the `pocketly` URL type, and store APKs build into `app/build-store/`. `check-release-clean.sh store` checks both store APKs in CI (and `release` checks the tools are there, so the check can see them); `StoreBuild.test.tsx` checks that the menu and links stay shut. README: "Demo vs store build" (gives the OTP). ADR-0025 | code, CI, tests, `requirements.md`, README |
| NFR-A11Y-04 | Build light mode (ADR-0023) | Phase 1 (done) |
| NFR-PERF-02 | Measure once in both builds (scripted PIN unlock → Home fully drawn, and biometric). Verifying a requirement, not a benchmark claim. Report kmpCore's PIN path as not met if it isn't; no lower PBKDF2 iterations to pass | **Measured** (`2026-12-11_mid-01`, vivo, rule in benchmarking.md §6 before any counted round). Median unlock → Home: PIN jsCore 394 ms (met), **kmpCore 777 ms (not met: verifying the PIN takes 639 ms)**; biometric, from the core's yes to Home drawn (the prompt and signing excluded), jsCore 149 ms and kmpCore 136 ms (met). One row not met, so it stays Partial, as decided before the run. The 600,000 iterations (FR-AUTH-05, ADR-0010) were not lowered |
| FR-SYNC-01 | Out of M5 (P2) | |

**Order for the rest of M5.** Phase 1: tokens (both palettes, contrast-tested: done) → themed
splash, light and dark → every screen in both themes, then 200% font (balances, keypad, Invest
rows) → TalkBack, then VoiceOver: hear what amounts sound like before adding custom labels; label
the masked balance and anything that relies on color → reduced motion (price flash, success
check) and non-color cues for price changes and pending items. Phase 2: slices 6–8 on iOS
(Invest on simulated prices). Phase 3: the `App.tsx` lint error fixed with a test that a dev link
fires exactly once in both cases: opened on a cold start (once, after unlock; iOS dropped this one in
Phase 2) and opened while the app runs; then lint in CI with `--max-warnings 0`; Maestro on an Android emulator in CI (perf
builds; plus onboarding and offline Home flows); coverage in CI with the JaCoCo setup moved into
the build. Phase 4 (**done**, 2026-12-13): the store builds with the developer-menu code stripped,
their release-clean check and test, then FR-DEV-01 amended ([ADR-0025](adr/0025-store-builds-strip-developer-tools.md));
NFR-PERF-02 measured once on the vivo (PIN and biometric unlock to Home: kmpCore's PIN path not
met, so it stays Partial); the report's status line (claims pinned to `67a9c71`); baseline profiles
re-recorded with the lock screen and PIN unlock (ADR-0022 §6; the published numbers stay pinned);
the workarounds list (14 entries, each with a "remove when" and a check) and the
[ADR index](adr/README.md). Phase 5 (**done**, 2026-12-14): the README rewritten around what's
done (pitch and screenshots from the vivo and the iOS Simulator, the findings by hypothesis, a
Mermaid architecture diagram, how the benchmarking works, build steps checked from a fresh clone
on Android and iOS, and limitations with every Partial or Missing row here); the long iOS status
moved to [ios-status.md](ios-status.md); architecture.md's M2/M3-era diagram labels and sections
brought up to date; NFR-ARCH-04 and NFR-MONEY-04 marked Done (amended, and met). Phase 6 (**done**, 2026-12-14): a short silent screen recording in the README instead of a narrated
video (product.md §12): a send, History and Invest on the vivo, as a GIF above the screenshots.

## Coverage (NFR-TEST-01/02), measured 2026-11-22

| Module | Layer | Lines | Branches | Target |
|---|---|---:|---:|---|
| KMP shared (`shared/`, 235 JVM tests) | `domain/` | **98.1%** (506/516) | 81.8% | ≥ 90% → met |
| | `data/` | 98.0% | 83.2% | |
| | `sync/` | 95.2% | 83.7% | |
| | `bridge/` | 92.3% | 74.1% | |
| | `security/` | 86.3% | 80.6% | |
| | **overall** | **95.1%** (2,808/2,952) | 82.3% | ≥ 70% → met |
| TS core (`packages/core-js`, 708 tests) | `domain/` | 98.7% | 92.6% | (no target; for parity) |
| | overall | 94.1% | 87.9% | |
| App (`apps/mobile/src` without `bench/`, 125 tests) | overall | 87.5% | 79.5% | (no target) |

**How it was measured.** KMP: JaCoCo on `jvmTest`, through a Gradle init script outside the repo
(the build wasn't changed). It covers `commonMain` (and the JVM-only test drivers in `jvmMain`) as
run by the JVM tests. SQLDelight's generated code is excluded. `androidMain`/`iosMain` actuals
(Keystore, Keychain, biometrics, OkHttp/NSURLSession) aren't measured here. Their logic is in
`commonMain`, and they're checked on devices. TS: `jest --coverage`.

### In CI since M5 Phase 3 (2026-12-07)

The JaCoCo setup is now in the build (`shared/build.gradle.kts`, JaCoCo 0.8.16):
`./gradlew jvmTest jacocoJvmTestCoverageVerification` fails if `domain/` is under 90% of lines
(NFR-TEST-01) or the module is under 70% (NFR-TEST-02), and writes the report
(`build/reports/jacoco/jacocoJvmTestReport`). It measures what the audit did: `commonMain` and
`jvmMain` (the JVM actuals and test drivers: about 80 lines, which take the overall figure from
96.2% to 95.2%), without SQLDelight's generated code. They stay counted so the figures can be
compared with the table above; leaving them out would only raise them. The JS side runs
`yarn test:coverage` (thresholds in each `jest.config.js`, about 3 points under the figures
below, so a drop fails CI). CI's job summary shows the figures, and the reports are artifacts.

| Module | Lines | Branches |
|---|---:|---:|
| KMP shared `domain/` | 98.2% (503/512) | 81.8% |
| KMP shared overall | 95.2% (2,758/2,897) | 82.3% |
| TS core (`packages/core-js`) | 94.1% (1,993/2,117) | 87.9% |
| App (`apps/mobile/src` without `bench/`) | 88.3% (1,856/2,101) | 78.8% |

**Why the KMP figures differ from the table above.** The audit's init script isn't in the repo,
and it counted a few more lines (516 in `domain/`, 2,952 overall). The in-repo setup gives the
same totals on the audit's own commit (`b355aa6`: 503/512, 2,726/2,863) as on `main`, so the
difference is in how lines were counted (JaCoCo version and settings), not in the code. On
`b355aa6`, JaCoCo 0.8.11 counts 517 and 2,870 lines, and 0.8.12–0.8.16 count 512 and 2,863. The
percentages agree within 0.1 points, so both targets are still met. The app's figure counts
every file under `src/` (`collectCoverageFrom`), including any no test imports; counting only the
files the tests load gives 88.2%, so the two ways agree here.

## Functional requirements

### F1 Onboarding & Auth (P0)
| ID | Status | Evidence | Gap / M5 |
|---|---|---|---|
| FR-AUTH-01 | Done | `PhoneScreen`, `checkPhone` (+62, 9–12 digits), Auth.test, ADR-0013 | |
| FR-AUTH-02 | Done | OTP 123456, 3 wrong → 30 s cooldown, resend after 30 s (constants.ts), Auth.test | |
| FR-AUTH-03 | Done | `checkPin` rejects trivial PINs, entered twice; both cores, pin.json fixtures | |
| FR-AUTH-04 | Done | Offer only if supported; off in Profile (`disableBiometrics`); ADR-0012 | Biometrics can't run in the iOS Simulator (no Secure Enclave) |
| FR-AUTH-05 | Done | PBKDF2 salted hash in Keychain/Keystore, both cores; ADR-0010 | |

### F2 App Lock (P0)
| ID | Status | Evidence | Gap / M5 |
|---|---|---|---|
| FR-LOCK-01 | Done | `AuthGate`, `UnlockScreen`; every cold start lands on the lock screen (BM-01-lock) | |
| FR-LOCK-02 | Done | 60 s default, set in the dev menu; ADR-0011, Auth.test | |
| FR-LOCK-03 | Done | Android `MainActivity`; iOS `AppDelegate` privacy cover | Done in Phase 2: the iOS app-switcher cover checked in the simulator |
| FR-LOCK-04 | Done | 5 wrong PINs → 5 min lockout with a countdown; contract suite | |

### F3 Home & Balance (P0)
| ID | Status | Evidence | Gap / M5 |
|---|---|---|---|
| FR-HOME-01 | Done | `BalanceCard`, `Skeleton`, core `formatMoney` | Done in Phase 1: balance at large text (ADR-0024) |
| FR-HOME-02 | Done | `••••••` mask, persisted via `native-preferences`; App.test | |
| FR-HOME-03 | Done | `QuickActions`: Send, Top-Up, Pay (QR), Receive | |
| FR-HOME-04 | Done | `RECENT_COUNT = 5`, pending marked, tap opens detail | Done in Phase 1: pending has a text label, not only color |
| FR-HOME-05 | Done | `RefreshControl` and refresh button, "Last updated hh:mm"; App.test | |

### F4 Transaction History (P0)
| ID | Status | Evidence | Gap / M5 |
|---|---|---|---|
| FR-HIST-01 | Done | 20 per page, cursor paging, no duplicates (contract suite, mid-scroll inserts) | |
| FR-HIST-02 | Done | Today / Yesterday / dates; History.test | |
| FR-HIST-03 | Done | `FilterBar`, type and status; History.test | |
| FR-HIST-04 | Done | Replica plus offline banner; checked on the vivo with an offline cold start | |
| FR-HIST-05 | Done | All fields; "copy ID" goes through the share sheet (it has Copy) plus selectable text | Amended → see Decisions |

### F5 P2P Transfer (P0)
| ID | Status | Evidence | Gap / M5 |
|---|---|---|---|
| FR-TRF-01 | Done | Recent contacts and phone search, self refused (server too); ADR-0014 | |
| FR-TRF-02 | Done | Min 1.00, max = min(balance, limit), live remaining balance; Send.test | Done in Phase 1: keypad at large text (ADR-0024) |
| FR-TRF-03 | Done | Recipient, amount, fee, note, resulting balance | |
| FR-TRF-04 | Done | Biometric signature first, PIN fallback, cancel back to review; ADR-0012 | |
| FR-TRF-05 | Done | One key per attempt, created at review; transferServer tests | |
| FR-TRF-06 | Done | Confirm disabled while submitting, processing screen | |
| FR-TRF-07 | Done | Animated check (native driver), ID, share receipt | Done in Phase 1: reduced motion (`ReducedMotion.test`) |
| FR-TRF-08 | Done | Message per code (§4.3), Retry reuses the key; Send.test, transfer.json | |
| FR-TRF-09 | Done | 15 s → "Still processing", pending, status check; ADR-0007 | |
| FR-TRF-10 | Done | Default 5,000.00, set in the dev menu, blocked at the amount step | |
| FR-TRF-11 | Done | Blocked offline with a clear message; Send.test | |

### F6 Top-Up (P1)
| ID | Status | Evidence | Gap / M5 |
|---|---|---|---|
| FR-TOP-01 | Done | Chips $10/$25/$50/$100 and custom, $5–$1,000; TopUp.test | |
| FR-TOP-02 | Done | Bank transfer / Card, 2–5 s seeded processing; ADR-0015 | |
| FR-TOP-03 | Done | Shares the transfer pipeline; declined and still-processing checked on the vivo | |

### F7/F8 QR Pay & Receive (P1)
| ID | Status | Evidence | Gap / M5 |
|---|---|---|---|
| FR-QR-01 | Done | Permission asked in context, "Open Settings" on denial; Qr.test | Done in Phase 2: iOS camera permission text; minimum iOS 16 for VisionKit. Scanning itself untested on iOS (no camera) |
| FR-QR-02 | Done | `parseQr` in both cores; invalid → "Not a valid payment code"; contract suite | |
| FR-QR-03 | Done | Dynamic locks the amount, static asks for it; checked on the vivo | |
| FR-QR-04 | Done | Same confirm pipeline (`payment.ts`, `useConfirmTransfer`); ADR-0016 | |
| FR-QR-05 | Done | `MyQrScreen` + `useMaxBrightness`; checked on the vivo | Phase 2: the iOS code restores brightness on leaving, but it wasn't seen (the simulator ignores brightness) |

### F9 Notifications (P1)
| ID | Status | Evidence | Gap / M5 |
|---|---|---|---|
| FR-NOTIF-01 | Done | Banner, balance updates; Notifications.test; ADR-0017 | |
| FR-NOTIF-02 | Done | Settlements notify, history updates; checked on the vivo | |
| FR-NOTIF-03 | Done | Last 50 (`NOTIFICATIONS_KEPT`), badge on Home, empty state | |

### F10 Invest (P2)
| ID | Status | Evidence | Gap / M5 |
|---|---|---|---|
| FR-INV-01 | Done | 10 markets, Binance WebSocket, green/red flash; ADR-0019 | Done in Phase 1: an arrow shows the direction; no flash with reduced motion |
| FR-INV-02 | Done | Live chart, 1H / 1D / 1W | Done in Phase 1: chart and rows labelled for screen readers (prices aren't announced as they tick; not required) |
| FR-INV-03 | Done | Backoff 1–30 s ±20%, "Reconnecting…", stale marked; Invest.test | |
| FR-INV-04 | Done | 250 ms batches (4/s) in the core | |

### F11 Developer Menu (P0)
| ID | Status | Evidence | Gap / M5 |
|---|---|---|---|
| FR-DEV-01 | Done | Version tapped 7×; **in every demo build** (ADR-0008 refines "debug/demo only"); store builds leave the menu, links and OTP hint out of the bundle (ADR-0025) | Amended in Phase 4 → see Decisions |
| FR-DEV-02 | Done | Normal / slow / fail / timeout / offline | |
| FR-DEV-03 | Done | 0–100% failure rate | |
| FR-DEV-04 | Done | "Trigger incoming transfer", `pocketly://dev/incoming` | |
| FR-DEV-05 | Done | "Reset data" with a confirm, `pocketly://dev/reset` | |

### Offline Sync (P2)
| ID | Status | Evidence | Gap / M5 |
|---|---|---|---|
| FR-SYNC-01 | Missing | Not built; MVP blocks offline transfers (FR-TRF-11) | Out of M5 (P2) → see Decisions |

### Fake backend (§4.2)
| ID | Status | Evidence |
|---|---|---|
| FR-FAKE-01 | Done | 10 contacts, 200 transactions over 60 days (`constants.ts`, seed data) |
| FR-FAKE-02 | Done | Same key + same request → original result; transfer/topup fixtures |
| FR-FAKE-03 | Done | `IDEMPOTENCY_CONFLICT`; transfer.json, both cores |
| FR-FAKE-04 | Done | `NetworkSimulator` in both cores, driven by the dev menu |
| FR-FAKE-05 | Done | Pending resolves after 5–20 s and emits an event |
| FR-FAKE-06 | Done | `Ledger` in both cores |
| FR-FAKE-07 | Done | Server DB persists; reset via FR-DEV-05; persistence tests |

## Non-functional requirements

| ID | Status | Evidence | Gap / M5 |
|---|---|---|---|
| NFR-ARCH-01 | Done | Screens import only `core-contract`; rules live in the cores (ADR-0001) | |
| NFR-ARCH-02 | Done | `domain/ data/ sync/ security/ bridge/` in both cores; `domain/` imports none of the others (checked) | |
| NFR-ARCH-03 | Done | `WalletApi` interface, DI in `CoreModule` | |
| NFR-ARCH-04 | Done | Streams for prices and notifications. Wallet and history are request/response calls (coarse methods, ADR-0002) | Amended → see Decisions; Done since Phase 5 (the amended text is met) |
| NFR-ARCH-05 | Done | `core-contract/src/types.ts`; the Nitro spec imports them | |
| NFR-MONEY-01 | Done | `Long` / integer minor units; contract types | |
| NFR-MONEY-02 | Done | `MoneyFormatter` in both cores, money.json fixtures | |
| NFR-MONEY-03 | Done | Event sync and contract suite | |
| NFR-MONEY-04 | Done | One transition table per core, exhaustive fixtures. Invalid transitions are rejected with `SERVER_ERROR` in every build (as audited, the text said "log in release"); the bridge-wide `boundary { }` keeps iOS from crashing, and `Send.test` shows the error | Amended; the check found an iOS crash path, now fixed → see Decisions and Found by the audit; Done since Phase 5 (the amended text is met) |
| NFR-PERF-01 | Done | Cold start → lock screen fully drawn 436–544 ms (final pass, vivo, both builds) | |
| NFR-PERF-02 | Partial | Measured in M5 Phase 4 (`2026-12-11_mid-01`, cold start, median of 10 PIN / 5 biometric rounds): PIN unlock → Home drawn 394 ms (jsCore) and **777 ms (kmpCore, not met)**, of which verifying the PIN (PBKDF2, 600,000 iterations) is 226 / 639 ms. Biometric, from the core's yes to Home drawn: 149 / 136 ms. Unlocking after a background re-lock not measured (the miss very likely holds there: verifying alone is 639 ms) | A library effect, as in ADR-0010: javax.crypto's PBKDF2 (BouncyCastle in Java) vs quick-crypto's OpenSSL. Iterations stay (FR-AUTH-05, ADR-0010); a faster PBKDF2 in kmpCore is future work, not M5. Not a benchmark claim → see Decisions |
| NFR-PERF-03 | Partial | BM-02, 1,000 entries: janky frames 0.6–0.8%, no difference between builds. Averages 46.9 fps because each adb fling is a separate call, so not measured against 60 fps | Said under the README's Limitations (Phase 5) |
| NFR-PERF-04 | Done | Animations on the UI thread through `useNativeDriver` (not Reanimated); transitions 58.4 fps (BM-07) | Amended to the native driver → see Decisions |
| NFR-PERF-05 | Partial | 4 batches/s × 10 markets; UI 54.7–55.9 fps at 200 msg/s (BM-05). "JS frame drops" not measured as such | Said under the README's Limitations (Phase 5) |
| NFR-SEC-01 | Done | Keychain / Keystore in both cores; ADR-0010 | Done in Phase 2: Keychain accessibility classes read in the simulator |
| NFR-SEC-02 | Done | Shipping logs: 2 `console.warn` (time zone, scanner) and the crypto `Log.i` lines, no user data; no crash reporting or analytics | |
| NFR-SEC-03 | Partial | Android `FLAG_SECURE` on PIN/OTP screens. iOS capture cover is built, but `isCaptured` never fires in the simulator | Phase 2: written down as untested (README, ios-status.md) |
| NFR-SEC-04 | Done | Release builds allow only wss/https; pinning waits for a real backend | |
| NFR-SEC-05 | Done | `logout` wipes the replica and secrets; Auth.test | |
| NFR-REL-01 | Done | 10 s read timeout, backoff for reads; ADR-0007 | |
| NFR-REL-02 | Done | DTO validators, `parseQr`, typed `AppError` | |
| NFR-REL-03 | Done | Pending recheck on relaunch (`PaymentFlow`); transferFlow tests | |
| NFR-A11Y-01 | Done | Phase 1 (PR #20): each screen's accessibility tree read on the vivo and fixed where it split one fact into several stops or read a label twice; then listened to with TalkBack by the user on the vivo, where amounts, numbers and the PIN count read naturally, so amounts keep their on-screen text (no custom spoken form). iOS: the tree read with `maestro hierarchy` (the Simulator has no VoiceOver), three more fixes. `ScreenReader.test`, `Auth.test` | Done in Phase 1. VoiceOver itself never heard (no iPhone). Prices aren't announced as they tick (not required) |
| NFR-A11Y-02 | Done | Phase 1 (PR #19, ADR-0024): caps on large text, rows that stack, screens that scroll. Checked on the iOS Simulator at accessibility-large (`fontScale` 2.14, over 200%) and on the vivo at its largest font (`fontScale` 1.54) and display size, both builds, every screen through the biometric offer; two labels fixed there. `TextScaling.test` | Done in Phase 1. Android above 154% not checked: the vivo's largest font |
| NFR-A11Y-03 | Partial | Phase 1 (PRs #13, #21, #22): `Theme.test` checks every text color on every surface, tinted pills, market icons and person avatars at 4.5:1 in both palettes (`textMuted` and `danger` changed to pass). Status is never color alone: every status has a text label (rows, detail, receipts), Invest prices show the last tick's direction as an arrow, the active tab has a bar, the chosen chart range an outline (simulator and vivo). **Not checked:** the non-text contrast (WCAG 1.4.11, 3:1) of borders and input outlines, 1.1–1.4:1 at the audit | Left: check borders and input outlines against 3:1, or show that each is decorative |
| NFR-A11Y-04 | Done | Phase 1 (PRs #13, #17, ADR-0023): light and dark palettes, following the system and restyling live; the splash and launch screen themed too. Checked on the vivo (both builds' splash in light and dark; kmpCore's screens in both and a live switch) and on the iOS Simulator (launch screen; Home, Send review and Invest in light). `Theme.test`, `NativeTheme.test` | Done in Phase 1 |
| NFR-TEST-01 | Done | `domain/` 98.2% lines; CI fails under 90% (`jacocoJvmTestCoverageVerification`) | |
| NFR-TEST-02 | Done | Shared module 95.2% lines; CI fails under 70% | |
| NFR-TEST-03 | Done | State machine (state-machine.json, both cores), idempotency (transferServer, transfer/topup fixtures), money (money.json) | |
| NFR-TEST-04 | Done | The 4 required flows run on an Android emulator in CI (`e2e-android.yml`, perf builds; kmpCore on PRs, both builds on `main`): `onboarding.yaml` and `offline-home.yaml` (new in Phase 3), `transfer-success.yaml`, `transfer-failure-retry.yaml`, all in `apps/mobile/e2e/`. Offline is the developer simulator's mode: the backend is in-process, so the device's connectivity doesn't change Home. First green run 2026-12-08 (run 48121095709: the 4 flows plus BM-01 start, kmpCore). The other 7 flows still haven't run | Phase 3: done |
| NFR-TEST-05 | Done | On every PR: lint with 0 warnings, typecheck, SQL check, Jest with coverage, JVM tests with coverage, Android Release builds of both flavors and release-clean (`ci.yml`); iOS: Kotlin/Native tests on the simulator and Release simulator builds of both cores (`ios.yml`, `pod install --deployment` for kmpCore). The repo is public, so macOS runners cost no minutes. First green run 2026-12-08 (`ios.yml` run 48121093982, `ci.yml` run 48121093866) | Phase 3: done |

## Definition of Done (§6) for slices 7 and 8, as audited at `b355aa6`

*Not updated since the audit.* Since then: screen-reader labels and font scaling were checked in
Phase 1 (NFR-A11Y-01, -02), lint runs in CI at 0 warnings (Phase 3), and slices 7 and 8 ran on the
iOS Simulator in Phase 2.

Slice 7 = Top-Up (F6), QR Pay and My QR (F7/F8), Notifications (F9). Slice 8 = Invest (F10).

| DoD item | Slice 7 | Slice 8 |
|---|---|---|
| Acceptance criteria on iOS **and** Android | Android done (vivo, both builds). **iOS: built for the simulator, not run** | Android done (vivo, real Binance and simulated). **iOS: Release simulator build only**; the live-price iOS test couldn't run here (TLS proxy) |
| Business logic in KMP, with unit tests | Done (contract suite in both cores) | Done (feed, batching, candles; JVM + Jest) |
| Loading, empty, error, offline states | Done (top-up stops offline at the method step; notifications empty state; QR invalid code) | Done (Reconnecting…, stale, offline holds the connection down) |
| Screen-reader labels and font scaling checked | **Not done** | **Not done** |
| No new lint warnings; CI green | CI green. Lint isn't in CI; no slice-7 warnings now | CI green. **7 ESLint warnings** in `features/invest/` (`no-shadow`) |
| README or ADR updated | Done (ADR-0015, -0016, -0017; README) | Done (ADR-0018, -0019, -0021) |

As audited, lint at `b355aa6` (`yarn workspace @pocketly/mobile lint`): 1 error (`react-hooks/exhaustive-deps`,
`App.tsx`'s dev-link effect) and 9 warnings: 7 `no-shadow` in `features/invest/`, 1 each in
`FullyDrawnMarker.tsx` and `features/home/presentation.ts`.
