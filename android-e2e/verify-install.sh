#!/usr/bin/env bash
# The new APK must install next to the old one without removing it, start, and accept an update in place.
set -euo pipefail
adb install old.apk
adb install new.apk
adb shell pm list packages | grep qadaa
[ "$(adb shell pm list packages | grep -c qadaa)" = 2 ]
echo "PASS: installed beside 1.1.0, nothing removed"
adb shell am start -W -n com.regm2025.qadaa.sender/com.regm2025.qadaasms.MainActivity
sleep 5
adb shell pidof com.regm2025.qadaa.sender
echo "PASS: the signed release starts"
adb install -r new.apk
echo "PASS: reinstall over itself keeps the same signature"
