import { useEffect, useRef, useState } from 'react';
import type { PriceBatch } from '@pocketly/core-contract';

/**
 * The latest price per market, outside React state, for the lighter per-batch rendering (BM-05
 * rendering before/after, `renderOpt=on`): each row, chip and the asset detail subscribes to its
 * own market, so a batch re-renders only what shows a price, not the screens around it. With
 * renderOpt off, InvestProvider keeps prices in its state as shipped and nothing reads this store.
 */
type Listener = (price: number) => void;

const prices = new Map<string, number>();
const listeners = new Map<string, Set<Listener>>();
const versionListeners = new Set<() => void>();
let updatedAt: number | undefined;
let version = 0;

export const priceStore = {
  /** A batch's ticks: each market's listeners hear its last price in the batch. */
  apply(batch: PriceBatch): void {
    if (batch.ticks.length === 0) return;
    const changed = new Map<string, number>();
    for (const t of batch.ticks) changed.set(t.symbol, t.price);
    for (const [symbol, price] of changed) {
      prices.set(symbol, price);
      listeners.get(symbol)?.forEach((l) => l(price));
    }
    updatedAt = Date.now();
    version++;
    versionListeners.forEach((l) => l());
  },
  get(symbol: string): number | undefined {
    return prices.get(symbol);
  },
  /** When the last batch with prices arrived (device clock), for "Last updated". */
  updatedAt(): number | undefined {
    return updatedAt;
  },
  subscribe(symbol: string, listener: Listener): () => void {
    let set = listeners.get(symbol);
    if (!set) listeners.set(symbol, (set = new Set()));
    set.add(listener);
    return () => set.delete(listener);
  },
  /** Called once per batch with prices (BM-05's commit probe). */
  subscribeVersion(listener: () => void): () => void {
    versionListeners.add(listener);
    return () => versionListeners.delete(listener);
  },
  version(): number {
    return version;
  },
  /** Tests only. */
  reset(): void {
    prices.clear();
    updatedAt = undefined;
    version = 0;
  },
};

/**
 * A market's live price from the store; undefined until its first tick. `enabled: false` (renderOpt
 * off) subscribes to nothing. While `paused` (the screen is covered), batches don't re-render the
 * caller; on resume it catches up with the latest price in one update.
 */
export function useMarketPrice(
  symbol: string,
  { enabled, paused = false }: { enabled: boolean; paused?: boolean },
): number | undefined {
  const [price, setPrice] = useState(() =>
    enabled ? priceStore.get(symbol) : undefined,
  );
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  useEffect(() => {
    if (!enabled) return;
    setPrice(priceStore.get(symbol));
    return priceStore.subscribe(symbol, (p) => {
      if (!pausedRef.current) setPrice(p);
    });
  }, [enabled, symbol]);
  useEffect(() => {
    if (enabled && !paused) setPrice(priceStore.get(symbol));
  }, [enabled, paused, symbol]);
  return price;
}

/** The store's batch count, re-rendering the caller once per batch with prices (BM-05's commit probe). */
export function usePriceVersion(enabled: boolean): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    return priceStore.subscribeVersion(() => setV(priceStore.version()));
  }, [enabled]);
  return v;
}
