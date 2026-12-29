-- Signing in with an email and a password, beside the emailed code (Rylee, 2026-12-28; worker/src/password.ts). One row for a person who
-- set one. Only a slow hash is kept, never the password. Shared schema only, safe to run again, and older images ignore the table.
CREATE TABLE IF NOT EXISTS user_passwords (
  user_id TEXT PRIMARY KEY,
  hash TEXT NOT NULL,                      -- scrypt, with its settings and salt in front, so the settings can go up later
  fails INTEGER NOT NULL DEFAULT 0,        -- wrong tries in a row; at 100 a password stops working until they use a code from their email
  made INTEGER NOT NULL DEFAULT 0,         -- 1: made by us for a test account (ops/testaccounts.ts), too long to guess, so never paused
  set_at TEXT NOT NULL
);
