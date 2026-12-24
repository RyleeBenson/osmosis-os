-- Master tickets (large-project companies, private SSI demo 2026-12-07). One per project, day and shift. It rolls up
-- what was actually on the project that shift (people from timesheets, units from field tickets, rentals, extras from
-- ticket lines and lines the supervisor adds) and checks it against the plan (people and units assigned, project
-- needs). Missing items are flagged. Approval chain: the supervisor checks, dispatch reviews, the office approves rates.
-- While a master ticket is open its lines are worked out live from the records; checking it saves them as they stood.
CREATE TABLE IF NOT EXISTS master_tickets (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,              -- M-1001
  project_id TEXT NOT NULL,
  work_date TEXT NOT NULL,
  shift TEXT NOT NULL DEFAULT 'day',        -- day | night
  status TEXT NOT NULL DEFAULT 'open',      -- open | checked | reviewed | approved
  note TEXT NOT NULL DEFAULT '',            -- the supervisor's word on the exceptions
  checked_by TEXT NOT NULL DEFAULT '', checked_at TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT NOT NULL DEFAULT '', reviewed_at TEXT NOT NULL DEFAULT '',
  approved_by TEXT NOT NULL DEFAULT '', approved_at TEXT NOT NULL DEFAULT '',
  returned_by TEXT NOT NULL DEFAULT '', returned_reason TEXT NOT NULL DEFAULT '',
  exceptions INTEGER NOT NULL DEFAULT 0,    -- flagged lines when it was checked
  subtotal REAL NOT NULL DEFAULT 0,         -- set when the office approves
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS master_tickets_day ON master_tickets(project_id, work_date, shift);
CREATE INDEX IF NOT EXISTS master_tickets_status ON master_tickets(status, work_date);
CREATE TABLE IF NOT EXISTS master_ticket_lines (
  id TEXT PRIMARY KEY,
  master_id TEXT NOT NULL,
  section TEXT NOT NULL,                    -- people | units | rentals | extras
  ref_id TEXT NOT NULL DEFAULT '',          -- person, unit, rental or price item
  label TEXT NOT NULL,
  what TEXT NOT NULL DEFAULT '',            -- people: role; units: unit type; extras: line kind
  detail TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',          -- JSON [[entity, id, label]] the line came from
  planned INTEGER NOT NULL DEFAULT 0,       -- 1 when the plan had it
  qty REAL NOT NULL DEFAULT 0,
  uom TEXT NOT NULL DEFAULT '',
  rate REAL,                                -- null: billed on the source ticket, or no rate yet
  book_rate REAL,                           -- what the price book said
  amount REAL NOT NULL DEFAULT 0,
  rate_editable INTEGER NOT NULL DEFAULT 0, -- the office sets this line's rate here (not billed on a field ticket)
  flags TEXT NOT NULL DEFAULT '[]',         -- JSON ["No hours recorded", ...]
  manual INTEGER NOT NULL DEFAULT 0,        -- added by a person on the master ticket
  sort INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS master_ticket_lines_master ON master_ticket_lines(master_id);
-- Rentals that belong to a project roll up onto its master tickets.
ALTER TABLE rentals ADD COLUMN project_id TEXT;
