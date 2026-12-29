-- Rows sent into one of the company's own lists by another system (coordinator, 2026-12-27; worker/src/ops/rowsin.ts). One row per list
-- that an owner turned it on for. The key is shown once and only its fingerprint is kept; '' means off. Every company schema
-- (dist/migrate.mjs). Safe to run again, and older images ignore it.
CREATE TABLE IF NOT EXISTS list_rows_in (
  category_id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL DEFAULT '',
  match_key TEXT NOT NULL,                   -- the field that says a row is the same record
  by_id TEXT NOT NULL,                       -- who turned it on or last replaced the key: the records it adds are theirs
  by_name TEXT NOT NULL DEFAULT '',
  key_at TEXT NOT NULL,
  last_at TEXT,
  last TEXT NOT NULL DEFAULT ''              -- how the last arrival went: counts, and the first rows it refused with why
);
