#!/usr/bin/env bash
# BM-09: record one build's baseline profile on the device (benchmarking.md §6, BM-09 note;
# ADR-0022). The same steps BaselineProfileRule takes on Android 13+ without root, over adb,
# because Macrobenchmark's library hangs on the vivo V2538:
#
#   1. fresh install of the NON-minified perf APK (-PperfNoMinify), so rules carry source names,
#      with its embedded profile (assets/dexopt: the libraries' rules) removed and the copy
#      re-signed with the debug key. Android 16 seeds the reference profile from that embedded
#      profile at install, and profileinstaller would write it too: either way the dump would hold
#      library rules for code that never ran.
#   2. (LOCK_ITERATIONS > 0) onboard the app through its own screens (phone, OTP 123456, the PIN
#      twice, biometrics skipped), read the lock screen's keypad positions once, then clear the
#      app's profiles (`pm art clear-app-profiles`), so onboarding leaves no rules behind.
#      The script checks the reference profile is empty after this.
#   3. compile `verify` (nothing AOT, ART records what runs), then the journey, each cold start
#      held SETTLE s after it ends, then SAVE_PROFILE so ART flushes what it recorded:
#        - ITERATIONS cold starts of BM-01's journey (pocketly.skipLock=true) to Home Fully drawn
#        - LOCK_ITERATIONS cold starts to the lock screen, unlocked with the PIN (adb taps), to
#          Home with its balance on screen (ADR-0022, amendment of 2026-12-11: covers the lock
#          screen, the PIN hash and unlock → Home, which BM-01-lock and NFR-PERF-02 measure)
#      SETTLE must outlast ART's startup save (~5 s after launch): only that save records the
#      startup classes and marks the startup methods that ran hot.
#   4. compile speed-profile (merges the recorded profile into the reference profile) and dump it
#      in human-readable form (`pm dump-profiles --dump-classes-and-methods`)
#
#   PIN=<in-app test PIN> benchmarks/scripts/bm-09-profile.sh <jsCore|kmpCore> <non-minified apk> <out-dir> [iterations=10] [lock-iterations=10]
#
# PIN is the app's own test PIN (never the phone's). LOCK_ITERATIONS=0 records the journey before
# the amendment (Home only) and needs no PIN. Writes <out-dir>/<build>-baseline-prof.txt (sorted)
# and <out-dir>/<build>-record.json. Copy the .txt to
# apps/mobile/android/app/src/<build>/baselineProfiles/baseline-prof.txt.
set -euo pipefail

BUILD="${1:?usage: PIN=… bm-09-profile.sh <jsCore|kmpCore> <apk> <out-dir> [iterations] [lock-iterations]}"
APK="${2:?apk}"
OUT="${3:?out-dir}"
ITERATIONS="${4:-10}"
LOCK_ITERATIONS="${5:-10}"
SETTLE="${SETTLE:-8}"
# Onboarding's phone number (any valid +62 number; the backend is a fake) and the fake OTP.
PHONE_DIGITS="${PHONE_DIGITS:-81377778888}"
OTP=123456
if [ "$LOCK_ITERATIONS" -gt 0 ]; then
  : "${PIN:?PIN (the in-app test PIN) is required for the lock-screen journey}"
  [[ "$PIN" =~ ^[0-9]{6}$ ]] || { echo "PIN must be 6 digits" >&2; exit 1; }
fi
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

