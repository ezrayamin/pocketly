/**
 * Shared types for both cores.
 *
 * NFR-ARCH-05: bridged types are declared ONCE, here. `core-kmp`'s Nitro spec
 * re-declares them structurally (Nitro needs them in its own spec file), and a
 * compile-time check in `core-kmp/src/index.ts` guarantees the two stay identical.
 *
 * Money (NFR-MONEY-01): amounts are integer minor units (cents). JS has no Long,
 * so they travel as `number` but must always be safe integers. Both cores reject
 * anything else at the boundary. Kotlin stores them as `Long`.
 */

/** Integer minor units (e.g. 150000 = $1,500.00). Always a safe integer. */
export type MinorUnits = number;
/** UTC epoch milliseconds. Always a safe integer. */
export type EpochMillis = number;

export type TransactionType = 'TRANSFER_OUT' | 'TRANSFER_IN' | 'TOP_UP' | 'QR_PAYMENT';

/** Persisted status of a transaction (what History shows). */
export type TransactionStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'REVERSED';

/** Client-side transfer flow state (requirements §3.2). Superset of TransactionStatus. */
export type TransferState =
  | 'DRAFT'
  | 'AUTHORIZING'
  | 'SUBMITTING'
  | 'PENDING'
  | 'SUCCESS'
  | 'FAILED'
  | 'REVERSED';

export type TransferEvent =
  | 'CONFIRM'
  | 'CANCEL'
  | 'AUTH_OK'
  | 'SUBMIT_OK'
  | 'SUBMIT_ERROR'
  | 'TIMEOUT'
  | 'RETRY'
  | 'STATUS_SUCCESS'
  | 'STATUS_FAILED'
  | 'SERVER_REVERSAL';

export type Category =
  | 'FOOD'
  | 'TRANSPORT'
  | 'SHOPPING'
  | 'BILLS'
  | 'ENTERTAINMENT'
  | 'TRANSFER'
  | 'TOP_UP';

/**
 * requirements §4.3, plus contract-level codes: NOT_FOUND, INVALID_ARGUMENT,
 * SECURE_STORAGE_UNAVAILABLE (ADR-0010: secure storage can't be used right now, e.g. the device
 * is locked; nothing was wiped, stay locked and retry), and PAYMENT_DECLINED (ADR-0015: the
 * payment method refused a top-up; a recorded FAILED transaction, not retryable), and QR_EXPIRED /
 * QR_ALREADY_PAID (ADR-0016 §4: a dynamic code's payment request expired, or was paid already).
 */
export type ErrorCode =
  | 'INSUFFICIENT_FUNDS'
  | 'DAILY_LIMIT_EXCEEDED'
  | 'RECIPIENT_NOT_FOUND'
  | 'INVALID_QR'
  | 'NETWORK_TIMEOUT'
  | 'NETWORK_UNAVAILABLE'
  | 'SERVER_ERROR'
  | 'IDEMPOTENCY_CONFLICT'
  | 'NOT_FOUND'
  | 'INVALID_ARGUMENT'
  | 'SECURE_STORAGE_UNAVAILABLE'
  | 'PAYMENT_DECLINED'
  | 'QR_EXPIRED'
  | 'QR_ALREADY_PAID';

export type CounterpartyKind = 'USER' | 'MERCHANT' | 'PAYMENT_METHOD';

export interface Counterparty {
  kind: CounterpartyKind;
  id: string;
  name: string;
  phone?: string;
}

/**
 * Present when data came from the local replica because the server couldn't be reached
 * (FR-HIST-04, product §6.3 "Last updated hh:mm" + offline banner). ADR-0009.
 */
export interface StaleInfo {
  /** Why the server wasn't used: NETWORK_UNAVAILABLE, NETWORK_TIMEOUT or SERVER_ERROR. */
  reason: ErrorCode;
  /** When the cached data was last synced from the server. */
  cachedAt: EpochMillis;
}

export interface Wallet {
  id: string;
  balance: MinorUnits;
  dailyLimit: MinorUnits;
  usedToday: MinorUnits;
  updatedAt: EpochMillis;
  stale?: StaleInfo;
}

export interface Transaction {
  id: string;
  idempotencyKey: string;
  type: TransactionType;
  /** Spending category. Not in requirements §3.1; added for BM-03 grouping (see ADR-0004). */
  category: Category;
  amount: MinorUnits;
  counterparty?: Counterparty;
  note?: string;
  status: TransactionStatus;
  failureReason?: ErrorCode;
  createdAt: EpochMillis;
  updatedAt: EpochMillis;
}

