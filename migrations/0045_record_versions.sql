-- Every edit keeps the earlier version (Rylee, 2026-12-07). record_versions holds a full copy of a row as it was
-- before it was changed or removed, so the record can show "Edited" and anyone can see the older versions.
-- Removals keep the copy too: the row leaves its table, its copy (and its attachment rows) stay here.
CREATE TABLE IF NOT EXISTS record_versions (
  id TEXT PRIMARY KEY,
  tbl TEXT NOT NULL,                        -- inspections | dispatch_offers | jobs | ...
  row_id TEXT NOT NULL,
  action TEXT NOT NULL,                     -- edit | remove | takeback
  data TEXT NOT NULL,                       -- JSON of the row before the change
  extra TEXT NOT NULL DEFAULT '{}',         -- JSON: attachment rows, what was reversed
  actor TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS record_versions_row ON record_versions (tbl, row_id, at);
