-- Requests from a company to Service Road (2026-12-11): "Request official support" on an experimental view, and the
-- custom-build spec from the third answer of "Ask Ops if it can do it". Control plane: main database only, like
-- setup_wizard. Staff read them in Plans admin, under Build requests.
CREATE TABLE IF NOT EXISTS build_requests (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  company_name TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,                       -- promote_view | custom_build
  title TEXT NOT NULL,
  spec TEXT NOT NULL DEFAULT '{}',          -- what was asked, the view spec or the needs list
  requested_by TEXT NOT NULL,
  requested_by_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',      -- open | talking | building | done | declined
  reply TEXT NOT NULL DEFAULT '',           -- what Service Road said back, shown to the company
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS build_requests_company ON build_requests(company_id, created_at);
