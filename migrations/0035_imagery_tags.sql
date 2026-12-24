-- Imagery tags (R2, Rylee 2026-12-05): people mark what they see on the satellite picture (a tank, a flare stack, a
-- lease road, a gate). Every tag shows as "not confirmed" until a second person, or the owner or dispatch, confirms it.
-- Automatic image reading waits for a cost check (Rylee's answer 4).
CREATE TABLE IF NOT EXISTS imagery_tags (
  id TEXT PRIMARY KEY,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  tag TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  confirmed_by TEXT,
  confirmed_name TEXT,
  confirmed_at TEXT
);
CREATE INDEX IF NOT EXISTS imagery_tags_latlon ON imagery_tags(lat, lon);
