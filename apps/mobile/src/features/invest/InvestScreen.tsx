import React, { memo, useEffect, useRef } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { StreamBenchPanel, renderOptOn, streamTap, useTraceRender } from '@pocketly/bench-app';
import { PRICE_MARKETS } from '@pocketly/core-contract';
import type { PriceStats } from '@pocketly/core-contract';
import { AppHeader } from '../../components/AppHeader';
import { NoticeBanner } from '../../components/NoticeBanner';
import { TAB_BAR_HEIGHT } from '../../components/TabBar';
import { ArrowDown, ArrowUp, Bell, ShoppingBag, WifiOff, Zap } from '../../components/icons';
import type { RootStackParamList } from '../../navigation';
import { radius, spacing, type } from '../../theme/tokens';
import { ComingSoonButton, MarketAvatar, Sparkline } from './components';
import { changeBps, formatBps, formatUsdt } from './format';
import { useInvest } from './InvestProvider';
import { priceStore, useMarketPrice } from './priceStore';
import { ThemedStatusBar, makeStyles, useTheme } from '../../theme/theme';
import { FONT_CAP, useLargeText } from '../../theme/scale';
import { useReducedMotion } from '../../theme/motion';

/**
 * F10 Invest tab (FR-INV-01, FR-INV-03; design: "Live Market Stream"): the ten markets with a
 * sparkline, the live price in USDT that flashes green or red, and the 24h change. While the
 * connection is down the prices are greyed with "Last updated". Trading is "Coming soon"
 * (ADR-0019 §9). Opening the tab starts the shared stream (ADR-0019 §8).
 */

/** hh:mm:ss on the device clock (prices move by the second). */
export function formatClock(ms: number): string {
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
}

/** A row's avatar, code, live dot and name: the part of a row that a price batch doesn't change. */
function RowIdentity({ code, name, index, stale }: { code: string; name: string; index: number; stale: boolean }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const large = useLargeText();
  return (
    <>
      <MarketAvatar code={code} index={index} />
      <View style={styles.names}>
        <View style={styles.codeRow}>
          <Text style={styles.code} numberOfLines={1}>
            {code}
          </Text>
          <View style={[styles.dot, { backgroundColor: stale ? colors.textMuted : colors.primary }]} />
        </View>
        <Text style={styles.name} numberOfLines={large ? 2 : 1}>
          {name}
        </Text>
      </View>
    </>
  );
}
/** The lighter rendering (ADR-0021): the identity skips the batch's re-render. */
const MemoRowIdentity = memo(RowIdentity);