export interface TransactionPage {
  items: Transaction[];
  /** Opaque. Absent on the last page. */
  nextCursor?: string;
  /** First page only: the refresh couldn't reach the server, so this is the replica as last synced. */
  stale?: StaleInfo;
}

export interface TxFilter {
  types?: TransactionType[];
  statuses?: TransactionStatus[];
}

export interface CategoryTotal {
  category: Category;
  total: MinorUnits;
  count: number;
}

export interface DayTotal {
  /** UTC calendar date, `YYYY-MM-DD`. */
  date: string;
  spent: MinorUnits;
  income: MinorUnits;
}

export interface BalanceCheck {
  ledgerBalance: MinorUnits;
  walletBalance: MinorUnits;
  consistent: boolean;
}

export interface SpendingSummary {
  /** `YYYY-MM` (UTC). */
  month: string;
  totalSpent: MinorUnits;
  totalIncome: MinorUnits;
  net: MinorUnits;
  /** Every transaction created in the month, any status. */
  transactionCount: number;
  /** Successful outgoing only. Sorted by total desc, then category asc. */
  byCategory: CategoryTotal[];
  /** Days with successful activity only. Sorted by date asc. */
  byDay: DayTotal[];
  balanceCheck: BalanceCheck;
}

export type IngestRejectReason =
  | 'INVALID_SHAPE'
  | 'INVALID_ID'
  | 'INVALID_TYPE'
  | 'INVALID_CATEGORY'
  | 'INVALID_AMOUNT'
  | 'INVALID_STATUS'
  | 'INVALID_FAILURE_REASON'
  | 'INVALID_TIMESTAMP'
  | 'INVALID_COUNTERPARTY'
  | 'INVALID_NOTE';

export interface IngestError {
  index: number;
  reason: IngestRejectReason;
}

export interface IngestResult {
  accepted: number;
  rejected: number;
  duplicates: number;
  /** First {@link MAX_INGEST_ERRORS} rejections, in input order. */
  errors: IngestError[];
}

export type MoneyParseError =
  | 'EMPTY'
  | 'NEGATIVE'
  | 'TOO_MANY_DECIMALS'
  | 'INVALID_FORMAT'
  | 'OUT_OF_RANGE';

export interface MoneyParseResult {
  ok: boolean;
  minor?: MinorUnits;
  error?: MoneyParseError;
}

/** FR-INV-01: one watchlist market (contract PRICE_MARKETS). */
export interface PriceMarket {
  /** What the app shows and subscribes with, e.g. "BTC", "PAXG". */
  code: string;
  /** Display name, e.g. "Bitcoin", "Gold (PAXG)". */
  name: string;
  /** Binance market, e.g. "BTCUSDT". */
  symbol: string;
  /** Cents of USDT; seeds the simulated feed only. */
  basePrice: MinorUnits;
}

/** Where prices come from (ADR-0019 §3). The app uses LIVE unless the developer menu says otherwise. */
export type PriceSource = 'LIVE' | 'SIMULATED';

/** FR-INV-03: LIVE while connected; RECONNECTING after a close or error, until a message arrives. */
export type PriceConnection = 'LIVE' | 'RECONNECTING';

/** One trade (or snapshot price), as the core parsed it (ADR-0018, ADR-0019 §3). */
export interface PriceTick {
  /** The market's code, e.g. "BTC". */
  symbol: string;
  /** Cents of USDT, truncated (never rounded) from the exchange's 8-decimal price. */
  price: MinorUnits;
  /** Change vs this symbol's previous accepted tick, in basis points, rounded toward zero; 0 for its first. */
  changeBps: number;
  /** The exchange's trade id (`t`, per symbol); 0 for a snapshot price after a (re)connect. */
  tradeId: number;
}

/** What the core hands the UI once per window (FR-INV-04; ADR-0018 §3, ADR-0019 §4–§5). */
export interface PriceBatch {
  /** The window's index k: what the core received in [k·batchIntervalMs, (k+1)·batchIntervalMs) since subscribing. */
  window: number;
  /** The latest accepted tick of each market that traded in the window, in subscription order. */
  ticks: PriceTick[];
  /** Messages accepted since subscribing, through the end of this window. */
  messagesParsed: number;
  /** Messages rejected since subscribing, through the end of this window. */
  messagesRejected: number;
  /** FR-INV-03. A batch with no ticks means this changed (or `final`). */
  connection: PriceConnection;
  /** A finite feed's last batch; nothing follows it. */
  final: boolean;
}

