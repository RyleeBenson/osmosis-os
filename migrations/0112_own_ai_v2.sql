-- First-class MCP plugin capabilities for people's own AI (Rylee, 2026-12-29).
-- Control plane only (main database, public schema), like 0089_own_ai.sql. Apply with scripts/pg-migrate.sh, not -all.
-- Safe to run again, and older images ignore the new columns and tables.

-- Workspace-level switches (off by default on hosted SaaS; owners enable in Connections).
ALTER TABLE IF EXISTS own_ai_settings ADD COLUMN IF NOT EXISTS auto_low_risk INTEGER NOT NULL DEFAULT 0;
ALTER TABLE IF EXISTS own_ai_settings ADD COLUMN IF NOT EXISTS outside_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE IF EXISTS own_ai_settings ADD COLUMN IF NOT EXISTS files_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE IF EXISTS own_ai_settings ADD COLUMN IF NOT EXISTS builder_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE IF EXISTS own_ai_settings ADD COLUMN IF NOT EXISTS batch_limit INTEGER NOT NULL DEFAULT 50;

-- Per-request opt-in on /allow-ai so users can turn on low-risk auto-approve during sign-in.
ALTER TABLE IF EXISTS own_ai_requests ADD COLUMN IF NOT EXISTS auto_low_risk INTEGER NOT NULL DEFAULT 0;

-- Per-grant opt-in for low-risk auto-approve and granular capabilities.
ALTER TABLE IF EXISTS own_ai_grants ADD COLUMN IF NOT EXISTS auto_low_risk INTEGER NOT NULL DEFAULT 0;
ALTER TABLE IF EXISTS own_ai_grants ADD COLUMN IF NOT EXISTS scopes TEXT NOT NULL DEFAULT 'workspace';

-- Richer audit rows: batch grouping, linked outside tool ID (for 29-day Google/YouTube cleanup), auto flag, undo snapshot ID.
ALTER TABLE IF EXISTS own_ai_calls ADD COLUMN IF NOT EXISTS batch_id TEXT NOT NULL DEFAULT '';
ALTER TABLE IF EXISTS own_ai_calls ADD COLUMN IF NOT EXISTS link_id TEXT NOT NULL DEFAULT '';
ALTER TABLE IF EXISTS own_ai_calls ADD COLUMN IF NOT EXISTS auto TEXT NOT NULL DEFAULT '';
ALTER TABLE IF EXISTS own_ai_calls ADD COLUMN IF NOT EXISTS undo_ref TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS own_ai_calls_link ON own_ai_calls (link_id, created_at);
CREATE INDEX IF NOT EXISTS own_ai_calls_batch ON own_ai_calls (batch_id);

-- Short-lived, single-use file upload tickets (raw bytes stream to Azure Blob via /api/mcp-upload/:token or /upload/:token).
CREATE TABLE IF NOT EXISTS own_ai_uploads (
  id TEXT PRIMARY KEY,
  token_hash TEXT UNIQUE NOT NULL,
  company_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  grant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  target_json TEXT NOT NULL DEFAULT '{}',
  upload_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'waiting',       -- waiting | uploaded | attached | expired
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS own_ai_uploads_company ON own_ai_uploads (company_id, user_id, created_at);

-- Short-lived download tickets (serves via the internal ACL-checked route, never exposes BLOB_SAS_URL).
CREATE TABLE IF NOT EXISTS own_ai_downloads (
  id TEXT PRIMARY KEY,
  token_hash TEXT UNIQUE NOT NULL,
  company_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  grant_id TEXT NOT NULL,
  open_path TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT 'application/octet-stream',
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS own_ai_downloads_expires ON own_ai_downloads (expires_at);
