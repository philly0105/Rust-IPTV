# Installs an APK on a Fire TV and compiles it there, so the app runs as machine code from its
# first start. A plain `adb install` leaves a sideloaded app interpreted until the TV's idle job
# gets to it, and every update starts that over. tools/install.sh is the same for a POSIX shell.
#
#   tools\install.ps1 <apk> <tv address:port> [speed|speed-profile]
#   tools\install.ps1 app\build\outputs\apk\release\app-release.apk 192.168.1.50:5555
#
# speed (the default) compiles all of the app and needs nothing from it. speed-profile compiles
# only what the baseline profile in the APK names (the app's own code and the libraries it leans
# on): less code in memory, and the Compose code outside the profile stays interpreted.
# README.md, "Install on a Fire TV", says why speed is the default.
#
# Needs adb (on PATH or in the Android SDK) and the SDK's build-tools, which read the package name
# from the APK; the SDK is found through ANDROID_HOME, ANDROID_SDK_ROOT or Android Studio's folder.
param(
    [Parameter(Mandatory = $true, Position = 0)][string]$Apk,
    [Parameter(Mandatory = $true, Position = 1)][string]$Tv,
    [Parameter(Position = 2)][ValidateSet('speed', 'speed-profile')][string]$Mode = 'speed'
)
$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $Apk -PathType Leaf)) { throw "No APK at $Apk." }

$sdk = @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, "$env:LOCALAPPDATA\Android\Sdk") |
    Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
$aapt2 = if ($sdk) {
    Get-ChildItem -Path (Join-Path $sdk 'build-tools\*\aapt2.exe') -ErrorAction SilentlyContinue |
        Sort-Object { [version]($_.Directory.Name -replace '[^0-9.].*$') } | Select-Object -Last 1
}
if (-not $aapt2) { throw "No aapt2 under the SDK's build-tools: set ANDROID_HOME to the Android SDK." }
$adb = if (Get-Command adb -ErrorAction SilentlyContinue) { 'adb' } else { Join-Path $sdk 'platform-tools\adb.exe' }

# Runs adb and stops the script when it fails.
function Invoke-Adb {
    & $adb @args
    if ($LASTEXITCODE -ne 0) { throw "adb $($args -join ' ') failed." }
}

# -PidSuffix builds have a package name of their own.
$pkg = (& $aapt2.FullName dump packagename $Apk | Select-Object -First 1).Trim()
if (-not $pkg) { throw "Could not read the package name from $Apk." }
Write-Host "Installing $pkg on $Tv"

Invoke-Adb connect $Tv
# -s: only this TV, whatever else adb is connected to.
Invoke-Adb -s $Tv install -r $Apk

if ($Mode -eq 'speed-profile') {
    # The system does not read the profile of an APK that adb installed: the app's profile
    # installer copies it to where the compiler looks. A just installed app counts as stopped.
    $sent = & $adb -s $Tv shell am broadcast --include-stopped-packages `
        -a androidx.profileinstaller.action.INSTALL_PROFILE "$pkg/androidx.profileinstaller.ProfileInstallReceiver"
    $sent | ForEach-Object { Write-Host $_ }
    # result=1 is the installer's answer that the profile is written (2: it already was). Without
    # one a TV up to Fire OS 8 compiles nothing and still reports speed-profile below.
    if (-not ($sent -match 'result=[12](\D|$)')) {
        Write-Warning "The app is installed, but its baseline profile was not, so speed-profile would compile nothing: run this again with speed."
        exit 1
    }
}
Write-Host "Compiling ($Mode); this takes up to a minute on a Stick"
# A refusal shows in the state read below.
& $adb -s $Tv shell cmd package compile -m $Mode -f $pkg

# What the TV now holds: `[status=speed]` on Fire OS 7 and 8, `compilation_filter=speed` on Fire OS 6.
$state = & $adb -s $Tv shell dumpsys package dexopt |
    Select-String -SimpleMatch "[$pkg]" -Context 0, 3 | Select-Object -First 1
$lines = if ($state) { @($state.Line) + $state.Context.PostContext } else { @() }
$lines | ForEach-Object { Write-Host $_ }
if (-not ($lines -match "(status|compilation_filter)=$Mode[\],]")) {
    Write-Warning "The app is installed, but the TV did not compile it to ${Mode}: it runs interpreted until the TV's idle job compiles it."
    exit 1
}
Write-Host "Installed and compiled ($Mode)."