export interface PriceStreamOptions {
  /** Default SIMULATED, so tests never touch the network; the app passes LIVE. */
  source?: PriceSource;
  /** SIMULATED: trades per second per market, 1..PRICE_MAX_TICKS_PER_SYMBOL_PER_SECOND (default 10). */
  ticksPerSymbolPerSecond?: number;
  /** Window length, PRICE_MIN_BATCH_INTERVAL_MS..PRICE_MAX_BATCH_INTERVAL_MS (default 250). */
  batchIntervalMs?: number;
  /** SIMULATED: feed length, PRICE_MIN_DURATION_MS..PRICE_MAX_DURATION_MS; absent: endless. */
  durationMs?: number;
  /** SIMULATED: seeds the feed (default 1); the same seed gives the same messages in both cores. LIVE: seeds the reconnect jitter. */
  seed?: number;
}

/** FR-INV-02: chart ranges, shown as 1H / 1D / 1W (contract PRICE_HISTORY_RANGES). Words, not "1H": they become native enum cases. */
export type PriceRange = 'HOUR' | 'DAY' | 'WEEK';

/** One candle (FR-INV-02). Prices are cents of USDT, truncated. */
export interface PriceCandle {
  /** Open time, epoch ms. */
  t: number;
  open: MinorUnits;
  high: MinorUnits;
  low: MinorUnits;
  close: MinorUnits;
  /** Turnover in the candle, cents of USDT (the chart's volume bars). */
  quoteVolume: MinorUnits;
}

export interface PriceHistory {
  symbol: string;
  range: PriceRange;
  /** Oldest first. */
  candles: PriceCandle[];
}

/** A market's last 24 hours (Binance /ticker/24hr). Prices and turnover are cents of USDT, truncated. */
export interface PriceStats {
  symbol: string;
  open: MinorUnits;
  high: MinorUnits;
  low: MinorUnits;
  last: MinorUnits;
  /** Base-asset volume, whole units (e.g. 16,033 BTC). */
  volume: number;
  quoteVolume: MinorUnits;
}

export interface Subscription {
  unsubscribe(): void;
}

/** FR-DEV-02: how the fake backend behaves. */
export type NetworkMode = 'NORMAL' | 'SLOW' | 'ALWAYS_FAIL' | 'TIMEOUT' | 'OFFLINE';

export interface NetworkSimulation {
  mode: NetworkMode;
  /** FR-DEV-03: 0–100. In NORMAL/SLOW, each call fails with SERVER_ERROR at this rate. */
  failureRatePercent: number;
  /** Fixed latency in NORMAL mode (BM-07 uses 300). 0–60000. Default 0. */
  normalLatencyMs?: number;
  /**
   * Client-side read timeout (NFR-REL-01), 100–60000. Default READ_TIMEOUT_MS (10 s).
   * A latency above it produces a *late* response, which must have no effect (ADR-0007).
   */
  readTimeoutMs?: number;
  /**
   * Client-side timeout for a transfer submission (FR-TRF-09), 100–60000. Default
   * TRANSFER_TIMEOUT_MS (15 s). After it the transfer is PENDING; the server may still apply
   * it, and a status check finds out (ADR-0007, ADR-0014).
   */
  writeTimeoutMs?: number;
  /** Seed for the latency/failure draws, so both cores produce the same sequence. Default 1. */
  seed?: number;
  /** FR-DEV, ADR-0015 §4: the payment method declines every top-up (FAILED, PAYMENT_DECLINED). Default false. */
  declineTopUps?: boolean;
  /**
   * ADR-0015 §4: how long the server processes a top-up, 0–60000, instead of the seeded draw
   * (TOP_UP_PROCESSING_MIN_MS..MAX_MS). Absent: the draw. Tests use 0.
   */
  topUpProcessingMs?: number;
}

/** The generated part of a dataset. Split out so core-kmp can bridge it on its own. */
export interface DatasetSeed {
  seed: number;
  /** Total ledger entries, including the opening top-up. Must be >= 1. */
  transactionCount: number;
  /**
   * When set, the fake backend's clock is FROZEN at this instant, so datasets and results
   * are reproducible (tests, golden fixtures, benchmarks: BM-PAR-04). When absent, the
   * backend follows the device clock and data is seeded relative to "now" (the app).
   */
  nowMillis?: EpochMillis;
}

