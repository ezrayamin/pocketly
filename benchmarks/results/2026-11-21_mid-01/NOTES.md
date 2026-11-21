# Session 2026-11-21_mid-01: BM-08 on the shipped app (final pass)

**BM-08 only**, host only, no device. The final pass's first step, pre-registered in `4b7d343`
(benchmarking.md §6, "Final pass") before any final-pass session. `apk-size.ts` on the release split
APKs, `bm-08-download-size.sh` (bundletool 1.18.3), `collect.ts` for `summary.md` / `summary.csv`.

## Code
- Release APKs (`-PsplitApksByAbi`) and bundles built from `4b7d343` (`bench/final-pass`): main at
  `67a9c71` (BM-09 merged, PR #9) plus the pre-registration (docs and `collect.ts` only). That is the
  app as shipped: the lighter Invest rendering (ADR-0021) and each build's baseline profile
  (ADR-0022). Its app code is `9ab2efb`'s, the code the BM-09 sessions ran.
- `check-release-clean.sh release` passes (27/27).
- The APKs carry their baseline profiles: `assets/dexopt/baseline.prof` 5,753 B (jsCore) and
  6,594 B (kmpCore), plus `baseline.profm`.

## Results (arm64-v8a)

| | jsCore | kmpCore | kmpCore − jsCore |
|---|---:|---:|---:|
| APK file | 35,383 KB | 24,842 KB | −10,541 KB (−29.8%) |
| Download (bundletool, max) | 13,183 KB | 9,282 KB | **−3,900 KB (−29.6%)** |

Split (kmpCore − jsCore, APK): storage choice −1,564 KB; PIN crypto choice −9,132 KB (of which
OpenSSL ≈ −7,565 KB, estimated); secure-storage library −723 KB; **KMP architecture +877 KB**
(`libPocketlyCoreKmp.so` 1,482 KB, dex +205 KB, JS bundle −797 KB, the rest file overhead).

## Since the last BM-08 (`2026-11-12_mid-01`, F10)
What changed in between: the lighter Invest rendering (ADR-0021) and the baseline profiles
(ADR-0022).

| | jsCore | kmpCore |
|---|---:|---:|
| APK file | +9 KB | +25 KB |
| JS bundle | +8.8 KB | +8.8 KB |
| Dex | +0.5 KB | +1.2 KB |
| Other (now with `baseline.prof` / `.profm`) | +4.2 KB | +5.1 KB |
| Download (bundletool, max) | +7 KB | +13 KB |

- The bridge library is unchanged (1,481.6 KB): neither change touched the contract.
- The architecture's cost went from +861 to +877 KB. Its parts moved by under 2 KB (kmpCore's
  larger profile, a little dex); the rest is the APK file's own overhead (alignment, zip
  directory), which is in the file size but not in the parts.
- The download gap barely moves: −3,906 → −3,900 KB.

## Tag
`bench/2026-11-21_mid-01`.
