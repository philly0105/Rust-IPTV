# R8 rules of the release build (full mode, the default). No keep rule of the app's own is needed:
# every library that loads classes by name ships its rules (kotlinx.serialization, Media3, Coil,
# OkHttp, coroutines, androidx.startup), and the app itself looks nothing up by name. README.md,
# "Checking a release build", says how that was checked and how to check it again.

# Names stay: a private sideloaded app gains nothing from hiding them, and the class names the app
# logs and puts into error messages (`e.javaClass.simpleName`) stay the ones the code reads.
# Measured on this app: 66 KB of APK and 0.6 MB of dex more than with renaming.
-dontobfuscate

# R8 still inlines methods and merges classes, so a stack trace from a release build needs
# app/build/outputs/mapping/release/mapping.txt of the same build to read exactly (retrace).
# These two attributes are what retrace works from.
-keepattributes SourceFile,LineNumberTable
