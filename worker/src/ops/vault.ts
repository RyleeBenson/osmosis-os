// Files (Rylee, 2026-12-19): every company file in one place, like a Finder running behind Ops.
//
// Two kinds of place:
// - Places Ops fills by itself. Every conversation, job, customer, vehicle, person, quote, invoice, own-list record and
//   so on is its own place, holding the files sent or kept there. Nothing is moved or copied: this reads the files where
//   they already live, under that place's own rules, and opens them through that place's own file address, which checks
//   again. A private conversation stays private: the owner does not see its files unless they are in it.
// - Company folders. The company files things here on purpose. The owner sets who can see and who can change each folder
//   (everyone, by role or by person); a folder inside another follows it unless it has its own. The owner sees every folder.
//
// Every rename, move, replace and removal keeps the earlier version (record_versions). Removing keeps the stored file so it
// can be put back; only an owner deletes a file for good, and the stored copy goes once nothing else in Ops points at it.
import { Hono, type Context } from 'hono';
import type { Env, User } from '../env';
import { need, can, isCrew, type Tenant } from './tenant';
import { members, sees, isDirect, memberIds, mayOpen } from './space';
import { ownTalk } from './custom';
import { checkAttachments, attachmentFile } from './attach';
import { takeUpload, fileDetail } from './uploads';
import { putFile, streamFile, dropFile } from '../files';
import { keepVersion, versionsOf, restoreVersion } from './versions';
import { vocab, cap } from './words';
import { localToday } from './sample';
import { typed, words } from '../asktext';
import { isGuest } from '../guest';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 12)}`;
const nowIso = () => new Date().toISOString();
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const STAFF = ['owner', 'dispatcher', 'office', 'manager'];
export const ACCESS_ROLES = ['owner', 'dispatcher', 'office', 'manager', 'supervisor', 'field', 'sales'];
const MAX_DEPTH = 8, MAX_FOLDERS = 2000, PER_SOURCE = 3000;

export type Group = 'folders' | 'conversations' | 'jobs' | 'customers' | 'vehicles' | 'people' | 'equipment' | 'certs' | 'sales' | 'safety' | 'lists' | 'followups' | 'records' | 'pages';
export const GROUPS: [Group, string][] = [
  ['folders', 'Company folders'], ['conversations', 'Conversations'], ['jobs', 'Jobs'], ['customers', 'Customers'], ['vehicles', 'Vehicles'],
  ['people', 'People'], ['equipment', 'Equipment and stock'], ['certs', 'Certificates and papers'], ['sales', 'Quotes, invoices and rentals'], ['safety', 'Safety'],
  ['lists', 'Your own lists'], ['followups', 'Follow-ups'], ['records', 'Saved records'], ['pages', 'Requests from your pages'],
];
export type Bucket = { key: string; group: Group; label: string; link: string };
export type Entry = {
  id: string; name: string; type: 'photo' | 'pdf' | 'video' | 'audio' | 'file'; detail: string; at: string; by: string;
  buckets: string[]; open: string; expires?: string; cert?: boolean; note?: string; vault?: { folder: string; can_change: boolean; filed: boolean };
};
const typeOf = (mime: string | null | undefined, name = ''): Entry['type'] => {
  const m = String(mime ?? '');
  if (m.startsWith('image/')) return 'photo'; if (m === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  if (m.startsWith('video/')) return 'video'; if (m.startsWith('audio/')) return 'audio'; return 'file';
};
const sizeOf = (bytes: unknown) => { const n = Number(bytes) || 0; return n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} MB` : n ? `${Math.max(1, Math.round(n / 1000))} KB` : ''; };
const inList = (ids: string[]) => ids.map(() => '?').join(',');
async function rows<T = any>(db: D1Database, sql: string, ...args: unknown[]): Promise<T[]> {
  // A place that can't be read shows nothing (never more than it should), and the error is logged so it is seen.
  try { return (await db.prepare(sql).bind(...args).all<T>()).results; } catch (e) { console.error('files: read failed', (e as Error).message, sql.slice(0, 120)); return []; }
}
/** Look rows up by id in chunks, so a long list never makes one huge statement. */
async function byIds<T = any>(db: D1Database, sql: (marks: string) => string, ids: string[]): Promise<T[]> {
  const out: T[] = []; const list = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < list.length; i += 400) { const part = list.slice(i, i + 400); out.push(...await rows<T>(db, sql(inList(part)), ...part)); }
  return out;
}

// ---------- company folders: who may see and change ----------
export type Access = { view: string[]; edit: string[] };
const DEFAULT_TOP: Access = { view: ['all'], edit: ['role:owner'] };
const parseAccess = (s: unknown): Access | null => {
  if (!s) return null;
  try { const a = typeof s === 'string' ? JSON.parse(s) : s; return { view: Array.isArray(a?.view) ? a.view.map(String) : [], edit: Array.isArray(a?.edit) ? a.edit.map(String) : [] }; } catch { return null; }
};
/** Check what an owner sent: only everyone, a role or a person of this company. */
export function cleanAccess(a: any, memberIdsOk: Set<string>): Access {
  const ok = (x: string) => x === 'all' || (x.startsWith('role:') && ACCESS_ROLES.includes(x.slice(5))) || (x.startsWith('user:') && memberIdsOk.has(x.slice(5)));
  // Refuse what it can't name rather than drop it quietly: a folder saved with fewer people than the owner picked is a surprise.
  const one = (list: unknown) => { const all = (Array.isArray(list) ? list : []).map(String); if (all.some(x => !ok(x))) throw fail('Pick people in this company, roles, or everyone.'); return [...new Set(all)].slice(0, 200); };
  const view = one(a?.view), edit = one(a?.edit);
  return { view, edit };
}
const hits = (list: string[], t: Tenant, userId: string) => list.some(x => (x === 'all' && t.role !== 'customer') || x === `role:${t.role}` || x === `user:${userId}`);

type Folder = { id: string; parent_id: string | null; name: string; access: string; created_by: string; created_by_user: string; created_at: string; updated_at: string };
export class Folders {
  byId = new Map<string, Folder>();
  constructor(list: Folder[]) { for (const f of list) this.byId.set(f.id, f); }
  static async load(db: D1Database) { return new Folders(await rows<Folder>(db, `SELECT id, parent_id, name, access, created_by, created_by_user, created_at, updated_at FROM vault_folders ORDER BY name LIMIT ${MAX_FOLDERS}`)); }
  /** The access that applies: the folder's own, or the nearest folder above it that sets one. */
  access(id: string): Access {
    let f = this.byId.get(id), n = 0;
    while (f && n++ < MAX_DEPTH + 2) { const a = parseAccess(f.access); if (a) return a; f = f.parent_id ? this.byId.get(f.parent_id) : undefined; }
    return DEFAULT_TOP;
  }
  /** Where an access setting comes from, for the screen: the folder itself or the one above that sets it. */
  from(id: string): string | null {
    let f = this.byId.get(id), n = 0;
    while (f && n++ < MAX_DEPTH + 2) { if (parseAccess(f.access)) return f.id; f = f.parent_id ? this.byId.get(f.parent_id) : undefined; }
    return null;
  }
  path(id: string): Folder[] { const out: Folder[] = []; let f = this.byId.get(id); while (f && out.length < MAX_DEPTH + 2) { out.unshift(f); f = f.parent_id ? this.byId.get(f.parent_id) : undefined; } return out; }
  depth(id: string) { return this.path(id).length; }
  canView(t: Tenant, userId: string, id: string) { if (!this.byId.has(id) || t.role === 'customer') return false; if (t.role === 'owner') return true; const a = this.access(id); return hits(a.view, t, userId) || hits(a.edit, t, userId); }
  canEdit(t: Tenant, userId: string, id: string) { if (!this.byId.has(id) || t.role === 'customer') return false; if (t.role === 'owner') return true; return hits(this.access(id).edit, t, userId); }
  /** A folder inside, at any depth (so a folder can't be moved into itself). */
  inside(id: string, maybeChild: string) { return this.path(maybeChild).some(f => f.id === id); }
}

