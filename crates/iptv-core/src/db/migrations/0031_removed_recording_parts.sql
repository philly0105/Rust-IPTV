-- Files of recordings removed from the schedule, with the channel that
-- recorded them. Removing a finished row keeps its files, which My Videos
-- then lists as loose files of the recordings folder; hide mode still leaves
-- them out while it hides that channel.
CREATE TABLE IF NOT EXISTS removed_recording_parts (
  path          TEXT PRIMARY KEY,
  source_id     TEXT NOT NULL,
  content_type  TEXT NOT NULL,
  item_id       TEXT NOT NULL
);
