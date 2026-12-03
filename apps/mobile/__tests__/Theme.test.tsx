/**
 * ADR-0023: both palettes meet WCAG AA (NFR-A11Y-03), and the app follows the system appearance
 * (NFR-A11Y-04).
 *
 * @format
 */

import React from 'react';
import { StatusBar, Text, useColorScheme } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import { ThemeProvider, ThemedStatusBar, makeStyles, useTheme } from '../src/theme/theme';
import { darkColors, lightColors, marketAvatarColors, palettes, personAvatarColors, type Palette, type Scheme } from '../src/theme/tokens';

type Rgb = [number, number, number];

function parse(color: string): { rgb: Rgb; alpha: number } {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) {
    const channel = (i: number) => parseInt(hex[1].slice(i, i + 2), 16);
    return { rgb: [channel(0), channel(2), channel(4)], alpha: 1 };
  }
  const rgba = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(color);
  if (rgba) return { rgb: [+rgba[1], +rgba[2], +rgba[3]], alpha: +rgba[4] };
  throw new Error(`unparsed color ${color}`);
}

/** A translucent color as it shows over an opaque one. */
function over(top: string, under: string): string {
  const t = parse(top);
  const u = parse(under);
  const mix = t.rgb.map((c, i) => Math.round(c * t.alpha + u.rgb[i] * (1 - t.alpha)));
  return `#${mix.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

function luminance(color: string): number {
  const [r, g, b] = parse(color).rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const AA_TEXT = 4.5;

/** Every text color on every surface it's drawn on, as [name, foreground, background]. */
function pairs(c: Palette): [string, string, string][] {
  const surfaces: [string, string][] = [
    ['background', c.background],
    ['surface', c.surface],
    ['surfaceRaised', c.surfaceRaised],
  ];
  const texts: (keyof Palette)[] = ['textPrimary', 'textSecondary', 'textMuted', 'primary', 'secondary', 'tertiary', 'danger'];
  const out: [string, string, string][] = [];
  for (const [surfaceName, surface] of surfaces) {
    for (const t of texts) out.push([`${t} on ${surfaceName}`, c[t], surface]);
    // Pills and banners: a tinted fill over the surface, text in the tint's own color.
    out.push([`primary on primaryDim over ${surfaceName}`, c.primary, over(c.primaryDim, surface)]);
    out.push([`tertiary on tertiaryDim over ${surfaceName}`, c.tertiary, over(c.tertiaryDim, surface)]);
    out.push([`danger on dangerDim over ${surfaceName}`, c.danger, over(c.dangerDim, surface)]);
    out.push([`textPrimary on overlay over ${surfaceName}`, c.textPrimary, over(c.overlay, surface)]);
  }
  out.push(['onPrimary on primary (buttons)', c.onPrimary, c.primary]);
  // Home's balance card: its text sits on the gradient and on the fill shown before it.
  for (const bg of [c.balanceGradientStart, c.balanceGradientEnd, c.balanceCard]) {
    for (const t of ['textPrimary', 'textSecondary', 'primary', 'danger'] as const) out.push([`${t} on balance card ${bg}`, c[t], bg]);
    out.push([`primary on primaryDim over balance card ${bg}`, c.primary, over(c.primaryDim, bg)]);
    out.push([`danger on dangerDim over balance card ${bg}`, c.danger, over(c.dangerDim, bg)]);
  }
  return out;
}

describe.each(['dark', 'light'] as Scheme[])('%s palette', (scheme) => {
  const c = palettes[scheme];

  test.each(pairs(c))('%s meets WCAG AA (4.5:1)', (_name, fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(AA_TEXT);
  });
});

/** `color` at the icon circle's 15% (0x26) opacity, as rgba. */
function tint(color: string): string {
  const { rgb } = parse(color);
  return `rgba(${rgb.join(', ')}, ${0x26 / 255})`;
}

describe.each(['dark', 'light'] as Scheme[])('%s Invest market icons', (scheme) => {
  const c = palettes[scheme];
  test.each(marketAvatarColors[scheme].map((color, i) => [i, color]))(
    'icon %i (%s): the letter is 4.5:1 on its tint, over the surface and the background',
    (_i, color) => {
      for (const under of [c.surface, c.background]) expect(contrast(color, over(tint(color), under))).toBeGreaterThanOrEqual(AA_TEXT);
    },
  );
});

test.each(personAvatarColors.map((color) => [color]))('person avatar %s: white initials are 4.5:1', (color) => {
  expect(contrast('#FFFFFF', color)).toBeGreaterThanOrEqual(AA_TEXT);
});

test('both palettes define the same tokens', () => {
  expect(Object.keys(lightColors).sort()).toEqual(Object.keys(darkColors).sort());
});

const useProbeStyles = makeStyles((colors) => ({ text: { color: colors.textPrimary } }));

function Probe() {
  const styles = useProbeStyles();
  const { colors, scheme } = useTheme();
  return (
    <>
      <ThemedStatusBar />
      <Text style={styles.text} testID="probe">
        {scheme} {colors.background}
      </Text>
    </>
  );
}

async function render(element: React.ReactElement) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(element);
  });
  return tree;
}

describe('ThemeProvider', () => {
  const systemScheme = jest.mocked(useColorScheme);
  afterEach(() => systemScheme.mockReset().mockReturnValue('light'));

  test.each([
    ['light', 'light', lightColors, 'dark-content'],
    ['dark', 'dark', darkColors, 'light-content'],
    // No preference: dark, as the app was before light mode (ADR-0023).
    [null, 'dark', darkColors, 'light-content'],
  ] as const)('system %s → %s theme', async (system, scheme, colors, barStyle) => {
    systemScheme.mockReturnValue(system);
    const tree = await render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    const probe = tree.root.findByProps({ testID: 'probe' });
    expect(probe.props.children).toEqual([scheme, ' ', colors.background]);
    expect(probe.props.style).toEqual({ color: colors.textPrimary });
    expect(tree.root.findByType(StatusBar).props.barStyle).toBe(barStyle);
  });

  test('restyles live when the system appearance changes, reusing each theme’s sheet', async () => {
    systemScheme.mockReturnValue('dark');
    // A new element each time: React skips re-rendering an identical one.
    const element = () => (
      <ThemeProvider>
        <Probe />
      </ThemeProvider>
    );
    const tree = await render(element());
    const darkStyle = tree.root.findByProps({ testID: 'probe' }).props.style;

    systemScheme.mockReturnValue('light');
    await ReactTestRenderer.act(async () => tree.update(element()));
    expect(tree.root.findByProps({ testID: 'probe' }).props.style).toEqual({ color: lightColors.textPrimary });

    systemScheme.mockReturnValue('dark');
    await ReactTestRenderer.act(async () => tree.update(element()));
    expect(tree.root.findByProps({ testID: 'probe' }).props.style).toBe(darkStyle); // cached, not rebuilt
  });
});
