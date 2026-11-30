import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DEFAULT_PRICE_BATCH_INTERVAL_MS, PRICE_MARKETS } from '@pocketly/core-contract';
import type { PriceBatch, PriceCandle, PriceConnection, PriceRange, PriceSource, PriceStreamOptions } from '@pocketly/core-contract';
import { BM05_REPLAY_PORT } from '@pocketly/core-contract/src/benchConstants';
import { core } from '../core';
import { darkColors as colors, spacing } from '../theme/tokens'; // bench screens stay dark (ADR-0023)
import { bench } from './benchCore';
import { enableBenchProfile, enableBenchTrace, profileStart, profileStop, sampleHermesGc, traceInstant } from './benchTrace';
import { renderOptOn } from './renderOpt';

/**
 * BM-05 on the Invest tab (docs/benchmarking.md §6, ADR-0020 §1). Perf bundles only: release
 * resolves `@pocketly/bench-app` to disabled.ts, where `useStreamBench` returns null and the
 * panel and commit probe are null, so InvestProvider runs exactly as shipped.
 *
 * With the `stream` launch argument (`idle`, or `<feed>-<rate>`, e.g. `replay-100`):
 * - before Start, each market's DAY history is generated once and kept (`benchHistory`), so a
 *   detail opened during the run only reads it: tapOpen is navigation and rendering under load,
 *   not candle generation (ADR-0020 §5);
 * - InvestProvider holds the subscription until Start, subscribes with this run's options
 *   (replay: LIVE to the replay server; staged: SIMULATED after prepareStream; idle: nothing, the
 *   control), loads stats SIMULATED, and hands every batch to `onBatch`;
 * - the row and Back handlers mark each tap (`streamTap`), and the probe pairs every mark with
 *   the Event Timing entry whose processing covers it, so a tap with no entry is counted, not
 *   mistaken for the next one;
 * - `StreamBenchCommit` (inside the provider) records when each batch's React commit happened;
 * - `StreamBenchPanel` (on the tab) is the Start button and, when the run is over, the probe
 *   element that the runner reads with uiautomator (this ROM rate-limits app logging).
 */
declare const performance: { now(): number };
declare const PerformanceObserver:
  | (new (cb: (list: { getEntries(): EventEntry[] }) => void) => {
      observe(o: { type: string; buffered?: boolean; durationThreshold?: number }): void;
      disconnect(): void;
    })
  | undefined;

interface EventEntry {
  name: string;
  startTime: number;
  duration: number;
  processingStart: number;
  processingEnd: number;
}

export type TapKind = 'open' | 'back';
interface TapMark {
  kind: TapKind;
  at: number;
}

export type StreamFeed = 'idle' | 'replay' | 'staged';
export const STREAM_FEEDS: readonly StreamFeed[] = ['replay', 'staged'];
/** Trades per second per market (10 markets: 200 / 1,000 / 4,000 messages a second; 400 is the stress test). */
export const STREAM_RATES = [20, 100, 400] as const;
export type StreamRate = 0 | (typeof STREAM_RATES)[number];
/** `idle` is the control: the same taps with no stream (benchmarking.md §6). */
export const STREAM_RUNS: readonly string[] = ['idle', ...STREAM_FEEDS.flatMap((f) => STREAM_RATES.map((r) => `${f}-${r}`))];
/** The range a detail opens on (AssetDetailScreen), preloaded before Start. */
const DETAIL_RANGE: PriceRange = 'DAY';

export const STREAM_DURATION_MS = 20_000;
/** The replay server has sent everything by then; a run still short of it is over (timeout=1). */
const REPLAY_GRACE_MS = 5_000;
const LAG_PROBE_MS = 16;
const MARKET_CODES = PRICE_MARKETS.map((m) => m.code);
const REPLAY_STREAM_URL = `ws://localhost:${BM05_REPLAY_PORT}/stream`;
const REPLAY_REST_URL = `http://localhost:${BM05_REPLAY_PORT}`;

export interface StreamRun {
  feed: StreamFeed;
  rate: StreamRate;
}

