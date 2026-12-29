-- What one person was given, chosen when they are invited or later (Rylee, 2026-12-28; worker/src/ops/given.ts). JSON: which tools, lists,
-- views, dashboards and skills on top of their role, and how far. '' means only what the role opens. An invite carries the same, and the
-- customer it is for. Shared schema only, safe to run again, and older images ignore the columns.
ALTER TABLE IF EXISTS memberships ADD COLUMN IF NOT EXISTS access TEXT NOT NULL DEFAULT '';
ALTER TABLE IF EXISTS company_invites ADD COLUMN IF NOT EXISTS access TEXT NOT NULL DEFAULT '';
ALTER TABLE IF EXISTS company_invites ADD COLUMN IF NOT EXISTS customer_id TEXT;
-- Their own arrangement of the first screen (hub.ts), when they moved things around for themselves. '' means the company's.
ALTER TABLE IF EXISTS memberships ADD COLUMN IF NOT EXISTS home TEXT NOT NULL DEFAULT '';
