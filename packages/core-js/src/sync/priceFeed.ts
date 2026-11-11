import {
  CoreError,
  DEFAULT_PRICE_BATCH_INTERVAL_MS,
  DEFAULT_PRICE_TICKS_PER_SYMBOL_PER_SECOND,
  PRICE_HISTORY_RANGES,
  PRICE_MARKETS,
  PRICE_MAX_BATCH_INTERVAL_MS,
  PRICE_MAX_DURATION_MS,
  PRICE_MAX_SYMBOLS,
  PRICE_MAX_TICKS_PER_SYMBOL_PER_SECOND,
  PRICE_MIN_BATCH_INTERVAL_MS,
  PRICE_MIN_DURATION_MS,
  PRICE_RECONNECT_BACKOFF_MS,
  PRICE_RECONNECT_JITTER_PERCENT,
  PRICE_SIM_EPOCH_MS,
} from '@pocketly/core-contract';
import type {
  PriceBatch,
  PriceConnection,
  PriceMarket,
  PricePoint,
  PriceRange,
  PriceSource,
  PriceStreamOptions,
  PriceTick,
} from '@pocketly/core-contract';
import { SeededRandom } from '../data/random';

/**
 * The price stream (ADR-0018, ADR-0019): a seeded fake exchange that sends Binance's combined
 * trade messages as JSON text, the parser that validates them (trades, ticker snapshots, klines),
 * and the windows that batch them. Integer arithmetic only, so the Kotlin port
 * (shared/.../sync/PriceFeed.kt) gives identical strings and batches (fixtures/stream.json).
 */

export interface FeedConfig {
  markets: readonly PriceMarket[];
  source: PriceSource;
  ticksPerSymbolPerSecond: number;
  batchIntervalMs: number;
  /** Absent: endless. */
  durationMs?: number;
  seed: number;
}

const MAX_STEP_BPS = 50;
const QTY_BOUND = 1_000_000;
const CORRUPT_ONE_IN = 200;
const CORRUPT_KINDS = 6;
const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;

function intIn(name: string, value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new CoreError('INVALID_ARGUMENT', `${name} must be an integer ${min}..${max}, got ${value}`);
  }
  return value;
}

export function marketOf(code: string): PriceMarket {
  const market = PRICE_MARKETS.find((m) => m.code === code);
  if (!market) throw new CoreError('INVALID_ARGUMENT', `unknown market "${code}"`);
  return market;
}

/** Validates `subscribePrices`' arguments; throws CoreError(INVALID_ARGUMENT). */
export function feedConfig(symbols: readonly string[], options: PriceStreamOptions = {}): FeedConfig {
  if (symbols.length < 1 || symbols.length > PRICE_MAX_SYMBOLS) {
    throw new CoreError('INVALID_ARGUMENT', `symbols must have 1..${PRICE_MAX_SYMBOLS} entries, got ${symbols.length}`);
  }
  if (new Set(symbols).size !== symbols.length) throw new CoreError('INVALID_ARGUMENT', 'symbols must be distinct');
  const source = options.source ?? 'SIMULATED';
  if (source !== 'LIVE' && source !== 'SIMULATED') throw new CoreError('INVALID_ARGUMENT', `unknown source "${source}"`);
  const config: FeedConfig = {
    markets: symbols.map(marketOf),
    source,
    ticksPerSymbolPerSecond: intIn(
      'ticksPerSymbolPerSecond',
      options.ticksPerSymbolPerSecond ?? DEFAULT_PRICE_TICKS_PER_SYMBOL_PER_SECOND,
      1,
      PRICE_MAX_TICKS_PER_SYMBOL_PER_SECOND,
    ),
    batchIntervalMs: intIn(
      'batchIntervalMs',
      options.batchIntervalMs ?? DEFAULT_PRICE_BATCH_INTERVAL_MS,
      PRICE_MIN_BATCH_INTERVAL_MS,
      PRICE_MAX_BATCH_INTERVAL_MS,
    ),
    seed: intIn('seed', options.seed ?? 1, INT32_MIN, INT32_MAX),
  };
  if (options.durationMs !== undefined) {
    config.durationMs = intIn('durationMs', options.durationMs, PRICE_MIN_DURATION_MS, PRICE_MAX_DURATION_MS);
  }
  return config;
}

