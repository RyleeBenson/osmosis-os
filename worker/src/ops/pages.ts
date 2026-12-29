// Pages for people outside the company: a public page anyone can open, or a private link for one
// person about one job or record. What a page may be made of is in pagespec.ts.
//
// The rules, all enforced here:
// - The AI drafts a page; a person saves it; only an owner publishes it, after reading what it opens and to whom.
// - Visitors have no sign-in. They get the published version only, filled in here field by field; never a whole record.
// - A private link is a long random key, kept only as a hash. It names one record, runs out, can be cancelled, and can
//   be good for one answer.
// - A form makes a new record in one list, or asks for a change to the linked record that a person here accepts.
// - Checks before a form (insurance not expired) run here against the record, not in the visitor's browser.
import { currencySays, cur } from './currency';
import { moneyIs } from './currency-scope';
import { Hono } from 'hono';
import { PLAIN, ownWords } from './words';
import type { Env, User } from '../env';
import { need, isClosed, type Tenant } from './tenant';
import { recordFor, visibleCategories, titleOf, noGuest, callTool, readFields, readValues } from './custom';
import { checkAttachments, saveAttachments, attachmentsFor, attachmentFile, filesOf, dropFiles, listRecord, type AttachIn } from './attach';
import { checkPage, gateStop, rowsFor, opens, pagePrompt, JOB_FACTS, type PageDef, type PageCtx, type FormBlock, type ListBlock } from './pagespec';
import { type Field } from './viewspec';
import { CALC_HELP } from './workedout';
import { keepVersion } from './versions';
import { localToday } from './sample';
import { arrivalsFor } from './arrival';
import { companyDb } from '../db/companies';
import { publicOrigin } from './calendar';
import { pushToUser } from '../push';
import { holdBuild } from './seats';
import { askText, oneLine } from '../asktext';
import { allow, ipOf } from '../guest';
import { hasRoom } from '../limits';
import { isSandbox, SANDBOX_NO_SEND } from '../sandbox-scope';
import { PRODUCT } from '../brand.ts';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const pages = new Hono<Ctx>();
export const outsidePage = new Hono<{ Bindings: Env }>();
listRecord.open = recordFor;
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nowIso = () => new Date().toISOString();
const str = oneLine;
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 12)}`;
export const hashOf = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
export const randomKey = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const LINK_DAYS = [1, 7, 14, 30, 90, 365];
const MAX_PAGES = 300, MAX_LINKS = 10_000, DAY_SENDS = 2000, BODY_MAX = 25_000_000;
const JOB_WORDS: Record<string, string> = { requested: 'Requested', scheduled: 'Scheduled', dispatched: 'On the way', on_site: 'On site', complete: 'Complete', ticketed: 'Complete', invoiced: 'Complete', cancelled: 'Cancelled' };

// ---------------- shared ----------------
async function ctxFrom(db: D1Database): Promise<PageCtx> {
  const rows = (await db.prepare('SELECT id, name, fields FROM custom_categories WHERE archived=0').all<any>()).results;
  return { cats: new Map(rows.map(r => [r.id as string, { name: r.name as string, fields: typedIn(JSON.parse(r.fields || '[]')) }])) };
}
async function jobFacts(db: D1Database, id: string, tz: string) {
  const j = await db.prepare('SELECT j.id, j.number, j.title, j.status, j.req_date, s.name site, s.lsd FROM jobs j LEFT JOIN sites s ON s.id=j.site_id WHERE j.id=?').bind(id).first<any>();
  if (!j) return null;
  const units = (await db.prepare(`SELECT DISTINCT u.unit_no FROM bookings b JOIN units u ON u.id=b.unit_id WHERE b.job_id=? AND b.kind='job' ORDER BY u.unit_no`).bind(id).all<any>()).results.map(u => u.unit_no);
  return { title: j.number as string, data: { number: j.number, work: j.title, status: JOB_WORDS[j.status] ?? 'Scheduled', date: j.req_date, site: j.site || j.lsd || '', units: units.join(', '), arrival: (await arrivalsFor(db, tz, [j])).get(j.id)?.text ?? '' } as Record<string, any> };
}
/** The record a link is about, or null when it is gone. */
async function linkedOf(db: D1Database, about: string, ref: string, tz: string) {
  if (!about) return { title: '', data: {} as Record<string, any> };
  if (about === 'job') return jobFacts(db, ref, tz);
  const r = await db.prepare('SELECT title, data FROM custom_records WHERE id=? AND category_id=?').bind(ref, about).first<any>();
  return r ? { title: r.title as string, data: JSON.parse(r.data || '{}') as Record<string, any> } : null;
}
const listRows = async (db: D1Database, b: ListBlock, today: string) => rowsFor(b,
  (await db.prepare('SELECT id, title, data FROM custom_records WHERE category_id=? ORDER BY updated_at DESC, id LIMIT 5000').bind(b.source).all<any>()).results.map(r => ({ ...JSON.parse(r.data || '{}'), _id: r.id, _title: r.title })), today);

/** Everything a visitor's browser gets. Built field by field from the checked page, so nothing else can ride along. */
async function fillPage(db: D1Database, d: PageDef, ctx: PageCtx, linked: { title: string; data: Record<string, any> }, today: string) {
  const about = d.about === 'job' ? JOB_FACTS : ctx.cats.get(d.about)?.fields ?? [];
  const picked = new Set(d.blocks.flatMap(b => b.type === 'form' && b.pick ? [b.pick] : []));
  const blocks: any[] = [];
  for (const b of d.blocks) {
    if (b.type === 'text') blocks.push({ id: b.id, type: 'text', heading: b.heading, body: b.body });
    if (b.type === 'facts') blocks.push({ id: b.id, type: 'facts', heading: b.heading, facts: b.fields.map(k => { const f = about.find(x => x.key === k)!; return { label: f.label, type: f.type, value: linked.data[k] ?? '' }; }) });
    if (b.type === 'list') {
      const fs = ctx.cats.get(b.source)!.fields, rows = await listRows(db, b, today);
      blocks.push({ id: b.id, type: 'list', heading: b.heading, empty: b.empty ?? 'Nothing here right now.', columns: b.fields.map(k => { const f = fs.find(x => x.key === k)!; return { key: k, label: f.label, type: f.type }; }),
        rows: rows.map(r => ({ ...(picked.has(b.id) ? { id: r._id } : {}), values: Object.fromEntries(b.fields.map(k => [k, r[k] ?? ''])) })) });
    }
    if (b.type === 'form') {
      const fs = ctx.cats.get(b.into === 'linked' ? d.about : b.into)!.fields, stop = gateStop(b, about, linked.data, today);
      blocks.push({ id: b.id, type: 'form', heading: b.heading, note: b.note, button: b.button, pick: b.pick, closed: stop || undefined, waits: b.into === 'linked' || undefined,
        fields: stop ? [] : b.fields.map(x => { const f = fs.find(y => y.key === x.field)!; return { key: f.key, label: f.label, type: f.type, options: f.options, required: !!x.required }; }), files: stop ? undefined : b.files });
    }
  }
  return { heading: d.heading, intro: d.intro, about: linked.title || undefined, blocks };
}
const listsIn = (d: PageDef) => [...new Set([...(d.about && d.about !== 'job' ? [d.about] : []), ...d.blocks.flatMap(b => b.type === 'list' ? [b.source] : b.type === 'form' && b.into !== 'linked' ? [b.into] : [])])];

// ---------------- inside the company ----------------
/** A page this person may work on: every list it reads or writes must be one they can open themselves. */
async function pageFor(c: any, id: string) {
  const t = need(c, 'pages');
  const p = await t.db.prepare('SELECT * FROM outside_pages WHERE id=? AND company_id=?').bind(id, t.company.id).first<any>();
  const seen = new Set((await visibleCategories(c)).rows.map(r => r.id));
  if (!p || !mayOpen(p, seen)) throw fail('That page is not there, or it uses a list that is not shared with you.', 404);
  return { t, p, draft: JSON.parse(p.draft) as PageDef, live: p.live ? JSON.parse(p.live) as PageDef : null };
}
const mayOpen = (p: any, seen: Set<string>) => [p.draft, p.live].filter(Boolean).every(x => listsIn(JSON.parse(x)).every(l => seen.has(l)));
const isOwner = (t: Tenant) => t.role === 'owner' && !t.viewing;
/** A field Ops works out (a margin, say) never reaches a page for people outside. */
const typedIn = (fields: Field[]) => fields.filter(f => f.type !== 'calc');
async function seenCtx(c: any): Promise<PageCtx> { const { rows } = await visibleCategories(c); return { cats: new Map(rows.map(r => [r.id, { name: r.name, fields: typedIn(JSON.parse(r.fields || '[]')) }])) }; }
async function addressOf(c: any, t: Tenant, slug: string) {
  const co = await c.env.DB.prepare('SELECT COALESCE(slug, id) s FROM companies WHERE id=?').bind(t.company.id).first();
  return `${publicOrigin(c.req.url)}/p/${encodeURIComponent((co as any)?.s ?? t.company.id)}/${slug}`;
}

pages.get('/', async c => {
  const t = need(c, 'pages'); const seen = new Set((await visibleCategories(c)).rows.map(r => r.id));
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const rows = (await t.db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM outside_requests r WHERE r.page_id=p.id AND r.status='waiting') waiting,
    (SELECT COUNT(*) FROM outside_requests r WHERE r.page_id=p.id AND r.created_at>=?) sent, (SELECT COUNT(DISTINCT e.visit) FROM outside_events e WHERE e.page_id=p.id AND e.kind='view' AND e.created_at>=?) visits
    FROM outside_pages p WHERE p.company_id=? ORDER BY p.updated_at DESC`).bind(since, since, t.company.id).all<any>()).results.filter(p => mayOpen(p, seen));
  return c.json({ canPublish: isOwner(t), pages: rows.map(p => ({ id: p.id, name: p.name, status: p.status, access: JSON.parse(p.live || p.draft).access, changed: p.status === 'live' && p.live !== p.draft, waiting: Number(p.waiting), sent: Number(p.sent), visits: Number(p.visits), created_by_name: p.created_by_name, updated_at: p.updated_at })) });
});

