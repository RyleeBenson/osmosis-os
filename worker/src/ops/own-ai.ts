// People using their own AI (Claude, ChatGPT and others) with their workspace. The AI signs in as the
// person through worker/src/mcp.ts; this file is who may do that, how far, and the record of what was asked.
//
//  - Off until an owner turns it on. The owner picks the most each role may allow: off, look, change or full.
//    Each person picks their own level inside that.
//  - It is checked on every request, never remembered: still on the team, the company's switch, their role now, its level now.
//  - The AI sees what that person sees and nothing more. Every lookup goes through the person's own role and AI access.
//  - A change is only ever prepared. The person presses Allow here, signed in; the AI is given no way to press it.
//  - Our own AI is not used, so it takes nothing from anyone's plan or building credits.
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Env, User } from '../env';
import { need, type Tenant } from './tenant';
import { ACCESS, isAccess, type Access } from './access';
import { logEvent } from './timeline';
import { platformAudit } from '../platform-audit';
import { endGrants } from '../own-ai-end';
import { isGuest } from '../guest';
import { sha256 } from '../auth';
import { isSandbox } from '../sandbox-scope';
import { AGENT, PRODUCT } from '../brand.ts';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const ownAi = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nowIso = () => new Date().toISOString();
ownAi.onError((e: any, c) => { if (!e.status) throw e; return c.json({ error: e.message }, e.status); });

/** Change the words the owner agrees to (web/src/pages/OwnAi.tsx NOTICE), change this too: it goes off until they agree again. */
export const OWN_AI_VERSION = 'own-ai-2026-12-29';
/** Apps recognised by the address they prove they own. Anything else needs the owner's "other AI apps" switch. */
export const KNOWN_APPS: Record<string, string> = { 'claude.ai': 'Claude', 'chatgpt.com': 'ChatGPT' };
/** Staff roles an owner can open it to. A customer sign-in never gets it: what they see is the company's to decide, not theirs. */
export const OWN_AI_ROLES = ['dispatcher', 'office', 'sales', 'manager', 'supervisor', 'field'] as const;
export type Reach = Access | 'off';
const RANK: Record<Reach, number> = { off: -1, look: 0, change: 1, full: 2 };
export const within = (a: Reach, b: Reach): Reach => RANK[a] <= RANK[b] ? a : b;
export const covers = (have: Reach, needs: Access) => RANK[have] >= RANK[needs];
export const LEVEL_WORDS: Record<Access, { label: string; says: string }> = {
  look: { label: ACCESS.look.label, says: 'It can look things up. It can’t prepare any change.' },
  change: { label: ACCESS.change.label, says: 'It can also prepare things to add or change. Each one waits until you read it and press Allow here.' },
  full: { label: ACCESS.full.label, says: 'It can also prepare removals, cancellations, draft invoices and purchase orders. Each one waits for your Allow here.' },
};

/** Which companies this is open to at all: OWN_AI_COMPANIES, 'all' or company ids. Left out, nobody: it isn't offered before it has
 *  worked with the real Claude. Taking a company out stops its connections at once and keeps what its owner picked. */
export const openTo = (env: Env, company: string) => { const on = String(env.OWN_AI_COMPANIES ?? '').split(',').map(x => x.trim()); return on.includes('all') || on.includes(company); };
export const NOT_OPEN = `Using ${PRODUCT} in your own AI isn’t open for this company yet.`;

