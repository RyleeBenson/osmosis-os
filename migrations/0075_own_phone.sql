-- A company's own Twilio account (Rylee, 2026-12-17: "have the ability for them to connect a Twilio number").
-- Control plane only: apply with scripts/pg-migrate.sh. The auth token is sealed (connectors/mailbox.ts seal).
CREATE TABLE IF NOT EXISTS phone_accounts (
  id TEXT PRIMARY KEY,                      -- in every webhook address Ops gives Twilio, so a signature is checked with the right token
  company_id TEXT NOT NULL UNIQUE,
  account_sid TEXT NOT NULL,
  token TEXT NOT NULL,                      -- sealed
  number TEXT NOT NULL DEFAULT '',          -- E.164; '' until the owner picks one
  number_sid TEXT NOT NULL DEFAULT '',
  was TEXT NOT NULL DEFAULT '{}',           -- the number's webhook settings before Ops, put back on disconnect
  connected_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- STOP to a company's own number stops that company only. (sms_optouts stays the list for Service Road's shared line.)
CREATE TABLE IF NOT EXISTS phone_optouts (
  company_id TEXT NOT NULL,
  phone TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (company_id, phone)
);
