#!/usr/bin/env bash
M=$(dirname "$0"); P=com.pocketly.kmp
inst() { adb uninstall $P >/dev/null 2>&1; adb install "$M/$1.apk" >/dev/null
  if [ "$2" = profile ]; then adb shell am broadcast -a androidx.profileinstaller.action.INSTALL_PROFILE $P/androidx.profileinstaller.ProfileInstallReceiver >/dev/null; adb shell cmd package compile -f -m speed-profile $P >/dev/null
  else adb shell cmd package compile -f -m verify $P >/dev/null; fi
  adb shell am start -W -n $P/com.pocketly.MainActivity -e pocketly.skipLock true >/dev/null; sleep 4; }
for v in "$@"; do set -- $v; inst $1 $2; for i in 1 2; do echo "$1 $2: $("$M/sp.sh")"; done; done
