package com.pocketly.shared.domain

// Entities (requirements §3.1). Mirrors packages/core-contract/src/types.ts; enum
// constant names are the exact strings used on the JS side.

enum class TransactionType { TRANSFER_OUT, TRANSFER_IN, TOP_UP, QR_PAYMENT }

enum class TransactionStatus { PENDING, SUCCESS, FAILED, REVERSED }

enum class Category { FOOD, TRANSPORT, SHOPPING, BILLS, ENTERTAINMENT, TRANSFER, TOP_UP }

enum class CounterpartyKind { USER, MERCHANT, PAYMENT_METHOD }

data class Counterparty(
    val kind: CounterpartyKind,
    val id: String,
    val name: String,
    val phone: String? = null,
)

data class Contact(val userId: String, val name: String, val phone: String)

/** FR-TRF-01: a typed phone number is a contact, nobody, or this install's own phone. */
enum class PhoneLookup { FOUND, NOT_FOUND, SELF }

/** Data from the local replica because the server was unreachable (ADR-0009). */
data class StaleInfo(val reason: ErrorCode, val cachedAt: EpochMillis)

data class Wallet(
    val id: String,
    val balance: Money,
    val dailyLimit: Money,
    val usedToday: Money,
    val updatedAt: EpochMillis,
    val stale: StaleInfo? = null,
)

data class Transaction(
    val id: String,
    val idempotencyKey: String,
    val type: TransactionType,
    val category: Category,
    val amount: Money,
    val counterparty: Counterparty?,
    val note: String?,
    val status: TransactionStatus,
    val failureReason: ErrorCode?,
    val createdAt: EpochMillis,
    val updatedAt: EpochMillis,
)

data class TransactionPage(val items: List<Transaction>, val nextCursor: String?, val stale: StaleInfo? = null)

data class TxFilter(
    val types: List<TransactionType>? = null,
    val statuses: List<TransactionStatus>? = null,
)

data class CategoryTotal(val category: Category, val total: Money, val count: Int)

data class DayTotal(val date: String, val spent: Money, val income: Money)

data class BalanceCheck(val ledgerBalance: Money, val walletBalance: Money, val consistent: Boolean)

data class SpendingSummary(
    val month: String,
    val totalSpent: Money,
    val totalIncome: Money,
    val net: Money,
    val transactionCount: Int,
    val byCategory: List<CategoryTotal>,
    val byDay: List<DayTotal>,
    val balanceCheck: BalanceCheck,
)

enum class IngestRejectReason {
    INVALID_SHAPE,
    INVALID_ID,
    INVALID_TYPE,
    INVALID_CATEGORY,
    INVALID_AMOUNT,
    INVALID_STATUS,
    INVALID_FAILURE_REASON,
    INVALID_TIMESTAMP,
    INVALID_COUNTERPARTY,
    INVALID_NOTE,
}

data class IngestError(val index: Int, val reason: IngestRejectReason)

data class IngestResult(
    val accepted: Int,
    val rejected: Int,
    val duplicates: Int,
    val errors: List<IngestError>,
) {
    companion object {
        const val MAX_ERRORS = 20
    }
}

enum class MoneyParseError { EMPTY, NEGATIVE, TOO_MANY_DECIMALS, INVALID_FORMAT, OUT_OF_RANGE }

data class MoneyParseResult(val minor: Money?, val error: MoneyParseError?) {
    val ok: Boolean get() = error == null

    /** `minor` unwrapped for Swift: a nullable value class is exported as an opaque `id`. */
    val minorUnits: Long? get() = minor?.minor

    companion object {
        fun ok(minor: Money) = MoneyParseResult(minor, null)
        fun error(error: MoneyParseError) = MoneyParseResult(null, error)
    }
}

/** FR-INV-01: one watchlist market (core-contract's PRICE_MARKETS). Prices are cents of USDT. */
data class PriceMarket(val code: String, val name: String, val symbol: String, val basePrice: Money)

/** Where prices come from (ADR-0019 §3). */
enum class PriceSource { LIVE, SIMULATED }

/** FR-INV-03. */
enum class PriceConnection { LIVE, RECONNECTING }

