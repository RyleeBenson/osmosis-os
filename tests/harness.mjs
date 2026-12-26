// Each of these test files gets its own throwaway Postgres database, the full schema from migrations/, a made-up company, one
// sign-in per role, and the real server bundle (dist/server.cjs) running against it.
//   npm run test:db     needs psql and a Postgres 16 server you may create databases on: TEST_DATABASE_URL
// No key here is real, no scheduled job runs, and email and AI calls go nowhere.
import { spawn, execFile, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import pg from 'pg';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://srops@127.0.0.1:54330/postgres';   // what scripts/local-db.sh starts
const PSQL = process.env.PSQL ?? 'psql';

const listens = (port, host) => new Promise(res => { const s = net.createServer(); s.once('error', e => res(/^(EADDRNOTAVAIL|EAFNOSUPPORT)$/.test(e.code) ? port : 0));   // a machine without IPv6 has nothing on ::1 to clash with
  s.listen(port, host, () => { const p = s.address().port; s.close(() => res(p)); }); });
/** Free on 127.0.0.1, ::1 and every address: macOS lets a server start on a port another program already holds on 127.0.0.1, and that program answers instead (2026-12-23). */
const freePort = async () => { for (;;) { const p = await listens(0, '127.0.0.1'); if (p && await listens(p) && await listens(p, '::1')) return p; } };

/** A fresh database with the full schema. */
export async function makeDb(tag) {
  const name = `sr_test_${tag}_${process.pid}_${randomBytes(3).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL }); await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`); await admin.end();
  const u = new URL(ADMIN_URL); u.pathname = `/${name}`; const url = u.href;
  const schema = execFileSync('node', [path.join(ROOT, 'scripts/pg-schema.mjs')], { maxBuffer: 64 << 20, env: process.env });
  execFileSync(PSQL, ['-X', '-q', '-v', 'ON_ERROR_STOP=1', url], { input: schema, stdio: ['pipe', 'ignore', 'inherit'] });
  return { name, url };
}

export async function dropDb(name) {
  const admin = new pg.Client({ connectionString: ADMIN_URL }); await admin.connect();
  await admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()`, [name]);
  await admin.query(`DROP DATABASE IF EXISTS ${name}`); await admin.end();
}

/** Start the server bundle against a database. Returns its base URL, a log buffer and a stop function. */
export async function startServer(url, extraEnv = {}) {
  const port = Number(extraEnv.PORT) || await freePort();   // a walk picks its own, so APP_URL can name it
  // A copy of its own, so a rebuild while a test runs changes nothing under it.
  const bundle = path.join(ROOT, 'dist', `test-server-${process.pid}-${port}.cjs`);
  // SR_SERVER_BUNDLE runs another build, to show a test failing before a fix.
  fs.copyFileSync(process.env.SR_SERVER_BUNDLE || path.join(ROOT, 'dist/server.cjs'), bundle);
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test',
    DATABASE_URL: url, PORT: String(port), APP_URL: `http://localhost:${port}`, RUN_CRONS: '0',
    MIGRATIONS_DIR: path.join(ROOT, 'migrations'), STATIC_DIR: path.join(ROOT, 'dist/client'),
    ACS_KEY: 'test', MAIL_FROM: 'noreply@example.invalid', AI_KEY: 'test', MAPS_KEY: 'test', VAPID_PRIVATE_JWK: '{}', ADMIN_CONTACT: 'nobody@example.invalid',
    FX_URL: 'http://127.0.0.1:9', ACS_ENDPOINT: 'http://127.0.0.1:9', AI_ENDPOINT: 'http://127.0.0.1:9', AI_OPENAI_ENDPOINT: 'http://127.0.0.1:9',
    // The stand-in AI in these tests speaks the Anthropic shape, so it is asked first.
    AI_LEAD: /127\.0\.0\.1|localhost/.test(extraEnv.AI_ENDPOINT ?? 'http://127.0.0.1:9') ? 'claude' : '',
    ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } : {}),   // where a cloud container keeps its browser
    ...extraEnv,
  };
  const child = spawn('node', [bundle], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = { text: '' };
  child.stdout.on('data', d => { log.text += d; }); child.stderr.on('data', d => { log.text += d; });
  const exited = new Promise(res => child.on('exit', code => res(code)));
  const base = `http://localhost:${port}`;
  const stop = async () => { child.kill('SIGTERM'); await exited; fs.rmSync(bundle, { force: true }); };
  let up = false;
  for (let i = 0; i < 300 && !up; i++) {
    try { up = (await fetch(`${base}/api/health`)).ok; } catch { /* not up yet */ }
    if (!up) await new Promise(r => setTimeout(r, 100));
  }
  if (!up) { await stop(); throw new Error(`the server never answered on ${base}\n${log.text.slice(-2000)}`); }   // left running, it holds the whole test run open
  return { base, log, child, exited, env, stop };
}

