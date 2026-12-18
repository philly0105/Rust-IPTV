-- The service index, second layout: every copy keeps what its title key
-- is made from, and each title of a service has one row of its own, so a
-- page of any order and depth walks one row per title.
--
-- Derived data only, rebuilt from categories and items by
-- services::index, like the tables of 0032 (whose service_groups and
-- service_index_state this layout still uses; its service_titles is left
-- empty). Builds that predate these tables never read or write them.

-- One row per movie or series of a matched group, clustered by service,
-- kind and title key as in service_titles. base is the folded display
-- name, tag the origin tag the name dropped ('US', 'UK'; NULL for none),
-- year the year the title itself carries and pyear the provider's
-- metadata year (0 for none). fkey and ryear, the title key, are resolved
-- from those across sources: fkey is base, or base, char(1) and the tag
-- when copies of base carry different tags; ryear is the copy's year or
-- the year resolution found (0 for none). locked is 1 while a parental
-- item lock names the copy's item. best is 1 for the preferred copy of its
-- title, and the best_ columns repeat what a scope tests of that preferred
-- copy, so a scope can tell from a copy alone whether it shows instead of
-- the preferred one.
CREATE TABLE IF NOT EXISTS service_copies (
  service           INTEGER NOT NULL,
  kind              INTEGER NOT NULL,
  fkey              TEXT NOT NULL,
  ryear             INTEGER NOT NULL,
  rank              INTEGER NOT NULL,
  gid               INTEGER NOT NULL REFERENCES service_groups(gid) ON DELETE CASCADE,
  item_id           TEXT NOT NULL,
  base              TEXT NOT NULL,
  tag               TEXT,
  year              INTEGER NOT NULL,
  pyear             INTEGER NOT NULL,
  added             TEXT,
  rating            REAL,
  non_english       INTEGER NOT NULL,
  backdrop          INTEGER NOT NULL,
  locked            INTEGER NOT NULL,
  best              INTEGER NOT NULL,
  best_gid          INTEGER NOT NULL,
  best_item_id      TEXT NOT NULL,
  best_non_english  INTEGER NOT NULL,
  best_locked       INTEGER NOT NULL,
  PRIMARY KEY (service, kind, fkey, ryear, rank, gid, item_id)
) WITHOUT ROWID;

-- The copies of a group, with what a page shows of each (the key columns
-- come with every index of the table), so a scope of a few groups is read
-- from here alone.
CREATE INDEX IF NOT EXISTS idx_service_copies_gid
  ON service_copies(gid, item_id, non_english, locked, added, rating, backdrop);

-- The copies that are not their title's preferred one, in key order and
-- with everything a scope tests of them and of the preferred copy: the
-- only copies a scope can show instead, found without reading a title.
CREATE INDEX IF NOT EXISTS idx_service_copies_other
  ON service_copies(service, kind, fkey, ryear, rank, gid, item_id, non_english, locked,
                    best_gid, best_item_id, best_non_english, best_locked, added, rating, backdrop)
  WHERE best = 0;

-- One row per title (service, kind, fkey, ryear) with its preferred copy
-- over all its copies (and whether an item lock names it) and how many
-- copies it has. has_added and has_year let an ascending walk keep titles
-- without a date or a year last.
CREATE TABLE IF NOT EXISTS service_keys (
  service      INTEGER NOT NULL,
  kind         INTEGER NOT NULL,
  fkey         TEXT NOT NULL,
  ryear        INTEGER NOT NULL,
  rank         INTEGER NOT NULL,
  gid          INTEGER NOT NULL,
  item_id      TEXT NOT NULL,
  added        TEXT,
  rating       REAL,
  non_english  INTEGER NOT NULL,
  backdrop     INTEGER NOT NULL,
  locked       INTEGER NOT NULL,
  copies       INTEGER NOT NULL,
  has_added    INTEGER NOT NULL,
  has_year     INTEGER NOT NULL,
  PRIMARY KEY (service, kind, fkey, ryear)
) WITHOUT ROWID;

-- One index per order and direction a page can ask for, each in exactly
-- that order (ties on the title key ascending) and holding every column a
-- scope tests, so a page at any depth is a walk that never sorts and never
-- reads the table.
CREATE INDEX IF NOT EXISTS idx_service_keys_added_desc
  ON service_keys(service, added DESC, fkey, ryear, kind, gid, item_id, non_english, locked, backdrop, rating, copies, has_added, has_year);
CREATE INDEX IF NOT EXISTS idx_service_keys_added_asc
  ON service_keys(service, has_added DESC, added, fkey, ryear, kind, gid, item_id, non_english, locked, backdrop, rating, copies, has_year);
CREATE INDEX IF NOT EXISTS idx_service_keys_rating_desc
  ON service_keys(service, rating DESC, fkey, ryear, kind, gid, item_id, non_english, locked, backdrop, added, copies, has_added, has_year);
CREATE INDEX IF NOT EXISTS idx_service_keys_rating_asc
  ON service_keys(service, rating, fkey, ryear, kind, gid, item_id, non_english, locked, backdrop, added, copies, has_added, has_year);
CREATE INDEX IF NOT EXISTS idx_service_keys_year_desc
  ON service_keys(service, ryear DESC, fkey, kind, gid, item_id, non_english, locked, backdrop, rating, added, copies, has_added, has_year);
CREATE INDEX IF NOT EXISTS idx_service_keys_year_asc
  ON service_keys(service, has_year DESC, ryear, fkey, kind, gid, item_id, non_english, locked, backdrop, rating, added, copies, has_added);
CREATE INDEX IF NOT EXISTS idx_service_keys_name_asc
  ON service_keys(service, fkey, ryear, kind, gid, item_id, non_english, locked, backdrop, rating, added, copies, has_added, has_year);
CREATE INDEX IF NOT EXISTS idx_service_keys_name_desc
  ON service_keys(service, fkey DESC, ryear, kind, gid, item_id, non_english, locked, backdrop, rating, added, copies, has_added, has_year);

-- The parental item locks each (source, content type) was flagged from, as
-- a hash of the locked item ids, so a lock set or lifted re-flags only
-- that pair's copies before the next answer.
CREATE TABLE IF NOT EXISTS service_index_locks (
  source_id     TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  content_type  TEXT NOT NULL,
  locks         INTEGER NOT NULL,
  PRIMARY KEY (source_id, content_type)
) WITHOUT ROWID;
