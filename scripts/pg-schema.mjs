// Builds the Postgres schema from the D1/SQLite migrations (one source of truth for both).
import fs from 'node:fs';
const dir = new URL('../migrations/', import.meta.url);
// SR_SCHEMA_BEFORE=0056 builds the schema as it was before that migration (tests/: proving a fix against the old code).
const before = process.env.SR_SCHEMA_BEFORE;
let sql = fs.readdirSync(dir).filter(f => f.endsWith('.sql') && (!before || f < before)).sort().map(f => `-- ${f}\n` + fs.readFileSync(new URL(f, dir), 'utf8')).join('\n');
sql = sql
  .replace(/INTEGER PRIMARY KEY AUTOINCREMENT/g, 'BIGSERIAL PRIMARY KEY')
  .replace(/\bINTEGER\b/g, 'BIGINT')
  .replace(/\bREAL\b/g, 'DOUBLE PRECISION')
  .replace(/^(\s*)by TEXT/gm, '$1"by" TEXT')
  .replace(/^INSERT INTO memberships[\s\S]*?FROM users;\n/m, '');   // fresh database: nothing to backfill
process.stdout.write(sql);
