# Desktop shell

## App identity

- Keep the bundle identifier `com.philly.tsrustiptv` (`crates/iptv-tauri/tauri.conf.json`) unchanged. It names the per-user data folder, and public releases have shipped, so a new identifier would leave every existing install's data behind.

## Exit (`shutdown` in `lib.rs`)

- Cancel running imports before any other exit step writes. Otherwise a quit during a catalog save waits for the save to commit, and a relaunch meanwhile is handed to the hidden process, so no window appears.
- Call `db::note_clean_shutdown` last, after the WAL checkpoint. Removing `iptv.db.running` lets the next start skip the background `quick_check`, so it must come after the last write.

## Loopback media proxy (`proxy.rs`)

- Bind the proxy listeners to `127.0.0.1` only, never `0.0.0.0` or another interface.
- Give the per-launch proxy token only to the app's own webview. `app.info` and the desktop `recordings.playSource` and `myvideos.playSource` URLs carry it.
- Never write the proxy token to the log.
- Keep `allow_private_targets` on so streams on the user's LAN (a tvheadend box, a NAS) play as they would in mpv or VLC. The accepted risk: a local process or web page holding the port and the token can make the proxy send a `GET` to a LAN address, but cannot read the response or reach RPC.
- Even with `allow_private_targets` on, refuse targets that are not `http` or `https` and URLs with credentials in the user-info part.

## Memory (`memory.rs`, Windows)

- Keep native occlusion tracking off (`CalculateNativeWinOcclusion` is disabled in `additionalBrowserArgs`); minimize hides the page through `SetIsVisible` instead. The accepted cost: a window fully covered by another app, but not minimized, keeps rendering at full rate.