pages.get('/:id', async c => {
  const { t, p, draft, live } = await pageFor(c, c.req.param('id')); const ctx = await ctxFrom(t.db);
  let problem = '', now: any = null; try { now = opens(checkPage(draft, ctx), ctx); } catch (e) { problem = (e as Error).message; }
  let liveProblem = ''; if (live) try { checkPage(live, ctx); } catch (e) { liveProblem = (e as Error).message; }
  const links = (await t.db.prepare('SELECT * FROM outside_links WHERE page_id=? ORDER BY created_at DESC LIMIT 200').bind(p.id).all<any>()).results;
  const reqs = (await t.db.prepare('SELECT r.*, l.label FROM outside_requests r LEFT JOIN outside_links l ON l.id=r.link_id WHERE r.page_id=? ORDER BY r.created_at DESC LIMIT 100').bind(p.id).all<any>()).results;
  const recs = new Map<string, any>(); for (const id of new Set(reqs.map(r => r.record_id).filter(Boolean))) { const r = await t.db.prepare('SELECT r.title, r.data, cc.slug, cc.fields, cc.name FROM custom_records r JOIN custom_categories cc ON cc.id=r.category_id WHERE r.id=?').bind(id).first<any>(); if (r) recs.set(id as string, r); }
  const files = await attachmentsFor(t, 'outreq', reqs.filter(r => r.status === 'waiting').map(r => r.id), `/api/ops/pages/${p.id}/file`);
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const ev = (await t.db.prepare('SELECT kind, COUNT(*) n, COUNT(DISTINCT visit) v FROM outside_events WHERE page_id=? AND created_at>=? GROUP BY kind').bind(p.id, since).all<any>()).results;
  const n = (k: string, f: 'n' | 'v') => Number(ev.find(e => e.kind === k)?.[f] ?? 0);
  const at = nowIso();
  return c.json({ id: p.id, name: p.name, status: p.status, draft, changed: p.status === 'live' && p.live !== p.draft, opens: now, problem, liveProblem, updated_at: p.updated_at, asked: p.asked,
    published: p.published_at ? { by: p.published_by, at: p.published_at } : null, canPublish: isOwner(t), address: draft.access === 'public' ? await addressOf(c, t, p.slug) : '', aboutName: draft.about === 'job' ? 'Job' : ctx.cats.get(draft.about)?.name ?? '',
    links: links.map(l => ({ id: l.id, label: l.label, once: !!Number(l.once), expires_at: l.expires_at, by: l.created_by_name, created_at: l.created_at, state: l.revoked_at ? 'cancelled' : Number(l.once) && l.used_at ? 'used' : l.expires_at && l.expires_at < at ? 'expired' : 'open' })),
    requests: reqs.map(r => { const rec = recs.get(r.record_id), d = JSON.parse(r.data || '{}'), had = rec ? JSON.parse(rec.data || '{}') : {}, fs = rec ? JSON.parse(rec.fields || '[]') as Field[] : [];
      return { id: r.id, kind: r.kind, status: r.status, from: r.label ?? '', at: r.created_at, record: rec ? { title: rec.title, list: rec.name, link: `/custom/${rec.slug}?record=${r.record_id}` } : null, decided_by: r.decided_by,
        changes: r.status === 'waiting' ? Object.keys(d).map(k => ({ label: fs.find(f => f.key === k)?.label ?? k, type: fs.find(f => f.key === k)?.type ?? 'text', from: had[k] ?? '', to: d[k] })) : [], files: files[r.id] ?? [] }; }),
    counts: { visits: n('view', 'v'), started: n('start', 'v'), sent: n('submit', 'n'), refused: n('refused', 'n'), errors: n('error', 'n') } });
});

