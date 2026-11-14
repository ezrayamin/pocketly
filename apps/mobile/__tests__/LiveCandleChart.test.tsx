/**
 * The lighter rendering (ADR-0021) changes how much is re-rendered per batch, never what is drawn:
 * LiveCandleChart draws exactly what the chart drew before it (kept here as the reference, as
 * shipped until ADR-0021) for the same history and live price.
 */
import React, { memo, useMemo } from 'react';
import ReactTestRenderer from 'react-test-renderer';
import Svg, { Line, Rect } from 'react-native-svg';
import type { PriceCandle } from '@pocketly/core-contract';
import { LiveCandleChart } from '../src/features/invest/components';
import { colors } from '../src/theme/tokens';

const history: PriceCandle[] = [
  { t: 1, open: 100_00, high: 104_00, low: 98_00, close: 103_00, quoteVolume: 500 },
  { t: 2, open: 103_00, high: 108_00, low: 101_00, close: 102_00, quoteVolume: 950 },
  { t: 3, open: 102_00, high: 103_50, low: 99_00, close: 99_50, quoteVolume: 210 },
  { t: 4, open: 99_50, high: 101_00, low: 97_50, close: 100_50, quoteVolume: 700 },
];

/** The chart before ADR-0021: every candle redrawn per batch. */
const ReferenceChart = memo(function CandleChart({ candles, width, height = 220 }: { candles: PriceCandle[]; width: number; height?: number }) {
  const shapes = useMemo(() => {
    if (candles.length === 0 || width <= 0) return null;
    const priceH = height * 0.74;
    const volTop = height * 0.8;
    const volH = height - volTop;
    const lo = Math.min(...candles.map((c) => c.low));
    const hi = Math.max(...candles.map((c) => c.high));
    const span = Math.max(1, hi - lo);
    const maxVol = Math.max(1, ...candles.map((c) => c.quoteVolume));
    const step = width / candles.length;
    const body = Math.max(1, step * 0.62);
    const y = (p: number) => 4 + (1 - (p - lo) / span) * (priceH - 8);
    return candles.map((c, i) => {
      const up = c.close >= c.open;
      const color = up ? colors.primary : colors.danger;
      const x = i * step + step / 2;
      const top = y(Math.max(c.open, c.close));
      const bottom = y(Math.min(c.open, c.close));
      const vh = (c.quoteVolume / maxVol) * volH;
      return (
        <React.Fragment key={c.t}>
          <Line x1={x} x2={x} y1={y(c.high)} y2={y(c.low)} stroke={color} strokeWidth={1} />
          <Rect x={x - body / 2} y={top} width={body} height={Math.max(1, bottom - top)} fill={color} />
          <Rect x={x - body / 2} y={height - vh} width={body} height={vh} fill={color} opacity={0.35} />
        </React.Fragment>
      );
    });
  }, [candles, width, height]);
  return (
    <Svg width={width} height={height} testID="invest-candle-chart" accessibilityLabel={`Price chart, ${candles.length} candles`}>
      {shapes}
    </Svg>
  );
});

/** The asset detail's withLive before ADR-0021: the newest candle follows the live price. */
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

describe('LiveCandleChart', () => {
  // Inside the range, a new high, a new low (both move the scale), and no live price yet.
  it.each([100_75, 112_00, 90_00, undefined])('draws what the reference chart draws, live price %s', (price) => {
    const on = draw(<LiveCandleChart candles={history} price={price} width={300} />);
    expect(on).toEqual(draw(<ReferenceChart candles={withLive(history, price)} width={300} />));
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
