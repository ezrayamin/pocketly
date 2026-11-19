#!/usr/bin/env bash
# mechanism check: <apk> <mode verify|profile>
set -uo pipefail
APK=$1; MODE=$2; PKG=com.pocketly.kmp
adb uninstall $PKG >/dev/null 2>&1; adb install "$APK" >/dev/null
if [ "$MODE" = profile ]; then
  r=$(adb shell am broadcast -a androidx.profileinstaller.action.INSTALL_PROFILE $PKG/androidx.profileinstaller.ProfileInstallReceiver | tr -d '\r' | sed -nE 's/.*result=(-?[0-9]+).*/\1/p')
  adb shell cmd package compile -f -m speed-profile $PKG >/dev/null
else r=-; adb shell cmd package compile -f -m verify $PKG >/dev/null; fi
filter=$(adb shell pm art dump $PKG | tr -d '\r' | sed -nE 's/.*arm64: \[status=([^]]+)\].*/\1/p' | head -1)
ctime=$(adb shell dumpsys package $PKG | tr -d '\r' | sed -n '/Compiler stats:/,+3p' | sed -nE 's/.*base.apk - ([0-9]+).*/\1/p' | tail -1)
adb shell pm dump-profiles --dump-classes-and-methods $PKG >/dev/null 2>&1
refm=$(adb shell cat /data/misc/profman/$PKG-primary.prof.txt 2>/dev/null | grep -c -- '->')
oat=""
for i in 1 2 3; do
  adb shell am force-stop $PKG; sleep 2
  adb shell am start -W -n $PKG/com.pocketly.MainActivity -e pocketly.skipLock true >/dev/null; sleep 5
  oat="$oat $(adb shell dumpsys meminfo $PKG | tr -d '\r' | awk '/\.oat mmap/ {print $3"/"$5"/"$7}')"
done
adb shell am force-stop $PKG
echo "mode=$MODE installResult=$r filter=$filter compileMs=$ctime refMethods=$refm oat(Pss/PrivClean/Rss)=$oat"
