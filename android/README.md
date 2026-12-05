# Tsrust IPTV for Fire TV and Android TV

A small app for the TV: it opens your Tsrust IPTV server's `/tv` page full screen and plays
channels in the native player (Media3 ExoPlayer), which decodes in hardware and passes Dolby
audio through to the TV or receiver. Milestone 1 is Live TV.

## On the remote

- **Up / Down / Left / Right:** move through sources, groups and channels.
- **Select:** open a group, or play the focused channel.
- **While a channel plays:** Up is the next channel and Down the previous one (CH+ / CH- on
  remotes that have them). Select shows the channel banner, Play/Pause pauses, Back returns to the
  list.
- **Back** in the list steps back a column, then closes the app.
- **Menu (≡):** the server setup screen.

## Build

The **Android TV app** workflow builds a debug APK on every push that touches `android/` and
uploads it as the `tsrust-iptv-tv-debug` artifact. To build it yourself you need JDK 17 and the
Android SDK (Android Studio includes both):

```sh
cd android
./gradlew testDebugUnitTest assembleDebug
# app/build/outputs/apk/debug/app-debug.apk
```

## Install on a Fire TV

1. On the Fire TV: **Settings > My Fire TV > Developer options**, turn on **ADB debugging**, and
   allow apps from unknown sources for the app you install with (on Fire OS 7 and later this is per
   app). If Developer options is missing, open **Settings > My Fire TV > About** and press Select
   on the device name seven times.
2. Find the Fire TV's address under **Settings > My Fire TV > About > Network**.
3. From a computer on the same network, with Android's platform tools:

   ```sh
   adb connect 192.168.1.50:5555
   adb install -r app-debug.apk
   ```

   Accept the prompt on the TV the first time.

The app shows up under **Your Apps & Channels**.

## Connect to the server

On first start the app asks for the server's address, the one you open in a browser on your
computer, such as `http://192.168.1.20:7180`. If the server sits behind Caddy with a password
(`deploy/`), type its user name (`tv` unless you changed it) and password too. They stay in the
app's private storage. Press Menu on the remote to change them later.

The server has to accept the address's host name: an IP address always works, a name has to be in
`IPTV_ALLOWED_HOSTS`.

**HTTPS:** Fire TV has no way to install a certificate authority, so Caddy's `tls internal`
certificates don't work on it. On the home network plain `http://` works. For https, use a
certificate from a public authority, for example Tailscale Serve (`*.ts.net`) or Let's Encrypt.

## How it fits together

- The page (`src/features/tv/`) is the same web app in TV mode: it lists channels, keeps the
  parental lock, and asks the app to play through `window.TsrustNative.play()`.
- The player only accepts streams on the configured server, through `/api/proxy`, which applies
  each source's headers. The WebView only navigates within that server.
- While the player shows, the app keeps the remote's keys and calls `window.tsrustTv.zap(±1)`; the
  page picks the next channel and asks the app to play it.
- `app/src/main/java/.../TvLogic.kt` holds the decisions that need no Android (addresses, keys,
  scripts) and has plain unit tests.
