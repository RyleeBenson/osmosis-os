-- Where a customer's days to pay came from (coordinator, 2026-12-27; worker/src/ops/payterms.ts): 'own' when somebody set them for that
-- customer, 'company' when they are the company's usual ones, '' for customers from before this, where nobody can say. When the company's
-- terms change, customers with 'own' are left alone. Every company schema (dist/migrate.mjs). Safe to run again, and older images ignore it.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS terms_from TEXT NOT NULL DEFAULT '';
