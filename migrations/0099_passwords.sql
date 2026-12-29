-- Passwords (Rylee, 2026-12-26): sign-ins a team shares, locked on each person's own device before they are sent here.
-- What is in these tables can't be opened with what is in this database, or by us: worker/src/ops/passwords.ts, web/src/pwlock.ts,
-- docs/PASSWORDS-DESIGN.md. A name and a website address are kept as written; everything else is locked.
-- Company tables: apply everywhere (dist/migrate.mjs). Safe to run again, and older images ignore them.
CREATE TABLE IF NOT EXISTS pw_keys (                 -- one row per person who has set a vault password
  user_id TEXT PRIMARY KEY,
  pub TEXT NOT NULL,                                 -- their public key: others lock things to it
  kept TEXT NOT NULL,                                -- their private key, locked under their vault password and under their recovery code, and sealed again here
  made_at TEXT NOT NULL,
  again_at TEXT NOT NULL DEFAULT '',                 -- when they last started over, having lost both: someone should check it was really them
  updated_at TEXT NOT NULL,
  known TEXT NOT NULL DEFAULT '',                    -- whose keys they have shared with before, locked by them from the first day: how they notice one being swapped, or this being emptied
  known_n INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pw_was (                  -- a vault put away by starting over, or by leaving the team: 30 days, then deleted
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  at TEXT NOT NULL,
  pub TEXT NOT NULL,
  kept TEXT NOT NULL,
  known TEXT NOT NULL DEFAULT '',
  again_at TEXT NOT NULL DEFAULT '',
  made_at TEXT NOT NULL,
  grants TEXT NOT NULL DEFAULT '[]'                  -- the rows of pw_grants that were theirs, still locked to that key
);
CREATE INDEX IF NOT EXISTS pw_was_user ON pw_was(user_id, at);

CREATE TABLE IF NOT EXISTS pw_codes (                -- the emailed code for setting up, starting over or putting back. Ten minutes, five tries
  user_id TEXT PRIMARY KEY,
  what TEXT NOT NULL,                                -- set | again | undo
  code TEXT NOT NULL,                                -- sealed
  expires_at TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pw_items (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'password',             -- password | with (sign in with Google and the like) | secret (a key, a code, a Wi-Fi password)
  name TEXT NOT NULL,                                -- readable here
  host TEXT NOT NULL DEFAULT '',                     -- readable here: the website it is for
  body TEXT NOT NULL,                                -- locked: user name, password, 2-step key, notes, the websites it may be filled on
  ver INTEGER NOT NULL DEFAULT 1,                    -- goes up with every save, and every save has a new key
  who TEXT NOT NULL DEFAULT '{}',                    -- {"use":[],"copy":[],"manage":[]} of 'all', 'role:<role>', 'user:<id>'
  mine INTEGER NOT NULL DEFAULT 0,                   -- 1: only the person who saved it, not even an owner
  seen TEXT NOT NULL DEFAULT '[]',                   -- who could copy this password since it was last changed
  by_user TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  changed_at TEXT NOT NULL,                          -- when the password itself last changed
  removed_at TEXT NOT NULL DEFAULT '',
  removed_by TEXT NOT NULL DEFAULT '',
  save TEXT NOT NULL DEFAULT '',                     -- made up anew at every save: keys only land beside the save they came with
  aside TEXT NOT NULL DEFAULT ''                     -- private ones only: put away with that vault (pw_was)
);

CREATE TABLE IF NOT EXISTS pw_grants (               -- one row per person per sign-in: its key, locked to that person
  item_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  level TEXT NOT NULL,                               -- use | copy | manage
  ver INTEGER NOT NULL,
  locked TEXT NOT NULL,                              -- copy, manage: the key. use: half of it, no good alone
  half TEXT NOT NULL DEFAULT '',                     -- use: the other half, sealed. It only ever goes to the browser that signs in
  PRIMARY KEY (item_id, user_id)
);
CREATE INDEX IF NOT EXISTS pw_grants_user ON pw_grants(user_id);

CREATE TABLE IF NOT EXISTS pw_old (                  -- what a sign-in was before it was saved again, still locked: 30 days, then deleted
  item_id TEXT NOT NULL,
  ver INTEGER NOT NULL,
  at TEXT NOT NULL,                                  -- when it was saved over
  by_name TEXT NOT NULL,                             -- by whom
  body TEXT NOT NULL,
  grants TEXT NOT NULL DEFAULT '[]',                 -- the keys of those who could see it then. Only someone who may change it now gets theirs
  PRIMARY KEY (item_id, ver)
);
CREATE INDEX IF NOT EXISTS pw_old_at ON pw_old(at);

CREATE TABLE IF NOT EXISTS pw_log (                  -- who did what with which sign-in, a year of it. Never what is in it
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  who TEXT NOT NULL,
  what TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS pw_log_item ON pw_log(item_id, at);
CREATE INDEX IF NOT EXISTS pw_log_at ON pw_log(at);
