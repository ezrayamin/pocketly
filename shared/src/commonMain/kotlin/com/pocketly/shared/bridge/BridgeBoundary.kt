package com.pocketly.shared.bridge

import com.pocketly.shared.domain.CoreException
import com.pocketly.shared.domain.ErrorCode
import kotlin.coroutines.cancellation.CancellationException

/**
 * The bridge's catch-all. Every `@Throws(CoreException::class, …)` entry point of [PocketlyCore]
 * runs its body through this. A `CoreException` or a cancellation passes as it is. Anything else
 * (an SQLite error, a failed `require`, a bug) becomes `CoreException(SERVER_ERROR)`, which the
 * app shows as "Something went wrong".
 *
 * Why it matters on iOS: Kotlin/Native ends the process when an exception that `@Throws` doesn't
 * list escapes into Swift. On Android, Nitro would catch it and `toCoreError` would map it to
 * SERVER_ERROR anyway, so both platforms now fail the same, typed way (NFR-REL-02). Found by the
 * M5 audit's NFR-MONEY-04 check (requirements-audit.md). `BridgeBoundaryTest` checks that every
 * entry point uses it.
 */
internal inline fun <T> boundary(block: () -> T): T =
    try {
        block()
    } catch (e: CoreException) {
        throw e
    } catch (e: CancellationException) {
        throw e
    } catch (e: Throwable) {
        throw CoreException(ErrorCode.SERVER_ERROR, "Unexpected ${e::class.simpleName}: ${e.message}")
    }
