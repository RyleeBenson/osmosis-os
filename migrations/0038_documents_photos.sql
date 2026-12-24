-- Files and photos everywhere, part 1 (Mac app review findings 5b, 8b, 8c, 11; Rylee 2026-12-05).
-- A document kept on a person, a truck or a piece of equipment has a type and an expiry date, so Ops can warn
-- before a licence or an insurance slip lapses. Personal documents (licence, driver's abstract, insurance) are
-- owner-only and are deleted after a set period (DECISIONS: personal documents; pay slips are not stored).
ALTER TABLE documents ADD COLUMN doc_type TEXT NOT NULL DEFAULT '';
ALTER TABLE documents ADD COLUMN expires_on TEXT NOT NULL DEFAULT '';     -- local YYYY-MM-DD, '' when it doesn't expire
ALTER TABLE documents ADD COLUMN retain_until TEXT NOT NULL DEFAULT '';   -- personal documents only: deleted after this day
ALTER TABLE documents ADD COLUMN personal INTEGER NOT NULL DEFAULT 0;
ALTER TABLE documents ADD COLUMN asset_id TEXT;
CREATE INDEX IF NOT EXISTS documents_person ON documents(person_id);
CREATE INDEX IF NOT EXISTS documents_unit ON documents(unit_id);
CREATE INDEX IF NOT EXISTS documents_file ON documents(file_id);
-- A picture of the person, the truck or the piece of equipment (files.id).
ALTER TABLE people ADD COLUMN photo_file_id TEXT;
ALTER TABLE units ADD COLUMN photo_file_id TEXT;
ALTER TABLE assets ADD COLUMN photo_file_id TEXT;
