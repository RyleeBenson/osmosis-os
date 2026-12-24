-- Parts scanned out to a unit or a job, what next week's jobs will use, and purchase orders emailed once a person
-- approves them (Rylee, 2026-12-16). worker/src/ops/parts.ts, purchasing.ts. Safe to run again.
ALTER TABLE items ADD COLUMN IF NOT EXISTS code TEXT NOT NULL DEFAULT '';            -- printed on the part's own label; opens /t/<code>
CREATE INDEX IF NOT EXISTS items_code ON items(code);
-- The barcodes already printed on the box, by whoever makes or sells it. One part can have several.
CREATE TABLE IF NOT EXISTS item_barcodes (
  barcode TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS item_barcodes_item ON item_barcodes(item_id);
ALTER TABLE stock_moves ADD COLUMN IF NOT EXISTS unit_id TEXT;                       -- used on this unit (a repair), with or without a job
ALTER TABLE stock_moves ADD COLUMN IF NOT EXISTS undone_at TEXT NOT NULL DEFAULT ''; -- a wrong scan, put back
-- What one unit of a type usually goes through, so booked work can be turned into parts.
CREATE TABLE IF NOT EXISTS usual_parts (
  id TEXT PRIMARY KEY,                       -- unit_type|item_id
  unit_type TEXT NOT NULL,
  item_id TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  per TEXT NOT NULL DEFAULT 'day',           -- day | job
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
ALTER TABLE po_lines ADD COLUMN IF NOT EXISTS item_id TEXT;                          -- a part we stock: receiving it adds to the shelf
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS email_to TEXT NOT NULL DEFAULT '';     -- blank: the supplier's own address
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS email_note TEXT NOT NULL DEFAULT '';   -- the person's own words above the lines
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS emailed_at TEXT NOT NULL DEFAULT '';
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS emailed_by TEXT NOT NULL DEFAULT '';
