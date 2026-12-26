// Remove a vehicle, a person or a customer that was added by mistake (Mac app check on 0000095: "does the owner
// control it"). Owner only. A record with history stays: the answer says what depends on it and what to do instead.
// What goes with the record is only what belongs to it alone (its contacts, work orders held, status history, timeline links).
import { filesOf, dropFiles } from './attach';
import { dropFile } from '../files';
import { Hono } from 'hono';
import type { Env } from '../env';
import { need, type Tenant } from './tenant';
import { logEvent } from './timeline';
import { keepVersion, versionsOf, restoreVersion, stillGone, versionFor, noteRestore, OWN_RESTORE } from './versions';
import { restoreTicketVersion, restoreInvoiceVersion } from './tickets';
import { restoreBookingVersion } from './routes';
import { sees } from './space';
import { seesKeptOwn } from './custom';

type Ctx = { Bindings: Env; Variables: { user: any } };
export const remove = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
remove.onError((e: any, c) => c.json({ error: e.message ?? 'Something went wrong.' }, (e.status ?? 400) as any));

// Copy a record and what goes with it into record_versions before an owner remove (edits keep history, 2026-12-07).
async function keepRemoved(t: Tenant, tbl: string, id: string, kids: [string, string][], note: string) {
  const extra: Record<string, any[]> = {};
  for (const [k, col] of kids) extra[k] = (await t.db.prepare(`SELECT * FROM ${k} WHERE ${col}=?`).bind(id).all<any>().catch(() => ({ results: [] as any[] }))).results;
  await keepVersion(t.db, tbl, id, 'remove', t.actor, note, extra);
}

type Dep = [table: string, column: string, one: string, many: string, where?: string];
const count = async (t: Tenant, [table, col, , , where]: Dep, id: string) =>
  Number((await t.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${col}=?${where ? ` AND ${where}` : ''}`).bind(id).first<any>().catch(() => null))?.n ?? 0);
async function blockers(t: Tenant, deps: Dep[], id: string) {
  const out: string[] = [];
  for (const d of deps) { const n = await count(t, d, id); if (n) out.push(`${n} ${n === 1 ? d[2] : d[3]}`); }
  return out;
}
const list = (a: string[]) => (a.length > 3 ? [...a.slice(0, 3), 'more'] : a).join(', ').replace(/, ([^,]*)$/, ' and $1');
const wipe = (t: Tenant, pairs: [string, string][], id: string) => Promise.all(pairs.map(([table, col]) => t.db.prepare(`DELETE FROM ${table} WHERE ${col}=?`).bind(id).run().catch(() => null)));
const unlink = (t: Tenant, entity: string, id: string) => t.db.prepare('DELETE FROM event_links WHERE entity=? AND entity_id=?').bind(entity, id).run().catch(() => null);

const UNIT: Dep[] = [['bookings', 'unit_id', 'booking', 'bookings'], ['tickets', 'unit_id', 'imported work order', 'imported work orders'], ['inspections', 'unit_id', 'inspection', 'inspections'], ['journeys', 'unit_id', 'journey', 'journeys'],
  ['costs', 'unit_id', 'cost', 'costs'], ['repairs', 'unit_id', 'repair', 'repairs'], ['meter_readings', 'unit_id', 'meter reading', 'meter readings'], ['rental_items', 'unit_id', 'rental listing', 'rental listings'], ['assets', 'unit_id', 'piece of equipment kept on it', 'pieces of equipment kept on it'], ['documents', 'unit_id', 'document', 'documents']];
remove.delete('/units/:id', async c => {
  const t = need(c, 'admin');
  const u = await t.db.prepare('SELECT id, unit_no FROM units WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!u) throw fail('That unit is already gone.', 404);
  const b = await blockers(t, UNIT, u.id);
  if (b.length) throw fail(`${u.unit_no} stays on record: it has ${list(b)}. Set it to retired instead and it comes off the board.`);
  await keepRemoved(t, 'units', u.id, [['unit_status_history', 'unit_id']], 'Added by mistake');
  await wipe(t, [['unit_status_history', 'unit_id'], ['unit_positions', 'unit_id'], ['live_positions', 'unit_id']], u.id);
  await unlink(t, 'unit', u.id);
  await t.db.prepare('DELETE FROM units WHERE id=?').bind(u.id).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${u.unit_no} removed from the fleet`, body: 'Added by mistake; it had no bookings, work orders or inspections.', links: [] });
  return c.json({ ok: true });
});

