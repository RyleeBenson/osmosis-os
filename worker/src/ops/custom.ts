// Custom categories, their records, and experimental views (2026-12-11, "the Shopify split").
//
// Layer 1, the core (jobs, work orders, invoices, payroll, roles, edit history), is not touched by anything here.
// Layer 2, categories: a company's own typed lists ("Products to sell", "Incoming resumes"). Someone asks Ops in plain
//   words, Ops drafts the fields, the person reviews them and makes it. Records keep every earlier version and Ask
//   searches them.
// Layer 3, experimental views: drawn only from the fixed catalog in viewspec.ts, off until the company's owner turns
//   them on after reading what they are. Each shows EXPERIMENTAL, Revert to default and Request official support.
//
// Who sees what (enforced here, on every read and write):
// - private_upward: the person who made it, everyone above them in the reporting chain (people.reports_to), and owners.
// - shared: the same, plus the roles it is shared with.
// - Customers never reach these routes (routes.ts refuses them). Messages between people (space.ts) are not covered by
//   any of this: "visible upward" is about work records, never anyone's private messages.
// A view shows only what each viewer's own role can open: its data comes from the viewer's own API calls.
import { bare, roundRate, currencySays } from './currency';
import { Hono } from 'hono';
import { PLAIN, ownWords, isOilfield, lineFor, relabel, vocab } from './words';
import { ENERGY_SCREENS } from '../energy/screens';
import type { Env, User } from '../env';
import { need, ROLES, companyContext, type Tenant, type Role } from './tenant';
import { keepVersion } from './versions';
import { localToday } from './sample';
import { logBuildFailed, newMeter, toolAnswer, type AiModel } from '../ai';
import { ASK_MAX, askText, oneLine, shortened } from '../asktext';
import { holdBuild, holdQuestion } from './seats';
import { isGuest } from '../guest';
import { paced } from '../limits';
import { readXlsx, toCsv, XLSX_MAX } from '../xlsx';
import { planList, LIST_MAX } from './listimport';
import { workOutList } from './sums.ts';
import { dropFile } from '../files';
import { readFormula, readShows, checkCircles, withWorkedOut, sayShown, CALC_HELP } from './workedout';
import { FIELD_TYPES, CORE_SOURCES, sourceOpen, checkSpec, salvage, CATALOG, withoutRowActions, withExpired, withDueFields, withDueValues, isExpiryField, dueOf, daysUntilDate, catalogPrompt, type Field, type FieldType } from './viewspec';
import { AGENT, PRODUCT } from '../brand.ts';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const custom = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nowIso = () => new Date().toISOString();
const str = oneLine;
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 10)}`;
const shareable = (): Role[] => ROLES.filter(r => r !== 'customer');   // read when asked: tenant.ts may still be loading when this file is
// v2 (marketing 2026-12-13): names the AI and where it runs, which record counts, what a request costs.
// A company that accepted an older notice keeps its views drawn; drafting a new view (the step that sends
// words to the AI) waits until an owner accepts the current notice.
export const TERMS_VERSION = 'v2-2026-12-13';
const MAX_FIELDS = 100, MAX_OPTIONS = 200, MAX_CATEGORIES = 300, MAX_VIEWS = 300, AT_ONCE = 500;

// ---------------- visibility ----------------
interface Owned { created_by: string; visibility: string; shared_roles: string }
interface Viewer { userId: string | null; role: Role; personId: string | null }

/** The viewer: an owner using "view as" is treated as that role and person, never as themselves. */
const viewer = (c: any): Viewer => { const t = c.get('tenant') as Tenant; const u = c.get('user') as User; return { userId: t.viewing ? null : u.id, role: t.role, personId: t.personId }; };

/** Everyone a person reports to, all the way up. Stops at 20 steps or a loop. */
async function above(db: D1Database, personId: string | null, memo: Map<string, Set<string>>) {
  if (!personId) return new Set<string>();
  const hit = memo.get(personId); if (hit) return hit;
  const out = new Set<string>(); let cur: string | null = personId;
  for (let i = 0; i < 20 && cur; i++) {
    const r: { reports_to: string | null } | null = await db.prepare('SELECT reports_to FROM people WHERE id=?').bind(cur).first<{ reports_to: string | null }>();
    cur = r?.reports_to || null;
    if (!cur || out.has(cur) || cur === personId) break;
    out.add(cur);
  }
  memo.set(personId, out); return out;
}

/** One request's view of who is who: user id -> linked person, and each person's chain. */
async function access(c: any) {
  const t = c.get('tenant') as Tenant, env = c.env as Env;
  const people = new Map<string, string | null>(
    (await env.DB.prepare('SELECT user_id, person_id FROM memberships WHERE company_id=?').bind(t.company.id).all<any>()).results.map(r => [r.user_id, r.person_id ?? null]));
  const memo = new Map<string, Set<string>>(), v = viewer(c);
  const chainOf = (userId: string) => above(t.db, people.get(userId) ?? null, memo);
  /** May this person see it? */
  const seenBy = async (x: Owned, w: Viewer) => {
    if (w.role === 'owner') return true;
    if (w.userId && x.created_by === w.userId) return true;
    if (x.visibility === 'shared' && JSON.parse(x.shared_roles || '[]').includes(w.role)) return true;
    return !!w.personId && (await chainOf(x.created_by)).has(w.personId);
  };
  const sees = (x: Owned) => seenBy(x, v);
  /** May this viewer change it (rename, fields, who sees it)? The maker, owners, and anyone above the maker. */
  const runs = async (x: { created_by: string }) => v.role === 'owner' || (!!v.userId && x.created_by === v.userId) || (!!v.personId && (await chainOf(x.created_by)).has(v.personId));
  /** Could this teammate, signed in as themselves, see it? For telling people they were mentioned. */
  const seesAs = (x: Owned, m: { id: string; role: Role }) => seenBy(x, { userId: m.id, role: m.role, personId: people.get(m.id) ?? null });
  return { sees, seesAs, runs, v, t };
}

function readVisibility(b: any) {
  const visibility = b.visibility === 'shared' ? 'shared' : 'private_upward';
  const roles = visibility === 'shared' ? [...new Set((Array.isArray(b.shared_roles) ? b.shared_roles : []).map(String))].filter(r => shareable().includes(r as Role)) : [];
  if (visibility === 'shared' && !roles.length) throw fail('Pick at least one role to share it with.');
  return { visibility, shared_roles: JSON.stringify(roles) };
}

// ---------------- fields and values ----------------
const keyOf = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'field';
/** Check a category's fields: labels, types, pick-list options. Keys stay stable when a field is renamed. */
export function readFields(raw: unknown): Field[] {
  const list = Array.isArray(raw) ? raw.slice(0, MAX_FIELDS + 1) : [];
  if (!list.length) throw fail('Add at least one field.');
  if (list.length > MAX_FIELDS) throw fail(`A category can have up to ${MAX_FIELDS} fields.`);
  const seen = new Set<string>();
  const out = list.map((f: any) => {
    const label = str(f?.label, 60); if (!label) throw fail('Every field needs a name.');
    const type = (FIELD_TYPES.some(([k]) => k === f?.type) ? f.type : 'text') as FieldType;
    let key = /^[a-z][a-z0-9_]{0,39}$/.test(String(f?.key ?? '')) ? String(f.key) : keyOf(label);
    if (/^\d/.test(key)) key = `f_${key}`;
    while (seen.has(key)) key = `${key}_2`.slice(0, 40);
    seen.add(key);
    const field: Field = { key, label, type };
    if (type === 'choice') {
      const opts = [...new Set((Array.isArray(f.options) ? f.options : String(f.options ?? '').split(',')).map((o: unknown) => str(o, 60)).filter(Boolean))] as string[];
      if (opts.length > MAX_OPTIONS) throw fail(`"${label}" has ${opts.length} choices, and a pick list holds ${MAX_OPTIONS}. Use a text field for a longer one.`);
      if (opts.length < 2) throw fail(`"${label}" is a pick list: give it at least two choices.`);
      field.options = opts;
    }
    if (f?.required && type !== 'calc') field.required = true;
    return field;
  });
  // Formulas last, once every name is known. Kept by key, so renaming a field never breaks one.
  try {
    list.forEach((f: any, i) => { if (out[i].type === 'calc') out[i].shows = readShows(f.shows); });
    list.forEach((f: any, i) => { if (out[i].type === 'calc') { out[i].formula = readFormula(f.formula, out, out[i]); } });
    checkCircles(out);
  } catch (e) { throw fail((e as Error).message); }
  if (out.every(f => f.type === 'calc')) throw fail('Add a field someone fills in.');
  return out;
}

/** Check one record's values against its category's fields. Returns the cleaned values and the record's title. */
export function readValues(fields: Field[], raw: any, partial = false) {
  const data: Record<string, any> = {};
  for (const f of fields) {
    if (f.type === 'calc') continue;   // worked out when read, never saved
    if (!(f.key in (raw ?? {}))) { if (!partial && f.required) throw fail(`${f.label} is required.`); continue; }
    let v = raw[f.key];
    if (v === null || v === undefined || v === '') { if (f.required) throw fail(`${f.label} is required.`); data[f.key] = ''; continue; }
    switch (f.type) {
      case 'number': case 'money': { const n = Number(bare(v)); if (!Number.isFinite(n)) throw fail(`${f.label} must be a number.`); v = f.type === 'money' ? roundRate(n) : n; break; }
      case 'date': v = String(v).slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw fail(`${f.label} must be a date.`); break;
      case 'yesno': v = v === true || /^(yes|true|1|y)$/i.test(String(v)) ? 'yes' : 'no'; break;
      case 'choice': v = str(v, 60); if (!f.options?.includes(v)) throw fail(`${f.label} must be one of: ${f.options?.join(', ')}.`); break;
      case 'email': v = str(v, 120); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) throw fail(`${f.label} must be an email address.`); break;
      case 'link': v = str(v, 1000); if (!/^https?:\/\/\S+$/i.test(v)) throw fail(`${f.label} must start with https://.`); break;
      case 'phone': v = str(v, 60); break;
      case 'longtext': v = askText(v); break;
      default: v = str(v, 1000);
    }
    data[f.key] = v;
  }
  return data;
}
export const titleOf = (fields: Field[], data: Record<string, any>) => {
  const f = fields.find(x => ['text', 'email'].includes(x.type) && data[x.key]) ?? fields.find(x => data[x.key] !== undefined && data[x.key] !== '');
  return f ? String(data[f.key]).replace(/\s+/g, ' ').trim().slice(0, 200) : 'Untitled';
};

