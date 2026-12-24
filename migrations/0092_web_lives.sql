-- The browser OSMO uses while one person watches, and can take over (worker/src/ops/livebrowser.ts, 2026-12-23).
-- Control plane only (main database, public schema), like computer_tasks. Apply with scripts/pg-migrate.sh, not -all.
-- Safe to run again. What a person types into it is never in here.
CREATE TABLE IF NOT EXISTS web_lives (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  user_id TEXT NOT NULL,                     -- the only person who can see it or control it
  task TEXT NOT NULL,
  url TEXT NOT NULL,
  words TEXT NOT NULL DEFAULT '',            -- what they typed in Ask; anything else he wants to type is shown to them first. Emptied at the end
  status TEXT NOT NULL,                      -- ready (a card, no browser yet), starting, open, closed
  running INTEGER NOT NULL DEFAULT 0,        -- 1 while there is a browser
  control TEXT NOT NULL DEFAULT 'osmo',      -- osmo | person
  need TEXT NOT NULL DEFAULT '',             -- signin: the page wants a password, a code or a card, so it waits for them
  ask TEXT NOT NULL DEFAULT '',              -- what waits for their yes, as JSON. Emptied once answered
  said TEXT NOT NULL DEFAULT '',             -- yes | no | site (yes, and other pages there too)
  roam TEXT NOT NULL DEFAULT '',             -- the one site they let him open pages on by himself, for this job. Emptied at the end
  steps TEXT NOT NULL DEFAULT '[]',          -- what he did, in plain words
  answer TEXT NOT NULL DEFAULT '',
  why TEXT NOT NULL DEFAULT '',              -- why it closed
  warn TEXT NOT NULL DEFAULT '',             -- the words on a page that tried to give an AI orders
  box TEXT NOT NULL DEFAULT '',              -- the throwaway computer
  secret TEXT NOT NULL DEFAULT '',           -- its address and key, encrypted. Emptied at the end
  usd REAL NOT NULL DEFAULT 0,
  seen_at TEXT NOT NULL DEFAULT '',          -- the last time they had it on screen
  acted_at TEXT NOT NULL DEFAULT '',         -- the last time anyone did anything in it
  beat_at TEXT NOT NULL DEFAULT '',          -- the server looking after it is still there
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS web_lives_one ON web_lives (user_id) WHERE running = 1;
CREATE INDEX IF NOT EXISTS web_lives_company ON web_lives (company_id, created_at);
