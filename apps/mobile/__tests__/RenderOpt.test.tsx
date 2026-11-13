/**
 * BM-05's rendering before/after (docs/benchmarking.md §6): `renderOpt=on` must change how much is
 * re-rendered per batch, never what is drawn. LiveCandleChart draws exactly what CandleChart draws
 * for the same history and live price.
 */
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import type { PriceCandle } from '@pocketly/core-contract';
import { CandleChart, LiveCandleChart } from '../src/features/invest/components';

const history: PriceCandle[] = [
  { t: 1, open: 100_00, high: 104_00, low: 98_00, close: 103_00, volume: 5, quoteVolume: 500 },
  { t: 2, open: 103_00, high: 108_00, low: 101_00, close: 102_00, volume: 9, quoteVolume: 950 },
  { t: 3, open: 102_00, high: 103_50, low: 99_00, close: 99_50, volume: 2, quoteVolume: 210 },
  { t: 4, open: 99_50, high: 101_00, low: 97_50, close: 100_50, volume: 7, quoteVolume: 700 },
];

/** AssetDetailScreen's withLive, as renderOpt=off draws it. */
function withLive(candles: PriceCandle[], price: number | undefined): PriceCandle[] {
  if (price === undefined) return candles;
  const last = candles[candles.length - 1];
  return [...candles.slice(0, -1), { ...last, close: price, high: Math.max(last.high, price), low: Math.min(last.low, price) }];
}

function draw(element: React.ReactElement) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(element);
  });
  const json = tree.toJSON();
  ReactTestRenderer.act(() => tree.unmount());
  return json;
}

describe('LiveCandleChart (renderOpt=on)', () => {
  // Inside the range, a new high, a new low (both move the scale), and no live price yet.
  it.each([100_75, 112_00, 90_00, undefined])('draws what CandleChart draws, live price %s', (price) => {
    const on = draw(<LiveCandleChart candles={history} price={price} width={300} />);
    expect(on).toEqual(draw(<CandleChart candles={withLive(history, price)} width={300} />));
    expect(JSON.stringify(on)).toContain('"accessibilityLabel":"Price chart, 4 candles"');
  });

  it('redraws the past candles only when the scale moves', () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<LiveCandleChart candles={history} price={100_00} width={300} />);
    });
    const named = (t: unknown) => (t as { name?: string; type?: { name?: string } } | undefined);
    const past = () => tree.root.findAll((n) => typeof n.type !== 'string' && (named(n.type)?.name === 'PastCandles' || named(n.type)?.type?.name === 'PastCandles'))[0];
    const before = past().props;
    ReactTestRenderer.act(() => tree.update(<LiveCandleChart candles={history} price={100_25} width={300} />));
    expect(past().props).toEqual(before); // same scale: the memo skips the past candles
    ReactTestRenderer.act(() => tree.update(<LiveCandleChart candles={history} price={120_00} width={300} />));
    expect(past().props.hi).toBe(120_00);
    ReactTestRenderer.act(() => tree.unmount());
  });
});
