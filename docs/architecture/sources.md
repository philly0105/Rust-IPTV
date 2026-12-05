# Sources

Core code is in `crates/iptv-core/src/sources/`; the UI is in `src/features/sources/`.

## Imports

- Lock order is the backup import lock, then a source's import lock. Taking them the other way round can deadlock.
- The per-source import lock is not reentrant, so a future passed to `run_import_with` must not call `run_import` or `remove` for the same source.

## Adding and removing

- A new per-source `app_state` key needs its own delete in `store::delete` and an entry in `PER_SOURCE_PREFIXES` in `crates/iptv-core/tests/userdata_contracts.rs`.

## UI

- A page that renders `NoSourcesState` or `NoSourcesActions` must OR `useNoSourcesAdding()` into its no-source condition, not just call it; Home's welcome does the same with `welcomeAdding`.
- In user-facing copy, "source" names anything the user adds, of any kind. "Playlist" is only the M3U kind's word (a playlist URL, a pasted playlist).
