// The privacy promise (serviceroad.ca/privacy, 2026-12-07): a company can have a copy of its data, and when it leaves
// Service Road deletes it. Two tools back that:
//   exportArchive: the owner downloads everything as a .zip (CSV and JSON per kind of record, the stored files, call recordings).
//   companyLeaves: Service Road staff remove a company for good: phone calls, recordings, transcriptions, texts and their
//   pictures at Twilio first, then stored files, then the company's rows in the shared tables, its people's sign-ins,
//   its own schema and the company itself. Database backups clear on their own about 35 days later.
// Only a company created by sign-up (its own schema) can be removed this way: never the demo or the pre-release workspace.
import type { Env } from '../env';
import { platformAudit } from '../platform-audit';
import { companyDb } from '../db/companies';
import { SCHEMA_RE } from '../db/pg';
import { getFile } from '../files';
import { twilioConfigured } from '../twilio';
import { Zip, toCsv } from '../zip';
import { sendEmail, shell, esc } from '../email';
import { stopBilling } from './billing';
import { disconnectPhone } from './phone';
import { accountEnv } from '../phonelines';
import { PRODUCT } from '../brand.ts';
import { endGrants } from '../own-ai-end';

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

// Tables kept in the control database (exported or removed by company_id below), public reference data that belongs to
// no company (AER, Petrinex, news), and sign-in internals. None of these are read out of a company's own database.
const CONTROL = new Set(['users', 'sessions', 'login_codes', 'code_requests', 'limit_hits', 'work_locks', 'push_subscriptions', 'test_links', 'companies', 'memberships', 'company_invites', 'plan_requests', 'subscriptions', 'ai_usage', 'writeups', 'calls', 'sms_messages', 'sms_optouts', 'phone_lines', 'mail_accounts', 'outside_tools', 'outside_calls', 'company_ai', 'own_ai_settings', 'own_ai_requests', 'own_ai_grants', 'own_ai_tokens', 'own_ai_calls', 'computers', 'computer_rules', 'computer_tasks', 'computer_calls', 'web_lives', 'company_billing', 'builder_terms', 'builder_bills', 'building_periods', 'phone_accounts', 'phone_optouts', 'calculators', 'dashboards', 'connector_tokens', 'cal_feeds']);
const REFERENCE = new Set(['wells', 'licensees', 'licences', 'spuds', 'facilities', 'news_items', 'stock_prices', 'ingest_runs', 'job_runs', 'fx_rates']);
const SECRET_COLS = new Set(['secret', 'state', 'token', 'send_token', 'token_hash', 'code_hash', 'cursor', 'ciphertext', 'subscription', 'password']);

const ident = (s: string) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw fail(`Unexpected table name ${s}.`, 500); return `"${s}"`; };
const all = async (db: D1Database, sql: string, ...v: unknown[]) => (await db.prepare(sql).bind(...v).all<any>()).results ?? [];

export async function companyRow(env: Env, id: string) {
  const co = await env.DB.prepare('SELECT id, name, db_binding, timezone, settings, created_at, slug FROM companies WHERE id=?').bind(id).first<any>();
  if (!co) throw fail('No company with that id.', 404);
  return co;
}

/** A company's own tables and their columns, read from the database itself (so new migrations are covered without a list). */
async function ownTables(db: D1Database) {
  const cols = await all(db, `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema() ORDER BY table_name, ordinal_position`);
  const by = new Map<string, string[]>();
  for (const r of cols) { if (CONTROL.has(r.table_name) || REFERENCE.has(r.table_name)) continue; (by.get(r.table_name) ?? by.set(r.table_name, []).get(r.table_name)!).push(r.column_name); }
  return by;
}

/** Refuse when another company shares this company's database: a whole-table read would then include its rows. */
async function soleOnBinding(env: Env, co: any) {
  const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM companies WHERE db_binding=?').bind(co.db_binding).first<any>())?.n;
  if (Number(n) !== 1) throw fail('This company shares a database with another company, so it can’t be exported or removed this way. Ask Service Road.', 409);
}

const ext = (mime: string) => ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf' } as Record<string, string>)[mime] ?? 'bin';
const recSid = (link: string) => /^twilio:(RE[0-9a-f]{32})$/.exec(link || '')?.[1] ?? '';

