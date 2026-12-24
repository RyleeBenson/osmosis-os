-- Immersive site map (Rylee, 2026-12-05, via desktop-app; docs/MAP-DATA-SOURCES.md).

-- Public: every standing well in Alberta from AER ST37 (surface hole + production string), loaded monthly by
-- scripts/load-st37.mjs into the main database. Reclaimed and cancelled licences are left out. One row per licence.
-- Wells sharing a surface location (same LSD, within about 30 m) are one pad: the map counts them for pad size.
CREATE TABLE IF NOT EXISTS wells (
  licence TEXT PRIMARY KEY,
  uwi TEXT,
  name TEXT,
  licensee TEXT,
  ba_id TEXT,
  licence_status TEXT,                     -- Issued, Amended, Suspension, Abandoned, ...
  status_date TEXT,
  spud_date TEXT,
  drill_date TEXT,
  category TEXT,
  lsd TEXT,                                -- surface location, e.g. 10-09-053-13W5
  lat DOUBLE PRECISION,
  lon DOUBLE PRECISION,
  fluid TEXT,                              -- Crude Oil, Gas, Water, ...
  mode TEXT,                               -- Pumping, Flowing, Suspended, Abandoned, ...
  wtype TEXT,                              -- Injection, Disposal, Observation, ...
  depth DOUBLE PRECISION,
  pad TEXT                                 -- surface location key shared by wells on one pad
);
CREATE INDEX IF NOT EXISTS wells_latlon ON wells(lat, lon);
CREATE INDEX IF NOT EXISTS wells_pad ON wells(pad);
CREATE INDEX IF NOT EXISTS wells_licensee ON wells(licensee);

-- Public: licensee head-office contacts from AER ST104 (company contact, never a field contact).
CREATE TABLE IF NOT EXISTS licensees (
  ba_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT,
  phone TEXT,
  updated_at TEXT
);

-- Team site notes reuse the comments table (entity pad, well, lsd, facility or site), so no new company table.
