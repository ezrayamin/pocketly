package com.margelo.nitro.pocketly.corekmp

import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip
import com.margelo.nitro.NitroModules
import com.margelo.nitro.core.Promise
import com.pocketly.shared.bridge.BridgeConversions
import com.pocketly.shared.bridge.Cancellable
import com.pocketly.shared.bridge.PocketlyCore
import com.pocketly.shared.data.db.AndroidDatabaseDrivers
import com.pocketly.shared.domain.Money
import com.pocketly.shared.security.AndroidBiometricSigner
import com.pocketly.shared.security.AndroidSecureStore

/**
 * Nitro adapter over the KMP facade. No business logic lives here: it only converts
 * arguments (JS Double → exact Long via [BridgeConversions]) and maps domain types to
 * Nitro structs (NitroMappers.kt). That mapping is part of the bridge overhead
 * that BM-03/04/06 measure.
 */
@DoNotStrip
@Keep
class HybridPocketlyCore : HybridPocketlyCoreSpec() {
    companion object {
        /**
         * This process's core, for other Nitro objects that must work on the same instance (the
         * perf-only `PocketlyBench`, packages/core-kmp-bench). Set once the core exists.
         */
        @Volatile
        var current: PocketlyCore? = null
            private set
    }

    private val core: PocketlyCore = PocketlyCore.create(
        AndroidDatabaseDrivers(NitroModules.applicationContext!!),
        AndroidSecureStore(NitroModules.applicationContext!!),
        com.pocketly.shared.domain.DatasetConfig.LIVE,
        AndroidBiometricSigner(NitroModules.applicationContext!!) { NitroModules.applicationContext?.currentActivity },
    ).also { current = it }

    override fun resetData(config: DatasetSeed): Promise<Unit> =
        Promise.async { core.resetData(config.toDomain()) }

    override fun getWallet(): Promise<Wallet> = Promise.async { core.getWallet().toNitro() }

    override fun getTransactions(cursor: String?, limit: Double, filter: TxFilter?): Promise<TransactionPage> =
        Promise.async {
            core.getTransactions(cursor, BridgeConversions.toIntExact(limit, "limit"), filter?.toDomain()).toNitro()
        }

    override fun getTransaction(id: String): Promise<Transaction> =
        Promise.async { core.getTransaction(id).toNitro() }

    override fun setNetworkSimulation(simulation: NetworkSimulation) = core.setNetworkSimulation(simulation.toDomain())

    override fun getNetworkSimulation(): NetworkSimulation = core.getNetworkSimulation().toNitro()

    override fun simulateIncomingTransfer(): Promise<Transaction> =
        Promise.async { core.simulateIncomingTransfer().toNitro() }

    override fun setTimeZone(zoneId: String) = core.setTimeZone(zoneId)

    override fun computeSpendingSummary(month: String): Promise<SpendingSummary> =
        Promise.async { core.computeSpendingSummary(month).toNitro() }

    override fun checkPin(pin: String): PinCheck = core.checkPin(pin).toNitro()

    override fun setPin(pin: String): Promise<Unit> = Promise.async { core.setPin(pin) }

    override fun verifyPin(pin: String): Promise<UnlockResult> = Promise.async { core.verifyPin(pin).toNitro() }

    override fun getAuthState(): Promise<AuthState> = Promise.async { core.getAuthState().toNitro() }

    override fun resetAuth(): Promise<Unit> = Promise.async { core.resetAuth() }

    override fun logout(): Promise<Unit> = Promise.async { core.logout() }

    override fun getAutoLockTimeout(): Promise<Double> = Promise.async { core.getAutoLockTimeout().toDouble() }

    override fun checkPhone(nationalNumber: String): PhoneCheck = core.checkPhone(nationalNumber).toNitro()

    override fun requestOtp(phone: String): Promise<OtpSendResult> = Promise.async { core.requestOtp(phone).toNitro() }

    override fun verifyOtp(phone: String, code: String): Promise<OtpVerifyResult> =
        Promise.async { core.verifyOtp(phone, code).toNitro() }

    override fun getBiometricStatus(): Promise<BiometricStatus> = Promise.async { core.getBiometricStatus().toNitro() }

    override fun enableBiometrics(pin: String, prompt: BiometricPromptText): Promise<BiometricEnableResult> =
        Promise.async { core.enableBiometrics(pin, prompt.toDomain()).toNitro() }

    override fun disableBiometrics(): Promise<Unit> = Promise.async { core.disableBiometrics() }

    override fun unlockWithBiometrics(prompt: BiometricPromptText): Promise<BiometricUnlockResult> =
        Promise.async { core.unlockWithBiometrics(prompt.toDomain()).toNitro() }