export interface ExportSummary { tables: Record<string, number>; files: number; filesMissing: string[]; recordings: number; recordingsMissing: string[]; bytes: number; at: string }

/** Everything the company keeps in Service Road Ops, as one .zip. */
export async function exportArchive(env: Env, companyId: string, by: string): Promise<{ parts: Uint8Array[]; filename: string; summary: ExportSummary }> {
  const co = await companyRow(env, companyId); await soleOnBinding(env, co);
  const db = companyDb(env, co.db_binding); if (!db) throw fail('This company’s database isn’t reachable right now. Try again in a minute.', 503);
  const zip = new Zip(), at = new Date().toISOString();
  const summary: ExportSummary = { tables: {}, files: 0, filesMissing: [], recordings: 0, recordingsMissing: [], bytes: 0, at };
  const put = async (name: string, rows: any[], cols?: string[]) => {
    const c = cols ?? [...new Set(rows.flatMap(r => Object.keys(r)))].filter(k => !SECRET_COLS.has(k));
    const clean = rows.map(r => Object.fromEntries(c.map(k => [k, r[k]])));
    await zip.add(`${name}.csv`, toCsv(clean, c)); await zip.add(`${name}.json`, JSON.stringify(clean, null, 1));
    summary.tables[name] = rows.length;
  };

  // 1. The company's own records: every table in its database, filtered to this company where a table carries company_id.
  const tables = await ownTables(db);
  let fileRows: any[] = [];
  for (const [t, cols] of tables) {
    const where = cols.includes('company_id') ? ' WHERE company_id=?' : (t === 'record_versions' && co.db_binding === 'DB' ? ` WHERE tbl<>'dashboards'` : '');
    const rows = await all(db, `SELECT * FROM ${ident(t)}${where}`, ...(cols.includes('company_id') ? [co.id] : []));
    if (!rows.length) continue;
    if (t === 'files') { fileRows = rows; await put('records/files', rows, cols.filter(k => k !== 'data' && k !== 'blob_key')); continue; }
    await put(`records/${t}`, rows, cols.filter(k => !SECRET_COLS.has(k)));
  }

  // 2. What Service Road keeps for the company in the shared tables.
  await zip.add('company/company.json', JSON.stringify({ id: co.id, name: co.name, timezone: co.timezone, booking_page: co.slug, created_at: co.created_at, settings: (() => { try { return JSON.parse(co.settings || '{}'); } catch { return {}; } })() }, null, 1));
  const shared: [string, string, unknown[]][] = [
    ['company/team', `SELECT u.name, u.email, m.role, m.person_id, m.customer_id, m.created_at FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? ORDER BY m.created_at`, [co.id]],
    ['company/plan', `SELECT status, trial_ends, crew, staff, lead, period_end, cancel_at, created_at FROM company_billing WHERE company_id=?`, [co.id]],
    ['company/building', `SELECT month, used_cents, billed_cents, updated_at FROM builder_bills WHERE company_id=? ORDER BY month`, [co.id]],
    ['company/building-months', `SELECT start_at, end_at, plan_cents, included_cents, updated_at FROM building_periods WHERE company_id=? ORDER BY start_at`, [co.id]],
    ['company/invites', `SELECT email, name, role, seat, created_at FROM company_invites WHERE company_id=?`, [co.id]],
    ['company/phone_lines', `SELECT number, mode, forward_to, who, opening, facts, created_at, updated_at FROM phone_lines WHERE company_id=?`, [co.id]],
    ['company/calls', `SELECT * FROM calls WHERE company_id=? ORDER BY started_at`, [co.id]],
    ['company/texts', `SELECT * FROM sms_messages WHERE company_id=? ORDER BY created_at`, [co.id]],
    ['company/outside-tools', `SELECT id, name, host, status, roles, created_by, created_at FROM outside_tools WHERE company_id=?`, [co.id]],
    ['company/outside-tool-requests', `SELECT link_name, tool, who, args, kind, status, result, created_at, done_at FROM outside_calls WHERE company_id=? ORDER BY created_at`, [co.id]],
    ['company/ai-key', `SELECT provider, key_end AS ends, added_by, added_at FROM company_ai WHERE company_id=? AND key_sealed<>''`, [co.id]],
    ['company/own-ai', `SELECT is_on, levels, any_app, updated_by, updated_at FROM own_ai_settings WHERE company_id=?`, [co.id]],
    ['company/own-ai-connections', `SELECT u.name AS who, g.client_name, g.client_host, g.level, g.created_at, g.last_used_at, g.ended_at, g.ended_why FROM own_ai_grants g JOIN users u ON u.id=g.user_id WHERE g.company_id=?`, [co.id]],
    ['company/own-ai-requests', `SELECT who, client_name, tool, title, args, kind, error, created_at FROM own_ai_calls WHERE company_id=? ORDER BY created_at`, [co.id]],
    ['company/computers', `SELECT id, who, name, os, version, seen_at, created_at, removed_at FROM computers WHERE company_id=?`, [co.id]],
    ['company/computer-rules', `SELECT kind, who, level, whole, skip, updated_by, updated_at FROM computer_rules WHERE company_id=?`, [co.id]],
    ['company/computer-requests', `SELECT computer_id, user_id, ask, status, steps, created_at FROM computer_tasks WHERE company_id=?`, [co.id]],
    ['company/mailboxes', `SELECT id, provider, CASE WHEN provider='forward' THEN '' ELSE address END AS address, status, last_sync, connected_by, consent_by, consent_at, created_at FROM mail_accounts WHERE company_id=?`, [co.id]],
    ['company/calculators', `SELECT * FROM calculators WHERE company_id=?`, [co.id]],
    ['company/dashboards', `SELECT * FROM dashboards WHERE company_id=?`, [co.id]],
  ];
  let calls: any[] = [];
  for (const [name, sql, v] of shared) {
    const rows = await all(env.DB, sql, ...v).catch(() => [] as any[]);
    if (name === 'company/calls') calls = rows;
    if (rows.length) await put(name, rows);
  }

  // 3. Stored files (photos, documents, attachments), named by their id so the records above point at them.
  // The server has 1 GiB and the archive is held in memory (and copied once on the way out), so stored files stop at about
  // 200 MB. Anything past that is listed in README.txt as not included; Service Road sends those by hand.
  let budget = 200_000_000;
  for (const f of fileRows) {
    if (budget <= 0 || Number(f.bytes) > budget) {   // checked before it is read: one long video is bigger than the server
      summary.filesMissing.push(`${f.id} (archive size limit)`); continue; }
    const got = await getFile(env, db, f.id).catch(() => null);
    if (!got) { summary.filesMissing.push(`${f.id} (could not be read)`); continue; }
    await zip.add(`files/${f.id}.${ext(got.mime)}`, got.body, false); summary.files++; budget -= got.body.length;
  }
  // 4. Call recordings and voicemails kept at Twilio.
  for (const c of calls) {
    const sid = recSid(c.provider_link); if (!sid) continue;
    const r = await accountEnv(env, co.id).then(own => twilioGet(own, `Recordings/${sid}.mp3`)).catch(() => null);
    if (!r?.ok) { summary.recordingsMissing.push(`${c.id} (${r?.status ?? 'unreachable'})`); continue; }
    const b = new Uint8Array(await r.arrayBuffer()); await zip.add(`recordings/${c.id}.mp3`, b, false); summary.recordings++;
  }

  await zip.add('README.txt', readme(co, summary, by));
  await zip.add('manifest.json', JSON.stringify({ company: co.id, exported_at: at, exported_by: by, ...summary }, null, 1));
  summary.bytes = zip.size;
  const day = at.slice(0, 10);
  return { parts: zip.finish(), filename: `${String(co.name).replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'company'}-service-road-ops-${day}.zip`, summary };
}

