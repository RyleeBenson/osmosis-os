-- Confirm the load before leaving (Mac app review finding 12a): each thing on the load list is ticked, scanned or
-- seen in a photo, then a person confirms the load. load_checks keeps each photo check (what the AI thought it saw)
-- and each confirmation (what was on, what was left behind and why). Photos hang off a check through attachments
-- (owner 'load').
ALTER TABLE loadout_items ADD COLUMN checked_at TEXT NOT NULL DEFAULT '';
ALTER TABLE loadout_items ADD COLUMN checked_by TEXT NOT NULL DEFAULT '';
ALTER TABLE loadout_items ADD COLUMN checked_via TEXT NOT NULL DEFAULT '';     -- tick | scan | photo
CREATE TABLE IF NOT EXISTS load_checks (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL,
  job_id TEXT,
  kind TEXT NOT NULL,                       -- photo | confirm
  person_id TEXT,
  author TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL,
  result TEXT NOT NULL DEFAULT '{}',        -- photo: { items: [{ id, seen, note }], extra: [] }. confirm: { on: [], short: [] }
  note TEXT NOT NULL DEFAULT '',
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS load_checks_booking ON load_checks(booking_id, at);
