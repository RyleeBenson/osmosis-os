-- Mailbox consent (2026-12-15). Ops reads no mailbox until the person connecting it has been shown what Ops reads and
-- what it does with it, and has agreed. One record per mailbox: which wording, who, and when. A mailbox with no record
-- of the current wording is not read (worker/src/connectors/mailbox.ts CONSENT_VERSION). Control plane only (main
-- database, public schema), like 0033. Apply with scripts/pg-migrate.sh, not -all. Older images ignore these columns.
ALTER TABLE mail_accounts ADD COLUMN consent_version TEXT NOT NULL DEFAULT '';
ALTER TABLE mail_accounts ADD COLUMN consent_by TEXT NOT NULL DEFAULT '';
ALTER TABLE mail_accounts ADD COLUMN consent_at TEXT NOT NULL DEFAULT '';
