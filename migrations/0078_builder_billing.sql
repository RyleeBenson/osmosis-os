-- Building past the monthly amount goes on the next bill (Rylee, 2026-12-17: "it'll be overages ... that incur for the next
-- billing cycle"). worker/src/ops/builder/overage.ts. Control plane only: apply with scripts/pg-migrate.sh, not -all.
-- Safe to run again.

-- When the company first had a card on its plan. Building before that was part of the free trial and is never billed.
ALTER TABLE IF EXISTS company_billing ADD COLUMN IF NOT EXISTS paid_from TEXT NOT NULL DEFAULT '';

-- The owner's yes to how building works and what it costs. Nothing from before agreed_at is billed.
CREATE TABLE IF NOT EXISTS builder_terms (
  company_id TEXT PRIMARY KEY,
  version TEXT NOT NULL,                     -- which words they were shown (BUILD_TERMS)
  agreed_by TEXT NOT NULL,
  agreed_at TEXT NOT NULL,                   -- the first yes; a later version keeps it
  updated_at TEXT NOT NULL
);
-- What each month came to past the included amount, and how much of it Stripe has been told about.
CREATE TABLE IF NOT EXISTS builder_bills (
  company_id TEXT NOT NULL,
  month TEXT NOT NULL,                       -- YYYY-MM in the company's time zone
  used_cents INTEGER NOT NULL DEFAULT 0,     -- CAD cents, the whole month's building
  billed_cents INTEGER NOT NULL DEFAULT 0,   -- CAD cents put on a Stripe bill so far
  told_at TEXT NOT NULL DEFAULT '',          -- when the owners were told they had passed the included amount
  error TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, month)
);
