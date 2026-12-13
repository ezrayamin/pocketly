#!/usr/bin/env bash
# NFR-PERF-02 "unlock to Home with cached data < 500 ms" (M5 Phase 4; benchmarking.md, "NFR-PERF-02").
# A requirement check, not a benchmark claim. On the vivo V2538, perf builds (release in every
# respect, plus the app's unlock marks: bench/flowMarks.tsx), each round a cold start to the lock
# screen and one unlock to Home with its data drawn.
#
#   PIN=<in-app test PIN> nfr-perf-02-unlock.sh <results-dir> prepare
#       Fresh install of both arm64 perf APKs (the build folder, like bm-01-startup.sh), onboarding
#       through the app's screens (biometrics skipped), profiles cleared, the APK's baseline profile
#       installed (INSTALL_PROFILE = 1) and compiled speed-profile, the lock screen's keypad read.
#   PIN=… nfr-perf-02-unlock.sh <results-dir> pin [rounds=10] [warmup=2]
#   nfr-perf-02-unlock.sh <results-dir> biometric [rounds=5] [warmup=1]
#       Biometric unlock must be on in both builds (Profile), and someone touches the sensor
#       whenever the system prompt shows: the script waits up to 60 s for Home each round.
#
# Each round: wait until the battery is ≤ COOL_C (40 °C), cold start with no launch arguments,
# the lock screen fully drawn (ActivityTaskManager), 2 s, a foreground check, then the unlock (PIN:
# 6 adb taps after a check that the app is in front; biometric: the system prompt, which has the
# focus itself), then the marks are read from Home with uiautomator and the
# whole round must have stayed in front (foreground.sh). Builds alternate, and their order flips
# every round (js, kmp, then kmp, js). Warm-up rounds are run the same way and not counted.
# MIN_UPTIME_S (default 600) waits until the phone has been up that long before the first round.
#
# Writes <results-dir>/nfr-perf-02/: <mode>.csv (one row per counted round), <mode>-warmup.csv,
# raw/<mode>-<round>-<build>.txt (the marks line), temperatures in the CSVs, compile-<build>.json,
# coords-<build>.txt, phone.txt (font scale, night mode, airplane, uptime at start).
# Analysis: nfr-perf-02-summary.py (summary.md, with the pre-registered rule). Never edited by hand.
set -euo pipefail

OUT="${1:?usage: nfr-perf-02-unlock.sh <results-dir> prepare|pin|biometric [rounds] [warmup]}/nfr-perf-02"
MODE="${2:?mode: prepare|pin|biometric}"
case "$MODE" in
  prepare) ;;
  pin) ROUNDS="${3:-10}"; WARMUP="${4:-2}" ;;
  biometric) ROUNDS="${3:-5}"; WARMUP="${4:-1}" ;;
  *) echo "mode must be prepare|pin|biometric" >&2; exit 1 ;;
esac
if [ "$MODE" != biometric ]; then
  : "${PIN:?PIN (the in-app test PIN, not the phone lock PIN) is required}"
  [[ "$PIN" =~ ^[0-9]{6}$ ]] || { echo "PIN must be 6 digits" >&2; exit 1; }
fi
COOL_C="${COOL_C:-40}"
MIN_UPTIME_S="${MIN_UPTIME_S:-600}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
APK_DIR="$ROOT/apps/mobile/android/app/build/outputs/apk"
ACTIVITY=com.pocketly.MainActivity
mkdir -p "$OUT/raw"
adb get-state >/dev/null

pkg_of() { [ "$1" = jsCore ] && echo com.pocketly.js || echo com.pocketly.kmp; }
apk_of() { echo "$APK_DIR/$1/perf/app-$1-arm64-v8a-perf.apk"; }
battery_c() { adb shell dumpsys battery | awk -F': ' '/^ *temperature:/ {printf "%.1f", $2 / 10}'; }
compiler_filter() { adb shell pm art dump "$1" | tr -d '\r' | sed -nE 's/.*arm64: \[status=([^]]+)\].*/\1/p' | head -1; }

