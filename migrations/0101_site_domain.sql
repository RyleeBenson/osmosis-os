-- A company's own domain on its website (Rylee, 2026-12-26; worker/src/ops/builder/domain.ts). JSON: which names, how far along it is,
-- the free address underneath, and what each name pointed at before, so an old website can be put back. '' : the free address only.
-- Every company schema: scripts/pg-migrate-all.sh. Safe to run again, and older images ignore it.
ALTER TABLE web_sites ADD COLUMN IF NOT EXISTS domain TEXT NOT NULL DEFAULT '';
