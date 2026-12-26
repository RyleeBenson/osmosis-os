// Documents and pictures on people, vehicles and equipment (Mac app review: files and photos everywhere).
// - A document has a type and an expiry date. Home warns before it lapses.
// - Personal documents (licence, driver's abstract, personal insurance) are for the owner only, by decision
//   (00-hq/DECISIONS.md "Personal documents"): the roles are set here on the server, never by the caller, and the
//   file is refused to every other role. They are deleted after the company's keep period. Pay slips are not stored.
// - A picture on a person, vehicle or piece of equipment is one file; lists and cards show it in place of initials.
import { Hono, type Context } from 'hono';
import { keepVersion } from './versions';
import type { Env, User } from '../env';
import { need, can, type Tenant } from './tenant';
import { putFile, getFile, fileResponse, isImageDataUrl } from '../files';
import { localToday } from './sample';
import { logEvent } from './timeline';
import { typed, words } from '../asktext';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
const T = (c: Context<Ctx>) => c.get('tenant');
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const str = typed;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const addMonths = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };

export type DocOn = 'person' | 'unit' | 'asset';
/** What can be kept, per kind of thing. `personal` types are owner-only and have a keep period. */
export const DOC_TYPES: Record<DocOn, { code: string; label: string; personal?: boolean }[]> = {
  person: [
    { code: 'licence', label: 'Driver’s licence', personal: true }, { code: 'abstract', label: 'Driver’s abstract', personal: true },
    { code: 'insurance', label: 'Insurance', personal: true }, { code: 'other', label: 'Other document', personal: true },
  ],
  unit: [
    { code: 'insurance', label: 'Insurance (pink card)' }, { code: 'registration', label: 'Registration' }, { code: 'cvip', label: 'inspection certificate' },
    { code: 'weight_rating', label: 'Weight rating' }, { code: 'tool_inventory', label: 'Tool inventory' }, { code: 'other', label: 'Other document' },
  ],
  asset: [{ code: 'certificate', label: 'Inspection or certification' }, { code: 'manual', label: 'Manual' }, { code: 'other', label: 'Other document' }],
};
export const KEEP_MONTHS = [12, 24, 36, 84];
export const DEFAULT_KEEP_MONTHS = 24;
export const keepMonths = (t: Tenant) => KEEP_MONTHS.includes(Number((t.settings as any).docKeepMonths)) ? Number((t.settings as any).docKeepMonths) : DEFAULT_KEEP_MONTHS;
const COL: Record<DocOn, string> = { person: 'person_id', unit: 'unit_id', asset: 'asset_id' };
const TABLE: Record<DocOn, string> = { person: 'people', unit: 'units', asset: 'assets' };
const onOf = (v: unknown): DocOn => v === 'person' || v === 'unit' || v === 'asset' ? v : (() => { throw fail('Say what this is for: a person, a vehicle or a piece of equipment.'); })();
const roleSees = (t: Tenant, roles: string) => `,${roles},`.includes(`,${t.role},`);
/** Who may add or remove documents on this kind of thing. Personal documents: the owner only. */
function mayWrite(t: Tenant, on: DocOn) { return on === 'person' ? t.role === 'owner' : can(t.role, 'fleet.write'); }
const state = (expires: string, today: string, warn: string) => !expires ? 'none' : expires < today ? 'expired' : expires <= warn ? 'soon' : 'ok';
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10);

export const docs = new Hono<Ctx>();

