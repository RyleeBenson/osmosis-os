// Ops on a person's own computer, through the Mac and Windows app. The AI runs here; the computer only carries out one step at a time and answers. Three layers, in order:
//   1. the owner's limit for this person (computer_rules), read fresh and enforced here before a step is ever handed out;
//   2. what the person opened on the computer (folders or the whole computer, and a level), kept and enforced on the computer;
//   3. the person's own Allow or Deny, asked by the app and never by this page.
// The device route (/api/computer) has no sign-in: a key the app made is the sign-in, and only its fingerprint is kept.
import { moneyIs } from './currency-scope';
import { Hono, type Context } from 'hono';
import type { Env, User } from '../env';
import { ROLES, isClosed, type Role, type Tenant } from './tenant';
import { isGuest } from '../guest';
import { isSandboxUser } from '../sandbox';
import { companyDb } from '../db/companies';
import { seal, open } from '../connectors/mailbox';
import { logComputer } from './audit';
import { holdOwnTier } from './seats';
import { work, type Task } from './computeragent';
import { PRODUCT } from '../brand.ts';
import { localReport, useLocal } from './outside';

type Ctx = { Bindings: Env; Variables: any };
export type Level = 'off' | 'look' | 'change' | 'full';
export interface Limit { level: Level; whole: boolean; skip: boolean }
export const RANK: Record<Level, number> = { off: 0, look: 1, change: 2, full: 3 };
/** What each step needs. The computer checks the same thing again for itself. */
export const NEEDS: Record<string, Level> = { places: 'look', list: 'look', find: 'look', read: 'look', write: 'change', edit: 'change', folder: 'change', copy: 'change', move: 'change', delete: 'full', run: 'full', mcp: 'look' };

const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const now = () => new Date().toISOString(), ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const J = (s: unknown, d: any) => { try { return JSON.parse(String(s ?? '')) ?? d; } catch { return d; } };
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
/** The app asks for work every few seconds, so a longer silence means it is closed or asleep. */
const HERE_MS = 45_000;
const STALE_MS = 4 * 60_000;
const KEEP_DAYS = 30;

/** An owner may open everything on their own computer. Anyone else can look until the owner says more (or less). */
export async function limitFor(env: Env, company: string, user: string, role: Role | string): Promise<Limit> {
  if (role === 'owner') return { level: 'full', whole: true, skip: true };
  if (role === 'customer') return { level: 'off', whole: false, skip: false };
  const r = (await env.DB.prepare("SELECT kind, level, whole, skip FROM computer_rules WHERE company_id=? AND ((kind='person' AND who=?) OR (kind='role' AND who=?)) ORDER BY kind LIMIT 1").bind(company, user, role).all<any>()).results[0];   // 'person' sorts before 'role'
  return r ? { level: r.level in RANK ? r.level : 'off', whole: !!Number(r.whole), skip: !!Number(r.skip) } : { level: 'look', whole: false, skip: false };
}

const me = (c: Context<Ctx>) => {
  const t = c.get('tenant') as Tenant, u = c.get('user') as User;
  if (isGuest(u) || isSandboxUser(u)) throw fail('Computer access is for your own workspace, not the demo.', 403);
  if (t.viewing) throw fail('You are looking at this as someone else. Go back to yourself first.', 403);
  if (t.role === 'customer') throw fail('Not available for this sign-in.', 403);
  return { t, u };
};
const owner = (c: Context<Ctx>) => { const x = me(c); if (x.t.role !== 'owner') throw fail('Only an owner can change this.', 403); return x; };
const shown = (x: any) => ({ id: x.id, name: x.name, os: x.os, version: x.version, who: x.who, here: x.seen_at > ago(HERE_MS), seen_at: x.seen_at || null, created_at: x.created_at });
const background = (c: Context<Ctx>, p: Promise<unknown>) => { const q = p.catch(e => console.error('computer', e)); try { c.executionCtx.waitUntil(q); } catch { /* Node: it runs on its own */ } };
const sweep = (env: Env, company: string) => env.DB.prepare(`UPDATE computer_tasks SET status='stopped', why='${PRODUCT} restarted while it was working. Anything it finished stays done.' WHERE company_id=? AND status='running' AND updated_at < ?`).bind(company, ago(STALE_MS)).run();
/** Every 15 minutes, for every company, so what the app promises holds in a quiet one too: requests and answers go after
 *  KEEP_DAYS, and anything a cut-off task left in the queue is emptied at once and gone a day later. */