/** Time of simulated message i (0-based) since the start: round-robin over the markets at the configured rate. */
export function messageTime(config: FeedConfig, i: number): number {
  return Math.floor((i * 1000) / (config.markets.length * config.ticksPerSymbolPerSecond));
}

/** Simulated messages with a time below durationMs; undefined for an endless feed. */
export function messageCount(config: FeedConfig): number | undefined {
  if (config.durationMs === undefined) return undefined;
  return Math.ceil((config.durationMs * config.markets.length * config.ticksPerSymbolPerSecond) / 1000);
}

/** `units` (an integer of 10^-decimals) as `<whole>.<decimals digits>`: no toFixed, no locale. */
export function formatDecimal(units: number, decimals: number): string {
  const unit = 10 ** decimals;
  return `${Math.trunc(units / unit)}.${String(units % unit).padStart(decimals, '0')}`;
}

function trade(stream: string, e: string, s: string, t: number, p: string, q: string, time: number, m: boolean): string {
  return `{"stream":"${stream}","data":{"e":"${e}","E":${time},"s":"${s}","t":${t},"p":${p},"q":"${q}","T":${time},"m":${m},"M":true}}`;
}

/** The fake exchange: message i's JSON text, in order (ADR-0018 §1, ADR-0019 §3). */
export class FeedGenerator {
  private readonly rng: SeededRandom;
  private readonly prices: number[];
  private readonly tradeIds: number[];
  private index = 0;
  private previousClean: string | undefined;

  constructor(private readonly config: FeedConfig) {
    this.rng = new SeededRandom(config.seed);
    this.prices = config.markets.map((m) => m.basePrice);
    this.tradeIds = config.markets.map(() => 0);
  }

  /** Each market's latest price (cents), for a snapshot after a simulated reconnect. */
  currentPrices(): { code: string; price: number }[] {
    return this.config.markets.map((m, k) => ({ code: m.code, price: this.prices[k] }));
  }

  next(): string {
    const i = this.index++;
    const k = i % this.config.markets.length;
    const bps = this.rng.nextInt(2 * MAX_STEP_BPS + 1) - MAX_STEP_BPS;
    const price = this.prices[k];
    const next = Math.max(1, price + Math.trunc((price * bps) / 10_000));
    this.prices[k] = next;
    const subCent = this.rng.nextInt(100); // digits past the cent, which the parser truncates
    const qty = this.rng.nextInt(QTY_BOUND) + 1;
    const maker = this.rng.nextInt(2) === 1;
    let kind = this.rng.nextInt(CORRUPT_ONE_IN) === 0 ? this.rng.nextInt(CORRUPT_KINDS) : -1;
    if (kind === 5 && this.previousClean === undefined) kind = 0; // a replay needs a clean message before it

    const { symbol } = this.config.markets[k];
    const stream = `${symbol.toLowerCase()}@trade`;
    const t = ++this.tradeIds[k];
    const p = `${formatDecimal(next, 2)}${String(subCent).padStart(2, '0')}0000`;
    const q = formatDecimal(qty, 8);
    const time = PRICE_SIM_EPOCH_MS + messageTime(this.config, i);
    const clean = trade(stream, 'trade', symbol, t, `"${p}"`, q, time, maker);
    let text: string;
    switch (kind) {
      case 0:
        text = clean.slice(0, Math.floor(clean.length / 2));
        break;
      case 1:
        text = trade(stream, 'trade', symbol, t, `"${p.replace('.', ',')}"`, q, time, maker);
        break;
      case 2:
        text = trade('zzzusdt@trade', 'trade', 'ZZZUSDT', t, `"${p}"`, q, time, maker);
        break;
      case 3:
        text = trade(stream, 'aggTrade', symbol, t, `"${p}"`, q, time, maker);
        break;
      case 4:
        text = trade(stream, 'trade', symbol, t, p, q, time, maker);
        break;
      case 5:
        text = this.previousClean!; // a stale trade id
        break;
      default:
        text = clean;
    }
    this.previousClean = kind === -1 ? clean : undefined;
    return text;
  }
}

