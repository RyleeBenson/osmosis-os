-- Pages for people outside the company (Rylee, 2026-12-16): a public page, or a private link for one person about one
-- record. worker/src/ops/pages.ts. Nothing is open until an owner publishes it; visitors get only the fields in `live`.
CREATE TABLE IF NOT EXISTS outside_pages (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  draft TEXT NOT NULL DEFAULT '{}',          -- the page being worked on (pagespec.ts PageDef)
  live TEXT NOT NULL DEFAULT '',             -- what visitors get: the draft as it was when an owner published it
  status TEXT NOT NULL DEFAULT 'draft',      -- draft | live | closed
  asked TEXT NOT NULL DEFAULT '',            -- the words it was drafted from
  published_by TEXT NOT NULL DEFAULT '',
  published_at TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,                  -- control-plane user
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS outside_pages_slug ON outside_pages(company_id, slug);
CREATE TABLE IF NOT EXISTS outside_links (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  company_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,           -- SHA-256 of the link's key; the key itself is shown once and not kept
  label TEXT NOT NULL DEFAULT '',            -- who it is for
  ref_id TEXT NOT NULL DEFAULT '',           -- the record or job it is about
  once INTEGER NOT NULL DEFAULT 0,           -- 1: takes one answer, then closes
  used_at TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL DEFAULT '',       -- UTC ISO
  revoked_at TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS outside_links_page ON outside_links(page_id, created_at);
CREATE TABLE IF NOT EXISTS outside_requests (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  link_id TEXT NOT NULL DEFAULT '',
  company_id TEXT NOT NULL,
  form TEXT NOT NULL,                        -- the form's block id
  kind TEXT NOT NULL,                        -- new: made a record | change: waits for a person
  category_id TEXT NOT NULL DEFAULT '',
  record_id TEXT NOT NULL DEFAULT '',        -- made, or asked to change
  data TEXT NOT NULL DEFAULT '{}',           -- change only, emptied once decided; a new record holds its own values
  status TEXT NOT NULL DEFAULT 'new',        -- new | waiting | accepted | declined
  decided_by TEXT NOT NULL DEFAULT '',
  decided_at TEXT NOT NULL DEFAULT '',
  nonce TEXT NOT NULL,                       -- a double tap is one request
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS outside_requests_nonce ON outside_requests(page_id, nonce);
CREATE INDEX IF NOT EXISTS outside_requests_page ON outside_requests(page_id, created_at);
CREATE INDEX IF NOT EXISTS outside_requests_record ON outside_requests(record_id);
-- Visits counted without cookies or network addresses: `visit` is a random id the open page makes for itself.
CREATE TABLE IF NOT EXISTS outside_events (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  link_id TEXT NOT NULL DEFAULT '',
  company_id TEXT NOT NULL,
  kind TEXT NOT NULL,                        -- view | start | submit | refused | error
  visit TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',           -- our own words only, never what a visitor typed
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS outside_events_page ON outside_events(page_id, created_at);
