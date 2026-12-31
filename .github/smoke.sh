#!/usr/bin/env bash
# Installs the app on the virtual phone, opens it, starts the background checker, and fails if anything crashed.
set -ex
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
adb logcat -d > log.txt
grep -E "chromium.*CONSOLE|AndroidRuntime" log.txt | head -40 || true
if grep -E "FATAL EXCEPTION|Uncaught|ANR in in.algoveda" log.txt; then exit 1; fi
adb shell pidof in.algoveda.app
