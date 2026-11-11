import stream from '@pocketly/core-contract/fixtures/stream.json';
import { PRICE_SYMBOLS } from '@pocketly/core-contract';
import { PriceStream, TradeParser, feedConfig, generateMessages, listSource } from '../src/sync/priceFeed';

/**
 * stream.json's module-level cases (ADR-0018): the contract suite drives whole feeds through
 * Core.subscribePrices; these pin the parser, the windows and the generator directly. The Kotlin
 * twin is shared/src/jvmTest/.../contract/ContractFixturesTest.kt.
 */

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

describe('price feed fixtures (stream.json)', () => {
  it('the 20 symbols and their base prices', () => {
    expect(PRICE_SYMBOLS).toEqual(stream.symbols);
  });

  it.each(stream.parse.cases.map((c) => [c.name, c] as const))('parse: %s', (_, c) => {
    const parser = new TradeParser(stream.parse.symbols);
    expect(c.messages.map((m) => parser.parse(m))).toEqual(c.expect);
  });

  it.each(stream.windows.cases.map((c) => [c.name, c] as const))('windows: %s (at once and in 10 ms steps)', (_, c) => {
    const { symbols, intervalMs } = stream.windows;
    expect(new PriceStream(symbols, intervalMs, listSource(c.messages), c.finite).step(Number.MAX_SAFE_INTEGER)).toEqual(c.expect);
    const stepped = new PriceStream(symbols, intervalMs, listSource(c.messages), c.finite);
    const got = [];
    for (let t = 0; t <= 1000; t += 10) got.push(...stepped.step(t));
    expect(got).toEqual(c.expect);
  });

  it.each(stream.feeds.map((f) => [f.name, f] as const))('generator: %s', (_, f) => {
    const messages = generateMessages(feedConfig(f.symbols, f.options));
    expect(messages).toHaveLength(f.messageCount);
    expect(fnv1a(messages.join('\n'))).toBe(f.messagesHash);
    const firstMessages = f.messages ?? f.firstMessages ?? [];
    expect(firstMessages.length).toBeGreaterThan(0);
    expect(messages.slice(0, firstMessages.length)).toEqual(firstMessages);
    for (const r of f.rejected) expect(messages[r.i]).toBe(r.text);
  });
});
