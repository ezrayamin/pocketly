import type { MinorUnits } from '@pocketly/core-contract';

/**
 * Display helpers for F10 (ADR-0019 §1): cents of USDT, never "$" (the app's own money is USD and
 * formatted by the core). Integer arithmetic only.
 */

function group(whole: number): string {
  return whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 7394629 → "73,946.29". */
export function formatUsdt(cents: MinorUnits): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${group(Math.trunc(abs / 100))}.${String(abs % 100).padStart(2, '0')}`;
}

/** Large amounts in cents → "1.18B", "24.37M", "48.6K" (two significant decimals, truncated). */
export function formatCompact(cents: MinorUnits): string {
  const whole = Math.trunc(cents / 100);
  for (const [unit, size] of [
    ['B', 1_000_000_000],
    ['M', 1_000_000],
    ['K', 1_000],
  ] as const) {
    if (whole >= size) {
      const hundredths = Math.trunc((whole * 100) / size);
      return `${Math.trunc(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}${unit}`;
    }
  }
  return formatUsdt(cents);
}

/** Whole base units → "16,033". */
export function formatUnits(units: number): string {
  return group(units);
}

/** Change from `from` to `to` in basis points, rounded toward zero (as the core's changeBps). */
export function changeBps(from: MinorUnits, to: MinorUnits): number {
  if (from <= 0) return 0;
  return Math.trunc(((to - from) * 10_000) / from) + 0;
}

/** 92 → "+0.92%", -7 → "-0.07%". */
export function formatBps(bps: number): string {
  const sign = bps > 0 ? '+' : bps < 0 ? '-' : '';
  const abs = Math.abs(bps);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}%`;
}

/** A signed USDT difference: "+676.29", "-12.00". */
export function formatSignedUsdt(cents: MinorUnits): string {
  return `${cents > 0 ? '+' : ''}${formatUsdt(cents)}`;
}