const PERSON: Dep[] = [['crew', 'person_id', 'booking', 'bookings'], ['timesheets', 'person_id', 'timesheet', 'timesheets'], ['inspections', 'person_id', 'inspection', 'inspections'], ['safety_forms', 'person_id', 'safety form', 'safety forms'],
  ['journeys', 'person_id', 'journey', 'journeys'], ['job_log', 'person_id', 'job log entry', 'job log entries'], ['job_photos', 'person_id', 'job photo', 'job photos'], ['load_checks', 'person_id', 'load confirmation', 'load confirmations'],
  ['observations', 'person_id', 'field note', 'field notes'], ['dispatch_offers', 'person_id', 'call-out offer', 'call-out offers'], ['card_transactions', 'person_id', 'card purchase', 'card purchases'], ['card_assignments', 'person_id', 'fuel card', 'fuel cards'],
  ['time_off', 'person_id', 'time-off entry', 'time-off entries'], ['assets', 'holder_person_id', 'piece of equipment signed out', 'pieces of equipment signed out'], ['documents', 'person_id', 'document', 'documents']];
remove.delete('/people/:id', async c => {
  const t = need(c, 'admin');
  const p = await t.db.prepare('SELECT id, name FROM people WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!p) throw fail('That person is already gone.', 404);
  const b = await blockers(t, PERSON, p.id);
  const signIn = await c.env.DB.prepare('SELECT 1 AS ok FROM memberships WHERE company_id=? AND person_id=?').bind(t.company.id, p.id).first();
  if (signIn) b.unshift('a sign-in linked to them (unlink it under Settings, Team and roles)');
  if (b.length) throw fail(`${p.name} stays on record: they have ${list(b)}. Set their status to "No longer with us" instead and they come off the board.`);
  await keepRemoved(t, 'people', p.id, [['certifications', 'person_id'], ['pay_rates', 'person_id'], ['person_kit', 'person_id']], 'Added by mistake');
  for (const f of (await t.db.prepare(`SELECT file_id FROM renewals WHERE person_id=? AND file_id<>''`).bind(p.id).all<any>()).results) await dropFile(c.env, t.db, f.file_id);
  await wipe(t, [['certifications', 'person_id'], ['pay_rates', 'person_id'], ['person_kit', 'person_id'], ['live_sharing', 'person_id'], ['live_positions', 'person_id'], ['renewals', 'person_id']], p.id);
  await unlink(t, 'person', p.id);
  await t.db.prepare('DELETE FROM people WHERE id=?').bind(p.id).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${p.name} removed from People`, body: 'Added by mistake; they had no bookings, timesheets or forms.', links: [] });
  return c.json({ ok: true });
});

const CUSTOMER: Dep[] = [['jobs', 'customer_id', 'job', 'jobs'], ['sites', 'customer_id', 'site', 'sites'], ['field_tickets', 'customer_id', 'work order', 'work orders'], ['invoices', 'customer_id', 'invoice', 'invoices'], ['quotes', 'customer_id', 'quote', 'quotes'],
  ['opportunities', 'customer_id', 'pipeline deal', 'pipeline deals'], ['rentals', 'customer_id', 'rental', 'rentals'], ['tickets', 'customer_id', 'imported work order', 'imported work orders'], ['messages', 'customer_id', 'filed email', 'filed emails'],
  ['tasks', 'customer_id', 'follow-up', 'follow-ups'], ['price_items', 'customer_id', 'rate of their own', 'rates of their own'], ['sales_activities', 'customer_id', 'logged call or visit', 'logged calls or visits'], ['report_schedules', 'customer_id', 'scheduled report', 'scheduled reports']];
remove.delete('/customers/:id', async c => {
  const t = need(c, 'admin');
  const cu = await t.db.prepare('SELECT id, name FROM customers WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!cu) throw fail('That customer is already gone.', 404);
  const b = await blockers(t, CUSTOMER, cu.id);
  const portal = await c.env.DB.prepare('SELECT 1 AS ok FROM memberships WHERE company_id=? AND customer_id=?').bind(t.company.id, cu.id).first().catch(() => null);
  if (portal) b.unshift('a customer sign-in (remove it under Settings, Team and roles)');
  if (b.length) throw fail(`${cu.name} stays on record: it has ${list(b)}. Remove those first if the customer really was added by mistake.`);
  await keepRemoved(t, 'customers', cu.id, [['contacts', 'customer_id']], 'Added by mistake');
  await wipe(t, [['contacts', 'customer_id']], cu.id);
  await unlink(t, 'customer', cu.id);
  await t.db.prepare('DELETE FROM customers WHERE id=?').bind(cu.id).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${cu.name} removed from Customers`, body: 'Added by mistake; it had no jobs, sites, work orders or invoices.', links: [] });
  return c.json({ ok: true });
});

