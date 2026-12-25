#!/usr/bin/env bash
# Installs the real APK on an emulator and checks what Android itself reports.
set -euo pipefail
PKG=com.regm2025.qadaa.sender
node android-e2e/mock-server.mjs & SERVER=$!
trap 'kill $SERVER' EXIT
sleep 1
queue() { curl -sf localhost:8080/queue -d "{\"id\":\"$1\",\"phone\":\"5554\",\"message\":\"$2\"}" >/dev/null; }
acked() { curl -sf localhost:8080/state | grep -q "\"id\":\"$1\",\"status\":\"$2\""; }
wait_ack() { for _ in $(seq 1 "$3"); do acked "$1" "$2" && return 0; sleep 2; done; echo "FAIL: no '$2' for $1"; curl -s localhost:8080/state; adb logcat -d | grep -iE "qadaa|AndroidRuntime" | tail -60; return 1; }
tap() {
 for _ in $(seq 1 15); do
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null; adb pull /sdcard/ui.xml ui.xml >/dev/null
  XY=$(python3 - "$1" <<'PY'
import re,sys,xml.etree.ElementTree as E
for n in E.parse('ui.xml').iter('node'):
    if sys.argv[1] in n.get('text',''):
        a,b,c,d=map(int,re.findall(r'\d+',n.get('bounds')));print((a+c)//2,(b+d)//2);break
PY
)
  [ -n "$XY" ] && { adb shell input tap $XY; return 0; }
  adb shell input swipe 300 900 300 400; sleep 2
 done
 echo "FAIL: button '$1' not found"; return 1
}

adb install -g app/build/outputs/apk/debug/app-debug.apk
adb shell dumpsys deviceidle whitelist +$PKG >/dev/null
# A long Arabic text, so Android splits it into several parts like a real reminder.
queue m1 "السلام عليكم زبون تجريبي، نذكّركم بأن المبلغ المتبقي عليكم 350.00 ريال. وشكراً لكم. هذه رسالة اختبار طويلة."
adb shell "am start -W -a android.intent.action.VIEW -d 'qadaa://pair?token=test-token-test-token-test-token-1234' $PKG" >/dev/null
sleep 3
tap "حفظ الربط"
wait_ack m1 sent 60
echo "PASS: Android SmsManager reported RESULT_OK (app open)"

# Leave the app, remove it from the screen and turn the screen off: the service must still send.
adb shell input keyevent KEYCODE_HOME
adb shell input keyevent KEYCODE_SLEEP
sleep 20
queue m2 "background test"
wait_ack m2 sent 90
echo "PASS: sent while the app was in the background with the screen off"

# After a reboot, without opening the app.
adb reboot
adb wait-for-device
until [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = "1" ]; do sleep 3; done
queue m3 "after reboot"
wait_ack m3 sent 150
echo "PASS: sent after a reboot without opening the app"

# With the mobile network gone (data link to the server still up) Android must report failure, not success.
adb emu gsm voice unregistered
sleep 15
queue m4 "no mobile network"
wait_ack m4 failed 120
echo "PASS: Android reported failure when there was no mobile network"
adb emu gsm voice home

echo "--- what Android reported"; curl -s localhost:8080/state; echo
echo "--- SMS received by the emulator (sent to its own number)"
adb root >/dev/null && sleep 3
adb shell content query --uri content://sms/inbox --projection address:body || true
