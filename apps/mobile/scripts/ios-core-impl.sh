# Sourced by the "Bundle React Native code and images" build phase (Pocketly.xcodeproj) before
# React Native's bundling script: bundle the core that the installed Pods link.
#
# iOS has no flavors. `pod install` links the KMP core only with CORE_IMPL=kmp
# (react-native.config.js), and the release bundle picks its core from CORE_IMPL again at build
# time (metro.config.js), defaulting to js. A jsCore bundle on kmpCore Pods (or the reverse)
# builds fine and crashes at launch ("Base module not found"). So read the Pods' choice from
# CocoaPods' own Pods/Manifest.lock and export it, and fail the build if CORE_IMPL is set to the
# other core. (Not in ios/.xcode.env: that file is machine-local and git-ignored.)
#
# POSIX sh; expects Xcode's PODS_ROOT. Check by hand:
#   PODS_ROOT=apps/mobile/ios/Pods sh -c '. apps/mobile/scripts/ios-core-impl.sh; echo $CORE_IMPL'

if [ -n "${PODS_ROOT:-}" ] && [ -f "$PODS_ROOT/Manifest.lock" ]; then
  if grep -q '^  - PocketlyCoreKmp ' "$PODS_ROOT/Manifest.lock"; then
    pocketly_pods_core=kmp
  else
    pocketly_pods_core=js
  fi
  if [ -n "${CORE_IMPL:-}" ] && [ "$CORE_IMPL" != "$pocketly_pods_core" ]; then
    if [ "$CORE_IMPL" = kmp ]; then pocketly_fix='CORE_IMPL=kmp bundle exec pod install'; else pocketly_fix='bundle exec pod install'; fi
    echo "error: CORE_IMPL=$CORE_IMPL, but the Pods link the $pocketly_pods_core core. Run \`$pocketly_fix\` in apps/mobile/ios first, or build without CORE_IMPL." >&2
    exit 1
  fi
  export CORE_IMPL="$pocketly_pods_core"
  echo "Pocketly: bundling core $CORE_IMPL (from Pods/Manifest.lock)"
else
  echo "warning: Pocketly: no Pods/Manifest.lock; bundling core ${CORE_IMPL:-js} from CORE_IMPL" >&2
fi
