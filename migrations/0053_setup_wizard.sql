-- Setup assistant (2026-12-08): a new company's owner describes the company in a conversation, can upload lists, and
-- reviews what the assistant drafts for each part of Ops before anything is added. One row per company, in the control
-- plane (main database only, like mail_accounts). Uploaded files are never stored: only what was read from them.
CREATE TABLE IF NOT EXISTS setup_wizard (
  company_id TEXT PRIMARY KEY,
  messages TEXT NOT NULL DEFAULT '[]',     -- [{role: owner|assistant, text, at, widget?, chips?, section?}]
  notes TEXT NOT NULL DEFAULT '{}',        -- section -> what the owner has said about it, in plain words
  coverage TEXT NOT NULL DEFAULT '{}',     -- section -> none | basic | good | skip
  docs TEXT NOT NULL DEFAULT '[]',         -- [{name, what, at}] files read (names and a one-line summary only)
  applied TEXT NOT NULL DEFAULT '{}',      -- section -> {at, added, failed}
  usage TEXT NOT NULL DEFAULT '{}',        -- {usd, in, out, cacheRead, cacheWrite, calls, byModel}
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
