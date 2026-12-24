-- Self-serve sign-up and fuller invites (Rylee, 2026-12-17: people sign up, make a workspace and get their employees on).
-- Control plane only (main database, public schema): apply with scripts/pg-migrate.sh, not -all.

-- The terms someone agreed to when they made their company, and when.
ALTER TABLE IF EXISTS plan_requests ADD COLUMN IF NOT EXISTS terms TEXT NOT NULL DEFAULT '';

-- An invite carries the person's name, the seat the owner picked, and who they are in People. They apply when they join.
ALTER TABLE IF EXISTS company_invites ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT '';
ALTER TABLE IF EXISTS company_invites ADD COLUMN IF NOT EXISTS seat TEXT NOT NULL DEFAULT '';
ALTER TABLE IF EXISTS company_invites ADD COLUMN IF NOT EXISTS person_id TEXT;
ALTER TABLE IF EXISTS company_invites ADD COLUMN IF NOT EXISTS sent_at TEXT;

-- What a company pays Service Road for its seats (worker/src/ops/billing.ts). No row: Service Road doesn't bill the
-- company here (the ones made before self-serve), and nothing about it ever locks.
CREATE TABLE IF NOT EXISTS company_billing (
  company_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'trial',      -- trial | active | past_due | ended | free
  trial_ends TEXT NOT NULL DEFAULT '',
  customer_id TEXT NOT NULL DEFAULT '',      -- Stripe ids on Service Road's own account
  subscription_id TEXT NOT NULL DEFAULT '',
  livemode INTEGER NOT NULL DEFAULT 0,
  crew INTEGER NOT NULL DEFAULT 0,           -- seats Stripe was last told about
  staff INTEGER NOT NULL DEFAULT 0,
  lead INTEGER NOT NULL DEFAULT 0,
  period_end TEXT NOT NULL DEFAULT '',
  cancel_at TEXT NOT NULL DEFAULT '',
  due_since TEXT NOT NULL DEFAULT '',        -- when a payment first failed
  sync_error TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',             -- why Service Road changed it by hand
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS company_billing_customer ON company_billing (customer_id);
