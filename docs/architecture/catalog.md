# Catalog

## Writing items

- Code in an `ITEMS_WRITERS` file (listed in `crates/iptv-core/tests/source_rules.rs`) that writes `items` or renames a category must keep `items.non_english` right: set it from the `language.rs` rule, or insert an `english_pending` row for the (source, content type) so readers use the per-row rule until the next boot backfills it.
- Code in an `ITEMS_WRITERS` file that inserts live rows must store `items.quality`; a row left at -1 reads as untagged until the next boot's backfill.
- A writer that calls `CatalogWriter::declare_categories` must pass `finish` the same categories, or the verdicts stored on insert disagree with the stored category names.
- When `fts_suspend` is lifted, move `guide_catalog_stamp` for every content type written during the suspension, in the same transaction.

## SQLite settings and bulk rewrites

- Keep `temp_store=MEMORY` in `db::configure`: with file temp storage, statement journals for `INSERT OR IGNORE` with triggers go to temp files and catalog inserts take about three times as long.
- Each bulk rewrite drops and rebuilds the `items` indexes, a schema change, so every pooled connection re-reads the schema and re-prepares its cached statements once. Weigh that before lowering `BULK_MIN_ROWS`.
- The bulk index rebuild sorts in memory, so peak memory during a large import rises by about the size of the largest `items` index. Migrations sort on disk instead.
- Nothing runs `ANALYZE` or `PRAGMA optimize`, and the catalog's index choices assume SQLite has no statistics. If `ANALYZE` is added, each bulk rewrite drops the rebuilt indexes' statistics until it runs again.

## Live TV quality filter

- The filter deliberately does not apply to `catalog.item` and `catalog.items`, `source_counts`, the stored `item_count`, `channels.edits`, continue watching, stats or recordings.
