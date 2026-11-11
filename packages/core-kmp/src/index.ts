import { NitroModules } from 'react-native-nitro-modules';
import {
  DEFAULT_DATASET,
  DEFAULT_PAGE_SIZE,
  DEFAULT_PRICE_BATCH_INTERVAL_MS,
  DEFAULT_PRICE_TICKS_PER_SYMBOL_PER_SECOND,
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
  MoneyParseResult,
  NetworkSimulation,
  NotificationList,
  OtpSendResult,
  OtpVerifyResult,
  PhoneCheck,
  PinCheck,
  PriceStreamOptions,
  PriceBatch,
  PriceHistory,
  PriceRange,
  PriceSource,
  PriceStats,
  QrCode,
  QrPaymentDraft,
  QrPaymentReview,
  SpendingSummary,
  Subscription,
  TopUpMethod,
  TopUpReview,
  Transaction,
  TransactionPage,
  TransferAuth,
  TransferDraft,
  TransferResult,
  TransferReview,
  TxFilter,
  UnlockResult,
  Wallet,
} from '@pocketly/core-contract';
import type { PocketlyCore } from './specs/PocketlyCore.nitro';

export type { PocketlyCore, Subscription as NativeSubscription } from './specs/PocketlyCore.nitro';

/**
 * Adapts the Nitro hybrid object to the `Core` contract. Deliberately thin: argument
 * defaults + error decoding only. Everything else happens in Kotlin.
 */
export class KmpCore implements Core {
  readonly impl = 'kmp' as const;

  constructor(private readonly native: PocketlyCore) {}

  resetData(config: DatasetConfig = DEFAULT_DATASET): Promise<void> {
    return this.native.resetData(config).catch(rethrow);
  }

  getWallet(): Promise<Wallet> {
    return this.native.getWallet().catch(rethrow);
  }

  getTransactions(cursor?: string, limit: number = DEFAULT_PAGE_SIZE, filter?: TxFilter): Promise<TransactionPage> {
    return this.native.getTransactions(cursor, limit, filter).catch(rethrow);
  }

  getTransaction(id: string): Promise<Transaction> {
    return this.native.getTransaction(id).catch(rethrow);
  }

  setNetworkSimulation(simulation: NetworkSimulation): void {
    try {
      this.native.setNetworkSimulation(simulation);
    } catch (e) {
      throw toCoreError(e);
    }
  }

  getNetworkSimulation(): NetworkSimulation {
    return this.native.getNetworkSimulation();
  }

  simulateIncomingTransfer(): Promise<Transaction> {
    return this.native.simulateIncomingTransfer().catch(rethrow);
  }

  setTimeZone(zoneId: string): void {
    try {
      this.native.setTimeZone(zoneId);
    } catch (e) {
      throw toCoreError(e);
    }
  }

  computeSpendingSummary(month: string): Promise<SpendingSummary> {
    return this.native.computeSpendingSummary(month).catch(rethrow);
  }

  checkPin(pin: string): PinCheck {
    const check = this.native.checkPin(pin);
    return check.ok ? { ok: true } : { ok: false, reason: check.reason };
  }

  setPin(pin: string): Promise<void> {
    return this.native.setPin(pin).catch(rethrow);
  }

  async verifyPin(pin: string): Promise<UnlockResult> {
    const r = await this.native.verifyPin(pin).catch(rethrow);
    return r.lockedUntil === undefined ? { outcome: r.outcome, attemptsLeft: r.attemptsLeft } : r;
  }

  async getAuthState(): Promise<AuthState> {
    const s = await this.native.getAuthState().catch(rethrow);
    return withoutUndefined({ phone: s.phone, pinSet: s.pinSet, failedAttempts: s.failedAttempts, lockedUntil: s.lockedUntil });
  }

  resetAuth(): Promise<void> {
    return this.native.resetAuth().catch(rethrow);
  }

  logout(): Promise<void> {
    return this.native.logout().catch(rethrow);
  }

  getAutoLockTimeout(): Promise<number> {
    return this.native.getAutoLockTimeout().catch(rethrow);
  }

  setAutoLockTimeout(ms: number): Promise<void> {
    return this.native.setAutoLockTimeout(ms).catch(rethrow);
  }

  checkPhone(nationalNumber: string): PhoneCheck {
    const c = this.native.checkPhone(nationalNumber);
    return withoutUndefined({ ok: c.ok, e164: c.e164, reason: c.reason });
  }

  requestOtp(phone: string): Promise<OtpSendResult> {
    return this.native.requestOtp(phone).catch(rethrow);
  }

  async verifyOtp(phone: string, code: string): Promise<OtpVerifyResult> {
    const r = await this.native.verifyOtp(phone, code).catch(rethrow);
    return withoutUndefined({ outcome: r.outcome, attemptsLeft: r.attemptsLeft, retryAt: r.retryAt });
  }

  async getBiometricStatus(): Promise<BiometricStatus> {
    const s = await this.native.getBiometricStatus().catch(rethrow);
    return withoutUndefined({ available: s.available, reason: s.reason, kind: s.kind, enabled: s.enabled });
  }

  async enableBiometrics(pin: string, prompt: BiometricPromptText): Promise<BiometricEnableResult> {
    const r = await this.native.enableBiometrics(pin, prompt).catch(rethrow);
    return withoutUndefined({ outcome: r.outcome, attemptsLeft: r.attemptsLeft, lockedUntil: r.lockedUntil });
  }

