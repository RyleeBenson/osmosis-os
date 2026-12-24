-- Calculators (Mac app review finding 12c): the owner describes one, the AI drafts it, Service Road approves it
-- before anyone can use it. A calculator is inputs and formulas (JSON), never code. Control database: one row per
-- calculator, each belonging to one company.
CREATE TABLE calculators (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  request TEXT NOT NULL DEFAULT '',         -- the owner's own words
  spec TEXT NOT NULL DEFAULT '{}',          -- { inputs, outputs, notes }
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | approved | rejected | off
  review_note TEXT NOT NULL DEFAULT '',
  requested_by TEXT NOT NULL DEFAULT '',
  requested_by_id TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT NOT NULL DEFAULT '',
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX calculators_company ON calculators (company_id, status);
