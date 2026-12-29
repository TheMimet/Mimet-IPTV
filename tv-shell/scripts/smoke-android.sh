#!/usr/bin/env bash
# Mimet: runs the player's and the downloads' device tests on the connected emulator and prints
# small screenshots into the log, readable without downloading artifacts.
set -uo pipefail
cd "$(dirname "$0")/../android"
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell am instrument -w -e class org.tvshell.iptvnator.ui.MimetPlayerSmokeTest,org.tvshell.iptvnator.ui.MimetVoiceSmokeTest,org.tvshell.iptvnator.mimet.MimetDownloadSmokeTest,org.tvshell.iptvnator.mimet.MimetWidgetSmokeTest \
    com.mimet.iptv.test/androidx.test.runner.AndroidJUnitRunner | tee smoke.txt
rm -rf smoke && adb pull /sdcard/Android/data/com.mimet.iptv/files/smoke smoke >/dev/null 2>&1
for picture in smoke/*.jpg; do
    [ -f "$picture" ] || continue
    echo "SMOKE-IMAGE $(basename "$picture") $(base64 -w0 "$picture")"
done
grep -q '^OK (' smoke.txt || { adb logcat -d -s AndroidRuntime:E TestRunner:E | tail -60; exit 1; }