# --- UI by uiautomator (outside the measured part). React Native's testID is the resource-id.
UI="$(mktemp)"
trap 'rm -f "$UI"' EXIT
# A failed dump leaves $UI empty, never the dump of an earlier screen.
ui_dump() {
  adb shell rm -f /sdcard/pocketly-ui.xml
  adb shell uiautomator dump /sdcard/pocketly-ui.xml >/dev/null 2>&1 || true
  adb shell cat /sdcard/pocketly-ui.xml >"$UI" 2>/dev/null || : >"$UI"
}
ui_center() { # <testID> → "x y" from the last dump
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
ui_wait() { # <testID> [tries]
  for _ in $(seq 1 "${2:-30}"); do ui_dump; grep -q "resource-id=\"$1\"" "$UI" && return 0; sleep 1; done
  echo "✗ never saw $1 on screen" >&2; return 1
}
ui_wait_text() { # <text> [tries]
  for _ in $(seq 1 "${2:-30}"); do ui_dump; grep -qF "text=\"$1\"" "$UI" && return 0; sleep 1; done
  echo "✗ never saw \"$1\" on screen" >&2; return 1
}
in_front() { adb shell dumpsys window | grep mCurrentFocus | grep -q "$1/"; }
ui_tap() { # <pkg> <testID>
  local xy; xy=$(ui_center "$2")
  [ -n "$xy" ] || { echo "✗ no $2 on screen" >&2; return 1; }
  in_front "$1" || { echo "✗ $1 isn't in front: not tapping" >&2; return 1; }
  adb shell input tap $xy
}
ui_digits() { local d; for d in $(grep -o . <<<"$2"); do ui_tap "$1" "pin-key-$d"; done; }
marks_label() { # the unlock-marks probe's label from the last dump ("" if not there yet)
  python3 - "$UI" <<'PY'
import re, sys
xml = open(sys.argv[1], encoding="utf-8", errors="replace").read()
for node in re.findall(r"<node [^>]*>", xml):
    if 'resource-id="unlock-marks"' in node:
        m = re.search(r'content-desc="unlock-marks ([^"]*)"', node)
        print(m.group(1) if m else "")
        break
PY
}

if [ "$MODE" = prepare ]; then
  {
    echo "fontScale=$(adb shell settings get system font_scale | tr -d '\r')"
    echo "nightMode=$(adb shell cmd uimode night | tr -d '\r')"
    echo "airplane=$(adb shell settings get global airplane_mode_on | tr -d '\r')"
    echo "uptime=$(adb shell cat /proc/uptime | tr -d '\r' | cut -d' ' -f1)"
  } >"$OUT/phone.txt"
  for build in jsCore kmpCore; do
    pkg=$(pkg_of $build); apk=$(apk_of $build)
    [ -f "$apk" ] || { echo "✗ no $apk (build perf with -PsplitApksByAbi)" >&2; exit 1; }
    echo "▸ $build: fresh install, onboarding"
    adb uninstall "$pkg" >/dev/null 2>&1 || true
    adb install "$apk" >/dev/null
    adb shell input keyevent KEYCODE_WAKEUP
    adb shell am start -W -n "$pkg/$ACTIVITY" >/dev/null
    ui_wait onboarding-phone; ui_digits "$pkg" 81377778888; ui_tap "$pkg" phone-send
    ui_wait onboarding-otp; ui_digits "$pkg" 123456; ui_tap "$pkg" otp-verify
    ui_wait_text "Set up your PIN"; ui_digits "$pkg" "$PIN"
    ui_wait_text "Confirm your PIN"; ui_digits "$pkg" "$PIN"
    ui_wait biometric-offer-skip; ui_tap "$pkg" biometric-offer-skip
    ui_wait balance
    adb shell am force-stop "$pkg"; sleep 2
    adb shell am start -W -n "$pkg/$ACTIVITY" >/dev/null
    ui_wait unlock
    : >"$OUT/coords-$build.txt"
    for d in 0 1 2 3 4 5 6 7 8 9; do echo "$d $(ui_center "pin-key-$d")" >>"$OUT/coords-$build.txt"; done
    adb shell am force-stop "$pkg"
    # A Play install compiles from the APK's profile: no runtime profile from onboarding.
    adb shell pm art clear-app-profiles "$pkg" >/dev/null
    r=$(adb shell am broadcast -a androidx.profileinstaller.action.INSTALL_PROFILE \
      "$pkg/androidx.profileinstaller.ProfileInstallReceiver" | tr -d '\r' | sed -nE 's/.*result=(-?[0-9]+).*/\1/p')
    [ "$r" = 1 ] || { echo "✗ $build: INSTALL_PROFILE returned '$r', expected 1" >&2; exit 1; }
    adb shell cmd package compile -f -m speed-profile "$pkg" >/dev/null
    filter=$(compiler_filter "$pkg")
    [ "$filter" = speed-profile ] || { echo "✗ $build: compiler filter '$filter'" >&2; exit 1; }
    cat >"$OUT/compile-$build.json" <<JSON
{ "build": "$build", "installProfileResult": $r, "filterAfterCompile": "$filter",
  "apkSha256": "$(shasum -a 256 "$apk" | cut -d' ' -f1)", "at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)" }
JSON
    echo "  $build: onboarded, speed-profile from the APK's profile, keypad read"
  done
  exit 0
fi

for build in jsCore kmpCore; do
  [ -f "$OUT/compile-$build.json" ] || { echo "✗ run prepare first" >&2; exit 1; }
done

# Do Not Disturb with pop-ups hidden, and the phone's state (§4.2): device-info.sh fails otherwise.
[ -f "$OUT/../device.json" ] || "$HERE/device-info.sh" "$OUT/.."

up=$(adb shell cut -d. -f1 /proc/uptime | tr -d '\r')
if [ "$up" -lt "$MIN_UPTIME_S" ]; then
  echo "▸ uptime ${up}s: idle $((MIN_UPTIME_S - up))s until ${MIN_UPTIME_S}s"
  sleep $((MIN_UPTIME_S - up))
fi

cool_down() {
  local t; t=$(battery_c)
  while awk -v t="$t" -v c="$COOL_C" 'BEGIN {exit !(t > c)}'; do
    echo "  cooling: battery $t °C > $COOL_C °C"
    adb shell input keyevent KEYCODE_HOME
    sleep 30
    t=$(battery_c)
  done
  echo "$t"
}

header="round,build,startC,start,verified,homeShown,homeDrawn,verifyMs,homeMs,totalMs"
[ -f "$OUT/$MODE.csv" ] || echo "$header" >"$OUT/$MODE.csv"
[ -f "$OUT/$MODE-warmup.csv" ] || echo "$header" >"$OUT/$MODE-warmup.csv"
[ "$MODE" = pin ] && START=unlock-start VERIFIED=pin-verified || { START=biometric-start; VERIFIED=biometric-verified; }

run_round() { # <label> <build> <csv>
  local label=$1 build=$2 csv=$3 pkg temp since fully line
  pkg=$(pkg_of "$build")
  temp=$(cool_down)
  adb shell input keyevent KEYCODE_WAKEUP
  adb shell am force-stop "$pkg"
  sleep 2
  adb logcat -c
  since=$("$HERE/foreground.sh" mark)
  adb shell am start -W -n "$pkg/$ACTIVITY" >/dev/null
  fully=""
  for _ in $(seq 1 30); do
    fully=$(adb logcat -d -s ActivityTaskManager:I | tr -d '\r' | grep -oE "Fully drawn $pkg/[^:]*: \+[0-9sm]+" | tail -1 || true)
    [ -n "$fully" ] && break
    sleep 0.5
  done
  [ -n "$fully" ] || { echo "✗ $label $build: the lock screen never fully drawn" >&2; exit 1; }
  sleep 2
  if [ "$MODE" = pin ]; then
    local d
    in_front "$pkg" || { echo "✗ $label $build: $pkg isn't in front: not tapping" >&2; exit 1; }
    for d in $(grep -o . <<<"$PIN"); do
      adb shell input tap $(awk -v d="$d" '$1 == d {print $2, $3}' "$OUT/coords-$build.txt")
    done
    sleep 4
  else
    echo "  ▸ $label $build: touch the fingerprint sensor when the prompt shows"
  fi
  line=""
  for _ in $(seq 1 "$([ "$MODE" = pin ] && echo 10 || echo 60)"); do
    ui_dump
    line=$(marks_label)
    [[ "$line" == *home-drawn=* ]] && break
    sleep 1
  done
  [[ "$line" == *home-drawn=* ]] || { echo "✗ $label $build: no unlock marks on Home" >&2; exit 1; }
  # Biometric rounds expect input on the system fingerprint prompt (and only there).
  if [ "$MODE" = pin ]; then
    "$HERE/foreground.sh" check "$pkg" "$since"
  else
    "$HERE/foreground.sh" check "$pkg" "$since" ' input_interaction: Interaction with: Window:[0-9a-f]+ type=2009 BiometricPrompt,'
  fi
  # Home must be the normal one: no offline or stale notice (airplane mode can't cause one).
  if grep -q 'resource-id="home-error"' "$UI"; then echo "✗ $label $build: Home shows a notice (home-error)" >&2; exit 1; fi
  echo "$line" >"$OUT/raw/$MODE-$label-$build.txt"
  python3 - "$line" "$START" "$VERIFIED" "$label" "$build" "$temp" >>"$csv" <<'PY'
import sys
line, start, verified, label, build, temp = sys.argv[1:]
m = dict(p.split("=") for p in line.split(";") if "=" in p)
for k in (start, verified, "home-shown", "home-drawn"):
    if k not in m:
        sys.exit(f"missing mark {k} in {line}")
s, v, hs, hd = (float(m[k]) for k in (start, verified, "home-shown", "home-drawn"))
print(f"{label},{build},{temp},{s:.1f},{v:.1f},{hs:.1f},{hd:.1f},{v - s:.1f},{hd - v:.1f},{hd - s:.1f}")
PY
  echo "  $label $build: $(tail -1 "$csv" | cut -d, -f8-10 | tr ',' ' ') ms (verify home total), battery $temp °C"
  adb shell am force-stop "$pkg"
}

order() { [ $(($1 % 2)) -eq 1 ] && echo "jsCore kmpCore" || echo "kmpCore jsCore"; }

echo "▸ $MODE: $WARMUP warm-up round(s), not counted"
for ((w = 1; w <= WARMUP; w++)); do # not seq: on macOS `seq 1 0` counts down
  for build in $(order "$w"); do run_round "w$w" "$build" "$OUT/$MODE-warmup.csv"; done
done
echo "▸ $MODE: $ROUNDS counted rounds"
for ((r = 1; r <= ROUNDS; r++)); do
  for build in $(order "$r"); do run_round "$r" "$build" "$OUT/$MODE.csv"; done
done
for build in jsCore kmpCore; do
  filter=$(compiler_filter "$(pkg_of $build)")
  [ "$filter" = speed-profile ] || { echo "✗ $build: compiler filter is '$filter' after the rounds (background dexopt?)" >&2; exit 1; }
done
echo "▸ done: $OUT/$MODE.csv"
