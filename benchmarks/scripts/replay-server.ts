/**
 * BM-05's replay server (ADR-0020 §3): plays core-js's generated price feed to the app over a real
 * WebSocket, in Binance's combined-stream format, so both cores parse what a socket hands them
 * and the run doesn't depend on the internet. The phone reaches it through
 * `adb reverse tcp:8765 tcp:8765` as ws://localhost:8765 (perf builds permit cleartext there only).
 *
 *   npx tsx benchmarks/scripts/replay-server.ts --rate <20|100|400> [--port 8765] [--duration 20000]
 *
 * - WebSocket /stream?streams=btcusdt@trade/…: from the moment a connection opens, every message
 *   of the feed (10 markets × rate × duration, seed 1, the six corruption kinds included) at its
 *   scheduled time, then silence. Each connection gets the whole feed, so a reconnect is visible.
 * - GET /api/v3/ticker/price?symbols=[…]: the reconnect snapshot, the feed's starting prices.
 * - GET /bench/range?symbols=[…]: each market's lowest and highest price in the whole feed
 *   (snapshot included), in cents as the app parses them, so the app can fit the asset detail's
 *   simulated history to the prices it will receive (BM-05 rendering before/after, §6).
 * - GET /health: "ok"; the runner waits for it.
 * - GET /stats[?reset=1]: what each connection since the last reset was sent and how late (JSON);
 *   the runner saves it next to the app's probe. Any other request is a 404, counted there.
 */
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { performance } from 'node:perf_hooks';
import WebSocket from 'ws';
import { PRICE_MARKETS } from '@pocketly/core-contract';
import { BM05_REPLAY_PORT } from '@pocketly/core-contract/src/benchConstants';
import { FeedGenerator, TradeParser, feedConfig, formatDecimal, generateMessages, messageTime } from '@pocketly/core-js/src/sync/priceFeed';
import type { FeedConfig } from '@pocketly/core-js/src/sync/priceFeed';

function arg(name: string, fallback?: string): string {
  const i = process.argv.indexOf(`--${name}`);
  const value = i >= 0 ? process.argv[i + 1] : fallback;
  if (value === undefined) {
    console.error(`usage: replay-server.ts --rate <20|100|400> [--port ${BM05_REPLAY_PORT}] [--duration 20000]`);
    process.exit(2);
  }
  return value;
}

const RATE = Number(arg('rate'));
const PORT = Number(arg('port', String(BM05_REPLAY_PORT)));
const DURATION_MS = Number(arg('duration', '20000'));
/** The pacing loop's period: Node's timers don't go below ~1 ms. */
const PUMP_MS = 1;

interface Feed {
  config: FeedConfig;
  messages: string[];
  times: number[];
}

const feeds = new Map<string, Feed>();

/** The feed for these markets (from the URL, as Binance reads it), generated once. */
function feedFor(codes: string[]): Feed {
  const key = codes.join(',');
  let feed = feeds.get(key);
  if (!feed) {
    const config = feedConfig(codes, { ticksPerSymbolPerSecond: RATE, durationMs: DURATION_MS, seed: 1 });
    const messages = generateMessages(config);
    feed = { config, messages, times: messages.map((_, i) => messageTime(config, i)) };
    feeds.set(key, feed);
  }
  return feed;
}

function codesFromSymbols(symbols: string[]): string[] {
  return symbols.map((s) => {
    const market = PRICE_MARKETS.find((m) => m.symbol.toLowerCase() === s.toLowerCase());
    if (!market) throw new Error(`unknown symbol ${s}`);
    return market.code;
  });
}

interface ConnectionStats {
  openedAt: string;
  url: string;
  expected: number;
  sent: number;
  /** How late each message left, ms after its scheduled time. */
  lateP50: number;
  lateP99: number;
  lateMax: number;
  /** Largest send buffer seen (bytes): a phone that reads slower than the feed shows here. */
  maxBufferedBytes: number;
  closedEarly: boolean;
  finished: boolean;
}

let connections: ConnectionStats[] = [];
let unexpected: string[] = [];

