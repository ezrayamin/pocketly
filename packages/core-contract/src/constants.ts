import type { DatasetConfig, MinorUnits, NetworkSimulation, PriceMarket, PriceRange } from './types';

/** Largest amount either core accepts: 99,999,999,999.99. Well inside Number.MAX_SAFE_INTEGER. */
export const MAX_AMOUNT_MINOR = 9_999_999_999_999;

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
export const MAX_INGEST_ERRORS = 20;

// ── Invest / price stream (F10, FR-INV-01..04; ADR-0018, ADR-0019). Kotlin: shared/.../sync/PriceFeed.kt ──
/**
 * FR-INV-01: the ten markets, in watchlist order. Prices are cents of USDT (ADR-0019 §1);
 * `basePrice` only seeds the simulated feed (Binance's price on 2026-11-11). Gold is PAXG, a
 * gold-backed token, not spot gold.
 */
export const PRICE_MARKETS: readonly PriceMarket[] = [
  { code: 'BTC', name: 'Bitcoin', symbol: 'BTCUSDT', basePrice: 7_360_401 },
  { code: 'ETH', name: 'Ethereum', symbol: 'ETHUSDT', basePrice: 205_478 },
  { code: 'BNB', name: 'BNB', symbol: 'BNBUSDT', basePrice: 68_073 },
  { code: 'SOL', name: 'Solana', symbol: 'SOLUSDT', basePrice: 8_418 },
  { code: 'PAXG', name: 'Gold (PAXG)', symbol: 'PAXGUSDT', basePrice: 400_890 },
  { code: 'BCH', name: 'Bitcoin Cash', symbol: 'BCHUSDT', basePrice: 23_040 },
  { code: 'LTC', name: 'Litecoin', symbol: 'LTCUSDT', basePrice: 5_096 },
  { code: 'AAVE', name: 'Aave', symbol: 'AAVEUSDT', basePrice: 12_307 },
  { code: 'LINK', name: 'Chainlink', symbol: 'LINKUSDT', basePrice: 1_033 },
  { code: 'AVAX', name: 'Avalanche', symbol: 'AVAXUSDT', basePrice: 852 },
];
export const PRICE_MAX_SYMBOLS = 10;
/** Simulated feed, per market. BM-05: 10 × 20 = 200 msg/s, × 100 = 1,000, × 400 = 4,000 (stress). */
export const DEFAULT_PRICE_TICKS_PER_SYMBOL_PER_SECOND = 10;
export const PRICE_MAX_TICKS_PER_SYMBOL_PER_SECOND = 400;
/** One batch per window: 250 ms is 4 updates/s (FR-INV-04). */
export const DEFAULT_PRICE_BATCH_INTERVAL_MS = 250;
export const PRICE_MIN_BATCH_INTERVAL_MS = 50;
export const PRICE_MAX_BATCH_INTERVAL_MS = 5_000;
export const PRICE_MIN_DURATION_MS = 100;
export const PRICE_MAX_DURATION_MS = 60_000;
/** How often the core takes the messages that are due (simulated source). */
export const PRICE_FEED_TIMER_MS = 10;
/** The simulated feed's clock origin for `T` and `E`: 2026-10-01T12:00:00Z (DEFAULT_NOW_MILLIS). */
export const PRICE_SIM_EPOCH_MS = 1_790_856_000_000;
/** Binance market-data hosts (ADR-0019): the only Binance endpoints reachable in development. */
export const BINANCE_STREAM_URL = 'wss://data-stream.binance.vision/stream';
export const BINANCE_REST_URL = 'https://data-api.binance.vision';
/** FR-INV-03: reconnect delays, then capped at the last; each ±PRICE_RECONNECT_JITTER_PERCENT. */
export const PRICE_RECONNECT_BACKOFF_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000];
export const PRICE_RECONNECT_JITTER_PERCENT = 20;
/** FR-INV-02: klines per range (ADR-0019 §7). */
export const PRICE_HISTORY_RANGES: Readonly<Record<PriceRange, { interval: string; limit: number; stepMs: number }>> = {
  HOUR: { interval: '1m', limit: 60, stepMs: 60_000 },
  DAY: { interval: '15m', limit: 96, stepMs: 900_000 },
  WEEK: { interval: '2h', limit: 84, stepMs: 7_200_000 },
};

/** 2026-10-01T12:00:00Z */
export const DEFAULT_NOW_MILLIS = 1_790_856_000_000;

/** FR-FAKE-01: ~200 transactions over 60 days, frozen clock (tests, golden, benchmarks). */
export const DEFAULT_DATASET: DatasetConfig = {
  seed: 42,
  transactionCount: 200,
  nowMillis: DEFAULT_NOW_MILLIS,
};

/** Same data, but on the device clock: what the app uses. */
export const LIVE_DATASET: DatasetConfig = {
  seed: 42,
  transactionCount: 200,
};

/** NFR-REL-01: every backend read gives up after this long (→ NETWORK_TIMEOUT). */
export const READ_TIMEOUT_MS = 10_000;

/** FR-DEV-02 "slow": each call takes 2–5 s. */
export const SLOW_LATENCY_MIN_MS = 2_000;
export const SLOW_LATENCY_MAX_MS = 5_000;

/** The fake backend's default: no added latency, no failures (tests, benchmarks, app start). */
export const NETWORK_NORMAL: NetworkSimulation = { mode: 'NORMAL', failureRatePercent: 0 };

