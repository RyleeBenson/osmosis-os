// A read-only page for an auditor or a prime contractor (Rylee, 2026-12-16): the dates on file today for the people, vehicles
// and lists an owner picks, behind a private link that runs out and can be cancelled.
// - Only an owner makes one, after seeing exactly what it shows.
// - It shows names, what each work order is and its date. Never a photo, phone, address, licence number, pay or note.
// - Expired ones always show. Anything left off the page for having no date is counted for the owner, not hidden.
// - There is nothing on it to press: the address answers reads only.
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need, type Tenant } from './tenant';
import { coreExpiries, listExpiries, byDate, type Expiry } from './expiries';
import { visibleCategories, noGuest } from './custom';
import { hashOf, randomKey, company, slow } from './pages';
import { isExpiryField, type Field } from './viewspec';
import { asShown } from './workedout';
import { localToday } from './sample';
import { publicOrigin } from './calendar';
import { isSandbox, SANDBOX_NO_SEND } from '../sandbox-scope';

export const auditor = new Hono<{ Bindings: Env; Variables: { user: User; tenant: Tenant } }>();
export const auditorLink = new Hono<{ Bindings: Env }>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nowIso = () => new Date().toISOString();
const DAYS = [1, 7, 14, 30, 90], MAX = 5000;
const CORE: [string, string][] = [['cert', 'Certificates'], ['lic', 'Driver’s licences'], ['cvip', 'inspections'], ['reg', 'Registrations']];
interface Scope { kinds: string[]; people: string[] | null; units: string[] | null }
const ids = (v: unknown) => Array.isArray(v) ? [...new Set(v.map(String))].filter(x => x.length <= 80).slice(0, 1000) : null;

async function lists(c: any) { return (await visibleCategories(c)).rows.filter(r => r.keep_days == null && (JSON.parse(r.fields || '[]') as Field[]).map(asShown).some(isExpiryField)); }   // a list with a keep period holds personal details
async function readScope(c: any, v: any): Promise<Scope> {
  const ok = new Set([...CORE.map(k => k[0]), ...(await lists(c)).map(r => `list:${r.id}`)]), kinds = [...new Set((Array.isArray(v?.kinds) ? v.kinds : []).map(String))].filter(k => ok.has(k as string)) as string[];
  const s = { kinds, people: ids(v?.people), units: ids(v?.units) };
  if (!kinds.length) throw fail('Pick at least one thing to show.'); if ((s.people && !s.people.length && kinds.some(k => ['cert', 'lic'].includes(k))) || (s.units && !s.units.length && kinds.some(k => ['cvip', 'reg'].includes(k)))) throw fail('Pick who or which vehicles to show, or show all of them.');
  return s;
}
/** What the page shows right now, built field by field. */
async function fill(db: D1Database, s: Scope, today: string) {
  const has = (k: string) => s.kinds.includes(k), inP = (id: string) => !s.people || s.people.includes(id), inU = (id: string) => !s.units || s.units.includes(id);
  const core = (await coreExpiries(db, today)).filter(x => has(x.id.slice(0, x.id.indexOf('-'))) && (x.person_id ? inP(x.person_id) : inU(x.unit_id)));
  const row = (x: Expiry) => ({ what: x.what, date: x.date, state: x.due }), groups: { title: string; rows: { name: string; note?: string; items: { what: string; date: string; state: string }[] }[] }[] = [], bare: string[] = [];
  const by = (xs: Expiry[], key: (x: Expiry) => string) => { const m = new Map<string, { name: string; note?: string; items: any[] }>(); for (const x of xs.sort(byDate)) (m.get(key(x)) ?? m.set(key(x), { name: x.name, note: x.note || undefined, items: [] }).get(key(x))!).items.push(row(x)); return m; };
  if (has('cert') || has('lic')) {
    const m = by(core.filter(x => x.person_id), x => x.person_id), people = (await db.prepare(`SELECT id, name FROM people WHERE status<>'inactive'`).all<any>()).results.filter(p => inP(p.id));
    if (has('cert')) for (const t of (await db.prepare(`SELECT name, person_id FROM certifications WHERE expires IS NULL OR expires=''`).all<any>()).results) { const p = people.find(p => p.id === t.person_id); if (p) (m.get(p.id) ?? m.set(p.id, { name: p.name, items: [] }).get(p.id)!).items.push({ what: t.name, date: '', state: 'no expiry' }); }
    bare.push(...people.filter(p => !m.has(p.id)).map(p => p.name)); groups.push({ title: 'People', rows: [...m.values()].sort((a, b) => a.name.localeCompare(b.name)) });
  }
  if (has('cvip') || has('reg')) {
    const m = by(core.filter(x => x.unit_id), x => x.unit_id), units = (await db.prepare(`SELECT id, unit_no FROM units WHERE status<>'retired'`).all<any>()).results.filter(u => inU(u.id));
    bare.push(...units.filter(u => !m.has(u.id)).map(u => u.unit_no)); groups.push({ title: 'Vehicles and equipment', rows: [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })) });
  }
  for (const k of s.kinds.filter(k => k.startsWith('list:'))) {
    const cat = await db.prepare('SELECT id, name, slug, fields FROM custom_categories WHERE id=? AND archived=0 AND keep_days IS NULL').bind(k.slice(5)).first<any>(); if (!cat) continue;
    groups.push({ title: cat.name, rows: [...by(await listExpiries(db, cat, today), x => x.ref).values()] });
  }
  const items = groups.flatMap(g => g.rows.flatMap(r => r.items)), n = (d: string) => items.filter(i => i.state === d).length;
  return { groups: groups.filter(g => g.rows.length), counts: { total: items.length, expired: n('expired'), soon: n('within 30 days') }, bare };
}

