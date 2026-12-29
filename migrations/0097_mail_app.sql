-- Gmail moves to Google's own server for AI agents before February 1, 2027 (docs/PLAN-google-drive-mcp-2026-12-22.md).
-- Control plane only (main database): apply with scripts/pg-migrate.sh, not -all. Safe to run again, and older images ignore both columns.
ALTER TABLE IF EXISTS mail_accounts ADD COLUMN IF NOT EXISTS app TEXT NOT NULL DEFAULT '';   -- which of our Google apps the sign-in was made with; empty: the first one
ALTER TABLE IF EXISTS mail_accounts ADD COLUMN IF NOT EXISTS wipe TEXT NOT NULL DEFAULT '';  -- 'due' from a Gmail disconnect until the emails copied from it are deleted
