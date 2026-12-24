-- Win and plan the work (large-project companies, private SSI demo 2026-12-08).
-- Divisions and cost centres, estimates with a cost build-up and award to a project, change orders, purchase orders
-- with rented-in equipment and cost recovery. Project controls read all of it.

-- Divisions (business units such as Vacuum and vapour, Mechanical and valve). A division's cost centre and location
-- are the department and location codes the accounting system uses (Sage Intacct DEPT_ID and LOCATION_ID).
CREATE TABLE IF NOT EXISTS divisions (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,                -- short code shown on screens: VAC, MECH
  name TEXT NOT NULL,
  cost_centre TEXT NOT NULL DEFAULT '',     -- accounting department / cost centre code
  location TEXT NOT NULL DEFAULT '',        -- accounting location code
  active INTEGER NOT NULL DEFAULT 1,
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
ALTER TABLE projects ADD COLUMN division_id TEXT;
ALTER TABLE projects ADD COLUMN estimate_id TEXT;
ALTER TABLE people ADD COLUMN division_id TEXT;
ALTER TABLE units ADD COLUMN division_id TEXT;
-- The customer's ID in the accounting system (Sage Intacct CUSTOMER_ID), for the export.
ALTER TABLE customers ADD COLUMN acct_id TEXT NOT NULL DEFAULT '';

-- Estimates: a simple service quote or a major tender, built from costs. One row per version; versions of the same
-- bid share `family`. The latest version is the live one; earlier ones are kept as they were.
-- status: draft | submitted | approved | sent | awarded | lost | void
CREATE TABLE IF NOT EXISTS estimates (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL,                     -- E-1001 (same for every version)
  version INTEGER NOT NULL DEFAULT 1,
  family TEXT NOT NULL,                     -- id of version 1
  customer_id TEXT,
  opportunity_id TEXT,
  site_id TEXT,
  division_id TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'turnaround',  -- service | turnaround | shutdown | maintenance | program
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  shifts TEXT NOT NULL DEFAULT 'day',       -- day | day_night
  hours_per_shift REAL NOT NULL DEFAULT 12,
  burden_pct REAL NOT NULL DEFAULT 22,      -- payroll burden on wages: CPP, EI, WCB, benefits, vacation
  ot_after REAL NOT NULL DEFAULT 8,         -- hours a day at straight time
  dt_after REAL NOT NULL DEFAULT 0,         -- hours a day after which double time applies (0: none)
  ot_cost REAL NOT NULL DEFAULT 1.5,        -- wage multiplier for overtime
  dt_cost REAL NOT NULL DEFAULT 2,
  ot_bill REAL NOT NULL DEFAULT 1.5,        -- bill rate multiplier for overtime hours (the customer's rate agreement)
  dt_bill REAL NOT NULL DEFAULT 2,
  overhead_pct REAL NOT NULL DEFAULT 8,     -- company overhead carried by the job (not in the project budget)
  contingency_pct REAL NOT NULL DEFAULT 5,  -- risk allowance, goes into the project budget as other costs
  target_margin REAL NOT NULL DEFAULT 25,   -- margin the company wants on this kind of work (%)
  scope TEXT NOT NULL DEFAULT '',           -- what the customer reads on the proposal
  notes TEXT NOT NULL DEFAULT '',           -- internal
  status TEXT NOT NULL DEFAULT 'draft',
  cost REAL NOT NULL DEFAULT 0,             -- totals saved on every change, for lists
  price REAL NOT NULL DEFAULT 0,
  submitted_by TEXT NOT NULL DEFAULT '', submitted_at TEXT NOT NULL DEFAULT '',
  approved_by TEXT NOT NULL DEFAULT '', approved_at TEXT NOT NULL DEFAULT '', approve_note TEXT NOT NULL DEFAULT '',
  sent_at TEXT NOT NULL DEFAULT '',
  awarded_at TEXT NOT NULL DEFAULT '',
  lost_reason TEXT NOT NULL DEFAULT '',
  project_id TEXT,
  sample INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS estimates_version ON estimates(number, version);
CREATE INDEX IF NOT EXISTS estimates_family ON estimates(family);
CREATE TABLE IF NOT EXISTS estimate_lines (
  id TEXT PRIMARY KEY,
  estimate_id TEXT NOT NULL,
  category TEXT NOT NULL,                   -- labour | supervision | equipment | rentals | subcontract | consumables | travel | accommodation | fuel | mobilization | other
  label TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',            -- labour and supervision: operator | swamper | labourer | supervisor
  unit_type TEXT NOT NULL DEFAULT '',       -- equipment: unit_types.code
  shift TEXT NOT NULL DEFAULT 'day',
  qty REAL NOT NULL DEFAULT 1,              -- people, units or items
  days REAL NOT NULL DEFAULT 1,
  hours REAL NOT NULL DEFAULT 0,            -- hours a day (labour, equipment by the hour); 0: the estimate's shift length
  uom TEXT NOT NULL DEFAULT 'hr',           -- hr | day | each | km | L | night
  cost_rate REAL NOT NULL DEFAULT 0,        -- labour: base wage an hour (burden added); others: cost per uom
  bill_rate REAL,                           -- what the customer pays per uom; null: cost plus markup
  markup_pct REAL NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS estimate_lines_estimate ON estimate_lines(estimate_id);

-- Change orders on a project: approved scope changes, tracked apart from the baseline. Approving one moves the current
-- budget (each category) and the contract value; the baseline never moves.
-- status: pending | approved | rejected
CREATE TABLE IF NOT EXISTS project_changes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  number TEXT NOT NULL,                     -- CO-1, CO-2 within the project
  title TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  amounts TEXT NOT NULL DEFAULT '{}',       -- JSON {labour, equipment, rentals, other}: cost budget change
  price REAL NOT NULL DEFAULT 0,            -- contract value change
  customer_ref TEXT NOT NULL DEFAULT '',    -- the customer's change order or field work order number
  status TEXT NOT NULL DEFAULT 'pending',
  requested_by TEXT NOT NULL DEFAULT '',
  decided_by TEXT NOT NULL DEFAULT '', decided_at TEXT NOT NULL DEFAULT '', decide_note TEXT NOT NULL DEFAULT '',
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS project_changes_number ON project_changes(project_id, number);

-- Purchasing: suppliers, purchase orders and their lines. A line is a rental (by the day from start to return), a
-- subcontract, consumables, materials, freight, accommodation or anything else. A billable line is recovered from the
-- customer at cost plus markup (or a set bill rate) through the project's master tickets.
CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'supplier',    -- rental | subcontractor | supplier | lodging | other
  contact TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  acct_id TEXT NOT NULL DEFAULT '',         -- vendor ID in the accounting system
  active INTEGER NOT NULL DEFAULT 1,
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
-- status: draft | approved | issued | closed | void
CREATE TABLE IF NOT EXISTS purchase_orders (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,              -- PO-5001
  supplier_id TEXT NOT NULL,
  project_id TEXT,
  job_id TEXT,
  division_id TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  needed_by TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  total REAL NOT NULL DEFAULT 0,            -- planned cost, saved on every change
  approved_by TEXT NOT NULL DEFAULT '', approved_at TEXT NOT NULL DEFAULT '',
  issued_at TEXT NOT NULL DEFAULT '',
  closed_at TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',          -- 'E-1001' when it came from an awarded estimate
  sample INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS purchase_orders_project ON purchase_orders(project_id);
CREATE TABLE IF NOT EXISTS po_lines (
  id TEXT PRIMARY KEY,
  po_id TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'rental',  -- rental | subcontract | consumables | materials | freight | accommodation | other
  label TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  uom TEXT NOT NULL DEFAULT 'day',          -- rentals: per day; others: each, hr, L, m3, km, night
  unit_cost REAL NOT NULL DEFAULT 0,
  billable INTEGER NOT NULL DEFAULT 0,
  markup_pct REAL NOT NULL DEFAULT 0,
  bill_rate REAL,                           -- set bill rate per uom; null: cost plus markup
  start_date TEXT NOT NULL DEFAULT '',      -- rentals: on rent from; others: when it is needed
  end_date TEXT NOT NULL DEFAULT '',        -- rentals: planned off rent
  returned_date TEXT NOT NULL DEFAULT '',   -- rentals: actually off rent
  received_qty REAL NOT NULL DEFAULT 0,     -- others: received or used so far
  received_date TEXT NOT NULL DEFAULT '',   -- others: last receipt
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS po_lines_po ON po_lines(po_id);
-- A supplier cost captured from a receipt can belong to a purchase order, so it is not counted twice.
ALTER TABLE costs ADD COLUMN po_id TEXT;
