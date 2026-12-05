# Catalog

## Writing items

- In production code only `CatalogWriter`, `language::backfill_pending` and `quality::backfill` write `items` directly; `sources::store::delete` removes a source's rows by cascade.
- A new `items` writer must keep `items.non_english` right: go through `CatalogWriter`, set it from the `language.rs` rule, or insert an `english_pending` row for the (source, content type) pair so readers fall back to the per-row rule and the next boot backfills it.
- Code that changes an item's title or a category's name must recompute `items.non_english`; the stored verdict does not follow the change.
- A writer that calls `CatalogWriter::declare_categories` must pass `finish` the same categories, or the verdicts stored on insert disagree with the stored category names.
- Code that writes live rows outside `CatalogWriter` must store `items.quality` itself; a row left at -1 reads as untagged until the next boot's backfill.
- Code that writes `items` while its source is in `fts_suspend` must move `guide_catalog_stamp` in the same transaction so the guide search rereads that catalog: call `epg::search::touch_catalog_stamp` for each changed type, or delete the source's stamp rows as `sources::store::delete` does. The `items_ai` and `items_ad` triggers that normally move it skip suspended sources.

## Rules mirrored in the UI

- `title_base` in `catalog/title.rs` and `baseTitle` in `src/lib/title.ts` must match rule for rule; change both together.
- The English-only tag and category tables in `catalog/language.rs` and `src/features/vod/lib/language.ts` must stay the same; change both together.

## SQLite settings and bulk rewrites

- Keep `temp_store=MEMORY` in `db::configure`: with file temp storage, statement journals for `INSERT OR IGNORE` with triggers go to temp files and catalog inserts take about three times as long.
- Each bulk rewrite drops and rebuilds the `items` indexes, a schema change, so every pooled connection re-reads the schema and re-prepares its cached statements once. Weigh that before lowering `BULK_MIN_ROWS`.
- The bulk index rebuild sorts in memory, so peak memory during a large import rises by about the size of the largest `items` index. Migrations sort on disk instead.
- Nothing runs `ANALYZE` or `PRAGMA optimize`, and the catalog's index choices assume SQLite has no statistics. If `ANALYZE` is added, each bulk rewrite drops the rebuilt indexes' statistics until it runs again.

## Live TV quality filter

- The filter deliberately does not apply to `catalog.item` and `catalog.items`, `source_counts`, the stored `item_count`, `channels.edits`, continue watching, stats or recordings.
