-- The download each stored guide came from, so that a feed sent again with
-- the same bytes is not imported again (epg::store::same_body).
--
-- Only valid while `fetched_at` equals the feed's epg_sources.last_fetch_at:
-- a build that does not know this table refreshes a guide without touching
-- it. import_min_stop is the start of the window the guide was imported with,
-- min_stop of the one its rows were last cut to, next_start the earliest start
-- left out past the end of the first.
CREATE TABLE IF NOT EXISTS epg_bodies (
  url              TEXT PRIMARY KEY REFERENCES epg_sources(url) ON DELETE CASCADE,
  sha256           TEXT NOT NULL,
  version          TEXT NOT NULL,
  fetched_at       TEXT NOT NULL,
  import_min_stop  INTEGER NOT NULL,
  min_stop         INTEGER NOT NULL,
  next_start       INTEGER
);
