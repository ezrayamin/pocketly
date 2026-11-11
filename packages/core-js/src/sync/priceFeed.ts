import {
  CoreError,
  DEFAULT_PRICE_BATCH_INTERVAL_MS,
  DEFAULT_PRICE_TICKS_PER_SYMBOL_PER_SECOND,
  PRICE_MAX_BATCH_INTERVAL_MS,
  PRICE_MAX_DURATION_MS,
  PRICE_MAX_SYMBOLS,
  PRICE_MAX_TICKS_PER_SYMBOL_PER_SECOND,
  PRICE_MIN_BATCH_INTERVAL_MS,
  PRICE_MIN_DURATION_MS,
  PRICE_SYMBOLS,
} from '@pocketly/core-contract';
import type { PriceBatch, PriceStreamOptions, PriceTick } from '@pocketly/core-contract';
import { SeededRandom } from '../data/random';

/**
 * The live price stream (ADR-0018): a seeded fake feed that sends every trade as JSON text, the
 * parser that validates it, and the batcher that cuts it into windows of feed time. Integer
 * arithmetic only, so the Kotlin port (shared/.../sync/PriceFeed.kt) gives identical strings and
 * batches (fixtures/stream.json).
 */

export interface FeedConfig {
  symbols: readonly string[];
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

/** Validates `subscribePrices`' arguments; throws CoreError(INVALID_ARGUMENT). */
export function feedConfig(symbols: readonly string[], options: PriceStreamOptions = {}): FeedConfig {
  if (symbols.length < 1 || symbols.length > PRICE_MAX_SYMBOLS) {
    throw new CoreError('INVALID_ARGUMENT', `symbols must have 1..${PRICE_MAX_SYMBOLS} entries, got ${symbols.length}`);
  }
  if (new Set(symbols).size !== symbols.length) throw new CoreError('INVALID_ARGUMENT', 'symbols must be distinct');
  for (const s of symbols) {
    if (!Object.prototype.hasOwnProperty.call(PRICE_SYMBOLS, s)) {
      throw new CoreError('INVALID_ARGUMENT', `unknown symbol "${s}"`);
    }
  }
  const config: FeedConfig = {
    symbols: [...symbols],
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

/** Feed time of message i (0-based): round-robin over the symbols at the configured rate. */
export function messageTime(config: FeedConfig, i: number): number {
  return Math.floor((i * 1000) / (config.symbols.length * config.ticksPerSymbolPerSecond));
}

/** Messages with T < durationMs; undefined for an endless feed. */
export function messageCount(config: FeedConfig): number | undefined {
  if (config.durationMs === undefined) return undefined;
  return Math.ceil((config.durationMs * config.symbols.length * config.ticksPerSymbolPerSecond) / 1000);
}

/** `minor` as `<whole>.<decimals digits>`, integer arithmetic only (no toFixed, no locale). */
export function formatDecimal(minor: number, decimals: 2 | 4): string {
  const unit = decimals === 2 ? 100 : 10_000;
  return `${Math.trunc(minor / unit)}.${String(minor % unit).padStart(decimals, '0')}`;
}

function trade(e: string, s: string, p: string, q: string, t: number, seq: number): string {
  return `{"e":"${e}","s":"${s}","p":${p},"q":"${q}","T":${t},"seq":${seq}}`;
}

/** The fake exchange: message i's JSON text, in order (ADR-0018 §1). */
export class FeedGenerator {
  private readonly rng: SeededRandom;
  private readonly prices: number[];
  private index = 0;
  private previousClean: string | undefined;

  constructor(private readonly config: FeedConfig) {
    this.rng = new SeededRandom(config.seed);
    this.prices = config.symbols.map((s) => PRICE_SYMBOLS[s]);
  }

  next(): string {
    const i = this.index++;
    const n = this.config.symbols.length;
    const k = i % n;
    const bps = this.rng.nextInt(2 * MAX_STEP_BPS + 1) - MAX_STEP_BPS;
    const price = this.prices[k];
    const next = Math.max(1, price + Math.trunc((price * bps) / 10_000));
    this.prices[k] = next;
    const qty = this.rng.nextInt(QTY_BOUND) + 1;
    let kind = this.rng.nextInt(CORRUPT_ONE_IN) === 0 ? this.rng.nextInt(CORRUPT_KINDS) : -1;
    if (kind === 5 && this.previousClean === undefined) kind = 0; // a replay needs a clean message before it

    const s = this.config.symbols[k];
    const p = formatDecimal(next, 2);
    const q = formatDecimal(qty, 4);
    const t = messageTime(this.config, i);
    const clean = trade('trade', s, `"${p}"`, q, t, i + 1);
    let text: string;
    switch (kind) {
      case 1:
        text = trade('trade', s, `"${p.replace('.', ',')}"`, q, t, i + 1);
        break;
      case 2:
        text = trade('trade', 'ZZZ', `"${p}"`, q, t, i + 1);
        break;
      case 3:
        text = trade('quote', s, `"${p}"`, q, t, i + 1);
        break;
      case 4:
        text = trade('trade', s, p, q, t, i + 1);
        break;
      case 5:
        text = this.previousClean!;
        break;
      case 0:
        text = clean.slice(0, Math.floor(clean.length / 2));
        break;
      default:
        text = clean;
    }
    this.previousClean = kind === -1 ? clean : undefined;
    return text;
  }
}

/** A finite feed's messages, generated ahead (BenchCore.prepareStream, ADR-0018 §5). */
export function generateMessages(config: FeedConfig): string[] {
  const count = messageCount(config);
  if (count === undefined) throw new CoreError('INVALID_ARGUMENT', 'durationMs is required to prepare a feed');
  const generator = new FeedGenerator(config);
  return Array.from({ length: count }, () => generator.next());
}

const PRICE_RE = /^(0|[1-9]\d{0,8})\.(\d{2})$/;
const QTY_RE = /^(0|[1-9]\d{0,9})\.\d{1,8}$/;

function isFeedInteger(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v);
}

/** Validates one message (ADR-0018 §2); keeps each symbol's last accepted price and the last seq. */
export class TradeParser {
  private readonly lastPrice = new Map<string, number>();
  private lastSeq = 0;

  constructor(private readonly symbols: readonly string[]) {}

  /** The tick, or null if the message is rejected. */
  parse(text: string): PriceTick | null {
    let m: unknown;
    try {
      m = JSON.parse(text);
    } catch {
      return null;
    }
    if (typeof m !== 'object' || m === null || Array.isArray(m)) return null;
    const o = m as Record<string, unknown>;
    if (o.e !== 'trade') return null;
    const s = o.s;
    if (typeof s !== 'string' || !this.symbols.includes(s)) return null;
    const p = typeof o.p === 'string' ? PRICE_RE.exec(o.p) : null;
    if (!p) return null;
    if (typeof o.q !== 'string' || !QTY_RE.test(o.q)) return null;
    if (!isFeedInteger(o.T) || o.T < 0) return null;
    if (!isFeedInteger(o.seq) || o.seq <= this.lastSeq) return null;
    const price = parseInt(p[1], 10) * 100 + parseInt(p[2], 10);
    if (price <= 0) return null;

    const prev = this.lastPrice.get(s);
    const changeBps = prev === undefined ? 0 : Math.trunc(((price - prev) * 10_000) / prev);
    this.lastPrice.set(s, price);
    this.lastSeq = o.seq;
    return { symbol: s, price, changeBps, seq: o.seq };
  }
}

/** Where the stream's messages come from, in feed-time order. */
export interface MessageSource {
  /** The next message's feed time, or undefined if none is left. */
  peekTime(): number | undefined;
  take(): string;
}

/** The generator (endless or finite) or a prepared list, scheduled at messageTime. */
export function feedSource(config: FeedConfig, prepared?: readonly string[]): MessageSource {
  const count = prepared?.length ?? messageCount(config);
  const generator = prepared ? undefined : new FeedGenerator(config);
  let i = 0;
  return {
    peekTime: () => (count !== undefined && i >= count ? undefined : messageTime(config, i)),
    take: () => (prepared ? prepared[i++] : (i++, generator!.next())),
  };
}

/** Explicit `{T, text}` messages (fixture window cases). */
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
}

/**
 * Cuts the parsed feed into windows of feed time (ADR-0018 §3). `step(t)` takes every message due
 * by elapsed time t, then returns the batches of every window that closed, in order.
 */
export class PriceStream {
  private readonly parser: TradeParser;
  private readonly open = new Map<number, OpenWindow>();
  private parsed = 0;
  private rejected = 0;
  private lastWindow = -1;
  private done = false;

