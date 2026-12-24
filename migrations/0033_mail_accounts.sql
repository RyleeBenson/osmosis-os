-- Real company mailboxes (Rylee, 2026-12-05): Microsoft 365 / Outlook and Google / Gmail by sign-in, or any
-- email system by a private forwarding address. Control plane only (main database, public schema): one sync job
-- reads every company's mailboxes. Apply with scripts/pg-migrate.sh, not -all.
-- Tokens are encrypted with MAIL_TOKEN_KEY (AES-GCM) before they are stored. Read-only mail scopes only.
CREATE TABLE IF NOT EXISTS mail_accounts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  provider TEXT NOT NULL,            -- m365 | google | forward
  address TEXT NOT NULL DEFAULT '',  -- the mailbox (for forward: the private address, token@in.serviceroad.ca)
  token TEXT NOT NULL DEFAULT '',    -- forward: the private token in the address; m365/google: encrypted refresh token
  cursor TEXT NOT NULL DEFAULT '',   -- Graph deltaLink or Gmail historyId
  status TEXT NOT NULL DEFAULT 'live', -- live | error | off
  error TEXT NOT NULL DEFAULT '',
  last_sync TEXT,
  connected_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mail_accounts_company ON mail_accounts (company_id);
CREATE UNIQUE INDEX IF NOT EXISTS mail_accounts_forward ON mail_accounts (token) WHERE provider = 'forward';
