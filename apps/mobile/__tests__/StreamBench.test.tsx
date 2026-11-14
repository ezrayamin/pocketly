/**
 * BM-05 on the Invest tab (ADR-0020 §1, §5): with the `stream` launch argument the tab holds its
 * subscription until the bench Start, subscribes with the run's options, loads stats and history
 * simulated, and shows the probe when the run is over. The core's subscribePrices is replaced by
 * a fake here, so batches are handed in by the test and nothing opens a socket.
 */
import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { PRICE_MARKETS } from '@pocketly/core-contract';
import type { PriceBatch, Subscription } from '@pocketly/core-contract';
import App from '../App';
import { core } from '../src/core';
import { parseLaunchArgs } from '../src/launchArgs';
import { bench } from '../src/bench/benchCore';
import { benchHistory, expectedMessages, fitHistory, resetStreamBench } from '../src/bench/streamBench';

type Tree = ReactTestRenderer.ReactTestRenderer;
const MARKETS = PRICE_MARKETS.map((m) => m.code);

async function renderApp(stream: string) {
  let tree!: Tree;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App launchArgs={{ skipLock: 'true', tab: 'invest', stream }} />);
  });
  return tree;
}

const has = (tree: Tree, testID: string) => tree.root.findAll((n) => n.props.testID === testID).length > 0;
const label = (tree: Tree, testID: string): string => tree.root.findByProps({ testID }).props.accessibilityLabel;
function buttonText(tree: Tree): string {
  return tree.root.findByProps({ testID: 'stream-start' }).findByType(require('react-native').Text).props.children;
}

async function wait(ms: number) {
  await ReactTestRenderer.act(async () => {
    await new Promise<void>((r) => setTimeout(r, ms));
  });
}

async function press(tree: Tree, testID: string) {
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({ testID }).props.onPress();
  });
}

const batch = (over: Partial<PriceBatch>): PriceBatch => ({
  window: 0,
  ticks: [{ symbol: 'BTC', price: 6_400_000, changeBps: 0, tradeId: 1 }],
  messagesParsed: 0,
  messagesRejected: 0,
  connection: 'LIVE',
  final: false,
  ...over,
});

