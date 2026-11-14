import React, { memo, useEffect, useState } from 'react';
import { Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { benchHistory, streamTap, useTraceRender } from '@pocketly/bench-app';
import { PRICE_MARKETS } from '@pocketly/core-contract';
import type { PriceCandle, PriceRange, PriceStats } from '@pocketly/core-contract';
import { NoticeBanner } from '../../components/NoticeBanner';
import { Skeleton } from '../../components/Skeleton';
import { ArrowDownLeft, ArrowUpRight, Bell, ChevronLeft, WifiOff } from '../../components/icons';
import { core } from '../../core';
import type { RootStackParamList } from '../../navigation';
import { colors, radius, spacing, type } from '../../theme/tokens';
import { toUserError, type UserError } from '../errors';
import { ComingSoonButton, LiveCandleChart, MarketAvatar } from './components';
import { changeBps, formatBps, formatCompact, formatSignedUsdt, formatUnits, formatUsdt } from './format';
import { formatClock } from './InvestScreen';
import { useInvest } from './InvestProvider';
import { priceStore, useMarketPrice } from './priceStore';

type Props = NativeStackScreenProps<RootStackParamList, 'AssetDetail'>;

const RANGES: { range: PriceRange; label: string }[] = [
  { range: 'HOUR', label: '1H' },
  { range: 'DAY', label: '1D' },
  { range: 'WEEK', label: '1W' },
];

/**
 * F10 asset detail (FR-INV-02; design: "Asset Detail"): live price in USDT, the 24h change, a
 * candlestick chart with volume for 1H / 1D / 1W, and the 24h statistics. Uses the Invest tab's
 * stream (ADR-0019 §8). Trading is "Coming soon"; no order book or fundamentals (ADR-0019 §9).
 * The price comes from priceStore, so a batch re-renders this screen alone; the chart redraws only
 * the live candle, and the blocks a batch doesn't change are memoized (ADR-0021).
 */
export function AssetDetailScreen({ route, navigation }: Props) {
  useTraceRender('detailRender'); // BM-05 diagnostic trace (perf builds with trace=true; a no-op otherwise)
  const { symbol } = route.params;
  const index = PRICE_MARKETS.findIndex((m) => m.code === symbol);
  const market = PRICE_MARKETS[index];
  const { state, infoSource } = useInvest();
  const [range, setRange] = useState<PriceRange>('DAY');
  // BM-05 (perf builds): the run's preloaded candles, so opening the detail doesn't generate them
  // (ADR-0020 §5). Always undefined in release.
  const [candles, setCandles] = useState<PriceCandle[] | null>(() => benchHistory(symbol, 'DAY') ?? null);
  const [error, setError] = useState<UserError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const preloaded = benchHistory(symbol, range);
    if (preloaded) {
      setCandles(preloaded);
      setError(null);
      return;
    }
    let cancelled = false;
    setCandles(null);
    setError(null);
    core.getPriceHistory(symbol, range, infoSource).then(
      (h) => !cancelled && setCandles(h.candles),
      (e: unknown) => !cancelled && setError(toUserError(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [symbol, range, infoSource, attempt]);

  const price = useMarketPrice(symbol);
  const updatedAt = priceStore.updatedAt();
  const stats = state.stats[symbol];
  const shown = price ?? stats?.last;
  const change = stats && shown !== undefined ? changeBps(stats.open, shown) : undefined;
  const positive = (change ?? 0) >= 0;
  const stale = state.connection !== 'LIVE';

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Pressable
          onPress={() => {
            streamTap('back'); // BM-05 tap mark (perf builds; a no-op in release)
            navigation.goBack();
          }}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={styles.back}
          testID="asset-back"
        >
          <ChevronLeft color={colors.textPrimary} size={24} />
        </Pressable>
        <Text style={styles.headerTitle} accessibilityRole="header">
          {market?.name ?? symbol}
        </Text>
        <View style={styles.back} />
      </View>

      <ScrollView contentContainerStyle={styles.content} testID="asset-detail">
        <Identity symbol={symbol} index={index} name={market?.name} />

        <View style={styles.priceBlock}>
          <View style={styles.priceRow}>
            <Text style={[styles.price, stale && styles.stale]} testID="asset-price">
              {shown !== undefined ? formatUsdt(shown) : '—'}
            </Text>
            <Text style={styles.unit}>USDT</Text>
          </View>
          {stats && shown !== undefined && change !== undefined && (
            <Text style={[styles.change, { color: positive ? colors.primary : colors.danger }]} testID="asset-change">
              {formatSignedUsdt(shown - stats.open)} ({formatBps(change)}) <Text style={styles.changeHint}>past 24 hours</Text>
            </Text>
          )}
          {stale && (
            <View style={styles.staleRow} testID="asset-reconnecting">
              <WifiOff color={colors.tertiary} size={14} />
              <Text style={styles.staleText}>
                Reconnecting…{updatedAt !== undefined ? ` Last updated ${formatClock(updatedAt)}` : ''}
              </Text>
            </View>
          )}
        </View>

        {stats && <Strip stats={stats} />}

        <View style={styles.ranges} accessibilityRole="tablist">
          {RANGES.map(({ range: r, label }) => (
            <Pressable
              key={r}
              onPress={() => setRange(r)}
              style={[styles.rangeChip, r === range && styles.rangeChipActive]}
              accessibilityRole="tab"
              accessibilityState={{ selected: r === range }}
              testID={`asset-range-${label}`}
            >
              <Text style={[styles.rangeText, r === range && styles.rangeTextActive]}>{label}</Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.chartCard} onLayout={(e) => setWidth(e.nativeEvent.layout.width - spacing.md * 2)}>
          {error ? (
            <NoticeBanner notice={error} retrying={false} onRetry={() => setAttempt((n) => n + 1)} testIdPrefix="asset-chart" />
          ) : candles ? (
            <LiveCandleChart candles={candles} price={price} width={width} />
          ) : (
            <Skeleton width="100%" height={220} />
          )}
        </View>

        {stats && <Grid stats={stats} symbol={symbol} />}

        <Text style={styles.footer}>
          {state.source === 'LIVE' ? 'Prices from Binance, in USDT.' : 'Simulated prices (developer menu), in USDT.'}
          {symbol === 'PAXG' ? ' PAXG is a gold-backed token, not the spot gold price.' : ''}
        </Text>
      </ScrollView>

      <TradeBar symbol={symbol} />
    </SafeAreaView>
  );
}

/** The detail's blocks that a price batch doesn't change (only the market or the 24h stats do). */
const Identity = memo(function Identity({ symbol, index, name }: { symbol: string; index: number; name?: string }) {
  return (
    <View style={styles.identity}>
      <MarketAvatar code={symbol} index={Math.max(0, index)} size={40} />
      <View>
        <Text style={styles.name}>{name}</Text>
        <Text style={styles.pair}>{symbol} / USDT · Spot</Text>
      </View>
    </View>
  );
});

const Strip = memo(function Strip({ stats }: { stats: PriceStats }) {
  return (
    <View style={styles.strip}>
      <Stat label="24h High" value={formatUsdt(stats.high)} />
      <Stat label="24h Low" value={formatUsdt(stats.low)} />
      <Stat label="24h Vol (USDT)" value={formatCompact(stats.quoteVolume)} />
    </View>
  );
});

const Grid = memo(function Grid({ stats, symbol }: { stats: PriceStats; symbol: string }) {
  return (
    <View style={styles.grid} testID="asset-stats">
      <Text style={styles.gridTitle}>24h statistics</Text>
      <View style={styles.gridRow}>
        <Cell label="24h High" value={`${formatUsdt(stats.high)} USDT`} />
        <Cell label="24h Low" value={`${formatUsdt(stats.low)} USDT`} />
      </View>
      <View style={styles.gridRow}>
        <Cell label="24h Volume" value={`${formatUnits(stats.volume)} ${symbol}`} />
        <Cell label="24h Turnover" value={`${formatCompact(stats.quoteVolume)} USDT`} />
      </View>
    </View>
  );
});

const TradeBar = memo(function TradeBar({ symbol }: { symbol: string }) {
  return (
    <>
      <View style={styles.bar} testID="asset-trade-bar">
        <ComingSoonButton label="Alert" Icon={Bell} testID="asset-alert" />
        <ComingSoonButton label={`Buy ${symbol}`} Icon={ArrowUpRight} tone="buy" testID="asset-buy" />
        <ComingSoonButton label={`Sell ${symbol}`} Icon={ArrowDownLeft} tone="sell" testID="asset-sell" />
      </View>
      <Text style={styles.soon}>Trading is coming soon.</Text>
    </>
  );
});


function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.cell} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.cellValue}>{value}</Text>
    </View>
  );
}

