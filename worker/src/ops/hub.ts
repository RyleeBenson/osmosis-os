// The home of a company that starts from sign-up (Rylee, 2026-12-23): one page of the company's own categories, with a card
// for each thing it made or keeps, and nothing else. "It shouldn't be like a set list": a card is here because there is
// something behind it, or because someone put it here from the ready-made ones.
//
//   settings.hub = { cats: [{ id, name, items: [ref] }], off: [ref] }     what an owner arranged; without it, the older Home
//   settings.hub.cards = { [ref]: { size, tone, photo } }, settings.hub.look = { title, paper, photo, cards, corners }     how an owner set it out
//   ref          tool:<id> · build:<id> · list:<id> · view:<id> · dash:<id> · skill:<id> · screen:/people
//
// A thing nobody placed goes to the category its kind belongs to, so new things turn up by themselves. `off` holds what an
// owner took off the page; it is still in the app, only not here. This is a page, never a permission: every card is checked
// against the person's own role, and what it opens checks again.
import { cur } from './currency';
import { Hono, type Context } from 'hono';
import type { Env, User } from '../env';
import { can, isCrew, ROLES, type Tenant } from './tenant';
import { isGuest } from '../guest';
import { SCREENS, menuAdd, screenOf } from './screens';
import { inUse, menuInUse } from './menu';
import { lineFor, relabel, vocab } from './words';
import { visibleCategories, seeViews } from './custom';
import { keepVersion } from './versions';
import { logEvent } from './timeline';
import { localToday } from './sample';
import { Folders } from './vault';
import { startersFor, installStarter, starterCover } from './builder/starters';
import { planFor, onFree, builderOn, opensTool } from './builder/routes';
import { oneLine } from '../asktext';
import { coverOf, making, nowOf } from './builder/stages';
import { ONLINE } from './builder/publish';
import { words as short } from './builder/agent';   // ends at a sentence or a word; oneLine refuses long text, and a page must never be refused
import { hubOf, NEW_HUB, PAPERS, SIZES, TONES, STYLES, DENSITIES, CORNERS, type CardLook, type Hub, type HubCat, type PageLook } from './page';
import { lookOf } from './builder/ownlook';
import { MAX_SKILLS, SKILL_MAX, skillRows, skillsFor } from './skills';
import { dashesFor } from '../dash';
import { hasThings, isShown, ownerOpens, readGiven } from './given';
import { KNOWN_OUTSIDE } from './outside';
import { calendarEvents } from './calendar';
export { hubOf, NEW_HUB };

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const hub = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 10)}`;
const J = (s: any, d: any) => { try { return JSON.parse(s || ''); } catch { return d; } };
const REF = /^(tool|build|list|view|dash|skill|conn):[\w.:-]{1,100}$|^screen:\/[a-z][a-z/-]{0,30}$/;
const MAX_CATS = 30, MAX_ITEMS = 120;
const HEX = /^#[0-9a-f]{6}$/i;
/** Map built-in core screens to external integrations that can populate or replace them. */
const SCREEN_CONNECTORS: Record<string, string[]> = {
  '/customers': ['stripe', 'hubspot', 'jobber', 'quickbooks'],
  '/invoices': ['stripe', 'paypal', 'quickbooks', 'sage'],
  '/quotes': ['jobber', 'hubspot', 'quickbooks'],
  '/calendar': ['google', 'microsoft', 'calendly', 'gcal'],
  '/files': ['google', 'microsoft', 'dropbox', 'box', 'notion'],
  '/tasks': ['linear', 'asana', 'clickup', 'monday', 'notion'],
  '/jobs': ['jobber', 'linear', 'monday', 'asana'],
  '/prices': ['stripe', 'quickbooks'],
  '/team': ['slack'],
  '/sales/pipeline': ['hubspot'],
  '/ads': ['meta', 'youtube', 'tiktok', 'canva'],
  '/pages': ['webflow', 'cloudflare'],
};
const MODULE_SCREENS: Record<string, string[]> = {
  scheduling: ['/board', '/calendar'],
  vehicles: ['/fleet'],
  people: ['/people'],
  jobs: ['/jobs'],
  tickets: ['/tickets'],
  invoices: ['/invoices', '/prices'],
};

/** Where a kind of thing goes when nobody placed it. */
const HOME_OF: Record<string, string> = { '/customers': 'customers', '/quotes': 'customers', '/prices': 'customers', '/invoices': 'customers', '/finance': 'customers', '/spend': 'customers', '/inbox': 'customers', '/calls': 'customers', '/tasks': 'customers', '/sales/pipeline': 'customers', '/ads': 'customers', '/pages': 'customers',
  '/people': 'team', '/team': 'team', '/files': 'team', '/passwords': 'team', '/timesheets': 'team', '/stock': 'team', '/fleet': 'team', '/renewals': 'team', '/records': 'team', '/safety': 'team', '/live': 'team', '/agents': 'team', '/prompts': 'team', '/connections': 'team' };
const homeOf = (ref: string) => ref.startsWith('screen:') ? HOME_OF[ref.slice(7)] ?? 'work' : 'work';

/** The ready-made ones, by what they are for. */
const PREMADE: [string, string, string[]][] = [
  ['work', 'Day to day', ['/jobs', '/board', '/calendar', '/tickets', '/rentals', '/alerts', '/dash', '/calculators']],
  ['customers', 'Customers', ['/customers', '/quotes', '/tasks', '/sales/pipeline', '/inbox', '/calls', '/pages', '/ads']],
  ['money', 'Money', ['/prices', '/invoices', '/finance', '/spend', '/scheduled']],
  ['team', 'Team', ['/people', '/team', '/timesheets', '/sheets', '/renewals', '/safety', '/live', '/agents', '/prompts']],
  ['things', 'Stock and equipment', ['/stock', '/scan', '/fleet', '/sitemap']],
  ['files', 'Files and paperwork', ['/files', '/passwords', '/records', '/capture', '/connections']],
];
const GROUP_TO: Record<string, string> = { money: 'customers', things: 'team', files: 'team' };
const PRICES = { to: '/prices', label: 'Price list', d: 'What you charge, used in every quote and invoice', perm: 'billing' as string | undefined, area: undefined as string | undefined };
const screen = (to: string) => to === '/prices' ? PRICES : screenOf(to);
const CREW_BLOCKED = /^\/(customers|people|jobs|home|finance|quotes|sales|prices)/;   // web/src/main.tsx has the same list for the menu
function mayScreen(t: Tenant, to: string) {
  const s = screen(to); if (!s || to === '/home') return false;
  if (s.area && t.settings.areasOff?.includes(s.area)) return false;
  const hiddenMods: string[] = Array.isArray((t.settings as any)?.hub?.look?.hiddenModules) ? (t.settings as any).hub.look.hiddenModules : [];
  if (hiddenMods.some(m => MODULE_SCREENS[m]?.includes(to))) return false;
  if (to === '/agents' && !(t.settings as any).aiSeats) return false;
  if (to === '/passwords' && !(t.settings as any).passwordsOn) return false;
  return (!s.perm || can(t.role, s.perm)) && !(isCrew(t.role) && CREW_BLOCKED.test(to));
}
const label = (t: Tenant, to: string) => to === '/fleet' ? cap(vocab(t.settings).vehicles) : relabel(vocab(t.settings), screen(to)!.label);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface ConnectedInfo { id: string; known: string; name: string; status: string; host: string; fresh: number; toolCount: number; readCount: number; writeCount: number; roles: string[] }
export interface Card { ref: string; kind: string; title: string; line: string; to: string; count?: number; peek?: any[]; /** Used before, with nothing coming up: said in place of what it is for. */ now?: string; look?: CardLook; cover?: string; /** While it is being built: what it looks like so far. */ pic?: string; state?: 'building' | 'waiting' | 'stopped' | 'new' | 'next'; /** A website that is on the internet now. */ online?: true; body?: string; /** Matching connected integration(s) for empty screens or live connector widget cards. */ connected?: { id: string; name: string; known: string; status: string }[]; /** For an owner: who else can open it, in a word or two. */ who?: string; roles?: string[] }
const isOwner = (c: Context<Ctx>) => { const t = c.get('tenant'); return t.role === 'owner' && !t.viewing && !isGuest(c.get('user')); };
function asOwner(c: Context<Ctx>) { if (!isOwner(c)) throw fail('Only an owner can change this page.', 403); return c.get('tenant'); }

/** Screens drawn from the company's own rows: how many, and the first few, for the picture on the card. */
const PEEKS: Record<string, (t: Tenant) => Promise<{ n: number; rows: any[] }>> = (() => {
  const q = (count: string, rows: string) => async (t: Tenant) => {
    const [n, r] = await Promise.all([t.db.prepare(count).first<any>(), t.db.prepare(rows).all<any>()]); return { n: Number(n?.n ?? 0), rows: r.results };
  };
  return {
    '/people': q(`SELECT COUNT(*) n FROM people WHERE status<>'inactive'`, `SELECT name, position AS sub FROM people WHERE status<>'inactive' ORDER BY created_at, name LIMIT 7`),
    '/customers': q('SELECT COUNT(*) n FROM customers', 'SELECT name FROM customers ORDER BY name LIMIT 12'),
    '/prices': q('SELECT COUNT(*) n FROM price_items WHERE active=1', `SELECT label AS name, rate AS amount, uom AS sub FROM price_items WHERE active=1 AND customer_id='' ORDER BY rate DESC LIMIT 6`),
    '/fleet': q(`SELECT COUNT(*) n FROM units WHERE status<>'retired'`, `SELECT unit_no AS name, TRIM(make || ' ' || model) AS sub FROM units WHERE status<>'retired' ORDER BY unit_no LIMIT 6`),
    '/stock': q('SELECT (SELECT COUNT(*) FROM items)+(SELECT COUNT(*) FROM assets) n', 'SELECT name, sub FROM (SELECT name, uom AS sub, created_at FROM items UNION ALL SELECT name, kind AS sub, created_at FROM assets) z ORDER BY created_at, name LIMIT 12'),
    '/rentals': q('SELECT COUNT(*) n FROM rental_items WHERE active=1', `SELECT name, COALESCE(NULLIF(price_day,0),NULLIF(price_month,0),NULLIF(price_week,0),NULLIF(price_once,0)) AS amount,
      CASE WHEN COALESCE(price_day,0)<>0 THEN 'day' WHEN COALESCE(price_month,0)<>0 THEN 'month' WHEN COALESCE(price_week,0)<>0 THEN 'week' ELSE '' END AS per FROM rental_items WHERE active=1 ORDER BY name LIMIT 6`),
    '/quotes': q('SELECT COUNT(*) n FROM quotes', 'SELECT q.title AS name, q.total AS amount, cu.name AS sub FROM quotes q LEFT JOIN customers cu ON cu.id=q.customer_id ORDER BY q.updated_at DESC LIMIT 4'),
    '/invoices': q('SELECT COUNT(*) n FROM invoices', 'SELECT i.number AS name, i.total AS amount, cu.name AS sub FROM invoices i LEFT JOIN customers cu ON cu.id=i.customer_id ORDER BY i.created_at DESC LIMIT 4'),
  };
})();
async function peek(c: Context<Ctx>, to: string): Promise<{ n: number; rows: any[] } | null> {
  const t = c.get('tenant');
  if (to === '/jobs') {
    const day = localToday(t.company.timezone), n = await t.db.prepare('SELECT COUNT(*) n FROM jobs').first<any>();
    return { n: Number(n?.n ?? 0), rows: (await t.db.prepare(`SELECT j.title AS name, j.req_date AS day, cu.name AS sub FROM jobs j LEFT JOIN customers cu ON cu.id=j.customer_id WHERE j.status<>'cancelled' ORDER BY CASE WHEN j.req_date>=? THEN 0 ELSE 1 END, j.req_date LIMIT 5`).bind(day).all<any>()).results };
  }
  if (to === '/files') {
    // Company folders this person may open, newest files first. Files on a job or in a chat are not counted here.
    const folders = await Folders.load(t.db), u = c.get('user').id, mine = [...folders.byId.keys()].filter(id => folders.canView(t, u, id));
    if (!mine.length) return { n: 0, rows: [] };
    const all = (await t.db.prepare(`SELECT name, folder_id FROM vault_files WHERE folder_id IN (${mine.map(() => '?').join(',')}) ORDER BY created_at DESC LIMIT 2000`).bind(...mine).all<any>()).results;
    return { n: all.length, rows: all.slice(0, 7).map(f => ({ name: f.name })) };
  }
  return PEEKS[to] ? PEEKS[to](t) : null;
}

/** Screens that had nothing to draw on their card (2026-12-28: the board and the calendar were empty boxes): what is coming up on
 *  them, or a line that says nothing is. The same records the screen itself opens with, for the same role. Crew get none: their own
 *  day is one press away, and these read across the whole company. */
async function glance(c: Context<Ctx>, to: string): Promise<{ n?: number; rows: any[]; say?: string } | null> {
  const t = c.get('tenant'); if (isCrew(t.role) || t.role === 'customer') return null;
  const any = async (sql: string, said: string) => await t.db.prepare(sql).first<any>() ? { say: said } : {};   // only a screen somebody has used is said to be quiet
  const day = localToday(t.company.timezone), later = (n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10), all = async (s: string, ...a: unknown[]) => (await t.db.prepare(s).bind(...a).all<any>()).results;
  if (to === '/board') {
    const rows = await all(`SELECT b.start_at, b.kind, b.note, j.id AS job, j.title, u.unit_no FROM bookings b LEFT JOIN jobs j ON j.id=b.job_id LEFT JOIN units u ON u.id=b.unit_id WHERE b.end_at>=? AND b.start_at<? AND (j.id IS NULL OR j.status<>'cancelled') ORDER BY b.start_at, u.unit_no LIMIT 40`, `${day}T00:00`, `${later(15)}T00:00`);
    // One line for each piece of work on a day, however many vehicles are on it.
    const by = new Map<string, any>();
    for (const r of rows) { const at = String(r.start_at).slice(0, 10) < day ? day : String(r.start_at).slice(0, 10), k = `${at} ${r.job ?? r.note ?? r.kind}`, x = by.get(k); if (x) { if (r.unit_no && !x.on.includes(r.unit_no)) x.on.push(r.unit_no); } else by.set(k, { name: r.title || r.note || (r.kind === 'maintenance' ? 'In the shop' : 'Booked'), day: at, on: r.unit_no ? [r.unit_no] : [] }); }
    return { rows: [...by.values()].slice(0, 6).map(({ on, ...x }) => ({ ...x, sub: on.length > 2 ? `${on[0]} and ${on.length - 1} more` : on.join(', ') })), ...(by.size ? {} : await any('SELECT 1 x FROM bookings LIMIT 1', 'Nothing booked in the next two weeks')) };
  }
  if (to === '/calendar') {
    const xs = (await calendarEvents(t.db, day, later(14), t)).filter(x => x.kind !== 'expiry').map(x => ({ name: x.title, day: x.date < day ? day : x.date, sub: x.start ?? '' })).sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : a.sub < b.sub ? -1 : 1);
    return { rows: xs.slice(0, 6), ...(xs.length ? {} : await any('SELECT 1 x FROM jobs LIMIT 1', 'Nothing on it in the next two weeks')) };
  }
  if (to === '/tickets') {
    const n = await t.db.prepare(`SELECT COUNT(*) n FROM field_tickets WHERE status<>'void'`).first<any>();
    return { n: Number(n?.n ?? 0), rows: (await all(`SELECT k.number, k.work_date AS day, k.status, c.name FROM field_tickets k LEFT JOIN customers c ON c.id=k.customer_id WHERE k.status<>'void' ORDER BY CASE WHEN k.status IN ('submitted','signed') THEN 0 ELSE 1 END, k.work_date DESC, k.number DESC LIMIT 5`)).map(r => ({ name: r.name || r.number, day: r.day, sub: ['submitted', 'signed'].includes(r.status) ? 'To approve' : r.name ? r.number : '' })) };
  }
  if (to === '/tasks') {
    const mine = `done_at='' AND (owner_user_id=? OR owner_user_id IS NULL)`, u = c.get('user').id, n = await t.db.prepare(`SELECT COUNT(*) n FROM tasks WHERE ${mine}`).bind(u).first<any>();
    return { n: Number(n?.n ?? 0), rows: await all(`SELECT k.title AS name, k.due_date AS day, c.name AS sub FROM (SELECT * FROM tasks WHERE ${mine}) k LEFT JOIN customers c ON c.id=k.customer_id ORDER BY k.due_date, k.due_time LIMIT 5`, u), ...(Number(n?.n) ? {} : await any('SELECT 1 x FROM tasks LIMIT 1', 'Nothing left to follow up')) };
  }
  if (to === '/sales/pipeline') {
    const open = `stage NOT IN ('won','lost')`, n = await t.db.prepare(`SELECT COUNT(*) n FROM opportunities WHERE ${open}`).first<any>();
    return { n: Number(n?.n ?? 0), rows: await all(`SELECT name, value AS amount, next_step AS sub FROM opportunities WHERE ${open} ORDER BY COALESCE(value,0) DESC, name LIMIT 5`) };
  }
  return null;
}

/** What tells one record of a list from the next, for the picture on its card: the class in a timetable, not its weekday.
 *  A list with something coming up (bookings, visits, renewals) gives the next ones with their day, soonest first. */
export function namesIn(fields: any[], rows: any[], today = ''): { name: string; day?: string }[] {
  const val = (r: any, k: string) => String(r[k] ?? '').trim(), vals = (k: string) => rows.map(r => val(r, k)).filter(Boolean), dull = /^(mon|tues|wednes|thurs|fri|satur|sun)day$|^[\d\s:.,/$%-]*( ?[ap]\.?m\.?)?$/i;
  const codeVal = /^[A-Z]{1,5}[-#]?\d{2,}$/i, codeLbl = /\b(stock|sku|code|vin|id)\b|#|\bno\.?$/i;
  const good = fields.filter(f => !f.type || ['text', 'person', 'customer', 'choice'].includes(f.type)).map((f, i) => {
    const v = vals(f.key), own = v.filter(x => !dull.test(x) && !/@/.test(x));
    const isCode = codeLbl.test(f.label ?? f.key) || (own.length > 0 && own.filter(x => codeVal.test(x)).length > own.length / 2);
    return { k: f.key, n: own.length < rows.length / 2 ? 0 : new Set(own).size * (isCode ? 0.35 : (i ? 1 : 1.5)) * (/name|title|class|item|member|client|customer|what(?!.*\bfor\b)/i.test(f.label ?? f.key) ? 2 : 1) };
  }).sort((a, b) => b.n - a.n)[0];
  const key = good?.n ? good.k : fields[0]?.key; if (!key) return [];
  const ahead = (k: string) => rows.filter(r => /^\d{4}-\d\d-\d\d/.test(val(r, k)) && val(r, k).slice(0, 10) >= today && val(r, key)), on = today ? fields.filter(f => f.type === 'date' && f.key !== key).find(f => ahead(f.key).length > 1)?.key : undefined;
  if (on) return ahead(on).map(r => ({ name: val(r, key), day: val(r, on).slice(0, 10) })).sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : 0).slice(0, 5);
  return [...new Set(vals(key))].slice(0, 12).map(name => ({ name }));
}

/** A checklist kept word for word often starts with its own name ("How we close a month at Fennel & Finch", "Cinder & Coyle, how we roast"); the card has that underneath already. */
const says = (title: string, body: string) => { const [first, ...rest] = body.trim().split('\n'), bare = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); return rest.join('').trim() && (bare(first) === bare(title) || ` ${bare(first)} `.includes(` ${bare(title)} `) && first.trim().length < 90 && !/[.!?]$/.test(first.trim())) ? rest.join('\n').trim() : body; };
/** Its numbered steps, first line of each, for the card to draw. Written as prose, it has none and the card shows its words. */
const steps = (body: string) => { const xs = body.split('\n').flatMap(l => l.match(/^\s*\d{1,2}[.)]\s+(.+)/)?.[1] ?? []); return xs.length > 1 ? xs.map(x => ({ name: x.split(/(?<=[.!?])\s/)[0].replace(/\.$/, '').slice(0, 90) })) : undefined; };

/** Load linked external integrations safely (read-only metadata only, never secrets). */
async function linkedInfo(env: Env, t: Tenant, owner: boolean): Promise<ConnectedInfo[]> {
  try {
    const r = await env.DB.prepare('SELECT id, known, name, status, host, tools, roles FROM outside_tools WHERE company_id=? ORDER BY created_at').bind(t.company.id).all<any>();
    return r.results.filter(x => owner || (J(x.roles, []) as string[]).includes(t.role)).map(x => {
      const ts: any[] = J(x.tools, []);
      return { id: String(x.id), known: String(x.known || ''), name: String(x.name || ''), status: String(x.status || ''), host: String(x.host || ''), fresh: ts.filter(z => z?.news).length, toolCount: ts.length, readCount: ts.filter(z => z?.mode === 'free').length, writeCount: ts.filter(z => z?.mode === 'ask').length, roles: J(x.roles, []) };
    });
  } catch { return []; }
}

/** Everything this person could have on the page: what exists and is open to them. */
async function things(c: Context<Ctx>, h: Hub) {
  const t = c.get('tenant'), u = c.get('user'), owner = isOwner(c), placed = new Set([...h.cats.flatMap(x => x.items), ...h.off]), out = new Map<string, Card>();
  const put = (x: Card) => out.set(x.ref, x);
  const screens = SCREENS.flatMap(s => s[1]).map(s => s.to).concat('/prices').filter(to => mayScreen(t, to));
  // A screen that keeps nothing to look at yet (a calendar, a board) is only here when someone put it here.
  const drawn = screens.filter(to => PEEKS[to] || to === '/jobs' || to === '/files'), rest = screens.filter(to => !drawn.includes(to));
  const [peeks, used, tools, builds, cats, views, dash, skills, links] = await Promise.all([
    Promise.all(drawn.map(async to => [to, await peek(c, to)] as const)),
    inUse(c.env.DB, t.db, t.company.id, rest.filter(to => to !== '/records')).catch(() => [] as string[]),
    t.db.prepare(`SELECT bt.*, (SELECT id FROM builder_versions v WHERE v.tool_id=bt.id ORDER BY n DESC LIMIT 1) AS newest FROM builder_tools bt WHERE status='on' ORDER BY created_at`).all<any>().then(r => r.results),
    owner ? t.db.prepare(`SELECT id, tool_id, ask, status, plan, log, why FROM builder_builds WHERE status IN ('planning','planned','running','stopped') AND NOT EXISTS (SELECT 1 FROM builder_tools gone WHERE gone.id=builder_builds.tool_id AND gone.status='removed') ORDER BY created_at DESC LIMIT 30`).all<any>().then(r => r.results) : [],
    can(t.role, 'custom') ? visibleCategories(c).then(r => r.rows) : [],
    can(t.role, 'custom') ? seeViews(c) : [],
    dashesFor(c.env, t, t.viewing ? '' : u.id),
    skillRows(t),
    linkedInfo(c.env, t, owner),
  ]);
  const webs = new Set(owner ? (await t.db.prepare(ONLINE).all<any>()).results.map(x => x.tool_id) : []);
  const hintFor = (to: string) => { const ks = SCREEN_CONNECTORS[to]; if (!ks) return undefined; const hit = links.filter(l => ks.includes(l.known) && l.status !== 'new').map(l => ({ id: l.id, name: l.name, known: l.known, status: l.status })); return hit.length ? hit : undefined; };
  for (const x of tools) {
    const live = !!x.live_version, may = live && opensTool(t, x);
    if (may || (owner && x.newest)) put({ ref: `tool:${x.id}`, kind: 'tool', title: x.name, line: x.about, to: `/tools/${x.id}`, cover: `/api/ops/builder/tools/${x.id}`, ...(owner && live ? { roles: J(x.roles, []) } : {}), ...(webs.has(x.id) ? { online: true as const } : live ? {} : { state: 'new' as const }) });
  }
  for (const b of builds) {
    // A tool being changed is still its own card; only a new one shows as being built.
    if (out.has(`tool:${b.tool_id}`)) continue;
    const plan = J(b.plan, {}), m = making({ status: b.status, film: !!plan.film, site: !!plan.site }, J(b.log, [])), seen = coverOf(m);
    put({ ref: `build:${b.id}`, kind: 'build', title: plan.name || oneLine(b.ask.split(/[.\n]/)[0] || b.ask, 48), line: nowOf(b, m).slice(0, 140), to: `/build?b=${b.id}`, ...(seen ? { pic: `/api/ops/builder/builds/${b.id}/pic/${seen}` } : {}), state: b.status === 'planned' ? 'waiting' : b.status === 'stopped' ? 'stopped' : 'building' });
  }
  if (owner) for (const x of h.queue ?? []) put({ ref: `build:${x.id}`, kind: 'build', title: x.name, line: short(x.ask, 120), to: `/build?next=${x.id}`, state: 'next' });
  for (const [to, p] of peeks) if (p && (p.n > 0 || placed.has(`screen:${to}`))) { const conn = hintFor(to); put({ ref: `screen:${to}`, kind: 'screen', title: label(t, to), line: lineFor(t.settings, screen(to)!.d), to, count: p.n, peek: p.rows, ...(conn ? { connected: conn } : {}) }); }
  // What the screen itself would say first. One that can't be read just leaves the card with its line.
  const shown = rest.filter(to => used.includes(to) || placed.has(`screen:${to}`)), looks = await Promise.all(shown.map(to => glance(c, to).catch(() => null)));
  shown.forEach((to, i) => { const conn = hintFor(to), g = looks[i]; put({ ref: `screen:${to}`, kind: 'screen', title: label(t, to), line: lineFor(t.settings, screen(to)!.d), to, ...(g ? { peek: g.rows, ...(g.n ? { count: g.n } : {}), ...(g.say ? { now: g.say } : {}) } : {}), ...(conn ? { connected: conn } : {}) }); });
  // Pinned live connector widgets (conn:<linkId>) saved in settings.hub.look.widgets or placed directly in a category.
  const pinned = new Set(h.look?.widgets ?? []);
  for (const l of links) {
    const ref = `conn:${l.id}`;
    if (!pinned.has(ref) && !placed.has(ref)) continue;
    const rows = [
      { name: l.status === 'live' ? 'Connected & active' : l.status === 'ready' ? 'Finish setup' : 'Sign in again' },
      ...(l.readCount ? [{ name: `${l.readCount} read action${l.readCount === 1 ? '' : 's'} ready` }] : []),
      ...(l.writeCount ? [{ name: `${l.writeCount} action${l.writeCount === 1 ? '' : 's'} behind Allow` }] : []),
      ...(l.fresh ? [{ name: `${l.fresh} new to review` }] : []),
    ];
    put({ ref, kind: 'conn', title: l.name, line: l.host || 'Connected service', to: `/connections?open=${encodeURIComponent(l.id)}`, count: l.toolCount, peek: rows, connected: [{ id: l.id, name: l.name, known: l.known, status: l.status }] });
  }
  const day = localToday(t.company.timezone), firsts = await Promise.all(cats.map((x: any) => { return x.records ? t.db.prepare('SELECT data FROM custom_records WHERE category_id=? ORDER BY updated_at DESC LIMIT 200').bind(x.id).all<any>().then(r => namesIn(J(x.fields, []), r.results.map(y => J(y.data, {})), day)) : []; }));
  cats.forEach((x: any, i: number) => put({ ref: `list:${x.id}`, kind: 'list', title: x.name, line: x.description, to: `/custom/${x.slug}`, count: Number(x.records), peek: firsts[i], ...(owner ? { roles: x.visibility === 'shared' ? J(x.shared_roles, []) : [] } : {}) }));
  for (const x of views) put({ ref: `view:${x.id}`, kind: 'view', title: x.name, line: '', to: `/custom/view/${x.id}`, ...(owner ? { roles: x.visibility === 'shared' ? J(x.shared_roles, []) : [] } : {}), peek: J(x.spec, {})?.blocks?.map?.((b: any) => ({ name: b.title ?? b.type, sub: b.type })) ?? [] });
  for (const x of dash) if (J(x.widgets, []).length) put({ ref: `dash:${x.id}`, kind: 'dash', title: x.name || 'Dashboard', line: `${J(x.widgets, []).length} number${J(x.widgets, []).length === 1 ? '' : 's'} and lists`, to: `/dash?d=${x.id}`, ...(owner ? { roles: x.shared_role ? [x.shared_role] : [] } : {}), peek: J(x.widgets, []).map((w: any) => ({ name: w.title, sub: w.size })) });
  for (const x of skills) put({ ref: `skill:${x.id}`, kind: 'skill', title: x.title, line: short(says(x.title, x.body), 110), body: x.body, ...(owner ? { roles: String(x.roles).split(',') } : {}), ...(p => p ? { count: p.length, peek: p.slice(0, 5) } : {})(steps(x.body)), to: '' });
  return { all: out, builds, links };
}

/** What setup has to lay out: every card this owner could have on the page. */
export const cardsFor = async (c: Context<any>, h: Hub) => [...(await things(c as Context<Ctx>, h)).all.values()];

/** Somebody's own arrangement, with what is the company's to say and not theirs: the areas it doesn't use, whether setup is still offered,
 *  and which linked services are pinned. One that was unpinned goes from every page. */
function withCompany(own: Hub, theirs: Hub): Hub {
  const { hideSetup, widgets, hiddenModules } = theirs.look ?? {}, pinned = new Set([...(widgets ?? []), ...theirs.cats.flatMap(x => x.items)]), look: PageLook = { ...own.look, hideSetup, widgets, hiddenModules };
  return { ...own, look, cats: own.cats.map(x => ({ ...x, items: x.items.filter(r => !r.startsWith('conn:') || pinned.has(r)) })) };
}
/** The page: each category with its cards in the owner's order, and what nobody placed after them. */
async function page(c: Context<Ctx>) {
  const t = c.get('tenant'), theirs = hubOf(t.settings), owner = isOwner(c); if (!theirs) return { on: false };
  const own = await ownHome(c), h = own ? withCompany(own, theirs) : theirs, team = owner ? await teamOf(c) : [];
  const { all, builds, links } = await things(c, h), left = new Set(all.keys()), cats = h.cats.map(x => ({ id: x.id, name: x.name, cards: [] as Card[] }));
  // A build that was placed carries its place over to the tool it became.
  const became = new Map((await t.db.prepare('SELECT id, tool_id FROM builder_builds').all<any>()).results.map(b => [`build:${b.id}`, `tool:${b.tool_id}`]));
  const at = (ref: string) => all.has(ref) ? ref : became.get(ref) ?? ref;
  const off = new Set(h.off.map(at));
  h.cats.forEach((x, i) => { for (const raw of x.items) { const ref = at(raw); if (left.delete(ref) && !off.has(ref)) cats[i].cards.push(all.get(ref)!); } });
  // On their own arrangement, something new goes where the company's page has it.
  const put = (ref: string) => own ? theirs.cats.find(x => x.items.some(r => at(r) === ref))?.id : undefined;
  for (const ref of left) if (!off.has(ref) && cats.length) (cats.find(x => x.id === put(ref)) ?? cats.find(x => x.id === homeOf(ref)) ?? cats[0]).cards.push(all.get(ref)!);
  for (const x of all.values()) if (owner && x.roles && x.state !== 'new') x.who = whoOpens(team, x.ref, x.roles);
  for (const [raw, l] of Object.entries(h.cards ?? {})) { const c = all.get(at(raw)); if (c) c.look = l; }   // a build's look carries over to the tool it became, too
  return { on: true, owner, name: t.company.name, look: h.look ?? {}, cats: owner ? cats : cats.filter(x => x.cards.length), hidden: owner || own ? [...off].filter(r => all.has(r)).map(r => all.get(r)!) : [], needs: [...waitingFor(c, team), ...await needs(c, builds, links, !!h.look?.hideSetup)].slice(0, 6), connected: links.map(l => ({ id: l.id, name: l.name, known: l.known, status: l.status, fresh: l.fresh, toolCount: l.toolCount })), stoppedCount: builds.filter(b => b.status === 'stopped').length, ...(own ? { mine: true } : {}), arrange: mayArrange(c), people: team.length, last: owner && !t.given?.partner };
}
/** Anyone on the team may set out the page for themselves. The company's own arrangement is an owner's to change. */
const mayArrange = (c: Context<Ctx>) => { const t = c.get('tenant'); return !t.viewing && t.role !== 'customer' && !isGuest(c.get('user')) && !t.settings.presentation; };
async function ownHome(c: Context<Ctx>): Promise<Hub | null> {
  if (!mayArrange(c)) return null; const r = await c.env.DB.prepare('SELECT home FROM memberships WHERE company_id=? AND user_id=?').bind(c.get('tenant').company.id, c.get('user').id).first<any>();
  return hubOf({ hub: J(r?.home, null) });
}
const saveHome = (c: Context<Ctx>, h: Hub | null) => c.env.DB.prepare('UPDATE memberships SET home=? WHERE company_id=? AND user_id=?').bind(h ? JSON.stringify(h) : '', c.get('tenant').company.id, c.get('user').id).run();
/** Everybody else on the team and invited to it, for who can open each card. */
async function teamOf(c: Context<Ctx>) {
  const co = c.get('tenant').company.id, me = c.get('user').id;
  const rows = [...(await c.env.DB.prepare(`SELECT m.user_id AS key, u.name, u.email, m.role, m.access, m.customer_id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.user_id<>? AND u.is_test=0 AND u.id NOT LIKE 'guest-%'`).bind(co, me).all<any>()).results.map(r => ({ ...r, key: `u:${r.key}` })),
    ...(await c.env.DB.prepare('SELECT email, name, role, access, customer_id FROM company_invites WHERE company_id=?').bind(co).all<any>()).results.map(r => ({ ...r, key: `e:${r.email}` }))];
  return rows.map(r => ({ key: r.key as string, name: String(r.name || r.email), role: r.role as string, customer_id: r.customer_id, given: readGiven(r.access, r.role) }));
}
type Mate = Awaited<ReturnType<typeof teamOf>>[number];
/** "Only you", "Nick", "3 people" or "Everyone": counted from the people who are really here. */
function whoOpens(team: Mate[], ref: string, roles: string[]) {
  const in_ = team.filter(m => m.role === 'owner' && ownerOpens(m.given, ref) || m.role !== 'customer' && roles.includes(m.role) || isShown(m.given, ref)), staff = team.filter(m => m.role !== 'customer');
  if (!in_.length) return 'Only you'; if (in_.length === 1) return `You and ${in_[0].name.split(/[\s@]/)[0]}`;
  return staff.length > 1 && staff.every(m => in_.includes(m)) && in_.length === staff.length ? 'Everyone' : `${in_.length + 1} people`;
}
/** People invited before anybody chose what they can see: said here until it's done. */
const waitingFor = (c: Context<Ctx>, team: Mate[]) => c.get('tenant').given?.partner ? [] : team.filter(m => m.role === 'customer' && !m.customer_id && !hasThings(m.given)).slice(0, 2).map(m => ({ text: `Choose what ${m.name.split(/[\s@]/)[0]} can see`, to: `/access?who=${encodeURIComponent(m.key)}` }));
/** What is waiting for this person, shortest first. Nothing waiting: no line on the page at all. */
async function needs(c: Context<Ctx>, builds: any[], links: ConnectedInfo[], hideSetup = false) {
  const t = c.get('tenant'), out: { text: string; to: string; kind?: string }[] = [], one = async (db: D1Database, s: string, ...a: unknown[]) => Number((await db.prepare(s).bind(...a).first<any>().catch(() => null))?.n ?? 0);
  const n = (k: number, a: string, b: string) => `${k} ${k === 1 ? a : b}`;
  if (isOwner(c) && !hideSetup) {
    const w = await c.env.DB.prepare('SELECT draft, docs FROM setup_wizard WHERE company_id=?').bind(t.company.id).first<any>().catch(() => null), k = Object.values(J(w?.draft, null)?.drafts ?? {}).reduce((s: number, x: any) => s + (x.rows?.length ?? 0), 0);
    if ((t.settings as any).wizard === 'started') out.push({ text: 'Finish setting up', to: '/setup', kind: 'setup' });
    else if (k) out.push({ text: `${n(k, 'thing', 'things')} from ${J(w?.docs, []).length ? 'your files' : 'setup'} to check`, to: '/setup?check=1', kind: 'setup' });
  }
  for (const b of builds) if (b.status === 'planned') { const p = J(b.plan, {}); out.push({ text: `${p.name || 'A tool'} is waiting for you`, to: `/build?b=${b.id}` }); }
  if (isOwner(c)) {
    for (const l of links) {
      if (l.status === 'ready') out.push({ text: `Finish ${l.name} setup`, to: `/connections?open=${encodeURIComponent(l.id)}` });
      else if (l.status === 'signin') out.push({ text: `Sign in to ${l.name} again`, to: `/connections?open=${encodeURIComponent(l.id)}` });
      else if (l.fresh > 0) out.push({ text: `${n(l.fresh, 'new action', 'new actions')} in ${l.name} to review`, to: `/connections?open=${encodeURIComponent(l.id)}` });
    }
  }
  if (can(t.role, 'tickets.approve')) { const k = await one(t.db, `SELECT COUNT(*) n FROM field_tickets WHERE status IN ('submitted','signed')`); if (k) out.push({ text: `${n(k, 'ticket', 'tickets')} to approve`, to: '/tickets' }); }
  if (can(t.role, 'billing')) { const k = await one(t.db, `SELECT COUNT(*) n FROM invoices WHERE status='sent' AND due_date<>'' AND due_date<?`, localToday(t.company.timezone)); if (k) out.push({ text: `${n(k, 'invoice is', 'invoices are')} overdue`, to: '/invoices' }); }
  return out.slice(0, 6);
}

hub.get('/', async c => c.json(await page(c)));

/** Save settings.hub against the copy in the database, so two people arranging at once can't undo each other's other settings. */
export async function saveHub(env: Env, t: Tenant, change: (h: Hub, settings: any) => Hub, also?: (settings: any) => any) {
  for (let i = 0; i < 4; i++) {
    const row = await env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first<any>(), cur = J(row?.settings, {});
    const next = { ...(also ? also(cur) : cur), hub: { ...(hubOf(cur)?.queue?.length ? { queue: hubOf(cur)!.queue } : {}), ...change(hubOf(cur) ?? NEW_HUB, cur) } };
    const r = await env.DB.prepare('UPDATE companies SET settings=? WHERE id=? AND settings=?').bind(JSON.stringify(next), t.company.id, row.settings).run();
    if (r.meta.changes) { (t as any).settings = { ...t.settings, ...next }; return next.hub as Hub; }
  }
  throw fail('Someone else changed the company’s settings at the same moment. Try again.', 409);
}
export function readCats(raw: unknown): HubCat[] {
  if (!Array.isArray(raw) || !raw.length) throw fail('A page needs at least one category.');
  if (raw.length > MAX_CATS) throw fail(`Up to ${MAX_CATS} categories.`);
  const seen = new Set<string>(), ids = new Set<string>();
  return raw.map((x: any) => {
    const name = oneLine(x?.name, 40); if (!name) throw fail('Give the category a name.');
    let id = /^[\w-]{1,40}$/.test(String(x?.id ?? '')) ? String(x.id) : nid('hc'); if (ids.has(id)) id = nid('hc'); ids.add(id);
    return { id, name, items: (Array.isArray(x.items) ? x.items : []).filter((r: unknown) => typeof r === 'string' && REF.test(r) && !seen.has(r) && seen.add(r)).slice(0, MAX_ITEMS) };
  });
}
const oneOf = <T extends string>(xs: readonly T[], v: unknown) => xs.includes(v as T) ? v as T : undefined, some = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
/** Only pictures from the folder every person can open: a page is never a way to show a file someone may not see. */
async function ourPhotos(c: Context<Ctx>, ids: unknown[]) {
  const want = [...new Set(ids.filter((x): x is string => typeof x === 'string' && /^[\w-]{1,60}$/.test(x)))].slice(0, 60), folder = want.length ? lookOf(c.get('tenant').settings).photos : undefined; if (!folder) return new Set<string>();
  return new Set((await c.get('tenant').db.prepare(`SELECT id FROM vault_files WHERE folder_id=? AND id IN (${want.map(() => '?').join(',')})`).bind(folder, ...want).all<{ id: string }>()).results.map(r => r.id));
}
/** How the owner set out the page and its cards. A part that isn't sent stays as it was. */
async function readLooks(c: Context<Ctx>, b: any): Promise<{ cards?: Record<string, CardLook>; look?: PageLook }> {
  const raw: [string, any][] = b.cards && typeof b.cards === 'object' ? Object.entries(b.cards).filter(([r, v]) => REF.test(r) && v && typeof v === 'object').slice(0, 400) as any : [], l = b.look && typeof b.look === 'object' ? b.look : null, ours = await ourPhotos(c, [...raw.map(([, v]) => v.photo), l?.photo]), pic = (x: any) => ours.has(x) ? x as string : undefined;
  const accent = l && typeof l.accent === 'string' && HEX.test(l.accent.trim()) ? l.accent.trim().toUpperCase() : undefined;
  const widgets = l && Array.isArray(l.widgets) ? [...new Set(l.widgets.filter((w: unknown) => typeof w === 'string' && /^conn:[\w.-]{1,80}$/.test(w)))].slice(0, 40) as string[] : undefined;
  const hiddenModules = l && Array.isArray(l.hiddenModules) ? [...new Set(l.hiddenModules.filter((m: unknown) => typeof m === 'string' && m in MODULE_SCREENS))] as string[] : undefined;
  return some({
    cards: b.cards ? Object.fromEntries(raw.map(([r, v]) => [r, some({ size: oneOf(SIZES, v.size), tone: oneOf(TONES, v.tone), photo: pic(v.photo) })] as const).filter(([, v]) => Object.keys(v).length)) : undefined,
    look: l ? some({
      title: oneLine(l.title, 60) || undefined,
      paper: oneOf(PAPERS, l.paper),
      photo: pic(l.photo),
      cards: oneOf(['small'] as const, l.cards),
      corners: oneOf(CORNERS, l.corners),
      style: oneOf(STYLES, l.style),
      accent,
      density: oneOf(DENSITIES, l.density),
      hideEmpty: typeof l.hideEmpty === 'boolean' ? l.hideEmpty : undefined,
      hideSetup: typeof l.hideSetup === 'boolean' ? l.hideSetup : undefined,
      widgets,
      hiddenModules,
    }) : undefined,
  });
}
hub.put('/', async c => {
  const b = await c.req.json<any>(), mine = b.for === 'me'; if (mine && !mayArrange(c)) throw fail('This page can’t be changed from here.', 403);
  const t = mine ? c.get('tenant') : asOwner(c), cats = readCats(b.cats), off = [...new Set((Array.isArray(b.off) ? b.off : []).filter((r: unknown) => typeof r === 'string' && REF.test(r)))].slice(0, 400) as string[];
  if (t.settings.presentation) throw fail('The demo company keeps its page as it is.');
  const looks = await readLooks(c, b);
  // A choice that isn't sent stays as it was: the panel for how the page looks doesn't know about all of them.
  const kept = (was?: PageLook) => looks.look ? { look: { ...looks.look, ...Object.fromEntries((['hideEmpty', 'hideSetup', 'widgets', 'hiddenModules'] as const).filter(k => !(k in (b.look ?? {})) && was?.[k] !== undefined).map(k => [k, was![k]])) } as PageLook } : {};
  if (mine) { const was = await ownHome(c) ?? hubOf(t.settings); if (!was) throw fail('This company has the older Home.', 409); const { queue, ...rest } = was; await saveHome(c, { ...rest, ...looks, ...kept(was.look), cats, off }); return c.json(await page(c)); }
  await saveHub(c.env, t, h => ({ ...h, ...looks, ...kept(h.look), cats, off: off.filter(r => !r.startsWith('build:next-')), queue: (h.queue ?? []).filter(x => !off.includes(`build:${x.id}`)) }));   // taken off before it started: it isn't built
  await saveHome(c, null);   // whoever set it out for everyone sees that one too
  return c.json(await page(c));
});
/** Back to the company's own arrangement. */
hub.post('/mine/reset', async c => { if (!mayArrange(c)) throw fail('This page can’t be changed from here.', 403); await saveHome(c, null); return c.json(await page(c)); });
/** The first page of a company that has worked in the older Home: everything it uses, under plain names, in the order of its old menu. */
async function fromMenu(c: Context<Ctx>): Promise<Hub> {
  const t = c.get('tenant'), use = [...await menuInUse(c.env.DB, t as any), '/prices'].filter(to => mayScreen(t, to)), ids: Record<string, string> = { work: 'work', customers: 'customers', team: 'team' };
  const cats = PREMADE.map(([id, name, tos]) => ({ id: ids[id] ?? `hc-${id}`, name, items: tos.filter(to => use.includes(to)).map(to => `screen:${to}`) })).filter(x => x.items.length || ids[x.id]);
  return { cats, off: [] };
}
/** Turn the page on for a company that has the older Home, or back off. Nothing is lost either way: this is only what the first
 *  screen looks like, and a page someone arranged waits in hubWas until they turn it on again. */
hub.post('/switch', async c => {
  const t = asOwner(c), on = (await c.req.json<any>()).on === true;
  if (t.settings.presentation) throw fail('The demo company keeps its page as it is.');
  if ((t.settings as any).shell === 'lifecycle') throw fail('This company’s menu is set up around its projects, so it keeps that menu.', 409);
  // Off when it was never on is the owner's answer to the offer on Home (hubAsked): it isn't made again.
  if (on ? hubOf(t.settings) : !hubOf(t.settings) && (t.settings as any).hubAsked) return c.json({ ok: true });
  if (on) { const start = (t.settings as any).hubWas?.cats ? null : await fromMenu(c); await saveHub(c.env, t, (h, s) => Array.isArray(s.hubWas?.cats) ? s.hubWas : start ?? h, s => { const { hubWas, ...r } = s; return r; }); }
  else for (let i = 0; ; i++) {
    const row = await c.env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first<any>(), { hub: was, ...rest } = J(row?.settings, {});
    if ((await c.env.DB.prepare('UPDATE companies SET settings=? WHERE id=? AND settings=?').bind(JSON.stringify({ ...rest, hubAsked: true, ...(was ? { hubWas: was } : {}) }), t.company.id, row.settings).run()).meta.changes) break;
    if (i > 2) throw fail('Someone else changed the company’s settings at the same moment. Try again.', 409);
  }
  if (on || hubOf(t.settings)) await logEvent(t.db, { kind: 'edit', actor: t.actor, title: on ? 'Home is now one page of categories' : 'Home and the side menu are back to how they were', links: [] });
  return c.json({ ok: true });
});

/** Something just made for one category: a tool being built, most often. */
hub.post('/place', async c => {
  const t = asOwner(c), b = await c.req.json<any>(), ref = String(b.ref ?? ''); if (!REF.test(ref)) throw fail('That one is not there.', 404);
  if (t.settings.presentation) throw fail('The demo company keeps its page as it is.');
  await saveHub(c.env, t, h => withRef(h, ref, String(b.cat ?? '')));
  // The same things kept twice, in stock and as the list just made from their own sheet: the list is the one they know, so stock comes off the page (it is still in the app).
  if (ref.startsWith('list:')) {
    const h = hubOf(t.settings)!, { all } = await things(c, h), list = all.get(ref), key = (x?: Card) => (x?.peek ?? []).map(p => String(p.name).toLowerCase().trim()).sort().join('|');
    const twin = ['screen:/stock', 'screen:/rentals'].find(r => list?.count && all.get(r)?.count === list.count && key(all.get(r)) === key(list));
    if (twin) await saveHub(c.env, t, w => ({ ...w, cats: w.cats.map(x => ({ ...x, items: x.items.filter(r => r !== twin) })), off: [...new Set([...w.off, twin])] }));
  }
  return c.json({ ok: true });
});

/** Everything asked for in setup is built one at a time. When nothing is being planned or built, the next one starts, in its
 *  own place on the page. Taken off the list first, so two requests at once can't start it twice; put back if it can't start. */
export async function startNext(c: Context<Ctx>) {
  const t = c.get('tenant'), row = await c.env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first<any>(), x = hubOf(J(row?.settings, {}))?.queue?.[0];
  if (!x || !isOwner(c) || !builderOn(c.env, t)) return null;
  if (await t.db.prepare(`SELECT 1 x FROM builder_builds WHERE status IN ('planning','running')`).first()) return null;
  let mine = false; await saveHub(c.env, t, h => { mine = h.queue?.[0]?.id === x.id; return mine ? { ...h, queue: h.queue!.slice(1) } : h; });
  if (!mine) return null;
  try {
    const id = await planFor(c, { ask: `${x.name}. ${x.ask}`, then: 'build' }), was = `build:${x.id}`, now = `build:${id}`;
    await saveHub(c.env, t, h => h.cats.some(k => k.items.includes(was)) ? { ...h, cats: h.cats.map(k => ({ ...k, items: k.items.map(r => r === was ? now : r) })) } : withRef(h, now, x.cat));
    return id;
  } catch (e) { await saveHub(c.env, t, h => ({ ...h, queue: [x, ...(h.queue ?? [])] })); throw e; }
}
onFree(startNext);
hub.post('/next', async c => { asOwner(c); return c.json({ id: await startNext(c) }); });

hub.post('/dismiss-setup', async c => {
  const t = asOwner(c);
  if (t.settings.presentation) throw fail('The demo company keeps its page as it is.');
  await saveHub(c.env, t, h => ({ ...h, look: { ...(h.look ?? {}), hideSetup: true } }));
  return c.json({ ok: true });
});

hub.post('/hide-empty', async c => {
  const t = asOwner(c);
  if (t.settings.presentation) throw fail('The demo company keeps its page as it is.');
  const h = hubOf(t.settings) ?? NEW_HUB, { all } = await things(c, h);
  const emptyRefs = [...all.entries()].filter(([, card]) => card.kind === 'screen' && card.count === 0).map(([ref]) => ref);
  const prevOff = h.off ?? [];
  await saveHub(c.env, t, cur => ({ ...cur, off: [...new Set([...cur.off, ...emptyRefs])], cats: cur.cats.map(cat => ({ ...cat, items: cat.items.filter(r => !emptyRefs.includes(r)) })) }));
  return c.json({ hidden: emptyRefs.length, prevOff, refs: emptyRefs });
});

hub.post('/widgets/toggle', async c => {
  const t = asOwner(c), b = await c.req.json<any>(), linkId = String(b.linkId ?? '').trim();
  if (!/^[\w.-]{1,80}$/.test(linkId)) throw fail('Unknown connection.');
  if (t.settings.presentation) throw fail('The demo company keeps its page as it is.');
  const ref = `conn:${linkId}`;
  const cur = (hubOf(t.settings)?.look?.widgets ?? []);
  const pinned = b.pin === undefined ? !cur.includes(ref) : b.pin === true;
  await saveHub(c.env, t, h => {
    const prev = h.look?.widgets ?? [];
    const nextW = pinned ? [...new Set([...prev, ref])] : prev.filter(x => x !== ref);
    const next = pinned ? withRef(h, ref, String(b.cat ?? ''), 'work') : { ...h, cats: h.cats.map(x => ({ ...x, items: x.items.filter(r => r !== ref) })), off: h.off.filter(r => r !== ref) };
    return { ...next, look: { ...(h.look ?? {}), widgets: nextW } };
  });
  return c.json({ ok: true, pinned, ref });
});

hub.post('/builds/:id/discard', async c => {
  const t = asOwner(c), id = c.req.param('id');
  if (t.settings.presentation) throw fail('The demo company keeps its page as it is.');
  const ref = `build:${id}`;
  await t.db.prepare(`DELETE FROM builder_builds WHERE id=? AND status='stopped'`).bind(id).run().catch(() => {});
  await saveHub(c.env, t, h => ({ ...h, off: h.off.filter(r => r !== ref), cats: h.cats.map(x => ({ ...x, items: x.items.filter(r => r !== ref) })) }));
  return c.json({ ok: true });
});

/** Deterministic reuse-first matcher (zero AI spend): checks existing screens, custom tools/lists, connected integrations, and known connectors. */
hub.get('/matches', async c => {
  const t = c.get('tenant'), q = String(c.req.query('q') ?? '').trim().toLowerCase();
  if (q.length < 3) return c.json({ matches: [] });
  const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'our', 'your', 'build', 'make', 'create', 'tool', 'app', 'want', 'need', 'can', 'like', 'one', 'all', 'something', 'track', 'tracker', 'manage', 'list', 'page', 'dashboard']);
  const tokens = [...new Set(q.split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !STOP.has(w)))].slice(0, 12);
  if (!tokens.length) return c.json({ matches: [] });
  const score = (hay: string) => { const s = hay.toLowerCase(); return tokens.reduce((n, w) => n + (s.includes(w) ? 1 : 0), 0); };
  const h = hubOf(t.settings) ?? NEW_HUB, { all, links } = await things(c, h);
  const out: { kind: 'extend' | 'connected' | 'screen' | 'connect'; ref: string; title: string; why: string; to: string; score: number }[] = [];
  for (const card of all.values()) {
    if (card.kind === 'tool' || card.kind === 'list') {
      const sc = score(`${card.title} ${card.line}`);
      if (sc > 0) out.push({ kind: 'extend', ref: card.ref, title: card.title, why: card.kind === 'tool' ? 'You already built a tool like this — extend it instead of duplicating.' : 'You already have a list for this — build on top of it.', to: card.kind === 'tool' ? `${card.to}?change=1` : card.to, score: sc + 2 });
    } else if (card.kind === 'screen') {
      const sc = score(`${card.title} ${card.line} ${card.to}`);
      if (sc > 0) out.push({ kind: 'screen', ref: card.ref, title: card.title, why: `Built-in screen: ${card.line}`, to: card.to, score: sc + 1 });
    }
  }
  for (const l of links) {
    const known = KNOWN_OUTSIDE[l.known];
    const sc = score(`${l.name} ${l.known} ${known?.name ?? ''} ${l.host}`);
    if (sc > 0) out.push({ kind: 'connected', ref: `conn:${l.id}`, title: l.name, why: l.status === 'live' ? `Already connected (${l.readCount} read actions) — consider pinning or building over it.` : 'Already linked — finish setup to use live data.', to: `/connections?open=${encodeURIComponent(l.id)}`, score: sc + 2.5 });
  }
  const linkedKeys = new Set(links.map(l => l.known));
  for (const [k, info] of Object.entries(KNOWN_OUTSIDE)) {
    if (linkedKeys.has(k)) continue;
    const sc = score(`${k} ${info.name} ${info.how ?? ''}`);
    if (sc > 0) out.push({ kind: 'connect', ref: `known:${k}`, title: info.name, why: `Connect ${info.name} instead of rebuilding it from scratch.`, to: `/connections`, score: sc + 0.5 });
  }
  return c.json({ matches: out.sort((a, b) => b.score - a.score).slice(0, 5) });
});

// ---------------- ready-made ones ----------------
hub.get('/premade', async c => {
  const t = c.get('tenant'); if (!isOwner(c)) throw fail('Only an owner adds things to this page.', 403);
  const h = hubOf(t.settings) ?? NEW_HUB, { all, links } = await things(c, h), off = new Set(h.off), have = new Set([...all.keys()].filter(r => !off.has(r))), starters = await startersFor(t);
  const hintFor = (to: string) => { const ks = SCREEN_CONNECTORS[to]; if (!ks) return []; return links.filter(l => ks.includes(l.known) && l.status !== 'new').map(l => ({ id: l.id, name: l.name, known: l.known, status: l.status })); };
  return c.json({ cats: h.cats.map(x => ({ id: x.id, name: x.name })), connected: links.map(l => ({ id: l.id, name: l.name, known: l.known, status: l.status })), groups: PREMADE.map(([id, name, tos]) => ({ id, name, items: [
    ...starters.filter(s => s.group === id).map(s => ({ ref: `starter:${s.key}`, title: s.name, line: s.about, cover: `/api/ops/hub/starter/${s.key}`, have: s.tool && have.has(`tool:${s.tool}`) ? `/tools/${s.tool}` : '', connected: [] })),
    ...tos.filter(to => mayScreen(t, to)).map(to => ({ ref: `screen:${to}`, title: label(t, to), line: lineFor(t.settings, screen(to)!.d), have: have.has(`screen:${to}`) ? to : '', connected: hintFor(to) })),
  ] })).filter(g => g.items.length) });
});
hub.get('/starter/:key', async c => { const x = starterCover(c.req.param('key')); if (!x) throw fail('That one is not there.', 404); const t = c.get('tenant'); return c.json({ ...x, me: { name: t.actor, role: t.role, timezone: t.company.timezone, today: localToday(t.company.timezone), company: t.company.name, currency: cur() } }); });

/** Which category something picked from the ready-made ones goes in: the one it was picked for, one with the group's own name, or where its kind belongs. */
function placeFor(h: Hub, want: string, group: string) {
  const name = PREMADE.find(g => g[0] === group)?.[1].toLowerCase();
  return h.cats.find(x => x.id === want) ?? h.cats.find(x => x.name.toLowerCase() === name) ?? h.cats.find(x => x.id === (GROUP_TO[group] ?? group)) ?? h.cats[0];
}
/** Put a ref on the page. */
export const withRef = (h: Hub, ref: string, want: string, group = ''): Hub => {
  const cats = h.cats.map(x => ({ ...x, items: x.items.filter(r => r !== ref) })), to = placeFor({ ...h, cats }, want, group);
  return { ...h, cats: cats.map(x => x.id === to.id ? { ...x, items: [...x.items, ref] } : x), off: h.off.filter(r => r !== ref) };
};
export async function addPremade(env: Env, t: Tenant, user: User, ref: string, cat: string) {
  if (ref.startsWith('starter:')) {
    const s = (await startersFor(t)).find(x => x.key === ref.slice(8)); if (!s) throw fail('That one is not there.', 404);
    const id = s.tool || await installStarter(t, user, s.key);
    await saveHub(env, t, h => withRef(h, `tool:${id}`, cat, s.group)); return { ref: `tool:${id}`, to: `/tools/${id}` };
  }
  const to = ref.startsWith('screen:') ? ref.slice(7) : ''; if (!to || !mayScreen(t, to)) throw fail('That one is not there.', 404);
  await saveHub(env, t, h => withRef(h, ref, cat, PREMADE.find(g => g[2].includes(to))?.[0] ?? 'work'), s => screenOf(to) ? { ...s, menu: menuAdd(s.menu, to) } : s);
  return { ref, to };
}
hub.post('/add', async c => {
  const t = asOwner(c), b = await c.req.json<any>(); if (t.settings.presentation) throw fail('The demo company keeps its page as it is.');
  return c.json(await addPremade(c.env, t, c.get('user'), String(b.ref ?? ''), String(b.cat ?? '')));
});

// ---------------- skills: how this company does something, in its own words ----------------
// Kept as a saved document so it is searched, cited and versioned like the rest. Ask follows the ones a person's role can see.
const skillIn = (b: any) => {
  const title = oneLine(b.name, 60), body = String(b.how ?? '').trim().slice(0, SKILL_MAX);
  if (!title) throw fail('Give the skill a name.'); if (body.length < 10) throw fail('Say how it is done, in a sentence or more.');
  const roles = [...new Set(['owner', ...(Array.isArray(b.roles) ? b.roles : ROLES)])].filter((r: any) => ROLES.includes(r) && r !== 'customer').join(',');
  return { title, body, roles };
};
export async function addSkill(c: Context<any>, b: any, cat: string) {
  const t = asOwner(c), x = skillIn(b), id = nid('sk');
  if (Number((await t.db.prepare(`SELECT COUNT(*) n FROM documents WHERE source='skill'`).first<any>())?.n) >= MAX_SKILLS) throw fail(`A company can keep up to ${MAX_SKILLS} skills. Remove one first.`);
  await t.db.prepare(`INSERT INTO documents (id,title,kind,source,body,roles,created_by,sample,created_at) VALUES (?,?,'procedure','skill',?,?,?,0,?)`).bind(id, x.title, x.body, x.roles, t.actor, new Date().toISOString()).run();
  await saveHub(c.env, t, h => withRef(h, `skill:${id}`, cat));
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Skill added: ${x.title}`, body: x.body, links: [] });
  return id;
}
hub.get('/skills', async c => c.json({ skills: c.get('tenant').role === 'customer' ? [] : await skillsFor(c.get('tenant')) }));
hub.post('/skills', async c => { const b = await c.req.json<any>(); return c.json({ id: await addSkill(c, b, String(b.cat ?? '')) }); });
hub.put('/skills/:id', async c => {
  const t = asOwner(c), b = await c.req.json<any>(), id = c.req.param('id'), cur = await t.db.prepare(`SELECT * FROM documents WHERE id=? AND source='skill'`).bind(id).first<any>(); if (!cur) throw fail('That skill is not there.', 404);
  const x = skillIn({ roles: String(cur.roles).split(','), ...b });
  await keepVersion(t.db, 'documents', id, 'edit', t.actor);
  await t.db.prepare('UPDATE documents SET title=?, body=?, roles=? WHERE id=?').bind(x.title, x.body, x.roles, id).run(); return c.json({ ok: true });
});
hub.delete('/skills/:id', async c => {
  const t = asOwner(c), id = c.req.param('id'), cur = await t.db.prepare(`SELECT id, title FROM documents WHERE id=? AND source='skill'`).bind(id).first<any>(); if (!cur) throw fail('That skill is not there.', 404);
  await keepVersion(t.db, 'documents', id, 'remove', t.actor); await t.db.prepare('DELETE FROM documents WHERE id=?').bind(id).run();
  await saveHub(c.env, t, h => ({ ...h, cats: h.cats.map(x => ({ ...x, items: x.items.filter(r => r !== `skill:${id}`) })) })); return c.json({ ok: true });
});
