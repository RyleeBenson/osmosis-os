-- Which AI model a person starts on, for each kind of work (Rylee, 2026-12-23: everyone can switch, starting on their plan's
-- model and never above it). No row: the usual one. A saved pick the plan no longer covers is skipped, not deleted, so it is
-- there again if they move back up (worker/src/ops/models.ts, seats.ts modelFor). Setup never reads this.
-- Each company has its own schema, so there is no company id. Apply with scripts/pg-migrate-all.sh, and to the demo database.
CREATE TABLE IF NOT EXISTS ai_picks (
  user_id TEXT NOT NULL,
  work TEXT NOT NULL,                       -- ask | build | film
  pick TEXT NOT NULL,                       -- luna | sol | astra
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, work)
);
