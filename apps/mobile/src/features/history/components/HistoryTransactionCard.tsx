import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Transaction } from '@pocketly/core-contract';
import { Clock, type LucideIcon } from '../../../components/icons';
import { core } from '../../../core';
import { radius, spacing, type Palette } from '../../../theme/tokens';
import { TYPE_ICON, TransactionLeading } from '../../home/components/TransactionRow';
import { STATUS_LABEL, TYPE_LABEL, counterpartyName, formatTime, isIncoming } from '../../home/presentation';
import { makeStyles, useTheme } from '../../../theme/theme';
import { useLargeText } from '../../../theme/scale';

/** Small badge on the avatar: what kind of transaction this is (pending wins). */
function badge(tx: Transaction, colors: Palette): { Icon: LucideIcon; color: string; background: string } {
  if (tx.status === 'PENDING') return { Icon: Clock, color: colors.onPrimary, background: colors.tertiary };
  if (isIncoming(tx.type)) return { Icon: TYPE_ICON[tx.type], color: colors.onPrimary, background: colors.primary };
  return { Icon: TYPE_ICON[tx.type], color: colors.textPrimary, background: colors.surfaceRaised };
}

function statusColor(tx: Transaction, colors: Palette): string {
  switch (tx.status) {
    case 'PENDING':
      return colors.tertiary;
    case 'FAILED':
      return colors.danger;
    case 'REVERSED':
      return colors.textMuted;
    case 'SUCCESS':
      return isIncoming(tx.type) ? colors.primary : colors.textSecondary;
  }
}

/** What a screen reader says for a History row; the row's button carries it (HistoryScreen). */
export function historyCardLabel(tx: Transaction): string {
  const amount = `${isIncoming(tx.type) ? '+' : '-'}${core.formatMoney(tx.amount)}`;
  return `${counterpartyName(tx)}, ${TYPE_LABEL[tx.type]}, ${amount}, ${STATUS_LABEL[tx.status]}, ${formatTime(tx.createdAt)}${tx.note ? `, ${tx.note}` : ''}`;
}

/**
 * One History row as a card: avatar with a type badge, name, "time · note" (or the type
 * when there's no note), amount, and the status in words (NFR-A11Y-03). Not a screen-reader stop
 * of its own: the row's button reads [historyCardLabel].
 */
export function HistoryTransactionCard({ tx }: { tx: Transaction }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const incoming = isIncoming(tx.type);
  const amount = `${incoming ? '+' : '-'}${core.formatMoney(tx.amount)}`;
  const name = counterpartyName(tx);
  const time = formatTime(tx.createdAt);
  const detail = tx.note ?? TYPE_LABEL[tx.type];
  const status = STATUS_LABEL[tx.status];
  const { Icon, color, background } = badge(tx, colors);
  const large = useLargeText();

  return (
    <View style={styles.card} testID={`tx-${tx.id}`}>
      <View>
        <TransactionLeading tx={tx} />
        <View style={[styles.badge, { backgroundColor: background }]}>
          <Icon color={color} size={10} strokeWidth={3} />
        </View>
      </View>
      {/* ADR-0024: at large text sizes the amount and status go under the name. */}
      <View style={large ? styles.contentStacked : styles.content}>
      <View style={large ? styles.middleStacked : styles.middle}>
        <Text style={styles.name} numberOfLines={large ? 3 : 1}>
          {name}
        </Text>
        <Text style={styles.meta} numberOfLines={large ? 3 : 1}>
          {time} ·{' '}
          <Text style={tx.note ? (tx.status === 'PENDING' ? styles.notePending : styles.note) : undefined}>{detail}</Text>
        </Text>
      </View>
      <View style={large ? styles.rightStacked : styles.right}>
        <Text style={[styles.amount, incoming && styles.amountIn, tx.status === 'FAILED' && styles.amountFailed]}>
          {amount}
        </Text>
        <View style={styles.status}>
          {tx.status === 'PENDING' && <View style={[styles.dot, { backgroundColor: colors.tertiary }]} />}
          <Text style={[styles.statusText, { color: statusColor(tx, colors) }]}>{status}</Text>
        </View>
      </View>
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingVertical: spacing.md,
    paddingHorizontal: 14,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  badge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.surface,
  },
  content: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  contentStacked: { flex: 1, gap: 6 },
  middle: { flex: 1, gap: 3 },
  middleStacked: { gap: 3 },
  name: { color: colors.textPrimary, fontSize: 16, fontWeight: '600' },
  meta: { color: colors.textSecondary, fontSize: 12 },
  note: { color: colors.primary },
  notePending: { color: colors.tertiary },
  right: { alignItems: 'flex-end', gap: 3 },
  rightStacked: { alignItems: 'flex-start', gap: 3 },
  amount: { color: colors.textPrimary, fontSize: 16, fontWeight: '700' },
  amountIn: { color: colors.primary },
  amountFailed: { color: colors.textMuted, textDecorationLine: 'line-through' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  statusText: { fontSize: 11, fontWeight: '700' },
}));