/** The documents on one person, vehicle or piece of equipment that this role may see. */
docs.get('/', async c => {
  const t = need(c, 'ops.read'); const on = onOf(c.req.query('on')); const id = str(c.req.query('id'), 60);
  if (t.settings.presentation && on === 'unit') await seedSampleDocs(t).catch(() => 0);   // demo companies pick up sample vehicle documents without a reset
  const today = localToday(t.company.timezone), warn = addDays(today, t.settings.expiryWarnDays);
  const rows = (await t.db.prepare(`SELECT id, title, doc_type, expires_on, retain_until, personal, file_id, roles, created_by, created_at, (SELECT mime FROM files f WHERE f.id=documents.file_id) mime FROM documents WHERE ${COL[on]}=? AND doc_type<>'' ORDER BY created_at DESC`).bind(id).all<any>()).results
    .filter(r => roleSees(t, r.roles));
  return c.json({
    on, id, today, can_add: mayWrite(t, on), types: DOC_TYPES[on], keep_months: keepMonths(t), personal: on === 'person',
    // Say plainly who can see these, so nobody has to guess.
    who: on === 'person' ? 'Only the owner can see or add these.' : 'The owner, schedulers, the office and teams can see these. The owner and schedulers can add or remove them.',
    docs: rows.map(({ roles, ...r }) => ({ ...r, has_file: !!r.file_id, type_label: DOC_TYPES[on].find(x => x.code === r.doc_type)?.label ?? 'Document', state: state(r.expires_on, today, warn) })),
  });
});
docs.post('/', async c => {
  const t = need(c, 'ops.read'); const b = await c.req.json<any>(); const on = onOf(b.on); const id = str(b.id, 60);
  if (!mayWrite(t, on)) throw fail(on === 'person' ? 'Only the owner can add personal documents.' : 'Only the owner and schedulers can add documents here.', 403);
  const type = DOC_TYPES[on].find(x => x.code === b.doc_type); if (!type) throw fail('Pick what kind of document this is.');
  const thing = await t.db.prepare(`SELECT ${on === 'unit' ? 'unit_no' : 'name'} label FROM ${TABLE[on]} WHERE id=?`).bind(id).first<any>(); if (!thing) throw fail('Not found', 404);
  const expires = b.expires_on ? (DAY.test(b.expires_on) ? b.expires_on : (() => { throw fail('The expiry date isn’t a date.'); })()) : '';
  if (!b.file && !str(b.title)) throw fail('Add a photo or PDF of the document, or at least a title.');
  let fileId: string | null = null;
  if (b.file) { try { fileId = await putFile(c.env, t.db, b.file, false, t.company.id, { docs: true }); } catch (e) { throw fail((e as Error).message); } }
  const today = localToday(t.company.timezone);
  // Personal documents are kept for the company's keep period after they expire (or after today when they don't).
  const retain = type.personal ? addMonths(expires && expires > today ? expires : today, keepMonths(t)) : '';
  const roles = type.personal ? 'owner' : 'owner,dispatcher,office,field';
  const docId = `doc-${crypto.randomUUID()}`; const title = str(b.title, 200) || `${type.label}: ${thing.label}`;
  await t.db.prepare(`INSERT INTO documents (id,title,kind,source,file_id,body,${COL[on]},roles,created_by,sample,created_at,doc_type,expires_on,retain_until,personal) VALUES (?,?,?,?,?,?,?,?,?,0,?,?,?,?,?)`)
    .bind(docId, title, 'certificate', 'upload', fileId, words(b.note), id, roles, t.actor, new Date().toISOString(), type.code, expires, retain, type.personal ? 1 : 0).run();
  // The timeline says a document was added, never what is in it.
  if (!type.personal && on !== 'asset') await logEvent(t.db, { kind: 'note', actor: t.actor, title: `${type.label} added${expires ? `, expires ${expires}` : ''}`, links: [[on as 'person' | 'unit', id]] }).catch(() => {});
  return c.json({ id: docId, retain_until: retain });
});
async function docFor(t: Tenant, id: string) {
  const d = await t.db.prepare(`SELECT * FROM documents WHERE id=? AND doc_type<>''`).bind(id).first<any>();
  if (!d || !roleSees(t, d.roles)) throw fail('Not found or not available for your role.', 404);
  return d;
}
docs.get('/:id/file', async c => {
  const t = need(c, 'ops.read'); const d = await docFor(t, c.req.param('id')); if (!d.file_id) throw fail('No file on this document.', 404);
  const f = await getFile(c.env, t.db, d.file_id); if (!f) throw fail('Not found', 404);
  const r = fileResponse(f); r.headers.set('cache-control', 'private, no-store'); r.headers.set('content-disposition', `inline; filename="${String(d.title).replace(/[^\w .-]/g, '').slice(0, 80) || 'document'}"`); return r;
});
docs.patch('/:id', async c => {
  const t = need(c, 'ops.read'); const d = await docFor(t, c.req.param('id')); const on: DocOn = d.person_id ? 'person' : d.unit_id ? 'unit' : 'asset';
  if (!mayWrite(t, on)) throw fail('You can’t change this document.', 403);
  const b = await c.req.json<any>(); const expires = b.expires_on === '' ? '' : DAY.test(b.expires_on ?? '') ? b.expires_on : d.expires_on;
  const today = localToday(t.company.timezone);
  await keepVersion(t.db, 'documents', c.req.param('id'), 'edit', t.actor);
  await t.db.prepare('UPDATE documents SET title=?, expires_on=?, retain_until=? WHERE id=?').bind(str(b.title ?? d.title, 200) || d.title, expires, d.personal ? addMonths(expires && expires > today ? expires : today, keepMonths(t)) : '', d.id).run();
  return c.json({ ok: true });
});
// Edits keep history (Rylee, 2026-12-07): a work document removed by hand keeps its copy and its file, so it can be
// restored. Personal documents (licence, abstract, insurance) are owner-only private records: removing one deletes it,
// file and all, the same as the nightly keep-period purge (privacy over history, PIPA).
async function removeDoc(env: Env, db: D1Database, d: { id: string; file_id?: string | null; personal?: number }, actor?: string) {
  if (actor && !d.personal) { await keepVersion(db, 'documents', d.id, 'remove', actor, 'Removed'); await db.prepare('DELETE FROM documents WHERE id=?').bind(d.id).run(); return; }
  if (d.file_id) await deleteFile(env, db, d.file_id);
  await db.prepare('DELETE FROM documents WHERE id=?').bind(d.id).run();
}
docs.delete('/:id', async c => {
  const t = need(c, 'ops.read'); const d = await docFor(t, c.req.param('id')); const on: DocOn = d.person_id ? 'person' : d.unit_id ? 'unit' : 'asset';
  if (!mayWrite(t, on)) throw fail('You can’t remove this document.', 403);
  if (d.sample && t.settings.presentation) throw fail('Sample documents stay in the demo.', 403);
  await removeDoc(c.env, t.db, d, t.actor);
  return c.json({ ok: true });
});
/** The owner sets how long personal documents are kept. */
docs.patch('/settings/keep', async c => {
  const t = need(c, 'ops.read'); if (t.role !== 'owner') throw fail('Only the owner sets this.', 403);
  const b = await c.req.json<any>(); const m = Number(b.months); if (!KEEP_MONTHS.includes(m)) throw fail('Pick 1, 2, 3 or 7 years.');
  const row = await c.env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first<any>();
  let s: any = {}; try { s = JSON.parse(row?.settings || '{}'); } catch { /* */ }
  await c.env.DB.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify({ ...s, docKeepMonths: m }), t.company.id).run();
  return c.json({ keep_months: m });
});

