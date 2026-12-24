-- Pay at sign-up (Rylee, 2026-12-17: no free trial without a card). A company request remembers the Stripe Checkout it is
-- being paid through, so the workspace is made once, and only after Stripe says it is paid, even if the tab is closed.
-- Control plane only (main database, public schema): apply with scripts/pg-migrate.sh, not -all.
ALTER TABLE IF EXISTS plan_requests ADD COLUMN IF NOT EXISTS checkout_id TEXT NOT NULL DEFAULT '';
