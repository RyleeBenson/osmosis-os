-- The building a month includes is what the plan costs, dollar for dollar in Canadian money (Rylee, 2026-12-22). Building is
-- paid for in US dollars, so every step keeps the exchange rate it was turned into Canadian at. Safe to run again: run it
-- before the roll and again after, so steps the old release wrote in between get their Canadian amount too.

-- Every company: each step's Canadian cost in millionths of a dollar, and the published rate behind it.
ALTER TABLE IF EXISTS builder_costs ADD COLUMN IF NOT EXISTS cad INTEGER NOT NULL DEFAULT 0;
ALTER TABLE IF EXISTS builder_costs ADD COLUMN IF NOT EXISTS rate REAL NOT NULL DEFAULT 0;
ALTER TABLE IF EXISTS builder_costs ADD COLUMN IF NOT EXISTS rate_day TEXT NOT NULL DEFAULT '';   -- the day the Bank of Canada published it; '' for the old fixed 1.45
ALTER TABLE IF EXISTS builder_builds ADD COLUMN IF NOT EXISTS cad INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS builder_costs_at ON builder_costs(created_at);
-- What was built before today was shown at a fixed 1.45, and stays as it was shown.
UPDATE builder_costs SET cad=ROUND(spent*1.45), rate=1.45 WHERE cad=0 AND spent>0;
-- A build's own total is always added up again from its steps, so one that was running during the roll comes out right.
UPDATE builder_builds SET cad=(SELECT COALESCE(SUM(c.cad),0) FROM builder_costs c WHERE c.build_id=builder_builds.id AND c.what<>'use') WHERE spent>0;

-- A lower AI tier that waits for the next bill, because this month's building is already used: who moves to what, and when.
ALTER TABLE IF EXISTS ai_seats ADD COLUMN IF NOT EXISTS next_seat TEXT NOT NULL DEFAULT '';
ALTER TABLE IF EXISTS ai_seats ADD COLUMN IF NOT EXISTS next_at TEXT NOT NULL DEFAULT '';

-- Control plane only from here (worker/src/fx.ts, worker/src/ops/builder/overage.ts).
-- Canadian dollars for one US dollar, one row for each day the Bank of Canada published.
CREATE TABLE IF NOT EXISTS fx_rates (
  day TEXT PRIMARY KEY,                      -- YYYY-MM-DD, the bank's date
  usd_cad REAL NOT NULL,
  source TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
-- One row for each month a company has paid for, by Stripe's own dates: what its plan costs, and the building that buys.
CREATE TABLE IF NOT EXISTS building_periods (
  company_id TEXT NOT NULL,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  plan_cents INTEGER NOT NULL,               -- CAD cents a month for the seats on the plan now, before any discount
  included_cents INTEGER NOT NULL,           -- CAD cents of building this month comes with; follows seats added or taken off part way
  paid_cents INTEGER NOT NULL DEFAULT 0,     -- the plan this month is paid for; above plan_cents while a drop waits for the next bill
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, start_at)
);
-- Set while Start my paid month is talking to Stripe, so two presses can't charge twice.
ALTER TABLE IF EXISTS company_billing ADD COLUMN IF NOT EXISTS starting_at TEXT NOT NULL DEFAULT '';