const mono = { fontVariant: ['tabular-nums'] as const };

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  back: { width: 32 },
  headerTitle: { flex: 1, textAlign: 'center', color: colors.textPrimary, ...type.body },
  content: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  name: { color: colors.textPrimary, fontWeight: '700', fontSize: 16 },
  pair: { color: colors.textSecondary, fontSize: 12 },
  priceBlock: { gap: spacing.xs },
  priceRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  price: { color: colors.textPrimary, fontSize: 34, fontWeight: '800', letterSpacing: -0.5, ...mono },
  stale: { color: colors.textMuted },
  unit: { color: colors.textSecondary, fontWeight: '700' },
  change: { fontSize: 13, fontWeight: '700', ...mono },
  changeHint: { color: colors.textMuted, fontWeight: '600' },
  staleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  staleText: { color: colors.tertiary, fontSize: 12 },
  strip: { flexDirection: 'row', padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surface },
  stat: { flex: 1, gap: 2 },
  statLabel: { color: colors.textMuted, fontSize: 11 },
  statValue: { color: colors.textPrimary, fontSize: 13, fontWeight: '700', ...mono },
  ranges: { flexDirection: 'row', gap: spacing.sm },
  rangeChip: { paddingHorizontal: spacing.lg, paddingVertical: spacing.xs, borderRadius: radius.pill, backgroundColor: colors.surface },
  rangeChipActive: { backgroundColor: colors.primaryDim },
  rangeText: { color: colors.textSecondary, fontWeight: '700', fontSize: 12 },
  rangeTextActive: { color: colors.primary },
  chartCard: { padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surface, minHeight: 244, justifyContent: 'center' },
  grid: { gap: spacing.sm },
  gridTitle: { color: colors.textPrimary, ...type.body },
  gridRow: { flexDirection: 'row', gap: spacing.sm },
  cell: { flex: 1, gap: 4, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surface },
  cellValue: { color: colors.textPrimary, fontSize: 15, fontWeight: '700', ...mono },
  footer: { color: colors.textMuted, fontSize: 12, textAlign: 'center' },
  bar: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  soon: { color: colors.textMuted, fontSize: 11, textAlign: 'center', paddingVertical: spacing.xs },
});
