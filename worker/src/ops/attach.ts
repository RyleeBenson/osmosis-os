// The one attach control (Mac app review finding 8a, brand spec E): anything you write to someone can carry
// photos, files (PDF) and links to a job, work order or day report. Files go through the same store as every other
// photo. A record link is a link, not a copy: it opens the live record, which checks the reader's own access.
import { crewTicketFilter } from './tickets';
import { keepVersion } from './versions';
import { Hono, type Context } from 'hono';
import type { Env, User } from '../env';
import { need, type Tenant, isCrew } from './tenant';
import { putFile, streamFile, dropFile } from '../files';
import { takeUpload, fileDetail } from './uploads';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nid = () => `at-${crypto.randomUUID().slice(0, 12)}`;
export type AttachIn = { kind?: string; data?: string; upload?: string; name?: string; id?: string };
export type Owner = 'comment' | 'post' | 'note' | 'log' | 'load' | 'task' | 'quote' | 'rental' | 'safety' | 'invoice' | 'asset' | 'item' | 'record' | 'outreq';
export const MAX_ATTACH = 20, MAX_ON_RECORD = 300;   // with one message, and kept on one record: past these a screen takes too long to open on a phone
const RECORDS = ['job', 'ticket', 'report'] as const; type Rec = typeof RECORDS[number];
const LINK: Record<Rec, (id: string) => string> = { job: id => `/jobs/${id}`, ticket: id => `/tickets/${id}`, report: id => `/r/${id}` };

/** The records this person may attach: staff see all, teams see their own work orders (same rule as the work order list), customers attach none. */
async function findRecords(t: Tenant, userId: string, kind: Rec, q: string, id?: string) {
  if (t.role === 'customer') return [];
  const like = `%${q.toLowerCase()}%`; const one = id ? ' AND x.id=?' : '';
  const run = (sql: string, ...args: unknown[]) => t.db.prepare(sql).bind(...args, ...(id ? [id] : [])).all<any>().then(r => r.results);
  if (kind === 'job') return (await run(`SELECT x.id, x.number, x.title, x.status, c.name customer FROM jobs x JOIN customers c ON c.id=x.customer_id WHERE (LOWER(x.number) LIKE ? OR LOWER(x.title) LIKE ? OR LOWER(c.name) LIKE ?)${one} ORDER BY x.updated_at DESC LIMIT 8`, like, like, like))
    .map(r => ({ id: r.id, name: `${r.number} · ${r.customer}`, detail: r.title, status: r.status }));
  if (kind === 'ticket') return (await run(`SELECT x.id, x.number, x.status, x.work_date, c.name customer FROM field_tickets x JOIN customers c ON c.id=x.customer_id WHERE x.status<>'void' AND (LOWER(x.number) LIKE ? OR LOWER(c.name) LIKE ?)${isCrew(t.role) ? ' AND ' + crewTicketFilter(t, 'x')[0] : ''}${one} ORDER BY x.updated_at DESC LIMIT 8`, like, like, ...(isCrew(t.role) ? crewTicketFilter(t, 'x')[1] : [])))
    .map(r => ({ id: r.id, name: `${r.number} · ${r.customer}`, detail: r.work_date, status: r.status }));
  return (await run(`SELECT x.id, x.work_date, x.status, x.title, j.number, c.name customer FROM job_reports x JOIN jobs j ON j.id=x.job_id JOIN customers c ON c.id=j.customer_id WHERE (LOWER(j.number) LIKE ? OR LOWER(c.name) LIKE ? OR LOWER(COALESCE(x.title,'')) LIKE ?)${one} ORDER BY x.work_date DESC LIMIT 8`, like, like, like))
    .map(r => ({ id: r.id, name: `Day report ${r.work_date} · ${r.number}`, detail: r.customer, status: r.status }));
}

