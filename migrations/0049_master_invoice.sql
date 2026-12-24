-- Master tickets to invoices (private SSI demo, 2026-12-08). An approved master ticket goes on an invoice as a whole:
-- its own lines (people on the project, rentals, extras at the rates the office approved) and the field tickets it
-- rolled up, which are marked invoiced with it so nothing is billed twice. Voiding the invoice puts both back.
ALTER TABLE master_tickets ADD COLUMN invoice_id TEXT;
CREATE INDEX IF NOT EXISTS master_tickets_invoice ON master_tickets(invoice_id);