/** A finite simulated feed's messages, generated ahead (fixtures; BM-05 staging). */
export function generateMessages(config: FeedConfig): string[] {
  const count = messageCount(config);
  if (count === undefined) throw new CoreError('INVALID_ARGUMENT', 'durationMs is required to generate a feed');
  const generator = new FeedGenerator(config);
  return Array.from({ length: count }, () => generator.next());
}

const PRICE_RE = /^(0|[1-9]\d{0,8})\.(\d{2})\d{0,6}$/;
const QTY_RE = /^(0|[1-9]\d{0,9})\.\d{1,8}$/;

/** An exchange price string → cents, truncated; null unless it follows ADR-0019 §3. */
export function parsePrice(value: unknown): number | null {
  const p = typeof value === 'string' ? PRICE_RE.exec(value) : null;
  if (!p) return null;
  const cents = parseInt(p[1], 10) * 100 + parseInt(p[2], 10);
  return cents > 0 ? cents : null;
}

function isFeedInteger(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Validates messages (ADR-0019 §3) for the subscribed markets; keeps each market's last accepted
 * price (for changeBps) and trade id (to drop duplicates and replays).
 */
export class TradeParser {
  private readonly bySymbol = new Map<string, string>();
  private readonly lastPrice = new Map<string, number>();
  private readonly lastTradeId = new Map<string, number>();

  constructor(markets: readonly PriceMarket[]) {
    for (const m of markets) this.bySymbol.set(m.symbol, m.code);
  }

  /** One trade message: the tick, or null if it is rejected. */
  parse(text: string): PriceTick | null {
    let m: unknown;
    try {
      m = JSON.parse(text);
    } catch {
      return null;
    }
    if (!isObject(m) || !isObject(m.data)) return null;
    const d = m.data;
    if (d.e !== 'trade') return null;
    const code = typeof d.s === 'string' ? this.bySymbol.get(d.s) : undefined;
    if (code === undefined) return null;
    const price = parsePrice(d.p);
    if (price === null) return null;
    if (typeof d.q !== 'string' || !QTY_RE.test(d.q)) return null;
    if (!isFeedInteger(d.T) || d.T < 0) return null;
    if (!isFeedInteger(d.t) || d.t <= (this.lastTradeId.get(code) ?? 0)) return null;
    this.lastTradeId.set(code, d.t);
    return this.accept(code, price, d.t);
  }

  /**
   * A ticker snapshot after a (re)connect (`[{"symbol","price"}…]`, ADR-0019 §5): ticks with
   * tradeId 0, in subscription order. Invalid entries are skipped; trade ids don't move.
   */
  snapshot(text: string): PriceTick[] {
    let m: unknown;
    try {
      m = JSON.parse(text);
    } catch {
      return [];
    }
    if (!Array.isArray(m)) return [];
    const prices = new Map<string, number>();
    for (const entry of m) {
      if (!isObject(entry) || typeof entry.symbol !== 'string') continue;
      const code = this.bySymbol.get(entry.symbol);
      const price = parsePrice(entry.price);
      if (code !== undefined && price !== null) prices.set(code, price);
    }
    const ticks: PriceTick[] = [];
    for (const [, code] of this.bySymbol) {
      const price = prices.get(code);
      if (price !== undefined) ticks.push(this.accept(code, price, 0));
    }
    return ticks;
  }

  private accept(code: string, price: number, tradeId: number): PriceTick {
    const prev = this.lastPrice.get(code);
    // `+ 0` turns a -0 (a fall of less than 1 bps) into 0, as Kotlin's Long has no negative zero.
    const changeBps = prev === undefined ? 0 : Math.trunc(((price - prev) * 10_000) / prev) + 0;
    this.lastPrice.set(code, price);
    return { symbol: code, price, changeBps, tradeId };
  }
}

/** FR-INV-02: Binance klines (`[[openTime, open, high, low, close, …]…]`) → close prices; SERVER_ERROR if none is valid. */
export function parseKlines(text: string): PricePoint[] {
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch {
    throw new CoreError('SERVER_ERROR', 'price history is not JSON');
  }
  if (!Array.isArray(m)) throw new CoreError('SERVER_ERROR', 'price history is not a list');
  const points: PricePoint[] = [];
  for (const row of m) {
    if (!Array.isArray(row) || !isFeedInteger(row[0]) || row[0] < 0) continue;
    const price = parsePrice(row[4]);
    if (price === null) continue;
    if (points.length > 0 && row[0] <= points[points.length - 1].t) continue; // oldest first, no repeats
    points.push({ t: row[0], price });
  }
  if (points.length === 0) throw new CoreError('SERVER_ERROR', 'price history has no valid candles');
  return points;
}

/** FNV-1a 32-bit as a signed int (a seed); the feed is ASCII. */
export function fnv1aSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h | 0;
}