export function parseStreamRun(value: string): StreamRun | undefined {
  if (!STREAM_RUNS.includes(value)) return undefined;
  if (value === 'idle') return { feed: 'idle', rate: 0 };
  const [feed, rate] = value.split('-');
  return { feed: feed as StreamFeed, rate: Number(rate) as StreamRate };
}

/** Messages in one run: 10 markets × rate × 20 s (core-js messageCount). */
export function expectedMessages(run: StreamRun): number {
  return Math.ceil((STREAM_DURATION_MS * MARKET_CODES.length * run.rate) / 1000);
}

type Phase = 'preparing' | 'ready' | 'streaming' | 'done' | 'failed';

interface Recording {
  startAt: number;
  endAt: number;
  commits: number[];
  lag: number[];
  taps: EventEntry[];
  marks: TapMark[];
  last: PriceBatch | null;
  batches: number;
  /** LIVE → not LIVE during the run: a dropped connection (replay starts RECONNECTING, which isn't one). */
  drops: number;
  connection: PriceConnection | null;
  timedOut: boolean;
}

const state = {
  run: undefined as StreamRun | undefined,
  phase: 'preparing' as Phase,
  error: '',
  probe: '',
  rec: newRecording(),
};
const listeners = new Set<() => void>();
let version = 0;
let stopProbes: (() => void) | undefined;

function newRecording(): Recording {
  return { startAt: 0, endAt: 0, commits: [], lag: [], taps: [], marks: [], last: null, batches: 0, drops: 0, connection: null, timedOut: false };
}

function emit(): void {
  version++;
  for (const l of listeners) l();
}

function setPhase(phase: Phase, error = ''): void {
  state.phase = phase;
  if (error) state.error = error;
  emit();
}

/** Each market's DAY candles, generated before Start (ADR-0020 §5); key `<code>:<range>`. */
const historyCache = new Map<string, PriceCandle[]>();

/**
 * The candles mapped linearly onto [lo, hi] (cents): the lowest low becomes lo and the highest high
 * hi, the shapes and volumes unchanged. Replay runs fit each market's simulated history to the
 * feed's own price range (the replay server's /bench/range), so the live price never leaves the
 * chart's scale, as with real prices (BM-05 rendering before/after, docs/benchmarking.md §6).
 */
export function fitHistory(candles: PriceCandle[], lo: number, hi: number): PriceCandle[] {
  if (candles.length === 0) return candles;
  const hLo = Math.min(...candles.map((c) => c.low));
  const hHi = Math.max(...candles.map((c) => c.high));
  const scale = hHi > hLo ? (hi - lo) / (hHi - hLo) : 0;
  const map = (v: number) => Math.round(lo + (v - hLo) * scale);
  return candles.map((c) => ({ ...c, open: map(c.open), high: map(c.high), low: map(c.low), close: map(c.close) }));
}

async function fitHistoriesToFeed(): Promise<void> {
  const symbols = encodeURIComponent(JSON.stringify(PRICE_MARKETS.map((m) => m.symbol)));
  const res = await fetch(`${REPLAY_REST_URL}/bench/range?symbols=${symbols}`);
  if (!res.ok) throw new Error(`/bench/range: HTTP ${res.status}`);
  const ranges = (await res.json()) as Record<string, [number, number]>;
  for (const code of MARKET_CODES) {
    const key = `${code}:${DETAIL_RANGE}`;
    const candles = historyCache.get(key);
    const r = ranges[code];
    if (!candles || !r) throw new Error(`/bench/range: no range for ${code}`);
    historyCache.set(key, fitHistory(candles, r[0], r[1]));
  }
}

/**
 * AssetDetailScreen: the candles preloaded for this run, or undefined (no run, or another range),
 * in which case the screen loads them as usual.
 */
export function benchHistory(symbol: string, range: PriceRange): PriceCandle[] | undefined {
  return state.run ? historyCache.get(`${symbol}:${range}`) : undefined;
}

