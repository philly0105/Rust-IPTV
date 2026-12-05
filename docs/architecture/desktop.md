# Desktop shell

## App identity

- Keep the bundle identifier `com.philly.tsrustiptv` (`crates/iptv-tauri/tauri.conf.json`) unchanged. It names the per-user data folder, and public releases have shipped, so a new identifier would leave every existing install's data behind.

## Loopback media proxy (`proxy.rs`)

- Give the per-launch proxy token only to the app's own webview. `app.info` and the desktop `recordings.playSource` and `myvideos.playSource` URLs carry it.
- Never write the proxy token to the log.
- Keep `allow_private_targets` on so streams on the user's LAN (a tvheadend box, a NAS) play as they would in mpv or VLC. The accepted risk: a local process or web page holding the port and the token can make the proxy send a `GET` to a LAN address, but cannot read the response or reach RPC.

## Memory (`memory.rs`, Windows)

- Keep native occlusion tracking off (`CalculateNativeWinOcclusion` is disabled in `additionalBrowserArgs`); minimize hides the page through `SetIsVisible` instead. The accepted cost: a window fully covered by another app, but not minimized, keeps rendering at full rate.
