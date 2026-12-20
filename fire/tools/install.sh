#!/bin/sh
# Installs an APK on a Fire TV and compiles it there, so the app runs as machine code from its
# first start. A plain `adb install` leaves a sideloaded app interpreted until the TV's idle job
# gets to it, and every update starts that over. tools/install.ps1 is the same for PowerShell.
#
#   sh tools/install.sh <apk> <tv address:port> [speed|speed-profile]
#   sh tools/install.sh app/build/outputs/apk/release/app-release.apk 192.168.1.50:5555
#
# speed (the default) compiles all of the app and needs nothing from it. speed-profile compiles
# only what the baseline profile in the APK names (the app's own code and the libraries it leans
# on): less code in memory, and the Compose code outside the profile stays interpreted.
# README.md, "Install on a Fire TV", says why speed is the default.
#
# Needs adb (on PATH or in the Android SDK) and the SDK's build-tools, which read the package name
# from the APK; the SDK is found through ANDROID_HOME or ANDROID_SDK_ROOT.
set -eu

if [ $# -lt 2 ] || [ $# -gt 3 ]; then
    echo "usage: sh tools/install.sh <apk> <tv address:port> [speed|speed-profile]" >&2
    exit 2
fi
apk=$1
tv=$2
mode=${3:-speed}
case $mode in
    speed | speed-profile) ;;
    *) echo "The mode is speed or speed-profile, not $mode." >&2; exit 2 ;;
esac
[ -f "$apk" ] || { echo "No APK at $apk." >&2; exit 2; }

sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
aapt2=$(ls "$sdk"/build-tools/*/aapt2 "$sdk"/build-tools/*/aapt2.exe 2>/dev/null | sort -V | tail -n 1)
[ -n "$aapt2" ] || { echo "No aapt2 under the SDK's build-tools: set ANDROID_HOME to the Android SDK." >&2; exit 2; }
if command -v adb >/dev/null 2>&1; then adb=adb; else adb=$sdk/platform-tools/adb; fi

# -PidSuffix builds have a package name of their own.
pkg=$("$aapt2" dump packagename "$apk" | tr -d '\r')
[ -n "$pkg" ] || { echo "Could not read the package name from $apk." >&2; exit 2; }
echo "Installing $pkg on $tv"

"$adb" connect "$tv"
# -s: only this TV, whatever else adb is connected to.
"$adb" -s "$tv" install -r "$apk"

if [ "$mode" = speed-profile ]; then
    # The system does not read the profile of an APK that adb installed: the app's profile
    # installer copies it to where the compiler looks. A just installed app counts as stopped.
    sent=$("$adb" -s "$tv" shell am broadcast --include-stopped-packages \
        -a androidx.profileinstaller.action.INSTALL_PROFILE "$pkg/androidx.profileinstaller.ProfileInstallReceiver" | tr -d '\r')
    echo "$sent"
    # result=1 is the installer's answer that the profile is written (2: it already was). Without
    # one a TV up to Fire OS 8 compiles nothing and still reports speed-profile below.
    if ! echo "$sent" | grep -E -q 'result=[12]([^0-9]|$)'; then
        echo "The app is installed, but its baseline profile was not, so speed-profile would compile nothing: run this again with speed." >&2
        exit 1
    fi
fi
echo "Compiling ($mode); this takes up to a minute on a Stick"
# A refusal shows in the state read below.
"$adb" -s "$tv" shell cmd package compile -m "$mode" -f "$pkg" || true

# What the TV now holds: `[status=speed]` on Fire OS 7 and 8, `compilation_filter=speed` on Fire OS 6.
state=$("$adb" -s "$tv" shell dumpsys package dexopt | tr -d '\r' | grep -F -A 3 "[$pkg]" || true)
echo "$state"
if ! echo "$state" | grep -E -q "(status|compilation_filter)=$mode[],]"; then
    echo "The app is installed, but the TV did not compile it to $mode: it runs interpreted until the TV's idle job compiles it." >&2
    exit 1
fi
echo "Installed and compiled ($mode)."