/** The fake server's dataset. Extra seed rows are benchmark/test-only: BenchCore.resetDataWithExtras. */
export type DatasetConfig = DatasetSeed;

// ── Auth & App Lock (F1, F2; ADR-0010) ──────────────────────────────────

/** FR-AUTH-03: why a candidate PIN is refused. */
export type PinRejectReason = 'NOT_DIGITS' | 'WRONG_LENGTH' | 'TOO_SIMPLE';

export interface PinCheck {
  ok: boolean;
  /** Set when `ok` is false. */
  reason?: PinRejectReason;
}

/**
 * FR-LOCK-04. LOCKED_OUT also covers the attempt that triggers the lockout; while locked out
 * the PIN isn't checked at all.
 */
export type UnlockOutcome = 'UNLOCKED' | 'WRONG_PIN' | 'LOCKED_OUT';

export interface UnlockResult {
  outcome: UnlockOutcome;
  /** Wrong attempts left before a lockout. PIN_MAX_ATTEMPTS after UNLOCKED, 0 when LOCKED_OUT. */
  attemptsLeft: number;
  /** Device-clock end of the lockout; set only when LOCKED_OUT. */
  lockedUntil?: EpochMillis;
}

/** What the lock screen needs on start. Read from secure storage, so it survives force-closing. */
export interface AuthState {
  /** FR-AUTH-02: the phone verified by OTP on this install (E.164). Absent: onboarding starts there. */
  phone?: string;
  pinSet: boolean;
  /** Wrong attempts since the last unlock or lockout (0..PIN_MAX_ATTEMPTS-1). */
  failedAttempts: number;
  /** Set while a lockout is running. */
  lockedUntil?: EpochMillis;
}

// ── Biometrics (FR-AUTH-04, later FR-TRF-04; ADR-0012) ──────────────────

export type BiometricKind = 'FINGERPRINT' | 'FACE' | 'IRIS' | 'OTHER';

/** Why biometrics can't be used. Only strong (Class 3) biometrics count. */
export type BiometricUnavailableReason = 'NO_HARDWARE' | 'NOT_ENROLLED' | 'NOT_STRONG' | 'TEMPORARILY_UNAVAILABLE';

export interface BiometricStatus {
  /** The device can sign with a strong biometric right now. */
  available: boolean;
  reason?: BiometricUnavailableReason;
  kind?: BiometricKind;
  /** The user turned biometric unlock on (a key and its public key exist). */
  enabled: boolean;
}

/** What the system prompt says. The cancel button is how the user gets to the PIN. */
export interface BiometricPromptText {
  title: string;
  subtitle?: string;
  cancel: string;
}

/**
 * enableBiometrics. WRONG_PIN / PIN_LOCKED_OUT: the PIN check failed (counted like verifyPin).
 * CANCELLED / BIOMETRIC_LOCKED_OUT / UNAVAILABLE: the confirming scan didn't happen; nothing
 * was enabled. NOT_AVAILABLE: no strong biometric on this device.
 */
export type BiometricEnableOutcome =
  | 'ENABLED'
  | 'WRONG_PIN'
  | 'PIN_LOCKED_OUT'
  | 'CANCELLED'
  | 'BIOMETRIC_LOCKED_OUT'
  | 'NOT_AVAILABLE'
  | 'UNAVAILABLE';

export interface BiometricEnableResult {
  outcome: BiometricEnableOutcome;
  /** WRONG_PIN only. */
  attemptsLeft?: number;
  /** PIN_LOCKED_OUT only. */
  lockedUntil?: EpochMillis;
}

/**
 * unlockWithBiometrics.
 * - UNLOCKED: a fresh challenge was signed by the biometric key and verified.
 * - CANCELLED: the user chose the PIN (or the system dismissed the prompt).
 * - BIOMETRIC_LOCKED_OUT: the OS locked biometrics after failed scans; use the PIN.
 * - KEY_INVALIDATED: biometrics changed (enrolled, removed, screen lock removed); biometric
 *   unlock was turned off and the PIN is needed to turn it on again.
 * - FAILED: the signature didn't verify (an old or forged answer): turned off. Also an answer
 *   that came after BIOMETRIC_CHALLENGE_TTL_MS: left on, since that's a slow user.
 * - UNAVAILABLE: temporarily can't be used (e.g. device locked); nothing changed.
 */
