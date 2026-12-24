-- Optional email replies (Rylee, 2026-12-15): a person answers an email from the Inbox and presses Send. Off unless the
-- owner turns it on for that mailbox (0063). Company tables: apply with scripts/pg-migrate-all.sh on the main database
-- and scripts/pg-migrate.sh on the demo one, before the deploy. Older images ignore these columns and the table.
-- What a reply needs to land in the right conversation. Empty on mail that came in before replies were turned on.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS ext_id TEXT NOT NULL DEFAULT '';       -- the provider's own id for the message
ALTER TABLE messages ADD COLUMN IF NOT EXISTS internet_id TEXT NOT NULL DEFAULT '';  -- Message-ID header, with its angle brackets
ALTER TABLE messages ADD COLUMN IF NOT EXISTS thread_id TEXT NOT NULL DEFAULT '';    -- Gmail thread
ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to TEXT NOT NULL DEFAULT '';     -- Reply-To addresses, comma separated; empty: the sender
ALTER TABLE messages ADD COLUMN IF NOT EXISTS refs TEXT NOT NULL DEFAULT '';         -- References header
CREATE TABLE IF NOT EXISTS mail_replies (
  id TEXT PRIMARY KEY,                     -- made by the screen, so a second tap is the same reply
  message_id TEXT NOT NULL,
  mailbox TEXT NOT NULL,                   -- the address it went from
  to_addr TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,                      -- what the person wrote, without the quoted original
  ai_draft INTEGER NOT NULL DEFAULT 0,     -- started from an AI draft
  status TEXT NOT NULL DEFAULT 'sending',  -- sending | sent | failed | unknown (no answer came back: it may have gone)
  error TEXT NOT NULL DEFAULT '',
  sent_by TEXT NOT NULL,
  sent_by_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mail_replies_message ON mail_replies (message_id, created_at);
-- One reply to an email at a time, whoever presses Send.
CREATE UNIQUE INDEX IF NOT EXISTS mail_replies_busy ON mail_replies (message_id) WHERE status = 'sending';
