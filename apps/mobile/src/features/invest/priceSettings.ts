import type { PriceSource } from '@pocketly/core-contract';

/**
 * Where the Invest tab's prices come from (ADR-0019 §3): the exchange (LIVE), unless the developer
 * menu's "Simulated prices" switch is on (for reviewers who can't reach Binance, and offline demos).
 * Process-wide; not persisted. Jest starts SIMULATED (jest.setup.js), so tests never open a socket.
 */
let source: PriceSource = 'LIVE';
const listeners = new Set<(source: PriceSource) => void>();

export function getPriceSource(): PriceSource {
  return source;
}

export function setPriceSource(next: PriceSource): void {
  if (next === source) return;
  source = next;
  for (const l of listeners) l(next);
}

export function onPriceSourceChange(listener: (source: PriceSource) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
