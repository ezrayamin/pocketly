import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { SpendingSummary } from '@pocketly/core-contract';
import { Skeleton } from '../../../components/Skeleton';
import { TrendingUp } from '../../../components/icons';
import { core } from '../../../core';
import { radius, spacing } from '../../../theme/tokens';
import { FULL_MONTHS } from '../../home/presentation';
import { makeStyles, useTheme } from '../../../theme/theme';

function signed(minor: number): string {
  return `${minor >= 0 ? '+' : ''}${core.formatMoney(minor)}`;
}

/** The month at a glance above the list: net flow, money in and out. Amounts come from the core. */
export function MonthSummaryCard({ month }: { month: SpendingSummary | null }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const name = month ? FULL_MONTHS[Number(month.month.slice(5, 7)) - 1] : '';
  return (
    <View
      style={styles.card}
      testID="history-month"
      // One stop for the card: the total, then money in and out (the visible "Net Dec" is short).
      accessible={!!month}
      accessibilityLabel={
        month
          ? `Net ${name} cash flow ${signed(month.net)}: +${core.formatMoney(month.totalIncome)} in, -${core.formatMoney(month.totalSpent)} out`
          : undefined
      }
    >
      <View style={styles.icon}>
        <TrendingUp color={month && month.net < 0 ? colors.danger : colors.primary} size={20} />
      </View>
      <View style={styles.main}>
        <Text style={styles.label}>Net {name.slice(0, 3)} cash flow</Text>
        {month ? (
          <Text style={styles.net} numberOfLines={1} adjustsFontSizeToFit>
            {signed(month.net)}
          </Text>
        ) : (
          <Skeleton width={110} height={22} />
        )}
      </View>
      {month && (
        <View style={styles.side}>
          <Text style={[styles.flow, styles.flowIn]}>+{core.formatMoney(month.totalIncome)} in</Text>
          <Text style={styles.flow}>-{core.formatMoney(month.totalSpent)} out</Text>
        </View>
      )}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  card: {
    flexDirection: 'row',
    flexWrap: 'wrap', // the in/out figures go under the total at large text sizes (ADR-0024)
    alignItems: 'center',
    gap: spacing.md,
    marginHorizontal: spacing.lg,
    padding: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  icon: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  main: { flexGrow: 1, flexShrink: 1, flexBasis: 140, gap: 2 },
  label: { color: colors.textSecondary, fontSize: 12, fontWeight: '600' },
  net: { color: colors.textPrimary, fontSize: 22, fontWeight: '800' },
  side: { alignItems: 'flex-end', gap: 4 },
  flow: { color: colors.textSecondary, fontSize: 12, fontWeight: '700' },
  flowIn: { color: colors.primary },
}));