export async function tidyComputers(env: Env) {
  await env.DB.prepare(`UPDATE computer_tasks SET status='stopped', why='${PRODUCT} restarted while it was working. Anything it finished stays done.' WHERE status='running' AND updated_at < ?`).bind(ago(STALE_MS)).run();
  // A step for a tool on the computer (local MCP) belongs to no task: it is given ten minutes before it is emptied.
  await env.DB.prepare("UPDATE computer_calls SET call='', result='' WHERE (call<>'' OR result<>'') AND task_id NOT IN (SELECT id FROM computer_tasks WHERE status='running') AND NOT (tool='mcp' AND created_at > ?)").bind(ago(600_000)).run();
  await env.DB.prepare('DELETE FROM computer_calls WHERE created_at < ?').bind(ago(86_400_000)).run();
  return (await env.DB.prepare('DELETE FROM computer_tasks WHERE created_at < ? RETURNING id').bind(ago(KEEP_DAYS * 86_400_000)).all<any>()).results.length;
}
/** Close whatever is waiting on a computer, and empty what those rows held. */
const drop = (env: Env, where: 'task_id' | 'computer_id', id: string) => env.DB.prepare(`UPDATE computer_calls SET status='dropped', call='', result='', updated_at=? WHERE ${where}=? AND status IN ('waiting','taken')`).bind(now(), id).run();

export const computers = new Hono<Ctx>();

computers.get('/', async c => {
  const { t, u } = me(c), mine = t.role !== 'owner'; await sweep(c.env, t.company.id);
  const list = (await c.env.DB.prepare(`SELECT * FROM computers WHERE company_id=? AND removed_at=''${mine ? ' AND user_id=?' : ''} ORDER BY created_at`).bind(...(mine ? [t.company.id, u.id] : [t.company.id])).all<any>()).results;
  const limit = await limitFor(c.env, t.company.id, u.id, t.role);
  const out: any = { limit, computers: list.map(x => ({ ...shown(x), mine: x.user_id === u.id })) };
  if (!mine) {
    const rules = (await c.env.DB.prepare('SELECT kind, who, level, whole, skip FROM computer_rules WHERE company_id=?').bind(t.company.id).all<any>()).results;
    out.rules = rules.map(r => ({ kind: r.kind, who: r.who, level: r.level, whole: !!Number(r.whole), skip: !!Number(r.skip) }));
    out.people = (await c.env.DB.prepare("SELECT u.id, u.name, u.email, m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.role NOT IN ('owner','customer') ORDER BY u.name").bind(t.company.id).all<any>()).results.map(p => ({ id: p.id, name: p.name || p.email, role: p.role }));
    out.roles = ROLES.filter(r => r !== 'owner' && r !== 'customer');
  }
  return c.json(out);
});

