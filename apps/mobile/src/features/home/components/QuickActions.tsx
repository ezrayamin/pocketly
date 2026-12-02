import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { flowMark } from '@pocketly/bench-app';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../../navigation';
import { ArrowUpRight, CreditCard, QrCode, ScanLine, type LucideIcon } from '../../../components/icons';
import { FONT_CAP } from '../../../theme/scale';
import { makeStyles, useTheme } from '../../../theme/theme';

/** FR-HOME-03: Send (F5), Top-Up (F6), Pay by QR (F7) and Receive, My QR (F8). */
type Route = 'SendRecipient' | 'TopUpAmount' | 'QrScan' | 'MyQr';
const ACTIONS: { label: string; Icon: LucideIcon; primary?: boolean; route?: Route }[] = [
  { label: 'Send', Icon: ArrowUpRight, primary: true, route: 'SendRecipient' },
  { label: 'Top-Up', Icon: CreditCard, route: 'TopUpAmount' },
  { label: 'Pay (QR)', Icon: ScanLine, route: 'QrScan' },
  { label: 'Receive', Icon: QrCode, route: 'MyQr' },
];

export function QuickActions() {
  const styles = useStyles();
  const { colors } = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  return (
    <View style={styles.row}>
      {ACTIONS.map(({ label, Icon, primary, route }) => (
        <Pressable
          key={label}
          style={styles.action}
          onPress={
            route
              ? () => {
                  if (route === 'SendRecipient') flowMark('send-tap'); // BM-07 times the Send flow only
                  navigation.navigate(route);
                }
              : undefined
          }
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={route ? undefined : 'Coming soon'}
          testID={`quick-${label.toLowerCase().replace(/[^a-z]/g, '')}`}
        >
          <View style={[styles.circle, primary && styles.circlePrimary]}>
            <Icon color={primary ? colors.onPrimary : colors.textPrimary} size={primary ? 26 : 22} />
          </View>
          <Text style={styles.label} maxFontSizeMultiplier={FONT_CAP.control} numberOfLines={1} adjustsFontSizeToFit>
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  action: { alignItems: 'center', gap: 8, flex: 1 },
  circle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circlePrimary: {
    backgroundColor: colors.primary,
    shadowColor: colors.primary,
    shadowOpacity: 0.45,
    shadowRadius: 14,
    elevation: 6,
  },
  label: { color: colors.textPrimary, fontSize: 13, fontWeight: '600' },
}));
