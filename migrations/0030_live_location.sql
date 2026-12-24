-- Live location of people on shift (Rylee, 2026-12-04, DECISIONS "Live location"; Alberta PIPA and PIPEDA).
-- A person's phone sends its position only while they are on shift (Start day tapped, End day not yet) and they have
-- turned sharing on for that day, after reading a plain notice. Only owner and dispatch see it. Points older than the
-- company's keep period (settings.liveKeepDays, default 3) are deleted by the nightly job. Truck location is the
-- phone of the crew booked on that truck; a telematics feed writes unit_positions instead (0009).

-- One row per sign-in: whether sharing is on, and for which work day. Sharing lapses at End day and at midnight, so
-- each person turns it on again each shift.
CREATE TABLE IF NOT EXISTS live_sharing (
  user_id TEXT PRIMARY KEY,
  person_id TEXT,
  on_date TEXT NOT NULL DEFAULT '',          -- work day sharing is on for; '' = off
  on_at TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

-- The positions themselves.
CREATE TABLE IF NOT EXISTS live_positions (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL,
  user_id TEXT,
  unit_id TEXT,                              -- the truck the person is booked on at that time, if any
  booking_id TEXT,
  job_id TEXT,
  lat DOUBLE PRECISION NOT NULL,
  lon DOUBLE PRECISION NOT NULL,
  accuracy DOUBLE PRECISION,                 -- metres, as the phone reports it
  speed_kmh DOUBLE PRECISION,
  heading DOUBLE PRECISION,
  at TEXT NOT NULL,
  work_date TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS live_positions_person ON live_positions(person_id, at);
CREATE INDEX IF NOT EXISTS live_positions_at ON live_positions(at);