/** The app made a key and kept it; this page only ever sees the fingerprint. */
computers.post('/link', async c => {
  const { t, u } = me(c), b = await c.req.json<any>().catch(() => ({}));
  if ((await limitFor(c.env, t.company.id, u.id, t.role)).level === 'off') throw fail('An owner has turned computer access off for you.', 403);
  const hash = String(b.key_hash ?? ''), name = String(b.name ?? '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 80) || 'Computer', os = b.os === 'windows' ? 'windows' : 'mac';
  if (!/^[0-9a-f]{64}$/.test(hash)) throw fail('This computer did not send its key. Update the app, then try again.');
  const had = await c.env.DB.prepare('SELECT id FROM computers WHERE key_hash=?').bind(hash).first(); if (had) throw fail('That key is already in use. Try again.', 409);
  const id = crypto.randomUUID();
  await c.env.DB.prepare('INSERT INTO computers (id, company_id, user_id, who, name, os, version, key_hash, created_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(id, t.company.id, u.id, t.actor, name, os, String(b.version ?? '').slice(0, 20), hash, now()).run();
  c.set('auditNote', `Linked the computer ${name}`);
  return c.json({ id, name });
});

computers.delete('/:id', async c => {
  const { t, u } = me(c), x = await c.env.DB.prepare("SELECT * FROM computers WHERE id=? AND company_id=? AND removed_at=''").bind(c.req.param('id'), t.company.id).first<any>();
  if (!x || (x.user_id !== u.id && t.role !== 'owner')) throw fail('No such computer.', 404);
  await c.env.DB.prepare('UPDATE computers SET removed_at=? WHERE id=?').bind(now(), x.id).run();
  await c.env.DB.prepare("UPDATE computer_tasks SET status='stopped', why='That computer was taken off.', updated_at=? WHERE computer_id=? AND status='running'").bind(now(), x.id).run();
  await drop(c.env, 'computer_id', x.id);
  c.set('auditNote', `Took ${x.who}'s computer ${x.name} off`);
  return c.json({ ok: true });
});

/** The most a role, or one person, may allow. Leave `level` out to go back to the standard. */
computers.put('/rules', async c => {
  const { t } = owner(c), b = await c.req.json<any>().catch(() => ({})), kind = b.kind === 'person' ? 'person' : b.kind === 'role' ? 'role' : '', who = String(b.who ?? '');
  if (!kind) throw fail('Say whether this is for a role or a person.');
  let label = who;
  if (kind === 'role') { if (!ROLES.includes(who as Role) || who === 'owner' || who === 'customer') throw fail('Pick one of your staff roles.'); }
  else {
    const p = await c.env.DB.prepare('SELECT u.name, u.email, m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.user_id=?').bind(t.company.id, who).first<any>();
    if (!p || p.role === 'owner' || p.role === 'customer') throw fail('Pick someone on your staff. Owners can always open everything on their own computer.', 404); label = p.name || p.email;
  }
  if (b.level == null) { await c.env.DB.prepare('DELETE FROM computer_rules WHERE company_id=? AND kind=? AND who=?').bind(t.company.id, kind, who).run(); c.set('auditNote', `Computer access for ${label}: back to the standard`); return c.json({ ok: true }); }
  if (typeof b.level !== 'string' || !Object.hasOwn(RANK, b.level)) throw fail('Pick Off, Look only, Look and change, or Full access.');
  const off = b.level === 'off', whole = b.whole === true && !off, skip = b.skip === true && RANK[b.level as Level] >= 2;
  await c.env.DB.prepare(`INSERT INTO computer_rules (company_id, kind, who, level, whole, skip, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT (company_id, kind, who) DO UPDATE SET level=excluded.level, whole=excluded.whole, skip=excluded.skip, updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
    .bind(t.company.id, kind, who, b.level, whole ? 1 : 0, skip ? 1 : 0, t.actor, now()).run();
  c.set('auditNote', `Computer access for ${label}: ${b.level}${whole ? ', whole computer' : ''}${skip ? ', may run without asking' : ''}`);
  return c.json({ ok: true, level: b.level, whole, skip });
});

// ---------------- one thing asked of a computer ----------------
const view = (x: any) => ({ id: x.id, ask: x.ask, status: x.status, why: x.why, steps: J(x.steps, []), answer: x.answer, computer: x.computer_id, created_at: x.created_at });
const mineOnly = async (c: Context<Ctx>) => {
  const { t, u } = me(c), x = await c.env.DB.prepare('SELECT * FROM computer_tasks WHERE id=? AND company_id=? AND user_id=?').bind(c.req.param('id'), t.company.id, u.id).first<any>();
  if (!x) throw fail('Not found.', 404); return x;
};
computers.post('/tasks', async c => {
  const { t, u } = me(c), b = await c.req.json<any>().catch(() => ({})), ask = String(b.ask ?? '').trim();
  if (!ask) throw fail('Say what to do on the computer.');
  if (ask.length > 60_000) throw fail('That is too long for one request.', 413);
  const limit = await limitFor(c.env, t.company.id, u.id, t.role); if (limit.level === 'off') throw fail('An owner has turned computer access off for you.', 403);
  // Only ever the asker's own computer: an owner sees that others are linked, and can take them off, but can't work on them.
  const list = (await c.env.DB.prepare("SELECT * FROM computers WHERE company_id=? AND user_id=? AND removed_at='' ORDER BY seen_at DESC").bind(t.company.id, u.id).all<any>()).results;
  const pc = b.computer ? list.find(x => x.id === b.computer) : list[0];
  if (!pc) throw fail(b.computer ? 'That computer is not linked.' : `No computer is linked yet. Open the ${PRODUCT} app on it and link it there.`, 409);
  if (!(pc.seen_at > ago(HERE_MS))) throw fail(`${pc.name} isn't answering. Open the ${PRODUCT} app on it, then try again.`, 409);
  await sweep(c.env, t.company.id);
  await c.env.DB.prepare('DELETE FROM computer_tasks WHERE company_id=? AND created_at < ?').bind(t.company.id, ago(KEEP_DAYS * 86_400_000)).run();
  await c.env.DB.prepare('DELETE FROM computer_calls WHERE company_id=? AND created_at < ?').bind(t.company.id, ago(86_400_000)).run();
  const id = crypto.randomUUID(), at = now();
  const made = await c.env.DB.prepare("INSERT INTO computer_tasks (id, company_id, computer_id, user_id, ask, status, created_at, updated_at) VALUES (?,?,?,?,?,'running',?,?) ON CONFLICT DO NOTHING RETURNING id").bind(id, t.company.id, pc.id, u.id, ask, at, at).first();
  if (!made) throw fail(`${pc.name} is already working on something. Wait for it, or stop it first.`, 409);
  let held; try { held = await holdOwnTier(c, b.model); } catch (e) { await c.env.DB.prepare('DELETE FROM computer_tasks WHERE id=?').bind(id).run(); throw e; }
  const task: Task = { id, company: t.company.id, companyName: t.company.name, computer: pc.id, name: pc.name, os: pc.os, user: u.id, ask, timezone: t.company.timezone };
  background(c, work(c.env, task, held));
  c.set('auditNote', `Asked ${pc.name}: ${ask.replace(/\s+/g, ' ').slice(0, 200)}`);
  return c.json(view(await c.env.DB.prepare('SELECT * FROM computer_tasks WHERE id=?').bind(id).first()));
});
computers.get('/tasks/:id', async c => { await sweep(c.env, c.get('tenant').company.id); return c.json(view(await mineOnly(c))); });
computers.post('/tasks/:id/stop', async c => {
  const x = await mineOnly(c);
  await c.env.DB.prepare("UPDATE computer_tasks SET status='stopped', why='You stopped it. Anything it finished stays done, and what it was in the middle of may be half done.', updated_at=? WHERE id=? AND status='running'").bind(now(), x.id).run();
  await drop(c.env, 'task_id', x.id);
  c.set('auditNote', 'Stopped the work on their computer');
  return c.json({ ok: true });
});

// ---------------- the computer's side: /api/computer ----------------
export const device = new Hono<Ctx>();
device.onError((e: any, c) => { if (!e.status) console.error('computer route', e); return c.json({ error: e.status ? e.message : 'Something went wrong. Try again.' }, e.status ?? 500); });
interface Dev { row: any; limit: Limit; role: Role; db: D1Database }
/** The key, then everything that could have changed since: taken off, left the company, workspace closed. */
async function dev(c: Context<Ctx>): Promise<Dev> {
  const key = /^Bearer (srk_[A-Za-z0-9_-]{43})$/.exec(c.req.header('authorization') ?? '')?.[1];
  const gone = () => fail('This computer is no longer linked. Link it again from the app.', 401);
  if (!key) throw gone();
  const row = await c.env.DB.prepare(`SELECT p.*, m.role, co.settings, co.db_binding FROM computers p JOIN memberships m ON m.user_id=p.user_id AND m.company_id=p.company_id JOIN companies co ON co.id=p.company_id WHERE p.key_hash=? AND p.removed_at=''`).bind(await sha(key)).first<any>();
  if (!row || isClosed(row.settings)) throw gone();
  const db = companyDb(c.env, row.db_binding); if (!db) throw fail('That workspace is not available right now.', 503);
  moneyIs(row.settings);
  return { row, role: row.role, db, limit: await limitFor(c.env, row.company_id, row.user_id, row.role) };
}
/** What the app calls Limits: null means nothing may be opened. */
const wire = (l: Limit) => ({ level: l.level === 'off' ? null : l.level, whole: l.whole, may_skip: l.skip });
const ANSWERS: Record<string, string> = { looked: 'looked', once: 'allowed once', always: 'allowed by an "always" answer', skip: 'ran without asking', denied: 'denied', refused: 'refused by the app' };
const note = (d: Dev, summary: string, status = 200) => logComputer(d.db, { id: d.row.user_id, name: d.row.who, role: d.role }, d.row.id, `${d.row.name}: ${summary}`, status);

device.get('/me', async c => { const d = await dev(c); return c.json({ id: d.row.id, name: d.row.name, who: d.row.who, limits: wire(d.limit) }); });

/** Wait up to 20 seconds for something to do. The limits come back every time, so a change by the owner lands at once. */
device.post('/next', async c => {
  const d = await dev(c), until = Date.now() + Math.min(20, Math.max(0, Number(c.req.query('wait') ?? 20) || 0)) * 1000;
  await c.env.DB.prepare('UPDATE computers SET seen_at=? WHERE id=?').bind(now(), d.row.id).run();
  for (let turn = 1; ; turn++) {
    // One statement takes it, so two askers never get the same step.
    const x = await c.env.DB.prepare(`UPDATE computer_calls SET status='taken', updated_at=? WHERE id=(SELECT id FROM computer_calls WHERE computer_id=? AND status='waiting' ORDER BY created_at LIMIT 1) AND status='waiting' RETURNING id, task_id, tool, call`).bind(now(), d.row.id).first<any>();
    if (x) {
      const fresh = await dev(c), call = J(await open(c.env, x.call), null);
      if (call && RANK[fresh.limit.level] >= RANK[NEEDS[x.tool] ?? 'full']) return c.json({ limits: wire(fresh.limit), id: x.id, task: x.task_id, call });
      await c.env.DB.prepare("UPDATE computer_calls SET status='refused', call='', result=?, updated_at=? WHERE id=?").bind(await seal(c.env, JSON.stringify({ error: 'The owner does not allow that.' })), now(), x.id).run(); continue;
    }
    // The owner's change, or taking this computer off, ends the wait within two seconds.
    const end = Date.now() >= until || !!c.req.raw.signal?.aborted;
    if (end || turn % 4 === 0) { const limit = (await dev(c)).limit; if (end || JSON.stringify(limit) !== JSON.stringify(d.limit)) return c.json({ limits: wire(limit) }); }
    await new Promise(r => setTimeout(r, 500));
  }
});

/** The person is reading the question: is the task it belongs to still on? */
device.get('/calls/:id', async c => { const d = await dev(c), x = await c.env.DB.prepare('SELECT status FROM computer_calls WHERE id=? AND computer_id=?').bind(c.req.param('id'), d.row.id).first<any>(); await c.env.DB.prepare('UPDATE computers SET seen_at=? WHERE id=?').bind(now(), d.row.id).run(); return c.json({ wanted: x?.status === 'taken' }); });

device.post('/calls/:id', async c => {
  const d = await dev(c), b = await c.req.json<any>().catch(() => null), x = await c.env.DB.prepare('SELECT id, tool, status FROM computer_calls WHERE id=? AND computer_id=?').bind(c.req.param('id'), d.row.id).first<any>();
  if (!x || !b) throw fail('Not found.', 404);
  // Logged first and whatever happened to the task since: it was done on the computer.
  const ans = Object.hasOwn(ANSWERS, b.answer) ? b.answer as string : 'refused', did = b.ok === true;
  if (x.tool !== 'places') await note(d, `${String(b.title || x.tool).replace(/\s+/g, ' ').slice(0, 260)} (${ANSWERS[ans]}${did || ans === 'denied' || ans === 'refused' ? '' : ', did not work'})`, did ? 200 : 403);
  const took = await c.env.DB.prepare("UPDATE computer_calls SET status=?, call='', result=?, updated_at=? WHERE id=? AND status='taken' RETURNING id").bind(did ? 'done' : 'refused', await seal(c.env, JSON.stringify(did ? { ok: b.result ?? {}, title: b.title } : { error: String(b.error ?? 'It did not work.').slice(0, 1000), denied: ans === 'denied', title: b.title })), now(), x.id).first();
  return c.json({ ok: true, late: !took });
});

/** Things the person did in the app itself: opened a folder, took one off, turned asking off. */
device.post('/log', async c => {
  const d = await dev(c), b = await c.req.json<any>().catch(() => ({})), s = String(b.what ?? '').replace(/\s+/g, ' ').trim().slice(0, 400); if (!s) throw fail('Nothing to log.');
  await note(d, s); return c.json({ ok: true });
});
/** The tool servers the person turned on in the app (local MCP): name and what each lists, never the command or its settings. */
device.post('/local', async c => {
  const d = await dev(c); if (d.limit.level === 'off') throw fail('Computer access is off for you, so tools on this computer can’t be offered.', 403);
  const r = await localReport(c.env, { company: d.row.company_id, computer: d.row.id, name: d.row.name, who: d.row.who, db: d.db }, await c.req.json<any>().catch(() => null));
  return c.json(r);
});
/** Unlinked on the computer itself. */
device.delete('/me', async c => { const d = await dev(c); await note(d, 'unlinked from the app'); await c.env.DB.prepare('UPDATE computers SET removed_at=? WHERE id=?').bind(now(), d.row.id).run(); await c.env.DB.prepare("UPDATE computer_tasks SET status='stopped', why='That computer was unlinked.', updated_at=? WHERE computer_id=? AND status='running'").bind(now(), d.row.id).run(); await drop(c.env, 'computer_id', d.row.id); return c.json({ ok: true }); });

/** For Ask: the asker's own linked computer that is open right now, or how to get there. */
export async function myComputer(env: Env, company: string, user: string, role: string) {
  const limit = await limitFor(env, company, user, role); if (limit.level === 'off') return null;
  const x = await env.DB.prepare("SELECT id, name, seen_at FROM computers WHERE company_id=? AND user_id=? AND removed_at='' ORDER BY seen_at DESC LIMIT 1").bind(company, user).first<any>();
  return x ? { id: x.id as string, name: x.name as string, here: x.seen_at > ago(HERE_MS), level: limit.level } : null;
}

/** For a linked tool on this computer: who it belongs to, how far the owner lets them go on it, and whether the app is open. */
export async function localHere(env: Env, company: string, computer: string) {
  const x = await env.DB.prepare("SELECT p.user_id, p.name, p.who, p.seen_at, m.role FROM computers p JOIN memberships m ON m.user_id=p.user_id AND m.company_id=p.company_id WHERE p.id=? AND p.company_id=? AND p.removed_at=''").bind(computer, company).first<any>();
  if (!x) return null;
  const limit = await limitFor(env, company, x.user_id, x.role);
  return { user: String(x.user_id), name: String(x.name), who: String(x.who ?? ''), here: x.seen_at > ago(HERE_MS), level: limit.level };
}
/** One step for a tool server on the computer: put it out, wait for the app to carry it out (the person may be asked first), and
 *  empty the row. `taken` says the app picked it up, so a change may have gone through. */
export async function localCall(env: Env, at: { company: string; computer: string; ref: string }, payload: Record<string, unknown>, ms: number): Promise<{ ok?: any; error?: string; denied?: boolean; gone?: boolean; taken?: boolean }> {
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO computer_calls (id, task_id, company_id, computer_id, tool, call, status, created_at, updated_at) VALUES (?,?,?,?,'mcp',?,'waiting',?,?)").bind(id, at.ref, at.company, at.computer, await seal(env, JSON.stringify({ tool: 'mcp', ...payload })), now(), now()).run();
  const start = Date.now();
  for (;;) {
    await new Promise(r => setTimeout(r, 300));
    const x = await env.DB.prepare('SELECT status, result FROM computer_calls WHERE id=?').bind(id).first<any>();
    if (!x || x.status === 'dropped') return { gone: true, error: 'The computer stopped answering.' };
    if (x.status === 'done' || x.status === 'refused') { await env.DB.prepare("UPDATE computer_calls SET result='' WHERE id=?").bind(id).run(); return x.result ? JSON.parse(await open(env, x.result)) : { error: 'The owner does not allow that.' }; }
    const waited = Date.now() - start;
    if (waited > (x.status === 'waiting' ? 30_000 : ms)) {
      const dropped = await env.DB.prepare("UPDATE computer_calls SET status='dropped', call='', updated_at=? WHERE id=? AND status IN ('waiting','taken') RETURNING id").bind(now(), id).first();
      if (!dropped) continue;   // it was answered in the same moment
      return x.status === 'waiting' ? { gone: true, error: `The computer stopped answering. The ${PRODUCT} app may be closed or the computer asleep.` } : { gone: true, taken: true, error: 'Nobody answered on the computer in time, so it may not have been done. Look there before trying again.' };
    }
  }
}

useLocal({ localHere, localCall });
