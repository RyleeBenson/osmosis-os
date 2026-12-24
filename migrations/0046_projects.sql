-- Projects (large-project companies: turnarounds, shutdowns, maintenance programs). A project holds many jobs over
-- weeks, a budget with the original kept as the baseline, what it needs per shift (people by role, units by type)
-- and the people assigned to it directly (supervisors and hands who are not on a truck). Actual cost and revenue
-- come from the records already in the app (tickets, timesheets, costs) for the project's jobs.
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,              -- P-1001
  name TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  site_id TEXT,
  kind TEXT NOT NULL DEFAULT 'turnaround',  -- turnaround | shutdown | maintenance | program
  status TEXT NOT NULL DEFAULT 'planned',   -- planned | active | closed
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  shifts TEXT NOT NULL DEFAULT 'day',       -- day | day_night
  contract_value REAL NOT NULL DEFAULT 0,
  po TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  sample INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS project_budget (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  category TEXT NOT NULL,                   -- labour | equipment | rentals | other
  baseline REAL NOT NULL DEFAULT 0,         -- as awarded; never changes once the project starts
  current REAL NOT NULL DEFAULT 0,          -- baseline plus approved changes
  note TEXT NOT NULL DEFAULT '',            -- why it changed
  sample INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS project_budget_project ON project_budget(project_id);
CREATE TABLE IF NOT EXISTS project_needs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL,                       -- people | units
  what TEXT NOT NULL,                       -- people: operator | swamper | supervisor | labourer; units: unit_types.code
  shift TEXT NOT NULL DEFAULT 'day',        -- day | night
  qty INTEGER NOT NULL DEFAULT 1,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS project_needs_project ON project_needs(project_id);
CREATE TABLE IF NOT EXISTS project_crew (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'labourer',    -- supervisor | labourer | operator | swamper
  shift TEXT NOT NULL DEFAULT 'day',
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS project_crew_project ON project_crew(project_id);
CREATE INDEX IF NOT EXISTS project_crew_person ON project_crew(person_id, start_date);
ALTER TABLE jobs ADD COLUMN project_id TEXT;
ALTER TABLE bookings ADD COLUMN shift TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS jobs_project ON jobs(project_id);
