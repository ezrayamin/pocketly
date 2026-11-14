/**
 * F10 Invest (ADR-0019): the lifecycle rules (§8) and what the screens show (§9), on jsCore's
 * simulated prices (jest.setup.js), so no test opens a socket to Binance.
 */
import React from 'react';
import { AppState } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';
import { PRICE_MARKETS } from '@pocketly/core-contract';
import { core } from '../src/core';
import { formatUsdt } from '../src/features/invest/format';
import { priceStore } from '../src/features/invest/priceStore';

type Tree = ReactTestRenderer.ReactTestRenderer;

async function renderApp(launchArgs: Record<string, string> = { skipLock: 'true' }) {
  let tree!: Tree;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App launchArgs={launchArgs} />);
  });
  return tree;
}

const byId = (tree: Tree, testID: string) => tree.root.findAll((n) => n.props.testID === testID && typeof n.type === 'string')[0] ?? tree.root.findByProps({ testID });
const has = (tree: Tree, testID: string) => tree.root.findAll((n) => n.props.testID === testID).length > 0;
function text(node: ReactTestRenderer.ReactTestInstance): string {
  const c = node.props.children;
  return Array.isArray(c) ? c.join('') : String(c);
}

async function press(tree: Tree, testID: string) {
  await ReactTestRenderer.act(async () => {
    tree.root.findByProps({ testID }).props.onPress();
  });
}

async function wait(ms: number) {
  await ReactTestRenderer.act(async () => {
    await new Promise<void>((r) => setTimeout(r, ms));
  });
}