function pct(sorted: Float64Array, p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

function replay(ws: WebSocket, url: string): void {
  const streams = new URL(url, 'http://localhost').searchParams.get('streams') ?? '';
  let feed: Feed;
  try {
    feed = feedFor(codesFromSymbols(streams.split('/').map((s) => s.replace(/@trade$/, ''))));
  } catch (e) {
    unexpected.push(`ws ${url}: ${String(e)}`);
    ws.close(1008, 'bad streams');
    return;
  }
  const stats: ConnectionStats = {
    openedAt: new Date().toISOString(),
    url,
    expected: feed.messages.length,
    sent: 0,
    lateP50: 0,
    lateP99: 0,
    lateMax: 0,
    maxBufferedBytes: 0,
    closedEarly: false,
    finished: false,
  };
  connections.push(stats);
  const late = new Float64Array(feed.messages.length);
  const start = performance.now();
  let i = 0;
  let timer: NodeJS.Timeout | undefined;

  const summarize = () => {
    const sorted = late.slice(0, i).sort();
    stats.sent = i;
    stats.lateP50 = Number(pct(sorted, 0.5).toFixed(2));
    stats.lateP99 = Number(pct(sorted, 0.99).toFixed(2));
    stats.lateMax = Number((sorted[sorted.length - 1] ?? 0).toFixed(2));
  };
  const pump = () => {
    const elapsed = performance.now() - start;
    while (i < feed.messages.length && feed.times[i] <= elapsed) {
      ws.send(feed.messages[i]);
      late[i] = elapsed - feed.times[i];
      i++;
    }
    stats.maxBufferedBytes = Math.max(stats.maxBufferedBytes, ws.bufferedAmount);
    if (i < feed.messages.length) {
      timer = setTimeout(pump, PUMP_MS);
    } else {
      stats.finished = true;
      summarize();
      console.log(`  sent ${i} messages, late p99 ${stats.lateP99} ms, max ${stats.lateMax} ms`);
    }
  };
  ws.on('close', () => {
    clearTimeout(timer);
    if (!stats.finished) {
      stats.closedEarly = true;
      summarize();
      console.log(`  closed after ${i}/${feed.messages.length} messages`);
    }
  });
  pump();
}

function snapshot(url: URL): string | undefined {
  const raw = url.searchParams.get('symbols');
  if (!raw) return undefined;
  const codes = codesFromSymbols(JSON.parse(raw) as string[]);
  const config = feedFor(codes).config;
  const bySymbol = new Map(config.markets.map((m) => [m.code, m.symbol]));
  // The feed's starting prices, as Binance's /ticker/price writes them (8 decimals).
  const prices = new FeedGenerator(config).currentPrices();
  return JSON.stringify(prices.map(({ code, price }) => ({ symbol: bySymbol.get(code), price: `${formatDecimal(price, 2)}000000` })));
}

function range(url: URL): string | undefined {
  const raw = url.searchParams.get('symbols');
  if (!raw) return undefined;
  const { config, messages } = feedFor(codesFromSymbols(JSON.parse(raw) as string[]));
  const out: Record<string, [number, number]> = {};
  const add = (code: string, price: number) => {
    const r = out[code];
    out[code] = r ? [Math.min(r[0], price), Math.max(r[1], price)] : [price, price];
  };
  for (const { code, price } of new FeedGenerator(config).currentPrices()) add(code, price);
  const parser = new TradeParser(config.markets);
  for (const m of messages) {
    const tick = parser.parse(m);
    if (tick) add(tick.symbol, tick.price);
  }
  return JSON.stringify(out);
}

function handle(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const send = (status: number, body: string, type = 'application/json') => {
    res.writeHead(status, { 'content-type': type });
    res.end(body);
  };
  try {
    if (url.pathname === '/health') return send(200, `ok rate=${RATE} duration=${DURATION_MS}`, 'text/plain');
    if (url.pathname === '/stats') {
      send(200, JSON.stringify({ rate: RATE, durationMs: DURATION_MS, connections, unexpected }));
      if (url.searchParams.get('reset') === '1') {
        connections = [];
        unexpected = [];
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === '/bench/range') {
      const body = range(url);
      if (body) return send(200, body);
    }
    if (req.method === 'GET' && url.pathname === '/api/v3/ticker/price') {
      const body = snapshot(url);
      if (body) return send(200, body);
    }
  } catch (e) {
    unexpected.push(`${req.method} ${req.url}: ${String(e)}`);
    return send(400, JSON.stringify({ msg: String(e) }));
  }
  unexpected.push(`${req.method} ${req.url}`);
  send(404, JSON.stringify({ msg: 'not served by the BM-05 replay server' }));
}

if (!(PRICE_MARKETS.length > 0) || ![20, 100, 400].includes(RATE)) {
  console.error(`--rate must be 20, 100 or 400 (got ${RATE})`);
  process.exit(2);
}

const server = createServer(handle);
const wss = new WebSocket.Server({ server, path: '/stream' });
wss.on('connection', (ws, req) => {
  console.log(`▸ connection ${req.url}`);
  replay(ws, req.url ?? '/stream');
});
server.listen(PORT, () => {
  const feed = feedFor(PRICE_MARKETS.map((m) => m.code));
  console.log(`BM-05 replay server on :${PORT}: ${feed.messages.length} messages over ${DURATION_MS} ms (${RATE}/s × ${PRICE_MARKETS.length} markets)`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    wss.close();
    server.close(() => process.exit(0));
  });
}
