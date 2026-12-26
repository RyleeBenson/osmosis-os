-- Each quote, field ticket, master ticket and invoice keeps the tax it was made with. The company's own choice is settings.tax (worker/src/ops/tax.ts).
-- Every row so far was made at GST 5%, and so is any row an older version of the server adds: that is the default.
-- The amount stays in the gst column. tax_rate is a percent. NULL: made before the owner said which tax they charge, so none
-- was added. '' and 0: the company charges no tax. Every company schema: scripts/pg-migrate-all.sh. Safe to run again.
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS tax_name TEXT DEFAULT 'GST';
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS tax_rate REAL DEFAULT 5;
ALTER TABLE field_tickets ADD COLUMN IF NOT EXISTS tax_name TEXT DEFAULT 'GST';
ALTER TABLE field_tickets ADD COLUMN IF NOT EXISTS tax_rate REAL DEFAULT 5;
ALTER TABLE master_tickets ADD COLUMN IF NOT EXISTS tax_name TEXT DEFAULT 'GST';
ALTER TABLE master_tickets ADD COLUMN IF NOT EXISTS tax_rate REAL DEFAULT 5;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS tax_name TEXT DEFAULT 'GST';
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS tax_rate REAL DEFAULT 5;
