/**
 * What TalkBack and VoiceOver read: one stop per fact, labels not read twice (NFR-A11Y-01). Found by
 * reading the vivo's accessibility tree screen by screen.
 *
 * @format
 */

import React from 'react';
import { Pressable, Text } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import type { SpendingSummary, Transaction } from '@pocketly/core-contract';
import { core } from '../src/core';
import { Summary } from '../src/features/send/components';
import { MonthSummaryCard } from '../src/features/history/components/MonthSummaryCard';
import { HistoryTransactionCard, historyCardLabel } from '../src/features/history/components/HistoryTransactionCard';

function render(element: React.ReactElement): ReactTestRenderer.ReactTestRenderer {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  act(() => {
    renderer = ReactTestRenderer.create(element);
  });
  return renderer;
}

/** Elements a screen reader stops on: accessible ones, and none inside a hidden subtree. */
function stops(tree: ReactTestRenderer.ReactTestRenderer): ReactTestRenderer.ReactTestInstance[] {
  const hidden = (n: ReactTestRenderer.ReactTestInstance | null): boolean =>
    n !== null && (n.props.importantForAccessibility === 'no-hide-descendants' || hidden(n.parent));
  return tree.root.findAll((n) => typeof n.type !== 'string' && n.props.accessible === true && !hidden(n), { deep: true });
}

const tx: Transaction = {
  id: 'trf-9',
  idempotencyKey: 'k-9',
  type: 'TRANSFER_OUT',
  category: 'TRANSFER',
  amount: 2_000,
  counterparty: { kind: 'USER', id: 'u-01', name: 'Andi Pratama', phone: '+6281234567781' },
  status: 'SUCCESS',
  createdAt: Date.UTC(2026, 11, 2, 15, 26),
  updatedAt: Date.UTC(2026, 11, 2, 15, 26),
};

describe('Summary rows', () => {
  it('a text row is one stop, "label: value"', () => {
    const tree = render(<Summary rows={[{ label: 'Fee', value: 'Free' }]} />);
    expect(stops(tree).map((n) => n.props.accessibilityLabel)).toEqual(['Fee: Free']);
  });

  it("an element row's label is hidden: the element names itself (the copy button)", () => {
    const tree = render(
      <Summary
        rows={[
          {
            label: 'Transaction ID',
            value: (
              <Pressable accessibilityRole="button" accessibilityLabel="Transaction ID trf-9. Copy">
                <Text>trf-9</Text>
              </Pressable>
            ),
          },
        ]}
      />,
    );
    const label = tree.root.findAll((n) => n.type === Text && n.props.children === 'Transaction ID')[0];
    expect(label.props.importantForAccessibility).toBe('no');
    expect(label.props.accessibilityElementsHidden).toBe(true);
  });
});

describe('History', () => {
  it("the month card is one stop with the total, money in and money out", () => {
    const month: SpendingSummary = {
      month: '2026-12',
      totalSpent: 2_500,
      totalIncome: 11_419,
      net: 8_919,
      transactionCount: 4,
      byCategory: [],
      byDay: [],
    } as unknown as SpendingSummary;
    const tree = render(<MonthSummaryCard month={month} />);
    expect(stops(tree).map((n) => n.props.accessibilityLabel)).toEqual([
      `Net December cash flow +${core.formatMoney(8_919)}: +${core.formatMoney(11_419)} in, -${core.formatMoney(2_500)} out`,
    ]);
  });

  it('a row card is not a stop of its own; its label is for the row button', () => {
    const tree = render(<HistoryTransactionCard tx={tx} />);
    expect(stops(tree)).toEqual([]);
    expect(historyCardLabel(tx)).toMatch(new RegExp(`^Andi Pratama, P2P Transfer, -\\${core.formatMoney(2_000)}, Completed, `));
  });
});
