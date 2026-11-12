import {
  CoreError,
  DEFAULT_DATASET,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  NOTIFICATIONS_KEPT,
  OTP_LENGTH,
  PRICE_HISTORY_RANGES,
  toCoreError,
} from '@pocketly/core-contract';
import type {
  AmountCheck,
  AppNotification,
  AuthState,
  BiometricEnableResult,
  BiometricPromptText,
  BiometricStatus,
  BiometricUnlockResult,
  ContactSearch,
  Core,
  DatasetConfig,
  ErrorCode,
  MoneyParseResult,
  NetworkSimulation,
  NotificationList,
  OtpSendResult,
  OtpVerifyResult,
  PhoneCheck,
  PinCheck,
  PriceBatch,
  PriceHistory,
  PriceRange,
  PriceSource,
  PriceStats,
  PriceStreamOptions,
  QrCode,
  QrPaymentDraft,
  QrPaymentReview,
  SpendingSummary,
  StaleInfo,
  Subscription,
  Transaction,
  TransactionPage,
  TopUpMethod,
  TopUpReview,
  TransferAuth,
  TransferDraft,
  TransferResult,
  TransferReview,
  TxFilter,
  UnlockResult,
  Wallet,
} from '@pocketly/core-contract';
import { CacheStore } from './data/cacheStore';
import type { SqlDriver } from './data/db/sqlDriver';
import { FakeWalletApi, type ServerDataset } from './data/fake/fakeWalletApi';
import { ServerStore } from './data/fake/serverStore';
import { TimeoutWalletApi } from './data/timeoutWalletApi';
import { UserTimeZone } from './data/timeZone';
import { formatMoney, parseMoney } from './domain/money';
import { parseQr, userQrPayload } from './domain/qrPolicy';
import { checkTopUpAmount } from './domain/topUpPolicy';
import { BiometricAuth } from './security/biometricAuth';
import type { BiometricSigner } from './security/biometricSigner';
import { PinAuth } from './security/pinAuth';
import { checkPhone, isValidE164 } from './security/phonePolicy';
import type { PinCrypto } from './security/pinCrypto';
import { checkPin } from './security/pinPolicy';
import type { SecureStore } from './security/secureStore';
import { computeSpendingSummary } from './domain/spendingSummary';
import { EventSync } from './sync/eventSync';
import { LedgerSync } from './sync/ledgerSync';
import { feedConfig, marketOf, parseKlines, parseStats, simulatedHistory, simulatedStats } from './sync/priceFeed';
import { BINANCE_ENDPOINTS, PriceHub, defaultPriceTransport, liveFeed, simulatedFeed, stagedFeedKey } from './sync/priceSources';
import type { PriceEndpoints, PriceEnv, PriceTransport } from './sync/priceSources';
import { PaymentFlow } from './sync/paymentFlow';

const now: () => number =
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? () => performance.now()
    : () => Date.now();

/** Failures where the local replica stands in for the server (ADR-0009). */
const STALEABLE: ReadonlySet<ErrorCode> = new Set(['NETWORK_UNAVAILABLE', 'NETWORK_TIMEOUT', 'SERVER_ERROR']);

export interface JsCoreOptions {
  /** The fake backend's database (pocketly-server.db). */
  server: SqlDriver;
  /** The app's local replica (pocketly-cache.db). */
  cache: SqlDriver;
  /** Seeds the server only if its database is empty. Default: DEFAULT_DATASET (frozen clock). */
  dataset?: DatasetConfig;
  /** Secrets (ADR-0010): Keystore / Keychain in the app. */
  secure: SecureStore;
  crypto: PinCrypto;
  /** ADR-0012: the strong-biometric-bound signing key. */
  biometrics: BiometricSigner;
  /** Device clock for PIN lockouts. Tests only. */
  clock?: () => number;
  /** PBKDF2 work factor for new PIN records. Tests only; default PIN_PBKDF2_ITERATIONS. */
  pinIterations?: number;
  /** F10 (ADR-0019 §6): the exchange's socket and HTTP. Default: React Native's WebSocket and fetch. */
  priceTransport?: PriceTransport;
}

/** Composition root for the TypeScript core. Counterpart of shared/.../bridge/PocketlyCore.kt. */
export class JsCore implements Core {
  readonly impl = 'js' as const;

