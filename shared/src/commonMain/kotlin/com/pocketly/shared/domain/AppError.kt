package com.pocketly.shared.domain

/** requirements §4.3, plus NOT_FOUND / INVALID_ARGUMENT / SECURE_STORAGE_UNAVAILABLE. Mirrors `ErrorCode` in core-contract. */
enum class ErrorCode(val retryable: Boolean) {
    INSUFFICIENT_FUNDS(false),
    DAILY_LIMIT_EXCEEDED(false),
    RECIPIENT_NOT_FOUND(false),
    INVALID_QR(false),
    NETWORK_TIMEOUT(false),
    NETWORK_UNAVAILABLE(true),
    SERVER_ERROR(true),
    IDEMPOTENCY_CONFLICT(false),
    NOT_FOUND(false),
    INVALID_ARGUMENT(false),
    /** ADR-0010: secure storage can't be used right now (device locked, Keystore busy). Nothing was wiped. */
    SECURE_STORAGE_UNAVAILABLE(true),
    /** ADR-0015: the payment method refused a top-up. A recorded FAILED transaction. */
    PAYMENT_DECLINED(false),
    /** ADR-0016 §4: a dynamic QR code's payment request expired. */
    QR_EXPIRED(false),
    /** ADR-0016 §4: a dynamic QR code's payment request was paid already. */
    QR_ALREADY_PAID(false),
}

/**
 * The only exception the core throws on purpose (NFR-REL-02). The `[CODE]` message
 * prefix is how the code survives the JS bridge: core-contract's `toCoreError()` parses it.
 * Open for `InvalidTransitionException`. The bridge's `@Throws(CoreException::class)` covers
 * subclasses, which matters on iOS: Kotlin/Native ends the process on an exception that Swift
 * wasn't told about.
 */
open class CoreException(val code: ErrorCode, detail: String) : Exception("[${code.name}] $detail")
