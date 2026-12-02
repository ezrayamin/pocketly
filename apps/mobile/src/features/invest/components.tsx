import React, { memo, useMemo } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Line, Path, Rect } from 'react-native-svg';
import type { PriceCandle } from '@pocketly/core-contract';
import type { LucideIcon } from '../../components/icons';
import { radius, spacing, type Palette } from '../../theme/tokens';
import { makeStyles, useTheme } from '../../theme/theme';
import { FONT_CAP } from '../../theme/scale';

/** A lettered circle per market: no exchange or asset logos (ADR-0019 §1). */
const AVATAR_COLORS = ['#F7931A', '#627EEA', '#F3BA2F', '#14F195', '#D4AF37', '#8DC351', '#BFBBBB', '#B6509E', '#2A5ADA', '#E84142'];

export function MarketAvatar({ code, index, size = 36 }: { code: string; index: number; size?: number }) {
  const styles = useStyles();
  const color = AVATAR_COLORS[index % AVATAR_COLORS.length];
  return (
    // Decorative, like the people avatars: the name is always beside it.
    <View
      style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: `${color}26` }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Text style={[styles.avatarText, { color, fontSize: size * 0.42 }]}>{code.charAt(0)}</Text>
    </View>
  );
}

/** The last hour as a line; `live` replaces the newest close as prices arrive. */
export const Sparkline = memo(function Sparkline({
  closes,
  live,
  up,
  width = 72,
  height = 28,
}: {
  closes: number[];
  live?: number;
  up: boolean;
  width?: number;
  height?: number;
}) {
  const { colors } = useTheme();
  const d = useMemo(() => {
    const points = live !== undefined && closes.length > 0 ? [...closes.slice(0, -1), live] : closes;
    if (points.length < 2) return '';
    const min = Math.min(...points);
    const span = Math.max(1, Math.max(...points) - min);
    return points
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${((i / (points.length - 1)) * width).toFixed(1)},${(height - 2 - ((p - min) / span) * (height - 4)).toFixed(1)}`)
      .join(' ');
  }, [closes, live, width, height]);
  return (
    <Svg width={width} height={height}>
      {d ? <Path d={d} stroke={up ? colors.primary : colors.danger} strokeWidth={1.6} fill="none" /> : null}
    </Svg>
  );
});

/**
 * FR-INV-02: candlesticks over volume bars (design: asset detail). The newest candle follows the
 * live price; the chart redraws at most once per batch (4×/s).
 */
export const CandleChart = memo(function CandleChart({ candles, width, height = 220 }: { candles: PriceCandle[]; width: number; height?: number }) {
  const { colors } = useTheme();
  const shapes = useMemo(() => {
    if (candles.length === 0 || width <= 0) return null;
    const priceH = height * 0.74;
    const volTop = height * 0.8;
    const volH = height - volTop;
    const lo = Math.min(...candles.map((c) => c.low));
    const hi = Math.max(...candles.map((c) => c.high));
    const span = Math.max(1, hi - lo);
    const maxVol = Math.max(1, ...candles.map((c) => c.quoteVolume));
    const step = width / candles.length;
    const body = Math.max(1, step * 0.62);
    const y = (p: number) => 4 + (1 - (p - lo) / span) * (priceH - 8);
    return candles.map((c, i) => {
      const up = c.close >= c.open;
      const color = up ? colors.primary : colors.danger;
      const x = i * step + step / 2;
      const top = y(Math.max(c.open, c.close));
      const bottom = y(Math.min(c.open, c.close));
      const vh = (c.quoteVolume / maxVol) * volH;
      return (
        <React.Fragment key={c.t}>
          <Line x1={x} x2={x} y1={y(c.high)} y2={y(c.low)} stroke={color} strokeWidth={1} />
          <Rect x={x - body / 2} y={top} width={body} height={Math.max(1, bottom - top)} fill={color} />
          <Rect x={x - body / 2} y={height - vh} width={body} height={vh} fill={color} opacity={0.35} />
        </React.Fragment>
      );
    });
  }, [candles, width, height, colors]);
  return (
    <Svg width={width} height={height} testID="invest-candle-chart" accessibilityLabel={`Price chart, ${candles.length} candles`}>
      {shapes}
    </Svg>
  );
});

/** Where a chart's candles go: the price and volume scales and the slot width. */
interface ChartGeometry {
  width: number;
  height: number;
  count: number;
  lo: number;
  hi: number;
  maxVol: number;
}

/** One candle (wick, body, volume bar) in slot `i`: `CandleChart`'s drawing, for `LiveCandleChart`. */
function candleShape(c: PriceCandle, i: number, g: ChartGeometry, colors: Palette) {
  const priceH = g.height * 0.74;
  const volH = g.height - g.height * 0.8;
  const span = Math.max(1, g.hi - g.lo);
  const step = g.width / g.count;
  const body = Math.max(1, step * 0.62);
  const y = (p: number) => 4 + (1 - (p - g.lo) / span) * (priceH - 8);
  const up = c.close >= c.open;
  const color = up ? colors.primary : colors.danger;
  const x = i * step + step / 2;
  const top = y(Math.max(c.open, c.close));
  const bottom = y(Math.min(c.open, c.close));
  const vh = (c.quoteVolume / g.maxVol) * volH;
  return (
    <React.Fragment key={c.t}>
      <Line x1={x} x2={x} y1={y(c.high)} y2={y(c.low)} stroke={color} strokeWidth={1} />
      <Rect x={x - body / 2} y={top} width={body} height={Math.max(1, bottom - top)} fill={color} />
      <Rect x={x - body / 2} y={g.height - vh} width={body} height={vh} fill={color} opacity={0.35} />
    </React.Fragment>
  );
}

/** Every candle but the newest: re-renders only when the history, the size or a scale changes. */
const PastCandles = memo(function PastCandles({ candles, width, height, count, lo, hi, maxVol }: { candles: PriceCandle[] } & ChartGeometry) {
  const { colors } = useTheme();
  const g = { width, height, count, lo, hi, maxVol };
  return <>{candles.slice(0, -1).map((c, i) => candleShape(c, i, g, colors))}</>;
});

/**
 * The same chart as `CandleChart` with the newest candle at the live `price`, drawn so that a batch
 * redraws only that candle (ADR-0021). `candles` is the loaded
 * history, unchanged between batches. The scales are those of the history with the live candle in
 * it, as in `CandleChart`; they change, and the past candles with them, only when the live price
 * leaves the history's range.
 */
export const LiveCandleChart = memo(function LiveCandleChart({ candles, price, width, height = 220 }: { candles: PriceCandle[]; price?: number; width: number; height?: number }) {
  const { colors } = useTheme();
  const base = useMemo(
    () => ({
      lo: Math.min(...candles.map((c) => c.low)),
      hi: Math.max(...candles.map((c) => c.high)),
      maxVol: Math.max(1, ...candles.map((c) => c.quoteVolume)),
    }),
    [candles],
  );
  const last = candles[candles.length - 1];
  if (!last || width <= 0) {
    return <Svg width={width} height={height} testID="invest-candle-chart" accessibilityLabel={`Price chart, ${candles.length} candles`} />;
  }
  const live = price === undefined ? last : { ...last, close: price, high: Math.max(last.high, price), low: Math.min(last.low, price) };
  const g: ChartGeometry = { width, height, count: candles.length, lo: Math.min(base.lo, live.low), hi: Math.max(base.hi, live.high), maxVol: base.maxVol };
  return (
    <Svg width={width} height={height} testID="invest-candle-chart" accessibilityLabel={`Price chart, ${candles.length} candles`}>
      <PastCandles candles={candles} {...g} />
      {candleShape(live, candles.length - 1, g, colors)}
    </Svg>
  );
});

/** Trading isn't part of F10 (ADR-0019 §9): the design's buttons, visibly off. */
export function ComingSoonButton({ label, Icon, tone = 'neutral', testID }: { label: string; Icon?: LucideIcon; tone?: 'buy' | 'sell' | 'neutral'; testID: string }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const color = tone === 'buy' ? colors.primary : tone === 'sell' ? colors.danger : colors.textSecondary;
  return (
    <Pressable
      disabled
      style={[styles.soon, { borderColor: `${color}55` }]}
      accessibilityRole="button"
      accessibilityState={{ disabled: true }}
      accessibilityLabel={`${label}, coming soon`}
      testID={testID}
    >
      {Icon ? <Icon color={color} size={16} /> : null}
      <Text style={[styles.soonText, { color }]} maxFontSizeMultiplier={FONT_CAP.control} numberOfLines={1} adjustsFontSizeToFit>
        {label}
      </Text>
    </Pressable>
  );
}

const useStyles = makeStyles(() => ({
  avatar: { alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontWeight: '800' },
  soon: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm, // ADR-0024: the label shrinks to fit inside the pill, not past its border
    borderRadius: radius.pill,
    borderWidth: 1,
    opacity: 0.55,
  },
  soonText: { fontWeight: '700', fontSize: 14, flexShrink: 1 },
}));
