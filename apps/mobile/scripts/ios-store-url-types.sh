#!/bin/sh
# Run by the "Store build: drop the developer link scheme" build phase (Pocketly.xcodeproj), the
# last phase, after Info.plist is processed and before Xcode signs the app (ADR-0025).
#
# A store build (POCKETLY_DEV_TOOLS=NO) leaves the developer tools out of the JS bundle
# (metro.config.js), and here it unregisters the `pocketly` URL scheme that only the
# pocketly://dev/… links use (ADR-0008; QR codes are parsed in the app, not opened as links,
# ADR-0016). Only the URL type that lists `pocketly` goes: another URL type (a library may add one)
# stays. Fails the build if there is no such entry, so a renamed scheme can't slip through
# unnoticed.
#
# POSIX sh; expects Xcode's TARGET_BUILD_DIR and INFOPLIST_PATH. Check the result with
#   plutil -p <App>.app/Info.plist
set -e

[ "${POCKETLY_DEV_TOOLS:-YES}" = NO ] || exit 0

plist="$TARGET_BUILD_DIR/$INFOPLIST_PATH"
buddy=/usr/libexec/PlistBuddy
[ -f "$plist" ] || { echo "error: Pocketly store build: no Info.plist at $plist" >&2; exit 1; }

removed=0
i=0
while "$buddy" -c "Print :CFBundleURLTypes:$i" "$plist" >/dev/null 2>&1; do
  if "$buddy" -c "Print :CFBundleURLTypes:$i:CFBundleURLSchemes" "$plist" 2>/dev/null |
    grep -qx '[[:space:]]*pocketly[[:space:]]*'; then
    "$buddy" -c "Delete :CFBundleURLTypes:$i" "$plist"
    removed=$((removed + 1))
  else
    i=$((i + 1))
  fi
done

if [ "$removed" -eq 0 ]; then
  echo "error: Pocketly store build: no CFBundleURLTypes entry for the pocketly scheme in $plist" >&2
  exit 1
fi
# An empty array is what's left when `pocketly` was the only URL type: drop the key.
if ! "$buddy" -c "Print :CFBundleURLTypes:0" "$plist" >/dev/null 2>&1; then
  "$buddy" -c "Delete :CFBundleURLTypes" "$plist"
fi
echo "Pocketly: store build, removed the pocketly URL scheme from Info.plist ($removed entry)"