/** Make the lists a draft needs, then point the page at them. Returns the page and the ids made, so a failure can undo them. */
async function withNewLists(c: any, t: Tenant, raw: any, lists: any) {
  const made: string[] = []; let json = JSON.stringify(raw ?? {});
  const want = (Array.isArray(lists) ? lists : []).slice(0, 12); if (want.length) need(c, 'custom.build');
  const ready = want.map((l: any) => ({ ref: String(l.ref ?? ''), name: str(l.name, 60), description: str(l.description, 1000), fields: readFields(l.fields) }));
  for (const l of ready) {
    if (!/^new:\d$/.test(l.ref) || !l.name) throw fail('A new list on this page is missing its name.');
    const base = l.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36) || 'list'; let slug = base;
    for (let i = 2; await t.db.prepare('SELECT 1 x FROM custom_categories WHERE slug=?').bind(slug).first(); i++) slug = `${base}-${i}`;
    const id = nid('cc'), now = nowIso();
    await t.db.prepare('INSERT INTO custom_categories (id,slug,name,description,fields,visibility,shared_roles,keep_days,created_by,created_by_name,made_from,archived,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,?)')
      .bind(id, slug, l.name, l.description, JSON.stringify(l.fields), 'private_upward', '[]', null, c.get('user').id, t.actor, 'Made with a page', now, now).run();
    made.push(id); json = json.replaceAll(JSON.stringify(l.ref), JSON.stringify(id));
  }
  return { raw: JSON.parse(json), made };
}
async function saving<T>(t: Tenant, made: string[], go: () => Promise<T>) {
  try { return await go(); } catch (e) { for (const id of made) await t.db.prepare('DELETE FROM custom_categories WHERE id=?').bind(id).run(); throw e; }
}

pages.post('/', async c => {
  const t = need(c, 'pages'); noGuest(c); const b = await c.req.json<any>();
  const name = str(b.name, 60); if (!name) throw fail('Give the page a name.');
  if (Number((await t.db.prepare('SELECT COUNT(*) n FROM outside_pages WHERE company_id=?').bind(t.company.id).first<any>())?.n ?? 0) >= MAX_PAGES) throw fail(`A company can have up to ${MAX_PAGES} pages. Remove one first.`);
  const { raw, made } = await withNewLists(c, t, b.page, b.new_lists);
  return saving(t, made, async () => {
    const def = checkPage(raw, await seenCtx(c)), base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36) || 'page'; let slug = base;
    for (let i = 2; await t.db.prepare('SELECT 1 x FROM outside_pages WHERE company_id=? AND slug=?').bind(t.company.id, slug).first(); i++) slug = `${base}-${i}`;
    const id = nid('op'), now = nowIso();
    await t.db.prepare('INSERT INTO outside_pages (id,company_id,slug,name,draft,asked,created_by,created_by_name,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(id, t.company.id, slug, name, JSON.stringify(def), askText(b.asked), c.get('user').id, t.actor, now, now).run();
    return c.json({ id });
  });
});

/** Change the draft. What visitors see stays as published until an owner publishes again. */
pages.patch('/:id', async c => {
  const { t, p } = await pageFor(c, c.req.param('id')); noGuest(c); const b = await c.req.json<any>();
  const { raw, made } = await withNewLists(c, t, b.page ?? JSON.parse(p.draft), b.new_lists);
  return saving(t, made, async () => {
    const def = checkPage(raw, await seenCtx(c)); await keepVersion(t.db, 'outside_pages', p.id, 'edit', t.actor);
    await t.db.prepare('UPDATE outside_pages SET name=?, draft=?, updated_at=? WHERE id=?').bind(str(b.name, 60) || p.name, JSON.stringify(def), nowIso(), p.id).run();
    return c.json({ ok: true });
  });
});

