-- Phone calls and voicemails (control plane), from Aircall webhooks. One Service Road line serves every company;
-- each call is matched to a company by the caller's number (the last text or call with them), else the default company.
CREATE TABLE IF NOT EXISTS calls (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL DEFAULT '',
  provider_call_id TEXT NOT NULL DEFAULT '',
  direction TEXT NOT NULL DEFAULT 'in',     -- in | out
  phone TEXT NOT NULL DEFAULT '',           -- the other party, E.164
  status TEXT NOT NULL DEFAULT 'ended',     -- answered | missed | voicemail
  missed_reason TEXT NOT NULL DEFAULT '',
  answered_by TEXT NOT NULL DEFAULT '',
  duration INTEGER NOT NULL DEFAULT 0,      -- seconds
  transcript TEXT NOT NULL DEFAULT '',      -- plain text, one line per speaker turn
  summary TEXT NOT NULL DEFAULT '',         -- AI summary; a person decides what to do with it
  action_items TEXT NOT NULL DEFAULT '[]',  -- JSON array of strings
  provider_link TEXT NOT NULL DEFAULT '',   -- the call in Aircall (recording and voicemail audio live there)
  handled_by TEXT NOT NULL DEFAULT '',
  handled_at TEXT,
  started_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS calls_provider ON calls(provider_call_id) WHERE provider_call_id <> '';
CREATE INDEX IF NOT EXISTS calls_company ON calls(company_id, started_at);
CREATE INDEX IF NOT EXISTS calls_phone ON calls(phone, started_at);