/** Words for an access list, so nobody has to guess who sees a folder. */
export function accessWords(a: Access, names: Map<string, string>) {
  const word = (x: string) => x === 'all' ? 'everyone in the company' : x.startsWith('role:') ? ROLE_WORD[x.slice(5)] ?? x.slice(5) : names.get(x.slice(5)) ?? 'someone who left';
  const list = (l: string[]) => l.length ? l.map(word).join(', ') : 'nobody else';
  return { view: a.view.includes('all') ? 'Everyone in the company' : cap(list([...new Set([...a.view, ...a.edit])])), edit: cap(list(a.edit)) };
}
const ROLE_WORD: Record<string, string> = { owner: 'owners', dispatcher: 'dispatch', office: 'the office', manager: 'managers', supervisor: 'supervisors', field: 'field staff', sales: 'sales' };

// ---------- everything this person may see ----------
type Found = { entries: Entry[]; buckets: Map<string, Bucket>; folders: Folders };
/**
 * Every file this person may open, each with the places it belongs to. Each place is read under its own rules,
 * the same ones its own screen and file address use, and the open address goes back through that place.
 */
export async function visibleFiles(c: Context<Ctx>): Promise<Found> {
  const t = c.get('tenant'), u = c.get('user'), db = t.db, v = vocab(t.settings);
  if (t.role === 'customer') throw fail('Not found', 404);
  const out: Entry[] = []; const buckets = new Map<string, Bucket>();
  const add = (b: Bucket) => { if (!buckets.has(b.key)) buckets.set(b.key, b); return b.key; };
  const staff = STAFF.includes(t.role), crew = isCrew(t.role);
  const myJobs = crew && t.personId ? new Set((await rows(db, 'SELECT DISTINCT b.job_id FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE cr.person_id=?', t.personId)).map(r => r.job_id)) : new Set<string>();
  const seesJob = (jobId: string | null) => staff || (!!jobId && myJobs.has(jobId));
  // Things that need a name on screen, filled in at the end in one look-up per kind.
  const want: Record<string, Set<string>> = { job: new Set(), customer: new Set(), unit: new Set(), person: new Set(), invoice: new Set(), ticket: new Set(), quote: new Set(), rental: new Set(), safety: new Set(), asset: new Set(), item: new Set() };
  const place = (kind: string, id: string): string => {
    want[kind]?.add(id);
    const group: Group = kind === 'job' || kind === 'ticket' ? 'jobs' : kind === 'customer' ? 'customers' : kind === 'unit' ? 'vehicles' : kind === 'person' ? 'people' : kind === 'asset' || kind === 'item' ? 'equipment' : kind === 'safety' ? 'safety' : 'sales';
    const link = kind === 'job' ? `/jobs/${id}` : kind === 'ticket' ? `/tickets/${id}` : kind === 'customer' ? `/customers/${id}` : kind === 'unit' ? `/fleet/${id}` : kind === 'person' ? `/people/${id}` : kind === 'invoice' ? `/invoices/${id}` : kind === 'quote' ? `/quotes/${id}` : kind === 'rental' ? `/rentals?open=${id}` : kind === 'safety' ? `/safety/${id}` : '/stock';
    return add({ key: `${kind}:${id}`, group, label: '', link });
  };

  // 1. Team chat and private conversations. Private ones: only the people in them, never the owner by default.
  {
    const chans = new Map((await rows(db, 'SELECT * FROM channels')).filter(ch => sees(t, u.id, ch)).map(ch => [ch.id, ch]));
    const names = new Map((await members(c.env, t).catch(() => [] as any[])).map((m: any) => [m.id, m.name]));
    const chanKey = (ch: any) => add({ key: `ch:${ch.id}`, group: 'conversations', label: isDirect(ch) ? (ch.name || `Messages with ${memberIds(ch).filter(i => i !== u.id).map(i => names.get(i) ?? 'someone').join(', ') || 'yourself'}`) : `#${ch.name}`, link: `/team/${ch.id}` });
    if (chans.size) {
      for (const r of await rows(db, `SELECT a.id, a.name, a.detail, a.created_at, p.channel_id, p.author, f.mime FROM attachments a JOIN posts p ON p.id=a.owner_id LEFT JOIN files f ON f.id=a.file_id WHERE a.owner='post' AND a.file_id IS NOT NULL ORDER BY a.created_at DESC LIMIT ${PER_SOURCE}`)) {
        const ch = chans.get(r.channel_id); if (!ch) continue;
        out.push({ id: `post:${r.id}`, name: r.name, type: typeOf(r.mime, r.name), detail: r.detail, at: r.created_at, by: r.author, buckets: [chanKey(ch)], open: `/api/ops/space/files/${r.id}` });
      }
      for (const r of await rows(db, `SELECT id, channel_id, author, created_at FROM posts WHERE photo<>'' ORDER BY created_at DESC LIMIT ${PER_SOURCE}`)) {
        const ch = chans.get(r.channel_id); if (!ch) continue;
        out.push({ id: `postphoto:${r.id}`, name: 'Photo', type: 'photo', detail: '', at: r.created_at, by: r.author, buckets: [chanKey(ch)], open: `/api/ops/space/posts/${r.id}/photo` });
      }
    }
  }

  // 2. Comments on records: the comment's own visibility, then whether this person may open the record at all.
  {
    const opened = new Map<string, boolean>(); const talk = new Map<string, { name: string; link: string } | null>();
    const mayKey = async (entity: string, id: string) => { const k = `${entity}:${id}`; if (!opened.has(k)) opened.set(k, await mayOpen(c as any, entity, id).catch(() => false)); return opened.get(k)!; };
    const keyFor = async (entity: string, id: string) => {
      if (entity === 'record' || entity === 'view') {
        const k = `${entity}:${id}`; if (!talk.has(k)) talk.set(k, await ownTalk(c, entity, id).catch(() => null));
        const tk = talk.get(k); return tk ? add({ key: `own${k}`, group: 'lists', label: tk.name, link: tk.link }) : null;
      }
      if (['job', 'ticket', 'customer', 'unit', 'person', 'invoice'].includes(entity)) return place(entity, id);
      return add({ key: `site:${entity}:${id}`, group: 'customers', label: '', link: '' });
    };
    const visible = (vis: string) => { try { return t.role === 'owner' || JSON.parse(vis).includes(t.role); } catch { return false; } };
    const list = [
      ...(await rows(db, `SELECT a.id, a.name, a.detail, a.created_at, x.entity, x.entity_id, x.author, x.visibility, f.mime, 'att' src FROM attachments a JOIN comments x ON x.id=a.owner_id AND x.deleted=0 LEFT JOIN files f ON f.id=a.file_id WHERE a.owner='comment' AND a.file_id IS NOT NULL ORDER BY a.created_at DESC LIMIT ${PER_SOURCE}`)),
      ...(await rows(db, `SELECT x.id, 'Photo' AS name, '' AS detail, x.created_at, x.entity, x.entity_id, x.author, x.visibility, 'image/jpeg' AS mime, 'photo' src FROM comments x WHERE x.deleted=0 AND x.photo<>'' ORDER BY x.created_at DESC LIMIT ${PER_SOURCE}`)),
    ];
    for (const r of list) {
      if (!visible(r.visibility) || !(await mayKey(r.entity, r.entity_id))) continue;
      const k = await keyFor(r.entity, r.entity_id); if (!k) continue;
      out.push({ id: `${r.src === 'att' ? 'comment' : 'commentphoto'}:${r.id}`, name: r.name, type: typeOf(r.mime, r.name), detail: r.detail, at: r.created_at, by: r.author, buckets: [k], open: r.src === 'att' ? `/api/ops/comments/file/${r.id}` : `/api/ops/comments/photo/${r.id}` });
    }
  }

  // 3. Timeline notes (office staff), the job log and load checks (office staff and the team on that job), pre-trip photos.
  if (staff) {
    const notes = await rows(db, `SELECT a.id, a.owner_id, a.name, a.detail, a.created_at, f.mime FROM attachments a LEFT JOIN files f ON f.id=a.file_id WHERE a.owner='note' AND a.file_id IS NOT NULL ORDER BY a.created_at DESC LIMIT ${PER_SOURCE}`);
    const links = new Map<string, [string, string][]>();
    for (const l of await byIds(db, m => `SELECT event_id, entity, entity_id FROM event_links WHERE CAST(event_id AS TEXT) IN (${m})`, notes.map(n => String(n.owner_id)))) (links.get(String(l.event_id)) ?? links.set(String(l.event_id), []).get(String(l.event_id))!).push([l.entity, l.entity_id]);
    for (const r of notes) {
      const on = (links.get(String(r.owner_id)) ?? []).filter(([e]) => ['job', 'customer', 'unit', 'person'].includes(e)); if (!on.length) continue;
      out.push({ id: `note:${r.id}`, name: r.name, type: typeOf(r.mime, r.name), detail: r.detail, at: r.created_at, by: '', buckets: on.map(([e, id]) => place(e, id)), open: `/api/ops/notes/file/${r.id}` });
    }
  }
  if (staff || crew) {
    for (const r of await rows(db, `SELECT a.id, a.name, a.detail, a.created_at, l.job_id, l.author, f.mime FROM attachments a JOIN job_log l ON l.id=a.owner_id LEFT JOIN files f ON f.id=a.file_id WHERE a.owner='log' AND a.file_id IS NOT NULL ORDER BY a.created_at DESC LIMIT ${PER_SOURCE}`))
      if (seesJob(r.job_id)) out.push({ id: `log:${r.id}`, name: r.name, type: typeOf(r.mime, r.name), detail: r.detail, at: r.created_at, by: r.author ?? '', buckets: [place('job', r.job_id)], open: `/api/ops/joblog/file/${r.id}` });
    for (const r of await rows(db, `SELECT a.id, a.name, a.detail, a.created_at, l.job_id, l.author, f.mime FROM attachments a JOIN load_checks l ON l.id=a.owner_id LEFT JOIN files f ON f.id=a.file_id WHERE a.owner='load' AND a.file_id IS NOT NULL AND l.job_id IS NOT NULL ORDER BY a.created_at DESC LIMIT ${PER_SOURCE}`))
      if (seesJob(r.job_id)) out.push({ id: `load:${r.id}`, name: r.name || 'Load photo', type: typeOf(r.mime, r.name), detail: r.detail, at: r.created_at, by: r.author ?? '', buckets: [place('job', r.job_id)], open: `/api/ops/loadout/check-file/${r.id}` });
    for (const r of await rows(db, `SELECT id, job_id, file_id, author, person_id, caption, taken_at, (SELECT mime FROM files f WHERE f.id=job_photos.file_id) mime, (SELECT bytes FROM files f WHERE f.id=job_photos.file_id) bytes FROM job_photos WHERE job_id IS NOT NULL ORDER BY taken_at DESC LIMIT ${PER_SOURCE}`))
      if (seesJob(r.job_id) || (crew && r.person_id && r.person_id === t.personId)) out.push({ id: `jobphoto:${r.id}`, name: r.caption || 'Job photo', type: typeOf(r.mime), detail: sizeOf(r.bytes), at: r.taken_at, by: r.author ?? '', buckets: [place('job', r.job_id)], open: `/api/ops/field/files/${r.file_id}` });
  }
  if (can(t.role, 'ops.read')) {
    for (const r of await rows(db, `SELECT a.id, a.name, a.created_at, i.unit_id, f.mime, f.bytes FROM attachments a JOIN inspections i ON i.id=a.owner_id LEFT JOIN files f ON f.id=a.file_id WHERE a.owner='inspection' AND a.file_id IS NOT NULL ORDER BY a.created_at DESC LIMIT ${PER_SOURCE}`))
      out.push({ id: `inspection:${r.id}`, name: `Pre-trip photo, ${r.name}`, type: typeOf(r.mime), detail: sizeOf(r.bytes), at: r.created_at, by: '', buckets: [place('unit', r.unit_id)], open: `/api/ops/inspections/side/${r.id}` });
  }

  // 4. Files kept on a quote, rental, safety form, invoice, piece of equipment or stock item: whoever may open the record.
  {
    const ON: Record<string, [string, string]> = { quote: ['quotes', 'quotes'], rental: ['rentals', 'rentals'], safety: ['safety_forms', 'safety.write'], invoice: ['invoices', 'billing'], asset: ['assets', 'ops.read'], item: ['items', 'ops.read'] };
    const ok = Object.entries(ON).filter(([o, [, action]]) => { if (o === 'safety' && crew) return false; try { need(c, action); return true; } catch { return false; } }).map(([o]) => o);
    if (ok.length) for (const r of await rows(db, `SELECT a.id, a.owner, a.owner_id, a.name, a.detail, a.created_at, f.mime FROM attachments a LEFT JOIN files f ON f.id=a.file_id WHERE a.owner IN (${inList(ok)}) AND a.file_id IS NOT NULL ORDER BY a.created_at DESC LIMIT ${PER_SOURCE}`, ...ok))
      out.push({ id: `on:${r.id}`, name: r.name, type: typeOf(r.mime, r.name), detail: r.detail, at: r.created_at, by: '', buckets: [place(r.owner, r.owner_id)], open: `/api/ops/attach/file/${r.id}` });
    // Records in the company's own lists: custom.ts decides who may open each one (a private list stays private).
    let mayCustom = true; try { need(c, 'custom'); } catch { mayCustom = false; }
    if (mayCustom) {
      const talk = new Map<string, { name: string; link: string } | null>();
      for (const r of await rows(db, `SELECT a.id, a.owner_id, a.name, a.detail, a.created_at, f.mime FROM attachments a LEFT JOIN files f ON f.id=a.file_id WHERE a.owner='record' AND a.file_id IS NOT NULL ORDER BY a.created_at DESC LIMIT ${PER_SOURCE}`)) {
        if (!talk.has(r.owner_id)) talk.set(r.owner_id, await ownTalk(c, 'record', r.owner_id).catch(() => null));
        const tk = talk.get(r.owner_id); if (!tk) continue;
        out.push({ id: `on:${r.id}`, name: r.name, type: typeOf(r.mime, r.name), detail: r.detail, at: r.created_at, by: '', buckets: [add({ key: `ownrecord:${r.owner_id}`, group: 'lists', label: tk.name, link: tk.link })], open: `/api/ops/attach/file/${r.id}` });
      }
    }
    let mayPages = true; try { need(c, 'pages'); } catch { mayPages = false; }
    if (mayPages) for (const r of await rows(db, `SELECT a.id, a.name, a.detail, a.created_at, q.page_id, f.mime FROM attachments a JOIN outside_requests q ON q.id=a.owner_id LEFT JOIN files f ON f.id=a.file_id WHERE a.owner='outreq' AND a.file_id IS NOT NULL ORDER BY a.created_at DESC LIMIT ${PER_SOURCE}`))
      out.push({ id: `outreq:${r.id}`, name: r.name, type: typeOf(r.mime, r.name), detail: r.detail, at: r.created_at, by: 'Someone outside the company', buckets: [add({ key: `page:${r.page_id}`, group: 'pages', label: '', link: `/pages/${r.page_id}` })], open: `/api/ops/pages/${r.page_id}/file/${r.id}` });
  }

  // 5. Follow-ups: everyone's for the owner and office, otherwise your own and unassigned ones.
  {
    let ok = true; try { need(c, 'tasks'); } catch { ok = false; }
    if (ok) {
      const all = can(t.role, 'tasks.all');
      for (const r of await rows(db, `SELECT a.id, a.name, a.detail, a.created_at, k.customer_id, k.title, f.mime FROM attachments a JOIN tasks k ON k.id=a.owner_id LEFT JOIN files f ON f.id=a.file_id WHERE a.owner='task' AND a.file_id IS NOT NULL${all ? '' : ' AND (k.owner_user_id=? OR k.owner_user_id IS NULL)'} ORDER BY a.created_at DESC LIMIT ${PER_SOURCE}`, ...(all ? [] : [u.id])))
        out.push({ id: `task:${r.id}`, name: r.name, type: typeOf(r.mime, r.name), detail: r.detail, at: r.created_at, by: '', note: r.title, buckets: [add({ key: 'followups', group: 'followups', label: 'Follow-ups', link: '/tasks' }), ...(r.customer_id && staff ? [place('customer', r.customer_id)] : [])], open: `/api/ops/accounts/tasks/file/${r.id}` });
    }
  }

  // 6. Documents: certificates and papers on people, vehicles and equipment (personal ones are the owner's only, set on
  //    the server when they were saved), and saved records. Each follows the roles stored on the document.
  {
    const today = localToday(t.company.timezone);
    const docs = await rows(db, `SELECT d.id, d.title, d.doc_type, d.expires_on, d.personal, d.file_id, d.roles, d.created_by, d.created_at, d.person_id, d.unit_id, d.asset_id, d.job_id, d.customer_id, f.mime, f.bytes FROM documents d JOIN files f ON f.id=d.file_id WHERE d.file_id IS NOT NULL ORDER BY d.created_at DESC LIMIT ${PER_SOURCE}`);
    for (const d of docs) {
      if (!`,${d.roles},`.includes(`,${t.role},`)) continue;
      const certs = add({ key: 'certs', group: 'certs', label: `All ${v.certs} and papers`, link: '/renewals' });
      if (d.doc_type) {
        const on = d.person_id ? place('person', d.person_id) : d.unit_id ? place('unit', d.unit_id) : d.asset_id ? place('asset', d.asset_id) : null;
        out.push({ id: `doc:${d.id}`, name: d.title, type: typeOf(d.mime, d.title), detail: `${d.personal ? 'Owner only · ' : ''}${sizeOf(d.bytes)}`, at: d.created_at, by: d.created_by, buckets: [certs, ...(on ? [on] : [])], open: `/api/ops/docs/${d.id}/file`, cert: true, expires: d.expires_on || undefined, note: d.expires_on ? (d.expires_on < today ? `Expired ${d.expires_on}` : `Expires ${d.expires_on}`) : undefined });
      } else {
        const on = [d.job_id ? place('job', d.job_id) : null, d.customer_id ? place('customer', d.customer_id) : null, d.unit_id ? place('unit', d.unit_id) : null, d.person_id && staff ? place('person', d.person_id) : null].filter(Boolean) as string[];
        out.push({ id: `doc:${d.id}`, name: d.title, type: typeOf(d.mime, d.title), detail: sizeOf(d.bytes), at: d.created_at, by: d.created_by, buckets: [add({ key: 'records', group: 'records', label: 'Saved records', link: '/records' }), ...on], open: `/api/ops/field/files/${d.file_id}` });
      }
    }
  }

  // 7. Company folders this person may see.
  const folders = await Folders.load(db);
  for (const f of folders.byId.values()) if (folders.canView(t, u.id, f.id)) add({ key: `folder:${f.id}`, group: 'folders', label: f.name, link: `/files?in=folder:${f.id}` });
  {
    const files = await rows(db, `SELECT v.id, v.folder_id, v.name, v.note, v.expires_on, v.source, v.created_by, v.created_at, f.mime, f.bytes FROM vault_files v LEFT JOIN files f ON f.id=v.file_id ORDER BY v.created_at DESC LIMIT ${PER_SOURCE * 2}`);
    for (const r of files) {
      const lost = !folders.byId.has(r.folder_id);
      if (lost ? t.role !== 'owner' : !folders.canView(t, u.id, r.folder_id)) continue;
      const key = lost ? add({ key: 'folder:lost', group: 'folders', label: 'Put back without a folder', link: '/files?in=folder:lost' }) : `folder:${r.folder_id}`;
      out.push({ id: `vault:${r.id}`, name: r.name, type: typeOf(r.mime, r.name), detail: sizeOf(r.bytes), at: r.created_at, by: r.created_by, buckets: [key], open: `/api/ops/files/items/${r.id}/file`, note: r.note || undefined, expires: r.expires_on || undefined, vault: { folder: lost ? '' : r.folder_id, can_change: lost ? t.role === 'owner' : folders.canEdit(t, u.id, r.folder_id), filed: r.source === 'filed' } });
    }
  }

  // Names for the places.
  const N = (kind: string, sql: string, label: (r: any) => string) => byIds(db, m => sql.replace('$IN', m), [...want[kind]]).then(list => { for (const r of list) { const b = buckets.get(`${kind}:${r.id}`); if (b) b.label = label(r); } });
  await Promise.all([
    N('job', `SELECT j.id, j.number, j.title, c.name customer FROM jobs j LEFT JOIN customers c ON c.id=j.customer_id WHERE j.id IN ($IN)`, r => `${r.number}${r.customer ? ` · ${r.customer}` : ''}`),
    N('ticket', `SELECT x.id, x.number, c.name customer FROM field_tickets x LEFT JOIN customers c ON c.id=x.customer_id WHERE x.id IN ($IN)`, r => `${r.number}${r.customer ? ` · ${r.customer}` : ''}`),
    N('customer', `SELECT id, name FROM customers WHERE id IN ($IN)`, r => r.name),
    N('unit', `SELECT id, unit_no FROM units WHERE id IN ($IN)`, r => `${cap(v.vehicle)} ${r.unit_no}`),
    N('person', `SELECT id, name FROM people WHERE id IN ($IN)`, r => r.name),
    N('invoice', `SELECT id, number FROM invoices WHERE id IN ($IN)`, r => `Invoice ${r.number}`),
    N('quote', `SELECT id, number, title FROM quotes WHERE id IN ($IN)`, r => `Quote ${r.number}${r.title ? ` · ${r.title}` : ''}`),
    N('rental', `SELECT id, number FROM rentals WHERE id IN ($IN)`, r => `Rental ${r.number}`),
    N('safety', `SELECT id, number FROM safety_forms WHERE id IN ($IN)`, r => `Safety form ${r.number}`),
    N('asset', `SELECT id, name, code FROM assets WHERE id IN ($IN)`, r => `${r.name} (${r.code})`),
    N('item', `SELECT id, name FROM items WHERE id IN ($IN)`, r => r.name),
  ]);
  const pageIds = [...buckets.values()].filter(b => b.key.startsWith('page:')).map(b => b.key.slice(5));
  if (pageIds.length) for (const r of await rows(c.env.DB, `SELECT id, name FROM outside_pages WHERE company_id=? AND id IN (${inList(pageIds.slice(0, 400))})`, t.company.id, ...pageIds.slice(0, 400))) { const b = buckets.get(`page:${r.id}`); if (b) b.label = `Page: ${r.name}`; }
  for (const b of buckets.values()) if (!b.label) b.label = b.key.startsWith('site:') ? 'Site notes' : b.key.startsWith('page:') ? 'A page' : 'Removed record';
  return { entries: out, buckets, folders };
}

