-- Websites a company put on its own web host (ops/builder/publish.ts). One row for each website; the files stay in builder_versions.
CREATE TABLE IF NOT EXISTS web_sites (
  tool_id TEXT PRIMARY KEY,
  link_id TEXT NOT NULL,                     -- the owner's sign-in to their host (outside_tools)
  account TEXT NOT NULL,                     -- their account there, and what it is called
  account_name TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,                        -- the site's name on that account; only ever one we made
  url TEXT NOT NULL DEFAULT '',
  version_id TEXT NOT NULL,                  -- the version the owner put up: a newer one waits for their press
  stamp TEXT NOT NULL DEFAULT '',            -- what it was last filled with, so nothing is sent when nothing changed
  counts TEXT NOT NULL DEFAULT '{}',         -- how many records of each list were on it
  auto INTEGER NOT NULL DEFAULT 1,           -- follows the records by itself
  status TEXT NOT NULL,                      -- sending | live | held | failed | down
  why TEXT NOT NULL DEFAULT '',
  step TEXT NOT NULL DEFAULT '',
  published_at TEXT NOT NULL DEFAULT '',
  published_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  asks_to TEXT NOT NULL DEFAULT ''           -- who gets the questions sent from it, when the owner changed it after publishing
);

-- What was seen in a photo from Files (ops/photocheck.ts): which record it is of, how good it is, and whether a person agreed.
CREATE TABLE IF NOT EXISTS photo_marks (
  file_id TEXT PRIMARY KEY,                  -- the stored file (files.id)
  vault_id TEXT NOT NULL,                    -- its place in Files when it was looked at
  asked TEXT NOT NULL DEFAULT '[]',          -- the shots each record needed when it was looked at, so what is missing can be said again without looking again
  category_id TEXT NOT NULL,
  record_id TEXT NOT NULL DEFAULT '',
  sure TEXT NOT NULL,                        -- sure | likely | unsure
  because TEXT NOT NULL DEFAULT '',
  shows TEXT NOT NULL DEFAULT '',
  shot TEXT NOT NULL DEFAULT '',
  score INTEGER NOT NULL DEFAULT 1,
  problems TEXT NOT NULL DEFAULT '[]',
  fix TEXT NOT NULL DEFAULT '',
  plate INTEGER NOT NULL DEFAULT 0,
  face INTEGER NOT NULL DEFAULT 0,
  filed INTEGER NOT NULL DEFAULT 0,          -- a person confirmed it belongs to that record
  seen_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS photo_marks_record ON photo_marks (category_id, record_id);
-- Clean copies of photos on records (worker/src/ops/photoclean.ts): one row for each try, with where it is up to.
CREATE TABLE IF NOT EXISTS photo_cleans (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL,
  attachment_id TEXT NOT NULL,               -- the original (attachments.id), never changed
  copy_id TEXT NOT NULL DEFAULT '',          -- the clean copy, once it is on the record
  state TEXT NOT NULL,                       -- working | done | failed
  line TEXT NOT NULL DEFAULT '',             -- what it is doing, or why it stopped
  note TEXT NOT NULL DEFAULT '',             -- what is different in the copy, in plain words
  cost REAL NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS photo_cleans_record ON photo_cleans (record_id);
