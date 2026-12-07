import org.jetbrains.kotlin.gradle.plugin.mpp.apple.XCFramework

plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.android.kmp.library)
    alias(libs.plugins.sqldelight)
    jacoco
}

// Coordinates the RN app resolves through composite-build substitution
// (packages/core-kmp/android/build.gradle → "com.pocketly:pocketly-shared").
group = "com.pocketly"
version = "0.1.0"

kotlin {
    androidLibrary {
        namespace = "com.pocketly.shared"
        compileSdk = 36
        minSdk = 24
    }

    // Host target: runs the BM-PAR-01 contract tests against the shared JSON fixtures.
    jvm()

    val xcf = XCFramework("PocketlyShared")
    listOf(iosArm64(), iosSimulatorArm64()).forEach { target ->
        target.binaries.framework {
            baseName = "PocketlyShared"
            isStatic = true
            xcf.add(this)
        }
    }

    sourceSets {
        commonMain.dependencies {
            api(libs.kotlinx.coroutines.core) // Flow is part of the public API
            implementation(libs.kotlinx.serialization.json)
            implementation(libs.koin.core)
            implementation(libs.sqldelight.runtime)
        }
        androidMain.dependencies {
            implementation(libs.sqldelight.android.driver) // system SQLite (ADR-0009)
            implementation(libs.androidx.biometric) // BiometricPrompt + CryptoObject (ADR-0012)
            compileOnly(libs.okhttp) // F10 prices: the app's OkHttp is React Native's (ADR-0019 §6)
        }
        iosMain.dependencies {
            implementation(libs.sqldelight.native.driver) // system SQLite (ADR-0009)
        }
        jvmMain.dependencies {
            implementation(libs.sqldelight.sqlite.driver) // tests only
            implementation(libs.okhttp) // tests only: the price transport against MockWebServer
        }
        jvmTest.dependencies {
            implementation(libs.okhttp.mockwebserver)
        }
        commonTest.dependencies {
            implementation(kotlin("test"))
            implementation(libs.kotlinx.coroutines.test)
        }
    }

    compilerOptions {
        freeCompilerArgs.add("-Xexpect-actual-classes")
    }
}

// ADR-0009: two databases, two files. Server = the fake backend's truth; Cache = the app's replica.
sqldelight {
    databases {
        create("ServerDatabase") {
            packageName.set("com.pocketly.shared.db.server")
            srcDirs.setFrom("src/commonMain/sqldelight/server")
        }
        create("CacheDatabase") {
            packageName.set("com.pocketly.shared.db.cache")
            srcDirs.setFrom("src/commonMain/sqldelight/cache")
        }
    }
}

// Fixtures shared with the TypeScript contract suite (packages/core-contract/fixtures).
tasks.named<Test>("jvmTest") {
    val fixtures = rootDir.resolve("../packages/core-contract/fixtures")
    // Declared as an input so editing a fixture re-runs the parity tests.
    inputs.dir(fixtures).withPropertyName("contractFixtures")
    systemProperty("pocketly.fixtures", fixtures.absolutePath)
    testLogging { events("failed"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}

// Coverage (NFR-TEST-01/02): JaCoCo on jvmTest. It measures commonMain as the JVM tests run it,
// plus jvmMain's JVM-only actuals and test drivers, as the 2026-11-22 audit did
// (docs/requirements-audit.md). SQLDelight's generated code (com.pocketly.shared.db.*) is left
// out. androidMain/iosMain actuals aren't measured here; they're checked on devices.
//   ./gradlew jvmTest jacocoJvmTestCoverageVerification   (CI; the report is build/reports/jacoco)
jacoco { toolVersion = "0.8.16" }

val jvmTestTask = tasks.named<Test>("jvmTest")

fun JacocoReportBase.fromJvmTest(only: String? = null) {
    dependsOn(jvmTestTask)
    executionData(jvmTestTask.map { it.extensions.getByType<JacocoTaskExtension>().destinationFile!! })
    classDirectories.setFrom(
        layout.buildDirectory.dir("classes/kotlin/jvm/main").map { dir ->
            fileTree(dir) {
                exclude("com/pocketly/shared/db/**")
                if (only != null) include(only)
            }
        },
    )
    sourceDirectories.setFrom(files("src/commonMain/kotlin", "src/jvmMain/kotlin"))
}

val jacocoJvmTestReport by tasks.registering(JacocoReport::class) {
    group = "verification"
    description = "JaCoCo report of jvmTest: build/reports/jacoco/jacocoJvmTestReport (HTML, XML)."
    fromJvmTest()
    reports {
        xml.required.set(true)
        html.required.set(true)
    }
}

/** NFR-TEST-01: domain/ at least 90% of lines. */
val jacocoDomainCoverageVerification by tasks.registering(JacocoCoverageVerification::class) {
    dependsOn(jacocoJvmTestReport) // the report is written even when the check fails
    fromJvmTest(only = "com/pocketly/shared/domain/**")
    violationRules { rule { limit { counter = "LINE"; minimum = "0.90".toBigDecimal() } } }
}

/** NFR-TEST-02: the shared module overall at least 70% of lines. */
val jacocoOverallCoverageVerification by tasks.registering(JacocoCoverageVerification::class) {
    dependsOn(jacocoJvmTestReport) // the report is written even when the check fails
    fromJvmTest()
    violationRules { rule { limit { counter = "LINE"; minimum = "0.70".toBigDecimal() } } }
}

tasks.register("jacocoJvmTestCoverageVerification") {
    group = "verification"
    description = "Fails below NFR-TEST-01 (domain/ 90% of lines) or NFR-TEST-02 (overall 70%); writes the report."
    dependsOn(jacocoDomainCoverageVerification, jacocoOverallCoverageVerification, jacocoJvmTestReport)
}