/** An owner opens the page to the outside. `updated_at` is the draft they read, so a change made meanwhile is never published unread. */
pages.post('/:id/publish', async c => {
  if (!isOwner(need(c, 'ops.read'))) throw fail('Only an owner can publish a page to people outside the company.', 403);
  const { t, p, draft, live } = await pageFor(c, c.req.param('id')); noGuest(c);
  if (isSandbox(t.settings)) throw fail(SANDBOX_NO_SEND, 403);
  if ((await c.req.json<any>()).updated_at !== p.updated_at) throw fail('The page changed since you opened it. Read it again, then publish.', 409);
  const def = checkPage(draft, await ctxFrom(t.db));
  if (live && live.about !== def.about && await t.db.prepare(`SELECT 1 x FROM outside_links WHERE page_id=? AND revoked_at='' LIMIT 1`).bind(p.id).first()) throw fail('Links already sent are about a different kind of record. Cancel them first, or make a new page.', 409);
  await keepVersion(t.db, 'outside_pages', p.id, 'edit', t.actor, 'Before publishing');
  await t.db.prepare(`UPDATE outside_pages SET live=?, draft=?, status='live', published_by=?, published_at=? WHERE id=?`).bind(JSON.stringify(def), JSON.stringify(def), t.actor, nowIso(), p.id).run();
  return c.json({ ok: true, address: def.access === 'public' ? await addressOf(c, t, p.slug) : '' });
});
/** Closing is always safe: the page and every link to it stop working at once. */
pages.post('/:id/close', async c => {
  const { t, p } = await pageFor(c, c.req.param('id')); noGuest(c);
  await keepVersion(t.db, 'outside_pages', p.id, 'edit', t.actor, 'Before closing');
  await t.db.prepare(`UPDATE outside_pages SET status='closed', updated_at=? WHERE id=?`).bind(nowIso(), p.id).run();
  return c.json({ ok: true });
});

/** Take a page away. It is closed and its links cancelled first, so a page put back from history comes back closed. Answers stay in their lists. */
pages.delete('/:id', async c => {
  const { t, p } = await pageFor(c, c.req.param('id')); noGuest(c); const now = nowIso();
  if (p.status !== 'draft' && !isOwner(t)) throw fail('Only an owner can remove a page that has been open.', 403);
  if (await t.db.prepare(`SELECT 1 x FROM outside_requests WHERE page_id=? AND status='waiting' LIMIT 1`).bind(p.id).first()) throw fail('Someone sent a change that is still waiting. Accept it or turn it down first.', 409);
  if (p.status === 'live') await t.db.prepare(`UPDATE outside_pages SET status='closed', updated_at=? WHERE id=?`).bind(now, p.id).run();
  await t.db.prepare(`UPDATE outside_links SET revoked_at=? WHERE page_id=? AND revoked_at=''`).bind(now, p.id).run();
  await keepVersion(t.db, 'outside_pages', p.id, 'remove', t.actor);
  await t.db.prepare('DELETE FROM outside_pages WHERE id=?').bind(p.id).run();
  return c.json({ ok: true });
});

/** The page as a visitor would get it, with the draft. `ref` picks the record for a private page. */
pages.get('/:id/preview', async c => {
  const { t, draft } = await pageFor(c, c.req.param('id')); const ctx = await ctxFrom(t.db), def = checkPage(draft, ctx);
  let ref = str(c.req.query('ref'), 60);
  if (def.about && !ref) ref = def.about === 'job' ? (await t.db.prepare('SELECT id FROM jobs ORDER BY req_date DESC, id LIMIT 1').first<any>())?.id ?? '' : (await t.db.prepare('SELECT id FROM custom_records WHERE category_id=? ORDER BY updated_at DESC, id LIMIT 1').bind(def.about).first<any>())?.id ?? '';
  const linked = await linkedOf(t.db, def.about, ref, t.company.timezone) ?? { title: 'No record yet', data: {} };
  return c.json({ company: t.company.name, preview: true, page: await fillPage(t.db, def, ctx, linked, localToday(t.company.timezone)) });
});

/** Records a private link can be about, newest first, for the picker. */
pages.get('/:id/refs', async c => {
  const { t, live, draft } = await pageFor(c, c.req.param('id')); const about = (live ?? draft).about, q = `%${str(c.req.query('q'), 60).toLowerCase()}%`; if (!about) return c.json({ refs: [] });
  const rows = about === 'job' ? (await t.db.prepare(`SELECT j.id, j.number || ' · ' || j.title || COALESCE(' · ' || cu.name, '') title FROM jobs j LEFT JOIN customers cu ON cu.id=j.customer_id WHERE LOWER(j.number || ' ' || j.title || ' ' || COALESCE(cu.name,'')) LIKE ? ORDER BY j.req_date DESC, j.number DESC LIMIT 50`).bind(q).all<any>()).results
    : (await t.db.prepare('SELECT id, title FROM custom_records WHERE category_id=? AND LOWER(title) LIKE ? ORDER BY updated_at DESC, id LIMIT 50').bind(about, q).all<any>()).results;
  return c.json({ refs: rows });
});

