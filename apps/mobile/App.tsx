import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DarkTheme, DefaultTheme, NavigationContainer, useNavigationContainerRef, type Theme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { BenchScreen, configureRenderOpt, configureStreamBench } from '@pocketly/bench-app';
import { TabBar, type TabKey } from './src/components/TabBar';
import { DEV_TOOLS_ENABLED } from './src/devtools';
import { AuthGate, useAppLocked } from './src/features/auth/AuthGate';
import { BiometricSetupScreen } from './src/features/auth/BiometricSetupScreen';
import { DevMenu } from './src/features/devmenu/DevMenu';
import { devLinks } from './src/features/devmenu/devLinkQueue';
import { applyDevLink } from './src/features/devmenu/devLinks';
import { HistoryScreen } from './src/features/history/HistoryScreen';
import { TransactionDetailScreen } from './src/features/history/TransactionDetailScreen';
import { HomeScreen } from './src/features/home/HomeScreen';
import { NotificationsProvider } from './src/features/notifications/NotificationsProvider';
import { NotificationsScreen } from './src/features/notifications/NotificationsScreen';
import { AssetDetailScreen } from './src/features/invest/AssetDetailScreen';
import { InvestProvider } from './src/features/invest/InvestProvider';
import { InvestScreen } from './src/features/invest/InvestScreen';
import { ProfileScreen } from './src/features/profile/ProfileScreen';
import { MyQrScreen } from './src/features/qr/MyQrScreen';
import { QrAmountScreen } from './src/features/qr/QrAmountScreen';
import { QrResultScreen } from './src/features/qr/QrResultScreen';
import { QrReviewScreen } from './src/features/qr/QrReviewScreen';
import { QrScanScreen } from './src/features/qr/QrScanScreen';
import { SendAmountScreen } from './src/features/send/SendAmountScreen';
import { onTransferFinished } from './src/features/send/sendEvents';
import { SendPinScreen } from './src/features/send/SendPinScreen';
import { SendRecipientScreen } from './src/features/send/SendRecipientScreen';
import { SendResultScreen } from './src/features/send/SendResultScreen';
import { SendReviewScreen } from './src/features/send/SendReviewScreen';
import { TopUpAmountScreen } from './src/features/topup/TopUpAmountScreen';
import { TopUpMethodScreen } from './src/features/topup/TopUpMethodScreen';
import { TopUpResultScreen } from './src/features/topup/TopUpResultScreen';
import { TopUpReviewScreen } from './src/features/topup/TopUpReviewScreen';
import { applyLaunchArgs, needsSetup, parseLaunchArgs, type LaunchArgs } from './src/launchArgs';
import type { RootStackParamList } from './src/navigation';
import { ThemeProvider, makeStyles, useTheme } from './src/theme/theme';
import type { Palette, Scheme } from './src/theme/tokens';

const Stack = createNativeStackNavigator<RootStackParamList>();

function navTheme(scheme: Scheme, colors: Palette): Theme {
  const base = scheme === 'light' ? DefaultTheme : DarkTheme;
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: colors.primary,
      background: colors.background,
      card: colors.surface,
      text: colors.textPrimary,
      border: colors.border,
    },
  };
}

