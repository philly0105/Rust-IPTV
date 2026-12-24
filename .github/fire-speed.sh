#!/bin/bash
# Temporary: frame times over the same steps for three builds on one emulator, split into the app's
# own work on a frame (ui) and drawing it (draw), which the emulator does without a graphics chip.
P=com.philly.tsrustiptv.tv
A=$P/com.philly.tsrustiptv.tv.MainActivity
U=DPAD_UP; D=DPAD_DOWN; L=DPAD_LEFT; R=DPAD_RIGHT; C=DPAD_CENTER; B=BACK
k() { for x in "$@"; do adb shell input keyevent "$x"; sleep "${GAP:-0.25}"; done; }
grab() { adb shell dumpsys gfxinfo $P framestats >> /tmp/frames.txt; adb shell dumpsys gfxinfo $P reset > /dev/null; }
clean() { rm -f /tmp/frames.txt; adb shell dumpsys gfxinfo $P reset > /dev/null; }
sums() { python3 - "$1" <<'PY'
import sys
ui=[];dr=[];tot=[];h=None
for l in open('/tmp/frames.txt'):
    c=l.strip().split(',')
    if 'IntendedVsync' in c: h={n:i for i,n in enumerate(c)}; continue
    if h and len(c)>12 and c[0].isdigit():
        g=lambda n:int(c[h[n]])
        if g('FrameCompleted')<=0 or g('FrameCompleted')>2**62: continue
        ui.append((g('SyncQueued')-g('HandleInputStart'))/1e6); dr.append((g('FrameCompleted')-g('SyncStart'))/1e6)
def q(v,p): v=sorted(v); return round(v[min(len(v)-1,int(len(v)*p))],1) if v else None
print(sys.argv[1],'frames',len(ui),'ui p50/p90/p95/max',q(ui,.5),q(ui,.9),q(ui,.95),q(ui,1),'over16ms',sum(x>16 for x in ui),'draw p50/p90',q(dr,.5),q(dr,.9))
PY
}
one() {
  adb install -r -d $1.apk > /dev/null; adb shell cmd package compile -m speed -f $P > /dev/null
  adb shell am force-stop $P; adb shell am start -W -n $A > /dev/null; sleep 7
  k $U $U $R $R $R; sleep 5; k $D; [ "$1" = before ] && k $R || k $D; sleep 2
  clean; for i in 1 2; do k $R $R $R; grab; k $R $R $R; grab; k $D $L $L; grab; k $L $L $L; grab; k $L $U; grab; done; sums "$1 wall"
  k $B $B $U $U $U; k $L $L $L $L $L; sleep 3; clean
  for i in 1 2; do for x in $R $R $R $R $L $L $L $L; do k $x; sleep 1.2; grab; done; done; sums "$1 tabs"
}
adb install -r before.apk > /dev/null
adb shell am start -W -n $A > /dev/null; sleep 6; k $R $R $C; sleep 12
adb shell am force-stop $P; adb shell am start -n $A --ez streamingDemo true > /dev/null; sleep 40
echo "@@SPEED"; one before; one mid; one after; one before; one mid; one after; echo "@@ENDSPEED"
