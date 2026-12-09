#!/usr/bin/env bash
# NFR-TEST-04 on an Android emulator (CI: .github/workflows/e2e-android.yml). Installs a perf APK
# and runs the four required flows in order (onboarding first: it sets the PIN the others unlock
# with), then BM-01's smoke flow. Each flow writes a JUnit report and, on failure, Maestro's
# screenshots and logs under <out dir>/<flow>.
#   apps/mobile/e2e/run-ci.sh <jsCore|kmpCore> <apk> <out dir>
# Emulators run in CI only; locally, device checks are on a real phone.
set -euo pipefail

flavor=$1 apk=$2 out=$3
case $flavor in
  jsCore) app=com.pocketly.js ;;
  kmpCore) app=com.pocketly.kmp ;;
  *) echo "usage: run-ci.sh <jsCore|kmpCore> <apk> <out dir>" >&2; exit 2 ;;
esac
pin=482915 # Pocketly's in-app test PIN (the one the bench sessions use), never a device PIN

cd "$(dirname "$0")/../../.."
mkdir -p "$out"

# A CI emulator is slow right after boot: the launcher can go "not responding" while the APK is
# installed and compiled, and its dialog covers the app (seen in CI). Wait for the boot, then turn
# error and ANR dialogs off (this throwaway emulator only) and close any that are open.
adb wait-for-device
adb shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 1; done'
adb shell settings put global hide_error_dialogs 1
close_dialogs() { adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null 2>&1 || true; }

adb install -r "$apk"
close_dialogs
adb shell input keyevent KEYCODE_HOME

flows=(
  apps/mobile/e2e/onboarding.yaml
  apps/mobile/e2e/transfer-success.yaml
  apps/mobile/e2e/transfer-failure-retry.yaml
  apps/mobile/e2e/offline-home.yaml
  benchmarks/maestro/bm-01-start.yaml
)
# On a failure: what was on screen, the view tree, the app's log, and Maestro's own output, all
# in the artifact, and the reason printed outside the collapsed log group.
evidence() {
  local dir=$1
  mkdir -p "$dir"
  adb exec-out screencap -p > "$dir/screen.png" || true
  adb exec-out uiautomator dump --compressed /dev/tty > "$dir/hierarchy.xml" 2>/dev/null || true
  adb shell dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' > "$dir/focus.txt" || true
  adb logcat -d -t 2000 > "$dir/logcat.txt" || true
}

adb logcat -c || true
failed=()
for flow in "${flows[@]}"; do
  name=$(basename "$flow" .yaml)
  close_dialogs
  echo "::group::$name"
  start=$SECONDS
  if maestro test -e APP_ID="$app" -e PIN="$pin" --format JUNIT --output "$out/$name.xml" \
      --debug-output "$out/$name/debug" --test-output-dir "$out/$name/output" --flatten-debug-output \
      "$flow" 2>&1 | tee "$out/$name.log"; then
    echo "✓ $name ($((SECONDS - start)) s)"
    echo "::endgroup::"
  else
    echo "::endgroup::"
    evidence "$out/$name"
    echo "::error title=Maestro $flavor::$name failed after $((SECONDS - start)) s"
    echo "--- $name: last lines of Maestro's output"
    tail -n 40 "$out/$name.log"
    echo "--- $name: focused window"
    cat "$out/$name/focus.txt" || true
    echo "--- $name: React Native / Pocketly log lines"
    grep -E "ReactNativeJS|Pocketly|AndroidRuntime|FATAL" "$out/$name/logcat.txt" | tail -n 40 || true
    failed+=("$name")
  fi
  # Without onboarding there's no PIN: the other flows can't pass.
  if [[ $name == onboarding && ${#failed[@]} -gt 0 ]]; then break; fi
done

if [[ ${#failed[@]} -gt 0 ]]; then
  echo "Failed: ${failed[*]}"
  exit 1
fi
echo "All ${#flows[@]} flows passed ($flavor)."
