import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { radius } from '../theme/tokens';
import { History, House, ScanLine, TrendingUp, User, type LucideIcon } from './icons';
import { FONT_CAP } from '../theme/scale';
import { makeStyles, useTheme } from '../theme/theme';

/**
 * Bottom tab bar (product.md §7.1): Home, History, Pay (the raised center button), Invest (F10)
 * and Profile. Pay opens the QR scanner (F7) instead of a tab.
 * Selecting the active tab is reported too (scroll to top, §7.3 rule 5).
 */
export type TabKey = 'home' | 'history' | 'pay' | 'invest' | 'profile';
const ENABLED: readonly TabKey[] = ['home', 'history', 'pay', 'invest', 'profile'];
const TABS: { key: TabKey; label: string; Icon: LucideIcon }[] = [
  { key: 'home', label: 'Home', Icon: House },
  { key: 'history', label: 'History', Icon: History },
  { key: 'pay', label: 'Pay', Icon: ScanLine },
  { key: 'invest', label: 'Invest', Icon: TrendingUp },
  { key: 'profile', label: 'Profile', Icon: User },
];

export function TabBar({ active, onSelect }: { active: TabKey; onSelect: (tab: TabKey) => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, 12) }]} accessibilityRole="tablist">
      <View style={styles.bar}>
        {TABS.map(({ key, label, Icon }) => {
          const selected = key === active;
          const enabled = ENABLED.includes(key);
          const isPay = key === 'pay';
          return (
            <Pressable
              key={key}
              style={styles.tab}
              onPress={enabled ? () => onSelect(key) : undefined}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected, disabled: !enabled }}
              accessibilityHint={enabled ? undefined : 'Coming soon'}
              testID={`tab-${key}`}
            >
              {/* NFR-A11Y-03: the active tab is marked by more than its color: a bar at the top edge. */}
              {selected && !isPay && <View style={styles.indicator} testID={`tab-${key}-indicator`} />}
              {isPay ? (
                <View style={styles.payButton}>
                  <Icon color={colors.onPrimary} size={24} />
                </View>
              ) : (
                <Icon color={selected ? colors.primary : colors.textSecondary} size={22} />
              )}
              <Text style={[styles.label, selected && styles.labelActive, isPay && styles.payLabel]} maxFontSizeMultiplier={FONT_CAP.control} numberOfLines={1}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingTop: 8,
    backgroundColor: colors.background,
  },
  bar: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.xl,
    paddingVertical: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 4 },
  label: { color: colors.textSecondary, fontSize: 11, fontWeight: '600' },
  labelActive: { color: colors.primary },
  // Absolute, so the bar's height (TAB_BAR_HEIGHT, which screens pad by) doesn't change.
  indicator: { position: 'absolute', top: -10, width: 20, height: 3, borderRadius: 2, backgroundColor: colors.primary },
  payButton: {
    width: 54,
    height: 54,
    borderRadius: 27,
    marginTop: -30,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.primary,
    shadowOpacity: 0.5,
    shadowRadius: 12,
    elevation: 8,
  },
  payLabel: { marginTop: 2 },
}));

export const TAB_BAR_HEIGHT = 96;