/** Remove a file's bytes (blob storage or the row) and its row. */
export async function deleteFile(env: Env, db: D1Database, fileId: string) {
  const f = await db.prepare('SELECT blob_key FROM files WHERE id=?').bind(fileId).first<any>(); if (!f) return;
  const base = (env as any).BLOB_SAS_URL as string | undefined;
  if (f.blob_key && base) { const [u, q] = base.split('?'); await fetch(`${u.replace(/\/$/, '')}/${f.blob_key}?${q ?? ''}`, { method: 'DELETE' }).catch(() => {}); }
  await db.prepare('DELETE FROM files WHERE id=?').bind(fileId).run();
}
/** Nightly: personal documents past their keep date are deleted, file and all. */
export async function purgePersonalDocs(env: Env, db: D1Database, today: string) {
  const rows = (await db.prepare(`SELECT id, file_id FROM documents WHERE personal=1 AND sample=0 AND retain_until<>'' AND retain_until < ?`).bind(today).all<any>().catch(() => ({ results: [] as any[] }))).results;
  for (const d of rows) await removeDoc(env, db, d);
  return rows.length;
}
/** A file that belongs to a document may only be read by the roles on that document (personal documents: the owner). */
export async function fileAllowed(t: Tenant, fileId: string) {
  const d = await t.db.prepare('SELECT roles FROM documents WHERE file_id=? LIMIT 1').bind(fileId).first<any>().catch(() => null);
  return !d || roleSees(t, d.roles);
}

/** Documents about to lapse or already lapsed, for Home. Only what this role may see. */
export async function docFacts(t: Tenant) {
  const today = localToday(t.company.timezone), warn = addDays(today, t.settings.expiryWarnDays);
  const rows = (await t.db.prepare(`SELECT d.id, d.title, d.doc_type, d.expires_on, d.roles, d.person_id, d.unit_id, d.asset_id, p.name person, u.unit_no, a.name asset FROM documents d LEFT JOIN people p ON p.id=d.person_id LEFT JOIN units u ON u.id=d.unit_id LEFT JOIN assets a ON a.id=d.asset_id WHERE d.doc_type<>'' AND d.expires_on<>'' AND d.expires_on <= ? ORDER BY d.expires_on LIMIT 40`).bind(warn).all<any>().catch(() => ({ results: [] as any[] }))).results;
  return rows.filter(r => roleSees(t, r.roles)).map(r => { const on: DocOn = r.person_id ? 'person' : r.unit_id ? 'unit' : 'asset';
    return { id: r.id, on, label: DOC_TYPES[on].find(x => x.code === r.doc_type)?.label ?? 'Document', who: r.person ?? r.unit_no ?? r.asset ?? '', link: r.person_id ? `/people/${r.person_id}` : r.unit_id ? `/fleet/${r.unit_id}` : '/stock', date: r.expires_on, expired: r.expires_on < today }; });
}

