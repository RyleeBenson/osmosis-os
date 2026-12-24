-- Check-in by saying it (Rylee, 2026-12-16). Who needs a pre-trip, and what is on it, is the company's call:
-- a unit type says yes or no and can carry its own checklist; one unit can go against its type.
-- Nothing changes until an owner or dispatch changes it: every type starts as "needs a pre-trip" with the standard list.
ALTER TABLE IF EXISTS unit_types ADD COLUMN IF NOT EXISTS pretrip INTEGER NOT NULL DEFAULT 1;
ALTER TABLE IF EXISTS unit_types ADD COLUMN IF NOT EXISTS pretrip_items TEXT NOT NULL DEFAULT '[]';   -- JSON array of check names; empty: the standard list
ALTER TABLE IF EXISTS units ADD COLUMN IF NOT EXISTS pretrip TEXT NOT NULL DEFAULT '';                -- '' same as its type | yes | no