export const MarketRow = memo(function MarketRowView({
  code,
  name,
  index,
  price,
  stats,
  spark,
  stale,
  onPress,
}: {
  code: string;
  name: string;
  index: number;
  price?: number;
  stats?: PriceStats;
  spark?: number[];
  stale: boolean;
  onPress: (code: string) => void;
}) {
  const styles = useStyles();
  const large = useLargeText();
  const { colors } = useTheme();
  const flash = useRef(new Animated.Value(0)).current;
  const previous = useRef<number | undefined>(undefined);
  const up = useRef(true);
  const lastTick = useRef<'up' | 'down' | undefined>(undefined);
  const reducedMotion = useReducedMotion();
  // NFR-A11Y-03: the last tick's direction as a shape, not only the flash's color. Worked out in
  // render from the previous price, so the arrow comes with the new price and costs no extra render.
  if (price !== undefined && previous.current !== undefined && price !== previous.current) {
    lastTick.current = price > previous.current ? 'up' : 'down';
  }
  useEffect(() => {
    if (price === undefined) return;
    if (previous.current !== undefined && price !== previous.current) up.current = price > previous.current;
    // No flash with reduced motion: the new price and the arrow show the change.
    if (previous.current !== undefined && price !== previous.current && !reducedMotion) {
      flash.setValue(1);
      // FR-INV-01: the flash runs on the UI thread (native driver); JS only starts it.
      Animated.timing(flash, { toValue: 0, duration: 450, useNativeDriver: true }).start();
    }
    previous.current = price;
  }, [price, flash, reducedMotion]);

  const shown = price ?? stats?.last;
  const change = stats && shown !== undefined ? changeBps(stats.open, shown) : undefined;
  const positive = (change ?? 0) >= 0;
  return (
    <Pressable
      style={styles.row}
      onPress={() => onPress(code)}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${shown !== undefined ? `${formatUsdt(shown)} USDT` : 'loading'}${change !== undefined ? `, ${formatBps(change)} in 24 hours` : ''}${stale ? ', not live' : ''}`}
      testID={`invest-row-${code}`}
    >
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.flash, { backgroundColor: up.current ? colors.primaryDim : colors.dangerDim, opacity: flash }]}
      />
      {/* renderOpt=off (perf only, the rendering before ADR-0021) calls RowIdentity as a function: the same elements, inline, as shipped. */}
      {renderOptOn() ? <MemoRowIdentity code={code} name={name} index={index} stale={stale} /> : RowIdentity({ code, name, index, stale })}
      {/* ADR-0024: at large text sizes the decorative sparkline gives its width to the name and price. */}
      {!large && <Sparkline closes={spark ?? []} live={price} up={positive} />}
      <View style={styles.prices}>
        <View style={styles.priceLine}>
          {lastTick.current && (
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID={`invest-tick-${code}-${lastTick.current}`}>
              {lastTick.current === 'up' ? <ArrowUp color={colors.primary} size={12} strokeWidth={3} /> : <ArrowDown color={colors.danger} size={12} strokeWidth={3} />}
            </View>
          )}
          <Text style={[styles.price, stale && styles.stale]} testID={`invest-price-${code}`}>
            {shown !== undefined ? formatUsdt(shown) : '—'}
          </Text>
        </View>
        {change !== undefined ? (
          <Text style={[styles.change, { color: positive ? colors.primary : colors.danger, backgroundColor: positive ? colors.primaryDim : colors.dangerDim }]}>
            {formatBps(change)}
          </Text>
        ) : (
          <Text style={styles.unit}>USDT</Text>
        )}
      </View>
    </Pressable>
  );
});

/**
 * The lighter rendering (ADR-0021): a row that reads its own market from priceStore, so
 * a batch re-renders the rows whose price changed and not the screen; paused while the screen is
 * covered (the asset detail on top), so nothing under the detail renders.
 */
const LiveMarketRow = memo(function LiveMarketRowView(props: Omit<React.ComponentProps<typeof MarketRow>, 'price'>) {
  const price = useMarketPrice(props.code, { enabled: true, paused: !useIsFocused() });
  return <MarketRow {...props} price={price} />;
});

const LiveTickerChip = memo(function LiveTickerChipView({ code, stats }: { code: string; stats?: PriceStats }) {
  const price = useMarketPrice(code, { enabled: true, paused: !useIsFocused() });
  return <TickerChip code={code} price={price} stats={stats} />;
});

function TickerChip({ code, price, stats }: { code: string; price?: number; stats?: PriceStats }) {
  const styles = useStyles();
  const large = useLargeText();
  const { colors } = useTheme();
  const shown = price ?? stats?.last;
  const change = stats && shown !== undefined ? changeBps(stats.open, shown) : undefined;
  const positive = (change ?? 0) >= 0;
  return (
    <View
      style={large ? styles.chipLarge : styles.chip}
      testID={`invest-chip-${code}`}
      accessible // one stop, worded like the market rows
      accessibilityLabel={`${code}, ${shown !== undefined ? `${formatUsdt(shown)} USDT` : 'loading'}${change !== undefined ? `, ${formatBps(change)} in 24 hours` : ''}`}
    >
      <View style={[styles.dot, { backgroundColor: positive ? colors.primary : colors.danger }]} />
      <Text style={styles.chipCode}>{code}</Text>
      <Text style={styles.chipPrice}>{shown !== undefined ? formatUsdt(shown) : '—'}</Text>
      {change !== undefined && <Text style={[styles.chipChange, { color: positive ? colors.primary : colors.danger }]}>{formatBps(change)}</Text>}
    </View>
  );
}

export function InvestScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  useTraceRender('investRender'); // BM-05 diagnostic trace (perf builds with trace=true; a no-op otherwise)
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { state, start, reloadInfo } = useInvest();
  useEffect(start, [start]);
  const stale = state.connection !== 'LIVE';
  const opt = renderOptOn(); // ADR-0021: rows and chips read priceStore; renderOpt=off (perf only) as before
  const updatedAt = opt ? priceStore.updatedAt() : state.updatedAt;
  const open = React.useCallback(
    (code: string) => {
      streamTap('open'); // BM-05 tap mark (perf builds; a no-op in release)
      navigation.navigate('AssetDetail', { symbol: code });
    },
    [navigation],
  );

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <ThemedStatusBar />
      <ScrollView contentContainerStyle={styles.content} testID="invest-screen">
        <AppHeader subtitle="Invest" />

        {stale && (
          <View style={styles.reconnecting} accessibilityRole="alert" testID="invest-reconnecting">
            <WifiOff color={colors.tertiary} size={16} />
            <Text style={styles.reconnectingText}>Reconnecting…</Text>
            {updatedAt !== undefined && <Text style={styles.reconnectingTime}>Last updated {formatClock(updatedAt)}</Text>}
          </View>
        )}
        {state.infoError && <NoticeBanner notice={state.infoError} retrying={state.loadingInfo} onRetry={reloadInfo} testIdPrefix="invest-info" />}

        <View style={styles.chips}>
          {['BTC', 'ETH'].map((code) =>
            opt ? (
              <LiveTickerChip key={code} code={code} stats={state.stats[code]} />
            ) : (
              <TickerChip key={code} code={code} price={state.prices[code]} stats={state.stats[code]} />
            ),
          )}
        </View>

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle} maxFontSizeMultiplier={FONT_CAP.title}>Live Market Stream</Text>
            <Text style={styles.badge}>{PRICE_MARKETS.length} assets</Text>
            <Text style={styles.sectionRight}>Price · 24h (USDT)</Text>
          </View>
          <View style={styles.list}>
            {PRICE_MARKETS.map((m, i) =>
              opt ? (
                <LiveMarketRow
                  key={m.code}
                  code={m.code}
                  name={m.name}
                  index={i}
                  stats={state.stats[m.code]}
                  spark={state.sparks[m.code]}
                  stale={stale}
                  onPress={open}
                />
              ) : (
                <MarketRow
                  key={m.code}
                  code={m.code}
                  name={m.name}
                  index={i}
                  price={state.prices[m.code]}
                  stats={state.stats[m.code]}
                  spark={state.sparks[m.code]}
                  stale={stale}
                  onPress={open}
                />
              ),
            )}
          </View>
        </View>

        <View style={styles.trade} testID="invest-quick-trade">
          <View style={styles.tradeHeader}>
            <Zap color={colors.primary} size={16} />
            <Text style={styles.tradeTitle}>Quick Trade</Text>
            <Text style={styles.soonTag}>Coming soon</Text>
          </View>
          <View style={styles.tradeButtons}>
            <ComingSoonButton label="Buy & Sell" Icon={ShoppingBag} tone="buy" testID="invest-trade" />
            <ComingSoonButton label="Price Alert" Icon={Bell} testID="invest-alert" />
          </View>
        </View>

        <Text style={styles.footer} testID="invest-source">
          {state.source === 'LIVE' ? 'Prices from Binance, in USDT. Gold is PAXG, a gold-backed token.' : 'Simulated prices (developer menu), in USDT.'}
        </Text>
      </ScrollView>
      {/* BM-05 (perf builds, ADR-0020): Start and the probe, over the header; null in release. */}
      {StreamBenchPanel && <StreamBenchPanel />}
    </SafeAreaView>
  );
}

const mono = { fontVariant: ['tabular-nums'] as const };

const useStyles = makeStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.xl, paddingBottom: TAB_BAR_HEIGHT + spacing.xl },
  reconnecting: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.tertiaryDim,
  },
  reconnectingText: { color: colors.tertiary, fontWeight: '700' },
  reconnectingTime: { marginLeft: 'auto', color: colors.textSecondary, fontSize: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  // At large text sizes a chip keeps its content's width and wraps to the next line (ADR-0024).
  chipLarge: {
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipCode: { color: colors.textPrimary, fontWeight: '700', fontSize: 13 },
  chipPrice: { color: colors.textSecondary, fontSize: 12, ...mono },
  chipChange: { fontSize: 11, fontWeight: '700', ...mono },
  section: { gap: spacing.md },
  sectionHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  sectionTitle: { color: colors.textPrimary, ...type.section },
  badge: {
    color: colors.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
  },
  sectionRight: { marginLeft: 'auto', color: colors.textMuted, fontSize: 11 },
  list: { gap: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  flash: { borderRadius: radius.md },
  names: { flex: 1, gap: 2 },
  codeRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  code: { color: colors.textPrimary, fontWeight: '700', fontSize: 15 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  name: { color: colors.textSecondary, fontSize: 12 },
  prices: { alignItems: 'flex-end', gap: 4, minWidth: 92 },
  priceLine: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  price: { color: colors.textPrimary, fontWeight: '700', fontSize: 15, ...mono },
  stale: { color: colors.textMuted },
  change: { fontSize: 11, fontWeight: '700', paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.sm, overflow: 'hidden', ...mono },
  unit: { color: colors.textMuted, fontSize: 11 },
  trade: { gap: spacing.md, padding: spacing.lg, borderRadius: radius.lg, backgroundColor: colors.surface },
  tradeHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  tradeTitle: { color: colors.textPrimary, fontWeight: '700' },
  soonTag: {
    marginLeft: 'auto',
    color: colors.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
  },
  tradeButtons: { flexDirection: 'row', gap: spacing.md },
  footer: { color: colors.textMuted, fontSize: 12, textAlign: 'center' },
}));
