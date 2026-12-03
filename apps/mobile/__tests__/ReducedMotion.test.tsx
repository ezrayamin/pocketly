/**
 * Reduced motion (requirements audit, Phase 1: FR-TRF-07, FR-INV-01) and NFR-A11Y-03 (not color alone): with "Reduce motion" on,
 * the decorative animations don't run; the active tab is marked by more than its color.
 *
 * @format
 */

import React from 'react';
import { AccessibilityInfo, Animated, Text } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { resetReducedMotionForTests, useReducedMotion } from '../src/theme/motion';
import { ProcessingView, ResultIcon } from '../src/features/send/components';
import { TabBar } from '../src/components/TabBar';
import { MarketRow } from '../src/features/invest/InvestScreen';

let changed: ((on: boolean) => void) | undefined;

function systemSays(on: boolean) {
  resetReducedMotionForTests();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(on);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((event: string, handler: (on: boolean) => void) => {
    if (event === 'reduceMotionChanged') changed = handler;
    return { remove: () => {} };
  }) as never);
}

async function render(element: React.ReactElement): Promise<ReactTestRenderer.ReactTestRenderer> {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(element);
  });
  return renderer;
}

function Probe() {
  return <Text>{useReducedMotion() ? 'reduced' : 'full'}</Text>;
}

afterEach(() => {
  jest.restoreAllMocks();
  changed = undefined;
});

describe('useReducedMotion', () => {
  it('follows the system setting, and its changes live', async () => {
    systemSays(true);
    const tree = await render(<Probe />);
    expect(tree.root.findByType(Text).props.children).toBe('reduced');
    await act(async () => changed?.(false));
    expect(tree.root.findByType(Text).props.children).toBe('full');
  });
});

describe('with reduced motion', () => {
  it("the processing ring doesn't spin", async () => {
    systemSays(true);
    await render(<Probe />); // the setting has arrived
    const loop = jest.spyOn(Animated, 'loop');
    await render(<ProcessingView title="Sending $20.00" subtitle="to Andi Pratama" />);
    expect(loop).not.toHaveBeenCalled();
  });

  it("the success check doesn't spring in", async () => {
    systemSays(true);
    await render(<Probe />);
    const spring = jest.spyOn(Animated, 'spring');
    await render(<ResultIcon state="SUCCESS" retryable={false} />);
    expect(spring).not.toHaveBeenCalled();
  });
});

describe('with full motion', () => {
  it('the ring spins and the check springs in, as before', async () => {
    systemSays(false);
    await render(<Probe />);
    const loop = jest.spyOn(Animated, 'loop');
    const spring = jest.spyOn(Animated, 'spring');
    await render(<ProcessingView title="Sending $20.00" subtitle="to Andi Pratama" />);
    await render(<ResultIcon state="SUCCESS" retryable={false} />);
    expect(loop).toHaveBeenCalled();
    expect(spring).toHaveBeenCalled();
  });
});

it('the active tab has an indicator besides its color; the others have none', async () => {
  const tree = await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 402, height: 874 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <TabBar active="history" onSelect={() => {}} />
    </SafeAreaProvider>,
  );
  const indicators = tree.root.findAll((n) => typeof n.props.testID === 'string' && n.props.testID.endsWith('-indicator') && typeof n.type === 'string');
  expect(indicators.map((n) => n.props.testID)).toEqual(['tab-history-indicator']);
});

describe('Invest price ticks', () => {
  const row = (price: number) => (
    <MarketRow code="BTC" name="Bitcoin" index={0} price={price} stale={false} onPress={() => {}} />
  );
  const ticks = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAll((n) => typeof n.type === 'string' && /^invest-tick-BTC-/.test(n.props.testID ?? '')).map((n) => n.props.testID);

  it("show the last tick's direction as an arrow, not only the flash's color", async () => {
    systemSays(false);
    const tree = await render(row(100));
    expect(ticks(tree)).toEqual([]);
    await act(async () => tree.update(row(101)));
    expect(ticks(tree)).toEqual(['invest-tick-BTC-up']);
    await act(async () => tree.update(row(99)));
    expect(ticks(tree)).toEqual(['invest-tick-BTC-down']);
  });

  it("don't flash with reduced motion; the arrow still shows the direction", async () => {
    systemSays(true);
    await render(<Probe />);
    const timing = jest.spyOn(Animated, 'timing');
    const tree = await render(row(100));
    await act(async () => tree.update(row(101)));
    expect(timing).not.toHaveBeenCalled();
    expect(ticks(tree)).toEqual(['invest-tick-BTC-up']);
  });
});