  disableBiometrics(): Promise<void> {
    return this.native.disableBiometrics().catch(rethrow);
  }

  unlockWithBiometrics(prompt: BiometricPromptText): Promise<BiometricUnlockResult> {
    return this.native.unlockWithBiometrics(prompt).catch(rethrow);
  }

  async searchContacts(query: string): Promise<ContactSearch> {
    const r = await this.native.searchContacts(query).catch(rethrow);
    return withoutUndefined({ recent: r.recent, contacts: r.contacts, phoneLookup: r.phoneLookup });
  }

  startTransfer(recipientId: string): Promise<TransferDraft> {
    return this.native.startTransfer(recipientId).catch(rethrow);
  }

  checkTransferAmount(text: string): AmountCheck {
    let c: AmountCheck;
    try {
      c = this.native.checkTransferAmount(text);
    } catch (e) {
      throw toCoreError(e);
    }
    return withoutUndefined({ ok: c.ok, minor: c.minor, reason: c.reason, acceptInput: c.acceptInput, remainingBalance: c.remainingBalance });
  }

  async reviewTransfer(amount: number, note?: string): Promise<TransferReview> {
    return withoutUndefined(await this.native.reviewTransfer(amount, note).catch(rethrow));
  }

  async confirmTransfer(id: string, auth?: TransferAuth): Promise<TransferResult> {
    return withoutUndefined(await this.native.confirmTransfer(id, auth).catch(rethrow));
  }

  async getTransferStatus(id: string): Promise<TransferResult> {
    return withoutUndefined(await this.native.getTransferStatus(id).catch(rethrow));
  }

  setDailyLimit(minor: number): Promise<void> {
    return this.native.setDailyLimit(minor).catch(rethrow);
  }

  parseQr(text: string): QrCode {
    const c = this.native.parseQr(text);
    return withoutUndefined({
      ok: c.ok,
      reason: c.reason,
      kind: c.kind,
      merchantId: c.merchantId,
      requestId: c.requestId,
      userId: c.userId,
    });
  }

  async startQrPayment(merchantId: string, requestId?: string): Promise<QrPaymentDraft> {
    return withoutUndefined(await this.native.startQrPayment(merchantId, requestId).catch(rethrow));
  }

  async reviewQrPayment(amount: number): Promise<QrPaymentReview> {
    return withoutUndefined(await this.native.reviewQrPayment(amount).catch(rethrow));
  }

  getMyQr(): Promise<string> {
    return this.native.getMyQr().catch(rethrow);
  }

  checkTopUpAmount(text: string): AmountCheck {
    const c = this.native.checkTopUpAmount(text);
    return withoutUndefined({ ok: c.ok, minor: c.minor, reason: c.reason, acceptInput: c.acceptInput });
  }

  reviewTopUp(amount: number, method: TopUpMethod): Promise<TopUpReview> {
    return this.native.reviewTopUp(amount, method).catch(rethrow);
  }

  subscribeNotifications(onNew: (notifications: AppNotification[]) => void): Subscription {
    const sub = this.native.subscribeNotifications(onNew);
    return { unsubscribe: () => sub.unsubscribe() };
  }

  getNotifications(): Promise<NotificationList> {
    return this.native.getNotifications().catch(rethrow);
  }

  markNotificationsRead(): Promise<void> {
    return this.native.markNotificationsRead().catch(rethrow);
  }

  formatMoney(minor: number): string {
    try {
      return this.native.formatMoney(minor);
    } catch (e) {
      throw toCoreError(e);
    }
  }

  parseMoney(input: string): MoneyParseResult {
    return this.native.parseMoney(input);
  }

  subscribePrices(
    symbols: string[],
    onBatch: (batch: PriceBatch) => void,
    options?: PriceStreamOptions,
  ): Subscription {
    // Defaults here, validation in Kotlin (PriceFeed.kt), as jsCore's feedConfig.
    try {
      const sub = this.native.subscribePrices(
        symbols,
        options?.source ?? 'SIMULATED',
        options?.ticksPerSymbolPerSecond ?? DEFAULT_PRICE_TICKS_PER_SYMBOL_PER_SECOND,
        options?.batchIntervalMs ?? DEFAULT_PRICE_BATCH_INTERVAL_MS,
        options?.durationMs,
        options?.seed ?? 1,
        onBatch,
      );
      return { unsubscribe: () => sub.unsubscribe() };
    } catch (e) {
      throw toCoreError(e);
    }
  }

  getPriceHistory(symbol: string, range: PriceRange, source: PriceSource = 'SIMULATED'): Promise<PriceHistory> {
    return this.native.getPriceHistory(symbol, range, source).catch(rethrow);
  }

  getPriceStats(symbols: string[], source: PriceSource = 'SIMULATED'): Promise<PriceStats[]> {
    return this.native.getPriceStats(symbols, source).catch(rethrow);
  }

  dropPriceConnection(): void {
    this.native.dropPriceConnection();
  }

}

/** Optional struct fields arrive as explicit `undefined`; the contract omits them (as jsCore does). */
function withoutUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

function rethrow(e: unknown): never {
  throw toCoreError(e);
}

export function createKmpCore(): Core {
  return new KmpCore(NitroModules.createHybridObject<PocketlyCore>('PocketlyCore'));
}

/** Entry point used by `apps/mobile/src/core.ts` when CORE_IMPL=kmp. */
export function createCore(): Core {
  return createKmpCore();
}
