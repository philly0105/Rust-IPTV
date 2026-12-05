# Guide programme search

## Rules

- Do not use the grid's fuzzy name match (`ChannelDirectory::find_name`) in search. Search maps channels by exact normalized name so it never shows programmes from a guessed channel.
- Every code path that deletes or swaps `epg_programs` rows calls `search::invalidate_index`, in the same transaction where it has one. Without it a search reads a stale index, and a rowid reused by a later insert can point a hit at the wrong programme.
- Query the title index (`epg_programs_fts`, `epg_programs_fts_b`) only with `MATCH` and its rowids, never for column values, `bm25`/rank, `highlight` or `snippet`: its rowids are search-row ids, not programme rowids, and it keeps no column sizes.

## Known gap: channel shifts and the window

- `candidates` (`crates/iptv-core/src/epg/search.rs`) walks and applies the limit by programme start moved by the source's shift only. A programme that only the channel's own shift or `tvg-shift` moves into the window is not found, and one it moves ahead of others can lose its place to the limit.
- A full fix reads every channel's shift before the walk, widens the raw window by the source's spread of channel shifts, cuts and sorts the hits by shifted start, then rechecks the budget in `crates/iptv-core/tests/l3_search_epg.rs`. Reading the shifts is not free: `tvg-shift` lives in `items.extra_json`, outside the covering index `idx_items_guide`.