function MainApp({ initialTab, lockSkipped = false }: { initialTab: TabKey; lockSkipped?: boolean }) {
  const [tab, setTab] = useState<TabKey>(initialTab);
  // History mounts on first visit, then stays mounted (keeps its list and scroll) like Home.
  const [historyVisited, setHistoryVisited] = useState(initialTab === 'history');
  // Invest (F10) mounts on first visit too; mounting it starts the price stream (ADR-0019 §8).
  const [investVisited, setInvestVisited] = useState(initialTab === 'invest');
  const [historyScrollToTop, setHistoryScrollToTop] = useState(0);
  const [devMenuOpen, setDevMenuOpen] = useState(false);
  // A Modal is its own window, above the lock screen: keep it hidden while locked.
  const locked = useAppLocked();
  // Bumped when the developer menu closes or a dev link changes the backend, so Home and
  // History reload from it.
  const [homeRefresh, setHomeRefresh] = useState(0);

  const navigationRef = useNavigationContainerRef<RootStackParamList>();
  const styles = useStyles();
  const { scheme, colors } = useTheme();
  const theme = useMemo(() => navTheme(scheme, colors), [scheme, colors]);

  const selectTab = (next: TabKey) => {
    // Pay opens the scanner over the current tab, not a tab of its own (product §7.3 rule 1).
    if (next === 'pay') {
      if (navigationRef.isReady()) navigationRef.navigate('QrScan');
      return;
    }
    if (next === tab) {
      // product.md §7.3 rule 5: tapping the active tab again scrolls its list to the top.
      if (next === 'history') setHistoryScrollToTop((n) => n + 1);
      return;
    }
    if (next === 'history') setHistoryVisited(true);
    if (next === 'invest') setInvestVisited(true);
    setTab(next);
  };

  // FR-TRF-07: a finished transfer reloads Home and History behind the result screen.
  useEffect(() => onTransferFinished(() => setHomeRefresh((n) => n + 1)), []);

  // pocketly://dev/... links (ADR-0008): scriptable dev controls for Maestro and runners. They
  // wait in devLinks while the app is locked or covered, then fire once (devLinkQueue.ts).
  useEffect(() => {
    if (!DEV_TOOLS_ENABLED || locked) return;
    return devLinks.attach((url) => {
      applyDevLink(url).then(
        (result) => {
          if (!result) return;
          console.info(`[Pocketly] dev link ${result.action}: ${result.detail}`);
          if (result.action === 'scan' && navigationRef.isReady()) {
            navigationRef.navigate('QrScan', { code: result.detail });
          }
          setHomeRefresh((n) => n + 1);
        },
        (e: unknown) => console.warn(`[Pocketly] dev link rejected: ${url}`, e),
      );
    });
  }, [locked, navigationRef]);
  // Logout, "Forgot PIN" and reset onboarding unmount the app: links waiting behind the lock go too.
  useEffect(() => () => devLinks.clear(), []);

  const tabs = () => (
    <View style={styles.root}>
      {/* Home stays mounted (keeps its state and scroll) while another tab is shown. */}
      <View style={[styles.screen, tab !== 'home' && styles.hidden]}>
        <HomeScreen refreshToken={homeRefresh} onSeeAll={() => selectTab('history')} />
      </View>
      {historyVisited && (
        <View style={[styles.screen, tab !== 'history' && styles.hidden]}>
          <HistoryScreen reloadToken={homeRefresh} scrollToTopToken={historyScrollToTop} />
        </View>
      )}
      {investVisited && (
        <View style={[styles.screen, tab !== 'invest' && styles.hidden]}>
          <InvestScreen />
        </View>
      )}
      {tab === 'profile' && (
        <View style={styles.screen}>
          <ProfileScreen onOpenDevMenu={() => setDevMenuOpen(true)} lockSkipped={lockSkipped} />
        </View>
      )}
      <TabBar active={tab} onSelect={selectTab} />
    </View>
  );

  return (
    <SafeAreaProvider>
      {/* F9: banners wait while the lock screen, the privacy cover or the developer menu is up (ADR-0017 §4). */}
      <InvestProvider>
      <NotificationsProvider
        held={locked || devMenuOpen}
        refreshToken={homeRefresh}
        onNew={() => setHomeRefresh((n) => n + 1)}
        onView={(n) => {
          if (navigationRef.isReady())
            navigationRef.navigate('TransactionDetail', { id: n.transaction.id, tx: n.transaction });
        }}
      >
        <NavigationContainer theme={theme} ref={navigationRef}>
          <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
            <Stack.Screen name="Tabs">{tabs}</Stack.Screen>
            <Stack.Screen name="TransactionDetail" component={TransactionDetailScreen} />
            <Stack.Screen name="BiometricSetup" component={BiometricSetupScreen} />
            <Stack.Screen name="SendRecipient" component={SendRecipientScreen} />
            <Stack.Screen name="SendAmount" component={SendAmountScreen} />
            <Stack.Screen name="SendReview" component={SendReviewScreen} />
            <Stack.Screen name="SendPin" component={SendPinScreen} />
            {/* A result can't be swiped back into the flow: Back goes Home (product §7.3 rule 3). */}
            <Stack.Screen name="SendResult" component={SendResultScreen} options={{ gestureEnabled: false }} />
            <Stack.Screen name="TopUpAmount" component={TopUpAmountScreen} />
            <Stack.Screen name="TopUpMethod" component={TopUpMethodScreen} />
            <Stack.Screen name="TopUpReview" component={TopUpReviewScreen} />
            <Stack.Screen name="TopUpResult" component={TopUpResultScreen} options={{ gestureEnabled: false }} />
            {/* Pay is a full-screen modal over the tab it was opened from (product §7.3 rule 1). */}
            <Stack.Screen name="QrScan" component={QrScanScreen} options={{ presentation: 'fullScreenModal' }} />
            <Stack.Screen name="QrAmount" component={QrAmountScreen} />
            <Stack.Screen name="QrReview" component={QrReviewScreen} />
            <Stack.Screen name="QrResult" component={QrResultScreen} options={{ gestureEnabled: false }} />
            <Stack.Screen name="MyQr" component={MyQrScreen} options={{ presentation: 'modal' }} />
            <Stack.Screen name="Notifications" component={NotificationsScreen} />
            <Stack.Screen name="AssetDetail" component={AssetDetailScreen} />
          </Stack.Navigator>
        </NavigationContainer>
      </NotificationsProvider>
      </InvestProvider>
      {DEV_TOOLS_ENABLED && (
        <DevMenu
          visible={devMenuOpen && !locked}
          lockSkipped={lockSkipped}
          onClose={() => {
            setDevMenuOpen(false);
            setHomeRefresh((n) => n + 1);
          }}
        />
      )}
    </SafeAreaProvider>
  );
}

