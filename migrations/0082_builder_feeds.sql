-- What a built tool shows from a linked tool. Ops fetches it, on a schedule and when someone opens the tool, so the tool
-- never holds a key and everyone who may open it sees the same answer. One row per exact request. Every company. Safe to
-- run again.
CREATE TABLE IF NOT EXISTS builder_feeds (
  tool_id TEXT NOT NULL,
  sig TEXT NOT NULL,                         -- of the link, the part and exactly what is sent
  data TEXT NOT NULL DEFAULT '',             -- the last good answer
  got_at TEXT NOT NULL DEFAULT '',
  tried_at TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',            -- why the last try failed; the last good answer stays
  PRIMARY KEY (tool_id, sig)
);
-- An owner can put a published tool on Home for everyone who may open it.
ALTER TABLE builder_tools ADD COLUMN IF NOT EXISTS home INTEGER NOT NULL DEFAULT 0;