describe('BM-05 stream bench on the Invest tab', () => {
  let onBatch: ((b: PriceBatch) => void) | undefined;
  let subscribe: jest.SpyInstance;
  let history: jest.SpyInstance;
  let stats: jest.SpyInstance;
  let fetchMock: jest.Mock;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    onBatch = undefined;
    // Replay runs fit the detail's history to the feed's range from the replay server (/bench/range).
    fetchMock = jest.fn(async () => ({ ok: true, status: 200, json: async () => Object.fromEntries(MARKETS.map((c) => [c, [1_000_00, 2_000_00]])) }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    subscribe = jest.spyOn(core, 'subscribePrices').mockImplementation((_symbols, cb): Subscription => {
      onBatch = cb;
      return { unsubscribe: () => {} };
    });
    history = jest.spyOn(core, 'getPriceHistory');
    stats = jest.spyOn(core, 'getPriceStats');
  });
  afterEach(() => {
    subscribe.mockRestore();
    history.mockRestore();
    stats.mockRestore();
    globalThis.fetch = originalFetch;
    resetStreamBench();
  });

  it('fitHistory maps the candles onto the feed range, shapes kept', () => {
    const candles = [
      { t: 1, open: 10, high: 14, low: 8, close: 12, quoteVolume: 5 },
      { t: 2, open: 12, high: 20, low: 11, close: 18, quoteVolume: 7 },
    ];
    // history 8–20 onto 100–220: × 10 from 8
    expect(fitHistory(candles, 100, 220)).toEqual([
      { t: 1, open: 120, high: 160, low: 100, close: 140, quoteVolume: 5 },
      { t: 2, open: 140, high: 220, low: 130, close: 200, quoteVolume: 7 },
    ]);
  });

  it('accepts only the seven runs as a launch argument', () => {
    expect(parseLaunchArgs({ stream: 'replay-100' })).toEqual({ stream: 'replay-100' });
    expect(parseLaunchArgs({ stream: 'idle' })).toEqual({ stream: 'idle' });
    expect(() => parseLaunchArgs({ stream: 'idle-0' })).toThrow(/stream="idle-0"/);
    expect(() => parseLaunchArgs({ stream: 'replay-50' })).toThrow(/stream="replay-50"/);
    expect(() => parseLaunchArgs({ stream: 'live-20' })).toThrow(/stream="live-20"/);
  });

  it('replay: points the core at the replay server, holds until Start, then LIVE with simulated stats', async () => {
    const server = jest.spyOn(bench, 'usePriceServer');
    const tree = await renderApp('replay-20');
    await wait(50);
    expect(server).toHaveBeenCalledWith('ws://localhost:8765/stream', 'http://localhost:8765');
    server.mockRestore();
    expect(buttonText(tree)).toBe('Start');
    expect(subscribe).not.toHaveBeenCalled();
    // Stats, sparklines and every market's detail history load before Start, simulated (ADR-0020 §5).
    expect(stats).toHaveBeenCalledWith(expect.any(Array), 'SIMULATED');
    expect(history.mock.calls.every((c) => c[2] === 'SIMULATED')).toBe(true);
    expect(history.mock.calls.filter((c) => c[1] === 'DAY').map((c) => c[0]).sort()).toEqual([...MARKETS].sort());
    // …fitted to the feed's own range, so the live price stays inside the chart's scale (§6).
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/^http:\/\/localhost:8765\/bench\/range\?symbols=/);
    const fitted = benchHistory('BTC', 'DAY')!;
    expect(Math.min(...fitted.map((c) => c.low))).toBe(1_000_00);
    expect(Math.max(...fitted.map((c) => c.high))).toBe(2_000_00);

    await press(tree, 'stream-start');
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(subscribe.mock.calls[0][2]).toEqual({ source: 'LIVE', batchIntervalMs: 250, seed: 1 });
    expect(buttonText(tree)).toBe('streaming');

    // A detail opened during the run reads the preloaded candles: no history call, a chart at once.
    await ReactTestRenderer.act(async () => {
      onBatch!(batch({ messagesParsed: 10 }));
    });
    const before = history.mock.calls.length;
    await press(tree, 'invest-row-BTC');
    expect(has(tree, 'invest-candle-chart')).toBe(true);
    expect(history.mock.calls.length).toBe(before);
    await press(tree, 'asset-back');
    expect(has(tree, 'stream-probe')).toBe(false);
    // Replay has no final batch: over when every message is in.
    const all = expectedMessages({ feed: 'replay', rate: 20 });
    await ReactTestRenderer.act(async () => {
      onBatch!(batch({ window: 1, messagesParsed: all - 3, messagesRejected: 3 }));
    });
    await wait(20);
    const probe = label(tree, 'stream-probe');
    expect(probe).toMatch(/^stream-probe run=replay-20;/);
    expect(probe).toContain(`;expected=${all};parsed=${all - 3};rejected=3;batches=2;`);
    expect(probe).toContain(';drops=0;timeout=0;');
    // Jest has no PerformanceObserver: both taps are marked, neither has an entry, and they are counted.
    expect(probe).toContain(';tapMarks=2;tapsMissing=2;taps=open:-:-,back:-:-');
    expect(subscribe).toHaveBeenCalledTimes(1);
    ReactTestRenderer.act(() => tree.unmount());
  });

  it('staged: prepares the feed before Start, then SIMULATED with the run\'s rate and length, over at the final batch', async () => {
    const prepare = jest.spyOn(bench, 'prepareStream').mockResolvedValue();
    const tree = await renderApp('staged-400');
    await wait(50);
    expect(prepare).toHaveBeenCalledWith(expect.any(Array), {
      source: 'SIMULATED',
      ticksPerSymbolPerSecond: 400,
      batchIntervalMs: 250,
      durationMs: 20_000,
      seed: 1,
    });
    prepare.mockRestore();
    expect(buttonText(tree)).toBe('Start');
    await press(tree, 'stream-start');
    expect(subscribe.mock.calls[0][2]).toEqual({ source: 'SIMULATED', ticksPerSymbolPerSecond: 400, batchIntervalMs: 250, durationMs: 20_000, seed: 1 });
    await ReactTestRenderer.act(async () => {
      onBatch!(batch({ messagesParsed: 5 }));
      onBatch!(batch({ window: 1, connection: 'RECONNECTING', ticks: [] }));
      onBatch!(batch({ window: 2, messagesParsed: 9 }));
      onBatch!(batch({ window: 3, messagesParsed: 9, final: true }));
    });
    await wait(20);
    const probe = label(tree, 'stream-probe');
    expect(probe).toContain(';parsed=9;rejected=0;batches=4;');
    expect(probe).toContain(';drops=1;');
    ReactTestRenderer.act(() => tree.unmount());
  });

  it('idle (the control): Start subscribes to nothing, the tab shows LIVE, and the run ends after 20 s', async () => {
    const tree = await renderApp('idle');
    await wait(50);
    expect(buttonText(tree)).toBe('Start');
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    try {
      await press(tree, 'stream-start');
      expect(subscribe).not.toHaveBeenCalled();
      expect(has(tree, 'invest-reconnecting')).toBe(false);
      await ReactTestRenderer.act(async () => {
        jest.advanceTimersByTime(20_000);
      });
      await ReactTestRenderer.act(async () => {
        jest.advanceTimersByTime(10);
      });
    } finally {
      jest.useRealTimers();
    }
    const probe = label(tree, 'stream-probe');
    expect(probe).toMatch(/^stream-probe run=idle;expected=0;parsed=0;rejected=0;batches=0;/);
    expect(probe).toContain(';timeout=0;endAt=20000;');
    expect(subscribe).not.toHaveBeenCalled();
    ReactTestRenderer.act(() => tree.unmount());
  });

  it('a failed preparation is shown, and Start does nothing', async () => {
    const prepare = jest.spyOn(bench, 'prepareStream').mockRejectedValue(new Error('boom'));
    const tree = await renderApp('staged-20');
    await wait(50);
    prepare.mockRestore();
    expect(has(tree, 'stream-failed')).toBe(true);
    await press(tree, 'stream-start');
    expect(subscribe).not.toHaveBeenCalled();
    ReactTestRenderer.act(() => tree.unmount());
  });
});
