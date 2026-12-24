-- One attach control everywhere you can write (Mac app review finding 8a): a comment or a team post can carry
-- several photos and files, and links to a job, ticket or day report. A record link is a link, never a copy.
CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,            -- 'comment' | 'post'
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,             -- 'photo' | 'file' | 'job' | 'ticket' | 'report'
  file_id TEXT,
  ref_id TEXT,
  name TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX attachments_owner ON attachments (owner, owner_id);