/** The row (open) and Back (back) handlers: a tap the probe pairs with its Event Timing entry. */
export function streamTap(kind: TapKind): void {
  if (state.phase !== 'streaming') return;
  // With trace=true: the handler's point in the trace, and Hermes's GC count at it.
  traceInstant(`tap:${kind}`);
  sampleHermesGc();
  state.rec.marks.push({ kind, at: performance.now() });
}

function runName(run: StreamRun): string {
  return run.feed === 'idle' ? 'idle' : `${run.feed}-${run.rate}`;
}

/**
 * Called once at launch with the `stream` launch argument, before the tab opens. Every run
 * generates each market's detail history now; replay points the core at the replay server
 * (ADR-0020 §4); staged generates the feed. All of it outside the measured window: the tab shows
 * Start once it is done. `trace` (the `trace=true` launch argument) turns on the diagnostic trace
 * markers (benchTrace.ts).
 */
export function configureStreamBench(value: string, trace = false, profile = false): void {
  const run = parseStreamRun(value);
  if (!run) throw new Error(`unknown stream run "${value}"`);
  if (trace) enableBenchTrace();
  if (profile) enableBenchProfile();
  state.run = run;
  state.phase = 'preparing';
  // Inside a promise: a synchronous throw becomes a visible failure too.
  Promise.resolve()
    .then(() =>
      Promise.all(
        MARKET_CODES.map((code) =>
          core.getPriceHistory(code, DETAIL_RANGE, 'SIMULATED').then((h) => historyCache.set(`${code}:${DETAIL_RANGE}`, h.candles)),
        ),
      ),
    )
    .then(() => (run.feed === 'replay' ? fitHistoriesToFeed() : undefined))
    .then(() => {
      if (run.feed === 'replay') bench.usePriceServer(REPLAY_STREAM_URL, REPLAY_REST_URL);
      else if (run.feed === 'staged') return bench.prepareStream(MARKET_CODES, streamOptions(run));
    })
    .then(
      () => setPhase('ready'),
      (e: unknown) => setPhase('failed', `prepare: ${String(e)}`),
    );
}

function streamOptions(run: StreamRun): PriceStreamOptions {
  if (run.feed === 'replay') return { source: 'LIVE', batchIntervalMs: DEFAULT_PRICE_BATCH_INTERVAL_MS, seed: 1 };
  // idle never subscribes; SIMULATED only sets the tab's connection state as in a staged run.
  if (run.feed === 'idle') return { source: 'SIMULATED' };
  return { source: 'SIMULATED', ticksPerSymbolPerSecond: run.rate, batchIntervalMs: DEFAULT_PRICE_BATCH_INTERVAL_MS, durationMs: STREAM_DURATION_MS, seed: 1 };
}

/**
 * Each tap mark with the touchend entry whose processing covers it (the handler runs inside it),
 * as `kind:inputDelay:duration` (ms); a mark without one is `kind:-:-` (counted as missing). RN
 * 0.87's default duration threshold is 0, so every touchend should have an entry.
 */