/** Check a list of attachments before the message is written, so a bad file never leaves half a message behind. */
export function checkAttachments(list: unknown): AttachIn[] {
  if (list == null) return []; if (!Array.isArray(list)) throw fail('Attachments must be a list.');
  if (list.length > MAX_ATTACH) throw fail(`Attach up to ${MAX_ATTACH} things at a time.`);
  return list.map((a: any) => {
    if (a?.kind === 'photo' || a?.kind === 'file') { if (typeof a.upload === 'string' && a.upload) return { kind: a.kind, upload: a.upload.slice(0, 60), name: String(a.name ?? '').slice(0, 200) }; if (typeof a.data !== 'string') throw fail('That file did not come through. Try again.'); return { kind: a.kind, data: a.data, name: String(a.name ?? '').slice(0, 200) }; }
    if (RECORDS.includes(a?.kind)) { if (!a.id) throw fail('Pick the record to attach.'); return { kind: a.kind, id: String(a.id) }; }
    throw fail('Attach a photo, a file, a job, a work order or a report.');
  });
}
export async function saveAttachments(env: Env, t: Tenant, userId: string, owner: Owner, ownerId: string, list: AttachIn[]) {
  for (const a of list) {
    const now = new Date().toISOString();
    if (a.upload) {   // sent in pieces beforehand (uploads.ts); only the person who sent it can attach it, once
      const f = await takeUpload(t.db, userId, a.upload);
      await t.db.prepare('INSERT INTO attachments (id,owner,owner_id,kind,file_id,name,detail,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(nid(), owner, ownerId, f.mime.startsWith('image/') ? 'photo' : 'file', f.id, f.name, fileDetail(f.name, f.mime, f.bytes), now).run();
    } else if (a.kind === 'photo' || a.kind === 'file') {
      let fileId: string; try { fileId = await putFile(env, t.db, a.data!, false, t.company.id, { docs: true }); } catch (e) { throw fail((e as Error).message); }
      const f = await t.db.prepare('SELECT mime, bytes FROM files WHERE id=?').bind(fileId).first<any>();
      const kind = String(f?.mime).startsWith('image/') ? 'photo' : 'file';
      await t.db.prepare('INSERT INTO attachments (id,owner,owner_id,kind,file_id,name,detail,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(nid(), owner, ownerId, kind, fileId, a.name || (kind === 'photo' ? 'Photo' : 'File'), `${f?.mime === 'application/pdf' ? 'PDF · ' : ''}${Math.max(1, Math.round((f?.bytes ?? 0) / 1024))} KB`, now).run();
    } else {
      const r = (await findRecords(t, userId, a.kind as Rec, '', a.id))[0]; if (!r) throw fail('That record was not found.', 404);
      await t.db.prepare('INSERT INTO attachments (id,owner,owner_id,kind,ref_id,name,detail,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(nid(), owner, ownerId, a.kind, r.id, r.name, r.detail ?? '', now).run();
    }
  }
}
/** Attachments for a set of comments or posts, keyed by owner id. `fileBase` is where that owner's files are served. */
export async function attachmentsFor(t: { db: D1Database }, owner: Owner, ids: string[], fileBase: string) {
  const out: Record<string, any[]> = {}; if (!ids.length) return out;
  const rows = (await t.db.prepare(`SELECT a.id, a.owner_id, a.kind, a.file_id, a.ref_id, a.name, a.detail, f.mime FROM attachments a LEFT JOIN files f ON f.id=a.file_id WHERE a.owner=? AND a.owner_id IN (${ids.map(() => '?').join(',')}) ORDER BY a.created_at, a.id`).bind(owner, ...ids).all<any>()).results;
  for (const r of rows) (out[r.owner_id] ??= []).push({ id: r.id, kind: r.kind, name: r.name, detail: r.detail, ...(/^(video|audio)\//.test(r.mime ?? '') ? { plays: r.mime.slice(0, 5) } : {}), url: r.file_id ? `${fileBase}/${r.id}` : LINK[r.kind as Rec]?.(r.ref_id) ?? '' });
  return out;
}
/** The stored files behind a record's attachments. Read this before deleting the attachment rows, then pass it to dropFiles. */
export async function filesOf(db: D1Database, owner: string, ownerIds: string[]): Promise<string[]> {
  if (!ownerIds.length) return [];
  return (await db.prepare(`SELECT file_id FROM attachments WHERE owner=? AND file_id IS NOT NULL AND owner_id IN (${ownerIds.map(() => '?').join(',')})`).bind(owner, ...ownerIds).all<any>()).results.map(r => r.file_id);
}
/** Delete stored files that no attachment points at any more. Never throws: a removal already done stays done. */
export async function dropFiles(env: Env, db: D1Database, fileIds: string[]) {
  for (const id of new Set(fileIds)) {
    // A file also filed in a company folder (Files) stays: removing it from a message leaves the folder's copy whole.
    try { const used = await db.prepare('SELECT 1 x FROM attachments WHERE file_id=? UNION ALL SELECT 1 x FROM vault_files WHERE file_id=? LIMIT 1').bind(id, id).first<any>(); if (!used) await dropFile(env, db, id); } catch { /* leave it */ }
  }
}
export async function attachmentFile(env: Env, t: Tenant, a: { file_id?: string; name?: string } | null, req?: Request) {
  return (a?.file_id ? await streamFile(env, t.db, a.file_id, String(a.name ?? 'file'), req) : null) ?? new Response('Not found', { status: 404 });
}

export const attach = new Hono<Ctx>();
attach.get('/search', async c => {
  const t = need(c, 'ops.read'); const kind = c.req.query('kind') as Rec; if (!RECORDS.includes(kind)) throw fail('Search jobs, work orders or reports.');
  return c.json({ results: await findRecords(t, c.get('user').id, kind, String(c.req.query('q') ?? '').trim().slice(0, 60)) });
});

// Files kept on a record itself (fine-tooth comb, "can I attach to it"): a quote, a rental or a safety form.
// Whoever may open the record sees its files; whoever may change it adds and removes them. They stay in the
// office: nothing here is shown on a customer's quote page or the public booking page.
const ON = { quote: ['quotes', 'quotes', 'quotes'], rental: ['rentals', 'rentals', 'rentals.confirm'], safety: ['safety_forms', 'safety.write', 'safety.write'], invoice: ['invoices', 'billing', 'billing'], asset: ['assets', 'ops.read', 'book'], item: ['items', 'ops.read', 'book'] } as const;
type On = keyof typeof ON;
/** Who may open a record in one of the company's own lists. pages.ts fills this in from custom.ts: importing it here makes a loop. */
export const listRecord: { open?: (c: any, id: string) => Promise<{ may: boolean }> } = {};
async function onRecord(c: Context<Ctx>, owner: string, id: string, write: boolean) {
  // A record in one of the company's own lists: whoever may open the list sees its files (custom.ts decides).
  if (owner === 'record') { const t = need(c, 'custom'); const { may } = await listRecord.open!(c, id); if (write && !may) throw fail('Only the person who added this record, the people who run the list, or an owner can change its files.', 403); return { t, owner: 'record' as const, canChange: may }; }
  if (!Object.prototype.hasOwnProperty.call(ON, owner)) throw fail('Files go on a quote, a rental, a safety form, an invoice, a piece of equipment or a stock item.');
  const [table, read, change] = ON[owner as On]; const t = need(c, write ? change : read);
  if (t.role === 'customer') throw fail('Not found', 404);
  const row = owner === 'safety' && isCrew(t.role)
    ? await t.db.prepare(`SELECT id FROM safety_forms f WHERE f.id=? AND (f.person_id=? OR f.crew LIKE ? OR f.booking_id IN (SELECT booking_id FROM crew WHERE person_id=?))`).bind(id, t.personId ?? '-', `%"${t.personId ?? '-'}"%`, t.personId ?? '-').first<any>()
    : await t.db.prepare(`SELECT id FROM ${table} WHERE id=?`).bind(id).first<any>();
  if (!row) throw fail('Not found', 404);
  let canChange = true; try { need(c, change); } catch { canChange = false; }
  return { t, owner: owner as On, canChange };
}
const onList = async (t: Tenant, owner: On | 'record', id: string) => (await attachmentsFor(t, owner, [id], '/api/ops/attach/file'))[id] ?? [];
attach.get('/on/:owner/:id', async c => {
  const { t, owner, canChange } = await onRecord(c, c.req.param('owner'), c.req.param('id'), false);
  return c.json({ attachments: await onList(t, owner, c.req.param('id')), can_change: canChange });
});
attach.post('/on/:owner/:id', async c => {
  const id = c.req.param('id'); const { t, owner } = await onRecord(c, c.req.param('owner'), id, true);
  const files = checkAttachments((await c.req.json<any>()).attachments); if (!files.length) throw fail('Pick a photo or a file first.');
  const had = (await t.db.prepare('SELECT COUNT(*) n FROM attachments WHERE owner=? AND owner_id=?').bind(owner, id).first<any>())?.n ?? 0;
  if (had + files.length > MAX_ON_RECORD) throw fail(`A record holds up to ${MAX_ON_RECORD} files. Remove one first.`);
  await saveAttachments(c.env, t, c.get('user').id, owner, id, files);
  return c.json({ attachments: await onList(t, owner, id), can_change: true });
});
attach.get('/file/:aid', async c => {
  const a = await c.get('tenant').db.prepare('SELECT owner, owner_id, file_id, name FROM attachments WHERE id=?').bind(c.req.param('aid')).first<any>();
  if (!a || (a.owner !== 'record' && !Object.prototype.hasOwnProperty.call(ON, a.owner))) return new Response('Not found', { status: 404 });
  const { t } = await onRecord(c, a.owner, a.owner_id, false); return attachmentFile(c.env, t, a, c.req.raw);
});
attach.delete('/item/:aid', async c => {
  const a = await c.get('tenant').db.prepare('SELECT id, owner, owner_id, file_id FROM attachments WHERE id=?').bind(c.req.param('aid')).first<any>();
  if (!a || (a.owner !== 'record' && !Object.prototype.hasOwnProperty.call(ON, a.owner))) throw fail('Not found', 404);
  const { t, owner } = await onRecord(c, a.owner, a.owner_id, true);
  // Edits keep history (Rylee, 2026-12-07): the attachment row is copied and its file stays, so it can be restored.
  await keepVersion(t.db, 'attachments', a.id, 'remove', t.actor, 'Removed');
  await t.db.prepare('DELETE FROM attachments WHERE id=?').bind(a.id).run();
  return c.json({ attachments: await onList(t, owner, a.owner_id), can_change: true });
});
