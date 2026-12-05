# Sources

Core code is in `crates/iptv-core/src/sources/`; the UI is in `src/features/sources/`.

## Imports

- An importer only builds the catalog and reports `fetching`, `parsing` and `saving` progress. `run_import` owns the outcome, so an importer must not set `last_refresh_at` or `last_error`, or emit `import.progress` `connecting`, `done` or `error`, or `sources.changed`.
- Lock order is the backup import lock, then a source's import lock. Taking them the other way round can deadlock.
- The per-source import lock is not reentrant, so a future passed to `run_import_with` must not call `run_import` or `remove` for the same source.

## Adding and removing

- The core's default for a blank name (`GENERIC_STEMS` and `strip_playlist_ext` in `sources/mod.rs`) mirrors the add dialog's `suggestName` in `src/features/sources/lib/validate.ts`. Change both together.
- Removing a source must delete every `app_state` key scoped to it, so a new per-source key needs its own delete in `store::delete`.

## UI

- Every page that renders `NoSourcesState` or `NoSourcesActions` must OR `useNoSourcesAdding()` into its no-source condition, as Home's welcome does with `welcomeAdding`. The core lists a new source before its import runs, so a page that switched to its filled-in view on that refetch would unmount the add dialog along with its progress, Cancel and Retry.
- In user-facing copy, "source" names anything the user adds, of any kind. "Playlist" is only the M3U kind's word (a playlist URL, a pasted playlist).