/** Default zone for "today" and month boundaries until the app calls setTimeZone. */
export const DEFAULT_TIME_ZONE = 'UTC';

// ── PIN (FR-AUTH-03/05, FR-LOCK-04; ADR-0010). Kotlin: shared/.../security/PinPolicy.kt ──

export const PIN_LENGTH = 6;
/**
 * PBKDF2-HMAC-SHA256 work factor, OWASP's 2023 figure. Identical in both cores
 * (fixtures/pin.json). Raising it later is safe: records carry their own count and are
 * re-hashed on the next successful unlock.
 */
export const PIN_PBKDF2_ITERATIONS = 600_000;
export const PIN_SALT_BYTES = 16;
export const PIN_HASH_BYTES = 32;
/** Format version of the stored PIN record. */
export const PIN_RECORD_VERSION = 1;
/** FR-LOCK-04: this many wrong PINs in a row start a lockout. */
export const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCKOUT_MS = 5 * 60_000;

/** FR-LOCK-02: re-lock after this long in the background, unless changed (developer menu). */
export const DEFAULT_AUTO_LOCK_MS = 60_000;
/** Longest auto-lock timeout either core accepts. 0 = lock every time the app leaves the foreground. */
export const MAX_AUTO_LOCK_MS = 60 * 60_000;

// ── Phone + OTP (FR-AUTH-01/02; ADR-0013). Kotlin: shared/.../security/PhonePolicy.kt ──

export const PHONE_COUNTRY_CODE = '+62';
/** Indonesian mobile numbers: 8xx…, 9–12 digits after the country code. */
export const PHONE_MIN_DIGITS = 9;
export const PHONE_MAX_DIGITS = 12;
export const OTP_LENGTH = 6;
/** FR-AUTH-02: the fake server's code, always. */
export const FAKE_OTP_CODE = '123456';
/** FR-AUTH-02: this many wrong codes in a row start a cooldown. */
export const OTP_MAX_ATTEMPTS = 3;
export const OTP_COOLDOWN_MS = 30_000;
/** FR-AUTH-02: "Resend" is allowed this long after the last code was sent. */
export const OTP_RESEND_MS = 30_000;
/** A code is valid this long after it was sent. */
export const OTP_TTL_MS = 5 * 60_000;

// ── Biometrics (ADR-0012). Kotlin: shared/.../security/BiometricPolicy.kt ──

/** A biometric unlock challenge must be signed within this long, once. */
export const BIOMETRIC_CHALLENGE_TTL_MS = 60_000;
export const BIOMETRIC_NONCE_BYTES = 32;

// ── P2P transfer (F5; ADR-0014). Kotlin: shared/.../domain/TransferPolicy.kt ──

/** FR-TRF-02: the smallest transfer, 1.00. */
export const TRANSFER_MIN_MINOR = 100;
/** product §6.1: transfers are free. */
export const TRANSFER_FEE_MINOR = 0;
/** FR-TRF-10: the fake server's daily limit until changed (developer menu: setDailyLimit). */
export const DEFAULT_DAILY_LIMIT_MINOR = 500_000;
/** FR-TRF-09: a transfer with no answer after this long is PENDING (NetworkSimulation.writeTimeoutMs). */
export const TRANSFER_TIMEOUT_MS = 15_000;
/** Longest note either core accepts, in UTF-16 code units; one line only. */
export const TRANSFER_NOTE_MAX_LENGTH = 100;
/** FR-TRF-01: how many recent recipients searchContacts('') returns. */
export const RECENT_CONTACTS_LIMIT = 4;
/** FR-FAKE-05: a transfer the server holds as PENDING settles this long after it arrived. */
export const PENDING_RESOLVE_MIN_MS = 5_000;
export const PENDING_RESOLVE_MAX_MS = 20_000;

// ── Top-up (F6; ADR-0015). Kotlin: shared/.../domain/TopUpPolicy.kt ──

/** FR-TOP-01: the smallest top-up, 5.00. */
export const TOP_UP_MIN_MINOR = 500;
/** FR-TOP-01: the largest top-up, 1,000.00. No balance cap, no daily limit (ADR-0015 §3). */
export const TOP_UP_MAX_MINOR = 100_000;
/** FR-TOP-01: the amount step's preset chips: 10, 25, 50, 100. */
export const TOP_UP_PRESETS_MINOR: readonly MinorUnits[] = [1_000, 2_500, 5_000, 10_000];
/** Top-ups are free. */
export const TOP_UP_FEE_MINOR = 0;
/** FR-TOP-02: the server processes a top-up for 2–5 s (a seeded draw; NetworkSimulation.topUpProcessingMs). */
export const TOP_UP_PROCESSING_MIN_MS = 2_000;
export const TOP_UP_PROCESSING_MAX_MS = 5_000;

// ── QR Pay & My QR (F7, F8; ADR-0016). Kotlin: shared/.../domain/QrPolicy.kt ──

/** Longest code parseQr reads, in UTF-16 code units; longer is TOO_LONG. */
export const QR_MAX_LENGTH = 256;

// ── Notifications (F9; ADR-0017) ──

/** FR-NOTIF-03: how many notifications the replica keeps; older ones are dropped. */
export const NOTIFICATIONS_KEPT = 50;