    // Converted inside the promise: a bad value rejects (INVALID_ARGUMENT), as in jsCore.
    override fun setAutoLockTimeout(ms: Double): Promise<Unit> =
        Promise.async { core.setAutoLockTimeout(BridgeConversions.toLongExact(ms, "ms")) }

    override fun searchContacts(query: String): Promise<ContactSearch> = Promise.async { core.searchContacts(query).toNitro() }

    override fun startTransfer(recipientId: String): Promise<TransferDraft> =
        Promise.async { core.startTransfer(recipientId).toNitro() }

    override fun checkTransferAmount(text: String): AmountCheck = core.checkTransferAmount(text).toNitro()

    override fun reviewTransfer(amount: Double, note: String?): Promise<TransferReview> =
        Promise.async { core.reviewTransfer(Money(BridgeConversions.toLongExact(amount)), note).toNitro() }

    override fun confirmTransfer(id: String, auth: TransferAuth?): Promise<TransferResult> =
        Promise.async { core.confirmTransfer(id, auth?.toDomain()).toNitro() }

    override fun getTransferStatus(id: String): Promise<TransferResult> = Promise.async { core.getTransferStatus(id).toNitro() }

    override fun setDailyLimit(minor: Double): Promise<Unit> =
        Promise.async { core.setDailyLimit(Money(BridgeConversions.toLongExact(minor, "dailyLimit"))) }

    override fun checkTopUpAmount(text: String): AmountCheck = core.checkTopUpAmount(text).toNitro()

    override fun reviewTopUp(amount: Double, paymentMethod: TopUpMethod): Promise<TopUpReview> =
        Promise.async { core.reviewTopUp(Money(BridgeConversions.toLongExact(amount)), paymentMethod.toDomain()).toNitro() }

    override fun parseQr(text: String): QrCode = core.parseQr(text).toNitro()

    override fun startQrPayment(merchantId: String, requestId: String?): Promise<QrPaymentDraft> =
        Promise.async { core.startQrPayment(merchantId, requestId).toNitro() }

    override fun reviewQrPayment(amount: Double): Promise<QrPaymentReview> =
        Promise.async { core.reviewQrPayment(Money(BridgeConversions.toLongExact(amount))).toNitro() }

    override fun getMyQr(): Promise<String> = Promise.async { core.getMyQr() }

    override fun subscribeNotifications(onNew: (notifications: Array<AppNotification>) -> Unit): HybridSubscriptionSpec {
        val cancellable = core.subscribeNotifications { added -> onNew(Array(added.size) { added[it].toNitro() }) }
        return HybridSubscription(cancellable)
    }

    override fun getNotifications(): Promise<NotificationList> = Promise.async { core.getNotifications().toNitro() }

    override fun markNotificationsRead(): Promise<Unit> = Promise.async { core.markNotificationsRead() }

    override fun formatMoney(minor: Double): String = core.formatMoney(BridgeConversions.toLongExact(minor))

    override fun parseMoney(input: String): MoneyParseResult = core.parseMoney(input).toNitro()

    override fun subscribePrices(
        symbols: Array<String>,
        source: PriceSource,
        ticksPerSymbolPerSecond: Double,
        batchIntervalMs: Double,
        durationMs: Double?,
        seed: Double,
        onBatch: (batch: PriceBatch) -> Unit,
    ): HybridSubscriptionSpec {
        val cancellable = core.subscribePrices(
            symbols.toList(),
            source.toDomain(),
            BridgeConversions.toIntExact(ticksPerSymbolPerSecond, "ticksPerSymbolPerSecond"),
            BridgeConversions.toIntExact(batchIntervalMs, "batchIntervalMs"),
            durationMs?.let { BridgeConversions.toIntExact(it, "durationMs") },
            BridgeConversions.toIntExact(seed, "seed"),
        ) { batch -> onBatch(batch.toNitro()) }
        return HybridSubscription(cancellable)
    }

    override fun getPriceHistory(symbol: String, range: PriceRange, source: PriceSource): Promise<PriceHistory> =
        Promise.async { core.getPriceHistory(symbol, range.toDomain(), source.toDomain()).toNitro() }

    override fun getPriceStats(symbols: Array<String>, source: PriceSource): Promise<Array<PriceStats>> =
        Promise.async { core.getPriceStats(symbols.toList(), source.toDomain()).map { it.toNitro() }.toTypedArray() }

    override fun dropPriceConnection() = core.dropPriceConnection()
}

@DoNotStrip
@Keep
class HybridSubscription(private val cancellable: Cancellable) : HybridSubscriptionSpec() {
    override fun unsubscribe() = cancellable.cancel()
}
