-- The company OSMO drafted, kept while the owner checks it (2026-12-23): closing setup before Finish setup used to lose every
-- drafted part and every edit. Control plane only (main database), one per company, emptied by Finish setup.
-- 0089 and 0090 are taken on other branches. Older images ignore the column, so a rollback can leave it.
-- Safe to run again: it runs before and after the roll.
ALTER TABLE IF EXISTS setup_wizard ADD COLUMN IF NOT EXISTS draft TEXT;   -- {from, at, drafts: {part: {state, rows, keep, gaps}}}