function pairTaps(rec: Recording): string[] {
  const entries = rec.taps.filter((e) => e.name === 'touchend');
  return rec.marks.map(({ kind, at }) => {
    const e = entries.find((x) => x.processingStart <= at + 0.5 && at <= x.processingEnd + 0.5);
    return e ? `${kind}:${(e.processingStart - e.startTime).toFixed(1)}:${e.duration.toFixed(1)}` : `${kind}:-:-`;
  });
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

/**
 * Where each handler mark and each touch fell, in ms after Start, so a run that ends on the wrong
 * screen shows which tap went missing. `marks`: `kind@ms` per handler mark. `touches`: `ms+` per
 * Event Timing touchend whose handler marked, `ms-` per one that reached JS with no mark. A tap the
 * runner sent with no touch here never reached JS.
 */
function tapTimeline(rec: Recording): { marks: string; touches: string } {
  const ms = (t: number) => (t - rec.startAt).toFixed(0);
  const entries = rec.taps.filter((e) => e.name === 'touchend');
  const marked = (e: EventEntry) => rec.marks.some(({ at }) => e.processingStart <= at + 0.5 && at <= e.processingEnd + 0.5);
  return {
    marks: rec.marks.map(({ kind, at }) => `${kind}@${ms(at)}`).join(','),
    touches: entries.map((e) => `${ms(e.startTime)}${marked(e) ? '+' : '-'}`).join(','),
  };
}

/** The run's numbers as `key=value;…`; taps in order as `kind:inputDelay:duration` (ms). */
export function probeText(run: StreamRun, rec: Recording): string {
  const gaps = rec.commits.slice(1).map((t, i) => t - rec.commits[i]);
  const taps = pairTaps(rec);
  const timeline = tapTimeline(rec);
  return [
    `run=${runName(run)}`,
    `expected=${expectedMessages(run)}`,
    `parsed=${rec.last?.messagesParsed ?? 0}`,
    `rejected=${rec.last?.messagesRejected ?? 0}`,
    `batches=${rec.batches}`,
    `commits=${rec.commits.length}`,
    `drops=${rec.drops}`,
    `timeout=${rec.timedOut ? 1 : 0}`,
    `endAt=${(rec.endAt - rec.startAt).toFixed(0)}`,
    `gapP50=${percentile(gaps, 50).toFixed(1)}`,
    `gapP95=${percentile(gaps, 95).toFixed(1)}`,
    `gapMax=${percentile(gaps, 100).toFixed(1)}`,
    `lagP50=${percentile(rec.lag, 50).toFixed(1)}`,
    `lagP95=${percentile(rec.lag, 95).toFixed(1)}`,
    `lagMax=${percentile(rec.lag, 100).toFixed(1)}`,
    `lagN=${rec.lag.length}`,
    `eventNames=${[...new Set(rec.taps.map((e) => e.name))].join(',')}`,
    `tapMarks=${rec.marks.length}`,
    `tapsMissing=${taps.filter((t) => t.endsWith(':-:-')).length}`,
    `taps=${taps.join(',')}`,
    `marks=${timeline.marks}`,
    `touches=${timeline.touches}`,
    `renderOpt=${renderOptOn() ? 'on' : 'off'}`,
  ].join(';');
}

function start(): void {
  const run = state.run;
  if (!run || state.phase !== 'ready') return;
  const rec = newRecording();
  state.rec = rec;
  profileStart(); // BM-05 profiling (profile=true only)
  rec.startAt = performance.now();

  // Event Timing (ADR-0018's spike): every tap's input delay and tap → mount.
  let observer: { disconnect(): void } | undefined;
  if (PerformanceObserver) {
    const o = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) rec.taps.push(e);
    });
    o.observe({ type: 'event', durationThreshold: 0 });
    observer = o;
  }
  // JS-thread lag: how late a 16 ms timer fires.
  let expected = performance.now() + LAG_PROBE_MS;
  const lagTimer = setInterval(() => {
    const now = performance.now();
    rec.lag.push(Math.max(0, now - expected));
    expected = now + LAG_PROBE_MS;
    sampleHermesGc(); // trace=true only: Hermes's GC count every tick

  }, LAG_PROBE_MS);
  // Replay has no final batch: the run is over when every message is in, or after the grace period.
  // Idle has no batches at all: it is over after the stream's 20 s, as a stream would be.
  const deadline =
    run.feed === 'replay'
      ? setTimeout(() => {
          rec.timedOut = true;
          finish();
        }, STREAM_DURATION_MS + REPLAY_GRACE_MS)
      : run.feed === 'idle'
        ? setTimeout(finish, STREAM_DURATION_MS)
        : undefined;
  stopProbes = () => {
    clearInterval(lagTimer);
    clearTimeout(deadline);
    observer?.disconnect();
    stopProbes = undefined;
  };
  if (!PerformanceObserver) state.error = 'no PerformanceObserver';
  setPhase('streaming');
}

function finish(): void {
  if (state.phase !== 'streaming' || !state.run) return;
  state.rec.endAt = performance.now();
  stopProbes?.();
  profileStop(); // BM-05 profiling (profile=true only): written before the probe shows
  setPhase('done');
  // A tick later, so the last batch's own commit is counted.
  setTimeout(() => {
    if (state.run) state.probe = probeText(state.run, state.rec);
    emit();
  }, 0);
}