// ---------- routes ----------
export const vault = new Hono<Ctx>();
vault.onError((e: any, c) => { if (!e.status) throw e; return c.json({ error: e.message }, e.status); });
const memberSet = async (c: Context<Ctx>) => new Map((await members(c.env, c.get('tenant')).catch(() => [] as any[])).map((m: any) => [m.id as string, m.name as string]));
const sortNew = (a: Entry, b: Entry) => String(b.at).localeCompare(String(a.at));

/**
 * One screen of Files.
 *   (nothing)        the places, grouped, with how many files each holds, and the newest files anywhere
 *   in=<place>       the files in one place (and, for a company folder, the folders inside it)
 *   q=<words>        files anywhere whose name, place or note has every word
 */
vault.get('/', async c => {
  const t = need(c, 'files'); const u = c.get('user');
  const { entries, buckets, folders } = await visibleFiles(c);
  const count = new Map<string, number>(); const newest = new Map<string, string>();
  for (const e of entries) for (const k of e.buckets) { count.set(k, (count.get(k) ?? 0) + 1); if ((newest.get(k) ?? '') < e.at) newest.set(k, e.at); }
  const placeOut = (b: Bucket) => ({ ...b, count: count.get(b.key) ?? 0, newest: newest.get(b.key) ?? '' });
  const entryOut = (e: Entry) => ({ ...e, where: e.buckets.map(k => buckets.get(k)).filter(Boolean).map(b => ({ key: b!.key, label: b!.label })) });
  const mayMakeTop = can(t.role, 'files.folders') && !t.viewing;
  const q = typed(c.req.query('q'), 80).toLowerCase();
  // For a box where the person picks a picture, video or sound to use somewhere: the newest first, each stored file once.
  const media = c.req.query('media');
  if (media) {
    const w = q.split(/\s+/).filter(Boolean).slice(0, 6), had = new Set<string>();
    const list = entries.filter(e => (media === 'all' ? ['photo', 'video', 'audio'] : [media]).includes(e.type) && (c.req.query('folders') ? /^vault:/ : /^(post|comment|note|log|load|inspection|on|outreq|task|jobphoto|doc|vault):/).test(e.id) && w.every(x => `${e.name} ${e.note ?? ''} ${e.buckets.map(k => buckets.get(k)?.label).join(' ')}`.toLowerCase().includes(x))).sort(sortNew).filter(e => !had.has(e.id) && had.add(e.id));
    return c.json({ files: list.slice(0, 60).map(entryOut), more: Math.max(0, list.length - 60) });
  }
  const inKey = typed(c.req.query('in'), 120);
  if (q) {
    const w = q.split(/\s+/).filter(x => x.length > 1).slice(0, 6);
    const hit = (e: Entry) => { const hay = [e.name, e.note, e.by, ...e.buckets.map(k => buckets.get(k)?.label)].join(' ').toLowerCase(); return w.every(x => hay.includes(x)); };
    const list = entries.filter(hit).sort(sortNew);
    return c.json({ q, count: list.length, files: list.slice(0, 200).map(entryOut) });
  }
  if (inKey) {
    const b = buckets.get(inKey); if (!b) throw fail('That place is not there, or it is not shared with you.', 404);
    const files = entries.filter(e => e.buckets.includes(inKey)).sort(inKey === 'certs' ? (a, z) => String(a.expires ?? '9999').localeCompare(String(z.expires ?? '9999')) : sortNew);
    let folder: any = null;
    if (inKey.startsWith('folder:') && inKey !== 'folder:lost') {
      const id = inKey.slice(7), names = await memberSet(c), a = folders.access(id), from = folders.from(id);
      folder = {
        id, name: b.label, path: folders.path(id).filter(f => folders.canView(t, u.id, f.id)).map(f => ({ id: f.id, name: f.name })),
        can_change: folders.canEdit(t, u.id, id) && !t.viewing, can_share: t.role === 'owner' && !t.viewing,
        access: a, own_access: from === id, access_from: from && from !== id ? folders.byId.get(from)?.name ?? null : null, who: accessWords(a, names),
        folders: [...folders.byId.values()].filter(f => f.parent_id === id && folders.canView(t, u.id, f.id)).map(f => placeOut(buckets.get(`folder:${f.id}`)!)),
        deep: folders.depth(id) >= MAX_DEPTH,
      };
    }
    return c.json({ place: placeOut(b), folder, files: files.slice(0, 500).map(entryOut), more: Math.max(0, files.length - 500) });
  }
  const groups = GROUPS.map(([g, label]) => ({ group: g, label: g === 'vehicles' ? cap(vocab(t.settings).vehicles) : g === 'certs' ? `${cap(vocab(t.settings).certs)} and papers` : g === 'jobs' ? `Jobs and ${vocab(t.settings).workOrders}` : label,
    places: [...buckets.values()].filter(b => b.group === g && (g !== 'folders' || b.key === 'folder:lost' || !folders.byId.get(b.key.slice(7))?.parent_id || !folders.canView(t, u.id, folders.byId.get(b.key.slice(7))!.parent_id!)))
      .map(placeOut).sort((a, z) => g === 'folders' ? a.label.localeCompare(z.label) : z.newest.localeCompare(a.newest)) }))
    .filter(g => g.places.length || g.group === 'folders');
  const seen = new Set<string>();
  const recent = entries.slice().sort(sortNew).filter(e => !seen.has(e.id) && seen.add(e.id)).slice(0, 30);
  return c.json({ groups, recent: recent.map(entryOut), total: entries.length, can_make_folder: mayMakeTop, is_owner: t.role === 'owner', roles: ACCESS_ROLES });
});