/** Make a private link. It is shown this once: only its hash is kept. Sending it is up to the person. */
pages.post('/:id/links', async c => {
  const { t, p, live } = await pageFor(c, c.req.param('id')); noGuest(c); const b = await c.req.json<any>();
  if (p.status !== 'live' || !live) throw fail('An owner has to publish this page before links to it work.', 409);
  if (live.access !== 'private') throw fail('This page is public. Share its address instead.');
  const label = str(b.label, 80); if (!label) throw fail('Say who the link is for.');
  const days = Number(b.days ?? 30); if (!LINK_DAYS.includes(days)) throw fail('Pick how long the link works from the list.');
  let ref = '';
  if (live.about === 'job') { const v = str(b.ref, 60); ref = (await t.db.prepare('SELECT id FROM jobs WHERE id=? OR UPPER(number)=UPPER(?)').bind(v, v).first<any>())?.id ?? ''; if (!ref) throw fail('Pick the job the link is about.'); }
  else if (live.about) { const { r, cat } = await recordFor(c, str(b.ref, 60)); if (cat.id !== live.about) throw fail('That record is in a different list.'); ref = r.id; }
  if (Number((await t.db.prepare(`SELECT COUNT(*) n FROM outside_links WHERE page_id=? AND revoked_at=''`).bind(p.id).first<any>())?.n ?? 0) >= MAX_LINKS) throw fail('This page has a lot of links already. Cancel some first.');
  const token = `${t.company.id}~${randomKey()}`, id = nid('ol');
  await t.db.prepare('INSERT INTO outside_links (id,page_id,company_id,token_hash,label,ref_id,once,expires_at,created_by_name,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(id, p.id, t.company.id, await hashOf(token), label, ref, b.once ? 1 : 0, new Date(Date.now() + days * 86400_000).toISOString(), t.actor, nowIso()).run();
  return c.json({ id, url: `${publicOrigin(c.req.url)}/l/${encodeURIComponent(token)}` });
});
pages.delete('/:id/links/:link', async c => {
  const { t, p } = await pageFor(c, c.req.param('id')); noGuest(c);
  await t.db.prepare(`UPDATE outside_links SET revoked_at=? WHERE id=? AND page_id=? AND revoked_at=''`).bind(nowIso(), c.req.param('link'), p.id).run();
  return c.json({ ok: true });
});

pages.get('/:id/file/:aid', async c => {
  const { t, p } = await pageFor(c, c.req.param('id'));
  const a = await t.db.prepare(`SELECT a.file_id, a.name FROM attachments a JOIN outside_requests r ON r.id=a.owner_id WHERE a.id=? AND a.owner='outreq' AND r.page_id=?`).bind(c.req.param('aid'), p.id).first<any>();
  return attachmentFile(c.env, t, a, c.req.raw);
});
/** Accept or turn down a change someone outside asked for. Accepting keeps the earlier version of the record. */
pages.post('/:id/requests/:req', async c => {
  const { t, p } = await pageFor(c, c.req.param('id')); noGuest(c); const accept = (await c.req.json<any>()).accept === true;
  const q = await t.db.prepare('SELECT * FROM outside_requests WHERE id=? AND page_id=?').bind(c.req.param('req'), p.id).first<any>();
  if (!q || q.status !== 'waiting') throw fail('That one has already been dealt with.', 409);
  let patch: Record<string, any> = {}, had: any = null, fields: Field[] = [];
  if (accept) {
    had = await recordFor(c, q.record_id); fields = had.fields;
    if (!had.may) throw fail('Only the people who run this list, or an owner, can change its records.', 403);
    patch = readValues(fields, JSON.parse(q.data || '{}'), true);
  }
  const won: any = await t.db.prepare(`UPDATE outside_requests SET status=?, data='{}', decided_by=?, decided_at=? WHERE id=? AND status='waiting'`).bind(accept ? 'accepted' : 'declined', t.actor, nowIso(), q.id).run();
  if (!won.meta?.changes) throw fail('That one has already been dealt with.', 409);
  if (accept) {
    const data = { ...JSON.parse(had.r.data || '{}'), ...patch };
    await keepVersion(t.db, 'custom_records', q.record_id, 'edit', t.actor, `Sent through ${p.name}`);
    await t.db.prepare('UPDATE custom_records SET title=?, data=?, updated_by_name=?, updated_at=? WHERE id=?').bind(titleOf(fields, data), JSON.stringify(data), t.actor, nowIso(), q.record_id).run();
    await t.db.prepare(`UPDATE attachments SET owner='record', owner_id=? WHERE owner='outreq' AND owner_id=?`).bind(q.record_id, q.id).run();
  } else {
    const files = await filesOf(t.db, 'outreq', [q.id]);
    await t.db.prepare(`DELETE FROM attachments WHERE owner='outreq' AND owner_id=?`).bind(q.id).run(); await dropFiles(c.env, t.db, files);
  }
  return c.json({ ok: true });
});

// ---------------- drafting ----------------
const PAGE_TOOL = { name: 'page', description: 'Give the page.', input_schema: { type: 'object', properties: {
  name: { type: 'string', description: 'Short name the company uses for it, up to 40 characters.' },
  page: { type: 'object', description: '{ access: "public"|"private", about: "" | "job" | list id, heading, intro, blocks: [] }' },
  new_lists: { type: 'array', description: 'Only lists the page needs and the company does not have.', items: { type: 'object', properties: { ref: { type: 'string', description: 'new:1, new:2. Use it in the page as the list id.' }, name: { type: 'string' }, description: { type: 'string' }, fields: { type: 'array', items: { type: 'object' } } }, required: ['ref', 'name', 'fields'] } },
  missing: { type: 'string', description: 'Only when part of the ask cannot be done on a page: one plain sentence on what is left out.' },
}, required: ['name', 'page'] } };

/** Draft a page from plain words, or change one. Checked before it comes back; nothing is saved or opened. */
pages.post('/draft', async c => {
  const t = need(c, 'pages'); need(c, 'custom.build'); noGuest(c);
  const b = await c.req.json<any>(), ask = askText(b.ask); if (ask.length < 4) throw fail('Say what the page is for and who it is for.');
  const ctx = await seenCtx(c), was = b.page_id ? (await pageFor(c, String(b.page_id))).draft : null;
  const system = `You design one page that ${t.company.name} gives to people outside the company: customers, clients, suppliers, contractors, auditors.${currencySays()} Use only these blocks. Nothing else can be drawn and nothing runs as code.
${pagePrompt()}

This company's lists (use the id exactly; keys are field names):
${[...ctx.cats].map(([id, v]) => `- ${id} "${v.name}": ${v.fields.map(f => `${f.key} [${f.type}${f.options ? ': ' + f.options.join('|') : ''}${f.required ? ', required' : ''}] "${f.label}"`).join(', ')}`).join('\n') || '- none yet'}
If the page needs a list that is not here, add it to new_lists with ref new:1 and fields {key, label, type, options?, required?, formula?, shows?}. Reuse a list that fits before making one. A field of type calc is worked out by ${PRODUCT} and is for the company only (a margin on a bid): it can be in a new list, but never on the page. ${CALC_HELP}.
Access: "public" only when anyone should be able to open it (a quote request, a booking, a review). Anything about one customer, contractor or job is "private": each person gets their own link about one job or one record, so set about.
Show outsiders the least that does the job. Never show costs, targets, margins, notes meant for staff, other customers or other bidders' answers, and say nothing on the page about them. A form must ask for every required field of its list unless fill sets it. Never ask for passwords, card, bank or government numbers.
When someone must qualify first (insurance, workers' compensation, licence), make the page private about their record and put gates on the form.
${PLAIN} ${ownWords(t.settings)} Never promise a booking, price or time: a person at the company confirms.`;
  const held = await holdBuild(c, b.model); let cost = 0, err = '', out: any = null;
  for (let i = 0; i < 2 && !out; i++) {
    const q = `${ask}${was ? `\n\nChange this page and give the whole page back: ${JSON.stringify(was)}` : ''}${i ? `\n\nYour last page was refused: ${err}. Fix that and call the page tool again.` : ''}`;
    const r = await callTool(c, system, PAGE_TOOL, q, 12_000, held.model).catch(async e => { await held.settle(cost); await held.release(); throw e; }); cost += r.cost;
    try {
      const lists = (Array.isArray(r.d.new_lists) ? r.d.new_lists : []).slice(0, 12).map((l: any) => ({ ref: String(l.ref), name: str(l.name, 60), description: str(l.description, 1000), fields: readFields(l.fields) }));
      const all: PageCtx = { cats: new Map([...ctx.cats, ...lists.map((l: any) => [l.ref, { name: l.name, fields: typedIn(l.fields) }] as [string, any])]) };
      const page = checkPage(r.d.page, all); out = { name: str(r.d.name, 60) || page.heading, page, new_lists: lists, opens: opens(page, all), missing: str(r.d.missing, 1000), asked: ask };
    } catch (e) { err = (e as Error).message; }
  }
  await held.settle(cost); if (!out) { await held.release(); throw fail(`${PRODUCT} could not draw that page (${err}). Try asking for something simpler.`, 422); }
  return c.json(out);
});

// ---------------- outside: no sign-in ----------------
outsidePage.onError((e, c) => { const s = (e as any).status ?? 500; if (s === 500) console.error('outside page', e); return c.json({ error: s === 500 ? 'That did not go through. Try again in a minute.' : e.message }, s as any, { 'cache-control': 'no-store' }); });
interface Open { co: any; db: D1Database; p: any; def: PageDef; ctx: PageCtx; link: any | null; linked: { title: string; data: Record<string, any> }; today: string }
const GONE = 'This link is not open. It may have run out or been cancelled. Ask the person who sent it for a new one.';

export async function company(env: Env, col: 'id' | 'slug', v: string) {
  const co = await env.DB.prepare(`SELECT id, name, timezone, db_binding, settings FROM companies WHERE ${col === 'id' ? 'id' : 'COALESCE(slug, id)'}=?`).bind(v).first<any>(); if (co) moneyIs(co.settings);
  const db = co && !isClosed(co.settings) ? companyDb(env, co.db_binding) : undefined; return co && db ? { co, db } : null;
}
async function finish(co: any, db: D1Database, p: any, link: any | null): Promise<Open> {
  const bad = fail(link ? GONE : 'There is no page at this address.', 404);
  if (!p || p.status !== 'live' || !p.live) throw bad;
  const ctx = await ctxFrom(db); let def: PageDef;
  try { def = checkPage(JSON.parse(p.live), ctx); } catch { throw fail(`This page is not working right now. Contact ${co.name} directly.`, 503); }   // a list it uses changed: closed until an owner looks
  if ((def.access === 'private') !== !!link) throw bad;
  const linked = await linkedOf(db, def.about, link?.ref_id ?? '', co.timezone); if (!linked) throw bad;
  return { co, db, p, def, ctx, link, linked, today: localToday(co.timezone) };
}
async function openPublic(env: Env, coSlug: string, slug: string) {
  const x = /^[\w-]{1,80}$/.test(coSlug) && /^[\w-]{1,60}$/.test(slug) ? await company(env, 'slug', coSlug) : null; if (!x) throw fail('There is no page at this address.', 404);
  return finish(x.co, x.db, await x.db.prepare('SELECT * FROM outside_pages WHERE company_id=? AND slug=?').bind(x.co.id, slug).first<any>(), null);
}
async function openPrivate(env: Env, token: string) {
  const [coId, key] = token.split('~'); if (!coId || !key || key.length < 40 || token.length > 200) throw fail(GONE, 404);
  const x = await company(env, 'id', coId); if (!x) throw fail(GONE, 404);
  const link = await x.db.prepare('SELECT * FROM outside_links WHERE token_hash=? AND company_id=?').bind(await hashOf(token), x.co.id).first<any>();
  if (!link || link.revoked_at || (link.expires_at && link.expires_at < nowIso())) throw fail(GONE, 404);
  return finish(x.co, x.db, await x.db.prepare('SELECT * FROM outside_pages WHERE id=? AND company_id=?').bind(link.page_id, x.co.id).first<any>(), link);
}
const note = (o: Open, kind: string, visit: string, detail = '') => o.db.prepare('INSERT INTO outside_events (id,page_id,link_id,company_id,kind,visit,detail,created_at) VALUES (?,?,?,?,?,?,?,?)')
  .bind(nid('oe'), o.p.id, o.link?.id ?? '', o.co.id, kind, /^[\w-]{8,40}$/.test(visit) ? visit : '', detail.slice(0, 200), nowIso()).run().catch(() => null);
const used = (o: Open) => !!o.link && !!Number(o.link.once) && !!o.link.used_at;
/** Something sent in is counted across every copy of the server; a page that is only opened is counted in this one. */
export const slow = async (c: any, what: string, max: number) => { const key = `page-${what}:${ipOf(c)}`; if (!(what === 'send' ? await hasRoom(c.env, key, max, 3600_000) : allow(key, max, 3600_000))) throw fail('Too many tries from this network in the last hour. Call the company instead.', 429); };
/** The body bytes, refused as soon as they are too big, whatever the browser said their size was. */
export async function readRaw(c: any, max: number): Promise<Buffer> {
  if (Number(c.req.header('content-length') ?? 0) > max) throw fail('Those files are too big. Send fewer, or smaller ones.', 413);
  const rd = c.req.raw.body?.getReader(); if (!rd) throw fail('Nothing came through. Try again.'); const parts: Uint8Array[] = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > max) { await rd.cancel().catch(() => 0); throw fail('Those files are too big. Send fewer, or smaller ones.', 413); } parts.push(value); }
  return Buffer.concat(parts);
}
export async function readBody(c: any, max: number) {
  const got = await readRaw(c, max);
  try { const b = JSON.parse(got.toString('utf8')); if (b && typeof b === 'object') return b; } catch { /* below */ } throw fail('That did not come through. Try again.');
}
/** What the bytes are, not what the sender says they are. */
export function checkBytes(a: AttachIn) {
  const m = /^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/.exec(a.data ?? ''); if (!m) throw fail('Files can be photos (JPEG, PNG, WebP) or PDFs.');
  const h = Buffer.from(m[2].slice(0, 24), 'base64'), is = (s: string, at = 0) => h.subarray(at, at + s.length).toString('latin1') === s;
  const ok = m[1] === 'image/jpeg' ? h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff : m[1] === 'image/png' ? is('\x89PNG') : m[1] === 'image/webp' ? is('RIFF') && is('WEBP', 8) : is('%PDF-');
  if (!ok) throw fail('One of those files is not a photo or a PDF.');
}

