-- The Streaming page's service index: which playlist groups name one of
-- the twelve streaming services, and a compact row per movie or series in
-- them, so a page of a large service is read from clustered rows here and
-- only the page's own rows come from items.
--
-- Derived data only, rebuilt from categories and items by
-- services::index. Builds that predate it never read or write these
-- tables, so every reader treats a row as possibly missing or stale: the
-- state table records what each (source, content type) was built from,
-- and a pair whose catalog moved on is rebuilt before it is read.
-- Removing a source removes its rows through the cascades.

-- What each (source, content type) was indexed from: the index layout
-- version, the guide_catalog_stamp value (NULL while the pair had no stamp
-- row), a hash of its categories' ids, names and positions, and the
-- source's position (the shown copy prefers earlier sources).
CREATE TABLE IF NOT EXISTS service_index_state (
  source_id       TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  content_type    TEXT NOT NULL,
  version         INTEGER NOT NULL,
  stamp           INTEGER,
  categories      INTEGER NOT NULL,
  source_position INTEGER NOT NULL,
  PRIMARY KEY (source_id, content_type)
) WITHOUT ROWID;

-- One row per playlist group matched to a service, any content type.
-- facets is a bit set in the order of services::ServiceFacet::ALL; lang is
-- the group's language tag or language group id, NULL when the name says
-- nothing.
CREATE TABLE IF NOT EXISTS service_groups (
  gid           INTEGER PRIMARY KEY,
  source_id     TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  content_type  TEXT NOT NULL,
  category_id   TEXT NOT NULL,
  service       TEXT NOT NULL,
  facets        INTEGER NOT NULL,
  lang          TEXT,
  UNIQUE (source_id, content_type, category_id)
);

CREATE INDEX IF NOT EXISTS idx_service_groups_service ON service_groups(service, content_type);

-- One row per movie or series of a matched group, clustered by service,
-- kind and title key, so de-duplication groups adjacent rows and the
-- preferred copy of a title is the first of its key. service is the
-- position in services::ServiceId::ALL, kind 0 for movies and 1 for
-- series, fkey the folded base title, ryear the year of the title key
-- (0 when it has none), rank the copy preference (lower first), year the
-- copy's own year (0 when it has none).
CREATE TABLE IF NOT EXISTS service_titles (
  service      INTEGER NOT NULL,
  kind         INTEGER NOT NULL,
  fkey         TEXT NOT NULL,
  ryear        INTEGER NOT NULL,
  rank         INTEGER NOT NULL,
  gid          INTEGER NOT NULL REFERENCES service_groups(gid) ON DELETE CASCADE,
  item_id      TEXT NOT NULL,
  year         INTEGER NOT NULL,
  added        TEXT,
  rating       REAL,
  non_english  INTEGER NOT NULL,
  backdrop     INTEGER NOT NULL,
  PRIMARY KEY (service, kind, fkey, ryear, rank, gid, item_id)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_service_titles_gid ON service_titles(gid, item_id);

-- The default sorts of a tab (newest, top rated, newest year first), each
-- walked in order so a page stops once it is full. They end with the
-- columns the scope tests, so the walk never reads the table rows.
CREATE INDEX IF NOT EXISTS idx_service_titles_added
  ON service_titles(service, added DESC, fkey, ryear, kind, non_english, backdrop, rating);
CREATE INDEX IF NOT EXISTS idx_service_titles_rating
  ON service_titles(service, rating DESC, fkey, ryear, kind, non_english, backdrop);
CREATE INDEX IF NOT EXISTS idx_service_titles_year
  ON service_titles(service, ryear DESC, fkey, kind, non_english, backdrop, rating);

-- A digest of every state row as of the last year resolution, so a change
-- the index did not make itself (a source removed by its cascade) is
-- noticed and the years of the remaining copies resolved again.
CREATE TABLE IF NOT EXISTS service_index_meta (
  id     INTEGER PRIMARY KEY CHECK (id = 1),
  pairs  INTEGER NOT NULL
);