const catOut = (r: any) => ({ id: r.id, slug: r.slug, name: r.name, description: r.description, fields: JSON.parse(r.fields || '[]') as Field[], visibility: r.visibility, shared_roles: JSON.parse(r.shared_roles || '[]'), keep_days: r.keep_days == null ? null : Number(r.keep_days), created_by_name: r.created_by_name, made_from: r.made_from, created_at: r.created_at, updated_at: r.updated_at, records: r.records ?? undefined });
const viewOut = (r: any) => ({ id: r.id, category_id: r.category_id, name: r.name, spec: JSON.parse(r.spec || '{}'), asked: r.asked, visibility: r.visibility, shared_roles: JSON.parse(r.shared_roles || '[]'), is_experimental: !!r.is_experimental, status: r.status, support_status: r.support_status, created_by_name: r.created_by_name, created_at: r.created_at, updated_at: r.updated_at });
const recOut = (r: any) => ({ id: r.id, category_id: r.category_id, title: r.title, data: JSON.parse(r.data || '{}'), linked_job_id: r.linked_job_id, job: r.job_number ? { id: r.linked_job_id, number: r.job_number } : null, created_by_name: r.created_by_name, updated_by_name: r.updated_by_name, created_at: r.created_at, updated_at: r.updated_at, mine: undefined as boolean | undefined });

/** Removed records and history (remove.ts): a kept copy of an own-list record, list or view follows that list's own
 *  sharing, the same rule as the live list (2026-12-19). A private list's copies go to the person who made it, the
 *  people they report to, and owners; nobody else, the office included. Unknown list: shown to nobody. */
export async function seesKeptOwn(c: any, tbl: string, d: any): Promise<boolean> {
  const a = await access(c);
  if (tbl === 'custom_categories' || tbl === 'custom_views') return !!d?.created_by && a.sees(d);
  if (tbl !== 'custom_records') return true;
  let cat = await a.t.db.prepare('SELECT created_by, visibility, shared_roles FROM custom_categories WHERE id=?').bind(d?.category_id ?? '').first<any>().catch(() => null);
  if (!cat) {
    const k = await a.t.db.prepare(`SELECT data FROM record_versions WHERE tbl='custom_categories' AND row_id=? ORDER BY at DESC LIMIT 1`).bind(d?.category_id ?? '').first<any>().catch(() => null);
    try { cat = k ? JSON.parse(k.data || '{}') : null; } catch { cat = null; }
  }
  return !!cat?.created_by && a.sees(cat);
}

export async function visibleCategories(c: any) {
  const a = await access(c);
  const rows = (await a.t.db.prepare(`SELECT cc.*, (SELECT COUNT(*) FROM custom_records r WHERE r.category_id=cc.id) records FROM custom_categories cc WHERE cc.archived=0 ORDER BY cc.name`).all<any>()).results;
  const out: any[] = []; for (const r of rows) if (await a.sees(r)) out.push(r);
  return { a, rows: out };
}
export async function categoryFor(c: any, idOrSlug: string) {
  const a = await access(c);
  const r = await a.t.db.prepare('SELECT * FROM custom_categories WHERE (id=? OR slug=?) AND archived=0').bind(idOrSlug, idOrSlug).first<any>();
  if (!r || !(await a.sees(r))) throw fail('That category is not there, or it is not shared with you.', 404);
  return { a, cat: r, fields: JSON.parse(r.fields || '[]') as Field[] };
}
const settingsOf = (t: Tenant) => (t.settings as any).experimentalViews as { on?: boolean; by?: string; at?: string; terms?: string } | undefined;
const experimentalOn = (t: Tenant) => !!settingsOf(t)?.on;
const acceptedCurrent = (t: Tenant) => settingsOf(t)?.terms === TERMS_VERSION;
/** Whether this role may do it here (role and Areas you use), without throwing. */
const can = (action: string, t: Tenant) => { try { need({ get: () => t } as any, action); return true; } catch { return false; } };
export const noGuest = (c: any) => { if (isGuest(c.get('user'))) throw fail('This is a read-only demo of a made-up company, so nothing is saved. Book a walkthrough to try it on your own workspace: serviceroad.ca', 403); };

// ---------------- the overview ----------------
custom.get('/', async c => {
  const t = need(c, 'custom');
  const { a, rows } = await visibleCategories(c);
  const views: any[] = [];
  for (const r of (await t.db.prepare('SELECT * FROM custom_views ORDER BY updated_at DESC').all<any>()).results) if (await a.sees(r)) views.push({ ...viewOut(r), asked: r.asked.slice(0, 400), runs: await a.runs(r) });
  const cats = [] as any[]; for (const r of rows) cats.push({ ...catOut(r), runs: await a.runs(r) });
  const ex = settingsOf(t);
  return c.json({ categories: cats, views, experimental: { on: !!ex?.on, by: ex?.by ?? '', at: ex?.at ?? '', terms: TERMS_VERSION, accepted: ex?.terms ?? '' },
    canBuild: can('custom.build', t), isOwner: t.role === 'owner' && !t.viewing, fieldTypes: FIELD_TYPES, shareable: shareable() });
});

/** The menu's list: the categories this person can open. */
custom.get('/nav', async c => {
  need(c, 'custom');
  const { rows } = await visibleCategories(c);
  return c.json({ categories: rows.map(r => ({ id: r.id, slug: r.slug, name: r.name })) });
});

// ---------------- categories ----------------
/** How long records are kept, in days, counted from when each was added. Null keeps them until someone removes them.
 *  For lists of people's personal details (resumes, applicants): keep only as long as needed. */
export const KEEP_CHOICES = [90, 180, 365, 730];
const readKeep = (v: unknown): number | null => { if (v === null || v === '' || v === undefined || Number(v) === 0) return null; const n = Number(v); if (!KEEP_CHOICES.includes(n)) throw fail('Pick how long to keep records from the list.'); return n; };

custom.post('/categories', async c => {
  const t = need(c, 'custom.build'); noGuest(c);
  const b = await c.req.json<any>();
  const name = str(b.name, 60); if (!name) throw fail('Give the category a name, for example Products to sell.');
  const fields = readFields(b.fields); const vis = readVisibility(b);
  // A list Ask made can come with its first rows (read off a screenshot, say). All checked before anything is saved.
  const first = (Array.isArray(b.records) ? b.records : []).map((r: any) => readValues(fields, r ?? {})).filter((r: any) => Object.values(r).some(v => v !== '')); if (first.length > AT_ONCE) throw fail(`Up to ${AT_ONCE} records when a list is made. Bring the rest in from a spreadsheet.`);
  const n = (await t.db.prepare('SELECT COUNT(*) n FROM custom_categories WHERE archived=0').first<{ n: number }>())?.n ?? 0;
  if (Number(n) >= MAX_CATEGORIES) throw fail(`A company can have up to ${MAX_CATEGORIES} categories. Archive one first.`);
  let slug = keyOf(name).replace(/_/g, '-').slice(0, 40) || 'list';
  for (let i = 2; await t.db.prepare('SELECT 1 x FROM custom_categories WHERE slug=?').bind(slug).first(); i++) slug = `${keyOf(name).replace(/_/g, '-').slice(0, 36)}-${i}`;
  const id = nid('cc'), now = nowIso(), u = c.get('user');
  await t.db.prepare('INSERT INTO custom_categories (id,slug,name,description,fields,visibility,shared_roles,keep_days,created_by,created_by_name,made_from,archived,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,?)')
    .bind(id, slug, name, str(b.description, 1000), JSON.stringify(fields), vis.visibility, vis.shared_roles, readKeep(b.keep_days), u.id, t.actor, askText(b.made_from), now, now).run();
  for (const data of first) await t.db.prepare('INSERT INTO custom_records (id,category_id,title,data,linked_job_id,created_by,created_by_name,updated_by_name,created_at,updated_at) VALUES (?,?,?,?,NULL,?,?,?,?,?)').bind(nid('cr'), id, titleOf(fields, data), JSON.stringify(data), u.id, t.actor, t.actor, now, now).run();
  return c.json({ id, slug });
});

