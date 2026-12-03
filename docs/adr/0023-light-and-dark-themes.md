# ADR-0023: Light and dark themes that follow the system, both WCAG AA

**Status:** Accepted · 2026-11-22 · Implements NFR-A11Y-04, with NFR-A11Y-03 (contrast) · Found by the M5 requirements audit ([requirements-audit.md](../requirements-audit.md))

## Context

NFR-A11Y-04 asks for "Light and dark mode". Before M5 the app had one theme: the design system's
dark palette in `apps/mobile/src/theme/tokens.ts`, whose header said "Light mode is not designed
yet". The audit found:

- **No light palette existed.** The design system and the screen designs are dark only.
- **Colors were baked in at module load.** 43 files made 533 `colors.*` references inside
  module-level `StyleSheet.create` calls, and a few components hard-coded colors (the balance
  card's gradient, white overlays on chips and tracks).
- **The platform shells already follow the system.** Android's `AppTheme` is
  `Theme.AppCompat.DayNight` and the activity handles `uiMode` changes itself. iOS sets no
  `UIUserInterfaceStyle`. So with the phone in light mode, system UI drawn for the app (`Alert`
  dialogs, the keyboard, the share sheet) was already light over a dark app.
- **The dark palette failed AA in one place.** `textMuted` was 3.5 / 3.2 / 2.9:1 on the three
  surfaces.

## Decision

1. **The app follows the system appearance**, live: `useColorScheme()` picks the palette, and
   changing the phone's setting restyles the running app. If the system reports no preference,
   the app is dark, as before. There is no in-app override (a later addition if anyone asks).
2. **Two palettes with the same keys** in `tokens.ts`: `darkColors` (the design system's, as
   before) and `lightColors` (new, derived for this ADR). Spacing, radii and type are shared.
   - Light keeps the brand's green, darkened to `#006E53` so it works as text on light surfaces
     and on its own tinted pills (≥ 4.6:1), and as a button fill under white text (6.3:1). The
     dark theme keeps `#00E599` with dark text on it.
   - Amber, red and the muted grays are darkened the same way. Values in `tokens.ts`.
   - The colors that were hard-coded (balance gradient, card border, chip and track overlays)
     became tokens, so neither theme has a literal color outside `tokens.ts`. The exceptions are
     colors that mean the same in both themes: the QR code (black on white, for scanners) and
     shadows. The avatar and market-icon colors started here as exceptions too; since M5 they're in
     `tokens.ts` with contrast tests: people avatars (`personAvatarColors`, white initials, one set)
     and Invest market icons (`marketAvatarColors`, a lighter and a darker set, because the letter
     sits on a 15% tint of its own color over the theme's surface).
3. **Styles are built once per theme, not per render.** `makeStyles((colors) => ({ … }))`
   replaces module-level `StyleSheet.create` and returns a `useStyles()` hook. It creates each
   theme's sheet the first time that theme is used and caches it. Components read colors for
   props (icons, placeholders) from `useTheme().colors`. The status bar follows the theme through
   one `ThemedStatusBar`. React Navigation gets a matching theme.
4. **Contrast is a test, not a review.** `apps/mobile/__tests__/Theme.test.tsx` checks every text
   color against every surface it's used on, in both palettes, including translucent pill
   backgrounds blended over their surface. Thresholds: WCAG AA, 4.5:1 for text, 3:1 for icons
   and large text. As part of this, two dark colors change: `textMuted` `#5E687A` → `#808B9D`
   (was 2.9–3.5:1, now 4.7–5.6:1), and `danger` `#F87171` → `#FA8A8A` (its pill on the balance
   card was 4.1:1, now 4.7:1).
5. **Bench screens stay dark** (`darkColors` directly). They're perf-only tooling, and the
   benchmarks ran on the dark theme.

## Consequences

- Every screen and component reads its styles through a hook: one context read and a cache
  lookup per component render. Both builds share this code, so the jsCore/kmpCore comparison is
  unaffected. The benchmark results describe `67a9c71` (dark only). M5 doesn't rerun them, and
  the report's status line says so.
- Every visual check now has two themes. The iOS Simulator switches with
  `xcrun simctl ui booted appearance light|dark`. On the vivo, switching is a phone setting, so
  it's done by hand.
- New colors go into both palettes, with a contrast pair in the test. A literal color in a
  component is a review finding.
- What the platforms draw before React Native's first frame uses the same palettes, light and
  dark (M5 splash). Android: the window background, plus the system splash from Android 12
  (`values`/`values-night` colors, `values-v31` theme, no library). iOS: the launch screen
  (`LaunchBackground`, `SplashMark` in the asset catalog), the root view, and the app-switcher and
  screen-capture covers. The splash mark is the app header's wallet glyph, Lucide (ISC), in each
  theme's `primary`. `NativeTheme.test.ts` checks that these native colors equal the tokens.
