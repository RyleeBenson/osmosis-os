-- Ops on a person's own computer (Rylee, 2026-12-20: the owner decides how far, up to everything). worker/src/ops/computer.ts.
-- Control plane only (main database, public schema), like outside_tools. Apply with scripts/pg-migrate.sh, not -all.
-- Safe to run again.

-- A computer someone linked from the Mac or Windows app. The app makes the key; only its fingerprint is kept here.
CREATE TABLE IF NOT EXISTS computers (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  who TEXT NOT NULL,
  name TEXT NOT NULL,
  os TEXT NOT NULL DEFAULT '',               -- mac | windows
  version TEXT NOT NULL DEFAULT '',          -- the app's version
  key_hash TEXT NOT NULL UNIQUE,
  seen_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  removed_at TEXT NOT NULL DEFAULT ''        -- set when it is taken off: its key stops working at once
);
CREATE INDEX IF NOT EXISTS computers_company ON computers (company_id, user_id);

-- The most a role or one person may allow on their own computer. A person's row wins over their role's.
CREATE TABLE IF NOT EXISTS computer_rules (
  company_id TEXT NOT NULL,
  kind TEXT NOT NULL,                        -- role | person
  who TEXT NOT NULL,                         -- the role, or the user id
  level TEXT NOT NULL,                       -- off | look | change | full
  whole INTEGER NOT NULL DEFAULT 0,          -- may open the whole computer, not only folders
  skip INTEGER NOT NULL DEFAULT 0,           -- may run without asking
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, kind, who)
);

-- One thing asked of a computer. The answer is only shown to the person who asked.
CREATE TABLE IF NOT EXISTS computer_tasks (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  computer_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  ask TEXT NOT NULL,
  status TEXT NOT NULL,                      -- running | done | stopped
  why TEXT NOT NULL DEFAULT '',
  steps TEXT NOT NULL DEFAULT '[]',          -- what it did, one line each
  answer TEXT NOT NULL DEFAULT '',
  usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS computer_tasks_user ON computer_tasks (company_id, user_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS computer_one_running ON computer_tasks (computer_id) WHERE status = 'running';

-- What the computer is asked to do, one row a step. What goes out and what comes back is encrypted and emptied once read.
CREATE TABLE IF NOT EXISTS computer_calls (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  company_id TEXT NOT NULL,
  computer_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  call TEXT NOT NULL,
  status TEXT NOT NULL,                      -- waiting | taken | done | refused | dropped
  result TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS computer_calls_next ON computer_calls (computer_id, status, created_at);
