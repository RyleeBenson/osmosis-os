-- Custom categories and experimental views (2026-12-11, "the Shopify split").
-- Layer 1 is the core (jobs, tickets, invoices, payroll ...), unchanged. Layer 2: a company makes its own typed lists
-- ("Products to sell", "Incoming resumes") by asking Ops in plain words; a person reviews the fields before anything is
-- made. Layer 3: experimental views drawn only from a fixed catalog of our own components, off until the owner turns
-- them on. Each company has its own database or schema, so these tables carry no company id.
-- Visibility: 'private_upward' = the person who made it and everyone above them in the reporting chain (people.reports_to),
-- and the company's owners; 'shared' = that plus the roles listed in shared_roles. Enforced in worker/src/ops/custom.ts.

-- Who a person reports to (a person id in the same company). Only owners change it: it decides who sees whose work.
ALTER TABLE people ADD COLUMN reports_to TEXT;

CREATE TABLE IF NOT EXISTS custom_categories (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  fields TEXT NOT NULL DEFAULT '[]',          -- [{key, label, type, options?, required?}] (FIELD_TYPES in custom.ts)
  visibility TEXT NOT NULL DEFAULT 'private_upward',   -- private_upward | shared
  shared_roles TEXT NOT NULL DEFAULT '[]',    -- roles that see it when shared
  keep_days INTEGER,                          -- records are deleted this many days after they were added (null: kept)
  created_by TEXT NOT NULL,                   -- user id
  created_by_name TEXT NOT NULL DEFAULT '',
  made_from TEXT NOT NULL DEFAULT '',         -- the words the person asked Ops with, if it was drafted by Ops
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS custom_records (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',             -- the first text field, for lists and search
  data TEXT NOT NULL DEFAULT '{}',            -- field key -> value, checked against the category's fields
  linked_job_id TEXT,
  created_by TEXT NOT NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  updated_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS custom_records_category ON custom_records(category_id, updated_at);
-- No GIN index on data yet: search and views read whole categories (up to 1,000 records) and match words with LIKE,
-- which a jsonb index does not speed up. Add `USING gin ((data::jsonb) jsonb_path_ops)` when a query filters with @>.

CREATE TABLE IF NOT EXISTS custom_views (
  id TEXT PRIMARY KEY,
  category_id TEXT,                           -- the category it was made for (it may also show core records)
  name TEXT NOT NULL,
  spec TEXT NOT NULL DEFAULT '{}',            -- {root, elements} drawn only from the catalog in viewspec.ts
  asked TEXT NOT NULL DEFAULT '',             -- what the person asked for
  visibility TEXT NOT NULL DEFAULT 'private_upward',
  shared_roles TEXT NOT NULL DEFAULT '[]',
  is_experimental INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'on',          -- on | off (Revert to default turns it off; it is kept)
  support_status TEXT NOT NULL DEFAULT '',    -- '' | requested (Request official support)
  created_by TEXT NOT NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS custom_views_category ON custom_views(category_id);
