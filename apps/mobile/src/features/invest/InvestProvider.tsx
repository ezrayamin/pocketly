import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { PRICE_MARKETS } from '@pocketly/core-contract';
import type { PriceBatch, PriceConnection, PriceSource, PriceStats } from '@pocketly/core-contract';
import { core } from '../../core';
import { toUserError, type UserError } from '../errors';
import { getPriceSource, onPriceSourceChange } from './priceSettings';

/**
 * F10's one price subscription, shared by the Invest tab and the asset detail (ADR-0019 §8):
 * - it starts when the Invest tab is first opened (`start`), never at launch, so Home and BM-01
 *   pay nothing for it;
 * - it stops when the app goes to the background and starts again (a new connection, a snapshot,
 *   fresh 24h stats) when it comes back;
 * - one React update per batch (FR-INV-04: the core sends at most 4 a second).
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

  // The stream (ADR-0019 §8): only while started and in the foreground; a source change restarts it.
  useEffect(() => {
    if (!live) return;
    setState((s) => ({ ...s, source, connection: initialConnection(source) }));
    const onBatch = (batch: PriceBatch) =>
      setState((s) => {
        if (batch.ticks.length === 0) return s.connection === batch.connection ? s : { ...s, connection: batch.connection };
        const prices = { ...s.prices };
        for (const t of batch.ticks) prices[t.symbol] = t.price;
        return { ...s, prices, connection: batch.connection, updatedAt: Date.now() };
      });
    const sub = core.subscribePrices(MARKET_CODES, onBatch, { source });
    return () => sub.unsubscribe();
  }, [live, source]);

  // 24h stats and the last hour's closes: on start, on every return to the foreground, on Retry.
  const generation = useRef(0);
  useEffect(() => {
    if (!live) return;
    const g = ++generation.current;
    setState((s) => ({ ...s, loadingInfo: true }));
    Promise.all([
      core.getPriceStats(MARKET_CODES, source),
      Promise.all(MARKET_CODES.map((code) => core.getPriceHistory(code, 'HOUR', source))),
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
  }, [live, source, infoToken]);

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
  const value = useMemo(() => ({ state, start, reloadInfo }), [state, start, reloadInfo]);
  return <InvestContext.Provider value={value}>{children}</InvestContext.Provider>;
}

export function useInvest(): InvestContextValue {
  const value = useContext(InvestContext);
  if (!value) throw new Error('useInvest outside InvestProvider');
  return value;
}
