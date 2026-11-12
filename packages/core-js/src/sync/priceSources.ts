import { BINANCE_REST_URL, BINANCE_STREAM_URL, CoreError, PRICE_FEED_TIMER_MS, READ_TIMEOUT_MS } from '@pocketly/core-contract';
import type { NetworkMode, PriceBatch, Subscription } from '@pocketly/core-contract';
import { SeededRandom } from '../data/random';
import { FeedGenerator, PriceStream, backoffDelay, feedSource, formatDecimal } from './priceFeed';
import type { FeedConfig } from './priceFeed';

/**
 * The two ends of a price stream (ADR-0019 §3–§6). Both cut windows with the same PriceStream;
 * they differ in where messages come from. jsCore runs both on the JS thread, where React
 * Native's WebSocket delivers `onmessage`.
 */

/** The subset of the WebSocket API the live source uses (RN's global WebSocket; a fake in Jest). */
export interface PriceSocket {
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
  close(): void;
}

export interface PriceTransport {
  connect(url: string): PriceSocket;
  /** GET `url` → body text; rejects on a network error or a non-2xx status. */
  get(url: string): Promise<string>;
}

export interface PriceEnv {
  now(): number;
  /** FR-DEV-02: OFFLINE and ALWAYS_FAIL keep price connections down (ADR-0019 §5). */
  networkMode(): NetworkMode;
}

/** A running price feed the core can reach: the developer menu drops it, a network change re-checks it. */
export interface PriceFeedHandle extends Subscription {
  drop(): void;
  networkChanged(): void;
}

const isDown = (mode: NetworkMode) => mode === 'OFFLINE' || mode === 'ALWAYS_FAIL';

/** The core's open feeds (dropPriceConnection, setNetworkSimulation reach them all). */
export class PriceHub {
  private readonly feeds = new Set<PriceFeedHandle>();

  add(feed: PriceFeedHandle): Subscription {
    this.feeds.add(feed);
    return {
      unsubscribe: () => {
        this.feeds.delete(feed);
        feed.unsubscribe();
      },
    };
  }

  drop(): void {
    for (const f of this.feeds) f.drop();
  }

  networkChanged(): void {
    for (const f of this.feeds) f.networkChanged();
  }
}

function snapshotText(generator: FeedGenerator, config: FeedConfig): string {
  const bySymbol = new Map(config.markets.map((m) => [m.code, m.symbol]));
  const entries = generator.currentPrices().map(({ code, price }) => `{"symbol":"${bySymbol.get(code)}","price":"${formatDecimal(price, 2)}000000"}`);
  return `[${entries.join(',')}]`;
}

/**
 * SIMULATED (ADR-0018 §4): every PRICE_FEED_TIMER_MS the JS thread takes the messages due since
 * the start. A drop or a down network mode loses what's due until the backoff reconnects, then a
 * snapshot of the exchange's current prices arrives, as with a real socket.
 */
export function simulatedFeed(
  config: FeedConfig,
  env: PriceEnv,
  onBatch: (batch: PriceBatch) => void,
  prepared?: readonly string[],
): PriceFeedHandle {
  const generator = new FeedGenerator(config);
  const source = feedSource(config, generator, prepared);
  const stream = new PriceStream(config.markets, config.batchIntervalMs, 'LIVE');
  const finite = prepared !== undefined || config.durationMs !== undefined;
  const rng = new SeededRandom(config.seed);
  const start = env.now();
  let downUntil: number | undefined; // elapsed ms of the next reconnect attempt, while down
  let attempt = 0;
  const goDown = (at: number) => {
    stream.setConnection('RECONNECTING', at);
    downUntil = at + backoffDelay(attempt++, rng);
  };
  if (isDown(env.networkMode())) goDown(0);

  const handle = setInterval(() => {
    const elapsed = env.now() - start;
    if (downUntil !== undefined && elapsed >= downUntil) {
      if (isDown(env.networkMode())) {
        downUntil = elapsed + backoffDelay(attempt++, rng);
      } else {
        downUntil = undefined;
        attempt = 0;
        stream.setConnection('LIVE', elapsed);
        stream.snapshot(snapshotText(generator, config), elapsed);
      }
    }
    let t = source.peekTime();
    while (t !== undefined && t <= elapsed) {
      const text = source.take();
      if (downUntil === undefined) stream.receive(text, t);
      t = source.peekTime();
    }
    const batches = finite && t === undefined ? stream.finish() : stream.closeDue(elapsed);
    for (const batch of batches) onBatch(batch);
    if (stream.finished) clearInterval(handle);
  }, PRICE_FEED_TIMER_MS);

  return {
    unsubscribe: () => clearInterval(handle),
    drop: () => {
      if (downUntil === undefined) goDown(env.now() - start);
    },
    networkChanged: () => {
      if (downUntil === undefined && isDown(env.networkMode())) goDown(env.now() - start);
    },
  };
}

