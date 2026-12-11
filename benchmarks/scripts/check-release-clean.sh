#!/usr/bin/env bash
# Fails if benchmark-only code reached a release build (benchmarking.md §5.2: it ships in perf
# builds only), or if developer tools reached a store build (ADR-0025). Run after
# `assembleJsCoreRelease assembleKmpCoreRelease` (with -PproductionBuild for `store`); CI does both.
#
#   benchmarks/scripts/check-release-clean.sh [release|perf|store]   (default release)
#
# For each flavor's APKs, checks:
#   - R8's mapping.txt: no KotlinCrypto, no com.pocketly.bench, no PocketlyBench Nitro classes,
#     and none of the core's bench-only paths (CoreProbe, TransactionIngestor) that R8 must
#     have removed as unreachable
#   - the APK: no libPocketlyCoreKmpBench.so
#   - the JS bundle (Hermes bytecode, searched as bytes: its string table packs strings back to
#     back, so `strings` can't split them): no @noble/hashes, no harness, no BenchCore
#   - the merged manifest (aapt2 dump): no network security config, so no cleartext to the BM-05
#     replay server (ADR-0020 §4)
#
# Developer tools (FR-DEV-01, ADR-0008/0025) are in every build we produce except store builds:
#   - the JS bundle: the developer menu's strings, the pocketly://dev/ link handler, the 7-tap
#     hint and the OTP hint
#   - the merged manifest: the pocketly://dev intent filter
#   - the resources: pocketly_dev_tools = true (the native switch)
#
# Each mode expects each group present or absent, so every check is seen to find what it looks
# for in some build (`perf` and `release` show the dev checks can see the tools; `perf` shows the
# bench checks can):
#
#   mode      APKs from                          bench code   developer tools
#   release   app/build/outputs, release         absent       present
#   perf      app/build/outputs, perf            present      present
#   store     app/build-store/outputs, release   absent       absent
#
# Store builds (-PproductionBuild) build into app/build-store/ (app/build.gradle), so `store`
# never reads a demo APK, and `release` never reads a store one.
set -euo pipefail

MODE="${1:-release}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
case "$MODE" in
  release) BUILD_TYPE=release BUILD_DIR=build EXPECT_BENCH=absent EXPECT_DEV=present ;;
  perf) BUILD_TYPE=perf BUILD_DIR=build EXPECT_BENCH=present EXPECT_DEV=present ;;
  store) BUILD_TYPE=release BUILD_DIR=build-store EXPECT_BENCH=absent EXPECT_DEV=absent ;;
  *) echo "usage: check-release-clean.sh [release|perf|store]" >&2; exit 1 ;;
esac
OUT="$ROOT/apps/mobile/android/app/$BUILD_DIR/outputs"

# group (bench|dev)|label|where (mapping|lib|bundle|manifest|resources)|regex|flavors it applies to
# Exactly five fields: a regex can't use `|` (alternation), since it separates the fields.
CHECKS=(
  "bench|KotlinCrypto classes|mapping|^org\\.kotlincrypto\\.|kmpCore"
  "bench|shared-bench classes|mapping|^com\\.pocketly\\.bench\\.|kmpCore"
  "bench|PocketlyBench Nitro classes|mapping|^com\\.margelo\\.nitro\\.pocketly\\.bench\\.|kmpCore"
  "bench|CoreProbe (incl. inlined frames)|mapping|com\\.pocketly\\.shared\\.bridge\\.CoreProbe|kmpCore"
  "bench|TransactionIngestor (incl. inlined frames)|mapping|com\\.pocketly\\.shared\\.data\\.TransactionIngestor|kmpCore"
  "bench|libPocketlyCoreKmpBench.so|lib|libPocketlyCoreKmpBench\\.so|kmpCore"
  "bench|@noble/hashes|bundle|Hash should be wrapped by utils\\.createHasher|jsCore"
  "bench|benchmark harness|bundle|bench-chunk|jsCore kmpCore"
  "bench|BM-07 flow marks|bundle|flow-marks|jsCore kmpCore"
  "bench|BenchCore (staged ingest)|bundle|no ingest payload staged|jsCore"
  "bench|PocketlyBench object|bundle|PocketlyBench|kmpCore"
  # Same contract index in both bundles; only jsCore's perf bench imports benchConstants.ts.
  "bench|bench constants (core-contract/src/benchConstants.ts)|bundle|BM10_MAX_ITERATIONS|jsCore"
  # BM-05 (ADR-0020). Internal Kotlin names are mangled (stagePriceFeed$shared_release), so no anchors.
  "bench|BM-05 stream bench (Start, probe)|bundle|stream-probe|jsCore kmpCore"
  "bench|BenchCore prepareStream (JS adapter)|bundle|prepareStream stages a SIMULATED feed|jsCore kmpCore"
  "bench|BenchCore usePriceServer (jsCore)|bundle|price server must be ws://|jsCore"
  "bench|staged price feed in the core (R8-removed)|mapping|stagePriceFeed|kmpCore"
  "bench|replay endpoint in the core (R8-removed)|mapping|benchServer|kmpCore"
  "bench|cleartext to localhost (network security config)|manifest|networkSecurityConfig|jsCore kmpCore"
  "bench|BM-05 trace markers (Kotlin)|mapping|^com\\.pocketly\\.benchtrace\\.|jsCore kmpCore"
  "bench|BM-05 trace markers (JS)|bundle|PocketlyBenchTrace|jsCore kmpCore"
  # Developer tools (ADR-0025): every build but store. The menu (DevMenu.tsx):
  "dev|developer menu (Trigger incoming transfer)|bundle|Trigger incoming transfer|jsCore kmpCore"
  "dev|developer menu (price connection)|bundle|Price connection dropped: it reconnects|jsCore kmpCore"
  # The pocketly://dev/ handler (devLinks.ts): the link regex's source, as Hermes keeps it, and its
  # own message for an unknown link.
  "dev|pocketly://dev/ handler (link pattern)|bundle|pocketly:[/\\\\]+dev|jsCore kmpCore"
  "dev|pocketly://dev/ handler (unknown link)|bundle|unknown dev link|jsCore kmpCore"
  "dev|7-tap hint (Profile)|bundle|to open the developer menu|jsCore kmpCore"
  "dev|OTP hint (Demo build: the code is …)|bundle|Demo build: the code is|jsCore kmpCore"
  "dev|pocketly://dev intent filter|manifest|:host\\(0x[0-9a-f]+\\)=\"dev\"|jsCore kmpCore"
  "dev|native switch on (pocketly_dev_tools = true)|resources|^pocketly_dev_tools=true$|jsCore kmpCore"
)

