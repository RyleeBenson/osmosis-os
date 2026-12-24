-- Files (Rylee, 2026-12-19): one place for every company file, like a Finder running behind Ops.
-- Files already kept elsewhere (team chat, comments, job logs, records, certificates) are not moved or copied:
-- the Files screen reads them where they are, under the rules of the place they live (worker/src/ops/vault.ts).
-- These two tables only hold what the company files on purpose: its own folders, the files put in them, and who
-- may see or change each folder. Edits and removals keep the earlier version (record_versions).
CREATE TABLE IF NOT EXISTS vault_folders (
  id TEXT PRIMARY KEY,
  parent_id TEXT,                              -- NULL: a top-level folder
  name TEXT NOT NULL,
  access TEXT NOT NULL DEFAULT '',             -- JSON {"view":[...],"edit":[...]} of 'all', 'role:<role>', 'user:<id>'; '' = same as the folder it is in
  created_by TEXT NOT NULL DEFAULT '',
  created_by_user TEXT NOT NULL DEFAULT '',
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS vault_folders_parent ON vault_folders(parent_id);

CREATE TABLE IF NOT EXISTS vault_files (
  id TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL,
  file_id TEXT NOT NULL,                       -- files.id. Filed from a conversation or record, it is the same stored file: a link, not a copy
  name TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  expires_on TEXT NOT NULL DEFAULT '',         -- local YYYY-MM-DD, '' when it doesn't expire
  source TEXT NOT NULL DEFAULT 'upload',       -- upload | filed
  source_ref TEXT NOT NULL DEFAULT '',         -- filed: where it came from (the Files id of the original)
  created_by TEXT NOT NULL DEFAULT '',
  created_by_user TEXT NOT NULL DEFAULT '',
  sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS vault_files_folder ON vault_files(folder_id);
CREATE INDEX IF NOT EXISTS vault_files_file ON vault_files(file_id);
