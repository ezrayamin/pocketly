/**
 * BM-05's diagnostic trace markers (src/bench/benchTrace.ts; docs/benchmarking.md §6): no-ops until
 * enabled, then the calls the trace classifier relies on.
 */
import React from 'react';
import { NativeModules } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';

type Calls = Array<[string, ...unknown[]]>;

function load() {
  let mod!: typeof import('../src/bench/benchTrace');
  // A fresh module state per test, with this file's React (hooks need the renderer's copy).
  jest.isolateModules(() => {
    jest.doMock('react', () => React);
    mod = require('../src/bench/benchTrace');
  });
  return mod;
}

function fakeNative(calls: Calls) {
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
      return true;
    };
  return { begin: record('begin'), end: record('end'), beginAsync: record('beginAsync'), endAsync: record('endAsync'), counter: record('counter') };
}

const globals = globalThis as unknown as { HermesInternal?: { getInstrumentedStats(): Record<string, number> } };

afterEach(() => {
  delete (NativeModules as Record<string, unknown>).PocketlyBenchTrace;
  delete globals.HermesInternal;
});

describe('benchTrace', () => {
  it('does nothing until enabled, and refuses to enable without the native module', () => {
    const t = load();
    expect(() => t.traceBegin('priceBatch')).not.toThrow();
    expect(t.benchTraceEnabled()).toBe(false);
    expect(() => t.enableBenchTrace()).toThrow(/PocketlyBenchTrace/);
  });

  it('marks a batch, a tap and Hermes GC counters only when they change', () => {
    const calls: Calls = [];
    (NativeModules as Record<string, unknown>).PocketlyBenchTrace = fakeNative(calls);
    let stats = { js_numGCs: 3, js_gcTime: 0.0125 };
    globals.HermesInternal = { getInstrumentedStats: () => stats };
    const t = load();
    t.enableBenchTrace();
    t.traceBegin('priceBatch');
    t.traceEnd();
    t.sampleHermesGc(); // unchanged: nothing written
    t.traceInstant('tap:open');
    stats = { js_numGCs: 4, js_gcTime: 0.0151 };
    t.sampleHermesGc();
    expect(calls).toEqual([
      ['begin', 'priceBatch'],
      ['counter', 'hermesGCs', 3],
      ['counter', 'hermesGcUs', 12500],
      ['end'],
      ['begin', 'tap:open'],
      ['end'],
      ['counter', 'hermesGCs', 4],
      ['counter', 'hermesGcUs', 15100],
    ]);
  });

  it('opens a render section at render and closes it at commit, one open per name', async () => {
    const calls: Calls = [];
    (NativeModules as Record<string, unknown>).PocketlyBenchTrace = fakeNative(calls);
    const t = load();
    t.enableBenchTrace();
    function Screen({ n }: { n: number }) {
      t.useTraceRender('investRender');
      return <>{n}</>;
    }
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<Screen n={1} />);
    });
    await ReactTestRenderer.act(async () => tree.update(<Screen n={2} />));
    expect(calls).toEqual([
      ['beginAsync', 'investRender', 1],
      ['endAsync', 'investRender', 1],
      ['beginAsync', 'investRender', 2],
      ['endAsync', 'investRender', 2],
    ]);
  });
});
