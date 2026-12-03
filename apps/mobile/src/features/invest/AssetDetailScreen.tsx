import React, { memo, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { StreamBenchProbe, benchHistory, renderOptOn, streamTap, useTraceRender } from '@pocketly/bench-app';
import { PRICE_MARKETS } from '@pocketly/core-contract';
import type { PriceCandle, PriceRange, PriceStats } from '@pocketly/core-contract';
import { NoticeBanner } from '../../components/NoticeBanner';
import { Skeleton } from '../../components/Skeleton';
import { ArrowDownLeft, ArrowUpRight, Bell, ChevronLeft, WifiOff } from '../../components/icons';
import { core } from '../../core';
import type { RootStackParamList } from '../../navigation';
import { radius, spacing, type } from '../../theme/tokens';
import { toUserError, type UserError } from '../errors';
import { CandleChart, ComingSoonButton, LiveCandleChart, MarketAvatar } from './components';
import { changeBps, formatBps, formatCompact, formatSignedUsdt, formatUnits, formatUsdt } from './format';
import { formatClock } from './InvestScreen';
import { useInvest } from './InvestProvider';
import { priceStore, useMarketPrice } from './priceStore';
import { ThemedStatusBar, makeStyles, useTheme } from '../../theme/theme';
import { FONT_CAP } from '../../theme/scale';

type Props = NativeStackScreenProps<RootStackParamList, 'AssetDetail'>;

const RANGES: { range: PriceRange; label: string }[] = [
  { range: 'HOUR', label: '1H' },
  { range: 'DAY', label: '1D' },
  { range: 'WEEK', label: '1W' },
];

/** The newest candle follows the live price (FR-INV-02: a live chart, redrawn once per batch). */
function withLive(candles: PriceCandle[], price: number | undefined): PriceCandle[] {
  if (price === undefined || candles.length === 0) return candles;
  const last = candles[candles.length - 1];
  return [...candles.slice(0, -1), { ...last, close: price, high: Math.max(last.high, price), low: Math.min(last.low, price) }];
}

/**
 * F10 asset detail (FR-INV-02; design: "Asset Detail"): live price in USDT, the 24h change, a
 * candlestick chart with volume for 1H / 1D / 1W, and the 24h statistics. Uses the Invest tab's
 * stream (ADR-0019 §8). Trading is "Coming soon"; no order book or fundamentals (ADR-0019 §9).
 */
export function AssetDetailScreen({ route, navigation }: Props) {
  const styles = useStyles();
  const { colors } = useTheme();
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

  // The lighter rendering (ADR-0021) reads the price from priceStore, so a
  // batch re-renders this screen alone; it also redraws only the live candle per batch
  // (LiveCandleChart) and keeps the parts a batch doesn't change out of its re-render.
  const opt = renderOptOn();
  const livePrice = useMarketPrice(symbol, { enabled: opt });
  const price = opt ? livePrice : state.prices[symbol];
  const updatedAt = opt ? priceStore.updatedAt() : state.updatedAt;
  const stats = state.stats[symbol];
  const shown = price ?? stats?.last;
  const live = useMemo(() => (candles && !opt ? withLive(candles, price) : null), [candles, price, opt]);
  const change = stats && shown !== undefined ? changeBps(stats.open, shown) : undefined;
  const positive = (change ?? 0) >= 0;
  const stale = state.connection !== 'LIVE';

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <ThemedStatusBar />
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
        {/* renderOpt=off (perf only, the rendering before ADR-0021) calls these blocks as functions: the same elements, inline, as shipped. */}
        {opt ? <MemoIdentity symbol={symbol} index={index} name={market?.name} /> : Identity({ symbol, index, name: market?.name })}

        <View style={styles.priceBlock}>
          <View
            style={styles.priceRow}
            accessible // the price and its unit as one stop
            accessibilityLabel={shown !== undefined ? `Price ${formatUsdt(shown)} USDT${stale ? ', not live' : ''}` : 'Price loading'}
          >
            <Text style={[styles.price, stale && styles.stale]} maxFontSizeMultiplier={FONT_CAP.display} testID="asset-price">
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

        {stats && (opt ? <MemoStrip stats={stats} /> : Strip({ stats }))}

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
          ) : opt && candles ? (
            <LiveCandleChart candles={candles} price={price} width={width} />
          ) : live ? (
            <CandleChart candles={live} width={width} />
          ) : (
            <Skeleton width="100%" height={220} />
          )}
        </View>

        {stats && (opt ? <MemoGrid stats={stats} symbol={symbol} /> : Grid({ stats, symbol }))}

        <Text style={styles.footer}>
          {state.source === 'LIVE' ? 'Prices from Binance, in USDT.' : 'Simulated prices (developer menu), in USDT.'}
          {symbol === 'PAXG' ? ' PAXG is a gold-backed token, not the spot gold price.' : ''}
        </Text>
      </ScrollView>

      {opt ? <MemoTradeBar symbol={symbol} /> : TradeBar({ symbol })}
      {/* BM-05 (perf builds; null in release): the probe here too, so a run stuck on the detail is readable. */}
      {StreamBenchProbe && <StreamBenchProbe screen="detail" />}
    </SafeAreaView>
  );
}

/** The detail's blocks that a price batch doesn't change (only the market or the 24h stats do). */
function Identity({ symbol, index, name }: { symbol: string; index: number; name?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.identity}>
      <MarketAvatar code={symbol} index={Math.max(0, index)} size={40} />
      <View>
        <Text style={styles.name}>{name}</Text>
        <Text style={styles.pair}>{symbol} / USDT · Spot</Text>
      </View>
    </View>
  );
}

function Strip({ stats }: { stats: PriceStats }) {
  const styles = useStyles();
  return (
    <View style={styles.strip}>
      <Stat label="24h High" value={formatUsdt(stats.high)} />
      <Stat label="24h Low" value={formatUsdt(stats.low)} />
      <Stat label="24h Vol (USDT)" value={formatCompact(stats.quoteVolume)} />
    </View>
  );
}

function Grid({ stats, symbol }: { stats: PriceStats; symbol: string }) {
  const styles = useStyles();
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
}

function TradeBar({ symbol }: { symbol: string }) {
  const styles = useStyles();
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
}

const MemoIdentity = memo(Identity);
const MemoStrip = memo(Strip);
const MemoGrid = memo(Grid);
const MemoTradeBar = memo(TradeBar);

function Stat({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    // One element per stat, "24h High: 61,109.06": in a row of three, label then value per column.
    <View style={styles.stat} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <View style={styles.cell} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.cellValue}>{value}</Text>
    </View>
  );
}

const mono = { fontVariant: ['tabular-nums'] as const };

const useStyles = makeStyles((colors) => ({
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
  // NFR-A11Y-03: the chosen range has an outline, not only a color; every chip has the border so none resize.
  rangeChip: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  rangeChipActive: { backgroundColor: colors.primaryDim, borderColor: colors.primary },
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
}));
