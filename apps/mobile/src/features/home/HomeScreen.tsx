import React, { useEffect, useRef } from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { UnlockMarksProbe, unlockMark } from '@pocketly/bench-app';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FullyDrawnMarker } from '../../FullyDrawnMarker';
import { useFirstScreenReady, useMarkFirstScreenReady } from '../../firstScreen';
import { AppHeader } from '../../components/AppHeader';
import { NoticeBanner } from '../../components/NoticeBanner';
import { TAB_BAR_HEIGHT } from '../../components/TabBar';
import { spacing } from '../../theme/tokens';
import { BalanceCard } from './components/BalanceCard';
import { QuickActions } from './components/QuickActions';
import { RecentActivity } from './components/RecentActivity';
import { staleNotice } from '../errors';
import { useHomeData } from './useHomeData';
import { ThemedStatusBar, makeStyles, useTheme } from '../../theme/theme';

/**
 * Home (F3). Balance card, hide/show (FR-HOME-02), quick actions, recent transactions (FR-HOME-04),
 * pull to refresh (FR-HOME-05). Money arriving shows as an app-wide banner (F9, NotificationsProvider),
 * which reloads Home. No live price card: Invest (F10) is a stretch feature, hidden until it ships
 * (product.md §7.1).
 */
export function HomeScreen({ refreshToken = 0, onSeeAll }: { refreshToken?: number; onSeeAll?: () => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { data, error, refreshing, balanceHidden, refresh, toggleBalanceHidden } = useHomeData();
  // Home showing real data is the app's first screen ready: deferred work (notifications) starts then.
  useMarkFirstScreenReady(data !== null);
  const firstScreenReady = useFirstScreenReady();
  // NFR-PERF-02 (perf bundles only): Home's data on screen, then the next frame.
  const shown = data !== null;
  useEffect(() => {
    if (!shown) return;
    unlockMark('home-shown');
    const frame = requestAnimationFrame(() => unlockMark('home-drawn'));
    return () => cancelAnimationFrame(frame);
  }, [shown]);

  // Reload when asked from outside (e.g. after the developer menu changed the backend).
  const firstToken = useRef(refreshToken);
  useEffect(() => {
    if (refreshToken !== firstToken.current) refresh();
  }, [refreshToken, refresh]);
  // A failed refresh, or a load the core answered from its replica (product §6.3).
  const notice = error ?? (data?.stale ? staleNotice(data.stale) : null);

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <ThemedStatusBar />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.surfaceRaised}
          />
        }
        testID="home-scroll"
      >
        <AppHeader subtitle="Wallet" />

        {notice && (
          <NoticeBanner
            notice={notice}
            syncedAt={data?.syncedAt}
            retrying={refreshing}
            onRetry={refresh}
            testIdPrefix="home"
          />
        )}

        <BalanceCard
          data={data}
          hidden={balanceHidden}
          refreshing={refreshing}
          onToggleHidden={toggleBalanceHidden}
          onRefresh={refresh}
        />
        <QuickActions />
        <RecentActivity items={data?.recent ?? null} now={data?.wallet.updatedAt ?? 0} onSeeAll={onSeeAll} />

        {/* BM-01: Home is "fully drawn" once it shows real data (the same moment as firstScreen's signal). */}
        {data && firstScreenReady && <FullyDrawnMarker />}
      </ScrollView>
      {/* NFR-PERF-02 (perf bundles only): outside the scroll view, so it's always on screen, where
          uiautomator can read it. */}
      {UnlockMarksProbe && <UnlockMarksProbe />}
    </SafeAreaView>
  );
}

const useStyles = makeStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.xl, paddingBottom: TAB_BAR_HEIGHT + spacing.xl },
}));
