package com.pocketly.shared.bridge

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Every `@Throws` entry point of `PocketlyCore` runs its body through `boundary` (BridgeBoundary.kt),
 * so a new method can't reintroduce an iOS crash path by forgetting it. Reads the source: the
 * annotation is what Kotlin/Native exports, so it's what this has to follow.
 */
class BridgeBoundaryCoverageTest {
    private val source = File("src/commonMain/kotlin/com/pocketly/shared/bridge/PocketlyCore.kt").readText()

    @Test
    fun everyThrowsEntryPointUsesTheBoundary() {
        val entryPoints = Regex("""@Throws\([^)]*\)\s*\n\s*((?:internal |suspend )*fun (\w+))""").findAll(source).toList()
        assertTrue(entryPoints.size >= 40, "found only ${entryPoints.size} @Throws entry points; did the source move?")
        // From the function's own parameter list (one level of nested parentheses, for function types)
        // and return type to the start of its body: `= boundary {`, or `{` then `boundary {` / `return boundary {`.
        val bodyStart = Regex("""\((?:[^()]|\([^()]*\))*\)(?:\s*:\s*[^={]+?)?\s*(?:=\s*boundary \{|\{\s*(?:return )?boundary \{)""")
        val missing = entryPoints.filter { m ->
            bodyStart.matchAt(source, m.range.last + 1) == null
        }.map { it.groupValues[2] }
        assertEquals(emptyList(), missing, "entry points without boundary { }")
    }
}
