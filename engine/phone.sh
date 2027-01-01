#!/usr/bin/env bash
# On the virtual phone: install the app, hand it the system, and let the app itself unpack and run it.
set -x
app=in.algoveda.app
dir=/data/data/$app/files
report() { adb logcat -d > log.txt || true; grep -E "AlgovedaEngine|FATAL|AndroidRuntime|avc: +denied.*algoveda" log.txt | head -60 | cut -c1-250; }
adb install android/app/build/outputs/apk/debug/app-debug.apk || exit 1
adb root; sleep 5
adb shell am start -W -n $app/.MainActivity
sleep 5
adb push rootfs.tar.gz /data/local/tmp/rootfs.tar.gz >/dev/null
adb shell "mkdir -p $dir && cp /data/local/tmp/rootfs.tar.gz $dir/ && chown -R \$(stat -c %u:%g /data/data/$app) $dir && restorecon -R $dir && rm /data/local/tmp/rootfs.tar.gz"
adb logcat -c
adb shell am broadcast -a $app.ENGINE -n $app/.BootReceiver
for i in $(seq 1 90); do
  sleep 10
  adb logcat -d -s AlgovedaEngine | grep -qE "AlgovedaEngine: exit" && break
done
report
# the job log needs a sign-in to read; these notes on the run do not
echo "::notice::$(grep -E 'AlgovedaEngine|avc: +denied.*(proot|algoveda)' log.txt | tail -14 | sed 's/^.*AlgovedaEngine: //' | cut -c1-200 | tr '\n' '~')"
grep -q "AlgovedaEngine: exit 0 " log.txt