# UI by uiautomator (outside the measured part: onboarding and calibration only). React Native's
# testID is the resource-id.
UI="$(mktemp)"
# A dump can fail while the screen animates: then $UI is empty (never an older screen's dump) and
# ui_wait tries again.
ui_dump() {
  adb shell rm -f /sdcard/pocketly-ui.xml
  adb shell uiautomator dump /sdcard/pocketly-ui.xml >/dev/null 2>&1 || true
  adb shell cat /sdcard/pocketly-ui.xml >"$UI" 2>/dev/null || : >"$UI"
}
ui_center() { # <testID> → "x y" from the last dump (empty if absent)
  python3 - "$UI" "$1" <<'PY'
import re, sys
xml = open(sys.argv[1], encoding="utf-8", errors="replace").read()
for node in re.findall(r"<node [^>]*>", xml):
    if 'resource-id="%s"' % sys.argv[2] in node:
        a, b, c, d = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', node).groups())
        print((a + c) // 2, (b + d) // 2)
        break
PY
}
ui_wait() { # <testID> [tries=30]: dump until it's on screen
  for _ in $(seq 1 "${2:-30}"); do
    ui_dump
    grep -q "resource-id=\"$1\"" "$UI" && return 0
    sleep 1
  done
  echo "✗ never saw $1 on screen" >&2
  return 1
}
ui_wait_text() { # <text> [tries=30]: dump until a node shows exactly this text
  for _ in $(seq 1 "${2:-30}"); do
    ui_dump
    grep -qF "text=\"$1\"" "$UI" && return 0
    sleep 1
  done
  echo "✗ never saw \"$1\" on screen" >&2
  return 1
}
in_front() { adb shell dumpsys window | grep mCurrentFocus | grep -q "$PKG/"; }
ui_tap() { # <testID>: from the last dump, only while the app is in front
  local xy
  xy=$(ui_center "$1")
  [ -n "$xy" ] || { echo "✗ no $1 on screen" >&2; return 1; }
  in_front || { echo "✗ $PKG isn't in front: not tapping" >&2; return 1; }
  adb shell input tap $xy
}
ui_digits() { # <digits>: the app's keypad (pin-key-N), one dump
  local d
  for d in $(grep -o . <<<"$1"); do ui_tap "pin-key-$d"; done
}

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TOOLS=$(ls -d "${ANDROID_HOME:-$HOME/Library/Android/sdk}"/build-tools/*/ | sort -V | tail -1)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK" "$UI"' EXIT
cp "$APK" "$WORK/in.apk"
zip -q -d "$WORK/in.apk" 'assets/dexopt/*' || true
[ "$(unzip -l "$WORK/in.apk" | grep -c 'assets/dexopt/')" = 0 ] || { echo "✗ couldn't strip assets/dexopt" >&2; exit 1; }
"$TOOLS/zipalign" -P 16 -f 4 "$WORK/in.apk" "$WORK/aligned.apk"
"$TOOLS/apksigner" sign --ks "$ROOT/apps/mobile/android/app/debug.keystore" --ks-pass pass:android \
  --ks-key-alias androiddebugkey --key-pass pass:android --out "$WORK/record.apk" "$WORK/aligned.apk"

echo "▸ $BUILD: fresh install of $(basename "$APK") (embedded profile stripped)"
adb uninstall "$PKG" >/dev/null 2>&1 || true
adb install "$WORK/record.apk" >/dev/null

KEYS=() # the PIN's digits on the lock screen, "x y" each
if [ "$LOCK_ITERATIONS" -gt 0 ]; then
  echo "▸ $BUILD: onboarding (phone, OTP, PIN; biometrics skipped), then the lock screen's keypad"
  adb shell input keyevent KEYCODE_WAKEUP
  adb shell am start -W -n "$PKG/$ACTIVITY" >/dev/null
  ui_wait onboarding-phone
  ui_digits "$PHONE_DIGITS"
  ui_tap phone-send
  ui_wait onboarding-otp
  ui_digits "$OTP"
  ui_tap otp-verify
  # The OTP screen has the same keypad ids: wait for the PIN screens by what they say.
  ui_wait_text "Set up your PIN"
  ui_digits "$PIN"
  ui_wait_text "Confirm your PIN"
  ui_digits "$PIN"
  ui_wait biometric-offer-skip
  ui_tap biometric-offer-skip
  ui_wait balance
  adb shell am force-stop "$PKG"
  sleep 2
  adb shell am start -W -n "$PKG/$ACTIVITY" >/dev/null
  ui_wait unlock
  for d in $(grep -o . <<<"$PIN"); do
    xy=$(ui_center "pin-key-$d")
    [ -n "$xy" ] || { echo "✗ no pin-key-$d on the lock screen" >&2; exit 1; }
    KEYS+=("$xy")
  done
  adb shell am force-stop "$PKG"
  # Onboarding and calibration ran with profiling on: start the recording from nothing.
  adb shell pm art clear-app-profiles "$PKG" >/dev/null
fi

adb shell cmd package compile -f -m verify "$PKG" >/dev/null
before=$(ref_methods)
[ "$before" = 0 ] || { echo "✗ reference profile isn't empty before the journey ($before methods)" >&2; exit 1; }

for ((i = 1; i <= ITERATIONS; i++)); do # not seq: on macOS `seq 1 0` counts down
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

# The lock screen, the PIN and unlock → Home. The keypad positions were read before the recording;
# taps are blind (no uiautomator inside the recorded part), after a foreground check. Home is
# checked once the profile is saved: the process is killed right after, so the dump's own
# accessibility traversal never reaches a saved profile.
for ((i = 1; i <= LOCK_ITERATIONS; i++)); do
  adb shell input keyevent KEYCODE_WAKEUP
  adb shell am force-stop "$PKG"
  sleep 2
  adb logcat -c
  adb shell am start -W -n "$PKG/$ACTIVITY" >/dev/null
  fully=""
  for _ in $(seq 1 30); do
    fully=$(adb logcat -d -s ActivityTaskManager:I | tr -d '\r' | grep -oE "Fully drawn $PKG/[^:]*: \+[0-9sm]+" | tail -1 || true)
    [ -n "$fully" ] && break
    sleep 0.5
  done
  [ -n "$fully" ] || { echo "✗ lock iteration $i: the lock screen never fully drawn" >&2; exit 1; }
  sleep 2
  in_front || { echo "✗ lock iteration $i: $PKG isn't in front: not tapping" >&2; exit 1; }
  for xy in "${KEYS[@]}"; do adb shell input tap $xy; done
  sleep "$SETTLE"
  saved=$(broadcast SAVE_PROFILE)
  [ "$saved" = 12 ] || { echo "✗ lock iteration $i: SAVE_PROFILE returned '$saved', expected 12" >&2; exit 1; }
  sleep 1
  ui_dump
  grep -q 'resource-id="balance"' "$UI" || { echo "✗ lock iteration $i: not on Home after the PIN" >&2; exit 1; }
  adb shell am force-stop "$PKG"
  echo "  lock iteration $i/$LOCK_ITERATIONS ✓ (lock screen ${fully##*: }, PIN → Home)"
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
  "lockIterations": $LOCK_ITERATIONS, "lockJourney": "cold start (no launch arguments) → lock screen → PIN → Home",
  "embeddedProfileStripped": true, "referenceMethodsBefore": $before,
  "classes": $classes, "methods": $methods, "hotMethods": $hot, "at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)" }
JSON
echo "▸ $OUT/$BUILD-baseline-prof.txt: $classes classes, $methods methods ($hot hot)"
