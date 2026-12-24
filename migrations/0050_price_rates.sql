-- Rates with effective dates (private SSI demo, 2026-12-08). A price item's rate can change from a date: tickets dated
-- that day or later start at the new rate, earlier ones keep the old one. The item's own rate is the rate before any
-- change. Changes in force are kept; one not yet in force can be taken back.
CREATE TABLE IF NOT EXISTS price_rates (
  id TEXT PRIMARY KEY,
  price_item_id TEXT NOT NULL,
  rate REAL NOT NULL,
  effective_from TEXT NOT NULL,             -- YYYY-MM-DD, inclusive
  note TEXT NOT NULL DEFAULT '',            -- why: annual increase, MSA renewal
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS price_rates_item_day ON price_rates(price_item_id, effective_from);