const useStyles = makeStyles((colors) => ({
  root: { flex: 1, backgroundColor: colors.background },
  screen: StyleSheet.absoluteFill,
  // display:none keeps Home mounted but out of layout, touch and the accessibility tree.
  hidden: { display: 'none' },
  launchError: { justifyContent: 'center', padding: 24 },
  launchErrorText: { color: colors.danger, fontSize: 15 },
}));

type Launch = { args: LaunchArgs; error?: undefined } | { args?: undefined; error: string };

/**
 * Root. Perf builds may pass benchmark launch arguments (src/launchArgs.ts); they are
 * applied before MainApp mounts, so its first load already sees the requested dataset and
 * network. Bad arguments stop the app with a visible error rather than run with defaults.
 */
function AppRoot({ launchArgs }: { launchArgs?: Record<string, string> }) {
  const styles = useStyles();
  const [launch, setLaunch] = useState<Launch>(() => {
    try {
      const args = parseLaunchArgs(launchArgs);
      // BM-05: replay points the core at the replay server, staged stages its feed, before the tab opens.
      if (args.stream) configureStreamBench(args.stream, args.trace === true, args.profile === true);
      configureRenderOpt(args.renderOpt !== false); // ADR-0021: on unless renderOpt=off (perf builds only)
      return { args };
    } catch (e) {
      return { error: String(e) };
    }
  });
  const [ready, setReady] = useState(() => launch.args !== undefined && !needsSetup(launch.args));

  useEffect(() => {
    if (ready || !launch.args) return;
    console.info(`[Pocketly] launch arguments: ${JSON.stringify(launch.args)}`);
    applyLaunchArgs(launch.args).then(
      () => setReady(true),
      (e: unknown) => setLaunch({ error: String(e) }),
    );
  }, [ready, launch]);

  if (launch.error !== undefined) {
    return (
      <View style={[styles.root, styles.launchError]}>
        <Text style={styles.launchErrorText} testID="launch-args-error">
          Launch arguments rejected: {launch.error}
        </Text>
      </View>
    );
  }
  if (!ready) return <View style={styles.root} testID="launch-setup" />;
  if (launch.args.bench && BenchScreen) {
    return (
      <SafeAreaProvider>
        <BenchScreen {...launch.args.bench} />
      </SafeAreaProvider>
    );
  }
  const app = <MainApp initialTab={launch.args.tab ?? 'home'} lockSkipped={launch.args.skipLock === true} />;
  if (launch.args.skipLock) {
    console.info('[Pocketly] skipLock: PIN gate off (benchmark launch argument)');
    return app;
  }
  return <AuthGate>{app}</AuthGate>;
}

/** The theme follows the system appearance (ADR-0023). */
function App(props: { launchArgs?: Record<string, string> }) {
  // Dev links are listened for from the start, before the lock screen (devLinkQueue.ts).
  useEffect(() => (DEV_TOOLS_ENABLED ? devLinks.start() : undefined), []);
  return (
    <ThemeProvider>
      <AppRoot {...props} />
    </ThemeProvider>
  );
}

export default App;