/** FR-INV-02, SIMULATED: `limit` candles ending at the step that contains `nowMs`, from the market's base price. */
export function simulatedHistory(market: PriceMarket, range: PriceRange, nowMs: number): PricePoint[] {
  const { limit, stepMs } = PRICE_HISTORY_RANGES[range];
  const rng = new SeededRandom(fnv1aSeed(`${market.code}:${range}`));
  const end = Math.floor(nowMs / stepMs) * stepMs;
  let price = market.basePrice;
  const points: PricePoint[] = [];
  for (let i = 0; i < limit; i++) {
    const bps = rng.nextInt(2 * MAX_STEP_BPS + 1) - MAX_STEP_BPS;
    price = Math.max(1, price + Math.trunc((price * bps) / 10_000));
    points.push({ t: end - (limit - 1 - i) * stepMs, price });
  }
  return points;
}

/** FR-INV-03: delay before reconnect attempt `attempt` (0-based), ± jitter from `rng`. */
export function backoffDelay(attempt: number, rng: SeededRandom): number {
  const base = PRICE_RECONNECT_BACKOFF_MS[Math.min(attempt, PRICE_RECONNECT_BACKOFF_MS.length - 1)];
  const jitter = rng.nextInt(2 * PRICE_RECONNECT_JITTER_PERCENT + 1) - PRICE_RECONNECT_JITTER_PERCENT;
  return base + Math.trunc((base * jitter) / 100);
}

/** Where a simulated stream's messages come from, in time order. */
export interface MessageSource {
  /** The next message's time since the start, or undefined if none is left. */
  peekTime(): number | undefined;
  take(): string;
}

/** The generator (endless or finite) or a prepared list, scheduled at messageTime. */
export function feedSource(config: FeedConfig, generator: FeedGenerator, prepared?: readonly string[]): MessageSource {
  const count = prepared?.length ?? messageCount(config);
  let i = 0;
  return {
    peekTime: () => (count !== undefined && i >= count ? undefined : messageTime(config, i)),
    take: () => (prepared ? prepared[i++] : (i++, generator.next())),
  };
}

/** Explicit `{T, text}` messages, T = receive time (fixture window cases). */
export function listSource(messages: readonly { T: number; text: string }[]): MessageSource {
  let i = 0;
  return {
    peekTime: () => messages[i]?.T,
    take: () => messages[i++].text,
  };
}

interface OpenWindow {
  ticks: Map<string, PriceTick>;
  parsed: number;
  rejected: number;
  /** The connection after this window's last event. */
  connection: PriceConnection;
}

