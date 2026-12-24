// Applies one migration from inside Azure, so no one opens the database firewall to a laptop:
//   node dist/migrate.mjs 0056_audit_fixes.sql
// Run as a one-off execution of a Container Apps job on the new image (docs/HANDOFF.md, "Migrations from Azure").
// Same conversions as scripts/pg-migrate.sh. Order: the main database, then every company schema
// (companies.db_binding = 'schema:co_…', like scripts/pg-migrate-all.sh), then the demo database.
// Each target is its own transaction: it is all applied or not at all. The first failure stops the run (exit 1),
// so a partial run is visible and the same command can be run again once fixed (migrations are written to rerun).
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { convertSql } from './schema';
import { SCHEMA_RE } from '../worker/src/db/pg';

const file = process.argv[2] ?? '';
const dir = process.env.MIGRATIONS_DIR ?? path.resolve('migrations');
if (!/^\d{4}_[a-z0-9_]+\.sql$/.test(file) || !fs.existsSync(path.join(dir, file))) {
  console.error(`Usage: node dist/migrate.mjs <NNNN_name.sql> (a file in ${dir})`); process.exit(2);
}
const main = process.env.DATABASE_URL, demo = process.env.DEMO_DATABASE_URL;
if (!main) { console.error('DATABASE_URL is not set: nothing applied.'); process.exit(2); }
const sql = convertSql(fs.readFileSync(path.join(dir, file), 'utf8'));
const ssl = (url: string) => /@(localhost|127\.0\.0\.1)[:/]/.test(url) ? false : { rejectUnauthorized: true };

async function apply(url: string, label: string, schema?: string) {
  const c = new pg.Client({ connectionString: url, ssl: ssl(url) });
  await c.connect();
  try {
    await c.query('BEGIN');
    if (schema) { if (!SCHEMA_RE.test(schema)) throw new Error(`odd schema name ${schema}`); await c.query(`SET LOCAL search_path TO ${schema}`); }
    await c.query(sql);
    await c.query('COMMIT');
    console.log(`applied ${file} to ${label}`);
  } catch (e: any) {
    await c.query('ROLLBACK').catch(() => {});
    throw new Error(`${label}: ${e.message}`);
  } finally { await c.end(); }
}

try {
  await apply(main, 'main');
  const c = new pg.Client({ connectionString: main, ssl: ssl(main) }); await c.connect();
  const schemas = (await c.query(`SELECT substring(db_binding from 8) AS s FROM companies WHERE db_binding LIKE 'schema:co\\_%' ORDER BY 1`)).rows.map(r => r.s as string);
  await c.end();
  for (const s of schemas) await apply(main, `schema ${s}`, s);
  if (demo && demo !== main) await apply(demo, 'demo');
  else console.log('no separate demo database');
  console.log(`done: ${file} on main, ${schemas.length} company schemas${demo && demo !== main ? ', demo' : ''}`);
  process.exit(0);
} catch (e: any) {
  console.error(`migration stopped: ${e.message}`); process.exit(1);
}
