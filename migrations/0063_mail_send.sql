-- Optional email replies, the mailbox side (Rylee, 2026-12-15). Only the main database's table is
-- used, like 0033 and 0060, but dist/migrate.mjs can run it everywhere: a database without the table is skipped. Sending has its own permission and its own encrypted token,
-- so an owner can turn replies off and Ops still reads the mailbox. Older images ignore these columns.
ALTER TABLE IF EXISTS mail_accounts ADD COLUMN IF NOT EXISTS send_token TEXT NOT NULL DEFAULT '';    -- encrypted, send-only; empty: replies are off
ALTER TABLE IF EXISTS mail_accounts ADD COLUMN IF NOT EXISTS send_version TEXT NOT NULL DEFAULT '';  -- the wording the owner agreed to
ALTER TABLE IF EXISTS mail_accounts ADD COLUMN IF NOT EXISTS send_by TEXT NOT NULL DEFAULT '';
ALTER TABLE IF EXISTS mail_accounts ADD COLUMN IF NOT EXISTS send_at TEXT NOT NULL DEFAULT '';
