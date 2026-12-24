-- People use OSMOSIS from inside the AI they already have (Claude, ChatGPT and others), signed in as themselves (Rylee,
-- 2026-12-23). worker/src/ops/own-ai.ts holds the rules, worker/src/mcp.ts the sign-in and the server those AIs talk to.
-- Control plane only (main database, public schema), like outside_tools. Apply with scripts/pg-migrate.sh, not -all.
-- Keys are kept only as SHA-256 hashes. Safe to run again.

-- What a company allows. No row: off.
CREATE TABLE IF NOT EXISTS own_ai_settings (
  company_id TEXT PRIMARY KEY,
  is_on INTEGER NOT NULL DEFAULT 0,
  levels TEXT NOT NULL DEFAULT '{}',         -- the most each role may allow its own AI: {role: off | look | change | full}
  any_app INTEGER NOT NULL DEFAULT 0,        -- 0: only the apps named in own-ai.ts; 1: any AI app that proves its address
  agreed TEXT NOT NULL DEFAULT '',           -- the wording the owner agreed to when turning it on
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- One AI asking to connect, from the moment it sends a person here until it collects its keys. Used once.
CREATE TABLE IF NOT EXISTS own_ai_requests (
  id_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  client_name TEXT NOT NULL,
  client_host TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  challenge TEXT NOT NULL,                   -- PKCE, S256
  state TEXT NOT NULL DEFAULT '',
  browser TEXT NOT NULL DEFAULT '',          -- hash of a cookie: only the browser the app sent here may answer
  status TEXT NOT NULL DEFAULT 'asking',     -- asking | allowed | used | declined
  user_id TEXT NOT NULL DEFAULT '',
  company_id TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL DEFAULT '',
  code_hash TEXT NOT NULL DEFAULT '',
  grant_id TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS own_ai_requests_code ON own_ai_requests (code_hash);

-- A person's AI, connected to one company as that person.
CREATE TABLE IF NOT EXISTS own_ai_grants (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  client_name TEXT NOT NULL,
  client_host TEXT NOT NULL,
  level TEXT NOT NULL,                       -- look | change | full: what the person allowed, never past what the company allows
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL DEFAULT '',
  ended_at TEXT NOT NULL DEFAULT '',
  ended_why TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS own_ai_grants_company ON own_ai_grants (company_id, user_id);

-- The keys an AI holds. A refresh key works once; used again later, it means a copy got out, and the connection ends.
CREATE TABLE IF NOT EXISTS own_ai_tokens (
  hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL,
  company_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,                        -- access | refresh
  expires_at INTEGER NOT NULL,
  used_at INTEGER NOT NULL DEFAULT 0,
  salt TEXT NOT NULL DEFAULT ''              -- a used refresh key: what its next keys are made with, so asking twice gives the same ones
);
CREATE INDEX IF NOT EXISTS own_ai_tokens_grant ON own_ai_tokens (grant_id);

-- Everything a connected AI asked for: what it looked up and what it prepared. The owner can read it.
CREATE TABLE IF NOT EXISTS own_ai_calls (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  grant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  who TEXT NOT NULL,
  client_name TEXT NOT NULL,
  tool TEXT NOT NULL,
  title TEXT NOT NULL,
  args TEXT NOT NULL DEFAULT '{}',
  kind TEXT NOT NULL,                        -- look | change
  change_id TEXT NOT NULL DEFAULT '',        -- the prepared change (agent_changes, in the company's own schema)
  needs TEXT NOT NULL DEFAULT '',            -- the level that change takes: change | full
  error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS own_ai_calls_company ON own_ai_calls (company_id, created_at);
CREATE INDEX IF NOT EXISTS own_ai_calls_change ON own_ai_calls (change_id);
