-- Saved prompts (Rylee, 2026-12-26): something worth asking again, kept by one person or shared with roles.
-- worker/src/ops/saved-prompts.ts. Company tables: apply everywhere (dist/migrate.mjs). Safe to run again, and older images ignore them.
CREATE TABLE IF NOT EXISTS workspace_prompts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  created_by TEXT NOT NULL,                          -- who saved it
  by_name TEXT NOT NULL DEFAULT '',                  -- their name then, for when they have left
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  template TEXT NOT NULL,                            -- the words. [client name] is a blank to fill in each time
  source_slug TEXT NOT NULL DEFAULT '',              -- the page at serviceroad.ca/prompts/ it came from
  visibility TEXT NOT NULL DEFAULT 'private',        -- private (only who saved it, never an owner) | roles | everyone
  allowed_roles TEXT NOT NULL DEFAULT '[]',          -- for roles: which
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  removed_at TEXT NOT NULL DEFAULT '',
  removed_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS workspace_prompts_company ON workspace_prompts(company_id, removed_at);

-- The two below are used on the main database only (worker/src/prompt-counts.ts).
-- Which prompt page a workspace came from, so its first run and first build are counted once each. No person is in it.
CREATE TABLE IF NOT EXISTS prompt_from (
  company_id TEXT PRIMARY KEY,                       -- or the sign-up request's id, until its workspace is made
  slug TEXT NOT NULL,
  ran INTEGER NOT NULL DEFAULT 0,
  built INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
-- Totals by day. Nothing here says who or which company.
CREATE TABLE IF NOT EXISTS prompt_counts (
  day TEXT NOT NULL,
  event TEXT NOT NULL,                               -- signup_from_prompt | first_prompt_run | first_tool_or_site_built | prompt_saved_or_shared
  slug TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',                   -- for prompt_saved_or_shared: private | roles | everyone
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, event, slug, detail)
);