export interface OwnAiSettings {
  on: boolean;
  levels: Record<string, Reach>;
  any: boolean;
  agreed: string;
  by: string;
  at: string;
  autoLowRisk: boolean;
  outsideEnabled: boolean;
  filesEnabled: boolean;
  builderEnabled: boolean;
  batchLimit: number;
}
export async function settingsOf(env: Env, company: string): Promise<OwnAiSettings> {
  const r = await env.DB.prepare('SELECT * FROM own_ai_settings WHERE company_id=?').bind(company).first<any>();
  let l: any = {}; try { l = JSON.parse(r?.levels || '{}'); } catch { /* everyone but the owner off */ }
  const levels: Record<string, Reach> = { owner: isAccess(l.owner) ? l.owner : 'full' };
  for (const x of OWN_AI_ROLES) levels[x] = isAccess(l[x]) ? l[x] : 'off';
  return {
    on: openTo(env, company) && !!Number(r?.is_on ?? 0) && r?.agreed === OWN_AI_VERSION,
    levels,
    any: !!Number(r?.any_app ?? 0),
    agreed: r?.agreed ?? '',
    by: r?.updated_by ?? '',
    at: r?.updated_at ?? '',
    autoLowRisk: !!Number(r?.auto_low_risk ?? 0),
    outsideEnabled: !!Number(r?.outside_enabled ?? 0),
    filesEnabled: r?.files_enabled === undefined || r?.files_enabled === null ? true : !!Number(r.files_enabled),
    builderEnabled: r?.builder_enabled === undefined || r?.builder_enabled === null ? true : !!Number(r.builder_enabled),
    batchLimit: Math.max(1, Math.min(200, Number(r?.batch_limit ?? 50) || 50)),
  };
}
/** The most this role may allow its own AI in this company, right now. */
export const mostFor = (s: OwnAiSettings, role: string): Reach => s.on ? s.levels[role] ?? 'off' : 'off';
export const appAllowed = (s: OwnAiSettings, host: string) => s.any || Object.hasOwn(KNOWN_APPS, host);