function readme(co: any, s: ExportSummary, by: string) {
  const lines = [
    `${co.name}: everything in ${PRODUCT}`,
    `Exported ${s.at} by ${by}.`,
    '',
    'records/   Your company records, one kind per file, each as .csv (opens in Excel or Numbers) and .json.',
    '           The file name is the table name: jobs, bookings, units (trucks and equipment), people, customers, sites,',
    '           field_tickets and ticket_lines, invoices, quotes, timesheets, documents, attachments, record_versions',
    '           (earlier versions of edited and removed records), and the rest.',
    'company/   What Service Road keeps for your company: team and roles, invites, phone line settings, calls (with',
    '           transcripts and messages), texts, connected mailboxes (no passwords or keys), calculators, dashboards.',
    'files/     Stored photos and documents, named by their id. records/files.csv lists each one; documents and',
    '           attachments point at them by file id.',
    'recordings/ Call recordings and voicemails, named by the call id in company/calls.csv.',
    '',
    `Counts: ${Object.entries(s.tables).map(([k, v]) => `${k.replace(/^\w+\//, '')} ${v}`).join(', ') || 'no records'}.`,
    `Files included: ${s.files}. Recordings included: ${s.recordings}.`,
    ...(s.filesMissing.length ? ['', `Files not included (${s.filesMissing.length}): ${s.filesMissing.join(', ')}`, 'Ask Service Road for these.'] : []),
    ...(s.recordingsMissing.length ? ['', `Recordings not included (${s.recordingsMissing.length}): ${s.recordingsMissing.join(', ')}`] : []),
    '',
    'Not included: sign-in codes and session keys, mailbox and connection keys, and public reference data that belongs',
    'to no company (AER licences and wells, Petrinex facilities). Questions: the contact on serviceroad.ca/privacy.',
  ];
  return lines.join('\r\n') + '\r\n';
}

// ---------- Twilio ----------
const twBase = (env: Env) => `${(env.TWILIO_API_URL || 'https://api.twilio.com').replace(/\/$/, '')}/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/`;
const twAuth = (env: Env) => ({ authorization: 'Basic ' + btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`) });
function twilioGet(env: Env, path: string) { if (!twilioConfigured(env)) return Promise.resolve(null); return fetch(twBase(env) + path, { headers: twAuth(env) }); }
async function twList(env: Env, path: string, key: string): Promise<string[]> {
  const r = await fetch(twBase(env) + path, { headers: twAuth(env) });
  if (r.status === 404) return [];
  if (!r.ok) throw new Error(`list ${path.split('?')[0]}: ${r.status}`);
  return ((await r.json() as any)[key] ?? []).map((x: any) => String(x.sid));
}
async function twDelete(env: Env, path: string) {
  const r = await fetch(twBase(env) + path, { method: 'DELETE', headers: twAuth(env) });
  if (!r.ok && r.status !== 404) throw new Error(`delete ${path}: ${r.status}`);
  return r.status !== 404;
}

/** What a removal would take away, without changing anything. */
export async function leavePreview(env: Env, companyId: string) {
  const co = await companyRow(env, companyId);
  const blockers = leaveBlockers(env, co);
  const db = companyDb(env, co.db_binding);
  const records: Record<string, number> = {};
  if (db) for (const [t] of await ownTables(db)) { const n = Number((await db.prepare(`SELECT COUNT(*) AS n FROM ${ident(t)}`).first<any>())?.n ?? 0); if (n) records[t] = n; }
  const one = async (sql: string) => Number((await env.DB.prepare(sql).bind(co.id).first<any>().catch(() => null))?.n ?? 0);
  const members = await all(env.DB, `SELECT u.id, u.email, u.role AS user_role, (SELECT COUNT(*) FROM memberships m2 WHERE m2.user_id=m.user_id AND m2.company_id<>m.company_id) AS others FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=?`, co.id);
  return {
    company: { id: co.id, name: co.name, schema: String(co.db_binding).replace(/^schema:/, ''), created_at: co.created_at }, blockers, records,
    files: records.files ?? 0,
    calls: await one(`SELECT COUNT(*) AS n FROM calls WHERE company_id=?`),
    twilioCalls: await one(`SELECT COUNT(*) AS n FROM calls WHERE company_id=? AND provider_call_id LIKE 'CA%'`),
    otherCalls: await one(`SELECT COUNT(*) AS n FROM calls WHERE company_id=? AND provider_call_id NOT LIKE 'CA%'`),
    texts: await one(`SELECT COUNT(*) AS n FROM sms_messages WHERE company_id=?`),
    phoneLines: (await all(env.DB, `SELECT number FROM phone_lines WHERE company_id=?`, co.id)).map(r => r.number),
    members: members.length,
    accountsRemoved: members.filter(m => Number(m.others) === 0 && m.user_role !== 'owner').length,
    accountsKept: members.filter(m => Number(m.others) > 0 || m.user_role === 'owner').map(m => m.email),
  };
}

export function leaveBlockers(env: Env, co: any) {
  const b: string[] = [];
  const schema = String(co.db_binding).replace(/^schema:/, '');
  if (!String(co.db_binding).startsWith('schema:') || !SCHEMA_RE.test(schema)) b.push('Only a company created by sign-up can be removed here. The demo and the pre-release workspace cannot.');
  if ([env.TWILIO_DEFAULT_COMPANY, env.AIRCALL_DEFAULT_COMPANY].includes(co.id)) b.push('Calls to the original line land in this company by default. Point that setting at another company first.');
  if (!env.dropSchema) b.push('Removing a company needs the Azure server (Postgres).');
  return b;
}

export interface LeaveResult { company: string; name: string; twilio: { calls: number; recordings: number; transcriptions: number; messages: number; media: number }; otherCallsLeft: number; files: number; sharedRows: Record<string, number>; accountsRemoved: number; accountsKept: string[]; schema: string; at: string; by: string }

/** Remove a company for good. `confirmName` must match the company's name exactly. Safe to run again after a failure:
 *  anything already gone at Twilio or in storage counts as done, and nothing in the database goes until both are clean. */
export async function companyLeaves(env: Env, companyId: string, confirmName: string, by: string): Promise<LeaveResult> {
  const co = await companyRow(env, companyId);
  if (String(confirmName ?? '').trim() !== co.name) throw fail(`Type the company's name exactly as it is (${co.name}) to remove it.`);
  return removeCompanyNow(env, companyId, by, { receipt: true });
}

/** The removal itself, for companyLeaves (staff, name typed) and the practice-workspace wipe (sandbox.ts, no receipt
 *  email: one would go to Service Road for every expired practice run). */
export async function removeCompanyNow(env: Env, companyId: string, by: string, opts: { receipt: boolean }): Promise<LeaveResult> {
  const co = await companyRow(env, companyId);
  const blockers = leaveBlockers(env, co); if (blockers.length) throw fail(blockers.join(' '), 409);
  await soleOnBinding(env, co);
  const schema = String(co.db_binding).slice('schema:'.length);
  const db = companyDb(env, co.db_binding); if (!db) throw fail('The company’s database isn’t reachable right now. Nothing was removed.', 503);
  await stopBilling(env, companyId);
  await disconnectPhone(env, companyId);   // their own Twilio account: its number goes back to how it was, and their records there are theirs
  const tw = { calls: 0, recordings: 0, transcriptions: 0, messages: 0, media: 0 };
  const problems: string[] = [];

  // 1. Twilio: each call's recordings (and each recording's transcriptions), the call log, each text's pictures and the text.
  const calls = await all(env.DB, `SELECT id, provider_call_id, provider_link FROM calls WHERE company_id=?`, co.id);
  const texts = await all(env.DB, `SELECT id, provider_sid FROM sms_messages WHERE company_id=? AND provider_sid<>''`, co.id);
  const twCalls = calls.filter(c => /^CA[0-9a-f]{32}$/.test(c.provider_call_id)), twTexts = texts.filter(t => /^(SM|MM)[0-9a-f]{32}$/.test(t.provider_sid));
  if ((twCalls.length || twTexts.length) && !twilioConfigured(env)) throw fail('This company has calls or texts at Twilio, but Twilio is not set up on this server. Nothing was removed.', 503);
  for (const c of twCalls) {
    try {
      const recs = new Set(await twList(env, `Calls/${c.provider_call_id}/Recordings.json?PageSize=100`, 'recordings'));
      const linked = recSid(c.provider_link); if (linked) recs.add(linked);
      for (const re of recs) {
        for (const tr of await twList(env, `Recordings/${re}/Transcriptions.json?PageSize=100`, 'transcriptions')) if (await twDelete(env, `Transcriptions/${tr}.json`)) tw.transcriptions++;
        if (await twDelete(env, `Recordings/${re}.json`)) tw.recordings++;
      }
      if (await twDelete(env, `Calls/${c.provider_call_id}.json`)) tw.calls++;
    } catch (e: any) { problems.push(`call ${c.id}: ${e.message}`); }
  }
  for (const t of twTexts) {
    try {
      for (const me of await twList(env, `Messages/${t.provider_sid}/Media.json?PageSize=100`, 'media_list')) if (await twDelete(env, `Messages/${t.provider_sid}/Media/${me}.json`)) tw.media++;
      if (await twDelete(env, `Messages/${t.provider_sid}.json`)) tw.messages++;
    } catch (e: any) { problems.push(`text ${t.id}: ${e.message}`); }
  }
  if (problems.length) throw fail(`Twilio did not remove everything, so nothing in ${PRODUCT} was removed yet. Run it again; finished items count as done. ${problems.slice(0, 5).join('; ')}${problems.length > 5 ? ` and ${problems.length - 5} more` : ''}`, 502);

  // 2. Stored files: delete each one's bytes (or empty them where the storage key may not delete).
  const files = await all(db, `SELECT id, blob_key FROM files WHERE blob_key<>''`).catch(() => [] as any[]);
  const base = (env as any).BLOB_SAS_URL as string | undefined;
  let fileCount = 0;
  if (files.length && !base) throw fail(`Stored files can’t be reached on this server. Nothing in ${PRODUCT} was removed.`, 503);
  for (const f of files) {
    const [u, q] = base!.split('?'); const url = `${u.replace(/\/$/, '')}/${f.blob_key}?${q ?? ''}`;
    try {
      const r = await fetch(url, { method: 'DELETE' });
      if (!r.ok && r.status !== 404) {
        const w = await fetch(url, { method: 'PUT', headers: { 'x-ms-blob-type': 'BlockBlob', 'content-type': 'application/octet-stream' }, body: new Uint8Array(0) });
        if (!w.ok) throw new Error(`${w.status}`);
      }
      fileCount++;
    } catch (e: any) { problems.push(`file ${f.id}: ${e.message}`); }
  }
  if (problems.length) throw fail(`Storage did not remove every file, so nothing in the database was removed yet. Run it again. ${problems.slice(0, 5).join('; ')}`, 502);

  // 3. The company's people: accounts used only here go, with their sign-ins. Service Road staff and anyone in another company stay.
  const members = await all(env.DB, `SELECT u.id, u.email, u.role AS user_role, (SELECT COUNT(*) FROM memberships m2 WHERE m2.user_id=m.user_id AND m2.company_id<>m.company_id) AS others FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=?`, co.id);
  const goes = members.filter(m => Number(m.others) === 0 && m.user_role !== 'owner');
  const kept = members.filter(m => !goes.includes(m)).map(m => m.email);

  // 4. Rows in the shared tables, the company's own schema, the company. Database backups clear about 35 days later.
  const sharedRows: Record<string, number> = {};
  const count = (t: string, r: any) => { const n = Number(r?.meta?.changes ?? 0); if (n) sharedRows[t] = (sharedRows[t] ?? 0) + n; };
  const companyCols = await all(env.DB, `SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='company_id' AND table_name NOT IN ('companies')`);
  for (const { table_name } of companyCols) count(table_name, await env.DB.prepare(`DELETE FROM ${ident(table_name)} WHERE company_id=?`).bind(co.id).run());
  count('record_versions', await env.DB.prepare(`DELETE FROM record_versions WHERE tbl='dashboards' AND data LIKE ?`).bind(`%"company_id":${JSON.stringify(co.id)}%`).run().catch(() => null));
  if (goes.length) {
    const ids = goes.map(m => m.id), emails = goes.map(m => String(m.email).toLowerCase());
    // The audit log is append-only (migration 0056): what a person did stays in the log of the company it was done in.
    // This company's own log goes with its schema below.
    const userCols = await all(env.DB, `SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='user_id' AND table_name NOT IN ('audit')`);
    for (const { table_name } of userCols) for (const id of ids) count(table_name, await env.DB.prepare(`DELETE FROM ${ident(table_name)} WHERE user_id=?`).bind(id).run());
    for (const e of emails) count('login_codes', await env.DB.prepare('DELETE FROM login_codes WHERE lower(email)=?').bind(e).run());
    for (const id of ids) count('users', await env.DB.prepare('DELETE FROM users WHERE id=?').bind(id).run());
  }
  await env.dropSchema!(schema);
  await env.DB.prepare('DELETE FROM companies WHERE id=?').bind(co.id).run();

  const result: LeaveResult = { company: co.id, name: co.name, twilio: tw, otherCallsLeft: calls.length - twCalls.length, files: fileCount, sharedRows, accountsRemoved: goes.length, accountsKept: kept, schema, at: new Date().toISOString(), by };
  console.info('company removed', JSON.stringify(result));
  await platformAudit(env, 'company.left', { actor: by, subject: co.id, detail: `${goes.length} sign-ins removed, ${kept} kept, ${fileCount} files` });
  // A receipt to Service Road, from the live app only.
  const to = String(env.ADMIN_CONTACT ?? '').replace(/^mailto:/, '');
  if (opts.receipt && to && String(env.APP_URL ?? '').startsWith('https://')) {
    await sendEmail(env, [to], `Removed from ${PRODUCT}: ${co.name}`, shell('Company removed', `<p><b>${esc(co.name)}</b> (${esc(co.id)}) was removed by ${esc(by)} at ${esc(result.at)}.</p><pre style="font-size:12px;white-space:pre-wrap">${esc(JSON.stringify(result, null, 1))}</pre><p>Database backups clear about 35 days from now.</p>`), `${co.name} (${co.id}) was removed by ${by} at ${result.at}.\n${JSON.stringify(result, null, 1)}`).catch(e => console.error('leave receipt', e));
  }
  return result;
}

// ---------------- keeping the 30-day promise ----------------
// The published promise is deletion within 30 days of leaving. Staff record the day a company leaves (from its email or
// call); the company row carries it in settings.leaving until the removal above takes the row away. A daily job tells
// Service Road when a removal is a week from due or late, so the promise doesn't rest on memory.
export const DELETE_WITHIN_DAYS = 30;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000);
const parse = (s: string) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };
const edmontonToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export type Leaving = { id: string; name: string; on: string; by: string; delete_by: string; days_left: number; closed: boolean };

/** Companies marked as leaving, soonest removal first. */
export async function leavingList(env: Env, today = edmontonToday()): Promise<Leaving[]> {
  const rows = await all(env.DB, `SELECT id, name, settings FROM companies WHERE settings LIKE '%"leaving"%'`);
  return rows.map(r => ({ r, s: parse(r.settings) })).map(({ r, s }) => ({ r, l: s.leaving, closed: !!s.closed })).filter(x => x.l && DAY.test(String(x.l.on)))
    .map(({ r, l, closed }) => { const delete_by = addDays(l.on, DELETE_WITHIN_DAYS); return { id: r.id, name: r.name, on: l.on, by: String(l.by ?? ''), delete_by, days_left: daysBetween(today, delete_by), closed }; })
    .sort((a, b) => a.delete_by.localeCompare(b.delete_by));
}

/** Record (or clear, with on = null) the day a company left. Only companies the removal tool can remove. */
export async function markLeaving(env: Env, companyId: string, on: string | null, by: string) {
  const co = await companyRow(env, companyId);
  const blockers = leaveBlockers(env, co);
  if (on !== null && blockers.length) throw fail(blockers.join(' '));
  const s = parse(co.settings);
  if (on === null) { delete s.leaving; delete s.closed; }   // clearing it also opens a workspace its owner deleted
  else {
    const today = edmontonToday();
    if (!DAY.test(on) || Number.isNaN(Date.parse(on + 'T00:00:00Z'))) throw fail('Pick the day they left.');
    if (daysBetween(today, on) > 0) throw fail('Pick the day they told you, today or earlier. Mark it again if they leave later.');
    if (daysBetween(on, today) > 365) throw fail('That is more than a year ago. Check the day they left.');
    s.leaving = { on, by: String(by).slice(0, 120), marked_at: new Date().toISOString() };
  }
  await env.DB.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify(s), co.id).run();
  await platformAudit(env, on ? 'company.leaving' : 'company.leaving.cleared', { actor: by, subject: co.id, detail: on ? `left ${on}, delete by ${addDays(on, DELETE_WITHIN_DAYS)}` : '' });
  return on ? (await leavingList(env)).find(x => x.id === co.id) ?? null : null;
}

