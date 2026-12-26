// What a self-hosted copy needs before it can serve: its settings, its own keys, and its tables.
// Nothing here asks a question: `docker compose up` on an empty machine has to end at a working sign-in page.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, webcrypto } from 'node:crypto';
import pg from 'pg';
import { convertSql, pgSchemaSql } from './schema';
import { SCHEMA_RE, sslFor } from '../worker/src/db/pg';

const migrationsDir = () => process.env.MIGRATIONS_DIR ?? path.resolve('migrations');
const migrationFiles = () => fs.readdirSync(migrationsDir()).filter(f => f.endsWith('.sql')).sort();

/** Settings from .env, when there is one. A value already set in the environment wins. */
export function loadSettings() {
  if (fs.existsSync('.env')) process.loadEnvFile('.env');
}

/** Keys this copy makes for itself once and keeps in DATA_DIR/keys.json. MAIL_TOKEN_KEY seals stored API keys and
 *  connector tokens, so losing the file means adding those again. One set in the environment is used instead. */
export async function ownKeys() {
  const file = path.join(process.env.DATA_DIR || path.resolve('data'), 'keys.json');
  const kept: Record<string, string> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const made: Record<string, string> = {};
  if (!process.env.MAIL_TOKEN_KEY && !kept.MAIL_TOKEN_KEY) made.MAIL_TOKEN_KEY = randomBytes(32).toString('base64');
  if (!process.env.VAPID_PRIVATE_JWK && !kept.VAPID_PRIVATE_JWK) {
    const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    made.VAPID_PRIVATE_JWK = JSON.stringify(await webcrypto.subtle.exportKey('jwk', pair.privateKey));
    made.VAPID_PUBLIC_KEY = Buffer.from(await webcrypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
  }
  if (Object.keys(made).length) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ ...kept, ...made }, null, 2), { mode: 0o600 });
    console.log(`Made this server's own keys: ${file}. Back this file up with the database.`);
  }
  const all = { ...kept, ...made };
  if (!process.env.MAIL_TOKEN_KEY) process.env.MAIL_TOKEN_KEY = all.MAIL_TOKEN_KEY;
  // The two halves belong together: ours are used only when no private key was set.
  if (!process.env.VAPID_PRIVATE_JWK) { process.env.VAPID_PRIVATE_JWK = all.VAPID_PRIVATE_JWK; process.env.VAPID_PUBLIC_KEY = all.VAPID_PUBLIC_KEY; }
}

async function connect(url: string) {
  // A database started at the same moment needs a few seconds before it answers.
  for (let i = 0; ; i++) {
    const c = new pg.Client({ connectionString: url, ssl: sslFor(url) });
    try { await c.connect(); return c; }
    catch (e: any) {
      await c.end().catch(() => {});
      if (i >= 30 || ['28P01', '28000', '3D000'].includes(e.code)   // a wrong password or database name won't fix itself
      ) throw new Error(`Can't reach the database (${e.message}). Check DATABASE_URL.`);
      if (i === 0) console.log('Waiting for the database');
      await new Promise(r => setTimeout(r, 1000));
    }
  }
}

/** Makes every table on an empty database, then applies whatever migrations came with a newer version: to the main
 *  tables and to each company's own schema. What has run is kept in osmosis_migrations. */
export async function ensureTables(url: string) {
  const c = await connect(url), files = migrationFiles();
  try {
    await c.query('SELECT pg_advisory_lock(7265001)');   // two copies starting together take turns
    await c.query('CREATE TABLE IF NOT EXISTS public.osmosis_migrations (target TEXT NOT NULL, file TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (target, file))');
    const ran = async (target: string) => new Set((await c.query('SELECT file FROM public.osmosis_migrations WHERE target=$1', [target])).rows.map(r => r.file as string));
    const note = (target: string, list: string[]) => c.query('INSERT INTO public.osmosis_migrations (target, file) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING', [target, list]);
    const once = async (label: string, work: () => Promise<void>) => {
      await c.query('BEGIN');
      try { await work(); await c.query('COMMIT'); } catch (e: any) { await c.query('ROLLBACK').catch(() => {}); throw new Error(`${label}: ${e.message}`); }
    };

    if (!(await ran('main')).size) {
      const there = (await c.query(`SELECT to_regclass('public.companies') AS t`)).rows[0].t;
      // Tables made by hand before this file existed count as up to date: there is no record of how far they got.
      await once('making the tables', async () => { if (!there) await c.query(pgSchemaSql(migrationsDir())); await note('main', files); });
      if (!there) console.log(`Made the database tables (${files.length} migrations)`);
    }
    const schemas = (await c.query(`SELECT substring(db_binding from 8) AS s FROM companies WHERE db_binding LIKE 'schema:co\\_%' ORDER BY 1`)).rows.map(r => r.s as string);
    for (const target of ['main', ...schemas]) {
      const have = await ran(target);
      if (!have.size) { await note(target, files); continue; }
      for (const f of files.filter(x => !have.has(x))) {
        await once(`${f} on ${target}`, async () => {
          if (target !== 'main') { if (!SCHEMA_RE.test(target)) throw new Error('odd schema name'); await c.query(`SET LOCAL search_path TO ${target}`); }
          await c.query(convertSql(fs.readFileSync(path.join(migrationsDir(), f), 'utf8')));
          await note(target, [f]);
        });
        console.log(`Applied ${f} to ${target}`);
      }
    }
  } finally { await c.end(); }
}