auditor.get('/', async c => {
  const t = need(c, 'auditor'), now = nowIso(), rows = (await t.db.prepare('SELECT * FROM auditor_links WHERE company_id=? ORDER BY created_at DESC LIMIT 100').bind(t.company.id).all<any>()).results;
  const all = (q: string) => t.db.prepare(q).all<any>().then(r => r.results);
  return c.json({ days: DAYS, kinds: [...CORE.map(([id, label]) => ({ id, label })), ...(await lists(c)).map(r => ({ id: `list:${r.id}`, label: r.name }))],
    people: await all(`SELECT id, name FROM people WHERE status<>'inactive' ORDER BY name`), units: await all(`SELECT id, unit_no name FROM units WHERE status<>'retired' ORDER BY unit_no`),
    links: rows.map(r => ({ id: r.id, label: r.label, expires_at: r.expires_at, opens: Number(r.opens), last_open_at: r.last_open_at, by: r.created_by_name, created_at: r.created_at, state: r.revoked_at ? 'cancelled' : r.expires_at < now ? 'ended' : 'open' })) });
});
auditor.post('/preview', async c => { const t = need(c, 'auditor'), s = await readScope(c, (await c.req.json<any>()).scope); return c.json(await fill(t.db, s, localToday(t.company.timezone))); });
auditor.post('/', async c => {
  const t = need(c, 'auditor'); noGuest(c); if (t.viewing) throw fail('You are viewing as another role. Go back to your own view first.', 403); if (isSandbox(t.settings)) throw fail(SANDBOX_NO_SEND, 403);
  const b = await c.req.json<any>(), label = String(b.label ?? '').trim().slice(0, 80), days = Number(b.days); if (label.length < 2) throw fail('Say who the link is for.'); if (!DAYS.includes(days)) throw fail('Pick how long the link works.');
  const s = await readScope(c, b.scope), now = nowIso(); if (Number((await t.db.prepare(`SELECT COUNT(*) n FROM auditor_links WHERE company_id=? AND revoked_at='' AND expires_at>?`).bind(t.company.id, now).first<any>())?.n ?? 0) >= MAX) throw fail('There are too many open links. Cancel some first.');
  const token = `${t.company.id}~${randomKey()}`, id = `al-${crypto.randomUUID().slice(0, 12)}`;
  await t.db.prepare('INSERT INTO auditor_links (id,company_id,label,scope,token_hash,expires_at,created_by_name,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(id, t.company.id, label, JSON.stringify(s), await hashOf(token), new Date(Date.now() + days * 86400_000).toISOString(), t.actor, now).run();
  return c.json({ id, url: `${publicOrigin(c.req.url)}/auditor/${encodeURIComponent(token)}` });
});
auditor.post('/:id/cancel', async c => {
  const t = need(c, 'auditor'); noGuest(c); const r: any = await t.db.prepare(`UPDATE auditor_links SET revoked_at=? WHERE id=? AND company_id=? AND revoked_at=''`).bind(nowIso(), c.req.param('id'), t.company.id).run();
  if (!r.meta?.changes) throw fail('That link is already cancelled.', 409); return c.json({ ok: true });
});

auditorLink.onError((e, c) => { const s = (e as any).status ?? 500; if (s === 500) console.error('auditor link', e); return c.json({ error: s === 500 ? 'This page did not load. Try again in a minute.' : e.message }, s as any, { 'cache-control': 'no-store' }); });
const GONE = 'This link is not open. It may have run out or been cancelled. Ask the company for a new one.';
auditorLink.get('/:token', async c => {
  await slow(c, 'open', 240); const token = c.req.param('token'), [coId, key] = token.split('~'); if (!coId || !key || key.length < 40 || token.length > 200) throw fail(GONE, 404);
  const x = await company(c.env, 'id', coId), now = nowIso(), l = x && await x.db.prepare('SELECT * FROM auditor_links WHERE token_hash=? AND company_id=?').bind(await hashOf(token), coId).first<any>(); if (!x || !l || l.revoked_at || l.expires_at < now) throw fail(GONE, 404);
  const { bare, ...page } = await fill(x.db, JSON.parse(l.scope), localToday(x.co.timezone));
  await x.db.prepare('UPDATE auditor_links SET opens=opens+1, last_open_at=? WHERE id=?').bind(now, l.id).run().catch(() => 0);
  return c.json({ company: x.co.name, label: l.label, at: now, until: l.expires_at, ...page }, 200, { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' });
});
