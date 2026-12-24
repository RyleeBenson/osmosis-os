-- Alerts and timed messages people set up by asking (Rylee, 2026-12-16): "text me at 6 with today's jobs", "tell me when a
-- truck goes down". One row per alert; one alert_runs row per person it told, which is also what the Alerts screen shows.
CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  user_id TEXT NOT NULL,                     -- control-plane user who set it up
  title TEXT NOT NULL,
  kind TEXT NOT NULL,                        -- time | event
  cadence TEXT NOT NULL DEFAULT '',          -- once | daily | weekdays | weekly (time only)
  dow INTEGER NOT NULL DEFAULT 1,
  at_time TEXT NOT NULL DEFAULT '',          -- local HH:MM (time, and timesheet_open)
  once_on TEXT NOT NULL DEFAULT '',          -- local YYYY-MM-DD (cadence once)
  next_run_at TEXT NOT NULL DEFAULT '',      -- UTC ISO (time only)
  event TEXT NOT NULL DEFAULT '',            -- ops/alerts.ts EVENTS (event only)
  minutes INTEGER NOT NULL DEFAULT 0,        -- how late or how long, for the events that wait
  ref_kind TEXT NOT NULL DEFAULT '',         -- job | unit: only this one
  ref_id TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',          -- the person's own words
  question TEXT NOT NULL DEFAULT '',         -- answered fresh each time, as the person who gets it
  recipients TEXT NOT NULL DEFAULT '[]',     -- JSON: u:<user id> | r:<role>
  about INTEGER NOT NULL DEFAULT 0,          -- 1: goes to the crew member it is about
  by_text INTEGER NOT NULL DEFAULT 0,        -- 1: a text as well as the app
  active INTEGER NOT NULL DEFAULT 1,
  since TEXT NOT NULL DEFAULT '',            -- UTC ISO: nothing from before it was turned on
  last_run_at TEXT NOT NULL DEFAULT '',
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS alerts_active ON alerts(active, kind);
CREATE TABLE IF NOT EXISTS alert_runs (
  id TEXT PRIMARY KEY,
  alert_id TEXT NOT NULL,
  user_id TEXT NOT NULL,                     -- who was told
  item TEXT NOT NULL,                        -- what it was about, so nobody is told twice
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  grouped INTEGER NOT NULL DEFAULT 0,        -- 1: told as part of another row's message
  pushed INTEGER NOT NULL DEFAULT 0,         -- devices reached
  texted TEXT NOT NULL DEFAULT '',           -- '' not asked for | sent | why not
  read_at TEXT NOT NULL DEFAULT '',
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS alert_runs_once ON alert_runs(alert_id, user_id, item);
CREATE INDEX IF NOT EXISTS alert_runs_user ON alert_runs(user_id, created_at);
