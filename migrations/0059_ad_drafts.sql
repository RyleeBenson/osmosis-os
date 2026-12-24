-- Ad drafts (2026-12-15, Piece 3 of docs/PLAN-ai-setup-2026-12-14.md). The AI drafts the ad copy and a picture brief for
-- the company's own ads; people publish them, Ops never does. Every claim in a draft must come from what the company can
-- stand behind: its records (units, yards, kind of work), the owner's own profile words, or a claim the owner approved
-- with its proof (ad_claims). Anything else is listed as needing proof, and the server refuses "Approved to use" until
-- it is fixed. Each company has its own database or schema, so these tables carry no company id.
CREATE TABLE IF NOT EXISTS ad_claims (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,                       -- what the company may say, e.g. "Crews hold H2S Alive and First Aid"
  proof TEXT NOT NULL DEFAULT '',           -- how the owner knows it is true (a certificate, a record, a year)
  added_by TEXT NOT NULL,
  retired INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ad_drafts (
  id TEXT PRIMARY KEY,
  asked TEXT NOT NULL,                      -- the words the person asked with
  platform TEXT NOT NULL,                   -- facebook | google | linkedin | print
  title TEXT NOT NULL,
  headline TEXT NOT NULL,
  body TEXT NOT NULL,
  cta TEXT NOT NULL DEFAULT '',
  picture TEXT NOT NULL DEFAULT '',         -- the picture brief: what the photo or graphic shows, never a made-up result
  claims TEXT NOT NULL DEFAULT '[]',        -- [{text, source}] each claim and the fact or approved claim it comes from
  needs_proof TEXT NOT NULL DEFAULT '[]',   -- [{phrase, why}] what nothing backs yet; approval waits until it is empty
  left_out TEXT NOT NULL DEFAULT '',        -- what the person asked for that the AI left out because nothing backs it
  status TEXT NOT NULL DEFAULT 'draft',     -- draft | approved | retired
  created_by TEXT NOT NULL,
  approved_by TEXT NOT NULL DEFAULT '',
  approved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ad_drafts_created ON ad_drafts (created_at);
