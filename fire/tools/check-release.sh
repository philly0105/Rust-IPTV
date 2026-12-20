#!/bin/sh
# Checks the release APK for what R8 must not take out and what must not be in it, by reading
# its dex. Run it after a change to the build, the libraries or anything read as JSON. A build
# that passes can still fail on a TV: README.md, "Checking a release build", lists what to try
# there.
#
#   ./gradlew :app:assembleRelease && sh tools/check-release.sh [apk]
#
# Needs the Android SDK's build-tools (dexdump), found through ANDROID_HOME or ANDROID_SDK_ROOT.
set -eu

fire=$(cd "$(dirname "$0")/.." && pwd)
apk=${1:-$fire/app/build/outputs/apk/release/app-release.apk}
[ -f "$apk" ] || { echo "No APK at $apk: run ./gradlew :app:assembleRelease first." >&2; exit 2; }
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
dexdump=$(ls "$sdk"/build-tools/*/dexdump "$sdk"/build-tools/*/dexdump.exe 2>/dev/null | sort -V | tail -n 1)
[ -n "$dexdump" ] || { echo "No dexdump under the SDK's build-tools: set ANDROID_HOME to the Android SDK." >&2; exit 2; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
unzip -q "$apk" 'classes*.dex' -d "$tmp"
# One line per member, "class name type", and one per class, "class".
for dex in "$tmp"/classes*.dex; do "$dexdump" "$dex"; done | tr -d '\r' | awk -F"'" '
    /^  Class descriptor/ { print $2 }
    /^    #[0-9]+ +: \(in / { sub(/.*\(in /, ""); sub(/\)$/, ""); owner = $0 }
    /^      name +:/ { name = $2 }
    /^      type +:/ { print owner, name, $2 }
' > "$tmp/members.txt"

bad=0
miss() { echo "MISSING: $1"; bad=1; }
has() { grep -q -x -F "$1" "$tmp/members.txt"; }

# Every @Serializable class keeps its generated serializer and the companion that hands it out.
# The list is the serializers the compiler wrote, so the classes must have been compiled here.
serializers=$(cd "$fire" && find core/build/classes/kotlin/main app/build/intermediates/built_in_kotlinc/release \
    -name '*$$serializer.class' 2>/dev/null | sed 's#.*/\(com/philly/.*\)\$\$serializer\.class#\1#' | sort -u)
[ -n "$serializers" ] || { echo "No compiled serializers under core/build and app/build: build the release first." >&2; exit 2; }
count=0
for class in $serializers; do
    count=$((count + 1))
    has "L$class\$\$serializer;" || miss "$class\$\$serializer (fine only if nothing reads or writes $class as JSON)"
    has "L$class\$Companion; serializer ()Lkotlinx/serialization/KSerializer;" || miss "$class.Companion.serializer()"
done

# The player picks these two by name (DefaultMediaSourceFactory), through this constructor.
for kind in hls/Hls dash/Dash; do
    has "Landroidx/media3/exoplayer/${kind}MediaSource\$Factory; <init> (Landroidx/media3/datasource/DataSource\$Factory;)V" ||
        miss "androidx.media3.exoplayer.${kind}MediaSource.Factory(DataSource.Factory)"
done

# What the system starts by the names in the manifest.
for class in com/philly/tsrustiptv/tv/App com/philly/tsrustiptv/tv/MainActivity androidx/startup/InitializationProvider \
    okhttp3/internal/platform/PlatformInitializer androidx/profileinstaller/ProfileInstallerInitializer \
    androidx/profileinstaller/ProfileInstallReceiver kotlinx/coroutines/android/AndroidDispatcherFactory; do
    has "L$class;" || miss "$class"
done

# The debug build's demo source, sample and drawn art (src/debug) are not in a release build;
# DebugSources is, as its empty release twin, until R8 folds it away.
if grep "^Lcom/philly/tsrustiptv/tv/debug/" "$tmp/members.txt" | grep -q -v "^Lcom/philly/tsrustiptv/tv/debug/DebugSources;" ||
    cat "$tmp"/classes*.dex | grep -a -q "tsrdemo"; then
    echo "FOUND: debug-only code (com.philly.tsrustiptv.tv.debug or the tsrdemo art) in a release build"
    bad=1
fi

dex=$(cat "$tmp"/classes*.dex | wc -c)
if [ $bad -ne 0 ]; then
    echo "The release build is not right: see above." >&2
    exit 1
fi
echo "ok: $count serializers with their companions, the HLS and DASH factories, the manifest's classes, no debug code; $(ls "$tmp"/classes*.dex | wc -l) dex file(s), $dex bytes"