/** One trade (or snapshot price), as the core parsed it (ADR-0019 §3). [tradeId] is Binance's `t`; 0 for a snapshot. */
data class PriceTick(val symbol: String, val price: Money, val changeBps: Int, val tradeId: Long)

/**
 * One window of receive time (FR-INV-04, ADR-0018 §3, ADR-0019 §4–§5): the latest accepted tick per
 * market, in subscription order; counts are cumulative through the window's end; no ticks means the
 * connection changed (or [final]). Mirrors core-contract's PriceBatch.
 */
data class PriceBatch(
    val window: Long,
    val ticks: List<PriceTick>,
    val messagesParsed: Int,
    val messagesRejected: Int,
    val connection: PriceConnection,
    val final: Boolean,
)

/** FR-INV-02: chart ranges, shown as 1H / 1D / 1W (core-contract's PRICE_HISTORY_RANGES). */
enum class PriceRange(val interval: String, val limit: Int, val stepMs: Long) {
    HOUR("1m", 60, 60_000),
    DAY("15m", 96, 900_000),
    WEEK("2h", 84, 7_200_000),
}

/** One candle (FR-INV-02): open time (epoch ms), OHLC and turnover in cents of USDT, truncated. */
data class PriceCandle(val t: Long, val open: Money, val high: Money, val low: Money, val close: Money, val quoteVolume: Money)

data class PriceHistory(val symbol: String, val range: PriceRange, val candles: List<PriceCandle>)

/** A market's last 24 hours (Binance /ticker/24hr): cents of USDT; [volume] in whole base units. */
data class PriceStats(
    val symbol: String,
    val open: Money,
    val high: Money,
    val low: Money,
    val last: Money,
    val volume: Long,
    val quoteVolume: Money,
)

/**
 * [nowMillis] set = the fake backend's clock is frozen there (tests, golden, benchmarks);
 * null = it follows the device clock (the app). Mirrors core-contract's DatasetConfig.
 */
data class DatasetConfig(
    val seed: Int,
    val transactionCount: Int,
    val nowMillis: EpochMillis?,
    /** Extra server seed rows (tests, demos); validated like ingest input. */
    val extraTransactions: List<Transaction> = emptyList(),
) {
    companion object {
        /** FR-FAKE-01, frozen at 2026-10-01T12:00:00Z. Same as DEFAULT_DATASET. */
        val DEFAULT = DatasetConfig(seed = 42, transactionCount = 200, nowMillis = 1_790_856_000_000L)

        /** Same data on the device clock: what the app uses. Same as LIVE_DATASET. */
        val LIVE = DatasetConfig(seed = 42, transactionCount = 200, nowMillis = null)
    }
}

/** FR-DEV-02. Mirrors core-contract's NetworkMode. */
enum class NetworkMode { NORMAL, SLOW, ALWAYS_FAIL, TIMEOUT, OFFLINE }

/** FR-DEV-02/03, FR-FAKE-04. Mirrors core-contract's NetworkSimulation. */
data class NetworkSimulation(
    val mode: NetworkMode,
    val failureRatePercent: Int,
    val normalLatencyMs: Int = 0,
    /** Client-side read timeout (NFR-REL-01, ADR-0007). Same default as READ_TIMEOUT_MS. */
    val readTimeoutMs: Int = 10_000,
    val seed: Int = 1,
    /** Client-side transfer timeout (FR-TRF-09, ADR-0014). Same default as TRANSFER_TIMEOUT_MS. */
    val writeTimeoutMs: Int = TransferPolicy.TIMEOUT_MS.toInt(),
    /** FR-DEV, ADR-0015 §4: the payment method declines every top-up (FAILED, PAYMENT_DECLINED). */
    val declineTopUps: Boolean = false,
    /** ADR-0015 §4: a fixed top-up processing time, 0–60000, instead of the seeded draw (null). */
    val topUpProcessingMs: Int? = null,
) {
    companion object {
        val NORMAL = NetworkSimulation(NetworkMode.NORMAL, failureRatePercent = 0)
    }
}

// ── Auth & App Lock (F1, F2; ADR-0010) ───────────────────────────────────