/**
 * Cuts what the core receives into windows of its own time since subscribing (ADR-0018 §3,
 * ADR-0019 §4–§5). Events arrive in time order; `closeDue(t)` returns the batches of every window
 * that ended by t, `finish(t)` closes all and marks the last `final`. A window sends a batch if it
 * has a tick, if the connection changed since the last batch, or if it is final.
 */
export class PriceStream {
  private readonly parser: TradeParser;
  private readonly codes: string[];
  private readonly open = new Map<number, OpenWindow>();
  private parsed = 0;
  private rejected = 0;
  private connection: PriceConnection;
  private lastSent: PriceConnection;
  private lastWindow = -1;
  private lastClosed = -1;
  private done = false;

  constructor(
    markets: readonly PriceMarket[],
    private readonly intervalMs: number,
    initial: PriceConnection,
  ) {
    this.parser = new TradeParser(markets);
    this.codes = markets.map((m) => m.code);
    this.connection = initial;
    this.lastSent = initial;
  }

  get finished(): boolean {
    return this.done;
  }

  get currentConnection(): PriceConnection {
    return this.connection;
  }

  /** One message received at `at` ms; returns whether it was accepted. */
  receive(text: string, at: number): boolean {
    const win = this.window(at);
    const tick = this.parser.parse(text);
    if (tick) {
      win.parsed++;
      win.ticks.set(tick.symbol, tick);
    } else {
      win.rejected++;
    }
    return tick !== null;
  }

  /** A ticker snapshot (JSON text) received at `at`. */
  snapshot(text: string, at: number): void {
    const ticks = this.parser.snapshot(text);
    if (ticks.length === 0) return;
    const win = this.window(at);
    for (const tick of ticks) win.ticks.set(tick.symbol, tick);
  }

  setConnection(connection: PriceConnection, at: number): void {
    if (connection === this.connection) return;
    this.connection = connection;
    this.window(at).connection = connection;
  }

  /** The next window end after `at`, for a timer (live sources). */
  nextBoundary(at: number): number {
    return (Math.floor(at / this.intervalMs) + 1) * this.intervalMs;
  }

  hasOpenWindows(): boolean {
    return this.open.size > 0;
  }

  closeDue(elapsedMs: number): PriceBatch[] {
    if (this.done) return [];
    const batches: PriceBatch[] = [];
    for (const [w, win] of this.open) {
      if ((w + 1) * this.intervalMs > elapsedMs) break;
      this.close(w, win, false, batches);
    }
    return batches;
  }

  /** The end of a finite feed: every window closes now; the last one (the last event's) is final. */
  finish(): PriceBatch[] {
    if (this.done) return [];
    const batches: PriceBatch[] = [];
    if (this.open.size === 0) this.window(this.lastWindow < 0 ? 0 : (this.lastWindow + 1) * this.intervalMs);
    const last = Math.max(...this.open.keys());
    for (const [w, win] of this.open) this.close(w, win, w === last, batches);
    this.done = true;
    return batches;
  }

  private window(at: number): OpenWindow {
    // A late event for a window that already closed goes into the next one; windows stay in order.
    const w = Math.max(Math.floor(at / this.intervalMs), this.lastClosed + 1, this.lastWindow);
    let win = this.open.get(w);
    if (!win) {
      win = { ticks: new Map(), parsed: 0, rejected: 0, connection: this.connection };
      this.open.set(w, win);
    }
    this.lastWindow = w;
    return win;
  }

  private close(w: number, win: OpenWindow, final: boolean, out: PriceBatch[]): void {
    this.open.delete(w);
    this.lastClosed = w;
    this.parsed += win.parsed;
    this.rejected += win.rejected;
    if (win.ticks.size > 0 || win.connection !== this.lastSent || final) {
      const ticks: PriceTick[] = [];
      for (const code of this.codes) {
        const tick = win.ticks.get(code);
        if (tick) ticks.push(tick);
      }
      out.push({
        window: w,
        ticks,
        messagesParsed: this.parsed,
        messagesRejected: this.rejected,
        connection: win.connection,
        final,
      });
      this.lastSent = win.connection;
    }
  }
}