function onBatch(batch: PriceBatch): void {
  if (state.phase !== 'streaming' || !state.run) return;
  const rec = state.rec;
  rec.batches++;
  rec.last = batch;
  if (rec.connection === 'LIVE' && batch.connection !== 'LIVE') rec.drops++;
  rec.connection = batch.connection;
  if (batch.final || batch.messagesParsed + batch.messagesRejected >= expectedMessages(state.run)) {
    // After this batch's commit (StreamBenchCommit records it first).
    setTimeout(finish, 0);
  }
}

function useBenchVersion(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
}

export interface StreamBench {
  /** False until Start: InvestProvider doesn't subscribe before. */
  streaming: boolean;
  /** False for idle (the control): Start begins the run but nothing streams. */
  subscribe: boolean;
  options: PriceStreamOptions;
  /** Stats and history during a run (ADR-0020 §5). */
  infoSource: PriceSource;
  onBatch(batch: PriceBatch): void;
}

/** InvestProvider's hook: null without the `stream` launch argument. */
export function useStreamBench(): StreamBench | null {
  useBenchVersion();
  const run = state.run;
  if (!run) return null;
  // Streaming stays true after the run, so the subscription isn't torn down while the probe is read.
  const streaming = state.phase === 'streaming' || state.phase === 'done';
  return { streaming, subscribe: run.feed !== 'idle', options: streamOptions(run), infoSource: 'SIMULATED', onBatch };
}

/** Inside InvestProvider, next to its children: one entry per batch commit while streaming. */
export function StreamBenchCommit({ token }: { token: unknown }) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (state.phase === 'streaming') state.rec.commits.push(performance.now());
  }, [token]);
  return null;
}

/** On the Invest tab: Start, then the probe once the run is over. Nothing without a run. */
export function StreamBenchPanel() {
  useBenchVersion();
  const insets = useSafeAreaInsets();
  const run = state.run;
  if (!run) return null;
  const { phase } = state;
  const probe = phase === 'failed' ? probeText(run, state.rec) : state.probe;
  return (
    <View style={[styles.panel, { top: insets.top + spacing.xs }]} pointerEvents="box-none">
      <Pressable onPress={start} style={styles.start} testID="stream-start" accessibilityRole="button">
        <Text style={styles.startText}>{phase === 'ready' ? 'Start' : phase}</Text>
      </Pressable>
      {state.error ? (
        <Text style={styles.error} testID="stream-failed">
          {state.error}
        </Text>
      ) : null}
      {probe ? (
        <Text style={styles.probe} accessibilityLabel={`stream-probe ${probe}`} testID="stream-probe">
          .
        </Text>
      ) : null}
    </View>
  );
}

/**
 * The probe alone, for the asset detail (`screen=detail` appended): a run that ends with the detail
 * still open is readable too, and says so, instead of showing no probe at all.
 */
export function StreamBenchProbe({ screen }: { screen: string }) {
  useBenchVersion();
  const run = state.run;
  if (!run) return null;
  const probe = state.phase === 'failed' ? probeText(run, state.rec) : state.probe;
  return probe ? (
    <Text style={styles.probe} accessibilityLabel={`stream-probe ${probe};screen=${screen}`} testID="stream-probe-detail">
      .
    </Text>
  ) : null;
}

/** Tests only: back to no run. */
export function resetStreamBench(): void {
  stopProbes?.();
  state.run = undefined;
  state.phase = 'preparing';
  state.error = '';
  state.probe = '';
  state.rec = newRecording();
  historyCache.clear();
  emit();
}

const styles = StyleSheet.create({
  // Just below the status bar, centred between the title and the bell: away from the rows the runner taps.
  panel: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  start: { backgroundColor: colors.primary, borderRadius: 999, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  startText: { color: colors.onPrimary, fontWeight: '700', fontSize: 12 },
  error: { color: colors.danger, fontSize: 11, maxWidth: 220 },
  // Tiny and nearly transparent, as BM-07's flow marks: still in the accessibility tree.
  probe: { width: 2, height: 2, opacity: 0.02, fontSize: 1 },
});