/** FR-AUTH-03. */
enum class PinRejectReason { NOT_DIGITS, WRONG_LENGTH, TOO_SIMPLE }

data class PinCheck(val reason: PinRejectReason?) {
    val ok: Boolean get() = reason == null
}

/** FR-LOCK-04. */
enum class UnlockOutcome { UNLOCKED, WRONG_PIN, LOCKED_OUT }

data class UnlockResult(val outcome: UnlockOutcome, val attemptsLeft: Int, val lockedUntil: EpochMillis? = null)

data class AuthState(
    val pinSet: Boolean,
    val failedAttempts: Int,
    val lockedUntil: EpochMillis? = null,
    /** FR-AUTH-02: the phone verified by OTP on this install (E.164). */
    val phone: String? = null,
)

// ── Biometrics (FR-AUTH-04; ADR-0012) ────────────────────────────────────

enum class BiometricKind { FINGERPRINT, FACE, IRIS, OTHER }

/** Only strong (Class 3) biometrics count. */
enum class BiometricUnavailableReason { NO_HARDWARE, NOT_ENROLLED, NOT_STRONG, TEMPORARILY_UNAVAILABLE }

data class BiometricStatus(
    val available: Boolean,
    val reason: BiometricUnavailableReason?,
    val kind: BiometricKind?,
    val enabled: Boolean,
)

data class BiometricPromptText(val title: String, val subtitle: String?, val cancel: String)

enum class BiometricEnableOutcome { ENABLED, WRONG_PIN, PIN_LOCKED_OUT, CANCELLED, BIOMETRIC_LOCKED_OUT, NOT_AVAILABLE, UNAVAILABLE }

data class BiometricEnableResult(val outcome: BiometricEnableOutcome, val attemptsLeft: Int? = null, val lockedUntil: EpochMillis? = null)

enum class BiometricUnlockOutcome { UNLOCKED, CANCELLED, BIOMETRIC_LOCKED_OUT, KEY_INVALIDATED, FAILED, UNAVAILABLE }

data class BiometricUnlockResult(val outcome: BiometricUnlockOutcome, val pinLockedOut: Boolean)

// ── Phone + OTP onboarding (FR-AUTH-01/02; ADR-0013) ─────────────────────

enum class PhoneRejectReason { NOT_DIGITS, NOT_MOBILE, TOO_SHORT, TOO_LONG }

data class PhoneCheck(val e164: String?, val reason: PhoneRejectReason?) {
    val ok: Boolean get() = e164 != null
}

enum class OtpSendOutcome { SENT, TOO_SOON }

data class OtpSendResult(val outcome: OtpSendOutcome, val resendAt: EpochMillis)

enum class OtpVerifyOutcome { VERIFIED, WRONG_CODE, COOLDOWN, EXPIRED, NO_CODE }

data class OtpVerifyResult(val outcome: OtpVerifyOutcome, val attemptsLeft: Int? = null, val retryAt: EpochMillis? = null)

// ── P2P transfer (F5, FR-TRF-01..11; ADR-0014) ──────────────────────────

/** searchContacts. Mirrors core-contract's ContactSearch (the name is taken by data.ContactSearch). */
data class ContactSearchResult(val recent: List<Contact>, val contacts: List<Contact>, val phoneLookup: PhoneLookup?)

data class TransferDraft(
    val recipient: Contact,
    val balance: Money,
    val dailyRemaining: Money,
    val minAmount: Money,
    val maxAmount: Money,
)

data class TransferReview(
    /** The attempt's id: its idempotency key. */
    val id: String,
    val idempotencyKey: String,
    val recipient: Contact,
    val amount: Money,
    val fee: Money,
    val note: String?,
    val balanceAfter: Money,
)

enum class TransferAuthMethod { BIOMETRIC, PIN }

data class TransferAuth(val method: TransferAuthMethod, val pin: String? = null, val prompt: BiometricPromptText? = null)

enum class TransferAuthOutcome { OK, NOT_REQUIRED, CANCELLED, WRONG_PIN, PIN_LOCKED_OUT, BIOMETRIC_LOCKED_OUT, KEY_INVALIDATED, FAILED, UNAVAILABLE }

