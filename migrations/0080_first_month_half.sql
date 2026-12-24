-- The launch offer (Rylee, 2026-12-17: "a three-day free trial" with a card, then "a genuine half off for all the costs right
-- now for a first month"). The end of a company's half-price month, from its Stripe subscription; '' when it has no offer.
-- trial_ends holds the end of the free days for a company with a card as well. Control plane only: scripts/pg-migrate.sh.
ALTER TABLE IF EXISTS company_billing ADD COLUMN IF NOT EXISTS half_until TEXT NOT NULL DEFAULT '';
