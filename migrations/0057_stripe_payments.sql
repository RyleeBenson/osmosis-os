-- Online payments through Stripe (Wave 3, 2026-12-13; DECISIONS "Custom workspace, payments"). Each company connects its
-- own Stripe account (Stripe sets its pricing, direct charges); Service Road's disclosed platform fee is the application
-- fee on each payment. Written to be rerun.

-- Control plane (read from the main database only; like every migration it also lands in company schemas and the demo
-- database, where it stays empty). One connected account per company.
CREATE TABLE IF NOT EXISTS stripe_accounts (
  company_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL UNIQUE,            -- acct_..., the company's own Stripe account
  livemode INTEGER NOT NULL DEFAULT 0,
  card_payments TEXT NOT NULL DEFAULT 'pending', -- Stripe's capability status: active | pending | restricted | unsupported
  requirements_due INTEGER NOT NULL DEFAULT 0,   -- how many things Stripe still needs from the company
  display_name TEXT NOT NULL DEFAULT '',
  connected_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- Every Stripe event handled, so a repeat delivery does nothing.
CREATE TABLE IF NOT EXISTS stripe_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  account TEXT NOT NULL DEFAULT '',
  received_at TEXT NOT NULL
);

-- Company schemas. The pay link on an invoice (no sign-in): /pay/<pay_token>.
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS pay_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS invoices_pay_token ON invoices(pay_token);

-- One row per Checkout Session made from the pay link. Money in cents.
CREATE TABLE IF NOT EXISTS invoice_payments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'stripe',
  livemode INTEGER NOT NULL DEFAULT 0,
  account_id TEXT NOT NULL DEFAULT '',
  checkout_session TEXT NOT NULL UNIQUE,
  payment_intent TEXT,
  charge_id TEXT,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'cad',
  status TEXT NOT NULL DEFAULT 'open',         -- open | processing | paid | failed | expired
  method TEXT NOT NULL DEFAULT '',             -- card | interac | other Stripe payment method types
  card_brand TEXT NOT NULL DEFAULT '',
  card_last4 TEXT NOT NULL DEFAULT '',
  stripe_fee_cents INTEGER,                    -- Stripe's own fee, paid by the company to Stripe
  platform_fee_cents INTEGER,                  -- Service Road's fee as charged (application fee)
  platform_fee_refunded_cents INTEGER NOT NULL DEFAULT 0, -- given back (an Interac payment pays CA$0.10)
  refunded_cents INTEGER NOT NULL DEFAULT 0,   -- refunded to the payer, from the company's Stripe Dashboard
  disputed INTEGER NOT NULL DEFAULT 0,
  payer_email TEXT NOT NULL DEFAULT '',
  paid_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS invoice_payments_invoice ON invoice_payments(invoice_id, created_at);
CREATE INDEX IF NOT EXISTS invoice_payments_intent ON invoice_payments(payment_intent);
