package com.pocketly.shared.bridge

import com.pocketly.shared.bridge.di.coreModule
import com.pocketly.shared.data.CacheStore
import com.pocketly.shared.data.FakeBackendControls
import com.pocketly.shared.data.TimeZoneHolder
import com.pocketly.shared.data.TransactionIngestor
import com.pocketly.shared.data.UserTimeZone
import com.pocketly.shared.data.WalletApi
import com.pocketly.shared.data.currentTimeMillis
import com.pocketly.shared.data.db.DatabaseDrivers
import com.pocketly.shared.data.fake.FakeWalletApi
import com.pocketly.shared.domain.AmountCheck
import com.pocketly.shared.domain.AppNotification
import com.pocketly.shared.domain.AuthState
import com.pocketly.shared.domain.BiometricEnableResult
import com.pocketly.shared.domain.BiometricPromptText
import com.pocketly.shared.domain.BiometricStatus
import com.pocketly.shared.domain.BiometricUnlockResult
import com.pocketly.shared.domain.ContactSearchResult
import com.pocketly.shared.domain.CoreException
import com.pocketly.shared.domain.DatasetConfig
import com.pocketly.shared.domain.ErrorCode
import com.pocketly.shared.domain.IngestResult
import com.pocketly.shared.domain.Money
import com.pocketly.shared.domain.MoneyFormatter
import com.pocketly.shared.domain.MoneyParseResult
import com.pocketly.shared.domain.NetworkMode
import com.pocketly.shared.domain.NetworkSimulation
import com.pocketly.shared.domain.NotificationList
import com.pocketly.shared.domain.OtpSendResult
import com.pocketly.shared.domain.OtpVerifyOutcome
import com.pocketly.shared.domain.OtpVerifyResult
import com.pocketly.shared.domain.PhoneCheck
import com.pocketly.shared.domain.PinCheck
import com.pocketly.shared.domain.PriceBatch
import com.pocketly.shared.domain.PriceHistory
import com.pocketly.shared.domain.PriceRange
import com.pocketly.shared.domain.PriceSource
import com.pocketly.shared.domain.PriceStats
import com.pocketly.shared.domain.SpendingCalculator
import com.pocketly.shared.domain.SpendingSummary
import com.pocketly.shared.domain.StaleInfo
import com.pocketly.shared.domain.Transaction
import com.pocketly.shared.domain.TransactionPage
import com.pocketly.shared.domain.QrCode
import com.pocketly.shared.domain.QrPaymentDraft
import com.pocketly.shared.domain.QrPaymentReview
import com.pocketly.shared.domain.QrPolicy
import com.pocketly.shared.domain.TopUpMethod
import com.pocketly.shared.domain.TopUpPolicy
import com.pocketly.shared.domain.TopUpReview
import com.pocketly.shared.domain.TransferAuth
import com.pocketly.shared.domain.TransferDraft
import com.pocketly.shared.domain.TransferResult
import com.pocketly.shared.domain.TransferReview
import com.pocketly.shared.domain.TxFilter
import com.pocketly.shared.domain.UnlockResult
import com.pocketly.shared.domain.Wallet
import com.pocketly.shared.security.BiometricAuthenticator
import com.pocketly.shared.security.BiometricSigner
import com.pocketly.shared.security.InstallMarker
import com.pocketly.shared.security.NoBiometricSigner
import com.pocketly.shared.security.PhonePolicy
import com.pocketly.shared.security.PinAuthenticator
import com.pocketly.shared.security.PinCrypto
import com.pocketly.shared.security.PinPolicy
import com.pocketly.shared.security.SecureStore
import com.pocketly.shared.security.platformPinCrypto
import com.pocketly.shared.sync.EventSync
import com.pocketly.shared.sync.FeedConfig
import com.pocketly.shared.sync.PriceEndpoints
import com.pocketly.shared.sync.PriceEnv
import com.pocketly.shared.sync.PriceFeedLimits
import com.pocketly.shared.sync.PriceHub
import com.pocketly.shared.sync.PriceTransport
import com.pocketly.shared.sync.LedgerSync
import com.pocketly.shared.sync.PaymentFlow
import com.pocketly.shared.sync.generateMessages
import com.pocketly.shared.sync.liveFeed
import com.pocketly.shared.sync.parseKlines
import com.pocketly.shared.sync.parseStats
import com.pocketly.shared.sync.platformPriceTransport
import com.pocketly.shared.sync.simulatedFeed
import com.pocketly.shared.sync.simulatedHistory
import com.pocketly.shared.sync.simulatedStats
import com.pocketly.shared.sync.snapshotUrl
import com.pocketly.shared.sync.streamUrl
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.koin.dsl.koinApplication
import kotlin.concurrent.Volatile
import kotlin.time.TimeSource

