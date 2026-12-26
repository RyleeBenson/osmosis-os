-- Phone lines (control plane): which Twilio number belongs to which company, and how it answers.
-- A number with no row falls back to the TWILIO_* settings (the original single line). Service Road assigns numbers
-- (it buys them); the company's owner sets how its line answers in Settings > Phone.
--   mode: shared (assistant with no company name) | own (assistant that names the company and knows its facts)
--         | demo (Service Road's own demo line) | off (plain voicemail)
CREATE TABLE IF NOT EXISTS phone_lines (
  number TEXT PRIMARY KEY,                 -- E.164, e.g. +15872067999
  company_id TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'shared',
  forward_to TEXT NOT NULL DEFAULT '',     -- rings this number for 20 s first; empty = the assistant answers at once
  who TEXT NOT NULL DEFAULT '',            -- who calls back, in the goodbye ("The office will call you back")
  opening TEXT NOT NULL DEFAULT '',        -- own mode only: replaces the default opening
  facts TEXT NOT NULL DEFAULT '',          -- own mode only: what the assistant may tell callers (services, area, hours)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS phone_lines_company ON phone_lines(company_id);
