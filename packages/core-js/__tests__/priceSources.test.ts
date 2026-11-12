import type { NetworkMode, PriceBatch } from '@pocketly/core-contract';
import { feedConfig } from '../src/sync/priceFeed';
import { liveFeed, snapshotUrl, streamUrl } from '../src/sync/priceSources';
import type { PriceSocket, PriceTransport } from '../src/sync/priceSources';

/**
 * The live source (ADR-0019 §5–§6) against a fake exchange, on Jest's fake clock: reconnects,
 * backoff, the snapshot, the developer menu's down modes and the drop.
 */

class FakeSocket implements PriceSocket {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;
  constructor(readonly url: string) {}
  open() {
    this.onopen?.();
  }
  send(text: string) {
    this.onmessage?.({ data: text });
  }
  /** The server ends the connection (Binance does this to long-lived ones). */
  serverClose() {
    this.closed = true;
    this.onclose?.();
  }
  close() {
    this.closed = true;
  }
}

const trade = (s: string, t: number, p: string) =>
  `{"stream":"${s.toLowerCase()}@trade","data":{"e":"trade","E":1,"s":"${s}","t":${t},"p":"${p}","q":"0.01000000","T":1,"m":false,"M":true}}`;

function setup(mode: NetworkMode = 'NORMAL', snapshot = '[]') {
  const sockets: FakeSocket[] = [];
  const gets: string[] = [];
  const transport: PriceTransport = {
    connect: (url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    },
    get: (url) => {
      gets.push(url);
      return Promise.resolve(snapshot);
    },
  };
  const env = { now: () => Date.now(), networkMode: () => mode };
  const batches: PriceBatch[] = [];
  const config = feedConfig(['BTC', 'ETH'], { source: 'LIVE', batchIntervalMs: 250, seed: 1 });
  const feed = liveFeed(config, env, transport, (b) => batches.push(b));
  return { sockets, gets, batches, feed, config, setMode: (m: NetworkMode) => (mode = m) };
}

const flush = () => Promise.resolve().then(() => undefined);

beforeEach(() => jest.useFakeTimers({ now: 1_000_000 }));
afterEach(() => jest.useRealTimers());

describe('live price source', () => {
  it('opens one combined stream, fetches a snapshot on open, and turns LIVE on the first trade', async () => {
    const { sockets, gets, batches, config } = setup('NORMAL', '[{"symbol":"ETHUSDT","price":"2000.00000000"}]');
    expect(sockets).toHaveLength(1);
    expect(sockets[0].url).toBe(streamUrl(config));
    expect(sockets[0].url).toBe('wss://data-stream.binance.vision/stream?streams=btcusdt@trade/ethusdt@trade');
    sockets[0].open();
    await flush();
    expect(gets).toEqual([snapshotUrl(config)]);
    sockets[0].send(trade('BTCUSDT', 10, '70000.12345678'));
    jest.advanceTimersByTime(250);
    expect(batches).toEqual([
      {
        window: 0,
        ticks: [
          { symbol: 'BTC', price: 7_000_012, changeBps: 0, tradeId: 10 },
          { symbol: 'ETH', price: 200_000, changeBps: 0, tradeId: 0 },
        ],
        messagesParsed: 1,
        messagesRejected: 0,
        connection: 'LIVE',
        final: false,
      },
    ]);
  });

  it('a server closing a healthy connection: RECONNECTING, backoff, new socket, no duplicate tick', async () => {
    const { sockets, batches } = setup();
    sockets[0].open();
    sockets[0].send(trade('BTCUSDT', 10, '70000.00'));
    jest.advanceTimersByTime(250);
    sockets[0].serverClose();
    jest.advanceTimersByTime(250);
    expect(batches[batches.length - 1]).toMatchObject({ ticks: [], connection: 'RECONNECTING' });
    expect(sockets).toHaveLength(1);
    jest.advanceTimersByTime(1_090 - 250); // the first backoff for seed 1 (stream.json)
    expect(sockets).toHaveLength(2);
    sockets[1].open();
    await flush();
    sockets[1].send(trade('BTCUSDT', 10, '70000.00')); // the same trade again after the reconnect
    sockets[1].send(trade('BTCUSDT', 11, '70001.00'));
    jest.advanceTimersByTime(250);
    const last = batches[batches.length - 1];
    expect(last.connection).toBe('LIVE');
    expect(last.ticks).toEqual([{ symbol: 'BTC', price: 7_000_100, changeBps: 0, tradeId: 11 }]);
    expect(last.messagesRejected).toBe(1);
  });

  it('backoff grows while connecting fails, and resets after a message', () => {
    const { sockets } = setup();
    const opened = (n: number) => expect(sockets).toHaveLength(n);
    sockets[0].serverClose(); // fails before any message
    jest.advanceTimersByTime(1_089);
    opened(1);
    jest.advanceTimersByTime(1);
    opened(2);
    sockets[1].serverClose();
    jest.advanceTimersByTime(1_839);
    opened(2);
    jest.advanceTimersByTime(1);
    opened(3);
    sockets[2].open();
    sockets[2].send(trade('ETHUSDT', 1, '2000.00')); // resets the backoff
    sockets[2].serverClose();
    jest.advanceTimersByTime(4_600 * 0.8 - 1); // attempt 0 again: at most 1.2 s, not 4.6 s
    expect(sockets.length).toBe(4);
  });

  it('OFFLINE keeps the socket down until the mode changes', () => {
    const { sockets, feed, setMode, batches } = setup();
    sockets[0].open();
    sockets[0].send(trade('BTCUSDT', 1, '1.00'));
    setMode('OFFLINE');
    feed.networkChanged();
    expect(sockets[0].closed).toBe(true);
    jest.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(batches[batches.length - 1].connection).toBe('RECONNECTING');
    setMode('NORMAL');
    jest.advanceTimersByTime(35_100);
    expect(sockets).toHaveLength(2);
  });

  it('drop closes once and reconnects', () => {
    const { sockets, feed } = setup();
    sockets[0].open();
    feed.drop();
    expect(sockets[0].closed).toBe(true);
    jest.advanceTimersByTime(1_090);
    expect(sockets).toHaveLength(2);
  });

  it('unsubscribe closes the socket and stops every timer', () => {
    const { sockets, feed, batches } = setup();
    sockets[0].open();
    sockets[0].send(trade('BTCUSDT', 1, '1.00'));
    feed.unsubscribe();
    expect(sockets[0].closed).toBe(true);
    jest.advanceTimersByTime(120_000);
    expect(batches).toHaveLength(0);
    expect(sockets).toHaveLength(1);
    expect(jest.getTimerCount()).toBe(0);
  });
});
