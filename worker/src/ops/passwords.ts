// Passwords (Rylee, 2026-12-26: "encrypted and set up so we or their AI don't have access to it"). Sign-ins a team shares, locked on
// each person's own device (web/src/pwlock.ts) before they come here. The design, and what it does and doesn't promise, is in
// docs/PASSWORDS-DESIGN.md. What this file keeps to:
// - It can't open anything it holds. It keeps a name and a website as written, who may have what, and the rest locked.
// - Who may do what is worked out here on every request, from the person's role now, never from what a screen says. A key someone was
//   given when they were allowed does nothing once they aren't.
// - Three levels. use: OSMO's browser may sign in with it for them, and they never get it: the half of its key they lack only ever goes
//   to that browser (livebrowser.ts), and what is locked is never sent to them. copy: they can see and copy it. manage: change and share it.
// - Nothing here is read by OSMO, linked tools, built tools, a person's own AI or the company export.
import { Hono, type Context } from 'hono';
import type { Env, User } from '../env';
import type { Tenant } from './tenant';
import { b64u, open as unseal, seal, unb64u } from '../seal';
import { sendEmail, shell } from '../email';
import { AGENT, PRODUCT } from '../brand';
import { isGuest, isSandboxUser } from '../guest';
import { hasRoom } from '../limits';
import { members } from './space';
import { pushToUser } from '../push';
import { hostHit, levelFor, nextDoor, PASSWORD_ROLES as ACCESS_ROLES, tooWide, type Level, type Who } from './passwords-level';
import { liveOn } from './livebrowser';
import { realEmail } from './payments';
import { fillOn, passwordsOn } from './passwords-on';

type Ctx = { Bindings: Env; Variables: any };
interface Item { id: string; kind: string; name: string; host: string; body: string; ver: number; who: string; mine: number; seen: string; by_user: string; created_at: string; updated_at: string; changed_at: string; removed_at: string; removed_by: string; aside: string; save: string }
interface Member { id: string; name: string; role: string }
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const now = () => new Date().toISOString(), ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString(), J = <T>(s: string, or: T): T => { try { return JSON.parse(s || 'null') ?? or; } catch { return or; } };
/** How long who-did-what is kept, how long a removed one can be put back, and how many a company can have. */
export const LOG_DAYS = 365, BACK_DAYS = 30, MOST = 2000;
const ID = /^pw-[0-9a-f]{8}-[0-9a-f-]{27}$/, B64 = /^[A-Za-z0-9_-]+$/, PUB = /^[A-Za-z0-9_-]{87}$/, TO = /^[A-Za-z0-9_-]{87}\.[A-Za-z0-9_-]{40,200}$/, HOST = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const COLS = 'id, kind, name, host, ver, who, mine, seen, by_user, created_at, updated_at, changed_at, removed_at, removed_by';

/** Whose turn it is. Never a guest, a practice workspace, a customer, or an owner looking at the app as someone else. */
export function holder(c: Context<any>): { t: Tenant; u: User } {
  const t = c.get('tenant') as Tenant, u = c.get('user') as User;
  if (!t || !u || isGuest(u) || isSandboxUser(u)) throw fail('Passwords are for your own workspace, not the demo.', 403); if (t.viewing) throw fail('You are looking at this as someone else. Go back to yourself first.', 403);
  if (!ACCESS_ROLES.includes(t.role)) throw fail('Not available for this sign-in.', 403); if (!passwordsOn(c.env, t.company.id)) throw fail('Passwords is not on for this workspace yet.', 403);
  return { t, u };
}

/** What someone may do with it right now. */
export const levelOf = (i: Pick<Item, 'who' | 'mine' | 'by_user' | 'kind'>, m: { id: string; role: string }) => levelFor({ kind: i.kind, mine: !!Number(i.mine), by: i.by_user, who: J<Who>(i.who, { use: [], copy: [], manage: [] }) }, m);
const whole = (l: Level | '') => l === 'copy' || l === 'manage';
/** A key they were given still fits: same version, and half or whole as they may have now. */
const fits = (g: { ver: number; level: string } | undefined, i: { ver: number }, l: Level | '') => !!g && !!l && Number(g.ver) === Number(i.ver) && (g.level === 'use') === (l === 'use');

