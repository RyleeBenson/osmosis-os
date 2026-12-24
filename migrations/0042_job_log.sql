-- The job log (Mac app review finding 12e): timed entries a crew logs on a job. Arrived, started charging, spoke to
-- someone, a reading, the tally against the joint count, files sent, a note for the next crew. Photos and files hang
-- off an entry through attachments (owner 'log').
CREATE TABLE IF NOT EXISTS job_log (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  booking_id TEXT,
  kind TEXT NOT NULL,                       -- arrived | charging | spoke | reading | tally | sent | handoff | note
  at TEXT NOT NULL,                         -- when it happened (UTC)
  person_id TEXT,
  author TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '{}',          -- spoke/sent: who. reading: label, value, unit. tally: tally, count
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS job_log_job ON job_log(job_id, at);
CREATE INDEX IF NOT EXISTS job_log_person ON job_log(person_id, at);
