-- Google's terms for AI tools (in force February 1, 2027): nothing kept once access is taken away. When Google stops a sign-in, its owner has
-- 7 days to sign in again. Control plane only (main database): apply with scripts/pg-migrate.sh, not -all. Safe to run again, and older images ignore both.
CREATE TABLE IF NOT EXISTS google_signins (          -- one row per Google sign-in Ops has looked at
  ref TEXT PRIMARY KEY,                              -- the mailbox (mail_accounts.id) or the linked tool (outside_tools.id)
  company_id TEXT NOT NULL,
  kind TEXT NOT NULL,                                -- mail | link
  name TEXT NOT NULL DEFAULT '',                     -- the address, or the tool's name
  checked_at TEXT NOT NULL DEFAULT '',               -- the daily look at whether Google still takes it
  stopped_at TEXT NOT NULL DEFAULT '',               -- when Google first refused it; empty: it works
  by_date TEXT NOT NULL DEFAULT '',                  -- the last day to sign in again, the company's own date
  warned_first TEXT NOT NULL DEFAULT '',             -- when the owners were emailed
  warned_last TEXT NOT NULL DEFAULT '',              -- and again, the day before
  ended_at TEXT NOT NULL DEFAULT ''                  -- when it was disconnected because nobody did
);
CREATE INDEX IF NOT EXISTS google_signins_company ON google_signins(company_id);
CREATE TABLE IF NOT EXISTS link_switches (           -- a sign-in with another Google account, held until an owner says which one to use
  link_id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  who TEXT NOT NULL,
  was TEXT NOT NULL,
  secret TEXT NOT NULL,                              -- encrypted
  expires_at TEXT NOT NULL
);
