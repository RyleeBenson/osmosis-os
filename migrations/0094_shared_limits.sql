-- Limits and "one at a time" that hold across every copy of the server (live runs two or three). worker/src/limits.ts is the only
-- thing that reads or writes these. Control plane only (main database, public schema): apply with scripts/pg-migrate.sh, not -all.
-- Safe to run again.
CREATE TABLE IF NOT EXISTS limit_hits (
  key TEXT NOT NULL,              -- a hash: no person or network address can be read off it
  slot BIGINT NOT NULL,           -- which stretch of time: the clock divided by the length of the limit
  n INTEGER NOT NULL,
  gone_at BIGINT NOT NULL,        -- of no more use after this, and deleted that night
  PRIMARY KEY (key, slot)
);
CREATE INDEX IF NOT EXISTS limit_hits_gone ON limit_hits (gone_at);

CREATE TABLE IF NOT EXISTS work_locks (
  key TEXT PRIMARY KEY,
  held_by TEXT NOT NULL,
  until_at BIGINT NOT NULL        -- a server that stops halfway never holds anyone up for longer than this
);