custom.get('/categories/:slug', async c => {
  need(c, 'custom');
  const { a, cat, fields } = await categoryFor(c, c.req.param('slug'));
  const recs = (await a.t.db.prepare(`SELECT r.*, j.number job_number FROM custom_records r LEFT JOIN jobs j ON j.id=r.linked_job_id WHERE r.category_id=? ORDER BY r.updated_at DESC LIMIT ${LIST_MAX}`).bind(cat.id).all<any>()).results;
  const said = new Map((await a.t.db.prepare(`SELECT x.entity_id, COUNT(*) n FROM comments x JOIN custom_records r ON r.id=x.entity_id WHERE x.entity='record' AND x.deleted=0 AND r.category_id=? GROUP BY x.entity_id`).bind(cat.id).all<any>()).results.map(x => [x.entity_id, Number(x.n)]));
  const views: any[] = []; for (const r of (await a.t.db.prepare('SELECT * FROM custom_views WHERE category_id=? ORDER BY created_at').bind(cat.id).all<any>()).results) if (await a.sees(r)) views.push({ ...viewOut(r), asked: r.asked.slice(0, 400), runs: await a.runs(r) });
  const runs = await a.runs(cat), { cats } = await sourcesFor(c);
  return c.json({ category: { ...catOut(cat), fields }, records: recs.map(r => ({ ...recOut(r), mine: r.created_by === a.v.userId, comments: said.get(r.id) ?? 0 })), views, runs, canShare: a.v.role === 'owner' || cat.created_by === a.v.userId,
    experimental: experimentalOn(a.t), canBuild: can('custom.build', a.t), sources: Object.fromEntries(cats) });
});

custom.patch('/categories/:id', async c => {
  need(c, 'custom'); noGuest(c);
  const { a, cat } = await categoryFor(c, c.req.param('id'));
  if (!(await a.runs(cat))) throw fail('Only the person who made this category, people above them, or an owner can change it.', 403);
  const b = await c.req.json<any>();
  const name = 'name' in b ? str(b.name, 60) : cat.name; if (!name) throw fail('Give the category a name.');
  const fields = 'fields' in b ? readFields(b.fields) : JSON.parse(cat.fields);
  // A field that is taken off keeps its values in the records (and in their history); it just stops showing.
  const vis = 'visibility' in b ? readVisibility(b) : { visibility: cat.visibility, shared_roles: cat.shared_roles };
  if ('visibility' in b && b.visibility !== cat.visibility && !(a.v.role === 'owner' || cat.created_by === a.v.userId)) throw fail('Only the person who made it or an owner can change who sees it.', 403);
  await keepVersion(a.t.db, 'custom_categories', cat.id, 'edit', a.t.actor);
  const keep = 'keep_days' in b ? readKeep(b.keep_days) : cat.keep_days ?? null;
  await a.t.db.prepare('UPDATE custom_categories SET name=?, description=?, fields=?, visibility=?, shared_roles=?, keep_days=?, updated_at=? WHERE id=?')
    .bind(name, 'description' in b ? str(b.description, 1000) : cat.description, JSON.stringify(fields), vis.visibility, vis.shared_roles, keep, nowIso(), cat.id).run();
  return c.json({ ok: true });
});

/** Archive: the category and its records stay in the database and its history; it leaves every menu and search. */
custom.delete('/categories/:id', async c => {
  need(c, 'custom'); noGuest(c);
  const { a, cat } = await categoryFor(c, c.req.param('id'));
  if (!(await a.runs(cat))) throw fail('Only the person who made this category, people above them, or an owner can archive it.', 403);
  await keepVersion(a.t.db, 'custom_categories', cat.id, 'edit', a.t.actor, 'Before archiving');
  await a.t.db.prepare('UPDATE custom_categories SET archived=1, updated_at=? WHERE id=?').bind(nowIso(), cat.id).run();
  return c.json({ ok: true });
});

