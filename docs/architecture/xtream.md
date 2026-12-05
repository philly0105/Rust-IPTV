# Xtream Codes

## Wire format

- Every field of the `player_api.php` wire structs in `crates/iptv-core/src/xtream/raw.rs` goes through a lenient helper (`deserialize_with = "de_*"` or `LenientVec`). Panels disagree about field types, so a plain serde field lets one quirky panel fail a decode.

## Sync

- An Auth, Network, Server or Timeout error in any content type aborts the whole sync and writes nothing, even when an earlier type succeeded.
- A type whose list fails with any other error keeps its previous rows. Unless the error is `NotFound` or `Unsupported` (the panel does not serve the type), the run notes a kept-rows warning for `lastError`, so the source says what is stale.
- The `xtream_fp:<sourceId>` fingerprints are written inside the catalog write transaction, so they commit or roll back with the rows.
- Bump `SYNC_VERSION` in `sync.rs` whenever a change alters the rows a sync writes. It is hashed into every fingerprint; without a bump, panels whose answers did not change keep rows mapped by the old rules.

## Logging

- Xtream log events never contain the password or a request URL. Where they name the account, they use the server and a masked username (first character and `***`).

## Live stream format

- Under `streamFormat: auto`, only the built-in player in a browser with Media Source Extensions for H.264 and AAC asks for TS; mpv, VLC, recordings and external links keep HLS. TS starts faster there (mpegts.js decodes from the panel's connect burst, while hls.js first loads the playlist and a whole segment), but the built-in player then has no per-segment retries or subtitles, and a panel that restarts a source can jump the timestamps without a discontinuity marker.
