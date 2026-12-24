-- Good / better / best on a quote, signing, and what happens next (Rylee, 2026-12-16). worker/src/ops/quotes.ts,
-- quotesign.ts, deposits.ts. The customer switches options on their private link and signs one; that one becomes the quote.
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS options TEXT NOT NULL DEFAULT '[]';      -- 2 to 4 options, or none: {id,name,blurb,best,hours,days,needs,lines}
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS chosen TEXT NOT NULL DEFAULT '';         -- the option that was accepted
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS days INTEGER NOT NULL DEFAULT 1;         -- days on site, for holding the units
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS on_sign TEXT NOT NULL DEFAULT '{}';      -- {job,hold,deposit_pct}: what Ops does when the customer signs
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS signed TEXT NOT NULL DEFAULT '';         -- exactly what was on the page when it was signed, and its SHA-256
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS after_sign TEXT NOT NULL DEFAULT '[]';   -- what was done next, or why not
-- One row for each time a customer had the quote open. No cookie and no network address: `visit` is a random id the open page makes.
CREATE TABLE IF NOT EXISTS quote_views (
  id TEXT PRIMARY KEY,
  quote_id TEXT NOT NULL,
  visit TEXT NOT NULL,
  option_id TEXT NOT NULL DEFAULT '',        -- on their screen last
  seconds TEXT NOT NULL DEFAULT '{}',        -- option id to seconds looked at
  first_at TEXT NOT NULL,
  last_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS quote_views_visit ON quote_views(quote_id, visit);
-- An invoice that is not made from tickets: a deposit. `extra` holds its one line, and on a later invoice the deposits taken off it.
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT '';         -- '' from tickets | deposit
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS quote_id TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS job_id TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS extra TEXT NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS invoices_job ON invoices(job_id);