const JOB: Dep[] = [['bookings', 'job_id', 'booking', 'bookings'], ['field_tickets', 'job_id', 'work order', 'work orders'], ['quotes', 'job_id', 'quote it came from', 'quotes it came from'], ['job_log', 'job_id', 'job log entry', 'job log entries'],
  ['job_photos', 'job_id', 'photo', 'photos'], ['load_checks', 'job_id', 'load confirmation', 'load confirmations'], ['safety_forms', 'job_id', 'safety form', 'safety forms'], ['timesheet_lines', 'job_id', 'timesheet line', 'timesheet lines'],
  ['stock_moves', 'job_id', 'stock movement', 'stock movements'], ['observations', 'job_id', 'field note', 'field notes'], ['documents', 'job_id', 'document', 'documents'], ['job_reports', 'job_id', 'job report', 'job reports']];
remove.delete('/jobs/:id', async c => {
  const t = need(c, 'admin');
  const j = await t.db.prepare('SELECT id, number, title FROM jobs WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!j) throw fail('That job is already gone.', 404);
  const b = await blockers(t, JOB, j.id);
  if (b.length) throw fail(`${j.number} stays on record: it has ${list(b)}. Cancel the job instead and it comes off the board.`);
  await keepRemoved(t, 'jobs', j.id, [['loadout_items', 'job_id']], 'Added by mistake');
  await wipe(t, [['loadout_items', 'job_id'], ['live_positions', 'job_id']], j.id);
  await unlink(t, 'job', j.id);
  await t.db.prepare('DELETE FROM jobs WHERE id=?').bind(j.id).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${j.number} removed`, body: `${j.title || 'Job'} was added by mistake; nothing was booked or ticketed on it.`, links: [] });
  return c.json({ ok: true });
});

const SITE: Dep[] = [['jobs', 'site_id', 'job', 'jobs'], ['field_tickets', 'site_id', 'work order', 'work orders'], ['quotes', 'site_id', 'quote', 'quotes']];
remove.delete('/sites/:id', async c => {
  const t = need(c, 'admin');
  const s = await t.db.prepare('SELECT id, name, customer_id FROM sites WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!s) throw fail('That site is already gone.', 404);
  const b = await blockers(t, SITE, s.id);
  if (b.length) throw fail(`${s.name} stays on record: it has ${list(b)}.`);
  await keepRemoved(t, 'sites', s.id, [], 'Added by mistake');
  await unlink(t, 'site', s.id);
  await t.db.prepare('DELETE FROM sites WHERE id=?').bind(s.id).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Site removed: ${s.name}`, body: 'Added by mistake; no job, work order or quote used it.', links: s.customer_id ? [['customer', s.customer_id]] : [] });
  return c.json({ ok: true });
});

