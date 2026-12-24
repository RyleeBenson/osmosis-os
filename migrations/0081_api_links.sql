-- A linked tool can also be a plain API used with the owner's own key (Rylee, 2026-12-17: anything with an MCP server or a
-- public API must be connectable). Control plane only (main database, public schema). A company schema has no such table and is left alone,
-- so it can go through the same run as the others. Safe to run again.
ALTER TABLE IF EXISTS outside_tools ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'mcp';   -- mcp | api
ALTER TABLE IF EXISTS outside_tools ADD COLUMN IF NOT EXISTS docs TEXT NOT NULL DEFAULT '';       -- the page its requests were read from