/** Who can be named on a folder: the company's people with a sign-in (never customers). Owner only. */
vault.get('/people', async c => {
  const t = need(c, 'files'); if (t.role !== 'owner') throw fail('Only an owner sets who can see a folder.', 403);
  return c.json({ people: (await members(c.env, t)).map((m: any) => ({ id: m.id, name: m.name, role: m.role })), roles: ACCESS_ROLES });
});

/** Folders this person can put files in, with their full path, for Move and File in a folder. */
vault.get('/folders/mine', async c => {
  const t = need(c, 'files'), u = c.get('user'), folders = await Folders.load(t.db);
  const list = [...folders.byId.values()].filter(f => folders.canEdit(t, u.id, f.id)).map(f => ({ id: f.id, path: folders.path(f.id).map(x => x.name).join(' / '), depth: folders.depth(f.id) })).sort((a, z) => a.path.localeCompare(z.path));
  return c.json({ folders: t.viewing ? [] : list, can_make_folder: can(t.role, 'files.folders') && !t.viewing });
});

/** The folder, only when this person may see (or change) it. Also how a built tool's save gets in (builder/routes.ts). */
export async function folderCtx(c: Context<Ctx>, id: string, need2: 'view' | 'edit') {
  const t = need(c, 'files'), u = c.get('user'), folders = await Folders.load(t.db);
  if (!folders.canView(t, u.id, id)) throw fail('That folder is not there, or it is not shared with you.', 404);
  if (need2 === 'edit' && !folders.canEdit(t, u.id, id)) throw fail('You can see this folder but not change it. An owner decides who can change it.', 403);
  if (need2 === 'edit' && t.viewing) throw fail('You are looking at someone else\'s view. Go back to your own to change files.', 403);
  return { t, u, folders, f: folders.byId.get(id)! };
}
const folderName = (v: unknown) => { const n = typed(v, 80).replace(/[\u0000-\u001f/\\]/g, ' ').replace(/\s+/g, ' ').trim(); if (!n) throw fail('Name the folder.'); return n; };

