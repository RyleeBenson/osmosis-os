-- Auto-approve for a linked tool (Rylee, 2026-12-22): OSMO carries on through a job in a tool such as GitHub without a Confirm
-- on each step. Off unless an owner turns it on for that one link. It never goes past the link's access level, and never covers
-- deletes, merges, money, messages to people, or anything the server can't name (worker/src/ops/outside.ts autoBlock).
-- Control plane only (main database, public schema), like outside_tools. Apply with scripts/pg-migrate.sh. Safe to run again.
ALTER TABLE IF EXISTS outside_tools ADD COLUMN IF NOT EXISTS auto TEXT NOT NULL DEFAULT '';          -- 'on' or ''
ALTER TABLE IF EXISTS outside_tools ADD COLUMN IF NOT EXISTS auto_by TEXT NOT NULL DEFAULT '';       -- who turned it on (user id)
ALTER TABLE IF EXISTS outside_tools ADD COLUMN IF NOT EXISTS auto_by_name TEXT NOT NULL DEFAULT '';
ALTER TABLE IF EXISTS outside_tools ADD COLUMN IF NOT EXISTS auto_at TEXT NOT NULL DEFAULT '';
-- On each request: '' when a person pressed Confirm; otherwise the name of who turned auto-approve on. run: the question it came from.
ALTER TABLE IF EXISTS outside_calls ADD COLUMN IF NOT EXISTS auto TEXT NOT NULL DEFAULT '';
ALTER TABLE IF EXISTS outside_calls ADD COLUMN IF NOT EXISTS run TEXT NOT NULL DEFAULT '';
-- A person pressed Stop on a question while OSMO was working: nothing more goes out on its own for that question.
CREATE TABLE IF NOT EXISTS outside_runs (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  company_id TEXT NOT NULL,
  stopped_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (id, user_id)
);
