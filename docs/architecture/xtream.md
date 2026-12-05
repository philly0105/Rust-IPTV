# Xtream Codes

## Sync

- A list that fails with `Unsupported` keeps its previous rows without a `lastError` warning, like `NotFound`, because the panel does not serve that type.
- The `xtream_fp:<sourceId>` fingerprints are written inside the catalog write transaction, so they commit or roll back with the rows.

## Live stream format

- Under `streamFormat: auto`, only the built-in player in a browser with Media Source Extensions for H.264 and AAC asks for TS; mpv, VLC, recordings and external links keep HLS. TS starts faster there (mpegts.js decodes from the panel's connect burst, while hls.js first loads the playlist and a whole segment), but the built-in player then has no per-segment retries or subtitles, and a panel that restarts a source can jump the timestamps without a discontinuity marker.