describe('Invest (F10, jsCore)', () => {
  let subscribe: jest.SpyInstance;
  beforeEach(() => {
    subscribe = jest.spyOn(core, 'subscribePrices');
  });
  afterEach(() => subscribe.mockRestore());

  it('launching to Home opens no price stream (ADR-0019 §8)', async () => {
    const tree = await renderApp();
    await wait(300);
    expect(has(tree, 'balance')).toBe(true);
    expect(subscribe).not.toHaveBeenCalled();
    ReactTestRenderer.act(() => tree.unmount());
  });

  it('the Invest tab streams the ten markets once, in USDT, with trading "Coming soon"', async () => {
    const tree = await renderApp();
    await press(tree, 'tab-invest');
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(subscribe.mock.calls[0][0]).toEqual(PRICE_MARKETS.map((m) => m.code));
    expect(subscribe.mock.calls[0][2]).toEqual({ source: 'SIMULATED' });
    await wait(600);
    for (const m of PRICE_MARKETS) expect(text(byId(tree, `invest-price-${m.code}`))).toMatch(/^\d{1,3}(,\d{3})*\.\d{2}$/);
    for (const id of ['invest-trade', 'invest-alert']) expect(byId(tree, id).props.accessibilityState).toMatchObject({ disabled: true });
    expect(has(tree, 'invest-reconnecting')).toBe(false);

    // Back to Home and again to Invest: still the one stream.
    await press(tree, 'tab-home');
    await press(tree, 'tab-invest');
    expect(subscribe).toHaveBeenCalledTimes(1);
    ReactTestRenderer.act(() => tree.unmount());
  });

  it('stops in the background and starts again in the foreground (ADR-0019 §8)', async () => {
    // Swapped in and back out: RN's preset already mocks addEventListener, and a spy's mockRestore would wipe that mock.
    const listeners: ((state: string) => void)[] = [];
    const original = AppState.addEventListener;
    AppState.addEventListener = ((type: string, listener: (state: string) => void) => {
      if (type === 'change') listeners.push(listener);
      return { remove: () => {} };
    }) as unknown as typeof AppState.addEventListener;
    const tree = await renderApp();
    await press(tree, 'tab-invest');
    const first = subscribe.mock.results[0].value as { unsubscribe: () => void };
    const unsubscribe = jest.spyOn(first, 'unsubscribe');
    await ReactTestRenderer.act(async () => listeners.forEach((l) => l('background')));
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    await ReactTestRenderer.act(async () => listeners.forEach((l) => l('active')));
    expect(subscribe).toHaveBeenCalledTimes(2);
    ReactTestRenderer.act(() => tree.unmount());
    AppState.addEventListener = original;
  });

  it('offline: Reconnecting… and a stats error; back online, both clear by themselves (FR-INV-03)', async () => {
    core.setNetworkSimulation({ mode: 'OFFLINE', failureRatePercent: 0 });
    const tree = await renderApp();
    try {
      await press(tree, 'tab-invest');
      await wait(400); // the RECONNECTING batch comes when the first 250 ms window closes
      expect(has(tree, 'invest-reconnecting')).toBe(true);
      expect(has(tree, 'invest-info-error')).toBe(true);
      core.setNetworkSimulation({ mode: 'NORMAL', failureRatePercent: 0 });
      await wait(2_500); // the simulated feed's backoff for seed 1: 1,090 then 1,840 ms
      expect(has(tree, 'invest-reconnecting')).toBe(false);
      expect(has(tree, 'invest-info-error')).toBe(false);
    } finally {
      core.setNetworkSimulation({ mode: 'NORMAL', failureRatePercent: 0 });
      ReactTestRenderer.act(() => tree.unmount());
    }
  }, 10_000);

  it('by default (ADR-0021) rows stream from the price store, pause under the detail and catch up on Back', async () => {
    const tree = await renderApp({ skipLock: 'true' });
    await press(tree, 'tab-invest');
    await wait(600);
    for (const m of PRICE_MARKETS) expect(text(byId(tree, `invest-price-${m.code}`))).toMatch(/^\d{1,3}(,\d{3})*\.\d{2}$/);
    await press(tree, 'invest-row-BTC');
    await wait(100);
    const under = text(byId(tree, 'invest-price-BTC'));
    await wait(1_100); // four batches with the detail on top: the covered row doesn't re-render
    expect(text(byId(tree, 'invest-price-BTC'))).toBe(under);
    expect(text(byId(tree, 'asset-price'))).not.toBe(under);
    await press(tree, 'asset-back');
    await wait(50);
    expect(text(byId(tree, 'invest-price-BTC'))).not.toBe(under); // caught up with the latest price
    ReactTestRenderer.act(() => tree.unmount());
  });

  // The confirmatory test's attempt 1 ended with the detail still open (benchmarking.md §6): open and
  // Back while batches arrive and rows resume mid-navigation must still end on the tab, caught up.
  it('rapid open/Back while batches stream ends on the Invest tab with every row caught up', async () => {
    const tree = await renderApp({ skipLock: 'true' });
    await press(tree, 'tab-invest');
    await wait(400);
    const codes = PRICE_MARKETS.map((m) => m.code);
    for (let i = 0; i < 12; i++) {
      await press(tree, `invest-row-${codes[i % codes.length]}`);
      await wait(i % 3 === 0 ? 0 : 40 + 25 * (i % 4)); // Back before, during and after a batch
      expect(has(tree, 'asset-detail')).toBe(true);
      await press(tree, 'asset-back');
      expect(has(tree, 'asset-detail')).toBe(false);
      await wait(i % 2 === 0 ? 0 : 60);
    }
    const caughtUp = () => {
      for (const code of codes) {
        const latest = priceStore.get(code);
        expect(latest).toBeDefined();
        expect(text(byId(tree, `invest-price-${code}`))).toBe(formatUsdt(latest as number));
      }
    };
    await press(tree, 'invest-row-BTC');
    await wait(600); // batches arrive under the detail: the rows don't follow them
    await press(tree, 'asset-back');
    caughtUp(); // at once, before the next batch: the resume itself caught up
    await press(tree, 'invest-row-ETH');
    await press(tree, 'asset-back'); // in the same tick as the open
    await wait(300); // and with at least one more batch
    expect(has(tree, 'asset-detail')).toBe(false);
    caughtUp();
    ReactTestRenderer.act(() => tree.unmount());
  }, 15_000);

  // renderOpt=off: the rendering before ADR-0021 (perf builds only); the detail must work the same.
  it.each(['off', 'on'])('a market opens its detail: candles, 24h statistics, disabled trading, Back (renderOpt=%s)', async (renderOpt) => {
    const tree = await renderApp({ skipLock: 'true', renderOpt });
    await press(tree, 'tab-invest');
    await wait(300);
    await press(tree, 'invest-row-PAXG');
    await wait(100);
    expect(has(tree, 'asset-detail')).toBe(true);
    expect(has(tree, 'invest-candle-chart')).toBe(true);
    expect(has(tree, 'asset-stats')).toBe(true);
    expect(has(tree, 'asset-trade-bar')).toBe(true);
    const first = text(byId(tree, 'asset-price'));
    await wait(1_100); // four batches: the detail follows the stream
    expect(text(byId(tree, 'asset-price'))).not.toBe(first);
    for (const id of ['asset-buy', 'asset-sell', 'asset-alert']) expect(byId(tree, id).props.accessibilityState).toMatchObject({ disabled: true });
    await press(tree, 'asset-range-1H');
    await wait(50);
    expect(tree.root.findByProps({ testID: 'invest-candle-chart' }).props.accessibilityLabel).toBe('Price chart, 60 candles');
    await press(tree, 'asset-back');
    expect(has(tree, 'asset-detail')).toBe(false);
    ReactTestRenderer.act(() => tree.unmount());
  });
});
