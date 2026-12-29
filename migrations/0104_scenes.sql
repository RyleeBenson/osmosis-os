-- 3D scenes OSMO makes in Blender (Rylee, 2026-12-27). worker/src/ops/scenes. The first two are company tables: apply everywhere
-- (dist/migrate.mjs). Safe to run again, and older images ignore them.
CREATE TABLE IF NOT EXISTS scenes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  shape TEXT NOT NULL DEFAULT 'wide',                -- wide | tall | square
  status TEXT NOT NULL DEFAULT 'working',            -- working | ready | stopped | removed
  work TEXT NOT NULL DEFAULT '',                     -- what is being done now: make | change | full
  want TEXT NOT NULL DEFAULT '',                     -- the words being worked on, so a stopped one can be tried again
  doing TEXT NOT NULL DEFAULT '',                    -- one plain line, for the person watching
  why TEXT NOT NULL DEFAULT '',                      -- in plain words, when it stopped
  build TEXT NOT NULL DEFAULT '',                    -- the piece of work going on, where its cost is counted
  live INTEGER NOT NULL DEFAULT 0,                   -- the version a change starts from
  created_by TEXT NOT NULL,                          -- the person's name then
  created_user TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS scenes_newest ON scenes(status, created_at);
-- Every version stays. The pictures, the film and the Blender file are in files.
CREATE TABLE IF NOT EXISTS scene_versions (
  scene_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  base INTEGER NOT NULL DEFAULT 0,                   -- the version it was changed from
  ask TEXT NOT NULL,
  says TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL,
  frames INTEGER NOT NULL DEFAULT 0,                 -- 0: a still. Otherwise how many frames, 24 a second
  facts TEXT NOT NULL DEFAULT '{}',
  look TEXT NOT NULL,                                -- file ids
  full_pic TEXT NOT NULL DEFAULT '',
  film TEXT NOT NULL DEFAULT '',
  blend TEXT NOT NULL DEFAULT '',
  by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (scene_id, n)
);
-- Main database only: films waiting for or using a graphics card. key_hash opens that one film's files and nothing else, until it is over.
CREATE TABLE IF NOT EXISTS scene_draws (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  scene_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  build_id TEXT NOT NULL,                            -- where its cost is counted
  status TEXT NOT NULL DEFAULT 'waiting',            -- waiting | starting | drawing | done | failed | stopped
  key_hash TEXT NOT NULL DEFAULT '',
  run TEXT NOT NULL DEFAULT '',                      -- the job's run in Azure
  first_frame INTEGER NOT NULL DEFAULT 1,
  frames INTEGER NOT NULL,
  drawn INTEGER NOT NULL DEFAULT 0,
  began_at TEXT NOT NULL DEFAULT '',                 -- when the card started working on it
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS scene_draws_open ON scene_draws(status, created_at);
CREATE INDEX IF NOT EXISTS scene_draws_scene ON scene_draws(company_id, scene_id);