/** Runs one scheduled job to its end (server/jobs.ts), with the fixture's own settings. */
export const runJob = (F, name) => new Promise((res, rej) => execFile('node', [path.join(ROOT, 'dist/jobs.mjs'), name], { env: F.server.env, encoding: 'utf8', timeout: 30_000 }, (e, out, err) => e ? rej(new Error(`${name}: ${e.message}\n${err}`)) : res(out + err)));

const hash = s => createHash('sha256').update(s).digest('hex');
export async function mintSession(url, userId) {
  const db = new pg.Client({ connectionString: url }); await db.connect();
  const token = randomBytes(32).toString('hex');
  await db.query('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2,$3)', [hash(token), userId, Date.now() + 3600_000]);
  await db.end(); return token;
}

export async function sql(url, text, values = []) {
  const db = new pg.Client({ connectionString: url }); await db.connect();
  try { return (await db.query(text, values)).rows; } finally { await db.end(); }
}

/** A client bound to one sign-in. */
export function as(base, token) {
  const call = async (method, p, body, headers = {}) => {
    const r = await fetch(base + p, { method, redirect: 'manual', headers: { cookie: `sh_session=${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, json, text, headers: r.headers };
  };
  return { get: (p, h) => call('GET', p, undefined, h), post: (p, b = {}, h) => call('POST', p, b, h), put: (p, b = {}, h) => call('PUT', p, b, h), patch: (p, b = {}, h) => call('PATCH', p, b, h), del: (p, h) => call('DELETE', p, undefined, h), token };
}

/**
 * The whole fixture: database, a company 'acme' in the main schema with the sample loaded, the server, and a client
 * per role (owner, dispatcher, office, field, sales, customer).
 */
/**
 * The stand-in models speak Claude's message format. This sits where Azure's GPT endpoint would be, turns each request
 * into that format for the same stand-in, and turns its answer back, so a test doesn't care which family a seat is on.
 */
export async function gptBridge(aiUrl) {
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', d => { b += d; }); req.on('end', async () => {
      const g = JSON.parse(b), part = c => c.type === 'input_image' ? { type: 'image', source: { type: 'base64', media_type: /^data:([^;]+)/.exec(c.image_url)[1], data: c.image_url.split(',')[1] } }
        : c.type === 'input_file' ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: c.file_data.split(',')[1] } }
        : { type: 'text', text: c.text, ...(c.prompt_cache_breakpoint ? { cache_control: { type: 'ephemeral' } } : {}) };
      const messages = [], put = (role, x) => { const l = messages.at(-1); if (l?.role === role) l.content.push(...x); else messages.push({ role, content: x }); }; let system;
      for (const i of g.input) {
        if (i.role === 'developer') system = i.content.map(part);
        else if (i.type === 'function_call') put('assistant', [{ type: 'tool_use', id: i.call_id, name: i.name, input: JSON.parse(i.arguments) }]);
        else if (i.type === 'function_call_output') put('user', [{ type: 'tool_result', tool_use_id: i.call_id, content: i.output.length === 1 && i.output[0].text ? i.output[0].text : i.output.map(part) }]);
        else if (i.role) put(i.role, i.content.map(part));
      }
      const body = { model: g.model, max_tokens: g.max_output_tokens, system, messages, tools: g.tools?.flatMap(t => t.type === 'namespace' ? t.tools : t.type === 'tool_search' ? [] : [t]).map(t => ({ name: t.name, description: t.description, input_schema: t.parameters })) };
      const r = await fetch(`${aiUrl}/anthropic/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
      if (!r) return res.destroy();
      const j = await r.json().catch(() => ({})), head = { 'content-type': 'application/json', ...(r.headers.get('retry-after') ? { 'retry-after': r.headers.get('retry-after') } : {}) };
      res.writeHead(r.status, head); if (!r.ok) return res.end(JSON.stringify(j));
      const u = j.usage ?? {}, read = u.cache_read_input_tokens ?? 0, wrote = u.cache_creation_input_tokens ?? 0;
      res.end(JSON.stringify({ status: j.stop_reason === 'max_tokens' ? 'incomplete' : 'completed', ...(j.stop_reason === 'max_tokens' ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
        output: (j.content ?? []).flatMap(c => c.type === 'tool_use' ? [{ type: 'function_call', call_id: c.id, name: c.name, arguments: JSON.stringify(c.input) }] : c.type === 'text' ? [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: c.text }] }] : []),
        usage: { input_tokens: (u.input_tokens ?? 0) + read + wrote, output_tokens: u.output_tokens ?? 0, input_tokens_details: { cached_tokens: read, cache_write_tokens: wrote } } }));
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); srv.unref();
  return { url: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() };
}

/** blank: { company, owner } leaves out the sample and the test accounts, like a company the day it signs up. */
export async function fixture(tag, extraEnv = {}, blank = null) {
  const gpt = extraEnv.AI_ENDPOINT && !extraEnv.AI_OPENAI_ENDPOINT ? await gptBridge(extraEnv.AI_ENDPOINT) : null;
  if (gpt) extraEnv = { ...extraEnv, AI_OPENAI_ENDPOINT: gpt.url };
  const { name, url } = await makeDb(tag);
  const now = new Date().toISOString();
  await sql(url, `INSERT INTO companies (id, name, db_binding, settings, created_at) VALUES ('acme', $2, 'DB', $3, $1)`, [now, blank?.company ?? 'Acme Field Services', '{}']);
  await sql(url, `INSERT INTO users (id, email, name, company, phone, role, created_at, is_test) VALUES ('t-owner', 'owner@acme.serviceroad.invalid', $2, $3, '', 'sales', $1, 1)`, [now, blank?.owner ?? 'Olive Owner', blank?.company ?? 'Acme']);
  await sql(url, `INSERT INTO memberships (user_id, company_id, role, created_at) VALUES ('t-owner', 'acme', 'owner', $1)`, [now]);
  const server = await startServer(url, extraEnv);
  const owner = as(server.base, await mintSession(url, 't-owner'));
  if (blank) return { url, dbName: name, server, roles: { owner }, accounts: [], close: async () => { await server.stop(); gpt?.close(); await dropDb(name); } };
  const s = await owner.post('/api/ops/admin/sample');
  if (s.status !== 200) { await server.stop(); gpt?.close(); throw new Error(`sample load failed ${s.status} ${s.text.slice(0, 300)}\n${server.log.text.slice(-2000)}`); }
  // The sample's own papers don't say which tax the company charges, and most tests were written when everyone had GST 5%.
  await sql(url, `UPDATE companies SET settings = (settings::jsonb || '{"tax":{"name":"GST","rate":5,"claim":true}}'::jsonb)::text WHERE id='acme'`);
  await owner.post('/api/ops/test-accounts');
  const { accounts } = (await owner.get('/api/ops/test-accounts')).json;
  const roles = { owner };
  for (const a of accounts) roles[a.role] = as(server.base, await mintSession(url, a.id));
  const field = accounts.find(a => a.role === 'field');
  return { url, dbName: name, server, roles, fieldPersonId: field?.person_id, accounts,
    close: async () => { await server.stop(); gpt?.close(); await dropDb(name); } };
}
