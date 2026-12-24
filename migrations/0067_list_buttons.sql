-- Buttons on a company's own lists (Rylee, 2026-12-16): a saved action with steps, e.g. Award makes one job and one draft
-- purchase order from the bid. worker/src/ops/listbuttons.ts. A person presses, sees every step, and confirms once.
ALTER TABLE custom_categories ADD COLUMN IF NOT EXISTS buttons TEXT NOT NULL DEFAULT '[]';
CREATE TABLE IF NOT EXISTS list_button_runs (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL,
  button_id TEXT NOT NULL,
  record_id TEXT NOT NULL,
  once_key TEXT NOT NULL,                    -- the record, or the value only one record may be pressed for (one bid per load)
  label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',    -- running | part (stopped with some steps saved) | done
  steps TEXT NOT NULL DEFAULT '[]',          -- what was confirmed, and what each step saved
  by_id TEXT NOT NULL,
  by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS list_button_runs_once ON list_button_runs (category_id, button_id, once_key);
CREATE INDEX IF NOT EXISTS list_button_runs_record ON list_button_runs (record_id);
