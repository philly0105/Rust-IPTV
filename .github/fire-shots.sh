#!/bin/bash
# Temporary: walks the app with a remote's keys on the Android TV emulator and prints each screen
# into the log as base64 (read back with the job's log).
P=com.philly.tsrustiptv.tv
A=$P/com.philly.tsrustiptv.tv.MainActivity
mkdir -p /tmp/shots
k() { for x in "$@"; do adb shell input keyevent "$x"; sleep 0.35; done; }
U=DPAD_UP; D=DPAD_DOWN; L=DPAD_LEFT; R=DPAD_RIGHT; C=DPAD_CENTER; B=BACK; M=MENU
shot() {
  sleep "${2:-1.8}"
  adb exec-out screencap -p > /tmp/shots/$1.png
  cwebp -quiet -q 80 -resize 1280 720 /tmp/shots/$1.png -o /tmp/shots/$1.webp || return 0
  echo "@@SHOT $1"; base64 -w 4000 /tmp/shots/$1.webp; echo "@@END"
}
launch() { adb shell am force-stop $P; adb shell am start -W -n $A "$@" | grep -E "TotalTime|Error"; }
# A fresh start on Home, then along the bar to the tab at $1 (0 is Home).
tab() { launch; sleep 7; k $U $U; for i in $(seq 1 "$1"); do k $R; done; sleep 4; }
# Both demo sources.
demo() { launch; sleep 5; k $R $R $C; sleep 12; launch --ez streamingDemo true; sleep 22; }

adb install -r fire/app/build/outputs/apk/debug/app-debug.apk
adb shell cmd package compile -m speed -f $P
adb shell settings put system screen_off_timeout 1800000
adb logcat -c
source .github/fire-walk-$1.sh
echo "@@LOG"; adb logcat -d -v brief '*:E' | grep -E "AndroidRuntime|$P" | head -60; echo "@@ENDLOG"
