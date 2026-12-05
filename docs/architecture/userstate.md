# User state (`crates/iptv-core/src/userstate/`)

- These user-write RPCs go through `AppState::db_write`, not `db_call`: the favorites, recent, positions and `userstate.setWatched` writes, `stats.record`, `stats.clear`, the `watchlist.*`, `lists.*` and `channels.*` writes, `catalog.setCategoryHidden`, `catalog.setCategoriesHidden`, the settings, parental PIN and lock writes, and `epg.setEnabled`. Ungated writers waiting on an import's write lock each hold a pooled connection and can leave reads none of the 8.
- `now_ts` stays strictly increasing within the process (a second call in the same millisecond gets the next millisecond), so live writes never tie in newest-first lists.
