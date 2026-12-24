-- Public pages OSMO opened for one person's question, with a picture of each (ops/looker.ts). Kept 30 days.
CREATE TABLE IF NOT EXISTS web_looks (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  user_id TEXT NOT NULL,                     -- only this person can see them
  run TEXT NOT NULL DEFAULT '',              -- the question they belong to, so the chat can show them as they come in
  url TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,                      -- opening, done, refused (robots, a robot check, not there), stopped
  why TEXT NOT NULL DEFAULT '',
  warn TEXT NOT NULL DEFAULT '',             -- set when the page tried to give an AI orders; its words never reached the AI
  top_file TEXT NOT NULL DEFAULT '',
  all_file TEXT NOT NULL DEFAULT '',
  frames TEXT NOT NULL DEFAULT '[]',         -- on the way down the page, when asked: [{file, on, down}]
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS web_looks_run ON web_looks(user_id, run);
CREATE INDEX IF NOT EXISTS web_looks_old ON web_looks(created_at);