vault.post('/folders', async c => {
  const t = need(c, 'files'), u = c.get('user'), b = await c.req.json<any>().catch(() => ({}));
  if (isGuest(u)) throw fail('The demo shows Files as they are. Make folders in your own company.', 403);
  const name = folderName(b.name), parent = b.parent_id ? String(b.parent_id) : null;
  if (t.viewing) throw fail('You are looking at someone else\'s view. Go back to your own to make folders.', 403);
  const folders = await Folders.load(t.db);
  if (parent) {
    if (!folders.canEdit(t, u.id, parent)) throw fail(folders.canView(t, u.id, parent) ? 'You can see this folder but not add to it.' : 'That folder is not there.', folders.canView(t, u.id, parent) ? 403 : 404);
    if (folders.depth(parent) >= MAX_DEPTH) throw fail(`Folders go ${MAX_DEPTH} deep. Put this one higher up.`);
  } else if (!can(t.role, 'files.folders')) throw fail('Only an owner, the office, schedulers or a manager makes a top-level folder. Ask one of them, or add it inside a folder you can change.', 403);
  if (folders.byId.size >= MAX_FOLDERS) throw fail(`A company holds up to ${MAX_FOLDERS} folders.`);
  if ([...folders.byId.values()].some(f => (f.parent_id ?? null) === parent && f.name.toLowerCase() === name.toLowerCase())) throw fail(`There is already a folder called ${name} here.`);
  // A new top-level folder: everyone sees it, and the person who made it and the owners can change it. The owner can change that.
  let access = '';
  if (!parent) access = JSON.stringify(t.role === 'owner' && b.access ? cleanAccess(b.access, new Set((await memberSet(c)).keys())) : { view: ['all'], edit: [...new Set(['role:owner', `user:${u.id}`])] });
  const id = nid('vf'), now = nowIso();
  await t.db.prepare('INSERT INTO vault_folders (id,parent_id,name,access,created_by,created_by_user,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').bind(id, parent, name, access, t.actor, u.id, now, now).run();
  return c.json({ id, key: `folder:${id}` });
});

