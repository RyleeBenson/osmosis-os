-- The AI a company brings itself: its own key from OpenAI or Anthropic (Rylee, 2026-12-23: "bring your own key and you can
-- create your own account on a free version"). worker/src/company-ai.ts reads it on every AI call, ops/ai-key.ts is the
-- owner's screen for it. Control plane only (main database, public schema): scripts/pg-migrate.sh, not -all.
-- Safe to run again. No row: the company uses Service Road's AI, as before.
CREATE TABLE IF NOT EXISTS company_ai (
  company_id TEXT PRIMARY KEY,
  needs_key INTEGER NOT NULL DEFAULT 0,      -- 1: a free account. Service Road's AI is never used for it, key or no key
  provider TEXT NOT NULL DEFAULT '',         -- openai | anthropic, '' while there is no key
  key_sealed TEXT NOT NULL DEFAULT '',       -- the key, encrypted (connectors/mailbox.ts seal). Never sent to a screen or a log
  key_end TEXT NOT NULL DEFAULT '',          -- its last four characters, so an owner can tell which key it is
  sizes TEXT NOT NULL DEFAULT '',            -- the model sizes the key answered for when it was checked: small,middle,large
  added_by TEXT NOT NULL DEFAULT '',
  added_at TEXT NOT NULL DEFAULT '',
  checked_at TEXT NOT NULL DEFAULT '',
  problem TEXT NOT NULL DEFAULT '',          -- why the last call was turned away (refused, out of credit), '' when all is well
  problem_at TEXT NOT NULL DEFAULT ''
);
