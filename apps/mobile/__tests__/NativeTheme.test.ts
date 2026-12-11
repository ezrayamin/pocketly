/**
 * ADR-0023: what the platforms draw before React Native's first frame (Android's window and
 * system splash, iOS's launch screen, root view and privacy covers) uses the same colors as the
 * app's tokens, in both themes, so launch doesn't flash a different color.
 *
 * @format
 */

import { darkColors, lightColors } from '../src/theme/tokens';

// Node's fs without Node's types (the app's tsconfig is React Native's). Paths are relative to
// apps/mobile, Jest's rootDir and working directory.
const fs: { readFileSync(path: string, encoding: 'utf8'): string } = jest.requireActual('fs');
const read = (path: string) => fs.readFileSync(path, 'utf8');

/** `<color name="…">#RRGGBB</color>` from an Android values file. */
function androidColor(file: string, name: string): string | undefined {
  return new RegExp(`<color name="${name}">(#[0-9A-Fa-f]{6})</color>`).exec(read(file))?.[1]?.toUpperCase();
}

/** An asset-catalog color's light (no appearance) and dark components as #RRGGBB. */
function catalogColor(colorset: string): { light: string; dark: string } {
  type Entry = {
    appearances?: { appearance: string; value: string }[];
    color: { components: { red: string; green: string; blue: string } };
  };
  const { colors } = JSON.parse(read(`ios/Pocketly/Images.xcassets/${colorset}.colorset/Contents.json`)) as { colors: Entry[] };
  const hex = (e: Entry) =>
    '#' + [e.color.components.red, e.color.components.green, e.color.components.blue].map((c) => c.replace(/^0x/i, '').toUpperCase()).join('');
  const dark = colors.find((e) => e.appearances?.some((a) => a.appearance === 'luminosity' && a.value === 'dark'));
  const light = colors.find((e) => !e.appearances);
  if (!dark || !light) throw new Error(`${colorset}: needs a light and a dark color`);
  return { light: hex(light), dark: hex(dark) };
}

const svgStroke = (file: string) => /stroke="(#[0-9A-Fa-f]{6})"/.exec(read(file))?.[1]?.toUpperCase();

describe('Android: window background and system splash', () => {
  it('light (values) uses lightColors', () => {
    expect(androidColor('android/app/src/main/res/values/colors.xml', 'pocketly_background')).toBe(lightColors.background);
    expect(androidColor('android/app/src/main/res/values/colors.xml', 'pocketly_splash_mark')).toBe(lightColors.primary);
  });

  it('dark (values-night) uses darkColors', () => {
    expect(androidColor('android/app/src/main/res/values-night/colors.xml', 'pocketly_background')).toBe(darkColors.background);
    expect(androidColor('android/app/src/main/res/values-night/colors.xml', 'pocketly_splash_mark')).toBe(darkColors.primary);
  });

  it('the theme sets the window background, and Android 12+ the splash', () => {
    expect(read('android/app/src/main/res/values/styles.xml')).toContain(
      '<item name="android:windowBackground">@color/pocketly_background</item>',
    );
    const v31 = read('android/app/src/main/res/values-v31/styles.xml');
    expect(v31).toContain('<item name="android:windowSplashScreenBackground">@color/pocketly_background</item>');
    expect(v31).toContain('<item name="android:windowSplashScreenAnimatedIcon">@drawable/splash_mark</item>');
  });
});

describe('iOS: launch screen, root view and covers', () => {
  it('LaunchBackground is colors.background in both themes', () => {
    expect(catalogColor('LaunchBackground')).toEqual({ light: lightColors.background, dark: darkColors.background });
  });

  it("SplashMark is drawn in each theme's primary", () => {
    expect(svgStroke('ios/Pocketly/Images.xcassets/SplashMark.imageset/splash-mark-light.svg')).toBe(lightColors.primary);
    expect(svgStroke('ios/Pocketly/Images.xcassets/SplashMark.imageset/splash-mark-dark.svg')).toBe(darkColors.primary);
  });

  it('the launch screen uses them', () => {
    const storyboard = read('ios/Pocketly/LaunchScreen.storyboard');
    expect(storyboard).toContain('<color key="backgroundColor" name="LaunchBackground"/>');
    expect(storyboard).toContain('image="SplashMark"');
  });

  it("the screen-capture cover follows the theme with colors.background and textSecondary", () => {
    const cover = read('../../packages/native-secure-screen/ios/PocketlySecureScreen.m');
    const hex = (c: string) => `0x${c.slice(1)}`;
    expect(cover).toContain(`PocketlyThemed(${hex(lightColors.background)}, ${hex(darkColors.background)})`);
    expect(cover).toContain(`PocketlyThemed(${hex(lightColors.textSecondary)}, ${hex(darkColors.textSecondary)})`);
  });
});

describe('App icon (assets/icon/README.md)', () => {
  it('is the dark theme: the primary wallet on colors.background', () => {
    expect(androidColor('android/app/src/main/res/values/ic_launcher_background.xml', 'ic_launcher_background')).toBe(
      darkColors.background,
    );
    expect(/id="wallet" fill="(#[0-9A-Fa-f]{6})"/.exec(read('assets/icon/mark.svg'))?.[1]?.toUpperCase()).toBe(darkColors.primary);
  });
});