vault.patch('/folders/:id', async c => {
  const id = c.req.param('id'), b = await c.req.json<any>().catch(() => ({}));
  const wantsAccess = 'access' in b || 'inherit' in b;
  const { t, u, folders, f } = await folderCtx(c, id, wantsAccess && !('name' in b) && !('parent_id' in b) ? 'view' : 'edit');
  if (wantsAccess && (t.role !== 'owner' || t.viewing)) throw fail('Only an owner sets who can see and change a folder.', 403);
  let name = f.name, parent = f.parent_id ?? null, access = f.access;
  if ('name' in b) name = folderName(b.name);
  if ('parent_id' in b) {
    parent = b.parent_id ? String(b.parent_id) : null;
    if (parent && (parent === id || folders.inside(id, parent))) throw fail('A folder can\'t go inside itself.');
    if (parent && !folders.canEdit(t, u.id, parent)) throw fail('You can\'t add to that folder.', 403);
    if (!parent && !can(t.role, 'files.folders')) throw fail('Only an owner, the office, schedulers or a manager keeps a folder at the top.', 403);
    if (parent && folders.depth(parent) + subDepth(folders, id) > MAX_DEPTH) throw fail(`Folders go ${MAX_DEPTH} deep.`);
    // Moving a folder that follows its old parent's access to the top would open it to everyone: it keeps what it had.
    if (!parseAccess(access) && parent !== (f.parent_id ?? null)) access = JSON.stringify(folders.access(id));
  }
  if (wantsAccess) {
    if (b.inherit && f.parent_id) access = '';
    else { const a = cleanAccess(b.access, new Set((await memberSet(c)).keys())); access = JSON.stringify(a); }
  }
  if ([...folders.byId.values()].some(x => x.id !== id && (x.parent_id ?? null) === parent && x.name.toLowerCase() === name.toLowerCase())) throw fail(`There is already a folder called ${name} there.`);
  await keepVersion(t.db, 'vault_folders', id, 'edit', t.actor, wantsAccess ? 'Who can see it changed' : '');
  await t.db.prepare('UPDATE vault_folders SET name=?, parent_id=?, access=?, updated_at=? WHERE id=?').bind(name, parent, access, nowIso(), id).run();
  return c.json({ ok: true });
});
function subDepth(folders: Folders, id: string): number {
  const kids = [...folders.byId.values()].filter(f => f.parent_id === id);
  return 1 + (kids.length ? Math.max(...kids.map(k => subDepth(folders, k.id))) : 0);
}
vault.delete('/folders/:id', async c => {
  const id = c.req.param('id'); const { t } = await folderCtx(c, id, 'edit');
  const inside = await t.db.prepare('SELECT (SELECT COUNT(*) FROM vault_folders WHERE parent_id=?) + (SELECT COUNT(*) FROM vault_files WHERE folder_id=?) n').bind(id, id).first<any>();
  if (Number(inside?.n) > 0) throw fail('Move or remove what is inside first. A folder with files in it is never removed in one go.');
  await keepVersion(t.db, 'vault_folders', id, 'remove', t.actor, 'Removed');
  await t.db.prepare('DELETE FROM vault_folders WHERE id=?').bind(id).run();
  return c.json({ ok: true });
});

