# Tsrust IPTV spec

- Where the code and docs say nothing about a behaviour, match upstream IPTVnator (read-only reference) instead of inventing one.

## Wire contract

- Every struct that crosses the RPC or event boundary (`model.rs` types, RPC args and results) serializes its field names as camelCase.
- Every model type has the same JSON fields in `crates/iptv-core/src/model.rs` and `src/api/types.ts`, apart from UI-only TypeScript fields.
- Every event kind the core or a host emits is a key of `AppEventMap` in `src/api/types.ts` and has a UI consumer. `AppEvent.kind` is a plain `String`, so the compiler cannot catch a missing one.
- An m3u `itemId` is the first 16 hex chars of `sha256(url + '\n' + name)`. Never change the formula: every stored favorite, position, download and channel edit of an m3u source would be orphaned on its next import.

## Core

- Catalog, user-state and parental code reaches SQLite only through `AppState::db_call`, `db_write` or `db_background`, so no query blocks an async worker thread.
- Frequent user writes (`favorites.toggle`, `recent.add`, `positions.set`, the settings save) go through `AppState::db_write`, never plain `db_call`, so a burst waiting on an import's write lock cannot take every pooled connection from the readers.
- A write transaction that can hold the write lock for seconds, such as `sources::remove`, holds `db::long_write()`, so other writers wait for it instead of failing after `BUSY_TIMEOUT`.
- Core code takes its reqwest clients from `crate::http` and never builds its own, so fetches share pooled keep-alive connections.
- The media proxy (`/api/proxy`) streams the upstream body and never buffers a whole response, so an endless live MPEG-TS stream can start playing.

## Backups

- Backup export keeps the exact shape of IPTVnator's `PlaylistBackupManifestV1`, so the old app can read it.
- Import ignores unknown fields anywhere in a v1 manifest.

## UI

- Every UI call to `epg.nowNext` passes `settings.epgOffsetMinutes` as `offsetMinutes` and shifts the returned (unshifted) programme times for display, so every view agrees with the ribbon on what is airing.
- Rewording a core source error needs the matching pattern in `src/features/sources/lib/sourceError.ts` updated: the Sources page localizes `Source.lastError` by matching the core's English wording and otherwise shows the raw text.

## Parental controls

- Every playback start passes the parental gate: `ensurePlaybackAllowed` in the player, `ensureUnlocked` for multi-view tiles.
- `m3u.seriesDetail` and `m3u.streamUrl` refuse a title that parental hide mode hides.

## Manual check

- With the 50k-channel mock playlist loaded and 60 s idle, the packaged app and its WebView2 child processes use under 150 MB in total. Measure with `tasklist`.