const show = async (c: any, o: Open) => c.json({ company: o.co.name, currency: cur(), done: used(o) || undefined, page: used(o) ? { heading: o.def.heading, intro: '', blocks: [] } : await fillPage(o.db, o.def, o.ctx, o.linked, o.today) }, 200, { 'cache-control': 'no-store', 'x-robots-tag': o.link ? 'noindex, nofollow' : 'all' });
outsidePage.get('/link/:token', async c => { await slow(c, 'open', 240); return show(c, await openPrivate(c.env, c.req.param('token'))); });
outsidePage.get('/pub/:co/:slug', async c => { await slow(c, 'open', 240); return show(c, await openPublic(c.env, c.req.param('co'), c.req.param('slug'))); });

/** The page was looked at, started, or hit an error. Nothing about the visitor is kept. */
async function event(c: any, o: Open) { await slow(c, 'event', 240); const b = await readBody(c, 2000); if (['view', 'start', 'error'].includes(b.kind) && allow(`page-events:${o.p.id}`, 5000, 86400_000)) await note(o, b.kind, String(b.visit ?? '')); return c.json({ ok: true }); }
outsidePage.post('/link/:token/event', async c => event(c, await openPrivate(c.env, c.req.param('token'))));
outsidePage.post('/pub/:co/:slug/event', async c => event(c, await openPublic(c.env, c.req.param('co'), c.req.param('slug'))));

