-- Solutions Hub schema. Every fact the AI can cite lives in a table with a source and a stable key.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  company TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'sales',          -- owner | sales | field
  created_at TEXT NOT NULL
);

CREATE TABLE login_codes (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  subscription TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Finished work brought in from another system.
CREATE TABLE tickets (
  id TEXT PRIMARY KEY,
  customer TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  facility_id TEXT NOT NULL DEFAULT '',
  crew TEXT NOT NULL DEFAULT '',
  work_date TEXT NOT NULL,
  hours REAL NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  imported_at TEXT NOT NULL,
  imported_by TEXT NOT NULL
);