remove.delete('/quotes/:id', async c => {
  const t = need(c, 'admin');
  const q = await t.db.prepare('SELECT id, number, status, job_id FROM quotes WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!q) throw fail('That quote is already gone.', 404);
  if (q.job_id) throw fail(`${q.number} stays on record: a job was made from it.`);
  if (q.status !== 'draft') throw fail(`${q.number} stays on record: it was sent to the customer. Void it instead.`);
  await keepRemoved(t, 'quotes', q.id, [['quote_lines', 'quote_id'], ['attachments', 'owner_id']], 'Draft added by mistake');
  await wipe(t, [['quote_lines', 'quote_id']], q.id);
  await unlink(t, 'quote', q.id);
  const qf = await filesOf(t.db, 'quote', [q.id]);
  await t.db.prepare(`DELETE FROM attachments WHERE owner='quote' AND owner_id=?`).bind(q.id).run();   // files kept with the copy
  await t.db.prepare('DELETE FROM quotes WHERE id=?').bind(q.id).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${q.number} removed`, body: 'A draft quote added by mistake; it was never sent.', links: [] });
  return c.json({ ok: true });
});

// A pre-trip or post-trip inspection entered by mistake (iOS proof, 2026-12-07). Owner or office. Every edit keeps the
// earlier version (Rylee, 2026-12-07): the row and its attachment rows are copied into record_versions and the photo
// files are kept, so the removed inspection can still be seen. The vehicle's status is left as it is: if a failed inspection took it out of service, put it back by hand.
// Edit an inspection (edits keep history, Rylee 2026-12-07). Owner or office: the items ticked, notes and odometer.
// Passed follows the items. The earlier version is kept first. A vehicle's status is not changed by an edit.
remove.patch('/inspections/:id', async c => {
  const t = need(c, 'ops.read');
  if (!['owner', 'office'].includes(t.role)) throw fail('Only the owner or the office can edit an inspection.', 403);
  const x = await t.db.prepare('SELECT i.*, u.unit_no FROM inspections i LEFT JOIN units u ON u.id=i.unit_id WHERE i.id=?').bind(c.req.param('id')).first<any>();
  if (!x) throw fail('That inspection is gone.', 404);
  const b = await c.req.json<any>();
  const items = Array.isArray(b.items) ? b.items.slice(0, 60).map((i: any) => ({ item: String(i.item ?? '').slice(0, 80), ok: !!i.ok, note: String(i.note ?? '').slice(0, 300) })) : JSON.parse(x.items || '[]');
  const notes = b.notes !== undefined ? String(b.notes).slice(0, 2000) : x.notes;
  const odo = b.odometer_km !== undefined ? (b.odometer_km === '' || b.odometer_km === null ? null : Math.max(0, Math.round(Number(b.odometer_km)) || 0)) : x.odometer_km;
  const passed = items.every((i: any) => i.ok) ? 1 : 0;
  if (JSON.stringify(items) === JSON.stringify(JSON.parse(x.items || '[]')) && notes === x.notes && odo === x.odometer_km) return c.json({ ok: true, changed: 0 });
  await keepVersion(t.db, 'inspections', x.id, 'edit', t.actor, b.reason ? String(b.reason).slice(0, 200) : '');
  await t.db.prepare('UPDATE inspections SET items=?, notes=?, odometer_km=?, passed=? WHERE id=?').bind(JSON.stringify(items), notes, odo, passed, x.id).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${x.kind === 'posttrip' ? 'Post-trip' : 'Pre-trip'} on ${x.unit_no ?? 'a vehicle'} edited`, body: `${x.passed !== passed ? (passed ? 'Now passed. ' : 'Now has defects. ') : ''}The earlier version is kept.${x.passed !== passed ? " The vehicle's status was not changed." : ''}`, links: x.unit_id ? [['unit', x.unit_id]] : [] });
  return c.json({ ok: true, changed: 1, passed });
});