async function send(c: any, o: Open) {
  await slow(c, 'send', 20);
  const b = await readBody(c, BODY_MAX), visit = String(b.visit ?? ''), nonce = String(b.nonce ?? ''); if (!/^[\w-]{16,60}$/.test(nonce)) throw fail('Reload the page and try again.');
  const f = o.def.blocks.find(x => x.type === 'form' && x.id === b.form) as FormBlock | undefined; if (!f) throw fail('That form is not on this page any more. Reload it.', 409);
  if (str(b.website)) return c.json({ ok: true, thanks: f.thanks });   // filled in by a bot: accept quietly, keep nothing
  if (await o.db.prepare('SELECT 1 x FROM outside_requests WHERE page_id=? AND nonce=?').bind(o.p.id, nonce).first()) return c.json({ ok: true, thanks: f.thanks });   // a second tap, or a retry after a lost signal
  if (used(o)) throw fail('This link has already been answered.', 410);
  const about = o.def.about === 'job' ? JOB_FACTS : o.ctx.cats.get(o.def.about)?.fields ?? [];
  const stop = gateStop(f, about, o.linked.data, o.today); if (stop) { await note(o, 'refused', visit, stop); throw fail(`${stop}. ${o.co.name} can't take this until that is fixed.`, 409); }
  const change = f.into === 'linked', catId = change ? o.def.about : f.into, fields = o.ctx.cats.get(catId)!.fields;
  // Only what the form asks for is read; anything else sent along is dropped.
  const raw: Record<string, any> = {}, sent = b.values && typeof b.values === 'object' ? b.values : {};
  for (const x of f.fields) { const v = Object.prototype.hasOwnProperty.call(sent, x.field) ? sent[x.field] : ''; if (v !== null && typeof v === 'object') throw fail('That did not come through. Try again.'); if (x.required && (v === '' || v === null || v === undefined)) throw fail(`${fields.find(y => y.key === x.field)!.label} is required.`); if (!change || (v !== '' && v !== null && v !== undefined)) raw[x.field] = v; }
  let row: Record<string, any> | null = null;
  if (f.pick) { const l = o.def.blocks.find(x => x.id === f.pick) as ListBlock; row = (await listRows(o.db, l, o.today)).find(r => r._id === String(b.pick ?? '')) ?? null; if (!row) throw fail('Pick one from the list first. If it is gone, it has been taken.', 409); }
  for (const x of f.fill) raw[x.field] = x.from === 'linked' ? (x.take === '_title' ? o.linked.title : o.linked.data[x.take] ?? '') : row?.[x.take] ?? '';
  const files = checkAttachments(b.files ?? []); if (files.some(a => a.kind !== 'photo' && a.kind !== 'file')) throw fail('Only photos and PDFs can be sent here.');
  if (files.length > (f.files?.max ?? 0)) throw fail(f.files ? `Send up to ${f.files.max} file${f.files.max === 1 ? '' : 's'}.` : 'This form does not take files.'); if (f.files?.required && !files.length) throw fail(`${f.files.label} is required.`); files.forEach(checkBytes);
  const data = readValues(fields, raw, change); if (!Object.values(data).some(v => v !== '') && !files.length) throw fail('Fill in the form first.');
  const day = new Date(Date.now() - 86400_000).toISOString();
  if (Number((await o.db.prepare('SELECT COUNT(*) n FROM outside_requests WHERE page_id=? AND created_at>=?').bind(o.p.id, day).first<any>())?.n ?? 0) >= DAY_SENDS) { await note(o, 'refused', visit, 'Daily limit reached'); throw fail(`This page has had a lot of answers today. Contact ${o.co.name} directly.`, 429); }

  const id = nid('or'), rec = change ? o.link.ref_id : nid('cr'), now = nowIso(), who = `Page: ${o.p.name}`;
  const t = { db: o.db, company: { id: o.co.id }, role: 'customer' } as unknown as Tenant;
  const claim: any = await o.db.prepare('INSERT INTO outside_requests (id,page_id,link_id,company_id,form,kind,category_id,record_id,data,status,nonce,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING')
    .bind(id, o.p.id, o.link?.id ?? '', o.co.id, f.id, change ? 'change' : 'new', catId, rec, change ? JSON.stringify(data) : '{}', change ? 'waiting' : 'new', nonce, now).run();
  if (!claim.meta?.changes) return c.json({ ok: true, thanks: f.thanks });
  let took = false;
  try {
    if (o.link && Number(o.link.once)) { const w: any = await o.db.prepare(`UPDATE outside_links SET used_at=? WHERE id=? AND used_at='' AND revoked_at=''`).bind(now, o.link.id).run(); took = !!w.meta?.changes; if (!took) throw fail('This link has already been answered.', 410); }
    if (!change) await o.db.prepare('INSERT INTO custom_records (id,category_id,title,data,linked_job_id,created_by,created_by_name,updated_by_name,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(rec, catId, titleOf(fields, data), JSON.stringify(data), o.def.about === 'job' ? o.link.ref_id : null, 'outside', who, who, now, now).run();
    await saveAttachments(c.env, t, 'outside', change ? 'outreq' : 'record', change ? id : rec, files);
  } catch (e) {   // all or nothing, so they can press Send again
    const own = change ? 'outreq' : 'record', oid = change ? id : rec, left = await filesOf(o.db, own, [oid]);
    await o.db.prepare('DELETE FROM attachments WHERE owner=? AND owner_id=?').bind(own, oid).run(); await dropFiles(c.env, o.db, left);
    if (!change) await o.db.prepare('DELETE FROM custom_records WHERE id=?').bind(rec).run();
    if (took) await o.db.prepare(`UPDATE outside_links SET used_at='' WHERE id=?`).bind(o.link.id).run();
    await o.db.prepare('DELETE FROM outside_requests WHERE id=?').bind(id).run(); await note(o, 'error', visit, 'Could not be saved'); throw e;
  }
  await note(o, 'submit', visit);
  // Owners and whoever made the page, if they still work here. The note carries no answers: it opens the page in Ops.
  const tell = (await c.env.DB.prepare(`SELECT user_id FROM memberships WHERE company_id=? AND (role='owner' OR (user_id=? AND role IN ('dispatcher','office','sales','manager')))`).bind(o.co.id, o.p.created_by).all()).results as any[];
  for (const m of tell) await pushToUser(c.env, m.user_id, { title: change ? `${o.p.name}: a change to check` : `${o.p.name}: new answer`, body: o.link ? `From ${o.link.label}` : 'From the public page', url: `/pages/${o.p.id}` }).catch(() => 0);
  return c.json({ ok: true, thanks: f.thanks });
}
outsidePage.post('/link/:token', async c => send(c, await openPrivate(c.env, c.req.param('token'))));
outsidePage.post('/pub/:co/:slug', async c => send(c, await openPublic(c.env, c.req.param('co'), c.req.param('slug'))));

/** The demo's one example: a draft, so nothing on the demo is open to the outside. Run by the nightly roll. */
export async function ensureSamplePage(db: D1Database, companyId: string, coName: string) {
  const now = nowIso(), draft = { access: 'private', about: 'job', heading: `Your job with ${coName}`, intro: 'This page shows where your job stands. It stays up to date as the team moves along.', blocks: [
    { id: 'job', type: 'facts', heading: 'Your job', fields: ['number', 'work', 'status', 'date', 'site'] },
    { id: 'help', type: 'text', heading: 'Need to change something?', text: 'Call the office and give them the job number above.' }] };
  await db.prepare(`INSERT INTO outside_pages (id,company_id,slug,name,draft,asked,created_by,created_by_name,created_at,updated_at) VALUES ('op-sample-job',?,'job-status','Job status for a customer',?,'Give a customer a link to see how their job is going','sample','Sample',?,?) ON CONFLICT DO NOTHING`).bind(companyId, JSON.stringify(draft), now, now).run();
}
