import { useLayoutEffect } from 'react';
import { NativeModules } from 'react-native';

/**
 * BM-05's diagnostic trace markers (docs/benchmarking.md §6, "BM-05 diagnostic trace"). Perf
 * bundles only; every function is a no-op until `enableBenchTrace()` (the `trace=true` launch
 * argument), so BM-05 runs without it call nothing native.
 *
 * Markers go to Android's `Trace` through PocketlyBenchTrace (app/src/perf, both flavors),
 * synchronously on the JS thread, so `atrace -a <package>` shows them on that thread:
 * - `priceBatch`: a section around InvestProvider's onBatch callback (`traceBegin`/`traceEnd`);
 * - `investRender`, `detailRender`: async sections from a screen's render to its commit
 *   (`useTraceRender`), async because a render needn't end in the task it started in;
 * - `tap:open`, `tap:back`: instant markers in the tap handlers (`traceInstant`);
 * - `hermesGCs`, `hermesGcUs`: Hermes's own GC count and total GC time, as counters, written when
 *   they change (`sampleHermesGc`).
 */
interface NativeTrace {
  begin(name: string): boolean;
  end(): boolean;
  beginAsync(name: string, cookie: number): boolean;
  endAsync(name: string, cookie: number): boolean;
  counter(name: string, value: number): boolean;
  profileStart(): boolean;
  profileStop(): string;
}

declare const HermesInternal: { getInstrumentedStats?: () => Record<string, unknown> } | undefined;

let native: NativeTrace | undefined;
let profiler: NativeTrace | undefined;
let lastGcs = -1;
let lastGcUs = -1;
let nextCookie = 1;
/** The open async render section per name: its cookie. */
const openRenders = new Map<string, number>();

/** Throws if the marker module is missing (an old perf build, or release). */
export function enableBenchTrace(): void {
  const module = (NativeModules as Record<string, NativeTrace | undefined>).PocketlyBenchTrace;
  if (!module) throw new Error('trace=true needs the PocketlyBenchTrace module (a perf build with BM-05 trace markers)');
  native = module;
}

/** BM-05 profiling (`profile=true`): Hermes's sampling profiler around the run. Throws as enableBenchTrace. */
export function enableBenchProfile(): void {
  const module = (NativeModules as Record<string, NativeTrace | undefined>).PocketlyBenchTrace;
  if (!module?.profileStart) throw new Error('profile=true needs the PocketlyBenchTrace module with profileStart (a newer perf build)');
  profiler = module;
}

export function profileStart(): void {
  profiler?.profileStart();
}

/** The profile's path on the phone, or undefined without `profile=true`. */
export function profileStop(): string | undefined {
  return profiler?.profileStop();
}

export function benchTraceEnabled(): boolean {
  return native !== undefined;
}

/** A section on the JS thread; also samples Hermes's GC stats inside it (priceBatch: once a batch). */
export function traceBegin(name: string): void {
  if (!native) return;
  native.begin(name);
  sampleHermesGc();
}

export function traceEnd(): void {
  native?.end();
}

/** A zero-length section: a point in time on the calling thread. */
export function traceInstant(name: string): void {
  if (!native) return;
  native.begin(name);
  native.end();
}

/** Hermes's GC count and total GC time (µs), written as counters when they change. */
export function sampleHermesGc(): void {
  if (!native) return;
  const stats = typeof HermesInternal !== 'undefined' ? HermesInternal?.getInstrumentedStats?.() : undefined;
  if (!stats) return;
  const gcs = Number(stats.js_numGCs);
  const gcUs = Math.round(Number(stats.js_gcTime) * 1e6);
  if (Number.isFinite(gcs) && gcs !== lastGcs) {
    lastGcs = gcs;
    native.counter('hermesGCs', gcs);
  }
  if (Number.isFinite(gcUs) && gcUs !== lastGcUs) {
    lastGcUs = gcUs;
    native.counter('hermesGcUs', gcUs);
  }
}

/**
 * At the top of a screen's function component: an async section `name` from this render to this
 * component's commit (its layout effect). A render that never committed is closed when the next
 * one starts, so sections never pile up.
 */
export function useTraceRender(name: string): void {
  if (native) {
    const open = openRenders.get(name);
    if (open !== undefined) native.endAsync(name, open);
    const cookie = nextCookie++;
    openRenders.set(name, cookie);
    native.beginAsync(name, cookie);
  }
  useLayoutEffect(() => {
    const open = openRenders.get(name);
    if (!native || open === undefined) return;
    openRenders.delete(name);
    native.endAsync(name, open);
  });
}