/** A staged feed (BenchCore.prepareStream) is used by the next subscription with this same validated config. */
export function stagedFeedKey(config: FeedConfig): string {
  return JSON.stringify(config);
}

/** Where LIVE goes: Binance, or BM-05's replay server in perf builds (BenchCore.usePriceServer, ADR-0020 §4). */
export interface PriceEndpoints {
  /** The combined-stream path, without `?streams=`. */
  stream: string;
  /** The REST base, without a trailing slash. */
  rest: string;
}

export const BINANCE_ENDPOINTS: PriceEndpoints = { stream: BINANCE_STREAM_URL, rest: BINANCE_REST_URL };

/** Binance's combined trade stream for these markets (ADR-0019 §2). */
export function streamUrl(config: FeedConfig, endpoints: PriceEndpoints = BINANCE_ENDPOINTS): string {
  return `${endpoints.stream}?streams=${config.markets.map((m) => `${m.symbol.toLowerCase()}@trade`).join('/')}`;
}

export function snapshotUrl(config: FeedConfig, endpoints: PriceEndpoints = BINANCE_ENDPOINTS): string {
  return `${endpoints.rest}/api/v3/ticker/price?symbols=${encodeURIComponent(JSON.stringify(config.markets.map((m) => m.symbol)))}`;
}

/**
 * LIVE (ADR-0019 §5–§6): the exchange's socket. `onmessage` parses on the JS thread; a timer
 * closes each window at its end. After a close or an error: RECONNECTING, backoff, a new socket
 * and a ticker snapshot; the first message makes it LIVE again and resets the backoff.
 */
export function liveFeed(
  config: FeedConfig,
  env: PriceEnv,
  transport: PriceTransport,
  onBatch: (batch: PriceBatch) => void,
  endpoints: PriceEndpoints = BINANCE_ENDPOINTS,
): PriceFeedHandle {
  const url = streamUrl(config, endpoints);
  const stream = new PriceStream(config.markets, config.batchIntervalMs, 'RECONNECTING');
  const rng = new SeededRandom(config.seed);
  const start = env.now();
  const elapsed = () => env.now() - start;
  let socket: PriceSocket | undefined;
  let attempt = 0;
  let stopped = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let windowTimer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    windowTimer = undefined;
    for (const batch of stream.closeDue(elapsed())) onBatch(batch);
    armWindowTimer();
  };
  const armWindowTimer = () => {
    if (stopped || windowTimer !== undefined || !stream.hasOpenWindows()) return;
    windowTimer = setTimeout(flush, Math.max(0, stream.nextBoundary(elapsed()) - elapsed()));
  };

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer !== undefined) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      connect();
    }, backoffDelay(attempt++, rng));
  };

  const lost = (s: PriceSocket) => {
    if (s !== socket || stopped) return; // an old socket, or our own close
    socket = undefined;
    stream.setConnection('RECONNECTING', elapsed());
    armWindowTimer();
    scheduleReconnect();
  };

  const connect = () => {
    if (stopped) return;
    if (isDown(env.networkMode())) {
      scheduleReconnect();
      return;
    }
    const s = transport.connect(url);
    socket = s;
    s.onopen = () => {
      transport.get(snapshotUrl(config, endpoints)).then(
        (text) => {
          if (s !== socket || stopped) return;
          stream.snapshot(text, elapsed());
          armWindowTimer();
        },
        () => {}, // trades will catch the prices up
      );
    };
    s.onmessage = (event) => {
      if (s !== socket || stopped || typeof event.data !== 'string') return;
      const at = elapsed();
      if (stream.receive(event.data, at) && stream.currentConnection !== 'LIVE') {
        stream.setConnection('LIVE', at);
        attempt = 0;
      }
      armWindowTimer();
    };
    s.onerror = () => lost(s);
    s.onclose = () => lost(s);
  };

  connect();

  const closeSocket = () => {
    const s = socket;
    if (!s) return;
    lost(s);
    s.close();
  };

  return {
    unsubscribe: () => {
      stopped = true;
      clearTimeout(reconnectTimer);
      clearTimeout(windowTimer);
      const s = socket;
      socket = undefined;
      s?.close();
    },
    drop: closeSocket,
    networkChanged: () => {
      if (isDown(env.networkMode())) closeSocket();
    },
  };
}

declare const WebSocket: new (url: string) => PriceSocket;

/**
 * React Native's WebSocket and fetch (ADR-0019 §6). Release builds reach only Binance's wss:// and
 * https:// hosts (NFR-SEC-04). GET gives up after READ_TIMEOUT_MS (NFR-REL-01).
 */
export function defaultPriceTransport(): PriceTransport {
  return {
    connect: (url) => new WebSocket(url),
    get: async (url) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new CoreError('SERVER_ERROR', `HTTP ${res.status}`);
        return await res.text();
      } catch (e) {
        if (e instanceof CoreError) throw e;
        throw new CoreError(controller.signal.aborted ? 'NETWORK_TIMEOUT' : 'NETWORK_UNAVAILABLE', String(e));
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
