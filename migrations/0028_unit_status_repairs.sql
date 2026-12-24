-- Truck down, end to end (docs/TRUCK-DOWN-PLAN.md): every status move of a unit is a history row (who, when, why,
-- from what to what), and taking a truck down for repair opens a repair record that stays after it is closed.
-- New unit statuses (no schema change, units.status is text): pending (reported broken, being looked at) and
-- repair_on_site (a mechanic is fixing it where it stopped). Nothing here is ever deleted.
CREATE TABLE IF NOT EXISTS unit_status_history (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  at TEXT NOT NULL,
  from_status TEXT NOT NULL DEFAULT '',
  to_status TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',          -- breakdown | inspection | decision | return | fleet
  repair_id TEXT,
  actor TEXT NOT NULL DEFAULT '',
  person_id TEXT
);
CREATE INDEX IF NOT EXISTS unit_status_history_unit ON unit_status_history(unit_id, at);

CREATE TABLE IF NOT EXISTS repairs (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  route TEXT NOT NULL,                      -- on_site | our_shop | outside_shop | parked | keep_working
  reason TEXT NOT NULL DEFAULT '',
  shop_name TEXT NOT NULL DEFAULT '',       -- outside shop
  po TEXT NOT NULL DEFAULT '',
  expected_back TEXT,                       -- date
  status TEXT NOT NULL DEFAULT 'open',      -- open | closed
  opened_at TEXT NOT NULL,
  opened_by TEXT NOT NULL DEFAULT '',
  work_done TEXT NOT NULL DEFAULT '',
  parts_cost REAL,
  labour_cost REAL,
  closed_at TEXT,
  closed_by TEXT NOT NULL DEFAULT '',
  inspection_id TEXT                        -- the passed inspection that cleared it
);
CREATE INDEX IF NOT EXISTS repairs_unit ON repairs(unit_id, opened_at);
