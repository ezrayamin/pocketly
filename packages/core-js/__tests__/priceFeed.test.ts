import stream from '@pocketly/core-contract/fixtures/stream.json';
import { CoreError, PRICE_MARKETS } from '@pocketly/core-contract';
import type { PriceBatch, PriceConnection, PriceRange } from '@pocketly/core-contract';
import { SeededRandom } from '../src/data/random';
import {
  PriceStream,
  TradeParser,
  backoffDelay,
  feedConfig,
  fnv1aSeed,
  generateMessages,
  marketOf,
  parseKlines,
  parseStats,
  simulatedHistory,
  simulatedStats,
} from '../src/sync/priceFeed';

/**
 * stream.json's module-level cases (ADR-0018, ADR-0019): the contract suite drives whole feeds
 * through Core.subscribePrices; these pin the parser, the windows, klines, history, backoff and the
 * generator directly. The Kotlin twin is shared/src/jvmTest/.../contract/ContractFixturesTest.kt.
 */

type WindowEvent = { T: number; text?: string; connection?: string; snapshot?: string };

function runWindows(events: WindowEvent[], finite: boolean, stepped: boolean): PriceBatch[] {
  const s = new PriceStream(stream.windows.symbols.map(marketOf), stream.windows.intervalMs, 'LIVE');
  const apply = (e: WindowEvent) => {
    if (e.text !== undefined) s.receive(e.text, e.T);
    else if (e.connection !== undefined) s.setConnection(e.connection as PriceConnection, e.T);
    else s.snapshot(e.snapshot!, e.T);
  };
  if (!stepped) {
    events.forEach(apply);
    return finite ? s.finish() : s.closeDue(Number.MAX_SAFE_INTEGER);
  }
  const last = events[events.length - 1].T;
  const out: PriceBatch[] = [];
  let i = 0;
  for (let t = 0; t <= 1000; t += 10) {
    while (i < events.length && events[i].T <= t) apply(events[i++]);
    out.push(...(finite && t >= last ? s.finish() : s.closeDue(t)));
  }
  return out;
}

describe('price feed fixtures (stream.json)', () => {
  it('the ten markets', () => {
    expect(PRICE_MARKETS).toEqual(stream.markets);
  });

  it.each(stream.parse.cases.map((c) => [c.name, c] as const))('parse: %s', (_, c) => {
    const parser = new TradeParser(stream.parse.symbols.map(marketOf));
    const got = (c.steps as (string | { snapshot: string })[]).map((step) =>
      typeof step === 'string' ? parser.parse(step) : parser.snapshot(step.snapshot),
    );
    expect(got).toEqual(c.expect);
  });

  it.each(stream.windows.cases.map((c) => [c.name, c] as const))('windows: %s (at once and in 10 ms steps)', (_, c) => {
    expect(runWindows(c.events as WindowEvent[], c.finite, false)).toEqual(c.expect);
    expect(runWindows(c.events as WindowEvent[], c.finite, true)).toEqual(c.expect);
  });

  it.each(stream.klines.map((c) => [c.name, c] as const))('klines: %s', (_, c) => {
    if (c.expect === 'SERVER_ERROR') {
      expect(() => parseKlines(c.text)).toThrow(expect.objectContaining({ code: 'SERVER_ERROR' }));
      expect(() => parseKlines(c.text)).toThrow(CoreError);
    } else {
      expect(parseKlines(c.text)).toEqual(c.expect);
    }
  });

  it.each(stream.stats.cases.map((c) => [c.name, c] as const))('24h stats: %s', (_, c) => {
    const markets = stream.stats.symbols.map(marketOf);
    if (c.expect === 'SERVER_ERROR') {
      expect(() => parseStats(c.text, markets)).toThrow(expect.objectContaining({ code: 'SERVER_ERROR' }));
    } else {
      expect(parseStats(c.text, markets)).toEqual(c.expect);
    }
  });

  it.each(stream.history.map((h) => [`${h.symbol} ${h.range}`, h] as const))('simulated history: %s', (_, h) => {
    expect(simulatedHistory(marketOf(h.symbol), h.range as PriceRange, h.nowMs)).toEqual(h.candles);
  });

  it('simulated 24h stats', () => {
    const { nowMs, stats } = stream.simulatedStats;
    expect(PRICE_MARKETS.map((m) => simulatedStats(m, nowMs))).toEqual(stats);
  });

  it('reconnect backoff', () => {
    const rng = new SeededRandom(stream.backoff.seed);
    expect(stream.backoff.delaysMs.map((_, attempt) => backoffDelay(attempt, rng))).toEqual(stream.backoff.delaysMs);
  });

  it.each(stream.feeds.map((f) => [f.name, f] as const))('generator: %s', (_, f) => {
    const messages = generateMessages(feedConfig(f.symbols, f.options));
    expect(messages).toHaveLength(f.messageCount);
    expect(fnv1aSeed(messages.join('\n')) >>> 0).toBe(f.messagesHash);
    const firstMessages = f.messages ?? f.firstMessages ?? [];
    expect(firstMessages.length).toBeGreaterThan(0);
    expect(messages.slice(0, firstMessages.length)).toEqual(firstMessages);
    for (const r of f.rejected) expect(messages[r.i]).toBe(r.text);
  });
});