async function log(t: Tenant, u: { id: string; name: string }, item: string, what: string) {
  await t.db.batch([t.db.prepare('INSERT INTO pw_log (id,item_id,user_id,who,what,at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(), item, u.id, u.name, what.slice(0, 300), now()), t.db.prepare('DELETE FROM pw_log WHERE at < ?').bind(ago(LOG_DAYS))]);
}
/** On their Alerts screen, and their phone if they have that on. Names nobody's password and no website: a lock screen is read by others. */
async function tell(c: Context<any>, t: Tenant, to: string, item: string, title: string, body: string) {
  const r = await t.db.prepare(`INSERT INTO alert_runs (id,alert_id,user_id,item,title,body,url,created_at) VALUES (?,'passwords',?,?,?,?,'/passwords',?) ON CONFLICT DO NOTHING`).bind(`ar-${crypto.randomUUID()}`, to, item, title.slice(0, 200), body, now()).run();
  if (r.meta.changes) await pushToUser(c.env, to, { title, body, url: '/passwords' }).catch(() => 0);
}
/** Someone just set up, or started over: whoever shared sign-ins with them hears that they are waiting for the keys. */
async function tellWaiting(c: Context<any>, t: Tenant, u: User, again: boolean) {
  const team = await members(c.env, t) as Member[], self = { id: u.id, role: t.role }, n = new Map<string, number>(); for (const i of (await t.db.prepare(`SELECT ${COLS} FROM pw_items WHERE removed_at='' AND mine=0`).all<Item>()).results) {
    if (!levelOf(i, self)) continue; const who = team.filter(m => m.id !== u.id && levelOf(i, m) === 'manage'), first = who.find(m => m.id === i.by_user) ?? who[0]; if (first) n.set(first.id, (n.get(first.id) ?? 0) + 1); }
  for (const [id, k] of n) await tell(c, t, id, `pw-wait:${u.id}:${now().slice(0, 16)}`, again ? `${u.name} started over in Passwords` : `${u.name} is ready for shared passwords`, `Waiting for you to give access to ${k === 1 ? 'one sign-in' : `${k} sign-ins`}.${again ? ' Check with them first that it was really them.' : ''}`);
}
/** Someone who has been given a sign-in but never set a vault password hears it once. */
async function tellUnset(c: Context<any>, t: Tenant, u: User, i: Pick<Item, 'who' | 'mine' | 'by_user' | 'kind'>, team: Member[], have: Set<string>) { if (Number(i.mine)) return; for (const m of team) if (m.id !== u.id && !have.has(m.id) && levelOf(i, m)) await tell(c, t, m.id, 'pw-set', `${u.name} shared a sign-in with you`, 'Open Passwords and pick a vault password to use it.'); }
/** One sign-in and what this person may do with it. To anyone with no part in it, it does not exist. */
async function one(c: Context<any>, id: string, least: Level, gone = false) {
  const { t, u } = holder(c), i = ID.test(id) ? await t.db.prepare('SELECT * FROM pw_items WHERE id=?').bind(id).first<Item>() : null, level = i ? levelOf(i, { id: u.id, role: t.role }) : '';
  if (Number(i?.mine)) c.set('auditQuiet', true);   // that there is one is nobody else's business, an owner's either
  if (!i || !level || i.aside || !!i.removed_at !== gone || (gone && level !== 'manage')) throw fail('Not found.', 404);
  if (least === 'manage' && level !== 'manage') throw fail('You can use this one, not change it. Ask whoever shared it.', 403); if (least === 'copy' && level === 'use') throw fail('This one is shared with you to sign in with, not to see.', 403);
  return { t, u, i, level };
}
const mineOf = (t: Tenant, u: User, id: string) => t.db.prepare('SELECT * FROM pw_grants WHERE item_id=? AND user_id=?').bind(id, u.id).first<any>();

/** What a screen sent to be saved, checked. The locked parts can't be read here, only their shape. */
function clean(b: any, ids: Set<string>) {
  const kind = ['password', 'with', 'secret'].includes(b?.kind) ? String(b.kind) : 'password', name = String(b?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120); if (!name) throw fail('Give it a name.');
  const hosts = [...new Set((Array.isArray(b?.hosts) ? b.hosts : []).map((x: unknown) => String(x).toLowerCase()))] as string[]; if (hosts.length > 10 || hosts.some(h => !HOST.test(h) || h.length > 200)) throw fail('One of those websites isn’t an address. Write it like example.com.'); for (const h of hosts) if (h.startsWith('*.') && tooWide(h.slice(2))) throw fail(tooWide(h.slice(2)));
  const list = (k: keyof Who) => { const l = [...new Set((Array.isArray(b?.who?.[k]) ? b.who[k] : []).map(String))] as string[]; if (l.length > 300 || l.some(x => !(x === 'all' || (x.startsWith('role:') && ACCESS_ROLES.includes(x.slice(5))) || (x.startsWith('user:') && ids.has(x.slice(5)))))) throw fail('Pick people in this company, roles, or everyone.'); return l; };
  const body = String(b?.body ?? ''); if (!B64.test(body) || body.length < 30 || body.length > 60_000) throw fail('That is too long to keep here.');
  const mine = b?.mine === true, who: Who = mine ? { use: [], copy: [], manage: [] } : { use: list('use'), copy: list('copy'), manage: list('manage') }; if (who.use.length && kind !== 'password') throw fail('Only a website sign-in can be shared to sign in with.');
  return { kind, name, host: hosts.join(' '), body, mine: mine ? 1 : 0, who: JSON.stringify(who) };
}
/** The keys that came with it: only for people who may have it, at the level they may. */
async function keysFor(env: Env, i: Pick<Item, 'who' | 'mine' | 'by_user' | 'kind' | 'ver'>, list: unknown, people: Member[], have: Set<string>) {
  const out: { user_id: string; level: Level; locked: string; half: string }[] = [], by = new Map(people.map(p => [p.id, p]));
  for (const g of (Array.isArray(list) ? list : []).slice(0, 1000)) {
    const p = by.get(String(g?.user_id ?? '')), level = p ? levelOf(i, p) : '', half = String(g?.half ?? '');
    if (!p || !have.has(p.id) || !level || (g.level === 'use') !== (level === 'use') || !TO.test(String(g.locked)) || (level === 'use') !== /^[A-Za-z0-9_-]{43}$/.test(half) || out.some(x => x.user_id === p.id)) throw fail('Who may use this changed while you were saving. Open it again and try once more.', 409);
    out.push({ user_id: p.id, level, locked: String(g.locked), half: level === 'use' ? await seal(env, half) : '' });
  }
  return out;
}
/** Everyone who may have it and could be given it is, or whoever is saving left them out by name. A list that is short for any other
 *  reason (somebody joined meanwhile, or the screen was made to forget an owner) isn't saved. */
function leftOut(b: any, i: Pick<Item, 'who' | 'mine' | 'by_user' | 'kind'>, team: Member[], have: Set<string>, g: { user_id: string }[]) {
  const said = new Set((Array.isArray(b?.left) ? b.left : []).map(String)), out = team.filter(m => have.has(m.id) && levelOf(i, m) && !g.some(k => k.user_id === m.id));
  if (out.some(m => !said.has(m.id))) throw fail('Who may use this changed while you were saving. Open it again and try once more.', 409); return out.length ? `. Not given to ${out.map(m => m.name).join(', ')}` : '';
}
/** A key goes in only beside the very save it came with, named by a word made up here for that save: of two saves at once the other's keys
 *  never land, and nobody can bring keys to a sign-in that was there before. more: keys given later, which never replace one that fits. */
const put = (t: Tenant, id: string, save: string, g: { user_id: string; level: Level; locked: string; half: string }, more = false) => t.db.prepare(`INSERT INTO pw_grants (item_id,user_id,level,ver,locked,half) SELECT id, ?, ?, ver, ?, ? FROM pw_items WHERE id=? AND save=? ON CONFLICT (item_id,user_id) DO UPDATE SET level=excluded.level, ver=excluded.ver, locked=excluded.locked, half=excluded.half${more ? " WHERE pw_grants.ver<>excluded.ver OR (pw_grants.level='use')<>(excluded.level='use')" : ''}`).bind(g.user_id, g.level, g.locked, g.half, id, save);
const holders = async (t: Tenant) => (await t.db.prepare('SELECT user_id, pub, again_at FROM pw_keys').all<any>()).results;
const keptOk = (k: any) => { const l = (x: any) => x && B64.test(String(x.salt)) && String(x.salt).length === 22 && Number.isInteger(x.rounds) && x.rounds >= LEAST_ROUNDS && x.rounds <= 5_000_000 && B64.test(String(x.ct)) && String(x.ct).length < 600; return k?.v === 1 && l(k.pw) && l(k.rc) ? JSON.stringify({ v: 1, pw: { salt: k.pw.salt, rounds: k.pw.rounds, ct: k.pw.ct }, rc: { salt: k.rc.salt, rounds: k.rc.rounds, ct: k.rc.ct } }) : ''; };
const LEAST_ROUNDS = 600_000;

export const passwords = new Hono<Ctx>();
passwords.onError((e: any, c) => { if (!e.status) { console.error('passwords', e.message); return c.json({ error: 'That did not work. Try again.' }, 500); } return c.json({ error: e.message }, e.status); });
passwords.use('*', async (c, next) => { await next(); c.header('cache-control', 'no-store'); });

/** Removed 30 days ago: gone, record and all, and nothing in any record is kept past a year. The same for a vault somebody left behind by
 *  starting over or leaving. Every night (index.ts) and whenever the screen opens. */
export async function purgePasswords(db: Tenant['db']) {
  const old = ago(BACK_DAYS), GONE = "SELECT id FROM pw_items WHERE (removed_at<>'' AND removed_at < ?) OR (aside<>'' AND aside IN (SELECT id FROM pw_was WHERE at < ?))", ids = (await db.prepare(GONE).bind(old, old).all<{ id: string }>()).results.map(r => r.id), stmts = [];
  for (let i = 0; i < ids.length; i += 200) { const some = ids.slice(i, i + 200), q = some.map(() => '?').join(','); for (const [table, col] of [['pw_grants', 'item_id'], ['pw_old', 'item_id'], ['pw_log', 'item_id'], ['pw_items', 'id']]) stmts.push(db.prepare(`DELETE FROM ${table} WHERE ${col} IN (${q})`).bind(...some)); }
  await db.batch([...stmts, db.prepare('DELETE FROM pw_was WHERE at < ?').bind(old), db.prepare('DELETE FROM pw_old WHERE at < ?').bind(old), db.prepare('DELETE FROM pw_codes WHERE expires_at < ?').bind(ago(1)), db.prepare('DELETE FROM pw_log WHERE at < ?').bind(ago(LOG_DAYS))]); return ids.length;
}

/** The screen: what this person may use, and for what they manage, who is waiting and who once could copy it. Nothing locked is in it. */
passwords.get('/', async c => {
  const { t, u } = holder(c);
  await purgePasswords(t.db);
  const [items, grants, keys, team] = await Promise.all([t.db.prepare(`SELECT ${COLS} FROM pw_items WHERE removed_at='' AND aside='' ORDER BY LOWER(name), id`).all<Item>().then(r => r.results), t.db.prepare('SELECT item_id, user_id, level, ver FROM pw_grants').all<any>().then(r => r.results), holders(t), members(c.env, t) as Promise<Member[]>]);
  const key = new Map(keys.map(k => [k.user_id, k])), has = new Map(grants.map(g => [`${g.item_id} ${g.user_id}`, g])), name = new Map(team.map(m => [m.id, m.name])), self = { id: u.id, role: t.role };
  const out = items.flatMap(i => { const level = levelOf(i, self); if (!level) return [];
    const base = { id: i.id, kind: i.kind, name: i.name, hosts: i.host.split(' ').filter(Boolean), level, mine: !!Number(i.mine), ver: Number(i.ver), ready: fits(has.get(`${i.id} ${u.id}`), i, level), by_id: i.by_user, by: i.by_user === u.id ? 'you' : name.get(i.by_user) ?? 'someone who left', updated_at: i.updated_at, changed_at: i.changed_at };
    if (level !== 'manage') return [base];
    const may = team.filter(m => m.id !== u.id).map(m => ({ m, l: levelOf(i, m) })).filter(x => x.l), at = new Map(may.map(x => [x.m.id, x.l]));
    return [{ ...base, who: J<Who>(i.who, { use: [], copy: [], manage: [] }), waiting: may.filter(x => key.has(x.m.id) && !fits(has.get(`${i.id} ${x.m.id}`), i, x.l)).map(x => x.m.id), unset: may.filter(x => !key.has(x.m.id)).map(x => x.m.id), could: J<{ id: string; name: string }[]>(i.seen, []).filter(s => s.id !== u.id && !whole(at.get(s.id) ?? '')).map(s => s.name) }]; });
  const was = (await t.db.prepare('SELECT id, at FROM pw_was WHERE user_id=? ORDER BY at DESC').bind(u.id).all<any>()).results;
  return c.json({ me: { id: u.id, set: key.has(u.id), was, days: BACK_DAYS, company: t.company.name }, items: out, people: team.map(m => ({ id: m.id, name: m.name, role: m.role, pub: key.get(m.id)?.pub ?? '', again_at: key.get(m.id)?.again_at ?? '' })), roles: ACCESS_ROLES, browser: liveOn(c.env, t.company.id) && fillOn(c.env, t.company.id) && !t.free, removed: Number((await t.db.prepare("SELECT COUNT(*) AS n FROM pw_items WHERE removed_at<>'' AND aside=''").first<any>())?.n ?? 0) > 0 });
});

// ---------- the person's own key ----------
/** A six-figure code to their own email, for the three things a borrowed screen must not be enough for: setting up a vault in their name,
 *  starting over, and putting an old one back. Kept apart from sign-in codes, so one never does for the other. */
const FOR: Record<string, string> = { set: 'set up your vault', again: 'start over with a new vault', undo: 'put your old vault back' };
passwords.post('/key/code', async c => {
  const { t, u } = holder(c), what = String((await c.req.json<any>().catch(() => ({}))).for ?? ''); if (!FOR[what]) throw fail('That didn’t come through whole. Try again.'); if (!realEmail(u.email ?? '')) throw fail('This sign-in has no email address we can send a code to.');
  if (!(await hasRoom(c.env, `pw-code-gap:${u.id}`, 1, 45_000))) throw fail('A code was just sent. Wait a minute before asking again.', 429); if (!(await hasRoom(c.env, `pw-code:${u.id}`, 10, 86_400_000))) throw fail('That is ten codes today. Try again tomorrow.', 429);
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0'), till = new Date(Date.now() + 600_000).toISOString();
  await t.db.prepare('INSERT INTO pw_codes (user_id,what,code,expires_at,tries) VALUES (?,?,?,?,0) ON CONFLICT (user_id) DO UPDATE SET what=excluded.what, code=excluded.code, expires_at=excluded.expires_at, tries=0').bind(u.id, what, await seal(c.env, code), till).run();
  await sendEmail(c.env, [u.email], `${code} is your ${PRODUCT} code`, shell('Passwords', `<p style="margin:0 0 12px">Your code to ${FOR[what]} in Passwords:</p><p style="font-size:34px;letter-spacing:.3em;font-weight:700;margin:0 0 16px;font-family:ui-monospace,Menlo,monospace">${code}</p><p style="color:#5D6589;margin:0">It works for 10 minutes. If you didn’t ask for it, someone else may be signed in as you: open Settings and sign out everywhere.</p>`), `Your code to ${FOR[what]} in Passwords is ${code}. It works for 10 minutes. If you didn't ask for it, someone else may be signed in as you: open Settings and sign out everywhere.`);
  c.set('auditNote', `Asked for a code to ${FOR[what].replace('your', 'their')}`); return c.json({ ok: true });
});
const same = (a: string, b: string) => { let n = a.length ^ b.length; for (let i = 0; i < Math.min(a.length, b.length); i++) n |= a.charCodeAt(i) ^ b.charCodeAt(i); return !n; };
/** Uses the code up. Every try is counted before it is looked at, five in all. */
async function coded(c: Context<any>, t: Tenant, u: User, what: string, given: unknown) {
  const r = await t.db.prepare('UPDATE pw_codes SET tries=tries+1 WHERE user_id=? AND what=? AND expires_at>? AND tries<5 RETURNING code, tries').bind(u.id, what, now()).first<any>(); if (!r) throw fail('That code has run out. Ask for a new one.');
  if (!same(await unseal(c.env, r.code), String(given ?? '').replace(/\D/g, ''))) throw fail(r.tries >= 5 ? 'That isn’t the code, and it has run out now. Ask for a new one.' : 'That isn’t the code. Look at the newest email.');
  if (!(await t.db.prepare('DELETE FROM pw_codes WHERE user_id=? AND code=? RETURNING user_id').bind(u.id, r.code).first())) throw fail('That code has been used. Ask for a new one.');
}
/** Whether the person at the screen has the private key that goes with a public one, without it ever coming here. Both sides work out the
 *  same secret from a key pair made for this once; what the answer must be travels sealed in the ticket, so nothing is kept. */
const EC = { name: 'ECDH', namedCurve: 'P-256' } as const, PROOF = 300_000;
passwords.post('/key/prove', async c => {
  const { t, u } = holder(c), was = String((await c.req.json<any>().catch(() => ({}))).was ?? ''), k = was ? await t.db.prepare('SELECT pub FROM pw_was WHERE id=? AND user_id=?').bind(was, u.id).first<any>() : await t.db.prepare('SELECT pub FROM pw_keys WHERE user_id=?').bind(u.id).first<any>(); if (!k) throw fail('You haven’t set a vault password yet.', 404);
  const pair = await crypto.subtle.generateKey(EC, false, ['deriveBits']) as CryptoKeyPair, from = b64u(await crypto.subtle.exportKey('raw', pair.publicKey) as ArrayBuffer), bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', unb64u(k.pub), EC, false, []) } as any, pair.privateKey, 256)), words = new TextEncoder().encode(`prove|${u.id}|${from}|${k.pub}`), all = new Uint8Array(bits.length + words.length); all.set(bits); all.set(words, bits.length);
  return c.json({ from, ticket: await seal(c.env, JSON.stringify({ u: u.id, pub: k.pub, till: Date.now() + PROOF, must: b64u(await crypto.subtle.digest('SHA-256', all)) })) });
});
/** Anything that changes a sign-in comes from somebody whose vault is open, not only signed in: a borrowed screen can't spoil what a team shares. */
async function opened(c: Context<any>, t: Tenant, u: User, b: any) { const k = await t.db.prepare('SELECT pub FROM pw_keys WHERE user_id=?').bind(u.id).first<any>(); if (!k) throw fail('You haven’t set a vault password yet.', 404); await proved(c, u, k.pub, b); }
async function proved(c: Context<any>, u: User, pub: string, b: any) { const k = await unseal(c.env, String(b?.ticket ?? '')).then(s => JSON.parse(s)).catch(() => null); if (!k || k.u !== u.id || k.pub !== pub || !(k.till > Date.now()) || !same(k.must, String(b?.proof ?? ''))) throw fail('That took too long. Try once more.', 409); }
/** Tells the person themselves, by email and in the app, that their vault changed: they are the one who would know it wasn't them. */
async function tellSelf(c: Context<any>, t: Tenant, u: User, title: string, body: string) {
  await tell(c, t, u.id, `pw-self:${crypto.randomUUID()}`, title, body).catch(e => console.error('passwords tell', e.message));
  if (realEmail(u.email ?? '')) await sendEmail(c.env, [u.email], `${title}`, shell('Passwords', `<p style="margin:0 0 12px"><b>${title}.</b></p><p style="margin:0">${body}</p>`), `${title}. ${body}`).catch(e => console.error('passwords email', e.message));
}
/** Puts someone's vault away for 30 days: their key, what was locked to it, and what only they had. Nothing is deleted here.
 *  left: they are no longer in the company, so should they come back they get their own things and nothing of the team's. */
async function putAway(t: Tenant, user: string, left = false) {
  const k = await t.db.prepare('SELECT * FROM pw_keys WHERE user_id=?').bind(user).first<any>(), id = `was-${crypto.randomUUID()}`; if (!k) return [t.db.prepare('DELETE FROM pw_grants WHERE user_id=?').bind(user)];
  const mine = new Set((await t.db.prepare("SELECT id FROM pw_items WHERE mine=1 AND aside='' AND by_user=?").bind(user).all<any>()).results.map(r => r.id)), g = (await t.db.prepare('SELECT * FROM pw_grants WHERE user_id=?').bind(user).all<any>()).results.filter(x => !left || mine.has(x.item_id));
  return [t.db.prepare('INSERT INTO pw_was (id,user_id,at,pub,kept,known,again_at,made_at,grants) VALUES (?,?,?,?,?,?,?,?,?)').bind(id, user, now(), k.pub, k.kept, k.known, k.again_at, k.made_at, JSON.stringify(g)),
    t.db.prepare("UPDATE pw_items SET aside=? WHERE mine=1 AND aside='' AND by_user=?").bind(id, user), t.db.prepare('DELETE FROM pw_grants WHERE user_id=?').bind(user), t.db.prepare('DELETE FROM pw_keys WHERE user_id=? AND pub=?').bind(user, k.pub)];
}
/** Someone was taken off the team (routes.ts): their keys go, and nothing names them any more. */
export async function leftTeam(db: Tenant['db'], user: string) {
  const t = { db } as Tenant, me = `user:${user}`, out = await putAway(t, user, true); out.push(db.prepare('DELETE FROM pw_codes WHERE user_id=?').bind(user));
  for (const i of (await db.prepare('SELECT id, who FROM pw_items WHERE who LIKE ?').bind(`%${me}%`).all<any>()).results) { const w = J<Who>(i.who, { use: [], copy: [], manage: [] }); out.push(db.prepare('UPDATE pw_items SET who=? WHERE id=? AND who=?').bind(JSON.stringify({ use: w.use.filter(x => x !== me), copy: w.copy.filter(x => x !== me), manage: w.manage.filter(x => x !== me) }), i.id, i.who)); }
  // Vaults they had put away before go through the same: an old one put back by somebody who returns has their own things in it, not the team's.
  const own = new Set((await db.prepare('SELECT id FROM pw_items WHERE mine=1 AND by_user=?').bind(user).all<any>()).results.map(r => r.id)); for (const w of (await db.prepare('SELECT id, grants FROM pw_was WHERE user_id=?').bind(user).all<any>()).results) out.push(db.prepare('UPDATE pw_was SET grants=? WHERE id=?').bind(JSON.stringify(J<any[]>(w.grants, []).filter(g => own.has(g.item_id))), w.id));
  await db.batch(out);
}
const guessing = async (c: Context<any>, u: User) => { if (!await hasRoom(c.env, `pw-key:${u.id}`, 60, 3_600_000)) throw fail('Too many tries. Wait a few minutes.', 429); };

passwords.get('/key', async c => { const { t, u } = holder(c); await guessing(c, u); const k = await t.db.prepare('SELECT pub, kept, known, known_n FROM pw_keys WHERE user_id=?').bind(u.id).first<any>(); if (!k) throw fail('You haven’t set a vault password yet.', 404); return c.json({ id: u.id, pub: k.pub, kept: JSON.parse(await unseal(c.env, k.kept)), known: k.known, known_n: Number(k.known_n) }); });
passwords.get('/key/was/:id', async c => { const { t, u } = holder(c); await guessing(c, u); const k = await t.db.prepare('SELECT pub, kept, at FROM pw_was WHERE id=? AND user_id=?').bind(c.req.param('id'), u.id).first<any>(); if (!k) throw fail('That one is gone.', 404); return c.json({ id: u.id, pub: k.pub, at: k.at, kept: JSON.parse(await unseal(c.env, k.kept)) }); });
passwords.post('/key', async c => {
  const { t, u } = holder(c), b = await c.req.json<any>().catch(() => ({})), kept = keptOk(b.kept), known = String(b.known ?? ''); if (!PUB.test(String(b.pub)) || !kept || !B64.test(known) || known.length > 2000) throw fail('That didn’t come through whole. Try again.');
  if (await t.db.prepare('SELECT 1 AS ok FROM pw_keys WHERE user_id=?').bind(u.id).first()) throw fail('You already have a vault password. Unlock with that one.', 409); await coded(c, t, u, 'set', b.code);
  const r = await t.db.prepare('INSERT INTO pw_keys (user_id,pub,kept,known,made_at,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT (user_id) DO NOTHING').bind(u.id, b.pub, await seal(c.env, kept), known, now(), now()).run();
  if (!r.meta.changes) throw fail('You already have a vault password. Unlock with that one.', 409); c.set('auditNote', 'Set a vault password'); await tellWaiting(c, t, u, false).catch(e => console.error('passwords tell', e.message)); return c.json({ ok: true });
});
/** A new vault password for the same key, only from somebody who can open it now. */
passwords.put('/key', async c => {
  const { t, u } = holder(c), b = await c.req.json<any>().catch(() => ({})), kept = keptOk(b.kept); if (!kept) throw fail('That didn’t come through whole. Try again.'); await proved(c, u, String(b.pub), b);
  const r = await t.db.prepare('UPDATE pw_keys SET kept=?, updated_at=? WHERE user_id=? AND pub=?').bind(await seal(c.env, kept), now(), u.id, String(b.pub)).run(); if (!r.meta.changes) throw fail('Your vault was changed on another screen. Load the page again.', 409);
  c.set('auditNote', 'Changed their vault password'); await tellSelf(c, t, u, 'Your vault password was changed', 'If that was you, there is nothing to do. If it wasn’t, someone has had your vault open: change the passwords in it, then tell the owner of your workspace.'); return c.json({ ok: true });
});
/** Both the vault password and the recovery code are gone. Everything shared has to be given to them again by someone who has it. The old
 *  vault is put away, not deleted: whoever finds the old password within 30 days, or finds out this wasn't their doing, gets it back. */
passwords.post('/key/again', async c => {
  const { t, u } = holder(c), b = await c.req.json<any>().catch(() => ({})), kept = keptOk(b.kept), known = String(b.known ?? ''); if (!PUB.test(String(b.pub)) || !kept || !B64.test(known) || known.length > 2000) throw fail('That didn’t come through whole. Try again.'); await coded(c, t, u, 'again', b.code);
  const sealed = await seal(c.env, kept); await t.db.batch([...await putAway(t, u.id), t.db.prepare('INSERT INTO pw_keys (user_id,pub,kept,known,made_at,again_at,updated_at) VALUES (?,?,?,?,?,?,?)').bind(u.id, b.pub, sealed, known, now(), now(), now())]);
  c.set('auditNote', 'Started over with Passwords, without the old vault password or recovery code'); await tellWaiting(c, t, u, true).catch(e => console.error('passwords tell', e.message));
  await tellSelf(c, t, u, 'You started over in Passwords', `Your old vault is put away for ${BACK_DAYS} days. If this wasn’t you, open Passwords, choose Put my old vault back, and sign out everywhere in Settings.`); return c.json({ ok: true });
});
/** The old vault back, for somebody who can open it. The newer one is put away in its place, so this can be undone as well. */
passwords.post('/key/undo', async c => {
  const { t, u } = holder(c), b = await c.req.json<any>().catch(() => ({})), old = await t.db.prepare('SELECT * FROM pw_was WHERE id=? AND user_id=?').bind(String(b.id ?? ''), u.id).first<any>(); if (!old) throw fail('That one is gone.', 404); await proved(c, u, old.pub, b); await coded(c, t, u, 'undo', b.code);
  await t.db.batch([...await putAway(t, u.id), t.db.prepare('INSERT INTO pw_keys (user_id,pub,kept,known,made_at,again_at,updated_at) VALUES (?,?,?,?,?,?,?)').bind(u.id, old.pub, old.kept, old.known, old.made_at, old.again_at, now()), t.db.prepare("UPDATE pw_items SET aside='' WHERE aside=? AND by_user=?").bind(old.id, u.id),
    ...J<any[]>(old.grants, []).map(g => t.db.prepare('INSERT INTO pw_grants (item_id,user_id,level,ver,locked,half) SELECT id, ?, ?, ver, ?, ? FROM pw_items WHERE id=? AND ver=? ON CONFLICT (item_id,user_id) DO NOTHING').bind(u.id, g.level, g.locked, g.half, g.item_id, g.ver)), t.db.prepare('DELETE FROM pw_was WHERE id=?').bind(old.id)]);
  c.set('auditNote', 'Put their old vault back'); await tellWaiting(c, t, u, false).catch(e => console.error('passwords tell', e.message)); await tellSelf(c, t, u, 'Your old vault is back', `The one you had since then is put away for ${BACK_DAYS} days.`); return c.json({ ok: true });
});
/** Whose keys this person has shared with before, locked by them: what tells them when one is swapped. It means nothing here. */
passwords.put('/key/known', async c => {
  const { t, u } = holder(c), b = await c.req.json<any>().catch(() => ({})), known = String(b.known ?? ''); if (!B64.test(known) || known.length > 200_000) throw fail('That didn’t come through whole. Try again.'); c.set('auditQuiet', true); await opened(c, t, u, b);
  const r = await t.db.prepare('UPDATE pw_keys SET known=?, known_n=known_n+1 WHERE user_id=? AND pub=? AND known_n=?').bind(known, u.id, String(b.pub), Number(b.n) || 0).run(); if (!r.meta.changes) throw fail('Your vault was changed on another screen. Load the page again.', 409); return c.json({ ok: true });
});

// ---------- the sign-ins ----------
passwords.post('/', async c => {
  const { t, u } = holder(c), b = await c.req.json<any>().catch(() => ({})), id = String(b.id ?? ''); if (b.mine === true) c.set('auditQuiet', true); if (!ID.test(id)) throw fail('That didn’t come through whole. Try again.'); await opened(c, t, u, b);
  if (await t.db.prepare('SELECT 1 AS ok FROM pw_items WHERE id=?').bind(id).first()) throw fail('That one was saved already. Load the page again.', 409);
  if (Number((await t.db.prepare('SELECT COUNT(*) AS n FROM pw_items').first<any>())?.n) >= MOST) throw fail(`That is ${MOST.toLocaleString('en-CA')} sign-ins, the most a workspace can have.`);
  const team = await members(c.env, t) as Member[], x = clean(b, new Set(team.map(m => m.id))), i = { ...x, by_user: u.id, ver: 1 }; if (levelOf(i, { id: u.id, role: t.role }) !== 'manage') throw fail('Keep yourself as someone who can change it.');
  const have = new Set((await holders(t)).map(k => k.user_id)), g = await keysFor(c.env, i, b.grants, team, have); if (!g.some(k => k.user_id === u.id)) throw fail('That didn’t come through whole. Try again.'); const but = leftOut(b, i, team, have, g);
  const seen = JSON.stringify(team.filter(m => g.some(k => k.user_id === m.id && whole(k.level))).map(m => ({ id: m.id, name: m.name }))), at = now(), save = crypto.randomUUID();
  await t.db.batch([t.db.prepare('INSERT INTO pw_items (id,kind,name,host,body,ver,who,mine,seen,by_user,created_at,updated_at,changed_at,save) VALUES (?,?,?,?,?,1,?,?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING').bind(id, x.kind, x.name, x.host, x.body, x.who, x.mine, seen, u.id, at, at, at, save), ...g.map(k => put(t, id, save, k))]);
  if (!(await t.db.prepare('SELECT 1 AS ok FROM pw_items WHERE id=? AND save=?').bind(id, save).first())) throw fail('That one was saved already. Load the page again.', 409); await log(t, u, id, x.mine ? 'Saved it, for themselves only' : `Saved it${but}`); c.set('auditNote', x.mine ? 'Saved a private sign-in' : `Saved the sign-in “${x.name}”`); await tellUnset(c, t, u, i, team, have); return c.json({ id });
});
/** Saved again, whole, under a new key, so a key someone kept from before opens nothing that comes after. */
passwords.put('/:id', async c => {
  const { t, u, i } = await one(c, c.req.param('id'), 'manage'), b = await c.req.json<any>().catch(() => ({})), ver = Number(i.ver) + 1; if (Number(b.ver) !== ver) throw fail('Someone else just changed this one. Open it again to see it.', 409); await opened(c, t, u, b); if (!(await hasRoom(c.env, `pw-save:${t.company.id}:${i.id}`, 40, 86_400_000))) throw fail('This one has been changed 40 times today. Try again tomorrow.', 429);
  const team = await members(c.env, t) as Member[], x = clean(b, new Set(team.map(m => m.id))); if (x.mine && !Number(i.mine)) throw fail('This one is shared, so it can’t be made private. Remove people from it instead.');
  const next = { ...x, by_user: i.by_user, ver }; if (levelOf(next, { id: u.id, role: t.role }) !== 'manage') throw fail('Keep yourself as someone who can change it.');
  const have = new Set((await holders(t)).map(k => k.user_id)), g = await keysFor(c.env, next, b.grants, team, have); if (!g.some(k => k.user_id === u.id)) throw fail('That didn’t come through whole. Try again.'); const but = leftOut(b, next, team, have, g);
  const fresh = b.fresh === true, seen = new Map((fresh ? [] : J<{ id: string; name: string }[]>(i.seen, [])).map(s => [s.id, s])); for (const m of team) if (g.some(k => k.user_id === m.id && whole(k.level))) seen.set(m.id, { id: m.id, name: m.name });
  // What it was, still locked, with the keys that open it: 30 days, for whoever may change it, should this save be a mistake or worse.
  const save = crypto.randomUUID(), was = JSON.stringify((await t.db.prepare("SELECT user_id, level, locked FROM pw_grants WHERE item_id=? AND ver=? AND level<>'use'").bind(i.id, i.ver).all<any>()).results);
  // One transaction: the old version put by, the new version, its keys, and the old keys gone. The version is part of the save, so of two at once one is told.
  await t.db.batch([t.db.prepare('INSERT INTO pw_old (item_id,ver,at,by_name,body,grants) SELECT id, ver, ?, ?, body, ? FROM pw_items WHERE id=? AND ver=? AND save=? ON CONFLICT DO NOTHING').bind(now(), u.name, was, i.id, i.ver, i.save),
    t.db.prepare('UPDATE pw_items SET kind=?, name=?, host=?, body=?, ver=?, who=?, mine=?, seen=?, updated_at=?, changed_at=?, save=? WHERE id=? AND ver=? AND save=?').bind(x.kind, x.name, x.host, x.body, ver, x.who, x.mine, JSON.stringify([...seen.values()]), now(), fresh ? now() : i.changed_at, save, i.id, i.ver, i.save),
    t.db.prepare('DELETE FROM pw_grants WHERE item_id=? AND ver<(SELECT ver FROM pw_items WHERE id=?)').bind(i.id, i.id), ...g.map(k => put(t, i.id, save, k))]);
  if (!(await t.db.prepare('SELECT 1 AS ok FROM pw_items WHERE id=? AND save=?').bind(i.id, save).first())) throw fail('Someone else just changed this one. Open it again to see it.', 409);
  const what = [fresh && 'the password', x.who !== i.who || x.mine !== Number(i.mine) ? 'who can use it' : ''].filter(Boolean).join(' and '); await log(t, u, i.id, `${what ? `Changed ${what}` : 'Changed it'}${but}`); c.set('auditNote', x.mine ? 'Changed a private sign-in' : `Changed ${what ? `${what} for` : ''} the sign-in “${x.name}”`.replace(/ {2}/g, ' ')); await tellUnset(c, t, u, next, team, have); return c.json({ ok: true });
});
/** Keys for people who may have it but don't yet: they are new, or started over. Someone who has it presses this, and it is logged. */
passwords.post('/:id/give', async c => {
  const { t, u, i } = await one(c, c.req.param('id'), 'manage'), b = await c.req.json<any>().catch(() => ({})); if (Number(b.ver) !== Number(i.ver)) throw fail('Someone else just changed this one. Open it again to see it.', 409); await opened(c, t, u, b);
  // Only somebody without one that fits: a key a teammate can open is never swapped for one they can't.
  const team = await members(c.env, t) as Member[], has = new Map((await t.db.prepare('SELECT user_id, level, ver FROM pw_grants WHERE item_id=?').bind(i.id).all<any>()).results.map(x => [x.user_id, x])), g = (await keysFor(c.env, i, b.grants, team, new Set((await holders(t)).map(k => k.user_id)))).filter(k => k.user_id !== u.id && !fits(has.get(k.user_id), i, k.level)); if (!g.length) return c.json({ ok: true });
  const seen = new Map(J<{ id: string; name: string }[]>(i.seen, []).map(s => [s.id, s])), names = team.filter(m => g.some(k => k.user_id === m.id)); for (const m of names) if (g.some(k => k.user_id === m.id && whole(k.level))) seen.set(m.id, { id: m.id, name: m.name });
  const took = await t.db.prepare('UPDATE pw_items SET seen=? WHERE id=? AND save=? RETURNING id').bind(JSON.stringify([...seen.values()]), i.id, i.save).first(); if (!took) throw fail('Someone else just changed this one. Open it again to see it.', 409);
  await t.db.batch(g.map(k => put(t, i.id, i.save, k, true))); await log(t, u, i.id, `Gave it to ${names.map(m => m.name).join(', ')}`); c.set('auditNote', `Gave ${names.map(m => m.name).join(', ')} the sign-in “${i.name}”`); return c.json({ ok: true });
});
/** The locked sign-in and this person's key to it. Logged before it is sent, whatever it is for. was: an earlier version, for somebody who may change it now and had it then. */
const WHY: Record<string, string> = { see: 'Opened it', edit: 'Opened it to change it', pass: 'Copied the password', user: 'Copied the user name', code: 'Copied a 2-step code', give: 'Opened it to give someone access' };
passwords.post('/:id/open', async c => {
  const b = await c.req.json<any>().catch(() => ({})), why = String(b.why ?? ''), was = Number(b.was) || 0, { t, u, i, level } = await one(c, c.req.param('id'), was || why === 'give' || why === 'edit' ? 'manage' : 'copy'), said = was ? 'Opened an earlier version' : WHY[why] ?? WHY.see; c.set('auditNote', Number(i.mine) ? 'Opened a private sign-in' : `${said}: the sign-in “${i.name}”`);
  if (was) { const o = await t.db.prepare('SELECT ver, body, grants FROM pw_old WHERE item_id=? AND ver=?').bind(i.id, was).first<any>(), g = J<any[]>(o?.grants, []).find(x => x.user_id === u.id); if (!g) throw fail('That version is gone.', 404); await log(t, u, i.id, said); return c.json({ ver: Number(o.ver), level: g.level, locked: g.locked, body: o.body }); }
  const g = await mineOf(t, u, i.id); if (!fits(g, i, level)) throw fail('You can have this one, but nobody has given you its key yet. Ask whoever shared it to press Give access.', 409);
  await log(t, u, i.id, said); return c.json({ ver: Number(i.ver), level, locked: g.locked, body: i.body });
});
/** The versions put by in the last 30 days that this person could open then and may change now. */
passwords.get('/:id/was', async c => { const { t, u, i } = await one(c, c.req.param('id'), 'manage'); return c.json({ was: (await t.db.prepare('SELECT ver, at, by_name, grants FROM pw_old WHERE item_id=? ORDER BY ver DESC').bind(i.id).all<any>()).results.filter(o => J<any[]>(o.grants, []).some(x => x.user_id === u.id)).map(o => ({ ver: Number(o.ver), at: o.at, by: o.by_name })), days: BACK_DAYS }); });
/** What they did with one that was already open on their screen. Their own screen says so, so it is a record, not a lock. */
passwords.post('/:id/did', async c => { const { t, u, i } = await one(c, c.req.param('id'), 'copy'), what = String((await c.req.json<any>().catch(() => ({}))).what ?? ''); if (!['pass', 'user', 'code'].includes(what)) throw fail('Nothing to note.'); await log(t, u, i.id, WHY[what]); return c.json({ ok: true }); });
passwords.get('/:id/log', async c => { const { t, i } = await one(c, c.req.param('id'), 'manage'); return c.json({ log: (await t.db.prepare('SELECT who, what, at FROM pw_log WHERE item_id=? ORDER BY at DESC, id LIMIT 200').bind(i.id).all<any>()).results }); });
passwords.post('/:id/remove', async c => { const { t, u, i } = await one(c, c.req.param('id'), 'manage'); await opened(c, t, u, await c.req.json<any>().catch(() => ({}))); await t.db.prepare('UPDATE pw_items SET removed_at=?, removed_by=? WHERE id=?').bind(now(), u.name, i.id).run(); await log(t, u, i.id, 'Removed it'); c.set('auditNote', Number(i.mine) ? 'Removed a private sign-in' : `Removed the sign-in “${i.name}”`); return c.json({ ok: true }); });
passwords.get('/removed', async c => { const { t, u } = holder(c); return c.json({ removed: (await t.db.prepare(`SELECT ${COLS} FROM pw_items WHERE removed_at<>'' AND aside='' ORDER BY removed_at DESC`).all<Item>()).results.filter(i => levelOf(i, { id: u.id, role: t.role }) === 'manage').map(i => ({ id: i.id, name: i.name, by: i.removed_by, at: i.removed_at })), days: BACK_DAYS }); });
passwords.post('/:id/back', async c => { const { t, u, i } = await one(c, c.req.param('id'), 'manage', true); await opened(c, t, u, await c.req.json<any>().catch(() => ({}))); await t.db.prepare("UPDATE pw_items SET removed_at='', removed_by='' WHERE id=?").bind(i.id).run(); await log(t, u, i.id, 'Put it back'); c.set('auditNote', Number(i.mine) ? 'Put a private sign-in back' : `Put the sign-in “${i.name}” back`); return c.json({ ok: true }); });

// ---------- for OSMO's browser (livebrowser.ts), which checks whose browser it is ----------
const at = (host: string, saved: string) => saved.split(' ').some(s => !!s && hostHit(host, s));
/** The sign-ins this person could use at this address, names only. near: ones saved for another address of what looks like the same
 *  website, so they can put that right themselves instead of wondering where it went. Those are never filled in. */
export async function forSite(c: Context<any>, host: string) {
  const { t, u } = holder(c), self = { id: u.id, role: t.role }, h = host.toLowerCase(), all = (await t.db.prepare(`SELECT ${COLS} FROM pw_items WHERE removed_at='' AND aside='' AND host<>'' ORDER BY LOWER(name)`).all<Item>()).results.filter(i => levelOf(i, self)), items = all.filter(i => at(h, i.host));
  const near = all.filter(i => !items.includes(i) && i.kind === 'password' && i.host.split(' ').some(s => nextDoor(h, s))).slice(0, 5).map(i => ({ name: i.name, hosts: i.host.split(' '), manage: levelOf(i, self) === 'manage' })); if (!items.length) return { items: [], near };
  const g = new Map((await t.db.prepare('SELECT item_id, level, ver FROM pw_grants WHERE user_id=?').bind(u.id).all<any>()).results.map(x => [x.item_id, x])); return { items: items.map(i => ({ id: i.id, name: i.name, kind: i.kind, ready: fits(g.get(i.id), i, levelOf(i, self)) })), near };
}
/** What this person holds of one, to be locked to their browser on their own device. */
export async function keyFor(c: Context<any>, id: string) {
  const { t, u, i, level } = await one(c, id, 'use'), g = await mineOf(t, u, i.id); if (i.kind !== 'password') throw fail('That one isn’t a user name and password. Take over and sign in with it yourself.'); if (!fits(g, i, level)) throw fail('You can use this one, but nobody has given you its key yet. Ask whoever shared it to press Give access.', 409);
  return { id: i.id, ver: Number(i.ver), level, locked: g.locked as string, name: i.name };
}
/** The locked sign-in and the half the person never gets, for the browser only. */
export async function lockedFor(c: Context<any>, id: string, ver: number) {
  const { t, u, i, level } = await one(c, id, 'use'), g = await mineOf(t, u, i.id); if (i.kind !== 'password' || !fits(g, i, level) || Number(i.ver) !== ver) throw fail('That sign-in just changed. Try again.', 409);
  return { id: i.id, ver: Number(i.ver), level, name: i.name, mine: !!Number(i.mine), body: i.body, half: level === 'use' ? await unseal(c.env, g.half) : '' };
}
export const noteUse = (c: Context<any>, id: string, what: string) => { const { t, u } = holder(c); return log(t, u, id, what); };