  private zone = new UserTimeZone('UTC');
  private readonly backend: FakeWalletApi;
  /** NFR-REL-01: the core only talks to the backend through a timeout. */
  private readonly api: TimeoutWalletApi;
  private readonly cache: CacheStore;
  private readonly ledgerSync: LedgerSync;
  /** Databases open lazily; every data call awaits this first. */
  private readonly ready: Promise<void>;
  /**
   * Time inside the core / in the database of the most recent timed call (computeSpendingSummary
   * here; the bench's helpers too). Read only by core-js-bench (perf builds).
   */
  /** @internal */
  computeMs = 0;
  /** @internal */
  storageMs = 0;
  private readonly pin: PinAuth;
  private readonly biometric: BiometricAuth;
  private readonly payments: PaymentFlow;
  private readonly events: EventSync;
  /** F10: open price feeds, and how they reach the exchange (ADR-0019). */
  private readonly prices = new PriceHub();
  private readonly priceTransport: PriceTransport;
  private readonly priceEnv: PriceEnv;
  /**
   * BM-05 (ADR-0020), written only by core-js-bench in perf builds: a feed generated ahead for the
   * next subscribePrices whose config matches `key` (prepareStream), and where LIVE connects
   * (usePriceServer). Release never changes them: no staged feed, Binance's hosts.
   */
  /** @internal */
  stagedPriceFeed: { key: string; messages: readonly string[] } | undefined;
  /** @internal */
  priceEndpoints: PriceEndpoints = BINANCE_ENDPOINTS;

  constructor(options: JsCoreOptions) {
    const backend = new FakeWalletApi(
      new ServerStore(options.server),
      () => this.zone,
      options.clock ?? Date.now,
      (size) => options.crypto.randomBytes(size),
    );
    const cache = new CacheStore(options.cache);
    this.backend = backend;
    this.priceTransport = options.priceTransport ?? defaultPriceTransport();
    this.priceEnv = { now, networkMode: () => backend.network.get().mode };
    this.api = new TimeoutWalletApi(backend, (kind) => {
      const simulation = backend.network.get();
      return (kind === 'write' ? simulation.writeTimeoutMs : simulation.readTimeoutMs)!;
    });
    this.cache = cache;
    this.ledgerSync = new LedgerSync(this.api, cache);
    this.ready = (async () => {
      await backend.open(options.dataset ?? DEFAULT_DATASET);
      await cache.init();
    })();
    this.pin = new PinAuth({
      store: options.secure,
      crypto: options.crypto,
      marker: {
        get: async () => {
          await this.ready;
          return cache.installId();
        },
        set: async (id) => {
          await this.ready;
          await cache.setInstallId(id);
        },
      },
      clock: options.clock,
      iterations: options.pinIterations,
    });
    this.biometric = new BiometricAuth(this.pin, options.biometrics, options.crypto, options.clock);
    this.payments = new PaymentFlow({
      api: this.api,
      cache,
      pin: this.pin,
      biometric: this.biometric,
      fetchWallet: () => this.fetchWallet(),
      randomBytes: (size) => options.crypto.randomBytes(size),
      clock: options.clock ?? Date.now,
    });
    // ADR-0017 §2: catch up after each "new events" signal (failures wait for the next one). Nothing at
    // start: the first history refresh (Home's first load) catches up, so startup reads the log once.
    this.events = new EventSync(this.api, cache, (tx) => this.payments.applySettled(tx));
    const catchUp = () => void this.events.catchUp().catch(() => undefined);
    this.ready.then(
      () => this.api.incomingEvents(catchUp),
      () => undefined,
    );
  }

  resetData(config: DatasetConfig = DEFAULT_DATASET): Promise<void> {
    return this.reset(config);
  }

  /** resetData, with extra seed rows allowed (core-js-bench: BenchCore.resetDataWithExtras). */
  private async reset(config: ServerDataset): Promise<void> {
    await this.ready;
    await this.backend.reset(config);
    this.payments.reset();
    await this.cache.clear();
    try {
      await this.ledgerSync.sync();
      await this.fetchWallet();
    } catch (e) {
      if (!STALEABLE.has(toCoreError(e).code)) throw e; // offline reset: replica stays empty
    }
  }

  async getWallet(): Promise<Wallet> {
    await this.ready;
    try {
      return await this.fetchWallet();
    } catch (e) {
      const error = toCoreError(e);
      const cached = STALEABLE.has(error.code) ? await this.cache.getWallet() : undefined;
      if (cached === undefined) throw error;
      return { ...cached.wallet, stale: { reason: error.code, cachedAt: cached.cachedAt } };
    }
  }

  /** From the server into the replica, unless the replica was cleared meanwhile (logout). */
  private async fetchWallet(): Promise<Wallet> {
    const generation = this.cache.generation;
    const wallet = await this.api.getWallet();
    if (this.cache.generation === generation) await this.cache.upsertWallet(wallet, Date.now());
    return wallet;
  }