/** Add files to a folder: sent in pieces first (uploads.ts) or, for a small photo or PDF, in the request. */
vault.post('/folders/:id/files', async c => {
  const id = c.req.param('id'); const { t, u } = await folderCtx(c, id, 'edit');
  if (isGuest(u)) throw fail('The demo shows Files as they are. Add files in your own company.', 403);
  const list = checkAttachments((await c.req.json<any>().catch(() => ({}))).files).filter(a => a.kind === 'photo' || a.kind === 'file');
  if (!list.length) throw fail('Pick a file first.');
  const made: string[] = [];
  for (const a of list) {
    const now = nowIso(); let fileId: string, name: string;
    if (a.upload) { const f = await takeUpload(t.db, u.id, a.upload); fileId = f.id; name = a.name || f.name; }
    else { try { fileId = await putFile(c.env, t.db, a.data!, false, t.company.id, { docs: true }); } catch (e) { throw fail((e as Error).message); } name = a.name || 'File'; }
    const vid = nid('vfi');
    await t.db.prepare('INSERT INTO vault_files (id,folder_id,file_id,name,source,created_by,created_by_user,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(vid, id, fileId, typed(name, 200) || 'File', 'upload', t.actor, u.id, now, now).run();
    made.push(vid);
  }
  return c.json({ ids: made });
});

/** List a file already in the store in a folder folderCtx said yes to. */
export async function putInFolder(t: Tenant, u: User, folder: string, fileId: string, name: string, note = '') {
  const now = nowIso(), id = nid('vfi');
  await t.db.prepare('INSERT INTO vault_files (id,folder_id,file_id,name,note,source,created_by,created_by_user,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(id, folder, fileId, typed(name, 200) || 'File', note, 'upload', t.actor, u.id, now, now).run();
  return id;
}

/** File a copy of something seen elsewhere (a chat file, a certificate) into a folder. It is the same stored file, not a copy:
 *  removing it from the folder leaves the original where it was. Only what this person can already open can be filed. */
vault.post('/folders/:id/file-from', async c => {
  const id = c.req.param('id'); const { t, u } = await folderCtx(c, id, 'edit');
  const from = typed((await c.req.json<any>().catch(() => ({}))).from, 120);
  const { entries } = await visibleFiles(c); const e = entries.find(x => x.id === from);
  if (!e) throw fail('That file is not there, or it is not shared with you.', 404);
  const fileId = await storedFileOf(t.db, from); if (!fileId) throw fail('That one can\'t be filed: it is kept inside its record. Open it and add it to the folder as a new file.');
  const now = nowIso(), vid = nid('vfi');
  await t.db.prepare('INSERT INTO vault_files (id,folder_id,file_id,name,source,source_ref,created_by,created_by_user,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(vid, id, fileId, e.name, 'filed', from, t.actor, u.id, now, now).run();
  return c.json({ id: vid });
});
/** The stored file behind a Files id, for the kinds that keep one in the file store. */
export async function storedFileOf(db: D1Database, id: string): Promise<string | null> {
  const [kind, rid] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
  const q = (sql: string) => db.prepare(sql).bind(rid).first<any>().then(r => r?.file_id ?? null).catch(() => null);
  if (['post', 'comment', 'note', 'log', 'load', 'inspection', 'on', 'outreq', 'task'].includes(kind)) return q('SELECT file_id FROM attachments WHERE id=?');
  if (kind === 'jobphoto') return q('SELECT file_id FROM job_photos WHERE id=?');
  if (kind === 'doc') return q('SELECT file_id FROM documents WHERE id=?');
  if (kind === 'vault') return q('SELECT file_id FROM vault_files WHERE id=?');
  return null;   // photos kept inside a post or comment row (older ones)
}

async function itemCtx(c: Context<Ctx>, id: string, need2: 'view' | 'edit') {
  const t = need(c, 'files'), u = c.get('user');
  const r = await t.db.prepare('SELECT * FROM vault_files WHERE id=?').bind(id).first<any>(); if (!r) throw fail('That file is not there.', 404);
  const folders = await Folders.load(t.db), lost = !folders.byId.has(r.folder_id);
  const sees = lost ? t.role === 'owner' : folders.canView(t, u.id, r.folder_id), changes = lost ? t.role === 'owner' : folders.canEdit(t, u.id, r.folder_id);
  if (!sees) throw fail('That file is not there, or it is not shared with you.', 404);
  if (need2 === 'edit' && (!changes || t.viewing)) throw fail('You can see this file but not change it.', 403);
  return { t, u, r, folders };
}
/** A company folder's file for something made with it (builder/given.ts): the row while this person may open it, else null.
 *  Asked again every time it is opened, by the same rule as opening it in Files. */
export async function openable(c: Context<any>, id: string) { try { return await itemCtx(c as Context<Ctx>, id, 'view'); } catch (e: any) { if (e.status) return null; throw e; } }
vault.get('/items/:id/file', async c => {
  const { t, r } = await itemCtx(c, c.req.param('id'), 'view');
  return (await streamFile(c.env, t.db, r.file_id, r.name, c.req.raw)) ?? c.text('Not found', 404);
});
vault.patch('/items/:id', async c => {
  const id = c.req.param('id'); const { t, u, r, folders } = await itemCtx(c, id, 'edit'); const b = await c.req.json<any>().catch(() => ({}));
  const name = 'name' in b ? (typed(b.name, 200).replace(/[\u0000-\u001f]/g, ' ').trim() || (() => { throw fail('Name the file.'); })()) : r.name;
  const folder = 'folder_id' in b ? String(b.folder_id) : r.folder_id;
  if (folder !== r.folder_id && !folders.canEdit(t, u.id, folder)) throw fail('You can\'t add to that folder.', 403);
  const expires = 'expires_on' in b ? (b.expires_on === '' ? '' : DAY.test(String(b.expires_on)) ? String(b.expires_on) : (() => { throw fail('The expiry date isn\'t a date.'); })()) : r.expires_on;
  const note = 'note' in b ? words(b.note).slice(0, 2000) : r.note;
  await keepVersion(t.db, 'vault_files', id, 'edit', t.actor, folder !== r.folder_id ? `Moved from ${folders.byId.get(r.folder_id)?.name ?? 'another folder'}` : '');
  await t.db.prepare('UPDATE vault_files SET name=?, folder_id=?, expires_on=?, note=?, updated_at=? WHERE id=?').bind(name, folder, expires, note, nowIso(), id).run();
  return c.json({ ok: true });
});
/** A new version of the same file. The one it replaces is kept in its history and can still be opened. */
vault.post('/items/:id/replace', async c => {
  const id = c.req.param('id'); const { t, u } = await itemCtx(c, id, 'edit');
  const [a] = checkAttachments((await c.req.json<any>().catch(() => ({}))).files); if (!a || (a.kind !== 'photo' && a.kind !== 'file')) throw fail('Pick the new file first.');
  let fileId: string; if (a.upload) fileId = (await takeUpload(t.db, u.id, a.upload)).id; else { try { fileId = await putFile(c.env, t.db, a.data!, false, t.company.id, { docs: true }); } catch (e) { throw fail((e as Error).message); } }
  await keepVersion(t.db, 'vault_files', id, 'edit', t.actor, 'Replaced with a new version');
  await t.db.prepare(`UPDATE vault_files SET file_id=?, source='upload', updated_at=? WHERE id=?`).bind(fileId, nowIso(), id).run();
  return c.json({ ok: true });
});
vault.delete('/items/:id', async c => {
  const id = c.req.param('id'); const { t } = await itemCtx(c, id, 'edit');
  // Edits keep history (Rylee, 2026-12-07): the row is copied and its stored file stays, so it can be put back.
  await keepVersion(t.db, 'vault_files', id, 'remove', t.actor, 'Removed');
  await t.db.prepare('DELETE FROM vault_files WHERE id=?').bind(id).run();
  return c.json({ ok: true });
});
vault.get('/items/:id/history', async c => {
  const id = c.req.param('id'); const t = need(c, 'files');
  const cur = await t.db.prepare('SELECT id FROM vault_files WHERE id=?').bind(id).first<any>();
  if (cur) await itemCtx(c, id, 'edit'); else if (t.role !== 'owner') throw fail('That file is not there.', 404);
  const list = await versionsOf(t.db, 'vault_files', id);
  return c.json({ versions: list.map((x: any) => ({ id: x.id, at: x.at, by: x.actor, action: x.action, note: x.note, name: x.data?.name ?? '', has_file: !!x.data?.file_id })) });
});
/** Open an older version's file. Only someone who can change the file now (or an owner) sees its older versions. */
vault.get('/items/:id/versions/:vid/file', async c => {
  const id = c.req.param('id'); const t = need(c, 'files');
  const cur = await t.db.prepare('SELECT id FROM vault_files WHERE id=?').bind(id).first<any>();
  if (cur) await itemCtx(c, id, 'edit'); else if (t.role !== 'owner') return c.text('Not found', 404);
  const v = await t.db.prepare(`SELECT data FROM record_versions WHERE id=? AND tbl='vault_files' AND row_id=?`).bind(c.req.param('vid'), id).first<any>(); if (!v) return c.text('Not found', 404);
  const d = JSON.parse(v.data || '{}'); return (d.file_id ? await streamFile(c.env, t.db, d.file_id, d.name ?? 'file', c.req.raw) : null) ?? c.text('Not found', 404);
});
vault.post('/items/:id/restore/:vid', async c => {
  const id = c.req.param('id'); const t = need(c, 'files');
  const cur = await t.db.prepare('SELECT id FROM vault_files WHERE id=?').bind(id).first<any>();
  if (cur) await itemCtx(c, id, 'edit'); else if (t.role !== 'owner') throw fail('Only an owner puts back a removed file.', 403);
  const v = await t.db.prepare(`SELECT id FROM record_versions WHERE id=? AND tbl='vault_files' AND row_id=?`).bind(c.req.param('vid'), id).first<any>(); if (!v) throw fail('That version is gone.', 404);
  await restoreVersion(t.db, v.id, t.actor);
  return c.json({ ok: true });
});
/** Removed files in folders, for the owner to put back or delete for good. */
vault.get('/removed', async c => {
  const t = need(c, 'files'); if (t.role !== 'owner') throw fail('Only an owner sees removed files.', 403);
  const list = await rows(t.db, `SELECT id, tbl, row_id, data, actor, at FROM record_versions WHERE tbl IN ('vault_files','vault_folders') AND action='remove' ORDER BY at DESC LIMIT 200`);
  const back = new Set([...(await byIds(t.db, m => `SELECT id FROM vault_files WHERE id IN (${m})`, list.map(r => r.row_id))), ...(await byIds(t.db, m => `SELECT id FROM vault_folders WHERE id IN (${m})`, list.map(r => r.row_id)))].map((r: any) => r.id));
  return c.json({ removed: list.filter(r => !back.has(r.row_id)).map(r => { const d = JSON.parse(r.data || '{}'); return { vid: r.id, id: r.row_id, folder: r.tbl === 'vault_folders', name: d.name ?? '', by: r.actor, at: r.at }; }) });
});
vault.post('/folders/restore/:vid', async c => {
  const t = need(c, 'files'); if (t.role !== 'owner') throw fail('Only an owner puts back a removed folder.', 403);
  const v = await t.db.prepare(`SELECT id, data FROM record_versions WHERE id=? AND tbl='vault_folders'`).bind(c.req.param('vid')).first<any>(); if (!v) throw fail('That version is gone.', 404);
  const d = JSON.parse(v.data || '{}'); if (d.parent_id && !(await t.db.prepare('SELECT 1 x FROM vault_folders WHERE id=?').bind(d.parent_id).first())) throw fail('The folder it was in is gone. Put that one back first.');
  await restoreVersion(t.db, v.id, t.actor); return c.json({ ok: true });
});

/**
 * Delete a file in a folder for good (PIPA: a person asks for their information to be removed). Owner only. The folder entry,
 * every kept version of it, and the stored bytes go, unless something else in Ops still points at the same stored file (a
 * chat message it was filed from, for example): then only this entry and its versions go, and the screen says where it still is.
 */
vault.post('/items/:id/delete-for-good', async c => {
  const id = c.req.param('id'); const t = need(c, 'files'), u = c.get('user');
  if (t.role !== 'owner' || t.viewing) throw fail('Only an owner deletes a file for good.', 403);
  const b = await c.req.json<any>().catch(() => ({})); if (b.confirm !== 'delete') throw fail('Say delete to confirm. This can\'t be undone.');
  const cur = await t.db.prepare('SELECT * FROM vault_files WHERE id=?').bind(id).first<any>();
  const vers = await rows(t.db, `SELECT id, data FROM record_versions WHERE tbl='vault_files' AND row_id=?`, id);
  if (!cur && !vers.length) throw fail('That file is not there.', 404);
  const fileIds = new Set<string>([cur?.file_id, ...vers.map(v => { try { return JSON.parse(v.data).file_id; } catch { return null; } })].filter(Boolean));
  await t.db.prepare('DELETE FROM vault_files WHERE id=?').bind(id).run();
  await t.db.prepare(`DELETE FROM record_versions WHERE tbl='vault_files' AND row_id=?`).bind(id).run();
  const kept: string[] = [], gone: string[] = [];
  for (const f of fileIds) { const where = await fileStillUsed(t.db, f); if (where) kept.push(where); else { await dropFile(c.env, t.db, f).catch(() => 0); gone.push(f); } }
  console.log(JSON.stringify({ at: nowIso(), what: 'files.delete-for-good', company: t.company.id, by: u.id, item: id, stored_files_removed: gone.length, still_used: kept.length }));
  return c.json({ ok: true, removed_files: gone.length, still_in: [...new Set(kept)] });
});
/** Where else a stored file is used, in words, or null when nothing points at it any more. */
export async function fileStillUsed(db: D1Database, fileId: string): Promise<string | null> {
  const one = async (sql: string, word: string) => (await db.prepare(sql).bind(fileId).first().catch(() => null)) ? word : null;
  return await one('SELECT 1 x FROM vault_files WHERE file_id=? LIMIT 1', 'another folder')
    ?? await one('SELECT 1 x FROM attachments WHERE file_id=? LIMIT 1', 'the conversation or record it was filed from')
    ?? await one('SELECT 1 x FROM documents WHERE file_id=? LIMIT 1', 'a saved document')
    ?? await one('SELECT 1 x FROM job_photos WHERE file_id=? LIMIT 1', 'a job\'s photos')
    ?? await one(`SELECT 1 x FROM record_versions WHERE data LIKE '%' || ? || '%' LIMIT 1`, 'the history of another record');
}
export { attachmentFile };
