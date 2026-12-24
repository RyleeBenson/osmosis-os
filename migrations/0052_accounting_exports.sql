-- Sage Intacct export (private SSI demo, 2026-12-08). Two files the accountant imports into Intacct: AR invoices and
-- a job-cost GL journal for labour. Intacct does not catch a file imported twice, so every download is a batch here and
-- the invoices and timesheets in it carry the batch id. Sending them again needs an explicit "export again".
CREATE TABLE IF NOT EXISTS accounting_exports (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                       -- ar_invoices | gl_labour
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  ref_ids TEXT NOT NULL DEFAULT '[]',       -- JSON ids of the invoices or timesheets in the file
  items INTEGER NOT NULL DEFAULT 0,         -- invoices or journal entries
  line_count INTEGER NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,            -- AR: total due; GL: total debits
  again INTEGER NOT NULL DEFAULT 0,         -- 1 when a person chose to send records already in an earlier batch
  filename TEXT NOT NULL DEFAULT '',
  file TEXT NOT NULL DEFAULT '',            -- the CSV exactly as downloaded, so it can be downloaded again unchanged
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS accounting_exports_kind ON accounting_exports(kind, created_at);
ALTER TABLE invoices ADD COLUMN intacct_batch TEXT;
ALTER TABLE timesheets ADD COLUMN intacct_batch TEXT;

-- On call (dispatch extras, same deploy): who answers after hours, by day. One row per stretch; a person can be on
-- call while working days. Removing a stretch keeps a copy (record_versions).
CREATE TABLE IF NOT EXISTS on_call (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  sample INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS on_call_dates ON on_call(start_date, end_date);