export type BiometricUnlockOutcome =
  | 'UNLOCKED'
  | 'CANCELLED'
  | 'BIOMETRIC_LOCKED_OUT'
  | 'KEY_INVALIDATED'
  | 'FAILED'
  | 'UNAVAILABLE';

export interface BiometricUnlockResult {
  outcome: BiometricUnlockOutcome;
  /**
   * UNLOCKED during a PIN lockout. The lockout and its counter stay as they are; the app tells
   * the user someone entered wrong PINs.
   */
  pinLockedOut: boolean;
}

// ── Phone + OTP onboarding (FR-AUTH-01/02; ADR-0013) ────────────────────

/** FR-AUTH-01: why a phone number is refused. Indonesia (+62) mobile numbers only. */
export type PhoneRejectReason = 'NOT_DIGITS' | 'NOT_MOBILE' | 'TOO_SHORT' | 'TOO_LONG';

export interface PhoneCheck {
  ok: boolean;
  /** E.164, e.g. "+6281234567890"; set when ok. */
  e164?: string;
  reason?: PhoneRejectReason;
}

/** requestOtp. TOO_SOON: a code was sent less than OTP_RESEND_MS ago; nothing was sent. */
export type OtpSendOutcome = 'SENT' | 'TOO_SOON';

export interface OtpSendResult {
  outcome: OtpSendOutcome;
  /** When "Resend" may be used. */
  resendAt: EpochMillis;
}

/**
 * verifyOtp (counted by the server, as a real backend would).
 * - VERIFIED: the phone is now this install's verified phone (secure storage); the PIN comes next.
 * - WRONG_CODE: `attemptsLeft` before a cooldown.
 * - COOLDOWN: OTP_MAX_ATTEMPTS wrong codes; no code is checked until `retryAt`.
 * - EXPIRED / NO_CODE: request a new code.
 */
export type OtpVerifyOutcome = 'VERIFIED' | 'WRONG_CODE' | 'COOLDOWN' | 'EXPIRED' | 'NO_CODE';

export interface OtpVerifyResult {
  outcome: OtpVerifyOutcome;
  /** WRONG_CODE only. */
  attemptsLeft?: number;
  /** COOLDOWN only. */
  retryAt?: EpochMillis;
}

// ── P2P transfer (F5, FR-TRF-01..11; ADR-0014) ──────────────────────────

/** requirements §3.1. A Pocketly user the wallet can send to. `phone` is E.164. */
export interface Contact {
  userId: string;
  name: string;
  phone: string;
}

/**
 * FR-TRF-01, for a typed phone number (the query passes checkPhone): FOUND (it's in
 * `contacts`), NOT_FOUND (no Pocketly account uses it), or SELF (the verified phone of this
 * install: can't be selected).
 */
export type PhoneLookup = 'FOUND' | 'NOT_FOUND' | 'SELF';

export interface ContactSearch {
  /** Empty query only: people this wallet sent to, most recent first (from the replica). */
  recent: Contact[];
  /** Matches by name (case-insensitive substring) or phone, sorted by name; never this user. */
  contacts: Contact[];
  /** Set when the query is a complete phone number. */
  phoneLookup?: PhoneLookup;
}

/** startTransfer: a recipient picked, with the limits the amount step needs (FR-TRF-02/10). */
export interface TransferDraft {
  recipient: Contact;
  /** Fresh from the server: a draft is never built from cached data (FR-TRF-11). */
  balance: MinorUnits;
  /** dailyLimit − usedToday, never negative. */
  dailyRemaining: MinorUnits;
  /** TRANSFER_MIN_MINOR. */
  minAmount: MinorUnits;
  /** min(balance, dailyRemaining). Below minAmount: nothing can be sent today. */
  maxAmount: MinorUnits;
}

/**
 * checkTransferAmount / checkTopUpAmount. The money parse errors (MoneyParseError's names, spelled
 * out: Nitro needs one flat union), then for a parsed amount: a transfer's BELOW_MINIMUM,
 * INSUFFICIENT_FUNDS, DAILY_LIMIT_EXCEEDED, or a top-up's BELOW_MINIMUM, ABOVE_MAXIMUM, checked in
 * that order.
 */
