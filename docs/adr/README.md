# Architecture decision records

One file per decision, numbered in the order they were made. An accepted ADR isn't rewritten:
a later decision refines or amends it, and both files say so in their status lines. Start with
[architecture.md](../architecture.md), which links the ADRs where they apply.

| ADR | Decision | Status | Date | Relations |
|---|---|---|---|---|
| [0001](0001-one-contract-two-cores.md) | One contract, two cores, selected at build time | Accepted | 2026-10-03 | |
| [0002](0002-nitro-modules-bridge.md) | Nitro Modules for the JS ⇄ Kotlin bridge | Accepted | 2026-10-03 | Resolves the bridge question in product.md §9/§11 |
| [0003](0003-linking-and-build-selection.md) | How each build links (or doesn't link) the KMP core | Accepted | 2026-10-03 | |
| [0004](0004-parity-rules-in-practice.md) | Keeping the two cores at parity | Accepted | 2026-10-03 | Implements BM-PAR-01…05 |
| [0005](0005-where-state-lives.md) | What goes through the core contract (and what doesn't) | Accepted | 2026-10-04 | |
| [0006](0006-time-zones-and-clocks.md) | Time zones and clocks live in the core | Accepted | 2026-10-04 | |
| [0007](0007-timeouts-and-late-responses.md) | Timeouts abandon a request; late responses have no effect | Accepted | 2026-10-04 | |
| [0008](0008-developer-tools-in-release-builds.md) | Developer tools ship in every build we produce | Accepted | 2026-10-04 | Refines FR-DEV-01 · **Refined by 0025** |
| [0009](0009-storage-two-databases-two-engines.md) | Storage: a fake server DB, a client replica, two SQLite engines | Accepted | 2026-10-04 | |
| [0010](0010-pin-and-secure-storage.md) | The PIN and secure storage, in both cores | Accepted | 2026-10-12 | Builds on 0005 |
| [0011](0011-app-lock-lifecycle.md) | App lock lifecycle | Accepted | 2026-10-13 | Builds on 0005, 0010 |
| [0012](0012-biometric-signing-key.md) | Biometrics as a signing key, in both cores | Accepted | 2026-10-13 | Builds on 0010 |
| [0013](0013-phone-and-otp-onboarding.md) | Phone number and OTP onboarding | Accepted | 2026-10-13 | Builds on 0005, 0010 |
| [0014](0014-transfers.md) | P2P transfers: one attempt, one key, one approval | Accepted | 2026-10-17 | Builds on 0005, 0007, 0012 |
| [0015](0015-top-up.md) | Top-up rides the transfer pipeline | Accepted | 2026-10-30 | Builds on 0007, 0014 |
| [0016](0016-qr-pay-and-receive.md) | QR Pay and My QR: one payment pipeline, codes that carry only IDs | Accepted | 2026-10-30 | Builds on 0012, 0014, 0015 |
| [0017](0017-notifications.md) | Notifications: a server event log, delivered once, kept in the replica | Accepted | 2026-10-30 | Builds on 0007, 0009, 0011, 0014 |
| [0018](0018-price-stream.md) | Price stream: JSON trades parsed by the core, batched by feed time | Accepted | 2026-11-11 | **Amended by 0019** · §5 restored by 0020 |
| [0019](0019-invest-live-prices.md) | Invest: live Binance market data, parsed and batched in the core | Accepted | 2026-11-11 | Amends 0018 · Builds on 0002, 0005, 0007, 0008, 0017 |
| [0020](0020-bm-05-replay.md) | BM-05 on the Invest tab, fed by a local replay server | Accepted | 2026-11-12 | Decides what 0019 §6 left to BM-05 · Restores 0018 §5 |
| [0021](0021-render-opt-ship-decision.md) | Shipping the lighter per-batch rendering is decided by one confirmatory test | Accepted (outcome: pass) | 2026-11-14 | Builds on 0019, 0020 |
| [0022](0022-baseline-profiles.md) | Each build ships its own baseline profile, recorded on the device over adb | Accepted, amended 2026-12-11 (§6: the journey includes the PIN unlock) | 2026-11-20 | Builds on 0009 |
| [0023](0023-light-and-dark-themes.md) | Light and dark themes that follow the system, both WCAG AA | Accepted | 2026-11-22 | Found by the M5 requirements audit |
| [0024](0024-text-scaling.md) | Text scaling to 200%: caps on large text, stacked rows, scrolling screens | Accepted | 2026-12-02 | Found by the M5 requirements audit |
| [0025](0025-store-builds-strip-developer-tools.md) | Store builds leave the developer tools out of the bundle | Accepted | 2026-12-11 | Refines 0008 · Amends FR-DEV-01 · Found by the M5 requirements audit |

No ADR has been superseded or withdrawn. When one is, keep the file, change its status to
"Superseded by ADR-NNNN" and add the row's relation here.
