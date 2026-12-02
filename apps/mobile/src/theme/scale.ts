import { useWindowDimensions } from 'react-native';

/**
 * Text scaling (ADR-0024, NFR-A11Y-02). Body text follows the system size fully. Text that's
 * already large scales less, as iOS does for its own large titles, so a 200% setting doesn't push
 * a screen's controls out of reach:
 *
 *   display  balances, hero amounts, keypad digits (28–56 pt)
 *   title    screen titles and headers (20–28 pt)
 *   control  short labels in fixed columns: tab bar, quick actions
 *
 * Pass as `maxFontSizeMultiplier`. Each cap still makes the text at least twice the size of body
 * text at default size.
 */
export const FONT_CAP = { display: 1.35, title: 1.6, control: 1.35 } as const;

/** From this system text size, layouts that put two texts side by side stack or wrap them. */
export const LARGE_TEXT_SCALE = 1.35;

/** True when the system text size is at or above [threshold] (default LARGE_TEXT_SCALE). */
export function useLargeText(threshold = LARGE_TEXT_SCALE): boolean {
  const { fontScale } = useWindowDimensions();
  return fontScale >= threshold;
}