/** The owner deletes their own workspace (Settings, Plan and workspace; Rylee 2026-12-19). It closes at once: the plan is
 *  cancelled, nobody can open it, its pages and booking links stop, scheduled work stops, and invites lapse. Its records and
 *  files are removed for good by the removal above within the 30-day promise (the daily reminder below keeps that), and
 *  until then Service Road can bring it back (clear the leaving day on Plans admin). Owner only, name typed exactly. */
export async function ownerDeletes(env: Env, companyId: string, confirmName: string, by: string) {
  const co = await companyRow(env, companyId);
  const blockers = leaveBlockers(env, co); if (blockers.length) throw fail(blockers.join(' '), 409);
  if (String(confirmName ?? '').trim() !== co.name) throw fail(`Type the workspace's name exactly as it is (${co.name}) to delete it.`);
  await stopBilling(env, companyId);   // if Stripe can't be told, nothing else happens
  const s = parse(co.settings);
  if (s.closed) throw fail('This workspace is already deleted.', 409);
  const on = edmontonToday();
  s.closed = { at: new Date().toISOString(), by: String(by).slice(0, 120) };
  s.leaving = { on, by: `${String(by).slice(0, 100)} (owner, in Settings)`, marked_at: s.closed.at };
  await env.DB.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify(s), co.id).run();
  await env.DB.prepare('DELETE FROM company_invites WHERE company_id=?').bind(co.id).run().catch(() => null);
  await env.DB.prepare("UPDATE company_ai SET provider='', key_sealed='', key_end='', sizes='', problem='' WHERE company_id=?").bind(co.id).run().catch(() => null);   // their AI key goes the same minute
  await endGrants(env, { company: co.id }, 'The workspace was deleted by its owner');   // bringing it back doesn't bring these back
  await platformAudit(env, 'company.leaving', { actor: by, subject: co.id, detail: `deleted by its owner in Settings; delete by ${addDays(on, DELETE_WITHIN_DAYS)}` });
  const to = String(env.ADMIN_CONTACT ?? '').replace(/^mailto:/, '');
  if (to && String(env.APP_URL ?? '').startsWith('https://')) {
    await sendEmail(env, [to], `Workspace deleted by its owner: ${co.name}`, shell('Workspace deleted', `<p><b>${esc(co.name)}</b> (${esc(co.id)}) was deleted by its owner, ${esc(by)}, at ${esc(s.closed.at)}. Nobody can open it now.</p><p>Remove its records and files by ${esc(addDays(on, DELETE_WITHIN_DAYS))}: <a href="${esc(env.APP_URL)}/explore/admin#leave">Plans admin, A company leaves</a>. To bring it back instead, clear its leaving day there.</p>`), `${co.name} (${co.id}) was deleted by its owner ${by} at ${s.closed.at}. Remove it by ${addDays(on, DELETE_WITHIN_DAYS)} or clear its leaving day to bring it back: ${env.APP_URL}/explore/admin#leave`).catch(e => console.error('owner delete notice', e));
  }
  return { ok: true, delete_by: addDays(on, DELETE_WITHIN_DAYS) };
}

