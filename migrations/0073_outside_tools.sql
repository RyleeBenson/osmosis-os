-- Outside tools an owner links to Ask (MCP, Rylee, 2026-12-17: owners connect them themselves). Control plane only (main
-- database, public schema), like mail_accounts. Apply with scripts/pg-migrate.sh, not -all. Safe to run again.
CREATE TABLE IF NOT EXISTS outside_tools (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  name TEXT NOT NULL,
  host TEXT NOT NULL,                        -- shown to people; the full address is in secret, since some carry a key
  known TEXT NOT NULL DEFAULT '',            -- the id on the "What you already use" list, when it is one of those
  status TEXT NOT NULL DEFAULT 'new',        -- new | ready (signed in, not turned on) | live | signin (has to sign in again)
  secret TEXT NOT NULL DEFAULT '',           -- encrypted with MAIL_TOKEN_KEY: address, key, app details, tokens
  state TEXT NOT NULL DEFAULT '',            -- one-time value of a sign-in under way
  tools TEXT NOT NULL DEFAULT '[]',          -- what it offers and what the owner allowed for each
  roles TEXT NOT NULL DEFAULT '[]',          -- who besides owners may use it through Ask
  error TEXT NOT NULL DEFAULT '',
  agreed TEXT NOT NULL DEFAULT '',           -- the wording the owner agreed to when turning it on
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS outside_tools_company ON outside_tools (company_id);

-- Everything that was asked of an outside tool, with exactly what was sent. A change waits here for Confirm.
CREATE TABLE IF NOT EXISTS outside_calls (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  link_id TEXT NOT NULL,
  link_name TEXT NOT NULL,
  tool TEXT NOT NULL,
  hash TEXT NOT NULL,                        -- the tool as it was described when this was prepared
  user_id TEXT NOT NULL,
  who TEXT NOT NULL,
  args TEXT NOT NULL DEFAULT '{}',
  kind TEXT NOT NULL,                        -- look | change
  status TEXT NOT NULL,                      -- waiting | running | done | failed | unsure | dropped
  result TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  done_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS outside_calls_company ON outside_calls (company_id, created_at);
