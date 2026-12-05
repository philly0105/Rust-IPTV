# M3U

## Import

- Bump `IMPORT_VERSION` whenever a change alters the rows an M3U import writes. Every stored playlist sha is seeded with the version, so without a bump an unchanged playlist keeps its old rows; with one it re-imports once.
- Every table that stores a source's item ids must be in the remapper's table list (`m3u/remap.rs`). An id hashes the stream URL and name, so a provider that rotates URL tokens gives every row a new id, and a table the remapper skips loses its user state on re-import.
- Never hold a whole remote playlist body in memory while downloading or parsing. Stream it to the temp file and parse it line by line.
- Read a source's stored playlist text (backup export, backup fingerprint, `m3u.raw`) through `m3u::stored_text`, never from `m3u_raw.raw` directly. Playlists over `RAW_INLINE_MAX` store `raw = ''` and keep the text in `data_dir/playlists/<id>.m3u`.
- The read timeout of `http::guarded_long_client` must stay above `PLAYLIST_HEADER_TIMEOUT`. reqwest's read timeout also runs while the response head is awaited, so a shorter one, like the normal clients' 60 s, cuts the head wait short.

## Series

- `m3u.seriesDetail` and `m3u.streamUrl` must refuse a title that parental hide mode hides.

## Catch-up override

- Apply a source's catch-up override (`M3uSourceConfig.catchup`) through `catchup::m3u::apply_overrides` on every read path that returns channel rows, `live.alternates` included. It is applied at read time so that changing it never needs a re-import.
