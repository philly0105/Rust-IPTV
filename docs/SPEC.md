# Tsrust IPTV spec

- Where the code and docs say nothing about a behaviour, match upstream IPTVnator (read-only reference) instead of inventing one.

## Wire contract

- Every model type has the same JSON fields in `crates/iptv-core/src/model.rs` and `src/api/types.ts`, apart from UI-only TypeScript fields.
- Every event kind the core or a host emits is a key of `AppEventMap` in `src/api/types.ts` and has a UI consumer. `AppEvent.kind` is a plain `String`, so the compiler cannot catch a missing one.
- An m3u `itemId` is the first 16 hex chars of `sha256(url + '\n' + name)`. Never change the formula: every stored favorite, position, download and channel edit of an m3u source would be orphaned on its next import.

## Core

- Catalog, user-state and parental code reaches SQLite only through `AppState::db_call`, `db_write` or `db_background`, so no query blocks an async worker thread.
- Frequent user writes (`favorites.toggle`, `recent.add`, `positions.set`, the settings save) go through `AppState::db_write`, never plain `db_call`, so a burst waiting on an import's write lock cannot take every pooled connection from the readers.
- A write transaction that can hold the write lock for seconds, such as `sources::remove`, holds `db::long_write()`, so other writers wait for it instead of failing after `BUSY_TIMEOUT`.
- Core code takes its reqwest clients from `crate::http` and never builds its own, so fetches share pooled keep-alive connections.

## Backups

- Backup export keeps the exact shape of IPTVnator's `PlaylistBackupManifestV1`, so the old app can read it.

## UI

- Every UI call to `epg.nowNext` passes `settings.epgOffsetMinutes` as `offsetMinutes` and shifts the returned (unshifted) programme times for display, so every view agrees with the ribbon on what is airing.

## Parental controls

- `m3u.seriesDetail` and `m3u.streamUrl` refuse a title that parental hide mode hides.

## Manual check

- With the 50k-channel mock playlist loaded and 60 s idle, the packaged app and its WebView2 child processes use under 150 MB in total. Measure with `tasklist`.