remove.delete('/inspections/:id', async c => {
  const t = need(c, 'ops.read');
  if (!['owner', 'office'].includes(t.role)) throw fail('Only the owner or the office can remove an inspection.', 403);
  const x = await t.db.prepare('SELECT i.id, i.kind, i.at, i.passed, i.author, i.unit_id, u.unit_no FROM inspections i LEFT JOIN units u ON u.id=i.unit_id WHERE i.id=?').bind(c.req.param('id')).first<any>();
  if (!x) throw fail('That inspection is already gone.', 404);
  const atts = (await t.db.prepare(`SELECT * FROM attachments WHERE owner='inspection' AND owner_id=?`).bind(x.id).all<any>()).results;
  await keepVersion(t.db, 'inspections', x.id, 'remove', t.actor, 'Entered by mistake', { attachments: atts });
  await t.db.batch([t.db.prepare(`DELETE FROM attachments WHERE owner='inspection' AND owner_id=?`).bind(x.id), t.db.prepare('DELETE FROM inspections WHERE id=?').bind(x.id)]);
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${String(x.id).startsWith('in-sample-') ? 'Sample pre-trip' : x.kind === 'posttrip' ? 'Post-trip' : 'Pre-trip'} on ${x.unit_no ?? 'a vehicle'} removed`, body: `${x.passed ? 'Passed' : 'Failed'} inspection by ${x.author || 'crew'} on ${String(x.at).slice(0, 16).replace('T', ' ')}, entered by mistake. A copy is kept in its history.${x.passed ? '' : ' The vehicle\'s status was not changed.'}`, links: x.unit_id ? [['unit', x.unit_id]] : [] });
  return c.json({ ok: true });
});

// A kept copy follows the rule of the place it came from (2026-12-19): a removed post or post file shows only to people who
// can see its conversation (a private conversation's members, never the owner by default), and a personal document's
// older versions only to the roles it was for. Without this, Removed records and history handed them to owner and office.
async function seesKept(c: any, r: { tbl: string; row_id: string; data: string }): Promise<boolean> {
  const t = c.get('tenant') as Tenant, userId = c.get('user').id as string;
  const d = (() => { try { return JSON.parse(r.data || '{}'); } catch { return {}; } })();
  if (r.tbl.startsWith('custom_')) return seesKeptOwn(c, r.tbl, d);
  if (r.tbl === 'documents') return t.role === 'owner' || `,${d.roles ?? ''},`.includes(`,${t.role},`);
  let channel: string | null = null;
  if (r.tbl === 'posts') channel = d.channel_id ?? null;
  else if (r.tbl === 'attachments' && d.owner === 'post') {
    const live = await t.db.prepare('SELECT channel_id FROM posts WHERE id=?').bind(d.owner_id).first<any>().catch(() => null);
    if (live) channel = live.channel_id;
    else for (const k of (await t.db.prepare(`SELECT data FROM record_versions WHERE tbl='posts' AND (row_id=? OR data LIKE ?) ORDER BY at DESC LIMIT 5`).bind(d.owner_id, `%${String(d.owner_id).replace(/[%_]/g, '')}%`).all<any>().catch(() => ({ results: [] as any[] }))).results) {
      try { const x = JSON.parse(k.data || '{}'); if (x.channel_id) { channel = x.channel_id; break; } } catch { /* unreadable copy */ }
    }
  } else return true;
  if (!channel) return false;   // can't tell whose conversation it was: show it to nobody
  const ch = await t.db.prepare('SELECT * FROM channels WHERE id=?').bind(channel).first<any>().catch(() => null);
  return !!ch && sees(t, userId, ch);
}

// The kept versions of a record (Rylee, 2026-12-07). Owner or office for now.
// Records removed by mistake, newest first (owner, office): what they were and who removed them.
remove.get('/history/removed', async c => {
  const t = need(c, 'ops.read');
  if (!['owner', 'office'].includes(t.role)) throw fail('Only the owner or the office can see removed records.', 403);
  // Files in company folders follow the folder's access, so only an owner sees removed ones here (Files has its own list).
  const rows = (await t.db.prepare(`SELECT id, tbl, row_id, data, actor, note, at FROM record_versions WHERE action='remove'${t.role === 'owner' ? '' : ` AND tbl NOT IN ('vault_files','vault_folders')`} ORDER BY at DESC LIMIT 100`).all<any>()).results;
  const u = c.get('user'); const shown: any[] = []; for (const r of rows) if (await seesKept(c, r)) shown.push(r);
  rows.length = 0; rows.push(...shown);
  const back = await stillGone(t.db, rows.filter(r => r.tbl !== 'calculators'));
  for (const r of rows) if (r.tbl === 'calculators' && await c.env.DB.prepare('SELECT 1 x FROM calculators WHERE id=? AND company_id=?').bind(r.row_id, t.company.id).first().catch(() => null)) back.add(`calculators|${r.row_id}`);
  // A photo's picture is kept in the copy; the list shows the words, not the picture.
  const lite = (d: any) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, typeof v === 'string' && v.startsWith('data:') ? '[picture kept]' : v]));
  return c.json({ removed: rows.map(r => { const d = JSON.parse(r.data || '{}'); return { id: r.id, tbl: r.tbl, row_id: r.row_id, name: d.name || d.unit_no || d.number || d.title || d.caption || d.label || d.what || (r.tbl === 'bookings' ? `${String(d.start_at ?? '').slice(0, 16).replace('T', ' ')} booking` : '') || (r.tbl === 'posts' ? String(d.body ?? '').slice(0, 60) : '') || d.kind || r.row_id, actor: r.actor, note: r.note, at: r.at, restored: back.has(`${r.tbl}|${r.row_id}`), data: lite(d) }; }) });
});

// Put back a removed record or an older version (Rylee, 2026-12-07). Owner or office. The version it replaces is kept.
const TBL_WORD: Record<string, string> = { team_agents: 'Team agent', units: 'Vehicle', people: 'Person', customers: 'Customer', jobs: 'Job', sites: 'Site', quotes: 'Quote', inspections: 'Inspection', load_checks: 'Load confirmation', contacts: 'Contact', tasks: 'Follow-up', documents: 'Document', ticket_photos: 'Work order photo', safety_actions: 'Safety action', field_tickets: 'Work order', invoices: 'Invoice', bookings: 'Booking', certifications: 'Certificate or certification', time_off: 'Time off', job_log: 'Job log entry', attachments: 'File', posts: 'Team post', yards: 'Yard', report_schedules: 'Scheduled report', calculators: 'Calculator', loadout_items: 'Load-out item', price_items: 'Price book rate' };
remove.post('/history/restore/:vid', async c => {
  const t = need(c, 'ops.read');
  if (!['owner', 'office'].includes(t.role)) throw fail('Only the owner or the office can restore a record.', 403);
  const v = await versionFor(t.db, c.req.param('vid'));
  if ((v.tbl === 'vault_files' || v.tbl === 'vault_folders') && t.role !== 'owner') throw fail('Files in company folders are put back from Files, by someone who can change the folder.', 403);
  if (!(await seesKept(c, { tbl: v.tbl, row_id: v.row_id, data: JSON.stringify(v.data ?? {}) }))) throw fail('That record is not there.', 404);
  if (v.tbl === 'team_agents' && t.role !== 'owner') throw fail('Only an owner puts back a team agent here. Its lead can use an earlier version from Team agents.', 403);
  if (OWN_RESTORE.has(v.tbl)) {
    if (v.tbl !== 'bookings' && v.action !== 'edit') throw fail('That version can’t be put back.');
    const r: any = v.tbl === 'field_tickets' ? await restoreTicketVersion(t, v) : v.tbl === 'invoices' ? await restoreInvoiceVersion(t, v) : await restoreBookingVersion(t, v);
    await noteRestore(t.db, v, t.actor);
    if (!r.logged) await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${TBL_WORD[v.tbl]} ${v.action === 'remove' ? 'restored' : 'put back to an older version'}: ${r.name}`, body: 'The version it replaced is kept in its history.', links: [] });
    return c.json({ ok: true, tbl: v.tbl, row_id: v.row_id, warnings: r.warnings ?? [] });
  }
  const r = await restoreVersion(t.db, c.req.param('vid'), t.actor, { db: c.env.DB, companyId: t.company.id });
  const name = r.data.name || r.data.unit_no || r.data.number || r.data.title || r.data.caption || r.data.label || '';
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${TBL_WORD[r.tbl] ?? 'Record'} ${r.action === 'remove' ? 'restored' : 'put back to an older version'}${name ? `: ${name}` : ''}`, body: r.action === 'remove' ? 'Brought back from its kept copy.' : 'The version it replaced is kept in its history.', links: [] });
  return c.json({ ok: true, tbl: r.tbl, row_id: r.row_id });
});

// Which of these records have older versions, for lists (one call per list, not one per row).
remove.get('/history/edited/:tbl', async c => {
  const t = need(c, 'ops.read');
  if (!['owner', 'office'].includes(t.role)) throw fail('Only the owner or the office can see older versions.', 403);
  if (c.req.param('tbl').startsWith('vault_') && t.role !== 'owner') return c.json({ ids: [] });
  const ids = String(c.req.query('ids') ?? '').split(',').filter(Boolean).slice(0, 80);
  const out: string[] = [];
  for (const id of ids) { const vs = await versionsOf(t.db, c.req.param('tbl'), id); if (vs.length && await seesKept(c, { tbl: c.req.param('tbl'), row_id: id, data: JSON.stringify((vs[0] as any).data ?? {}) })) out.push(id); }
  return c.json({ ids: out });
});

remove.get('/history/:tbl/:id', async c => {
  const t = need(c, 'ops.read');
  if (!['owner', 'office'].includes(t.role)) throw fail('Only the owner or the office can see older versions.', 403);
  if (c.req.param('tbl').startsWith('vault_') && t.role !== 'owner') throw fail('Older versions of a folder file are in Files, for whoever can change the folder.', 403);
  const tbl = c.req.param('tbl'), vs = await versionsOf(t.db, tbl, c.req.param('id')), out: any[] = [];
  for (const v of vs as any[]) if (await seesKept(c, { tbl, row_id: c.req.param('id'), data: JSON.stringify(v.data ?? {}) })) out.push(v);
  return c.json({ versions: out });
});