  async getTransactions(
    cursor?: string,
    limit: number = DEFAULT_PAGE_SIZE,
    filter?: TxFilter,
  ): Promise<TransactionPage> {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
      throw new CoreError('INVALID_ARGUMENT', `limit must be 1..${MAX_PAGE_SIZE}, got ${limit}`);
    }
    await this.ready;
    let stale: StaleInfo | undefined;
    if (cursor === undefined) {
      try {
        // The first page is a refresh: the event log first, so a settlement there notifies before the
        // change feed brings its row (ADR-0017 §2).
        const generation = this.cache.generation;
        await this.events.catchUp();
        await this.ledgerSync.sync(generation);
      } catch (e) {
        const error = toCoreError(e);
        const cachedAt = STALEABLE.has(error.code) ? await this.cache.lastSyncedAt() : undefined;
        if (cachedAt === undefined) throw error;
        stale = { reason: error.code, cachedAt };
      }
    }
    const page = await this.cache.page(cursor, limit, filter);
    return stale ? { ...page, stale } : page;
  }

  async getTransaction(id: string): Promise<Transaction> {
    await this.ready;
    return (await this.cache.get(id)) ?? this.api.getTransaction(id);
  }

  async computeSpendingSummary(month: string): Promise<SpendingSummary> {
    await this.ready;
    const start = now();
    const transactions = await this.cache.all();
    const cachedWallet = await this.cache.getWallet();
    this.storageMs = now() - start;
    const walletBalance = cachedWallet?.wallet.balance ?? 0;
    return this.timed(() => computeSpendingSummary(month, this.zone.month(month), transactions, walletBalance));
  }

  setNetworkSimulation(simulation: NetworkSimulation): void {
    this.backend.network.set(simulation);
    this.prices.networkChanged();
  }

  getNetworkSimulation(): NetworkSimulation {
    return this.backend.network.get();
  }

  async simulateIncomingTransfer(): Promise<Transaction> {
    await this.ready;
    return this.backend.simulateIncomingTransfer();
  }

  setTimeZone(zoneId: string): void {
    if (zoneId !== this.zone.zoneId) {
      this.zone = new UserTimeZone(zoneId);
    }
  }

  checkPin(pin: string): PinCheck {
    return checkPin(pin);
  }

  setPin(pin: string): Promise<void> {
    return this.pin.setPin(pin);
  }

  verifyPin(pin: string): Promise<UnlockResult> {
    return this.pin.verifyPin(pin);
  }

  getAuthState(): Promise<AuthState> {
    return this.pin.getAuthState();
  }

  resetAuth(): Promise<void> {
    return this.biometric.reset();
  }

  async logout(): Promise<void> {
    // The replica first: if the secrets then fail to go, nothing of the history is left behind.
    await this.ready;
    this.payments.reset();
    await this.cache.clear();
    await this.biometric.reset();
  }

  checkPhone(nationalNumber: string): PhoneCheck {
    return checkPhone(nationalNumber);
  }

  async requestOtp(phone: string): Promise<OtpSendResult> {
    if (!isValidE164(phone)) throw new CoreError('INVALID_ARGUMENT', 'not a valid +62 mobile number');
    await this.ready;
    return this.api.requestOtp(phone);
  }

  async verifyOtp(phone: string, code: string): Promise<OtpVerifyResult> {
    if (!isValidE164(phone)) throw new CoreError('INVALID_ARGUMENT', 'not a valid +62 mobile number');
    if (!new RegExp(`^[0-9]{${OTP_LENGTH}}$`).test(code)) throw new CoreError('INVALID_ARGUMENT', `the code has ${OTP_LENGTH} digits`);
    await this.ready;
    const { sessionToken, userId, ...result } = await this.api.verifyOtp(phone, code);
    if (result.outcome === 'VERIFIED' && sessionToken !== undefined) {
      await this.pin.rememberVerifiedPhone(phone, sessionToken, userId);
    }
    return result;
  }

  getBiometricStatus(): Promise<BiometricStatus> {
    return this.biometric.status();
  }

  enableBiometrics(pin: string, prompt: BiometricPromptText): Promise<BiometricEnableResult> {
    return this.biometric.enable(pin, prompt);
  }

  disableBiometrics(): Promise<void> {
    return this.biometric.disable();
  }

  unlockWithBiometrics(prompt: BiometricPromptText): Promise<BiometricUnlockResult> {
    return this.biometric.unlock(prompt);
  }

  getAutoLockTimeout(): Promise<number> {
    return this.pin.getAutoLockTimeout();
  }

  setAutoLockTimeout(ms: number): Promise<void> {
    return this.pin.setAutoLockTimeout(ms);
  }

  async searchContacts(query: string): Promise<ContactSearch> {
    await this.ready;
    return this.payments.searchContacts(query);
  }

  async startTransfer(recipientId: string): Promise<TransferDraft> {
    await this.ready;
    return this.payments.startTransfer(recipientId);
  }

  checkTransferAmount(text: string): AmountCheck {
    return this.payments.checkTransferAmount(text);
  }

  async reviewTransfer(amount: number, note?: string): Promise<TransferReview> {
    await this.ready;
    return this.payments.reviewTransfer(amount, note);
  }

  async confirmTransfer(id: string, auth?: TransferAuth): Promise<TransferResult> {
    await this.ready;
    return this.payments.confirmTransfer(id, auth);
  }

  async getTransferStatus(id: string): Promise<TransferResult> {
    await this.ready;
    return this.payments.getTransferStatus(id);
  }

  checkTopUpAmount(text: string): AmountCheck {
    return checkTopUpAmount(text);
  }

  async reviewTopUp(amount: number, method: TopUpMethod): Promise<TopUpReview> {
    await this.ready;
    return this.payments.reviewTopUp(amount, method);
  }

  parseQr(text: string): QrCode {
    return parseQr(text);
  }

  async startQrPayment(merchantId: string, requestId?: string): Promise<QrPaymentDraft> {
    await this.ready;
    return this.payments.startQrPayment(merchantId, requestId);
  }

  async reviewQrPayment(amount: number): Promise<QrPaymentReview> {
    await this.ready;
    return this.payments.reviewQrPayment(amount);
  }

  async getMyQr(): Promise<string> {
    await this.ready;
    return userQrPayload(await this.pin.myUserId((phone) => this.api.getAccountUserId(phone)));
  }

  async setDailyLimit(minor: number): Promise<void> {
    await this.ready;
    await this.backend.setDailyLimit(minor);
  }

  subscribeNotifications(onNew: (notifications: AppNotification[]) => void): Subscription {
    return this.events.subscribe(onNew);
  }

  async getNotifications(): Promise<NotificationList> {
    await this.ready;
    return { items: await this.cache.notifications(NOTIFICATIONS_KEPT), unreadCount: await this.cache.unreadCount() };
  }

  async markNotificationsRead(): Promise<void> {
    await this.ready;
    await this.cache.markNotificationsRead();
  }

  formatMoney(minor: number): string {
    return formatMoney(minor);
  }

  parseMoney(input: string): MoneyParseResult {
    return parseMoney(input);
  }

  subscribePrices(
    symbols: string[],
    onBatch: (batch: PriceBatch) => void,
    options?: PriceStreamOptions,
  ): Subscription {
    const config = feedConfig(symbols, options);
    const staged = this.stagedPriceFeed;
    const prepared = staged !== undefined && staged.key === stagedFeedKey(config) ? staged.messages : undefined;
    if (prepared) this.stagedPriceFeed = undefined;
    // ADR-0019 §6: both sources run on the JS thread, where WebSocket.onmessage is delivered.
    const feed =
      config.source === 'LIVE'
        ? liveFeed(config, this.priceEnv, this.priceTransport, onBatch, this.priceEndpoints)
        : simulatedFeed(config, this.priceEnv, onBatch, prepared);
    return this.prices.add(feed);
  }

  async getPriceHistory(symbol: string, range: PriceRange, source: PriceSource = 'SIMULATED'): Promise<PriceHistory> {
    const market = marketOf(symbol);
    const spec = PRICE_HISTORY_RANGES[range];
    if (!spec) throw new CoreError('INVALID_ARGUMENT', `unknown range "${range}"`);
    this.checkPriceNetwork();
    if (source === 'SIMULATED') {
      return { symbol, range, candles: simulatedHistory(market, range, this.backend.now()) };
    }
    const text = await this.priceTransport.get(
      `${this.priceEndpoints.rest}/api/v3/klines?symbol=${market.symbol}&interval=${spec.interval}&limit=${spec.limit}`,
    );
    return { symbol, range, candles: parseKlines(text) };
  }

  async getPriceStats(symbols: string[], source: PriceSource = 'SIMULATED'): Promise<PriceStats[]> {
    const { markets } = feedConfig(symbols);
    this.checkPriceNetwork();
    if (source === 'SIMULATED') return markets.map((m) => simulatedStats(m, this.backend.now()));
    const list = encodeURIComponent(JSON.stringify(markets.map((m) => m.symbol)));
    return parseStats(await this.priceTransport.get(`${this.priceEndpoints.rest}/api/v3/ticker/24hr?symbols=${list}`), markets);
  }

  /** ADR-0019 §5: the developer menu's down modes apply to price requests from both sources. */
  private checkPriceNetwork(): void {
    const { mode } = this.backend.network.get();
    if (mode === 'OFFLINE') throw new CoreError('NETWORK_UNAVAILABLE', 'offline (developer menu)');
    if (mode === 'ALWAYS_FAIL') throw new CoreError('SERVER_ERROR', 'always fail (developer menu)');
  }

  dropPriceConnection(): void {
    this.prices.drop();
  }

  private timed<T>(work: () => T): T {
    const start = now();
    try {
      return work();
    } finally {
      this.computeMs = now() - start;
    }
  }
}

export function createJsCore(options: JsCoreOptions): JsCore {
  return new JsCore(options);
}