export type AmountRejectReason =
  | 'EMPTY'
  | 'NEGATIVE'
  | 'TOO_MANY_DECIMALS'
  | 'INVALID_FORMAT'
  | 'OUT_OF_RANGE'
  | 'BELOW_MINIMUM'
  | 'ABOVE_MAXIMUM'
  | 'INSUFFICIENT_FUNDS'
  | 'DAILY_LIMIT_EXCEEDED';

export interface AmountCheck {
  ok: boolean;
  /** Set when the text parses, even if the amount is refused. */
  minor?: MinorUnits;
  reason?: AmountRejectReason;
  /**
   * FR-TRF-02 "invalid input blocked as typed": false when no amount can start with this text
   * (INVALID_FORMAT, TOO_MANY_DECIMALS, NEGATIVE, OUT_OF_RANGE). The keypad drops that
   * keystroke. EMPTY and the limit reasons keep the text and show a message.
   */
  acceptInput: boolean;
  /** balance − minor, when the text parses: the live "remaining balance". Transfers only. */
  remainingBalance?: MinorUnits;
}

/** reviewTransfer (FR-TRF-03): what the user confirms. The idempotency key exists from here on. */
export interface TransferReview {
  /** The attempt's id (FR-TRF-05: one attempt, one key). Pass it to confirmTransfer. */
  id: string;
  idempotencyKey: string;
  recipient: Contact;
  amount: MinorUnits;
  /** TRANSFER_FEE_MINOR: always 0 for now (product §6.1). */
  fee: MinorUnits;
  note?: string;
  balanceAfter: MinorUnits;
}

export type TransferAuthMethod = 'BIOMETRIC' | 'PIN';

/** How the first confirmTransfer of an attempt is authorized (FR-TRF-04). */
export interface TransferAuth {
  method: TransferAuthMethod;
  /** PIN only. Checked and counted like verifyPin (FR-LOCK-04). */
  pin?: string;
  /** BIOMETRIC only: the system prompt's text. */
  prompt?: BiometricPromptText;
}

/**
 * Whether confirmTransfer's authorization passed. Anything but OK leaves the attempt in DRAFT
 * with nothing sent (FR-TRF-04: cancel returns to review without side effects).
 * - CANCELLED: the user dismissed the biometric prompt (or chose the PIN).
 * - WRONG_PIN / PIN_LOCKED_OUT: as verifyPin's WRONG_PIN / LOCKED_OUT.
 * - BIOMETRIC_LOCKED_OUT, KEY_INVALIDATED, FAILED, UNAVAILABLE: as unlockWithBiometrics
 *   (KEY_INVALIDATED and FAILED turned biometrics off); use the PIN.
 * - NOT_REQUIRED: a retry of a FAILED attempt (no new authorization; same key, same approval).
 */
export type TransferAuthOutcome =
  | 'OK'
  | 'NOT_REQUIRED'
  | 'CANCELLED'
  | 'WRONG_PIN'
  | 'PIN_LOCKED_OUT'
  | 'BIOMETRIC_LOCKED_OUT'
  | 'KEY_INVALIDATED'
  | 'FAILED'
  | 'UNAVAILABLE';

/**
 * confirmTransfer / getTransferStatus, for any kind of attempt: transfer, top-up or QR payment. `state` follows requirements §3.2:
 * - DRAFT: not authorized (see `auth`); nothing was sent.
 * - SUCCESS: `transaction` is the server's.
 * - FAILED: `failureReason` and `retryable` (FR-TRF-08); the balance is as before.
 * - PENDING: no answer within writeTimeoutMs (FR-TRF-09). `transaction` is the pending row
 *   History shows; getTransferStatus resolves it. A pending top-up isn't in `balance` yet.
 */
export interface TransferResult {
  id: string;
  state: TransferState;
  auth: TransferAuthOutcome;
  transaction?: Transaction;
  failureReason?: ErrorCode;
  /** FAILED only: confirmTransfer(id) may try again with the same key. */
  retryable?: boolean;
  /** WRONG_PIN only. */
  attemptsLeft?: number;
  /** PIN_LOCKED_OUT only. */
  lockedUntil?: EpochMillis;
  /** The wallet balance the result implies (SUCCESS, FAILED, PENDING). */
  balance?: MinorUnits;
}

// ── Top-up (F6, FR-TOP-01..03; ADR-0015) ────────────────────────────────

/** FR-TOP-02: the mocked payment methods ("Bank transfer", "Card"). */
export type TopUpMethod = 'BANK_TRANSFER' | 'CARD';