/** Mirrors core-contract's TransferResult; see its comments for which fields each state sets. */
data class TransferResult(
    val id: String,
    val state: TransferState,
    val auth: TransferAuthOutcome,
    val transaction: Transaction? = null,
    val failureReason: ErrorCode? = null,
    val retryable: Boolean? = null,
    val attemptsLeft: Int? = null,
    val lockedUntil: EpochMillis? = null,
    val balance: Money? = null,
) {
    /** [balance] unwrapped for Swift: a nullable value class is exported as an opaque `id`. */
    val balanceMinor: Long? get() = balance?.minor
}

// ── Top-up (F6, FR-TOP-01..03; ADR-0015) ────────────────────────────────

/** FR-TOP-02: the mocked payment methods. Mirrors core-contract's TopUpMethod. */
enum class TopUpMethod { BANK_TRANSFER, CARD }

/** reviewTopUp: what the user confirms. confirmTransfer(id) sends it, with no auth. Mirrors TopUpReview. */
data class TopUpReview(
    /** The attempt's id: its idempotency key. */
    val id: String,
    val idempotencyKey: String,
    val method: TopUpMethod,
    val amount: Money,
    val fee: Money,
    val balanceAfter: Money,
)

// ── QR Pay & My QR (F7, F8, FR-QR-01..05; ADR-0016) ─────────────────────

/** Mirrors core-contract's QrKind. */
enum class QrKind { MERCHANT, USER }

/** Mirrors core-contract's QrRejectReason. */
enum class QrRejectReason { TOO_LONG, MALFORMED, UNSUPPORTED_VERSION, UNKNOWN_KIND }

/** parseQr: what a code says, IDs only. Mirrors core-contract's QrCode. */
data class QrCode(
    val reason: QrRejectReason? = null,
    val kind: QrKind? = null,
    val merchantId: String? = null,
    val requestId: String? = null,
    val userId: String? = null,
) {
    val ok: Boolean get() = reason == null
}

/** startQrPayment. Mirrors core-contract's QrPaymentDraft. */
data class QrPaymentDraft(
    val merchant: Counterparty,
    val requestId: String?,
    /** Dynamic code only: the request's amount, locked. */
    val amount: Money?,
    val expiresAt: EpochMillis?,
    val balance: Money,
    val dailyRemaining: Money,
    val minAmount: Money,
    val maxAmount: Money,
) {
    /** [amount] unwrapped for Swift: a nullable value class is exported as an opaque `id`. */
    val amountMinor: Long? get() = amount?.minor
}

/** reviewQrPayment. Mirrors core-contract's QrPaymentReview. */
data class QrPaymentReview(
    val id: String,
    val idempotencyKey: String,
    val merchant: Counterparty,
    val requestId: String?,
    val amount: Money,
    val fee: Money,
    val balanceAfter: Money,
)

// ── Notifications (F9, FR-NOTIF-01..03; ADR-0017) ───────────────────────

/**
 * MONEY_RECEIVED: an incoming transfer (FR-NOTIF-01). TRANSACTION_SETTLED: a transfer, top-up or QR
 * payment this install saw PENDING settled SUCCESS or FAILED (FR-NOTIF-02).
 */
enum class NotificationKind { MONEY_RECEIVED, TRANSACTION_SETTLED }

/** One in-app notification. The words are the app's. Mirrors core-contract's AppNotification. */
data class AppNotification(
    /** The server event's id (`evt-<n>`): unique, so an event delivered twice is one notification. */
    val id: String,
    val kind: NotificationKind,
    /** The transaction as the event left it (TRANSACTION_SETTLED: SUCCESS or FAILED). */
    val transaction: Transaction,
    /** When the server logged the event. */
    val createdAt: EpochMillis,
    val read: Boolean,
) {
    companion object {
        /** FR-NOTIF-03: how many the replica keeps; older ones are dropped. */
        const val KEPT = 50
    }
}

/** getNotifications (FR-NOTIF-03): from the replica, so it works offline. [items]: newest first. */
data class NotificationList(val items: List<AppNotification>, val unreadCount: Int)
