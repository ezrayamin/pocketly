# ADR-0024: Text scaling to 200%: caps on large text, stacked rows, scrolling screens

**Status:** Accepted · 2026-12-02 · Implements NFR-A11Y-02 · Found by the M5 requirements audit ([requirements-audit.md](../requirements-audit.md))

## Context

NFR-A11Y-02 asks that the app "supports system font scaling up to 200% without clipped text".
The audit marked it Partial: it was never checked at 200%. At the iOS Simulator's
accessibility-large size (React Native reports `fontScale` 2.14) the app had these problems:

- **Screens that don't scroll pushed their controls off screen.** Onboarding's keypad and Send
  button, and the review screen's "Edit amount", were out of reach. Profile's last rows sat under
  the tab bar.
- **Text that was already large became huge.** Balances and hero amounts (28–56 pt), keypad digits
  and screen titles at 2× filled the screen without adding anything readable.
- **Fixed rows broke words and numbers.** Two texts side by side (a name and an amount, a label
  and a value) squeezed each other. Words broke mid-word ("Noodle…"), ticker codes broke letter by
  letter, and the cash-flow amount broke mid-number. Tab and quick-action labels broke, the tab
  bar overflowed, and the balance card's sync chip ran off the card.
- **Fixed heights clipped.** The PIN pad's caption was clipped, and so were the top-up method options.

## Decision

1. **Body text scales fully.** It has no cap, as NFR-A11Y-02 asks. Text that's already large scales
   less, the way iOS scales its own large titles. The caps are in `apps/mobile/src/theme/scale.ts`
   (`FONT_CAP`) and are passed as `maxFontSizeMultiplier`:
   - `display` 1.35: balances, hero amounts, keypad digits
   - `title` 1.6: screen titles and headers
   - `control` 1.35: short labels in fixed places (tab bar, quick actions, buttons, pills)

   Each capped text is still at least twice the size of body text at the default size.
2. **From `fontScale` 1.35, side-by-side texts stack or wrap.** `useLargeText()` is true at that
   size. Transaction rows and history cards stack the amount under the name. Review and result
   summaries put the value under its label. Rows that are chips or meta lines get `flexWrap`.
   Names get more lines (2–3) instead of an ellipsis. At default size these layouts are unchanged.
3. **Screens with a pinned keypad or footer scroll once they don't fit.** `FitScroll` is a
   ScrollView whose content is at least screen-high (`flexGrow: 1`), so `justifyContent:
   'space-between'` and flex spacers still pin the keypad or footer to the bottom while the content
   fits. The screen scrolls only when it doesn't. Headers stay fixed; processing overlays stay
   outside the scroll. It's used on the five onboarding/lock screens and the Send, Top-Up and QR
   review and result screens, Top-Up method, and My QR. Profile became a ScrollView.
4. **Small fixes where heights were fixed:** minimum heights or vertical padding instead
   (the PIN pad caption, the top-up method options). The shared footer gets top padding, so a
   button doesn't touch the card above it when the spacer collapses. At default size these fit
   inside the existing heights and spacers.
5. **Single-line labels that must not break** (ticker codes, phone numbers, the cash-flow amount,
   quick-action labels) use `numberOfLines={1}` with `adjustsFontSizeToFit`. These are short
   strings in fixed widths, where shrinking is better than breaking.

## Consequences

- **iOS picks up a text size change only on relaunch.** The simulator's size is set with
  `xcrun simctl ui <udid> content_size accessibility-large` (`large` is the default size). Android
  applies the system font scale live. Visual checks need both sizes.
- At 2×, Create PIN's rules list pushes the keypad below the fold, so you scroll before typing.
  Once you scroll, the dots and the keypad are on screen together. This is accepted: the rules are
  content, not decoration.
- Rows that call `useLargeText()` re-render when the font scale changes, including the memoized
  Invest rows. The font scale changes rarely, so this doesn't affect the price-tick path. The
  benchmark results describe `67a9c71` and aren't rerun.
- New text follows the same rule: body text gets no cap. Large text takes a `FONT_CAP`. Two
  texts side by side stack under `useLargeText()`. A screen with a pinned bottom uses `FitScroll`.
- Text size and screen size combine. On the vivo V2538, the largest font size is `fontScale`
  1.54, and the largest display size leaves a window of about 327 × 714 dp, smaller than the
  iPhone's 402 × 874 pt. There, the amount screens' scroll area above the pinned keypad is a few
  lines tall: the amount stays in view while typing, and the lines under it scroll. Full-width
  buttons with an icon and a long label ("Turn on biometrics unlock") must cap and wrap their
  label, and pills in a row shrink theirs (rule 5). The narrow window found both.
- Checked on the iOS Simulator at accessibility-large and at default size (dark theme), and on
  the vivo at its largest font and display size, both builds: lock, Home, History, Invest, asset
  detail, Profile, Send, Top-Up, QR pay, My QR, and onboarding through the biometric offer. The
  lock screen's biometric button shows only with biometrics turned on; it follows the offer
  button's fix.