/**
 * reviewTopUp (FR-TOP-01/02): what the user confirms. The idempotency key exists from here on;
 * confirmTransfer(id) sends it, with no `auth` (ADR-0015 §2).
 */
export interface TopUpReview {
  /** The attempt's id (one attempt, one key). Pass it to confirmTransfer. */
  id: string;
  idempotencyKey: string;
  method: TopUpMethod;
  amount: MinorUnits;
  /** TOP_UP_FEE_MINOR: always 0 for now. */
  fee: MinorUnits;
  /** balance + amount, the balance once the top-up succeeds. */
  balanceAfter: MinorUnits;
}

// ── QR Pay & My QR (F7, F8, FR-QR-01..05; ADR-0016) ─────────────────────

/** What a scanned code is for: paying a merchant (F7), or sending to a Pocketly user (My QR, F8). */
export type QrKind = 'MERCHANT' | 'USER';

/**
 * parseQr's refusals. TOO_LONG: over QR_MAX_LENGTH. UNSUPPORTED_VERSION: a Pocketly code of a
 * version this app doesn't read. UNKNOWN_KIND: a Pocketly code that is neither `pay` nor `user`.
 * MALFORMED: anything else (another app's code, bad or missing or extra parameters).
 */
export type QrRejectReason = 'TOO_LONG' | 'MALFORMED' | 'UNSUPPORTED_VERSION' | 'UNKNOWN_KIND';

/**
 * parseQr (FR-QR-02): what a code says, IDs only (ADR-0016 §3). Names and amounts come from the
 * server (startQrPayment, startTransfer), never from the code.
 */
export interface QrCode {
  ok: boolean;
  /** Set when `ok` is false. */
  reason?: QrRejectReason;
  kind?: QrKind;
  /** MERCHANT only. */
  merchantId?: string;
  /** MERCHANT, dynamic code only: the server's payment request (it holds the amount). */
  requestId?: string;
  /** USER only: pass it to startTransfer. */
  userId?: string;
}

/** startQrPayment: the merchant and the limits the amount step needs, all fresh from the server. */
export interface QrPaymentDraft {
  /** The server's merchant (kind MERCHANT): its name is what the user sees. */
  merchant: Counterparty;
  /** Dynamic code only. */
  requestId?: string;
  /** Dynamic code only: the request's amount, locked (FR-QR-03). Static: the user types it. */
  amount?: MinorUnits;
  /** Dynamic code only: when the request stops being payable (server clock). */
  expiresAt?: EpochMillis;
  balance: MinorUnits;
  /** dailyLimit − usedToday, never negative: QR payments count toward the daily limit. */
  dailyRemaining: MinorUnits;
  /** TRANSFER_MIN_MINOR. */
  minAmount: MinorUnits;
  /** min(balance, dailyRemaining). */
  maxAmount: MinorUnits;
}

/** reviewQrPayment: what the user confirms. The idempotency key exists from here on. */
export interface QrPaymentReview {
  /** The attempt's id. Pass it to confirmTransfer, with auth (as a transfer). */
  id: string;
  idempotencyKey: string;
  merchant: Counterparty;
  requestId?: string;
  amount: MinorUnits;
  /** TRANSFER_FEE_MINOR: always 0 for now. */
  fee: MinorUnits;
  balanceAfter: MinorUnits;
}

// ── Notifications (F9, FR-NOTIF-01..03; ADR-0017) ───────────────────────

/**
 * MONEY_RECEIVED: an incoming transfer (FR-NOTIF-01). TRANSACTION_SETTLED: a transfer, top-up or QR
 * payment this install saw PENDING settled SUCCESS or FAILED (FR-NOTIF-02).
 */
export type NotificationKind = 'MONEY_RECEIVED' | 'TRANSACTION_SETTLED';

/** One in-app notification. The words are the app's; this carries what they're about. */
export interface AppNotification {
  /** The server event's id (`evt-<n>`): unique, so an event delivered twice is one notification. */
  id: string;
  kind: NotificationKind;
  /** The transaction as the event left it (TRANSACTION_SETTLED: SUCCESS or FAILED). */
  transaction: Transaction;
  /** When the server logged the event. */
  createdAt: EpochMillis;
  read: boolean;
}

/** getNotifications (FR-NOTIF-03): from the replica, so it works offline. */
export interface NotificationList {
  /** At most NOTIFICATIONS_KEPT, newest first. */
  items: AppNotification[];
  unreadCount: number;
}
