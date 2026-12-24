-- The builder agent (Rylee's yes, 2026-12-16): an owner describes a tool, the agent writes and tests it in a sealed
-- computer, the owner publishes it. This file holds what it costs and the builds; worker/src/ops/builder/spend.ts.
-- Money is kept in whole millionths of a US dollar, so nothing is lost to rounding. Safe to run again.

-- What the company used each month, for its bill. There is no monthly limit. held is money set aside for a step that
-- has not reported back yet; spent is what was used.
CREATE TABLE IF NOT EXISTS builder_months (
  month TEXT PRIMARY KEY,                    -- YYYY-MM in the company's time zone
  spent INTEGER NOT NULL DEFAULT 0,
  held INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- One build: an owner's ask, worked on by the agent until it is ready, stopped or out of budget.
CREATE TABLE IF NOT EXISTS builder_builds (
  id TEXT PRIMARY KEY,
  tool_id TEXT NOT NULL,
  ask TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planning',   -- planning | planned | running | ready | stopped | dropped
  plan TEXT NOT NULL DEFAULT '{}',           -- what the owner was shown and agreed to, with their answers
  log TEXT NOT NULL DEFAULT '[]',            -- plain lines of what it is doing, for the owner to watch
  files TEXT NOT NULL DEFAULT '{}',          -- the code so far, so a stopped build can carry on
  version_id TEXT NOT NULL DEFAULT '',       -- what it made
  why TEXT NOT NULL DEFAULT '',              -- in plain words, when it stopped or failed
  spent INTEGER NOT NULL DEFAULT 0,
  held INTEGER NOT NULL DEFAULT 0,
  cap INTEGER NOT NULL,                      -- where this one build pauses; Carry on raises it
  steps INTEGER NOT NULL DEFAULT 0,
  stop_at TEXT NOT NULL DEFAULT '',          -- the time limit, UTC ISO
  created_by TEXT NOT NULL,
  created_user TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- One build at a time per company: the database refuses a second one.
CREATE UNIQUE INDEX IF NOT EXISTS builder_one_running ON builder_builds(status) WHERE status='running';
CREATE INDEX IF NOT EXISTS builder_builds_tool ON builder_builds(tool_id, created_at);

-- Every step that cost something: what was set aside before it and what it really cost.
CREATE TABLE IF NOT EXISTS builder_costs (
  id TEXT PRIMARY KEY,
  build_id TEXT NOT NULL,
  month TEXT NOT NULL,
  what TEXT NOT NULL,                        -- ai | computer
  held INTEGER NOT NULL,
  spent INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'held',       -- held | settled | released
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  settled_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS builder_costs_build ON builder_costs(build_id, created_at);

-- A tool the company built. Nobody but its owners sees it until a version is published.
CREATE TABLE IF NOT EXISTS builder_tools (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  about TEXT NOT NULL DEFAULT '',
  live_version TEXT NOT NULL DEFAULT '',     -- '' until an owner publishes
  roles TEXT NOT NULL DEFAULT '[]',          -- who may open it once published; owners always may
  status TEXT NOT NULL DEFAULT 'on',         -- on | off
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- Every version ever made is kept, so going back is choosing an earlier row.
CREATE TABLE IF NOT EXISTS builder_versions (
  id TEXT PRIMARY KEY,
  tool_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  build_id TEXT NOT NULL,
  touches TEXT NOT NULL,                     -- tool.json: the lists it reads, its own drawers, the changes it can prepare
  summary TEXT NOT NULL DEFAULT '{}',        -- what it does, what was assumed, what was left out
  checks TEXT NOT NULL DEFAULT '[]',         -- what Ops itself checked before calling it ready
  files TEXT NOT NULL,
  js TEXT NOT NULL,
  css TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  published_at TEXT NOT NULL DEFAULT '',
  published_by TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS builder_versions_n ON builder_versions(tool_id, n);
-- A tool's own records. What is typed in a preview is kept apart from the real ones.
CREATE TABLE IF NOT EXISTS builder_records (
  id TEXT PRIMARY KEY,
  tool_id TEXT NOT NULL,
  drawer TEXT NOT NULL,
  preview INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,
  by_user TEXT NOT NULL,
  by_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS builder_records_drawer ON builder_records(tool_id, preview, drawer, updated_at);
