-- Renewed cards and certificates sent in from a private link, and read-only links for auditors (Rylee, 2026-12-16).
-- worker/src/ops/renewals.ts, auditor.ts. A reminder that nobody has sent yet has no row: it is worked out from the dates
-- on file, so it can't go stale. Safe to run again.
CREATE TABLE IF NOT EXISTS renewals (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  item TEXT NOT NULL,                        -- the date it is about: cert-… | lic-… | cvip-… | reg-… | rec-… (expiries.ts)
  kind TEXT NOT NULL,
  ref TEXT NOT NULL,                         -- the row that holds the date
  field TEXT NOT NULL DEFAULT '',            -- own lists: which field of the record
  name TEXT NOT NULL DEFAULT '',
  what TEXT NOT NULL DEFAULT '',
  old_date TEXT NOT NULL DEFAULT '',
  person_id TEXT NOT NULL DEFAULT '',        -- whose card it is, when it is a person's
  to_name TEXT NOT NULL DEFAULT '',
  sent_to TEXT NOT NULL DEFAULT '',
  sent_how TEXT NOT NULL DEFAULT '',         -- email | text | copy | desk (added by someone in the office)
  sent_at TEXT NOT NULL DEFAULT '',
  sent_by TEXT NOT NULL DEFAULT '',
  sent_by_user TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL DEFAULT '',       -- SHA-256 of the link's key; the key itself is shown once and not kept
  token_expires TEXT NOT NULL DEFAULT '',    -- UTC ISO
  status TEXT NOT NULL DEFAULT 'sent',       -- sent | received | done | cancelled
  received_at TEXT NOT NULL DEFAULT '',
  file_id TEXT NOT NULL DEFAULT '',
  read_state TEXT NOT NULL DEFAULT '',       -- '' | reading | read | failed
  read_json TEXT NOT NULL DEFAULT '{}',      -- what the AI read off the card; a suggestion, never the record
  new_date TEXT NOT NULL DEFAULT '',
  done_at TEXT NOT NULL DEFAULT '',
  done_by TEXT NOT NULL DEFAULT '',
  drop_file_on TEXT NOT NULL DEFAULT '',     -- the photo is deleted after this day
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS renewals_open ON renewals(company_id, item) WHERE status IN ('sent','received');
CREATE INDEX IF NOT EXISTS renewals_token ON renewals(token_hash);
CREATE INDEX IF NOT EXISTS renewals_recent ON renewals(company_id, status, updated_at);
CREATE TABLE IF NOT EXISTS auditor_links (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  label TEXT NOT NULL,                       -- who it is for
  scope TEXT NOT NULL DEFAULT '{}',          -- {kinds:[…], people:null|[ids], units:null|[ids]}
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,                  -- UTC ISO
  revoked_at TEXT NOT NULL DEFAULT '',
  opens INTEGER NOT NULL DEFAULT 0,
  last_open_at TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS auditor_links_company ON auditor_links(company_id, created_at);