// ---------------- pictures ----------------
export const photos = new Hono<Ctx>();
/** Who may change the picture: people.write for people (and anyone for their own), fleet.write for vehicles and equipment. */
function mayPhoto(t: Tenant, on: DocOn, id: string) { return on === 'person' ? can(t.role, 'people.write') || (!!t.personId && t.personId === id) : can(t.role, 'fleet.write'); }
photos.put('/:on/:id', async c => {
  const t = need(c, 'ops.read'); const on = onOf(c.req.param('on')); const id = c.req.param('id');
  if (!mayPhoto(t, on, id)) throw fail('You can’t change this picture.', 403);
  const row = await t.db.prepare(`SELECT id, photo_file_id FROM ${TABLE[on]} WHERE id=?`).bind(id).first<any>(); if (!row) throw fail('Not found', 404);
  const b = await c.req.json<any>(); if (!isImageDataUrl(b.image)) throw fail('Send a JPEG, PNG or WebP photo under about 4 MB.');
  const fileId = await putFile(c.env, t.db, b.image, false, t.company.id);
  await t.db.prepare(`UPDATE ${TABLE[on]} SET photo_file_id=? WHERE id=?`).bind(fileId, id).run();
  if (row.photo_file_id) await deleteFile(c.env, t.db, row.photo_file_id).catch(() => {});
  return c.json({ photo_file_id: fileId });
});
photos.delete('/:on/:id', async c => {
  const t = need(c, 'ops.read'); const on = onOf(c.req.param('on')); const id = c.req.param('id');
  if (!mayPhoto(t, on, id)) throw fail('You can’t change this picture.', 403);
  const row = await t.db.prepare(`SELECT photo_file_id FROM ${TABLE[on]} WHERE id=?`).bind(id).first<any>(); if (!row) throw fail('Not found', 404);
  await t.db.prepare(`UPDATE ${TABLE[on]} SET photo_file_id=NULL WHERE id=?`).bind(id).run();
  if (row.photo_file_id) await deleteFile(c.env, t.db, row.photo_file_id).catch(() => {});
  return c.json({ ok: true });
});

// ---------------- sample ----------------
/** Sample documents (no files): vehicle insurance and registration, and owner-only licences, one about to lapse. */
export async function seedSampleDocs(t: Tenant) {
  const today = localToday(t.company.timezone); const now = new Date().toISOString();
  const st: D1PreparedStatement[] = [];
  const row = (id: string, col: string, ref: string, title: string, type: string, expires: string, personal: boolean, note: string) => st.push(t.db.prepare(`INSERT INTO documents (id,title,kind,source,file_id,body,${col},roles,created_by,sample,created_at,doc_type,expires_on,retain_until,personal) VALUES (?,?,?,?,NULL,?,?,?,?,1,?,?,?,?,?)`)
    .bind(id, title, 'certificate', 'upload', note, ref, personal ? 'owner' : 'owner,dispatcher,office,field', 'Office', now, type, expires, personal ? addMonths(expires, DEFAULT_KEEP_MONTHS) : '', personal ? 1 : 0));
  // Every sample vehicle carries its insurance card, and the first few a registration (desktop-app finding, 2026-12-06:
  // only the first four vehicles by unit number had any, so V-101 and V-105 showed none). Runs per vehicle, so companies
  // that loaded the sample before this get the missing ones on the next reset.
  const units = (await t.db.prepare(`SELECT u.id, u.unit_no FROM units u WHERE u.sample=1 AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.unit_id=u.id AND d.sample=1 AND d.doc_type='insurance') ORDER BY u.unit_no LIMIT 60`).all<any>()).results;
  units.forEach((u, k) => {
    row(`doc-sample-ins-${u.id}`, 'unit_id', u.id, `Insurance (pink card): ${u.unit_no}`, 'insurance', addDays(today, k === 0 ? 12 : 120 + (k % 7) * 20), false, 'Commercial auto policy, $5M liability. Sample document, no file attached.');
    if (k % 2 === 0) row(`doc-sample-reg-${u.id}`, 'unit_id', u.id, `Registration: ${u.unit_no}`, 'registration', addDays(today, 200 + (k % 5) * 30), false, 'Sample document, no file attached.');
  });
  if (((await t.db.prepare(`SELECT COUNT(*) n FROM documents WHERE sample=1 AND doc_type<>'' AND person_id IS NOT NULL`).first<{ n: number }>())?.n ?? 0) > 0) { if (st.length) await t.db.batch(st); return; }
  const people = (await t.db.prepare(`SELECT id, name FROM people WHERE sample=1 ORDER BY name LIMIT 3`).all<any>()).results;
  let i = 0; const add = (col: string, id: string, title: string, type: string, expires: string, personal: boolean, note: string) => row(`doc-sample-p${++i}`, col, id, title, type, expires, personal, note);
  people.forEach((p, k) => add('person_id', p.id, `Driver’s licence: ${p.name}`, 'licence', addDays(today, [21, 400, 700][k]), true, 'Sample document, no file attached.'));
  if (people[0]) add('person_id', people[0].id, `Driver’s abstract: ${people[0].name}`, 'abstract', addDays(today, 300), true, 'Sample document, no file attached.');
  if (st.length) await t.db.batch(st);
}
