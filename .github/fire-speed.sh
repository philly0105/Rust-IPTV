#!/bin/bash
# Temporary: the app before and after this branch on one emulator: cold starts to the first full Home
# and frame times over the same number of steps.
P=com.philly.tsrustiptv.tv
A=$P/com.philly.tsrustiptv.tv.MainActivity
U=DPAD_UP; D=DPAD_DOWN; L=DPAD_LEFT; R=DPAD_RIGHT; C=DPAD_CENTER; B=BACK
k() { for x in "$@"; do adb shell input keyevent "$x"; sleep 0.25; done; }
cold() {
  adb shell am force-stop $P; sleep 2; adb logcat -c
  adb shell am start -W -n $A > /dev/null; sleep 4
  adb logcat -d -s ActivityTaskManager:I | grep -oE "(Displayed|Fully drawn) $P[^+]*\+[0-9a-z]+" | sed "s/^/$1 /"
}
frames() {
  adb shell dumpsys gfxinfo $P | grep -E "Total frames|Janky frames:|50th|90th|95th|99th" | tr '\n' ' ' | sed "s/^/$1 /"; echo
  adb shell dumpsys gfxinfo $P reset > /dev/null
}
steps() { for i in 1 2 3; do k $R $R $R $R $R $R $D $L $L $L $L $L $L $U; done; }
one() {
  adb install -r -d $1.apk > /dev/null; adb shell cmd package compile -m speed -f $P > /dev/null
  cold $1; cold $1; cold $1; cold $1; cold $1; cold $1
  adb shell dumpsys gfxinfo $P reset > /dev/null
  k $D $D; steps; frames "$1 home"
  k $B $B; k $U $U $U; k $R $R $R; sleep 5; k $D; [ "$1" = before ] && k $R || k $D; sleep 1
  adb shell dumpsys gfxinfo $P reset > /dev/null
  steps; frames "$1 movies"
  k $B $B $U $U $U; k $L $L $L $L $L; sleep 3; adb shell dumpsys gfxinfo $P reset > /dev/null
  for i in 1 2 3; do k $R; sleep 1; k $R; sleep 1; k $R; sleep 1; k $R; sleep 1; k $L; sleep 1; k $L; sleep 1; k $L; sleep 1; k $L; sleep 1; done; frames "$1 tabs"
  adb shell dumpsys meminfo $P | grep -E "TOTAL PSS" | sed "s/^/$1 /"
}
adb install -r before.apk > /dev/null
adb shell am start -W -n $A > /dev/null; sleep 6; k $R $R $C; sleep 12
adb shell am force-stop $P; adb shell am start -n $A --ez streamingDemo true > /dev/null; sleep 40
echo "@@SPEED"; one before; one after; one before; one after; echo "@@ENDSPEED"
