package com.pocketly.shared.bridge

import com.pocketly.shared.domain.CoreException
import com.pocketly.shared.domain.ErrorCode
import kotlin.coroutines.cancellation.CancellationException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertSame

/**
 * The bridge's catch-all (`boundary`): only `CoreException`s and cancellations leave the core, so
 * an unexpected exception can't end the app on iOS. Runs on the JVM and on Kotlin/Native.
 * `BridgeBoundaryCoverageTest` (jvmTest) checks every entry point uses it.
 */
class BridgeBoundaryTest {
    @Test
    fun returnsTheValue() {
        assertEquals(42, boundary { 42 })
    }

    @Test
    fun coreExceptionsPassUnchanged() {
        val original = CoreException(ErrorCode.INSUFFICIENT_FUNDS, "short")
        assertSame(original, assertFailsWith<CoreException> { boundary { throw original } })
    }

    @Test
    fun cancellationPassesUnchanged() {
        val original = CancellationException("left the screen")
        assertSame(original, assertFailsWith<CancellationException> { boundary { throw original } })
    }

    @Test
    fun anythingElseBecomesATypedServerError() {
        val e = assertFailsWith<CoreException> { boundary<Unit> { error("disk I/O error") } }
        assertEquals(ErrorCode.SERVER_ERROR, e.code)
        // The "[CODE] …" prefix is what core-contract's toCoreError() reads on the JS side.
        assertEquals("[SERVER_ERROR] Unexpected IllegalStateException: disk I/O error", e.message)
    }
}