export interface Grant { id: string; company_id: string; user_id: string; client_id: string; client_name: string; client_host: string; level: Access; created_at: string; last_used_at: string; ended_at: string; ended_why: string; auto_low_risk?: number; scopes?: string }
export async function saveSettings(
  env: Env,
  t: Tenant,
  u: User,
  v: { on: boolean; levels: Record<string, Reach>; any: boolean; autoLowRisk?: boolean; outsideEnabled?: boolean; filesEnabled?: boolean; builderEnabled?: boolean; batchLimit?: number },
) {
  const auto = v.autoLowRisk ? 1 : 0;
  const out = v.outsideEnabled ? 1 : 0;
  const files = v.filesEnabled === false ? 0 : 1;
  const bld = v.builderEnabled === false ? 0 : 1;
  const limit = Math.max(1, Math.min(200, Math.round(Number(v.batchLimit ?? 50) || 50)));
  await env.DB.prepare(`INSERT INTO own_ai_settings (company_id,is_on,levels,any_app,agreed,updated_by,updated_at,auto_low_risk,outside_enabled,files_enabled,builder_enabled,batch_limit) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (company_id) DO UPDATE SET is_on=excluded.is_on, levels=excluded.levels, any_app=excluded.any_app, agreed=excluded.agreed, updated_by=excluded.updated_by, updated_at=excluded.updated_at,
      auto_low_risk=excluded.auto_low_risk, outside_enabled=excluded.outside_enabled, files_enabled=excluded.files_enabled, builder_enabled=excluded.builder_enabled, batch_limit=excluded.batch_limit`)
    .bind(t.company.id, v.on ? 1 : 0, JSON.stringify(v.levels), v.any ? 1 : 0, OWN_AI_VERSION, t.actor, nowIso(), auto, out, files, bld, limit).run();
  const says = v.on ? Object.entries(v.levels).filter(([, l]) => l !== 'off').map(([r, l]) => `${r}: ${ACCESS[l as Access].label}`).join(', ') : 'off for everyone';
  await platformAudit(env, 'own_ai.changed', { actor: u.id, subject: t.company.id, detail: `${v.on ? 'on' : 'off'}; ${says}; ${v.any ? 'any AI app' : 'known apps only'}; auto=${auto}; outside=${out}; files=${files}; builder=${bld}` });
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Using ${PRODUCT} in your own AI: ${v.on ? 'on' : 'off'}`, body: v.on ? says : '', links: [] });
}

/** Whether a change an outside AI prepared may still be confirmed: '' when it may, or it wasn't one; otherwise why not. The connection
 *  has to stand and still reach that far: it may have been ended, lowered or turned off since, by the person or an owner. */
export async function mayStillConfirm(env: Env, t: Tenant, changeId: string): Promise<{ by: string; why: string }> {
  const c = await env.DB.prepare('SELECT c.client_name, c.needs, g.level, g.ended_at, g.client_host FROM own_ai_calls c LEFT JOIN own_ai_grants g ON g.id=c.grant_id WHERE c.change_id=? AND c.company_id=?').bind(changeId, t.company.id).first<any>();
  if (!c) return { by: '', why: '' };
  const s = await settingsOf(env, t.company.id), ok = isAccess(c.level) && !c.ended_at && appAllowed(s, c.client_host) && covers(within(c.level, mostFor(s, t.role)), isAccess(c.needs) ? c.needs : 'full');
  return { by: c.client_name, why: ok ? '' : `${c.client_name} was disconnected, or may do less in ${PRODUCT}, since it prepared this, so it was not saved. You can still make the change yourself on its screen.` };
}

export const tooMany = (max: number, what: string) => `That is ${max.toLocaleString('en-CA')} ${what} in an hour, so ${PRODUCT} paused to be sure it isn’t stuck. It opens again within the hour.`;

/** Old sign-in requests, dead keys, and lookups past 90 days. A prepared change stays on the record. */
export async function tidyOwnAi(env: Env) {
  const now = Date.now();
  await env.DB.prepare('DELETE FROM own_ai_requests WHERE expires_at < ?').bind(now - 86400_000).run();
  await env.DB.prepare('DELETE FROM own_ai_tokens WHERE expires_at < ?').bind(now).run();
  await env.DB.prepare("DELETE FROM own_ai_calls WHERE kind='look' AND created_at < ?").bind(new Date(now - 90 * 86400_000).toISOString()).run();
  await env.DB.prepare('DELETE FROM own_ai_uploads WHERE expires_at < ?').bind(now - 86400_000).run().catch(() => null);
  await env.DB.prepare('DELETE FROM own_ai_downloads WHERE expires_at < ?').bind(now).run().catch(() => null);
  // No key left means it hasn't been used for 30 days and can't be again.
  await env.DB.prepare("UPDATE own_ai_grants SET ended_at=?, ended_why='Not used for 30 days' WHERE ended_at='' AND created_at < ? AND NOT EXISTS (SELECT 1 FROM own_ai_tokens k WHERE k.grant_id=own_ai_grants.id)").bind(nowIso(), new Date(now - 86400_000).toISOString()).run();
}

// ---------------- the app's own screens ----------------
/** Staff, as themselves: not a customer, a demo guest, a practice workspace or an owner previewing another role. */
export const barred = (t: Tenant, u: User) => isGuest(u) ? 'The demo is read-only.' : isSandbox(t.settings) ? 'A practice workspace can’t connect outside apps.' : t.role === 'customer' ? 'This is for the company’s own staff.' : t.viewing ? 'Switch back from the role preview first.' : '';
const me = (c: Context<Ctx>) => { const t = c.get('tenant'), u = c.get('user'), no = barred(t, u) || (openTo(c.env, t.company.id) ? '' : NOT_OPEN); if (no) throw fail(no, 403); return { t, u }; };
const show = (g: any) => ({ id: g.id, app: g.client_name, host: g.client_host, level: g.level, since: g.created_at, used: g.last_used_at, who: g.who ?? '', auto_low_risk: !!Number(g.auto_low_risk ?? 0) });

async function listed(c: Context<Ctx>) {
  const t = c.get('tenant'), u = c.get('user'), no = barred(t, u) || (openTo(c.env, t.company.id) ? '' : NOT_OPEN);
  if (no) return c.json({ allowed: false, why: no });
  const s = await settingsOf(c.env, t.company.id), owner = t.role === 'owner', most = mostFor(s, t.role);
  if (!owner && !s.on) return c.json({ allowed: false, why: '' });
  const grants = (await c.env.DB.prepare(`SELECT g.*, u.name AS who FROM own_ai_grants g JOIN users u ON u.id=g.user_id WHERE g.company_id=? AND g.ended_at='' ${owner ? '' : 'AND g.user_id=?'} ORDER BY g.created_at DESC`).bind(t.company.id, ...(owner ? [] : [u.id])).all<any>()).results;
  const prepared = (await c.env.DB.prepare("SELECT change_id, client_name FROM own_ai_calls WHERE company_id=? AND user_id=? AND kind='change' AND change_id<>'' AND created_at>? ORDER BY created_at DESC LIMIT 50").bind(t.company.id, u.id, new Date(Date.now() - 24 * 3600_000).toISOString()).all<any>()).results;
  const waiting = [];
  for (const p of prepared) { const ch = await waitingChange(t, u, p.change_id); if (ch?.status === 'waiting' && !(await mayStillConfirm(c.env, t, p.change_id)).why) waiting.push({ ...ch, by: p.client_name }); }
  return c.json({
    allowed: true, owner, on: s.on, most, levels: s.levels, any: s.any,
    auto_low_risk: s.autoLowRisk, outside_enabled: s.outsideEnabled, files_enabled: s.filesEnabled, builder_enabled: s.builderEnabled, batch_limit: s.batchLimit,
    roles: OWN_AI_ROLES, words: LEVEL_WORDS, agree: OWN_AI_VERSION, address: `${c.env.APP_URL.replace(/\/$/, '')}/mcp`,
    mine: grants.filter(g => g.user_id === u.id).map(g => ({ ...show(g), level: within(g.level, most) })), team: owner ? grants.filter(g => g.user_id !== u.id).map(show) : [], waiting,
  });
}
async function waitingChange(t: Tenant, u: User, id: string) {
  const r = await t.db.prepare('SELECT id, team, title, lines, status, created_at FROM agent_changes WHERE id=? AND user_id=?').bind(id, u.id).first<any>(); if (!r) return null;
  let lines = []; try { lines = JSON.parse(r.lines || '[]'); } catch { /* the title still says it */ }
  const old = r.status === 'waiting' && Date.now() - Date.parse(r.created_at) > 24 * 3600_000;
  return { id: r.id as string, team: r.team as string, title: r.title as string, lines, status: old ? 'old' : r.status as string };
}

ownAi.get('/', listed);
/** Owners: on or off, the most each role may allow, and whether apps we don't know by name may connect. */
ownAi.put('/', async c => {
  const { t, u } = me(c); need(c, 'admin'); if (t.role !== 'owner') throw fail('Only an owner can change this.', 403);
  const b = await c.req.json<any>(), was = await settingsOf(c.env, t.company.id), levels: Record<string, Reach> = {};
  for (const r of ['owner', ...OWN_AI_ROLES]) {
    const v = b.levels?.[r] ?? was.levels[r]; if (v !== 'off' && !isAccess(v)) throw fail('Pick Off, Look only, Look and change, or Full access.');
    if (r === 'owner' && v === 'off') throw fail('Turn it off for the whole company instead.');
    levels[r] = v;
  }
  const on = b.on === undefined ? was.on : b.on === true;
  if (on && !was.on && b.agree !== OWN_AI_VERSION) throw fail('Read what is shared and agree before turning this on.', 409);
  await saveSettings(c.env, t, u, {
    on,
    levels,
    any: b.any === undefined ? was.any : b.any === true,
    autoLowRisk: b.auto_low_risk === undefined ? was.autoLowRisk : b.auto_low_risk === true,
    outsideEnabled: b.outside_enabled === undefined ? was.outsideEnabled : b.outside_enabled === true,
    filesEnabled: b.files_enabled === undefined ? was.filesEnabled : b.files_enabled === true,
    builderEnabled: b.builder_enabled === undefined ? was.builderEnabled : b.builder_enabled === true,
    batchLimit: b.batch_limit === undefined ? was.batchLimit : Number(b.batch_limit),
  });
  return listed(c);
});
const grantOf = async (c: Context<Ctx>) => {
  const { t, u } = me(c), g = await c.env.DB.prepare("SELECT * FROM own_ai_grants WHERE id=? AND company_id=? AND ended_at=''").bind(c.req.param('id'), t.company.id).first<Grant>();
  if (!g || (g.user_id !== u.id && t.role !== 'owner')) throw fail('That connection is no longer on the list.', 404);
  return { t, u, g };
};
/** How far my own AI may go, any time, without connecting it again. */
ownAi.patch('/grants/:id', async c => {
  const { t, u, g } = await grantOf(c), body = await c.req.json<{ level?: unknown; auto_low_risk?: boolean }>();
  if (g.user_id !== u.id) throw fail('Only the person who connected it picks its level. You can disconnect it, or lower the level for their role.', 403);
  const s = await settingsOf(c.env, t.company.id);
  const nextLevel = body.level === undefined ? g.level : body.level;
  if (!isAccess(nextLevel) || !covers(mostFor(s, t.role), nextLevel)) throw fail('That is further than an owner allows for your role.', 403);
  const nextAuto = body.auto_low_risk === undefined ? Number(g.auto_low_risk ?? 0) : (body.auto_low_risk && s.autoLowRisk && nextLevel !== 'look' ? 1 : 0);
  await c.env.DB.prepare('UPDATE own_ai_grants SET level=?, auto_low_risk=? WHERE id=?').bind(nextLevel, nextAuto, g.id).run();
  await platformAudit(c.env, 'own_ai.changed', { actor: u.id, subject: `${t.company.id}/${g.id}`, detail: `${g.client_name}: ${ACCESS[nextLevel].label}${nextAuto ? ' (auto low-risk on)' : ''}` });
  return listed(c);
});
ownAi.delete('/grants/:id', async c => {
  const { t, u, g } = await grantOf(c);
  await endGrants(c.env, { id: g.id }, g.user_id === u.id ? 'Disconnected by the person' : `Disconnected by ${t.actor}`);
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${g.client_name} disconnected`, links: [] });
  return listed(c);
});
/** One prepared change, for its Confirm page. Only the person it was prepared for can open it. */
ownAi.get('/change/:id', async c => {
  const { t, u } = me(c), ch = await waitingChange(t, u, c.req.param('id')); if (!ch) throw fail('That change was not prepared for you.', 404);
  const own = await mayStillConfirm(c.env, t, ch.id);
  return c.json({ ...ch, ...(own.why && ch.status === 'waiting' ? { status: 'cut', why: own.why } : {}), by: own.by || AGENT });
});
/** One prepared batch, for its Confirm Batch page (/confirm-batch/:company/:batchId). */
ownAi.get('/batch/:batchId', async c => {
  const { t, u } = me(c), batchId = String(c.req.param('batchId') ?? '');
  const rows = (await t.db.prepare('SELECT id, team, title, lines, status, created_at FROM agent_changes WHERE batch_id=? AND user_id=? ORDER BY created_at').bind(batchId, u.id).all<any>()).results;
  if (!rows.length) throw fail('That batch was not prepared for you.', 404);
  const items = [];
  for (const r of rows) {
    let lines = []; try { lines = JSON.parse(r.lines || '[]'); } catch { /* keep title */ }
    const old = r.status === 'waiting' && Date.now() - Date.parse(r.created_at) > 24 * 3600_000;
    const own = await mayStillConfirm(c.env, t, r.id);
    items.push({ id: r.id as string, team: r.team as string, title: r.title as string, lines, status: old ? 'old' : (own.why && r.status === 'waiting' ? 'cut' : r.status as string), ...(own.why ? { why: own.why } : {}), by: own.by || AGENT });
  }
  return c.json({ batch_id: batchId, company: t.company.name, by: items[0]?.by || AGENT, items });
});
/** What connected AIs looked up and prepared: an owner sees everyone's, anyone else their own. */
ownAi.get('/log', async c => {
  const { t, u } = me(c), all = t.role === 'owner';
  const rows = (await c.env.DB.prepare(`SELECT id, who, client_name AS app, title, args, kind, error, auto, batch_id, created_at AS at FROM own_ai_calls WHERE company_id=? ${all ? '' : 'AND user_id=?'} ORDER BY created_at DESC LIMIT 100`).bind(t.company.id, ...(all ? [] : [u.id])).all<any>()).results;
  return c.json({ rows });
});
