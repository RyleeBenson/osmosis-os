-- Batch grouping for prepared changes from people's own AI (Rylee, 2026-12-29).
-- Every company schema (apply with scripts/pg-migrate-all.sh). Safe to run again, and older images ignore the column.
ALTER TABLE IF EXISTS agent_changes ADD COLUMN IF NOT EXISTS batch_id TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS agent_changes_batch ON agent_changes (batch_id);
