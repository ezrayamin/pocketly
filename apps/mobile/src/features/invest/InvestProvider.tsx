import React, { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { StreamBenchCommit, renderOptOn, traceBegin, traceEnd, useStreamBench } from '@pocketly/bench-app';
import { PRICE_MARKETS } from '@pocketly/core-contract';
import type { PriceBatch, PriceConnection, PriceSource, PriceStats } from '@pocketly/core-contract';
import { core } from '../../core';
import { toUserError, type UserError } from '../errors';
import { getPriceSource, onPriceSourceChange } from './priceSettings';
import { priceStore, usePriceVersion } from './priceStore';

/**
 * F10's one price subscription, shared by the Invest tab and the asset detail (ADR-0019 §8):
 * - it starts when the Invest tab is first opened (`start`), never at launch, so Home and BM-01
 *   pay nothing for it;
 * - it stops when the app goes to the background and starts again (a new connection, a snapshot,
 *   fresh 24h stats) when it comes back;
 * - one React update per batch (FR-INV-04: the core sends at most 4 a second).
 *
 * BM-05 (perf builds, ADR-0020 §1): with the `stream` launch argument, `useStreamBench` holds the
 * subscription until the bench Start, sets the run's options and simulated stats/history, and sees
 * every batch. Elsewhere it is null and nothing changes.
 */

export const MARKET_CODES = PRICE_MARKETS.map((m) => m.code);

export interface InvestState {
  source: PriceSource;
  connection: PriceConnection;
  /** Latest price per market, cents of USDT. */
  prices: Record<string, number>;
  /** When the last batch with prices arrived (device clock), for "Last updated". */
  updatedAt?: number;
  /** The last 24 hours per market (getPriceStats). */
  stats: Record<string, PriceStats>;
  /** The last hour's closes per market, for the sparklines. */
  sparks: Record<string, number[]>;
  /** Why the 24h stats or sparklines couldn't load (prices may still stream). */
  infoError: UserError | null;
  loadingInfo: boolean;
}

interface InvestContextValue {
  state: InvestState;
  /** The Invest tab was opened: start streaming (idempotent). */
  start(): void;
  reloadInfo(): void;
  /** Where stats and history come from: the price source, or SIMULATED during a BM-05 run (ADR-0020 §5). */
  infoSource: PriceSource;
}

const initialConnection = (source: PriceSource): PriceConnection => (source === 'LIVE' ? 'RECONNECTING' : 'LIVE');

const InvestContext = createContext<InvestContextValue | null>(null);

export function InvestProvider({ children }: { children: React.ReactNode }) {
  const [started, setStarted] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  const [source, setSource] = useState<PriceSource>(getPriceSource);
  const [infoToken, setInfoToken] = useState(0);
  const [state, setState] = useState<InvestState>(() => ({
    source,
    connection: initialConnection(source),
    prices: {},
    stats: {},
    sparks: {},
    infoError: null,
    loadingInfo: false,
  }));

  useEffect(() => onPriceSourceChange(setSource), []);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => setForeground(next !== 'background'));
    return () => sub.remove();
  }, []);

  const live = started && foreground;
  const streamBench = useStreamBench();
  const subscribed = live && (streamBench === null || streamBench.streaming);
  const benchOptions = streamBench?.options;
  const benchOnBatch = streamBench?.onBatch;
  const infoSource = streamBench?.infoSource ?? source;

  // The stream (ADR-0019 §8): only while started and in the foreground; a source change restarts it.
  useEffect(() => {
    if (!subscribed) return;
    const runSource = benchOptions?.source ?? source;
    setState((s) => ({ ...s, source: runSource, connection: initialConnection(runSource) }));
    if (streamBench?.subscribe === false) return; // BM-05 idle: the control run streams nothing
    const onBatch = (batch: PriceBatch) => {
      traceBegin('priceBatch'); // BM-05 diagnostic trace (perf builds with trace=true; a no-op otherwise)
      benchOnBatch?.(batch);
      const apply = () =>
        setState((s) => {
          if (batch.ticks.length === 0) return s.connection === batch.connection ? s : { ...s, connection: batch.connection };
          const prices = { ...s.prices };
          for (const t of batch.ticks) prices[t.symbol] = t.price;
          return { ...s, prices, connection: batch.connection, updatedAt: Date.now() };
        });
      // BM-05 rendering before/after (renderOpt=on, perf builds only): prices go to priceStore,
      // whose subscribers (rows, chips, the detail) re-render alone, as a transition that React
      // renders in slices a tap's handler can run between; this state changes only with the
      // connection. Off: prices in this state, as shipped.
      if (renderOptOn()) {
        startTransition(() => {
          priceStore.apply(batch);
          setState((s) => (s.connection === batch.connection ? s : { ...s, connection: batch.connection }));
        });
      } else apply();
      traceEnd();
    };
    const sub = core.subscribePrices(MARKET_CODES, onBatch, benchOptions ?? { source });
    return () => sub.unsubscribe();
    // benchOptions is a new object each render; its content is fixed for the process (one launch argument).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscribed, source]);

  // 24h stats and the last hour's closes: on start, on every return to the foreground, on Retry.
  const generation = useRef(0);
  useEffect(() => {
    if (!live) return;
    const g = ++generation.current;
    setState((s) => ({ ...s, loadingInfo: true }));
    Promise.all([
      core.getPriceStats(MARKET_CODES, infoSource),
      Promise.all(MARKET_CODES.map((code) => core.getPriceHistory(code, 'HOUR', infoSource))),
    ]).then(
      ([stats, histories]) => {
        if (g !== generation.current) return;
        setState((s) => ({
          ...s,
          stats: Object.fromEntries(stats.map((x) => [x.symbol, x])),
          sparks: Object.fromEntries(histories.map((h) => [h.symbol, h.candles.map((c) => c.close)])),
          infoError: null,
          loadingInfo: false,
        }));
      },
      (e: unknown) => {
        if (g !== generation.current) return;
        setState((s) => ({ ...s, infoError: toUserError(e), loadingInfo: false }));
      },
    );
  }, [live, infoSource, infoToken]);

  const start = useCallback(() => setStarted(true), []);
  const reloadInfo = useCallback(() => setInfoToken((n) => n + 1), []);

  // Back online: a 24h-stats load that failed while the connection was down retries by itself, once
  // per reconnect (a transition, so a REST failure with a working socket doesn't loop).
  const previousConnection = useRef(state.connection);
  useEffect(() => {
    const was = previousConnection.current;
    previousConnection.current = state.connection;
    if (was !== 'LIVE' && state.connection === 'LIVE' && state.infoError) reloadInfo();
  }, [state.connection, state.infoError, reloadInfo]);
  const value = useMemo(() => ({ state, start, reloadInfo, infoSource }), [state, start, reloadInfo, infoSource]);
  return (
    <InvestContext.Provider value={value}>
      {children}
      {StreamBenchCommit && (renderOptOn() ? <PriceStoreBenchCommit /> : <StreamBenchCommit token={state} />)}
    </InvestContext.Provider>
  );
}

/** BM-05's commit probe with renderOpt=on: one entry per batch, from the store's batch count. */
function PriceStoreBenchCommit() {
  const version = usePriceVersion(true);
  return StreamBenchCommit && <StreamBenchCommit token={version} />;
}

export function useInvest(): InvestContextValue {
  const value = useContext(InvestContext);
  if (!value) throw new Error('useInvest outside InvestProvider');
  return value;
}
