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
adb install -r "$apk"

flows=(
  apps/mobile/e2e/onboarding.yaml
  apps/mobile/e2e/transfer-success.yaml
  apps/mobile/e2e/transfer-failure-retry.yaml
  apps/mobile/e2e/offline-home.yaml
  benchmarks/maestro/bm-01-start.yaml
)
failed=()
for flow in "${flows[@]}"; do
  name=$(basename "$flow" .yaml)
  echo "::group::$name"
  start=$SECONDS
  if maestro test -e APP_ID="$app" -e PIN="$pin" --format JUNIT --output "$out/$name.xml" \
      --debug-output "$out/$name" "$flow"; then
    echo "✓ $name ($((SECONDS - start)) s)"
  else
    echo "::error title=Maestro $flavor::$name failed"
    failed+=("$name")
  fi
  echo "::endgroup::"
  # Without onboarding there's no PIN: the other flows can't pass.
  if [[ $name == onboarding && ${#failed[@]} -gt 0 ]]; then break; fi
done

if [[ ${#failed[@]} -gt 0 ]]; then
  echo "Failed: ${failed[*]}"
  exit 1
fi
echo "All ${#flows[@]} flows passed ($flavor)."
