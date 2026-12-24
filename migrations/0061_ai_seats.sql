-- AI seats and team agents (2026-12-15). Each person in a company has an AI seat that decides which model answers them
-- and how many questions they get a month (worker/src/ops/seats.ts). Each team can have one agent, set up by the
-- team's lead and used by anyone on the team (worker/src/ops/agents.ts). Service Road turns this on per company
-- (companies.settings.aiSeats); with it off, none of these tables are read. Each company has its own database or
-- schema, so these tables carry no company id. Apply with scripts/pg-migrate-all.sh, and to the demo database.

-- A person's seat and teams where an owner changed them. No row: the seat and teams that go with their role.
CREATE TABLE IF NOT EXISTS ai_seats (
  user_id TEXT PRIMARY KEY,
  seat TEXT NOT NULL DEFAULT '',            -- crew | staff | lead; '' follows the role
  teams TEXT NOT NULL DEFAULT '',           -- JSON list of teams; '' follows the role
  leads TEXT NOT NULL DEFAULT '[]',         -- JSON list of the teams this person leads
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

-- What was used, per month. who is a user id, or team:<team> for a team agent's shared answers. A question is counted
-- before the AI is called, in one statement that refuses at the cap, so two requests at once can't both take the last one.
CREATE TABLE IF NOT EXISTS ai_seat_usage (
  who TEXT NOT NULL,
  kind TEXT NOT NULL,                       -- question | build | agent
  month TEXT NOT NULL,                      -- YYYY-MM in the company's time zone
  n INTEGER NOT NULL DEFAULT 0,
  usd REAL NOT NULL DEFAULT 0,              -- what the AI calls cost Service Road; never shown to the company
  updated_at TEXT NOT NULL,
  PRIMARY KEY (who, kind, month)
);

-- One agent per team: the id is ta-<team>. Edits and removals keep the earlier version (record_versions).
CREATE TABLE IF NOT EXISTS team_agents (
  id TEXT PRIMARY KEY,
  team TEXT NOT NULL,                       -- dispatch | sales | hr | operations | marketing
  name TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',    -- the lead's own words on how the team works
  areas TEXT NOT NULL DEFAULT '[]',         -- JSON list: what it may look at, inside the team's fixed list
  enabled INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- A change a team agent prepared for a lead. Nothing happens until that lead presses Confirm; then the server checks
-- it again and saves it through the same route the screen uses, with that person's own sign-in.
CREATE TABLE IF NOT EXISTS agent_changes (
  id TEXT PRIMARY KEY,
  team TEXT NOT NULL,
  user_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  lines TEXT NOT NULL DEFAULT '[]',         -- [{label, from, to}] as shown to the lead
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '{}',
  tbl TEXT NOT NULL DEFAULT '',             -- the record it changes, and how it looked when this was prepared
  row_id TEXT NOT NULL DEFAULT '',
  before TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'waiting',   -- waiting | saving | done | refused | dropped
  result TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS agent_changes_team ON agent_changes (team, created_at);