  constructor(
    private readonly symbols: readonly string[],
    private readonly intervalMs: number,
    private readonly source: MessageSource,
    /** True when the source ends: the final flush is sent once it does. */
    private readonly finite: boolean,
  ) {
    this.parser = new TradeParser(symbols);
  }

  get finished(): boolean {
    return this.done;
  }

  step(elapsedMs: number): PriceBatch[] {
    if (this.done) return [];
    let t = this.source.peekTime();
    while (t !== undefined && t <= elapsedMs) {
      const text = this.source.take();
      const w = Math.floor(t / this.intervalMs);
      let win = this.open.get(w);
      if (!win) {
        win = { ticks: new Map(), parsed: 0, rejected: 0 };
        this.open.set(w, win);
      }
      const tick = this.parser.parse(text);
      if (tick) {
        win.parsed++;
        win.ticks.set(tick.symbol, tick);
      } else {
        win.rejected++;
      }
      this.lastWindow = w;
      t = this.source.peekTime();
    }
    const batches: PriceBatch[] = [];
    const ended = this.finite && t === undefined;
    // Windows were opened in feed-time order, so the map iterates them in order.
    for (const [w, win] of this.open) {
      if (!ended && (w + 1) * this.intervalMs > elapsedMs) break;
      this.open.delete(w);
      this.parsed += win.parsed;
      this.rejected += win.rejected;
      const final = ended && w === this.lastWindow;
      if (win.ticks.size > 0 || final) batches.push(this.batch(w, win, final));
    }
    if (ended) this.done = true;
    return batches;
  }

  private batch(window: number, win: OpenWindow, final: boolean): PriceBatch {
    const ticks: PriceTick[] = [];
    for (const s of this.symbols) {
      const tick = win.ticks.get(s);
      if (tick) ticks.push(tick);
    }
    return { window, ticks, messagesParsed: this.parsed, messagesRejected: this.rejected, final };
  }
}