// ---------------- records ----------------
custom.post('/categories/:id/records', async c => {
  need(c, 'custom'); noGuest(c);
  const { a, cat, fields } = await categoryFor(c, c.req.param('id'));
  const b = await c.req.json<any>();
  if (Array.isArray(b.records)) {   // several at once (Ask, from a screenshot): all checked before any is saved
    if (!b.records.length || b.records.length > AT_ONCE) throw fail(`Between 1 and ${AT_ONCE} records at a time.`);
    const rows = b.records.map((r: any) => readValues(fields, r ?? {})); if (rows.some((r: any) => !Object.values(r).some(v => v !== ''))) throw fail('One of those rows is empty.');
    const now = nowIso(), u = c.get('user'), ids: string[] = [];
    for (const data of rows) { const id = nid('cr'); ids.push(id); await a.t.db.prepare('INSERT INTO custom_records (id,category_id,title,data,linked_job_id,created_by,created_by_name,updated_by_name,created_at,updated_at) VALUES (?,?,?,?,NULL,?,?,?,?,?)').bind(id, cat.id, titleOf(fields, data), JSON.stringify(data), u.id, a.t.actor, a.t.actor, now, now).run(); }
    return c.json({ ids, slug: cat.slug });
  }
  const data = readValues(fields, b.data ?? {});
  if (!Object.values(data).some(v => v !== '')) throw fail('Fill in at least one field.');
  const job = await jobFor(a.t, b.linked_job_id);
  const id = nid('cr'), now = nowIso(), u = c.get('user');
  await a.t.db.prepare('INSERT INTO custom_records (id,category_id,title,data,linked_job_id,created_by,created_by_name,updated_by_name,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(id, cat.id, titleOf(fields, data), JSON.stringify(data), job?.id ?? null, u.id, a.t.actor, a.t.actor, now, now).run();
  return c.json({ id });
});

/** An Excel file as CSV, one per sheet, for the upload below. Read in memory and dropped. */
custom.post('/read-file', async c => {
  need(c, 'custom'); noGuest(c);
  const m = /^data:[^;,]*;base64,([A-Za-z0-9+/=]+)$/.exec(String((await c.req.json<any>()).data ?? ''));
  if (!m) throw fail('Pick an Excel file to read.');
  if (m[1].length > XLSX_MAX * 1.4) throw fail('That workbook is over 25 MB. Keep the one sheet you need and save it as its own file.');
  return c.json({ sheets: readXlsx(new Uint8Array(Buffer.from(m[1], 'base64'))).map(s => ({ name: s.name, rows: Math.max(0, s.rows.length - 1), csv: toCsv(s.rows) })) });
});

/** A spreadsheet into this list. Without commit it only says what would happen; the person checks the columns first. */
custom.post('/categories/:id/import', async c => {
  need(c, 'custom'); noGuest(c);
  const { a, cat, fields } = await categoryFor(c, c.req.param('id'));
  if (!(await a.runs(cat))) throw fail('Only the person who made this category, people above them, or an owner can bring in a file.', 403);
  const b = await c.req.json<any>(), csv = String(b.csv ?? '');
  if (csv.trim().length < 3) throw fail('Pick an Excel or CSV file first.');
  if (csv.length > 30_000_000) throw fail('That file is too large. Split it and bring in each part.');
  const have = (await a.t.db.prepare('SELECT id, data FROM custom_records WHERE category_id=?').bind(cat.id).all<any>()).results.map(r => ({ id: r.id as string, data: JSON.parse(r.data || '{}') }));
  const p = planList(csv, fields, have, { ...(Array.isArray(b.to) ? { to: b.to.map(String) } : {}), ...(typeof b.match === 'string' ? { match: b.match } : {}) });
  if (!p.rows.length) throw fail('No rows under the column names in that file.');
  const n = (d: string) => p.rows.filter(r => r.does === d).length, totals = { add: n('add'), update: n('update'), same: n('same'), skip: n('skip') };
  if (have.length + totals.add > LIST_MAX) throw fail(`A list holds up to ${LIST_MAX.toLocaleString('en-CA')} records. This one has ${have.length.toLocaleString('en-CA')} and the file would add ${totals.add.toLocaleString('en-CA')}.`);
  if (!b.commit) {
    const show = [...p.rows.filter(r => r.errors.length).slice(0, 50), ...p.rows.filter(r => !r.errors.length).slice(0, 8)];
    return c.json({ columns: p.columns, match: p.match, matchable: p.matchable, fields: p.fields, newOptions: p.newOptions, totals, rows: show });
  }
  if (!totals.add && !totals.update) throw fail('There is nothing new in that file to bring in.');
  const now = nowIso(), u = c.get('user'), st: D1PreparedStatement[] = [];
  if (p.fieldsChanged) {
    const next = readFields(p.fields);   // the same checks as the Change screen
    await keepVersion(a.t.db, 'custom_categories', cat.id, 'edit', a.t.actor, 'Before a file was brought in');
    st.push(a.t.db.prepare('UPDATE custom_categories SET fields=?, updated_at=? WHERE id=?').bind(JSON.stringify(next), now, cat.id));
  }
  for (const r of p.rows) {
    if (r.does === 'add') {
      const data = readValues(p.fields, r.data);
      st.push(a.t.db.prepare('INSERT INTO custom_records (id,category_id,title,data,linked_job_id,created_by,created_by_name,updated_by_name,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .bind(nid('cr'), cat.id, titleOf(p.fields, data), JSON.stringify(data), null, u.id, a.t.actor, a.t.actor, now, now));
    } else if (r.does === 'update') {
      // Only what the file has changes; a blank cell never empties a field.
      const data = { ...have.find(x => x.id === r.id)!.data, ...readValues(p.fields, r.data, true) };
      await keepVersion(a.t.db, 'custom_records', r.id!, 'edit', a.t.actor, 'Before a file was brought in');
      st.push(a.t.db.prepare('UPDATE custom_records SET title=?, data=?, updated_by_name=?, updated_at=? WHERE id=?').bind(titleOf(p.fields, data), JSON.stringify(data), a.t.actor, now, r.id!));
    }
  }
  await a.t.db.batch(st);
  return c.json(totals);
});

/** A job by id or number (J-24191, any case), or null when none is given. */
async function jobFor(t: Tenant, v: unknown): Promise<{ id: string } | null> {
  const s = str(v, 40); if (!s) return null;
  const job = await t.db.prepare('SELECT id FROM jobs WHERE id=? OR UPPER(number)=UPPER(?)').bind(s, s).first<any>();
  if (!job) throw fail(`No job ${s} in this company.`);
  return job;
}

export async function recordFor(c: any, id: string) {
  const t = c.get('tenant') as Tenant;
  const r = await t.db.prepare('SELECT r.*, j.number job_number FROM custom_records r LEFT JOIN jobs j ON j.id=r.linked_job_id WHERE r.id=?').bind(id).first<any>();
  if (!r) throw fail('That record is not there.', 404);
  const { a, cat, fields } = await categoryFor(c, r.category_id);
  // The person who added it, or anyone who runs the category.
  const may = await a.runs({ created_by: r.created_by }) || await a.runs(cat);
  return { a, cat, fields, r, may };
}

/** Comments on a record or a view follow the list's own sharing: whoever can open it reads and writes them, nobody else.
 *  Null when this person can't open it. `sees` says which teammates can be told, `link` is where a mention opens. */
export async function ownTalk(c: any, entity: 'record' | 'view', id: string) {
  try {
    need(c, 'custom');
    if (entity === 'record') { const { a, cat, r } = await recordFor(c, id); return { name: `${r.title || 'a record'} in ${cat.name}`, link: `/custom/${cat.slug}?record=${r.id}`, sees: (m: { id: string; role: Role }) => a.seesAs(cat, m) }; }
    const { a, r } = await viewFor(c, id);
    return { name: r.name as string, link: `/custom/view/${r.id}`, sees: (m: { id: string; role: Role }) => a.seesAs(r, m) };
  } catch (e) { if ([403, 404].includes((e as any).status)) return null; throw e; }
}

custom.get('/records/:id', async c => {
  need(c, 'custom');
  const { cat, fields, r, may } = await recordFor(c, c.req.param('id'));
  return c.json({ record: recOut(r), category: { ...catOut(cat), fields }, may });
});

custom.patch('/records/:id', async c => {
  need(c, 'custom'); noGuest(c);
  const { a, fields, r, may } = await recordFor(c, c.req.param('id'));
  if (!may) throw fail('Only the person who added this record, the people who run the category, or an owner can change it.', 403);
  const b = await c.req.json<any>();
  const data = { ...JSON.parse(r.data || '{}'), ...readValues(fields, b.data ?? {}, true) };
  for (const f of fields) if (f.required && (data[f.key] === '' || data[f.key] === undefined)) throw fail(`${f.label} is required.`);
  const jobId = 'linked_job_id' in b ? (await jobFor(a.t, b.linked_job_id))?.id ?? null : r.linked_job_id ?? null;
  await keepVersion(a.t.db, 'custom_records', r.id, 'edit', a.t.actor);
  await a.t.db.prepare('UPDATE custom_records SET title=?, data=?, linked_job_id=?, updated_by_name=?, updated_at=? WHERE id=?').bind(titleOf(fields, data), JSON.stringify(data), jobId, a.t.actor, nowIso(), r.id).run();
  return c.json({ ok: true });
});

custom.delete('/records/:id', async c => {
  need(c, 'custom'); noGuest(c);
  const { a, r, may } = await recordFor(c, c.req.param('id'));
  if (!may) throw fail('Only the person who added this record, the people who run the category, or an owner can remove it.', 403);
  await keepVersion(a.t.db, 'custom_records', r.id, 'remove', a.t.actor);
  await a.t.db.prepare('DELETE FROM custom_records WHERE id=?').bind(r.id).run();
  return c.json({ ok: true });
});

/** Records of the company's own categories linked to one job, only from categories this person can see (job page). */
custom.get('/for-job/:job', async c => {
  need(c, 'custom');
  const { a, rows } = await visibleCategories(c);
  if (!rows.length) return c.json({ records: [] });
  const recs = (await a.t.db.prepare(`SELECT r.id, r.title, r.category_id, r.updated_at FROM custom_records r WHERE r.linked_job_id=? AND r.category_id IN (${rows.map(() => '?').join(',')}) ORDER BY r.updated_at DESC LIMIT 50`)
    .bind(c.req.param('job'), ...rows.map(r => r.id)).all<any>()).results;
  const by = new Map(rows.map(r => [r.id, r]));
  return c.json({ records: recs.map(r => ({ id: r.id, title: r.title || 'Untitled', category: by.get(r.category_id)?.name, link: `/custom/${by.get(r.category_id)?.slug}?record=${r.id}`, updated_at: r.updated_at })) });
});

/** What people said on these records goes with them, files included. */
async function dropTalk(db: D1Database, env: Env | undefined, ids: string[]) {
  if (!ids.length) return; const q = ids.map(() => '?').join(','), on = `SELECT id FROM comments WHERE entity='record' AND entity_id IN (${q})`;
  const files = (await db.prepare(`SELECT file_id FROM attachments WHERE owner='comment' AND file_id IS NOT NULL AND owner_id IN (${on})`).bind(...ids).all<any>()).results;
  await db.prepare(`DELETE FROM attachments WHERE owner='comment' AND owner_id IN (${on})`).bind(...ids).run();
  await db.prepare(`DELETE FROM alert_runs WHERE alert_id='mention' AND item IN (${on})`).bind(...ids).run();
  await db.prepare(`DELETE FROM comments WHERE entity='record' AND entity_id IN (${q})`).bind(...ids).run();
  if (env) for (const f of files) await dropFile(env, db, f.file_id);
}

/** Daily: records past their category's keep period are deleted for good, with their kept versions (privacy, PIPA). */
export async function purgeCustomRetention(db: D1Database, env?: Env) {
  const cats = (await db.prepare('SELECT id, keep_days FROM custom_categories WHERE keep_days IS NOT NULL AND keep_days > 0').all<any>()).results;
  let n = 0;
  for (const cat of cats) {
    const cut = new Date(Date.now() - Number(cat.keep_days) * 86400_000).toISOString();
    const old = (await db.prepare('SELECT id FROM custom_records WHERE category_id=? AND created_at < ?').bind(cat.id, cut).all<any>()).results.map(r => r.id as string);
    for (let i = 0; i < old.length; i += 200) {
      const ids = old.slice(i, i + 200), q = ids.map(() => '?').join(',');
      await db.prepare(`DELETE FROM record_versions WHERE tbl='custom_records' AND row_id IN (${q})`).bind(...ids).run();
      if (env) { const files = (await db.prepare(`SELECT file_id FROM attachments WHERE owner='record' AND file_id IS NOT NULL AND owner_id IN (${q})`).bind(...ids).all<any>()).results; await db.prepare(`DELETE FROM attachments WHERE owner='record' AND owner_id IN (${q})`).bind(...ids).run(); for (const f of files) await dropFile(env, db, f.file_id); }
      await dropTalk(db, env, ids);
      await db.prepare(`DELETE FROM custom_records WHERE id IN (${q})`).bind(...ids).run();
    }
    // Copies of records removed earlier, once they are as old as the keep period.
    const gone = (await db.prepare(`SELECT DISTINCT v.row_id FROM record_versions v WHERE v.tbl='custom_records' AND v.at < ? AND v.data LIKE ? AND NOT EXISTS (SELECT 1 FROM custom_records r WHERE r.id=v.row_id)`).bind(cut, `%"category_id":"${cat.id}"%`).all<any>()).results.map(r => r.row_id as string);
    for (let i = 0; i < gone.length; i += 200) await dropTalk(db, env, gone.slice(i, i + 200));
    await db.prepare(`DELETE FROM record_versions WHERE tbl='custom_records' AND at < ? AND data LIKE ?`).bind(cut, `%"category_id":"${cat.id}"%`).run();
    n += old.length;
  }
  return n;
}

/** Rows for a view: one category's records, flat, with when and by whom. */
custom.get('/rows/:id', async c => {
  need(c, 'custom');
  const { a, cat } = await categoryFor(c, c.req.param('id'));
  const recs = (await a.t.db.prepare(`SELECT * FROM custom_records WHERE category_id=? ORDER BY updated_at DESC LIMIT ${LIST_MAX}`).bind(cat.id).all<any>()).results;
  const fs = JSON.parse(cat.fields || '[]') as Field[], today = localToday(a.t.company.timezone);
  return c.json({ rows: recs.map(r => ({ ...withDueValues(fs, JSON.parse(r.data || '{}'), today), id: r.id, _created: String(r.created_at).slice(0, 10), _by: r.created_by_name })) });
});

/** Search every category this person can see (Ask uses it). Words match the title and every value. */
/** A date with how far off it is already worked out, so the AI never has to count days itself (it missed one, 2026-12-21). */
const dateSaid = (v: string, today: string, runsOut: boolean) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return v; const n = daysUntilDate(today, v), far = n === 0 ? 'today' : n > 0 ? `in ${n} day${n === 1 ? '' : 's'}` : `${-n} day${n === -1 ? '' : 's'} ago`; return `${v} (${far}${runsOut ? `, ${dueOf(v, today)}` : ''})`; };
custom.get('/search', async c => {
  need(c, 'custom');
  const q = str(c.req.query('q'), 80), want = str(c.req.query('category'), 80).toLowerCase();
  const { a, rows } = await visibleCategories(c);
  const cats = rows.filter(r => !want || r.name.toLowerCase().includes(want) || r.slug === want);
  if (!cats.length) return c.json({ searched: q, categories: rows.map(r => r.name), results: [], note: rows.length ? 'No category by that name.' : 'This company has no categories of its own yet, or none are shared with this person.' });
  const words = q.split(/\s+/).filter(w => w.length > 1).slice(0, 5);
  const where = words.map(() => '(r.title LIKE ? OR r.data LIKE ?)').join(' AND ');
  const res = (await a.t.db.prepare(`SELECT r.*, cc.name cat_name, cc.slug cat_slug, cc.fields cat_fields FROM custom_records r JOIN custom_categories cc ON cc.id=r.category_id WHERE r.category_id IN (${cats.map(() => '?').join(',')})${where ? ` AND ${where}` : ''} ORDER BY r.updated_at DESC LIMIT 40`)
    .bind(...cats.map(x => x.id), ...words.flatMap(w => [`%${w}%`, `%${w}%`])).all<any>()).results;
  const inAll = where ? res.length : cats.reduce((n, x) => n + Number(x.records ?? 0), 0);
  return c.json({ searched: q, categories: cats.map(x => ({ name: x.name, records_in_it: Number(x.records ?? 0), fields: JSON.parse(x.fields).map((f: Field) => f.label) })), count: res.length, ...(res.length === 40 && (where || inAll > 40) ? { more: true } : {}), results: res.map(r => {
    const today = localToday(a.t.company.timezone), f = JSON.parse(r.cat_fields || '[]') as Field[], d = withWorkedOut(f, JSON.parse(r.data || '{}'), today);
    return { id: r.id, category: r.cat_name, title: r.title, values: Object.fromEntries(f.filter(x => d[x.key] !== undefined && d[x.key] !== '').map(x => [x.label, x.formula ? sayShown(x, d[x.key]) : x.type === 'date' ? dateSaid(String(d[x.key]), today, isExpiryField(x)) : d[x.key]])), added_by: r.created_by_name, updated: String(r.updated_at).slice(0, 10), link: `/custom/${r.cat_slug}?record=${r.id}` };
  }) });
});

/** Totals over one list, worked out here and never by the AI (sums.ts). It only looks,
 *  so it is a GET: a preview of another role and the public demo may use it too. */
custom.get('/work-out', async c => {
  need(c, 'custom');
  let b: any; try { b = JSON.parse(c.req.query('ask') ?? '') ?? {}; } catch { throw fail('Say what to work out.', 400); }
  const want = str(b.list, 80).toLowerCase(), { a, rows } = await visibleCategories(c), names = rows.map(r => r.name).join(', ');
  if (!rows.length) throw fail('This company has no lists of its own yet, or none are shared with this person.', 404);
  const exact = rows.filter(r => r.name.toLowerCase() === want || r.slug === want), near = exact.length ? exact : rows.filter(r => want && (r.name.toLowerCase().includes(want) || want.includes(r.name.toLowerCase())));
  if (near.length !== 1) throw fail(near.length ? `More than one list fits "${str(b.list, 60)}": ${near.map(r => r.name).join(', ')}. Give the whole name.` : `There is no list called "${str(b.list, 60)}" here. There is: ${names}.`, 404);
  const cat = near[0], recs = (await a.t.db.prepare('SELECT id, title, data FROM custom_records WHERE category_id=? ORDER BY updated_at DESC, id').bind(cat.id).all<any>()).results;
  return c.json({ list: cat.name, link: `/custom/${cat.slug}`, ...workOutList(JSON.parse(cat.fields || '[]'), recs.map(r => ({ id: r.id, title: r.title, values: JSON.parse(r.data || '{}') })), b, localToday(a.t.company.timezone)) });
});

// ---------------- experimental views: the owner's switch ----------------
custom.post('/experimental', async c => {
  const t = need(c, 'admin'); noGuest(c);
  if (t.viewing) throw fail('Switch back to your own view to change this.', 403);
  const b = await c.req.json<{ on?: boolean; accept?: string }>();
  if (b.on && b.accept !== TERMS_VERSION) throw fail('Read and accept what experimental views are first.');
  const row = await c.env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first<any>();
  let cur: any = {}; try { cur = JSON.parse(row?.settings || '{}'); } catch { /* start fresh */ }
  cur.experimentalViews = b.on ? { on: true, by: t.actor, at: nowIso(), terms: TERMS_VERSION } : { on: false, by: t.actor, at: nowIso() };
  await c.env.DB.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify(cur), t.company.id).run();
  return c.json({ ok: true, on: !!b.on });
});

// ---------------- views ----------------
async function sourcesFor(c: any) {
  const { rows } = await visibleCategories(c);
  const cats = new Map(rows.map(r => [`cat:${r.id}`, { name: r.name, slug: r.slug as string, fields: [...withDueFields(JSON.parse(r.fields || '[]')), { key: '_created', label: 'Added on', type: 'date' }, { key: '_by', label: 'Added by', type: 'text' }] as Field[] }]));
  const fieldsOf = (s: string) => s.startsWith('core:') ? CORE_SOURCES[s.slice(5)]?.fields ?? null : cats.get(s)?.fields ?? null;
  return { cats, ctx: { fieldsOf, categorySources: [...cats.keys()] } };
}

custom.post('/views', async c => {
  const t = need(c, 'custom.build'); noGuest(c);
  if (!experimentalOn(t)) throw fail('Experimental views are off for this company. An owner can turn them on in Your own categories.', 403);
  const b = await c.req.json<any>();
  const { ctx } = await sourcesFor(c);
  const spec = checkSpec(b.spec, ctx);
  const name = str(b.name, 60) || 'My view';
  const vis = readVisibility(b);
  const category_id = b.category_id ? String(b.category_id) : null;
  if (category_id && !ctx.categorySources.includes(`cat:${category_id}`)) throw fail('That category is not shared with you.', 404);
  if (Number((await t.db.prepare('SELECT COUNT(*) n FROM custom_views').first<{ n: number }>())?.n ?? 0) >= MAX_VIEWS) throw fail(`A company can keep up to ${MAX_VIEWS} views. Remove one first.`);
  const id = nid('cv'), now = nowIso(), u = c.get('user');
  await t.db.prepare('INSERT INTO custom_views (id,category_id,name,spec,asked,visibility,shared_roles,is_experimental,status,support_status,created_by,created_by_name,created_at,updated_at) VALUES (?,?,?,?,?,?,?,1,\'on\',\'\',?,?,?,?)')
    .bind(id, category_id, name, JSON.stringify(spec), askText(b.asked, ASK_MAX + 10_000), vis.visibility, vis.shared_roles, u.id, t.actor, now, now).run();
  return c.json({ id });
});

async function viewFor(c: any, id: string) {
  const a = await access(c);
  const r = await a.t.db.prepare('SELECT * FROM custom_views WHERE id=?').bind(id).first<any>();
  if (!r || !(await a.sees(r))) throw fail('That view is not there, or it is not shared with you.', 404);
  return { a, r };
}

custom.get('/views/:id', async c => {
  need(c, 'custom');
  const { a, r } = await viewFor(c, c.req.param('id'));
  const { cats } = await sourcesFor(c);
  // The view as stored, re-checked against what this viewer can see: a block on a category they can't open is dropped.
  return c.json({ view: { ...viewOut(r), runs: await a.runs(r) }, sources: Object.fromEntries([...cats].map(([k, v]) => [k, v])), experimental: experimentalOn(a.t) });
});

/** Revert to default (status off), back on, rename, who sees it. Kept versions make every change reversible. */
custom.patch('/views/:id', async c => {
  need(c, 'custom'); noGuest(c);
  const { a, r } = await viewFor(c, c.req.param('id'));
  if (!(await a.runs(r))) throw fail('Only the person who made this view, people above them, or an owner can change it.', 403);
  const b = await c.req.json<any>();
  if (b.status === 'on' && !experimentalOn(a.t)) throw fail('Experimental views are off for this company.', 403);
  const status = b.status === 'off' || b.status === 'on' ? b.status : r.status;
  const vis = 'visibility' in b ? readVisibility(b) : { visibility: r.visibility, shared_roles: r.shared_roles };
  await keepVersion(a.t.db, 'custom_views', r.id, 'edit', a.t.actor, status === 'off' && r.status === 'on' ? 'Reverted to default' : undefined);
  await a.t.db.prepare('UPDATE custom_views SET name=?, status=?, visibility=?, shared_roles=?, updated_at=? WHERE id=?').bind('name' in b ? (str(b.name, 60) || r.name) : r.name, status, vis.visibility, vis.shared_roles, nowIso(), r.id).run();
  return c.json({ ok: true, status });
});

custom.delete('/views/:id', async c => {
  need(c, 'custom'); noGuest(c);
  const { a, r } = await viewFor(c, c.req.param('id'));
  if (!(await a.runs(r))) throw fail('Only the person who made this view, people above them, or an owner can remove it.', 403);
  await keepVersion(a.t.db, 'custom_views', r.id, 'remove', a.t.actor);
  await a.t.db.prepare('DELETE FROM custom_views WHERE id=?').bind(r.id).run();
  return c.json({ ok: true });
});

// ---------------- requests to Service Road ----------------
/** Request official support for a view, or send a custom-build spec. Goes to Service Road's own list (control plane). */
/** Kept on Service Road's own list of what to build next (Plans admin). Nobody has to approve it, nothing waits on it and no
 *  email goes out: the company is always given what works today first. */
export async function sendRequest(c: any, kind: 'promote_view' | 'custom_build' | 'connection', title: string, body: any) {
  const t = c.get('tenant') as Tenant, u = c.get('user') as User;
  await paced(c.env, `build-req:${t.company.id}`, 100, 'requests from this company');
  const id = nid('br'), now = nowIso();
  await c.env.DB.prepare('INSERT INTO build_requests (id,company_id,company_name,kind,title,spec,requested_by,requested_by_name,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,\'open\',?,?)')
    .bind(id, t.company.id, t.company.name, kind, title, JSON.stringify(body), u.id, t.actor, now, now).run();
  return id;
}

custom.post('/views/:id/support', async c => {
  need(c, 'custom'); noGuest(c);
  const { a, r } = await viewFor(c, c.req.param('id'));
  if (!(await a.runs(r))) throw fail('Only the person who made this view, people above them, or an owner can ask for this.', 403);
  if (r.support_status === 'requested') return c.json({ ok: true, already: true });
  const b = await c.req.json<any>().catch(() => ({}));
  await sendRequest(c, 'promote_view', r.name, { asked: r.asked, why: askText(b.why), spec: JSON.parse(r.spec || '{}'), view_id: r.id });
  await a.t.db.prepare("UPDATE custom_views SET support_status='requested', updated_at=? WHERE id=?").bind(nowIso(), r.id).run();
  return c.json({ ok: true });
});

custom.post('/requests', async c => {
  need(c, 'custom.build'); noGuest(c);
  const b = await c.req.json<any>();
  const title = str(b.title, 100); if (!title) throw fail('Give the request a title.');
  const spec = { asked: askText(b.asked), problem: askText(b.problem), needs: (Array.isArray(b.needs) ? b.needs : []).map((x: unknown) => str(x, 1000)).filter(Boolean), data_used: (Array.isArray(b.data_used) ? b.data_used : []).map((x: unknown) => str(x, 1000)).filter(Boolean) };
  const id = await sendRequest(c, 'custom_build', title, spec);
  return c.json({ ok: true, id });
});

custom.get('/requests', async c => {
  const t = need(c, 'custom.build');
  const rows = (await c.env.DB.prepare('SELECT id,kind,title,status,requested_by_name,created_at,reply FROM build_requests WHERE company_id=? ORDER BY created_at DESC LIMIT 50').bind(t.company.id).all<any>()).results;
  return c.json({ requests: rows });
});

// ---------------- Ask Ops if it can do it, and the drafts (AI drafts; a person makes it) ----------------
/** What the product does today, for the capability answer. Route, name, what it does, and the area that can switch it off.
 *  Keep in step with the menu (screens.ts) and with what is live (docs/CHANGELOG.md). Any business reads this: no trade's words. */
export const CORE: [string, string, string, string?][] = [
  ['/home', 'Home and morning brief', 'what needs a decision today, with a personal brief that can be emailed each morning'],
  ['/build', 'Build', `custom tools with their own screens, forms, math and charts, and finished videos and ads in the company's own look: the owner says what they need, reads a plan, ${PRODUCT} builds and tests it, the owner publishes it to the people they pick`],
  ['/connections', 'Connections', `link the accounts and services the company already uses, at the access level the owner picks (look only, look and change, full): anything with an MCP address, an API key or a sign-in, plus company email; ${AGENT} then looks things up there and prepares changes a person allows`],
  ['/files', 'Files', 'every company file in one place, with folders and who may see or change each'],
  ['/custom', 'Your own lists', `lists of the company's own records with typed fields, filled in by hand, from a spreadsheet, or by ${AGENT} from photos and files; with comments, photos and @mentions on each record`],
  ['/custom', 'Fields worked out for you', `a field on your own lists that ${PRODUCT} works out from the other fields, such as margin, percent margin, days left or next due date; also as a column on a view`],
  ['/custom', 'Buttons on your own lists', `a saved button on every record of one of your lists, asked for in plain words in ${AGENT}: one press shows every step and, once confirmed, makes the job, the draft purchase order or supplier, adds to another list and changes the record, for example Award on a winning bid`],
  ['/dash', 'Dashboard', 'numbers, lists, charts and views, arranged the way each person wants them'],
  ['/calculators', 'Calculators', 'calculators for the company’s own rules: the owner describes one, AI drafts it, the owner tries it and adds it, and everyone on staff can use it right away'],
  ['/pages', 'Pages', 'pages and private links for people outside the company, with no sign-in: quote requests, bookings, reviews, a customer seeing the status of their one job, suppliers bidding on work, a renewed certificate sent in; with photo and PDF upload, visit counts, and an owner who publishes'],
  ['/alerts', 'Alerts', 'app notifications and texts at a set time or when something happens (a missed call, a job done, something out of service), set up by asking'],
  ['/agents', 'Team agents', 'an AI agent for each team, with the instructions its lead writes and only what that team may see'],
  ['/customers', 'Customers', 'customers, their places and contacts, jobs, account health'],
  ['/sales/pipeline', 'Pipeline', 'sales opportunities by stage', 'crm'],
  ['/tasks', 'Follow-ups', 'follow-up tasks with due dates and reminders', 'crm'],
  ['/quotes', 'Quotes', `quotes to customers priced from the price book, one price or two to four options (good, better, best) the customer switches between on a private live link and signs there; shows when they open it, which option is on their screen and for how long; owner and office see the cost and margin of each option; when it is signed ${PRODUCT} can make the job, hold what it needs and draft the deposit invoice`, 'quotes'],
  ['/jobs', 'Jobs', 'every job or booking for a customer: what, where, when, who, job log, handoff, comments, files'],
  ['/board', 'Board', 'one day or week at a glance: who and what is booked on which job by the hour, conflicts and hours limits'],
  ['/calendar', 'Calendar', 'company calendar of bookings, time off and events'],
  ['/tickets', 'Work orders', 'the record of finished work, filled in from the job, signed or approved by the customer, priced from the price book, approved by the office'],
  ['/invoices', 'Invoices', 'invoices from approved work or written directly, price book, sent and paid status, card payment through the company’s own Stripe account'],
  ['/finance', 'Finance', 'revenue, who owes money, profit by job and customer, forecast', 'finance'],
  ['/spend', 'Spend', 'card and fuel charges, supplier costs', 'inbox'],
  ['/inbox', 'Inbox', 'the company mailbox sorted by AI', 'inbox'],
  ['/calls', 'Calls and voicemail', 'the company phone line, voicemail written out, texts', 'calls'],
  ['/team', 'Team', 'team chat channels and private messages, with files and Catch me up'],
  ['/capture', 'Capture', 'photograph receipts, paper forms and documents; AI reads them into drafts a person checks'],
  ['/records', 'Records', 'saved documents and emails, searchable'],
  ['/people', 'People', 'everyone who works here: certificates and licences with expiry dates, time off, documents, pay rates'],
  ['/timesheets', 'Timesheets', 'hours by person and pay type, approval, payroll export, payroll checks', 'time'],
  ['/sheets', 'Day sheets', 'each person’s own day: jobs, places and times, sent the evening before'],
  ['/renewals', 'Renewals', 'certificates, licences, inspections and any expiry date on your own lists, expired and coming due; a drafted reminder for each that a person sends by email or text, with a private one-photo upload link and no sign-in; the AI reads the new date off the photo, a person confirms it, and the record updates with its history kept'],
  ['/renewals?tab=auditor', 'Auditor links', 'a read-only page for an auditor or a customer, behind a private link with an end date: the owner picks what it shows, sees it first, and can cancel it any time'],
  ['/stock', 'Equipment and stock', 'labelled equipment, products and parts with QR labels, counts and reorder levels'],
  ['/scan', 'Scan parts', 'a phone screen: scan a label or barcode, pick the job, and it comes off the shelf'],
  ['/purchasing?tab=parts', 'Parts to order', 'what next week’s booked jobs will run short of, supplier price sheets compared by who has enough, and draft orders with the supplier email written, sent when a person approves', 'purchasing'],
  ['/rentals', 'Rentals', 'renting things out, a public booking page, requests a person confirms', 'rentals'],
  ['/fleet', 'Vehicles and equipment', 'vehicles and machines: status, service and inspection dates, checks before use, documents, photos'],
  ['/custom', 'Vehicles coming back empty', 'a view of vehicles finishing a job in the next 7 days with waiting work near where they finish, the distance by road, and for owners and office the extra margin with its math'],
  ['/sitemap', 'Map', 'satellite map of the company’s places, jobs and vehicles, with notes and routes'],
  ['/live', 'Live location', 'where people on shift are, opt-in per shift', 'live'],
  ['/safety', 'Safety', 'safety checks before work, safety meetings, near misses, incidents, check-ins for people working away', 'safety'],
  ['/projects', 'Projects', 'large projects: estimates, purchasing, change orders, budgets, rosters'],
  ['/scheduled', 'Scheduled reports', 'reports emailed on a schedule to the team or customers', 'reports'],
  ['/accounting', 'Sage Intacct export', 'invoices and labour journal exported to Sage Intacct'],
  ['/add', 'Add', 'every screen that is not on the company’s menu yet, by menu section: an owner adds one with a press; and Create your own, for lists, views, calculators and tools'],
  ['/settings', 'Settings', 'company profile, plan, roles and who sees what, AI access, computers, areas you use, menu order'],
];
/** The same, for this company: its own words for things, and the energy pack's screens only for a company in that trade. */
export const coreFor = (s: Parameters<typeof lineFor>[0]): typeof CORE => [...CORE.map(([to, name, does, area]) => [to, relabel(vocab(s), name), does, area] as (typeof CORE)[number]), ...(isOilfield(s) ? ENERGY_SCREENS : [])];
const NOT_BUILT = `Not built in ${PRODUCT} today: tap to pay in person, a customer-facing online store, payroll deposits, live vehicle GPS feeds (people can share their phone location for a shift), email rules that create jobs by themselves (${PRODUCT} drafts a job from an email and a person checks it), a ready-made accounting sync other than the Sage Intacct export and CSV (an accounting service with an API or MCP address can still be linked in Connections), outside e-signature services (customers sign quotes and finished work in ${PRODUCT}), text message marketing.`;

function capabilityPrompt(t: Tenant, cats: any[], ex: boolean) {
  const off = new Set((t.settings as any).areasOff ?? []);
  return `You answer one question inside ${PRODUCT} for ${companyContext(t.company.name, t.settings)}
The person asking is signed in as ${t.role}. They want to know if ${PRODUCT} can do something. Answer honestly in exactly one of three tiers, by calling the capability tool:
1. "core": ${PRODUCT} already does it. Pick the screen below. If that part is turned off for this company, say an owner can put it on the menu from Add.
2. "build": ${PRODUCT} does not do it as a regular screen, but it can be built inside this workspace from typed records the company keeps itself. Two kinds:
   - "category": a list of the company's own records with typed fields (videos and how they did, products to sell, retainers, applicants, properties, gear on loan). Draft the fields: 3 to 12, the most useful first, plain labels. Types: ${FIELD_TYPES.map(([k, l]) => `${k} (${l})`).join(', ')}. A pick list needs 2 to 12 options. Use a calc field for anything that can be worked out (a margin, days out, a next due date) instead of asking someone to type it, and include the fields it needs. For calc: ${CALC_HELP}.
   - "view": a different way of looking at records the company already has (its own lists, jobs, customers, people, invoices, vehicles, work orders): a board, chart, counts, a filtered table, or a map of jobs and vehicles. Views are experimental${ex ? ' and turned on for this company' : ', and are turned off for this company until the owner turns them on'}.
3. "custom": it needs something ${PRODUCT} cannot reach or do by itself (a sign-in to another company's system, hardware, automatic actions on money or customers). Never leave it at that. Give closest: the nearest thing ${PRODUCT} can set up today that gets them most of the result, such as a list or tool filled in from screenshots or a file, with current facts looked up on the web. Start closest.headline with what they get, not with what is missing. Pick tier 1 or 2 instead whenever one of those gets them there.
Never say ${PRODUCT} does something it does not. ${NOT_BUILT}
People confirm money, people, customers, hiring and publishing: never offer anything that acts on those by itself.

${PRODUCT} screens (route, name, what it does)${off.size ? '. Turned off for this company: ' + [...off].join(', ') : ''}:
${coreFor(t.settings).map(([r, n, d, area]) => `- ${r} ${n}: ${d}${area && off.has(area) ? ' (turned off here)' : ''}`).join('\n')}

This company's own categories already (route, name, fields): ${cats.length ? cats.map(c => `/custom/${c.slug} ${c.name} (${JSON.parse(c.fields).map((f: Field) => f.label).join(', ')})`).join('; ') : 'none yet'}.
If one of those already covers the request, answer "core" with that exact route and say so.
${PLAIN} ${ownWords(t.settings)} The headline is one sentence.`;
}

const CAPABILITY_TOOL = { name: 'capability', description: 'Give the answer.', input_schema: { type: 'object', properties: {
  tier: { type: 'string', enum: ['core', 'build', 'custom'] },
  headline: { type: 'string', description: 'One plain sentence: the answer.' },
  core: { type: 'object', properties: { route: { type: 'string' }, name: { type: 'string' }, how: { type: 'string', description: 'One or two sentences on where to find it or how to use it.' }, turned_off: { type: 'boolean' } } },
  build: { type: 'object', properties: { kind: { type: 'string', enum: ['category', 'view'] }, name: { type: 'string' }, description: { type: 'string' },
    fields: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, type: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, required: { type: 'boolean' }, formula: { type: 'string', description: 'Only for calc.' }, shows: { type: 'string', description: 'Only for calc.' } }, required: ['label', 'type'] } },
    personal: { type: 'boolean', description: "For a category: true when its records hold personal details about people (resumes, applicants, licences, health, home addresses, phone numbers of private persons)." },
  } },
  closest: { type: 'object', description: 'Always with custom.', properties: { headline: { type: 'string', description: `One plain sentence: what ${PRODUCT} can set up for them today.` }, ask: { type: 'string', description: `The request to build it, complete, in the first person, as they would say it to ${AGENT}: what it keeps, where the facts come from (screenshots, a file, typed in, the web) and what they see.` }, send: { type: 'string', description: 'What they should have ready, such as screenshots of each contract. Leave out when nothing.' } }, required: ['headline', 'ask'] },
  custom: { type: 'object', properties: { title: { type: 'string' }, problem: { type: 'string', description: 'What the company is trying to do, in their words.' }, needs: { type: 'array', items: { type: 'string' }, description: 'What would have to be built or connected.' }, data_used: { type: 'array', items: { type: 'string' }, description: `${PRODUCT} records it would use.` } } },
}, required: ['tier', 'headline'] } };

