-- How far each linked tool may go, picked by the owner (Rylee, 2026-12-20: the owner decides, up to the most the service allows):
-- look (lookups only), change (lookups, and adding and changing after Confirm), full (everything the service offers, deleting and
-- money included, after Confirm). '' is a tool linked before this, which keeps working as it did. role_access: the most each role
-- may do with it ({"office":"change"}); a role not named may only look. Control plane only (main database, public schema). Safe to run again.
ALTER TABLE IF EXISTS outside_tools ADD COLUMN IF NOT EXISTS access TEXT NOT NULL DEFAULT '';
ALTER TABLE IF EXISTS outside_tools ADD COLUMN IF NOT EXISTS role_access TEXT NOT NULL DEFAULT '{}';
ALTER TABLE IF EXISTS outside_calls ADD COLUMN IF NOT EXISTS access TEXT NOT NULL DEFAULT '';   -- the level it was prepared under, for the record