/**
 * The facade both native adapters call:
 *  - Android: packages/core-kmp/android/.../HybridPocketlyCore.kt
 *  - iOS:     packages/core-kmp/ios/HybridPocketlyCore.swift
 *
 * It speaks domain types; the adapters only map them to and from Nitro structs.
 * Counterpart of packages/core-js/src/jsCore.ts.
 */
class PocketlyCore internal constructor(
    private val api: WalletApi,
    private val backend: FakeWalletApi,
    private val cache: CacheStore,
    private val timeZone: TimeZoneHolder,
    initialDataset: DatasetConfig,
    /** All database work runs here (one thread: SQLDelight drivers aren't shared). Tests inject a test dispatcher. */
    private val db: CoroutineDispatcher,
    /** Builds the PIN logic (ADR-0010) around this core's install marker (the replica's cache_meta). */
    pin: (InstallMarker) -> PinAuthenticator,
    /** Builds biometric unlock (ADR-0012) on top of the PIN logic. */
    biometric: (PinAuthenticator) -> BiometricAuthenticator,
    /** Secure random for idempotency keys (ADR-0014). */
    randomBytes: (Int) -> ByteArray,
    /** Device clock, for the app's own pending transfer rows. */
    clock: () -> Long,
) {
    private val streamScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val ledgerSync = LedgerSync(api, cache)

    /** Databases open lazily, off the caller's thread; every data call awaits this first. */
    private val ready = streamScope.async(db) { backend.open(initialDataset) }

    private val pin = pin(object : InstallMarker {
        override suspend fun get(): String? = onDb { cache.installId() }
        override suspend fun set(id: String) {
            onDb { cache.setInstallId(id) }
        }
    })

    private val biometric = biometric(this.pin)

    private val payments = PaymentFlow(api, cache, this.pin, this.biometric, ::fetchWallet, randomBytes, clock)

    private val events = EventSync(api, cache, payments::applySettled)

    init {
        // ADR-0017 §2: catch up after each "new events" signal (failures wait for the next one). Nothing at start:
        // the first history refresh (Home's first load) catches up, so startup reads the log once.
        // Undispatched, so the signal subscription exists before this constructor returns.
        streamScope.launch(start = CoroutineStart.UNDISPATCHED) { api.incomingEvents().collect { catchUpQuietly() } }
    }

    @Volatile
    internal var computeMs = 0.0

    @Volatile
    internal var storageMs = 0.0

    private val controls: FakeBackendControls get() = backend

    // ── Data (ADR-0009: fake server DB + the app's local replica) ──────────

    @Throws(CoreException::class, CancellationException::class)
    suspend fun resetData(config: DatasetConfig) = boundary {
        onDb {
            controls.reset(config)
            payments.reset()
            cache.clear()
            try {
                ledgerSync.sync()
                fetchWallet()
            } catch (e: CoreException) {
                if (e.code !in STALEABLE) throw e // offline reset: replica stays empty
            }
        }
    }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun getWallet(): Wallet = boundary {
        onDb {
            try {
                fetchWallet()
            } catch (e: CoreException) {
                val cached = if (e.code in STALEABLE) cache.getWallet() else null
                cached?.let { (wallet, cachedAt) -> wallet.copy(stale = StaleInfo(e.code, cachedAt)) } ?: throw e
            }
        }
    }

    /** From the server into the replica, unless the replica was cleared meanwhile (logout). */
    private suspend fun fetchWallet(): Wallet {
        val generation = cache.generation
        return api.getWallet().also { if (cache.generation == generation) cache.upsertWallet(it, currentTimeMillis()) }
    }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun getTransactions(cursor: String?, limit: Int, filter: TxFilter?): TransactionPage {
        return boundary {
            if (limit !in 1..MAX_PAGE_SIZE) {
                throw CoreException(ErrorCode.INVALID_ARGUMENT, "limit must be 1..$MAX_PAGE_SIZE, got $limit")
            }
            return onDb {
                var stale: StaleInfo? = null
                if (cursor == null) {
                    try {
                        // The first page is a refresh: the event log first, so a settlement there notifies before
                        // the change feed brings its row (ADR-0017 §2).
                        val generation = cache.generation
                        events.catchUp()
                        ledgerSync.sync(generation)
                    } catch (e: CoreException) {
                        val cachedAt = if (e.code in STALEABLE) cache.lastSyncedAt() else null
                        stale = StaleInfo(e.code, cachedAt ?: throw e)
                    }
                }
                cache.page(cursor, limit, filter).copy(stale = stale)
            }
        }
    }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun getTransaction(id: String): Transaction = boundary { onDb { cache.get(id) ?: api.getTransaction(id) } }

    // ── Developer menu / fake backend controls (F11) ──────────────────────

    /** FR-DEV-02/03. resetData leaves it alone. */
    @Throws(CoreException::class)
    fun setNetworkSimulation(simulation: NetworkSimulation) {
        boundary {
            controls.networkSimulation = simulation
            prices.networkChanged()
        }
    }

    fun getNetworkSimulation(): NetworkSimulation = controls.networkSimulation

    /** FR-DEV-04. */
    @Throws(CoreException::class, CancellationException::class)
    suspend fun simulateIncomingTransfer(): Transaction = boundary { onDb { controls.simulateIncomingTransfer() } }

    // ── Time (ADR-0006) ───────────────────────────────────────────────────

    /** IANA zone for the daily-limit day and month/day boundaries. Default "UTC". */
    @Throws(CoreException::class)
    fun setTimeZone(zoneId: String) {
        boundary {
            if (zoneId != timeZone.current.zoneId) timeZone.current = UserTimeZone(zoneId)
        }
    }

    // ── CPU-heavy work (BM-03, BM-04): compute and storage timed separately ─

    @Throws(CoreException::class, CancellationException::class)
    suspend fun computeSpendingSummary(month: String): SpendingSummary = boundary {
        onDb {
            val mark = TimeSource.Monotonic.markNow()
            val transactions = cache.all()
            val walletBalance = cache.getWallet()?.first?.balance ?: Money.ZERO
            storageMs = mark.elapsedNow().inWholeNanoseconds / 1_000_000.0
            timed { SpendingCalculator.compute(month, timeZone.current.month(month), transactions, walletBalance) }
        }
    }

    /** BM-04 (CoreProbe, perf builds only): parse, validate, write to the replica; timed in parts. */
    internal suspend fun ingestTransactions(json: String): IngestResult = onDb {
        val parsed = timed { TransactionIngestor.parseAndValidate(json) }
        val mark = TimeSource.Monotonic.markNow()
        val inserted = cache.insertIfAbsentMany(parsed.valid)
        storageMs = mark.elapsedNow().inWholeNanoseconds / 1_000_000.0
        IngestResult(inserted, parsed.rejected, parsed.valid.size - inserted, parsed.errors)
    }

    // ── Auth & App Lock (F1, F2; ADR-0010) ────────────────────────────────

    /** FR-AUTH-03. */
    fun checkPin(pin: String): PinCheck = PinPolicy.check(pin)

    @Throws(CoreException::class, CancellationException::class)
    suspend fun setPin(pin: String) = boundary { this.pin.setPin(pin) }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun verifyPin(pin: String): UnlockResult = boundary { this.pin.verifyPin(pin) }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun getAuthState(): AuthState = boundary { pin.getAuthState() }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun resetAuth() = boundary { biometric.reset() }

    /** NFR-SEC-05. The replica first: if the secrets then fail to go, none of the history is left. */
    @Throws(CoreException::class, CancellationException::class)
    suspend fun logout() {
        boundary {
            onDb {
                payments.reset()
                cache.clear()
            }
            biometric.reset()
        }
    }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun getAutoLockTimeout(): Long = boundary { pin.getAutoLockTimeout() }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun setAutoLockTimeout(ms: Long) = boundary { pin.setAutoLockTimeout(ms) }

    // ── Phone + OTP onboarding (FR-AUTH-01/02; ADR-0013) ───────────────────

    /** FR-AUTH-01: an Indonesian mobile number as typed (a leading 0 is allowed and dropped). */
    fun checkPhone(nationalNumber: String): PhoneCheck = PhonePolicy.check(nationalNumber)

    @Throws(CoreException::class, CancellationException::class)
    suspend fun requestOtp(phone: String): OtpSendResult {
        return boundary {
            if (!PhonePolicy.isValidE164(phone)) throw CoreException(ErrorCode.INVALID_ARGUMENT, "not a valid +62 mobile number")
            return onDb { api.requestOtp(phone) }
        }
    }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun verifyOtp(phone: String, code: String): OtpVerifyResult {
        return boundary {
            if (!PhonePolicy.isValidE164(phone)) throw CoreException(ErrorCode.INVALID_ARGUMENT, "not a valid +62 mobile number")
            if (!PhonePolicy.isOtpCode(code)) throw CoreException(ErrorCode.INVALID_ARGUMENT, "the code has ${PhonePolicy.OTP_LENGTH} digits")
            val answer = onDb { api.verifyOtp(phone, code) }
            if (answer.result.outcome == OtpVerifyOutcome.VERIFIED && answer.sessionToken != null) {
                this.pin.rememberVerifiedPhone(phone, answer.sessionToken, answer.userId)
            }
            return answer.result
        }
    }

    // ── Biometrics (FR-AUTH-04; ADR-0012) ──────────────────────────────────

    @Throws(CoreException::class, CancellationException::class)
    suspend fun getBiometricStatus(): BiometricStatus = boundary { biometric.status() }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun enableBiometrics(pin: String, prompt: BiometricPromptText): BiometricEnableResult = boundary { biometric.enable(pin, prompt) }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun disableBiometrics() = boundary { biometric.disable() }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun unlockWithBiometrics(prompt: BiometricPromptText): BiometricUnlockResult = boundary { biometric.unlock(prompt) }

    // ── P2P transfer (F5, FR-TRF-01..11; ADR-0014) ─────────────────────────
    // On the database thread like everything that touches the replica; the waits (server,
    // biometric prompt, PIN hashing) suspend and don't hold it.

    @Throws(CoreException::class, CancellationException::class)
    suspend fun searchContacts(query: String): ContactSearchResult = boundary { onDb { payments.searchContacts(query) } }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun startTransfer(recipientId: String): TransferDraft = boundary { onDb { payments.startTransfer(recipientId) } }

    /** FR-TRF-02, synchronous: reads only the draft in memory. */
    @Throws(CoreException::class)
    fun checkTransferAmount(text: String): AmountCheck = boundary { payments.checkTransferAmount(text) }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun reviewTransfer(amount: Money, note: String?): TransferReview = boundary { onDb { payments.reviewTransfer(amount, note) } }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun confirmTransfer(id: String, auth: TransferAuth?): TransferResult = boundary { onDb { payments.confirmTransfer(id, auth) } }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun getTransferStatus(id: String): TransferResult = boundary { onDb { payments.getTransferStatus(id) } }

    // ── Top-up (F6, FR-TOP-01..03; ADR-0015) ───────────────────────────────
    // checkTopUpAmount → reviewTopUp → confirmTransfer(id, auth = null) → getTransferStatus(id).

    /** FR-TOP-01, synchronous, needs no draft and no server. */
    @Throws(CoreException::class)
    fun checkTopUpAmount(text: String): AmountCheck = boundary { TopUpPolicy.checkAmount(text) }

    /** FR-TOP-01/02: fresh wallet (offline: NETWORK_*), then the attempt and its key. */
    @Throws(CoreException::class, CancellationException::class)
    suspend fun reviewTopUp(amount: Money, method: TopUpMethod): TopUpReview = boundary { onDb { payments.reviewTopUp(amount, method) } }

    // ── QR Pay & My QR (F7, F8, FR-QR-01..05; ADR-0016) ────────────────────
    // parseQr → MERCHANT: startQrPayment → (static) checkTransferAmount → reviewQrPayment →
    // confirmTransfer(id, auth) → getTransferStatus. USER: startTransfer(userId).

    /** FR-QR-02, synchronous, no server, never throws. */
    fun parseQr(text: String): QrCode = QrPolicy.parse(text)

    @Throws(CoreException::class, CancellationException::class)
    suspend fun startQrPayment(merchantId: String, requestId: String?): QrPaymentDraft = boundary { onDb { payments.startQrPayment(merchantId, requestId) } }

    @Throws(CoreException::class, CancellationException::class)
    suspend fun reviewQrPayment(amount: Money): QrPaymentReview = boundary { onDb { payments.reviewQrPayment(amount) } }

    /** F8: this account's code; the user id comes from the server once (ADR-0016 §6). */
    @Throws(CoreException::class, CancellationException::class)
    suspend fun getMyQr(): String = boundary { QrPolicy.userPayload(pin.myUserId { phone -> onDb { api.getAccountUserId(phone) } }) }

    /** Tests only: the PIN and session store (an old install's session, ADR-0016 §6). */
    internal fun pinForTests(): PinAuthenticator = pin

    /** Tests only: moves the fake server's frozen clock forward (held transfers and top-ups settle by it). */
    internal fun advanceServerClock(ms: Long) = backend.advanceClock(ms)

    /** Tests only: [log] is told the name of each read the client makes (getWallet, getChanges, getEvents). */
    internal fun onServerCallForTests(log: (String) -> Unit) {
        backend.onCall = log
    }

    /** FR-TRF-10, developer menu. */
    @Throws(CoreException::class, CancellationException::class)
    suspend fun setDailyLimit(minor: Money) = boundary { onDb { controls.setDailyLimit(minor) } }

    // ── Notifications (F9, FR-NOTIF-01..03; ADR-0017) ──────────────────────

    /**
     * FR-NOTIF-01/02: [onNew] gets the notifications each catch-up added, newest first, while subscribed.
     * Cancelling stops delivery, not the catching up.
     */
    fun subscribeNotifications(onNew: (List<AppNotification>) -> Unit): Cancellable {
        // Undispatched: subscribed before this returns, so nothing added after it is missed.
        val job = streamScope.launch(start = CoroutineStart.UNDISPATCHED) { events.added.collect { onNew(it) } }
        return Cancellable { job.cancel() }
    }

    /** FR-NOTIF-03: from the replica, never the server. */
    @Throws(CoreException::class, CancellationException::class)
    suspend fun getNotifications(): NotificationList = boundary {
        onDb {
            NotificationList(cache.notifications(AppNotification.KEPT), cache.unreadCount())
        }
    }

    /** FR-NOTIF-03: every notification read; the badge clears. */
    @Throws(CoreException::class, CancellationException::class)
    suspend fun markNotificationsRead() = boundary { onDb { cache.markNotificationsRead() } }

    // ── Tiny synchronous calls (BM-06) ────────────────────────────────────

    fun formatMoney(minor: Long): String = MoneyFormatter.format(Money(minor))

    /** BM-06 batched (CoreProbe, perf builds only). */
    internal fun formatMoneyBatch(minors: LongArray): List<String> {
        storageMs = 0.0
        return timed { List(minors.size) { MoneyFormatter.format(Money(minors[it])) } }
    }

    fun parseMoney(input: String): MoneyParseResult = MoneyFormatter.parse(input)

    // ── Invest (F10, FR-INV-01..04, NFR-ARCH-04; ADR-0018, ADR-0019) ──────

    /** Open price feeds; the developer menu reaches them through this. */
    private val prices = PriceHub()
    private val priceEnv = object : PriceEnv {
        override fun networkMode(): NetworkMode = controls.networkSimulation.mode
    }

    /** The exchange's socket and HTTP; tests replace it. */
    internal var priceTransportOverride: PriceTransport? = null
    private val priceTransport: PriceTransport get() = priceTransportOverride ?: platformPriceTransport()

    /**
     * BM-05 (ADR-0020), set only through [CoreProbe] in perf builds: a feed generated ahead for the
     * next subscription with the same config (prepareStream), and where LIVE connects
     * (usePriceServer). Release never changes them: no staged feed, Binance's hosts.
     */
    @Volatile
    private var stagedPriceFeed: Pair<FeedConfig, List<String>>? = null

    @Volatile
    private var priceEndpoints: PriceEndpoints = PriceEndpoints.BINANCE

    /**
     * Live prices (core-contract's subscribePrices). Validates now (CoreException(INVALID_ARGUMENT));
     * ADR-0019 §6: every message is parsed and every window cut on [streamScope]
     * (Dispatchers.Default), off the JS thread; [onBatch] is called once per batch.
     */
    @Throws(CoreException::class)
    fun subscribePrices(
        symbols: List<String>,
        source: PriceSource?,
        ticksPerSymbolPerSecond: Int?,
        batchIntervalMs: Int?,
        durationMs: Int?,
        seed: Int?,
        onBatch: (PriceBatch) -> Unit,
    ): Cancellable {
        return boundary {
            val config = FeedConfig.of(symbols, source, ticksPerSymbolPerSecond, batchIntervalMs, durationMs, seed)
            val prepared = stagedPriceFeed?.takeIf { it.first == config }?.second
            if (prepared != null) stagedPriceFeed = null
            val endpoints = priceEndpoints
            val feed = when (config.source) {
                PriceSource.LIVE -> liveFeed(
                    config, priceEnv, priceTransport, streamScope,
                    url = streamUrl(config, endpoints), snapshotUrl = snapshotUrl(config, endpoints), onBatch = onBatch,
                )
                PriceSource.SIMULATED -> simulatedFeed(config, priceEnv, streamScope, prepared = prepared, onBatch = onBatch)
            }
            val remove = prices.add(feed)
            return Cancellable { remove() }
        }
    }

    /** Flow form of [subscribePrices] for Kotlin callers; completes after a finite feed's final batch. */
    @Throws(CoreException::class)
    fun priceBatches(
        symbols: List<String>,
        source: PriceSource?,
        ticksPerSymbolPerSecond: Int?,
        batchIntervalMs: Int?,
        durationMs: Int?,
        seed: Int?,
    ): Flow<PriceBatch> {
        return boundary {
            FeedConfig.of(symbols, source, ticksPerSymbolPerSecond, batchIntervalMs, durationMs, seed) // INVALID_ARGUMENT now, not on collect
            return callbackFlow {
                val sub = subscribePrices(symbols, source, ticksPerSymbolPerSecond, batchIntervalMs, durationMs, seed) {
                    trySend(it)
                    if (it.final) channel.close()
                }
                awaitClose { sub.cancel() }
            }
        }
    }

    /**
     * FR-INV-02: close prices for one market over a range, oldest first. LIVE reads Binance's
     * klines; SIMULATED (the default) generates them from the market and the backend clock. The
     * developer menu's OFFLINE and ALWAYS_FAIL apply to both (ADR-0019 §5, §7).
     */
    @Throws(CoreException::class, CancellationException::class)
    suspend fun getPriceHistory(symbol: String, range: PriceRange, source: PriceSource?): PriceHistory {
        return boundary {
            val market = PriceFeedLimits.market(symbol)
            checkPriceNetwork()
            if ((source ?: PriceSource.SIMULATED) == PriceSource.SIMULATED) {
                return PriceHistory(symbol, range, simulatedHistory(market, range, backend.now()))
            }
            return withContext(Dispatchers.Default) {
                val text = priceTransport.get(
                    "${priceEndpoints.rest}/api/v3/klines?symbol=${market.symbol}&interval=${range.interval}&limit=${range.limit}",
                )
                PriceHistory(symbol, range, parseKlines(text))
            }
        }
    }

    /**
     * The last 24 hours of each market, in the order asked (core-contract's getPriceStats). LIVE: one
     * Binance /ticker/24hr call; SIMULATED (the default): the simulated DAY history, summed up.
     */
    @Throws(CoreException::class, CancellationException::class)
    suspend fun getPriceStats(symbols: List<String>, source: PriceSource?): List<PriceStats> {
        return boundary {
            val markets = FeedConfig.of(symbols).markets
            checkPriceNetwork()
            if ((source ?: PriceSource.SIMULATED) == PriceSource.SIMULATED) return markets.map { simulatedStats(it, backend.now()) }
            return withContext(Dispatchers.Default) {
                val list = markets.joinToString("%2C", "%5B", "%5D") { "%22${it.symbol}%22" }
                parseStats(priceTransport.get("${priceEndpoints.rest}/api/v3/ticker/24hr?symbols=$list"), markets)
            }
        }
    }

    /** ADR-0019 §5: the developer menu's down modes apply to price requests from both sources. */
    private fun checkPriceNetwork() {
        when (controls.networkSimulation.mode) {
            NetworkMode.OFFLINE -> throw CoreException(ErrorCode.NETWORK_UNAVAILABLE, "offline (developer menu)")
            NetworkMode.ALWAYS_FAIL -> throw CoreException(ErrorCode.SERVER_ERROR, "always fail (developer menu)")
            else -> Unit
        }
    }

    /** Developer menu (F11): closes every price connection once, so it reconnects (FR-INV-03). */
    fun dropPriceConnection() = prices.drop()

    /** BenchCore.prepareStream through [CoreProbe] (ADR-0018 §5, ADR-0020 §2): SIMULATED with durationMs. */
    @Throws(CoreException::class)
    internal fun stagePriceFeed(symbols: List<String>, ticksPerSymbolPerSecond: Int?, batchIntervalMs: Int?, durationMs: Int?, seed: Int?) {
        boundary {
            val config = FeedConfig.of(symbols, PriceSource.SIMULATED, ticksPerSymbolPerSecond, batchIntervalMs, durationMs, seed)
            stagedPriceFeed = config to generateMessages(config)
        }
    }

    /** BenchCore.usePriceServer through [CoreProbe] (ADR-0020 §4): localhost ws:// and http:// only. */
    @Throws(CoreException::class)
    internal fun usePriceServer(streamUrl: String, restUrl: String) {
        boundary {
            priceEndpoints = PriceEndpoints.benchServer(streamUrl, restUrl)
        }
    }

    // ── Internals ──────────────────────────────────────────────────────────

    private suspend fun catchUpQuietly() {
        try {
            onDb { events.catchUp() }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // Offline or failing: the next signal, start or refresh catches up.
        }
    }

    private suspend fun <T> onDb(block: suspend () -> T): T = withContext(db) {
        ready.await()
        block()
    }

    private inline fun <T> timed(work: () -> T): T {
        val mark = TimeSource.Monotonic.markNow()
        try {
            return work()
        } finally {
            computeMs = mark.elapsedNow().inWholeNanoseconds / 1_000_000.0
        }
    }

    companion object {
        const val MAX_PAGE_SIZE = 100

        /** Failures where the local replica stands in for the server (ADR-0009). */
        private val STALEABLE = setOf(ErrorCode.NETWORK_UNAVAILABLE, ErrorCode.NETWORK_TIMEOUT, ErrorCode.SERVER_ERROR)

        /**
         * Builds a fully wired core on [drivers] (two databases, ADR-0009) and [secureStore]
         * (ADR-0010). Each call gets its own isolated Koin graph. The server is seeded with
         * [dataset] only if its database is empty. Native adapters pass the platform drivers and
         * store, and [DatasetConfig.LIVE].
         */
        fun create(
            drivers: DatabaseDrivers,
            secureStore: SecureStore,
            dataset: DatasetConfig = DatasetConfig.DEFAULT,
            biometricSigner: BiometricSigner = NoBiometricSigner,
        ): PocketlyCore = create(drivers, dataset, singleThread(), secureStore, biometricSigner = biometricSigner)

        internal fun create(
            drivers: DatabaseDrivers,
            dataset: DatasetConfig,
            db: CoroutineDispatcher,
            secureStore: SecureStore,
            crypto: PinCrypto = platformPinCrypto(),
            clock: () -> Long = ::currentTimeMillis,
            pinIterations: Int = PinPolicy.ITERATIONS,
            biometricSigner: BiometricSigner = NoBiometricSigner,
        ): PocketlyCore {
            // PBKDF2 blocks for hundreds of ms: off the database thread, which other calls share.
            val pin = { marker: InstallMarker -> PinAuthenticator(secureStore, crypto, marker, Dispatchers.Default, clock, pinIterations) }
            val biometric = { auth: PinAuthenticator -> BiometricAuthenticator(auth, biometricSigner, crypto, clock) }
            return koinApplication { modules(coreModule(drivers, dataset, db, pin, biometric, clock, crypto::randomBytes)) }.koin.get()
        }

        @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
        private fun singleThread(): CoroutineDispatcher = Dispatchers.Default.limitedParallelism(1)
    }
}

fun interface Cancellable {
    fun cancel()
}
