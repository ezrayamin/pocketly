# Session 2026-11-12_mid-01

**BM-08 only**, the rerun ADR-0019 asks for after F10 (slice 8a), before the BM-05 sessions. Host-only, as
`2026-11-01_mid-02` (the "before", built from `5ec203a`). `apk-size.ts` on the release split APKs,
`bm-08-download-size.sh` (bundletool 1.18.3), `collect.ts` for `summary.md` / `summary.csv`. No device involved.

## Code
- Release APKs (`-PsplitApksByAbi`) and bundles built from `23b1816` (`bench/bm-05-stream`): main at `46580b4`
  (slice 8a, F10 Invest, merged as PR #4), then `68bbabd` (the kmpCore live-feed fix) and `23b1816` (BM-05).
- `check-release-clean.sh release` passes (23/23, now including BM-05's: no stream bench, no `prepareStream` or
  `usePriceServer`, no staged feed or replay endpoint in the R8 mapping, no network security config). So BM-05
  adds nothing to release, and every change below is F10's.

## Results (arm64-v8a)

| | jsCore | kmpCore | kmpCore − jsCore |
|---|---:|---:|---:|
| APK file | 35,374 KB | 24,817 KB | −10,557 KB (−29.8%) |
| Download (bundletool, max) | 13,175 KB | 9,270 KB | **−3,906 KB (−29.6%)** |

Split (kmpCore − jsCore, APK): storage choice −1,564 KB; PIN crypto choice −9,132 KB; secure-storage library
−723 KB; **KMP architecture +861 KB** (was +789 KB in `2026-11-01_mid-02`).

## Before/after (vs 2026-11-01_mid-02): what F10 cost

| | jsCore | kmpCore |
|---|---:|---:|
| APK file | +57 KB | +128 KB |
| Bridge library `libPocketlyCoreKmp.so` | — | 1,395 → 1,482 KB (**+86 KB**) |
| Dex | +0 KB | +25 KB |
| JS bundle | +57 KB | +32 KB |
| Download (bundletool, max) | **+32 KB** | **+64 KB** |

- **jsCore's F10 is all JS** (+57 KB of bundle): its socket is React Native's `WebSocket` and `fetch`, already in
  the app, so no dex or native code was added.
- **kmpCore pays in three places:** the Kotlin price code (+25 KB dex; OkHttp is React Native's copy,
  `compileOnly`, ADR-0019 §6, so it adds nothing), the screens (+32 KB of JS, less than jsCore's because the
  parsing and the feed are Kotlin), and the bridge (+86 KB). The generated bridge gained 3 methods
  (`getPriceHistory`, `getPriceStats`, `dropPriceConnection`) and 7 types (`PriceBatch`, `PriceCandle`,
  `PriceConnection`, `PriceHistory`, `PriceStats`, and the `PriceRange` / `PriceSource` enums), while
  `PriceSubscription` and `NotificationSubscription` became one `Subscription` and `subscribePrices` took new
  arguments: ~9 KB per added item, a little under `2026-11-01_mid-02`'s ~13 KB (12–16), with the merged
  subscription object offsetting some of it.
- **The comparison barely moves:** the download gap is −3,906 KB (was −3,938 KB); the architecture's APK cost
  is +861 KB (was +789 KB).

## Tag
`bench/2026-11-12_mid-01`. The sessions from `2026-10-17_mid-03` to `2026-11-01_mid-02` were committed but never
tagged; their commits are in the history (each session's NOTES names the code it ran).