export async function callTool(c: any, system: string, tool: any, ask: string, maxTokens = 8000, model: AiModel = 'sr-opus') {
  const t = c.get('tenant') as Tenant;
  await paced(c.env, `custom-ai-u:${(c.get('user') as User).id}`, 200, 'things drafted by one person');
  const meter = newMeter(), t0 = Date.now();
  const { d, stop } = await toolAnswer(c.env, meter, model, { system, tool, ask, maxTokens });
  if (!d) { logBuildFailed({ what: tool.name, company: t.company.id, why: `no finished answer (${stop || 'none'})`, ms: Date.now() - t0, usd: meter.usd }); throw fail(`${PRODUCT} did not finish that answer, so nothing was made. Your words are still here: press it again.`, 502); }
  return { d, cost: +meter.usd.toFixed(4) };
}

/** Ask Ops if it can do something. Nothing is made here: the answer carries a draft a person reviews. */
custom.post('/ask', async c => {
  const t = need(c, 'custom');
  const b = await c.req.json<any>(); const q = askText(b.q); if (q.length < 4) throw fail(`Say what you want ${PRODUCT} to do.`);
  const { rows } = await visibleCategories(c);
  const held = await holdQuestion(c, b.model);   // the first step of building something: counted as a question, on the building model
  const { d, cost } = await callTool(c, capabilityPrompt(t, rows, experimentalOn(t)), CAPABILITY_TOOL, q, undefined, held.model).catch(async e => { await held.release(); throw e; });
  await held.settle(cost);
  const tier = ['core', 'build', 'custom'].includes(d.tier) ? d.tier : 'custom';
  const out: any = { tier, headline: str(d.headline, 400), asked: q, cost, canBuild: can('custom.build', t), experimental: experimentalOn(t), isOwner: t.role === 'owner' && !t.viewing };
  if (tier === 'core') {
    // Match the route the model gave to a real screen: an own category by slug or name, or a core screen (a deeper path
    // such as /jobs/123 or /settings?tab=x counts as its screen). Anything else is not offered as a link.
    const route = String(d.core?.route ?? '').trim(), low = route.toLowerCase(), base = low.split(/[?#]/)[0];
    const own = low.startsWith('/custom/') ? rows.find(r => base === `/custom/${r.slug}` || decodeURIComponent(base) === `/custom/${r.name.toLowerCase()}` || keyOf(decodeURIComponent(base.slice(8))) === keyOf(r.name)) : undefined;
    const screens = coreFor(t.settings), known = screens.find(([r]) => base === r) ?? screens.filter(([r]) => base.startsWith(r + '/')).sort((x, y) => y[0].length - x[0].length)[0];
    out.core = own ? { route: `/custom/${own.slug}`, name: own.name, how: str(d.core?.how, 900) } : known ? { route: known[0], name: known[1], how: str(d.core?.how, 900), turned_off: !!(known[3] && ((t.settings as any).areasOff ?? []).includes(known[3])) } : null;
    if (!out.core) { out.tier = 'custom'; out.custom = { title: q.slice(0, 80), problem: q, needs: [], data_used: [] }; out.headline = `No screen in ${PRODUCT} is that exactly, so here is what ${PRODUCT} can set up for you.`; }
  } else if (tier === 'build') {
    const kind = d.build?.kind === 'view' ? 'view' : 'category';
    if (kind === 'category') {
      let fields: Field[] = []; try { fields = readFields(d.build?.fields); } catch { fields = [{ key: 'name', label: 'Name', type: 'text' }]; }
      out.build = { kind, name: str(d.build?.name, 60) || 'New category', description: str(d.build?.description, 1000), fields, personal: d.build?.personal === true };
    } else out.build = { kind, name: str(d.build?.name, 60) || 'New view', description: str(d.build?.description, 1000) };
  } else {
    out.custom = { title: str(d.custom?.title, 100) || q.slice(0, 80), problem: str(d.custom?.problem, 4000) || q, needs: (Array.isArray(d.custom?.needs) ? d.custom.needs : []).map((x: unknown) => str(x, 200)).filter(Boolean).slice(0, 8), data_used: (Array.isArray(d.custom?.data_used) ? d.custom.data_used : []).map((x: unknown) => str(x, 120)).filter(Boolean).slice(0, 8) };
  }
  // Something they can start now, every time: in their own words when the AI left it out.
  if (out.tier === 'custom') out.closest = { headline: str(d.closest?.headline, 300) || `${PRODUCT} can set up the closest thing to this today.`, ask: str(d.closest?.ask, 4000) || `Set up the closest thing to this that works in ${PRODUCT} today: ${q}`.slice(0, 4000), send: str(d.closest?.send, 300) };
  return c.json(out);
});

const VIEW_TOOL = { name: 'view', description: 'Give the view.', input_schema: { type: 'object', properties: {
  name: { type: 'string', description: 'Short name, up to 40 characters.' },
  summary: { type: 'string', description: 'One plain sentence on what the view shows.' },
  missing: { type: 'string', description: 'Only when part of the ask cannot be shown: one plain sentence on what is left out and why (no source has it, or this person cannot see it). Leave out otherwise.' },
  spec: { type: 'object', description: 'Always include it, complete.', required: ['root', 'elements'], properties: {
    root: { type: 'string', description: 'The id of the element that holds the rest.' },
    elements: { type: 'object', description: 'Every block by its id.', additionalProperties: { type: 'object', required: ['type', 'props'], properties: { type: { type: 'string', enum: Object.keys(CATALOG) }, props: { type: 'object' }, children: { type: 'array', items: { type: 'string' }, description: 'Ids, for a container.' } } } },
    calculated: { type: 'array', items: { type: 'object' } } } },
}, required: ['name', 'spec'] } };

/** Draft an experimental view. Checked against the catalog before it comes back; nothing is stored. */
custom.post('/draft/view', async c => {
  const t = need(c, 'custom.build');
  if (!experimentalOn(t)) throw fail('Experimental views are off for this company. An owner can turn them on in Your own categories.', 403);
  if (!acceptedCurrent(t)) throw fail(`The experimental views notice changed (what goes to the AI and where). An owner reads and accepts the new one in Your own categories before ${PRODUCT} drafts another view. Views you have keep working.`, 403);
  const b = await c.req.json<any>(); const q = askText(b.ask, ASK_MAX + 10_000); if (q.length < 4) throw fail('Say what the view should show.');
  const said = b.context ? `${q}\n\nWhat this refers to, from the conversation before it:\n${shortened(b.context, 120_000)}` : q;
  const { cats, ctx } = await sourcesFor(c);
  const closed = Object.entries(CORE_SOURCES).filter(([, v]) => !sourceOpen(v.need, t.role, p => can(p, t))).map(([, v]) => v.label);
  const focus = b.category_id && cats.has(`cat:${b.category_id}`) ? `cat:${b.category_id}` : '';
  const srcLines = [...[...cats].map(([k, v]) => `- ${k} (${v.name}, the company's own category): fields ${v.fields.map(f => `${f.key} [${f.formula ? f.shows : f.type}${f.options ? ': ' + f.options.join('|') : ''}] "${f.label}"`).join(', ')}`),
    ...Object.entries(CORE_SOURCES).filter(([, v]) => sourceOpen(v.need, t.role, p => can(p, t))).map(([k, v]) => `- core:${k} (${v.label}${v.hint ? ': ' + v.hint : ''}): fields ${v.fields.filter(f => !f.energy || isOilfield(t.settings)).map(f => `${f.key} [${f.type}${f.options ? ': ' + f.options.join('|') : ''}]`).join(', ')}`)].join('\n');
  const system = `You design one experimental view inside ${PRODUCT} for ${t.company.name}.${currencySays()} You may only use these blocks, exactly as described. Nothing else can be drawn, and nothing can run code.
${catalogPrompt()}

Sources (use the id exactly):
${srcLines}
${closed.length ? `\nNot open to this person (never use them; if the ask needs one, show what you can and say so in missing): ${closed.join('; ')}` : ''}
${focus ? `\nThe view is for ${focus} (${cats.get(focus)!.name}); use it as the main source.` : ''}
Rules: the root is a Stack. Start with a Heading and a one-line Note on what the view shows. Use as many blocks as the ask needs, up to 80: every item the person listed gets its own block, named the way they named it, or a line in missing that says why not. An ask without a list needs 2 to 10. Name only fields that exist on the block's source. A rowAction only sets a pick-list or yes/no field on the company's own category records, and the person confirms it on screen. When the ask names a time (today, this week, this month, last 30 days, next 30 days, a set of dates), filter that block's date field with within or from/to; a FilterBar with a dateField lets the person change it. Lay it out like a designed dashboard: the headline numbers first as KpiCards side by side in a Grid (2 to 4 to a row; more than 4 go in more Grids), then the main block (a map, board or chart) full width, two charts side by side in a Grid of 2, any table last. When the ask is about where things are, use a MapBlock. Keep labels short and plain, no emoji.
Dates that run out (a field with a matching __due field, or core:expiries): always show the ones that have already expired, in their own tile or first in the table, not only the next 30 days. Filter the __due or due field, or within past for expired. In tables put the date or number that matters in the second column, right after the name, so it shows on a phone; phone numbers and notes go last.
missing: say what this view can't show. A view reads only the sources above, but ${PRODUCT} holds more than a view can read, so never write that ${PRODUCT} doesn't have something. These screens are in ${PRODUCT} today: ${CORE.map(([, n]) => n).join(', ')}, Purchasing. If the ask needs one of them, say the view can't do that part and name the screen.`;
  const held = await holdBuild(c, b.model);   // counted with the month's builds
  let lastErr = '', out: any = null, cost = 0, last: any = null; const t0 = Date.now();
  const made = (d: any, spec: any, note: string) => ({ name: str(d.name, 60) || 'New view', summary: str(d.summary, 400), spec, ...(note ? { note } : {}) });
  for (let attempt = 0; attempt < 2 && !out; attempt++) {
    if (attempt && Date.now() - t0 > 100_000) break;   // a second draft would outlast the request: keep what holds up of the first
    const r = await callTool(c, system, VIEW_TOOL, attempt ? `${said}\n\nYour last view was refused: ${lastErr}. Fix that and call the view tool again.` : said, 12_000, held.model).catch(async e => { await held.settle(cost); await held.release(); throw e; });
    cost += r.cost; last = r.d;
    try { out = made(r.d, withExpired(checkSpec(r.d.spec, ctx), ctx.fieldsOf), str(r.d.missing, 1200)); } catch (e) { lastErr = (e as Error).message; }
  }
  // Twice refused only for its row button: keep the view, leave the button off, and say so on the review screen.
  if (!out && last && /row button/i.test(lastErr)) {
    try { out = made(last, checkSpec(withoutRowActions(last.spec), ctx), `${PRODUCT} left the row button off (${lastErr.replace(/\.$/, '')}). The rest of the view is as asked.`); } catch { /* keep the first reason */ }
  }
  // Still refused: one bad block should not cost the person the whole view. Show the ones that hold up and name the rest.
  if (!out && last) { const s = salvage(last.spec, ctx); if (s) out = made(last, withExpired(s.spec, ctx.fieldsOf), [s.left.length ? `${PRODUCT} left out ${s.left.length === 1 ? 'one block' : `${s.left.length} blocks`} it could not draw (${s.left.join('; ').slice(0, 600)}).` : '', str(last.missing, 1200)].filter(Boolean).join(' ')); }
  await held.settle(cost); if (!out) await held.release();
  if (!out) { logBuildFailed({ what: 'view', company: t.company.id, why: lastErr, ms: Date.now() - t0, usd: cost }); throw fail(`${PRODUCT} could not finish drawing that: ${lastErr} Nothing was saved and it did not count against your builds. Press Draw it again, or ask for fewer things on one view.`, 422); }
  return c.json({ ...out, asked: q, cost, sources: Object.fromEntries(cats) });
});

/** Draft a category's fields from plain words, for the review form. Nothing is stored. */
custom.post('/draft/category', async c => {
  const t = need(c, 'custom.build');
  const b = await c.req.json<any>(); const q = askText(b.ask); if (q.length < 3) throw fail('Say what the category is for.');
  const { rows } = await visibleCategories(c);
  const held = await holdBuild(c, b.model);
  const { d, cost } = await callTool(c, capabilityPrompt(t, rows, experimentalOn(t)) + '\nThe person has already chosen to make a category: answer tier "build" with kind "category".', CAPABILITY_TOOL, q, undefined, held.model).catch(async e => { await held.release(); throw e; });
  await held.settle(cost);
  let fields: Field[]; try { fields = readFields(d.build?.fields); } catch { fields = [{ key: 'name', label: 'Name', type: 'text' }]; }
  return c.json({ name: str(d.build?.name, 60) || q.slice(0, 40), description: str(d.build?.description, 1000), fields, personal: d.build?.personal === true, asked: q, cost });
});

