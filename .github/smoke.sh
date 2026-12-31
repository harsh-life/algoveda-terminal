#!/usr/bin/env bash
# Installs the app on the virtual phone, opens it, starts the background checker, and fails if anything crashed.
set -ex
# job logs need a sign-in to read; what went wrong is also written as a note on the run, which does not
report() {
  adb logcat -d > log.txt || true
  echo "::error::failed at line $1: $(grep -E 'AndroidRuntime|FATAL|ANR in in.algoveda|CONSOLE|in\.algoveda.*(Exception|Error)' log.txt | head -14 | cut -c1-220 | tr '\n' '~')"
}
trap 'report $LINENO' ERR
adb install algoveda.apk
adb shell pm grant in.algoveda.app android.permission.POST_NOTIFICATIONS
adb logcat -c
adb shell am start -W -n in.algoveda.app/.MainActivity
sleep 25
adb exec-out screencap -p > phone.png
adb root
sleep 5
adb shell am start-foreground-service -n in.algoveda.app/.LiveService
sleep 10
adb shell am broadcast -a android.intent.action.MY_PACKAGE_REPLACED -n in.algoveda.app/.BootReceiver
sleep 5
adb shell am broadcast -a android.appwidget.action.APPWIDGET_UPDATE -n in.algoveda.app/.Widget
adb shell am broadcast -a in.algoveda.app.SELFTEST -n in.algoveda.app/.BootReceiver
sleep 25
adb logcat -d > log.txt
# NSE may refuse a build server's address, so this is reported and does not fail the build
echo "::notice::$(grep -E 'Algoveda *: NSE' log.txt | tail -1 | cut -c1-220)"
grep -E "chromium.*CONSOLE|AndroidRuntime" log.txt | head -40 || true
if grep -E "FATAL EXCEPTION|CONSOLE.*Uncaught|ANR in in.algoveda" log.txt; then report $LINENO; exit 1; fi
adb shell pidof in.algoveda.app
