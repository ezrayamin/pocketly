#!/usr/bin/env bash
# BM-09: record one build's baseline profile on the device (benchmarking.md §6, BM-09 note;
# ADR-0022). The same steps BaselineProfileRule takes on Android 13+ without root, over adb,
# because Macrobenchmark's library hangs on the vivo V2538:
#
#   1. fresh install of the NON-minified perf APK (-PperfNoMinify), so rules carry source names,
#      with its embedded profile (assets/dexopt: the libraries' rules) removed and the copy
#      re-signed with the debug key. Android 16 seeds the reference profile from that embedded
#      profile at install, and profileinstaller would write it too: either way the dump would hold
#      library rules for code that never ran. The script checks the reference profile is empty.
#   2. compile `verify` (nothing AOT, ART records what runs), then ITERATIONS cold starts of the
#      BM-01 journey (pocketly.skipLock=true), each held SETTLE s after Fully drawn, then
#      SAVE_PROFILE so ART flushes what it recorded. SETTLE must outlast ART's startup save
#      (~5 s after launch): only that save records the startup classes and marks the startup
#      methods that ran hot. A save before it gives startup flags without H and no classes.
#   3. compile speed-profile (merges the recorded profile into the reference profile) and dump it
#      in human-readable form (`pm dump-profiles --dump-classes-and-methods`)
#
#   benchmarks/scripts/bm-09-profile.sh <jsCore|kmpCore> <non-minified apk> <out-dir> [iterations=10]
#
# Writes <out-dir>/<build>-baseline-prof.txt (sorted) and <out-dir>/<build>-record.json. Copy the
# .txt to apps/mobile/android/app/src/<build>/baselineProfiles/baseline-prof.txt.
set -euo pipefail

BUILD="${1:?usage: bm-09-profile.sh <jsCore|kmpCore> <apk> <out-dir> [iterations]}"
APK="${2:?apk}"
OUT="${3:?out-dir}"
ITERATIONS="${4:-10}"
SETTLE="${SETTLE:-8}"
case "$BUILD" in jsCore) PKG=com.pocketly.js ;; kmpCore) PKG=com.pocketly.kmp ;; *) echo "build must be jsCore|kmpCore" >&2; exit 1 ;; esac
ACTIVITY=com.pocketly.MainActivity
RECEIVER="$PKG/androidx.profileinstaller.ProfileInstallReceiver"
mkdir -p "$OUT"

# The APK must be the non-minified one: R8 keeps the receiver's name but renames app code.
[ "$(unzip -l "$APK" | grep -c 'classes.*\.dex')" -gt 0 ] || { echo "✗ $APK has no dex" >&2; exit 1; }

# `am broadcast` prints "Broadcast completed: result=N"; profileinstaller's result codes:
# 1 install success, 10 skip-file written, 12 save-profile signalled (ProfileInstaller.java).
broadcast() { # <action> [extras...] → result code
  adb shell am broadcast -a "androidx.profileinstaller.action.$1" "${@:2}" "$RECEIVER" | tr -d '\r' |
    sed -nE 's/.*result=(-?[0-9]+).*/\1/p'
}

ref_methods() { # method rules in the reference profile (0 if there is none)
  adb shell pm dump-profiles --dump-classes-and-methods "$PKG" >/dev/null 2>&1 || { echo 0; return; }
  adb shell cat "/data/misc/profman/$PKG-primary.prof.txt" 2>/dev/null | tr -d '\r' | grep -c -- '->' || true
}

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TOOLS=$(ls -d "${ANDROID_HOME:-$HOME/Library/Android/sdk}"/build-tools/*/ | sort -V | tail -1)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
cp "$APK" "$WORK/in.apk"
zip -q -d "$WORK/in.apk" 'assets/dexopt/*' || true
[ "$(unzip -l "$WORK/in.apk" | grep -c 'assets/dexopt/')" = 0 ] || { echo "✗ couldn't strip assets/dexopt" >&2; exit 1; }
"$TOOLS/zipalign" -P 16 -f 4 "$WORK/in.apk" "$WORK/aligned.apk"
"$TOOLS/apksigner" sign --ks "$ROOT/apps/mobile/android/app/debug.keystore" --ks-pass pass:android \
  --ks-key-alias androiddebugkey --key-pass pass:android --out "$WORK/record.apk" "$WORK/aligned.apk"

echo "▸ $BUILD: fresh install of $(basename "$APK") (embedded profile stripped)"
adb uninstall "$PKG" >/dev/null 2>&1 || true
adb install "$WORK/record.apk" >/dev/null
adb shell cmd package compile -f -m verify "$PKG" >/dev/null
before=$(ref_methods)
[ "$before" = 0 ] || { echo "✗ reference profile isn't empty after install ($before methods)" >&2; exit 1; }

for i in $(seq 1 "$ITERATIONS"); do
  adb shell input keyevent KEYCODE_WAKEUP
  adb shell am force-stop "$PKG"
  sleep 2
  adb logcat -c
  adb shell am start -W -n "$PKG/$ACTIVITY" -e pocketly.skipLock true >/dev/null
  fully=""
  for _ in $(seq 1 30); do
    fully=$(adb logcat -d -s ActivityTaskManager:I | tr -d '\r' | grep -oE "Fully drawn $PKG/[^:]*: \+[0-9sm]+" | tail -1 || true)
    [ -n "$fully" ] && break
    sleep 0.5
  done
  [ -n "$fully" ] || { echo "✗ iteration $i: never fully drawn" >&2; exit 1; }
  sleep "$SETTLE"
  saved=$(broadcast SAVE_PROFILE)
  [ "$saved" = 12 ] || { echo "✗ iteration $i: SAVE_PROFILE returned '$saved', expected 12" >&2; exit 1; }
  sleep 1 # the flush is asynchronous (SIGUSR1 to the app)
  echo "  iteration $i/$ITERATIONS ✓ (${fully##*: })"
done
adb shell am force-stop "$PKG"

adb shell cmd package compile -f -m speed-profile "$PKG" >/dev/null
adb shell pm dump-profiles --dump-classes-and-methods "$PKG" >/dev/null
DUMP="/data/misc/profman/$PKG-primary.prof.txt"
adb shell cat "$DUMP" | tr -d '\r' | grep -v '^$' | LC_ALL=C sort -u > "$OUT/$BUILD-baseline-prof.txt"
classes=$(grep -vc -- '->' "$OUT/$BUILD-baseline-prof.txt" || true)
methods=$(grep -c -- '->' "$OUT/$BUILD-baseline-prof.txt" || true)
[ "$methods" -gt 0 ] || { echo "✗ empty profile dump ($DUMP)" >&2; exit 1; }
hot=$(grep -cE '^H' "$OUT/$BUILD-baseline-prof.txt" || true)

cat > "$OUT/$BUILD-record.json" <<JSON
{ "build": "$BUILD", "package": "$PKG", "apk": "$(basename "$APK")", "apkSha256": "$(shasum -a 256 "$APK" | cut -d' ' -f1)",
  "iterations": $ITERATIONS, "settleSecondsAfterFullyDrawn": $SETTLE, "launchArgs": { "pocketly.skipLock": "true" },
  "embeddedProfileStripped": true, "referenceMethodsBefore": $before,
  "classes": $classes, "methods": $methods, "hotMethods": $hot, "at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)" }
JSON
echo "▸ $OUT/$BUILD-baseline-prof.txt: $classes classes, $methods methods ($hot hot)"