/** Daily: tell Service Road about removals due within a week or overdue. Live app only; returns what it found. */
export async function leavingReminder(env: Env) {
  const due = (await leavingList(env)).filter(x => x.days_left <= 7);
  if (!due.length) return { due: 0, sent: false };
  const to = String(env.ADMIN_CONTACT ?? '').replace(/^mailto:/, '');
  const line = (x: Leaving) => x.days_left < 0 ? `${x.name}: ${-x.days_left} day${x.days_left === -1 ? '' : 's'} past the promise (left ${x.on}, delete by ${x.delete_by})`
    : `${x.name}: delete by ${x.delete_by}, ${x.days_left === 0 ? 'today' : `${x.days_left} day${x.days_left === 1 ? '' : 's'} left`} (left ${x.on})`;
  console.log('leaving', JSON.stringify(due.map(line)));
  if (!to || !String(env.APP_URL ?? '').startsWith('https://')) return { due: due.length, sent: false };
  const late = due.some(x => x.days_left < 0);
  await sendEmail(env, [to], late ? 'A company removal is past the 30-day promise' : 'A company removal is due this week',
    shell('Company removal due', `<p>We promise to delete a company's data within ${DELETE_WITHIN_DAYS} days of it leaving.</p><ul>${due.map(x => `<li>${esc(line(x))}</li>`).join('')}</ul><p>Offer an export first if they want a copy, then remove it in ${PRODUCT}: <a href="${esc(env.APP_URL)}/explore/admin#leave">Plans admin, A company leaves</a>.</p>`),
    `We promise to delete a company's data within ${DELETE_WITHIN_DAYS} days of it leaving.\n\n${due.map(line).join('\n')}\n\nRemove it in ${PRODUCT}: ${env.APP_URL}/explore/admin#leave`);
  return { due: due.length, sent: true };
}
