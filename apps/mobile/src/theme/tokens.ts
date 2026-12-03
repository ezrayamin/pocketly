/**
 * Design tokens. Two palettes with the same keys (ADR-0023): `darkColors` from the Pocketly
 * design system (Primary #00E599 · Secondary #10B981 · Tertiary #F59E0B · Neutral #090D16) and
 * `lightColors`, derived from it for NFR-A11Y-04. Components get the current one from
 * `useTheme()` / `makeStyles()` (theme/theme.tsx), never by importing a palette directly
 * (bench screens excepted: they stay dark).
 *
 * Contrast (WCAG AA) is checked for both palettes by __tests__/Theme.test.tsx; a new color
 * needs a pair there.
 */
export interface Palette {
  background: string;
  surface: string;
  surfaceRaised: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primaryDim: string;
  onPrimary: string;
  secondary: string;
  tertiary: string;
  tertiaryDim: string;
  danger: string;
  dangerDim: string;
  skeleton: string;
  /** A faint fill over a surface: chips, neutral icon circles. */
  overlay: string;
  /** Progress-bar tracks. */
  track: string;
  /** Home's balance card: gradient stops, the fill shown before the gradient is measured, border. */
  balanceGradientStart: string;
  balanceGradientEnd: string;
  balanceCard: string;
  balanceCardBorder: string;
}

export type Scheme = 'dark' | 'light';

export const darkColors: Palette = {
  background: '#090D16',
  surface: '#121824',
  surfaceRaised: '#1A2130',
  border: '#232B3A',
  textPrimary: '#F2F5F9',
  textSecondary: '#8B95A7',
  textMuted: '#808B9D', // was #5E687A: 2.9–3.5:1, under AA (M5 audit)
  primary: '#00E599',
  primaryDim: 'rgba(0, 229, 153, 0.14)',
  onPrimary: '#03140D',
  secondary: '#10B981',
  tertiary: '#F59E0B',
  tertiaryDim: 'rgba(245, 158, 11, 0.16)',
  danger: '#FA8A8A', // was #F87171: 4.1:1 on its pill over the balance card (M5)
  dangerDim: 'rgba(250, 138, 138, 0.16)',
  skeleton: '#1C2433',
  overlay: 'rgba(255, 255, 255, 0.06)',
  track: 'rgba(255, 255, 255, 0.08)',
  balanceGradientStart: '#1B2E2A',
  balanceGradientEnd: '#111722',
  balanceCard: '#151F22',
  balanceCardBorder: '#2A3B37',
};

export const lightColors: Palette = {
  background: '#F4F6F9',
  surface: '#FFFFFF',
  surfaceRaised: '#EAEEF3',
  border: '#D5DCE5',
  textPrimary: '#0E1420',
  textSecondary: '#4A5566',
  textMuted: '#5D6878',
  primary: '#006E53',
  primaryDim: 'rgba(0, 110, 83, 0.10)',
  onPrimary: '#FFFFFF',
  secondary: '#04785A',
  tertiary: '#954808',
  tertiaryDim: 'rgba(149, 72, 8, 0.10)',
  danger: '#B42828',
  dangerDim: 'rgba(180, 40, 40, 0.08)',
  skeleton: '#E3E8EF',
  overlay: 'rgba(14, 20, 32, 0.05)',
  track: 'rgba(14, 20, 32, 0.10)',
  balanceGradientStart: '#E3F4EE',
  balanceGradientEnd: '#FFFFFF',
  balanceCard: '#F1F8F5',
  balanceCardBorder: '#C9E4DA',
};

export const palettes: Record<Scheme, Palette> = { dark: darkColors, light: lightColors };

/**
 * Invest market icons, in market order (BTC, ETH, BNB, SOL, PAXG, BCH, LTC, AAVE, LINK, AVAX): each
 * brand's color with its lightness moved until the letter is at least 4.5:1 on the icon's 15% tint
 * of itself over the surface or the background (Theme.test). Lighter in dark, darker in light.
 */
export const marketAvatarColors: Record<Scheme, readonly string[]> = {
  dark: ['#F7931A', '#748DEC', '#F3BA2F', '#14F195', '#D4AF37', '#8DC351', '#BFBBBB', '#C778B4', '#7090E6', '#EC6364'],
  light: ['#8F5105', '#2A50E2', '#7D5B07', '#076D42', '#755F19', '#4A6B25', '#655F5F', '#984084', '#2555D5', '#BC1718'],
};

/** People avatars: white initials on the fill, at least 4.5:1, the same in both themes (Theme.test). */
export const personAvatarColors: readonly string[] = ['#3B5BDB', '#7048E8', '#0A8560', '#C84D0A', '#C2255C', '#0D7F91', '#50810B', '#AE3EC9'];

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24 } as const;

export const radius = { sm: 8, md: 12, lg: 16, xl: 24, pill: 999 } as const;

export const type = {
  title: { fontSize: 20, fontWeight: '700' },
  section: { fontSize: 18, fontWeight: '700' },
  body: { fontSize: 15, fontWeight: '600' },
  caption: { fontSize: 12, fontWeight: '500' },
  overline: { fontSize: 11, fontWeight: '700', letterSpacing: 1.2 },
  balance: { fontSize: 40, fontWeight: '800', letterSpacing: -1 },
} as const;
