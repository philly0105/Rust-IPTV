# M3U

## Import

- Never hold a whole remote playlist body in memory while downloading or parsing. Stream it to the temp file and parse it line by line.

## Catch-up override

- Apply a source's catch-up override (`M3uSourceConfig.catchup`) through `catchup::m3u::apply_overrides` on every read path that returns channel rows, `live.alternates` included. It is applied at read time so that changing it never needs a re-import.