AAPT2="$(ls -d "${ANDROID_HOME:-$HOME/Library/Android/sdk}"/build-tools/*/aapt2 2>/dev/null | sort -V | tail -1)"
[ -x "$AAPT2" ] || { echo "✗ no aapt2 under \$ANDROID_HOME/build-tools" >&2; exit 1; }

for check in "${CHECKS[@]}"; do
  bars="${check//[^|]/}"
  [ "${#bars}" -eq 4 ] || { echo "✗ malformed check (needs exactly 5 |-separated fields): $check" >&2; exit 1; }
done

# grep -c, where a grep error (a bad regex: exit status 2) stops the script instead of counting as 0.
count() {
  local n rc=0
  n=$(LC_ALL=C grep "$@") || rc=$?
  [ "$rc" -le 1 ] || { echo "✗ grep failed (status $rc): grep $*" >&2; exit 1; }
  echo "${n:-0}"
}

failures=0
for flavor in jsCore kmpCore; do
  apks=("$OUT/apk/$flavor/$BUILD_TYPE/"*.apk)
  [ -e "${apks[0]}" ] || { echo "✗ no $flavor $MODE APK in $OUT/apk/$flavor/$BUILD_TYPE" >&2; exit 1; }
  apk="${apks[0]}"
  mapping="$OUT/mapping/${flavor}$(tr '[:lower:]' '[:upper:]' <<<"${BUILD_TYPE:0:1}")${BUILD_TYPE:1}/mapping.txt"
  [ -f "$mapping" ] || { echo "✗ no R8 mapping for $flavor $MODE: $mapping" >&2; exit 1; }
  libs="$(unzip -Z1 "$apk" 'lib/*' 2>/dev/null || true)"
  bundle="$(mktemp)"
  unzip -p "$apk" assets/index.android.bundle >"$bundle"
  manifest="$("$AAPT2" dump xmltree --file AndroidManifest.xml "$apk")"
  # `bool/pocketly_dev_tools` is followed by its value line, e.g. "() true".
  resources="$("$AAPT2" dump resources "$apk" |
    awk '/bool\/pocketly_dev_tools/ { getline; gsub(/^[ \t]*\(\)[ \t]*/, ""); print "pocketly_dev_tools=" $0 }')"
  [ -n "$resources" ] || { echo "✗ $flavor $MODE: no bool/pocketly_dev_tools resource in $apk" >&2; exit 1; }

  for check in "${CHECKS[@]}"; do
    IFS='|' read -r group label where regex applies <<<"$check"
    [[ " $applies " == *" $flavor "* ]] || continue
    [ "$group" = bench ] && expect=$EXPECT_BENCH || expect=$EXPECT_DEV
    case "$where" in
      mapping) found=$(count -cE "$regex" "$mapping") ;;
      lib) found=$(count -cE "$regex" <<<"$libs") ;;
      bundle) found=$(count -acE "$regex" "$bundle") ;;
      manifest) found=$(count -cE "$regex" <<<"$manifest") ;;
      resources) found=$(count -cE "$regex" <<<"$resources") ;;
      *) echo "✗ unknown place '$where' in: $check" >&2; exit 1 ;;
    esac
    if [ "$expect" = absent ] && [ "$found" -gt 0 ]; then
      echo "✗ $flavor $MODE contains $label ($found × /$regex/ in $where)"
      failures=$((failures + 1))
    elif [ "$expect" = present ] && [ "$found" -eq 0 ]; then
      echo "✗ $flavor $MODE lacks $label (/$regex/ in $where): the check can't see it"
      failures=$((failures + 1))
    else
      echo "✓ $flavor $MODE: $label $expect"
    fi
  done
  rm -f "$bundle"
done

[ "$failures" -eq 0 ] || { echo "$failures check(s) failed" >&2; exit 1; }
