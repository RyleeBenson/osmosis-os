// Purchasing (large-project companies, private SSI demo 2026-12-08): suppliers, purchase orders and their lines tied to a
// project (or one job), what was received or used, rentals on and off rent, and cost recovery from the customer.
//   PO        draft -> approved (over the company's limit, by someone other than the requester; owner may approve own)
//             -> issued (sent to the supplier by a person) -> closed. Void any time before closed.
//   Lines     a rental is charged per day from on-rent to returned (or to today while it is still out); everything else
//             is charged on what was received or used. Planned cost is the PO total.
//   Recovery  a billable line is billed at its bill rate, or at cost plus markup. Billable rentals go onto the project's
//             day-shift master work order while on rent; other billable lines on the day they were received.
//   Flags     rentals past their off-rent date and not returned; billable costs that are on no approved master work order.
// Money: committed (approved or issued, not yet spent) and actual cost feed project controls (projects.ts money()).
import { bare, cash, cash0, roundRate, roundTo } from './currency';
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need, can, divisionScope, type Tenant } from './tenant';
import { localToday } from './sample';
import { logEvent } from './timeline';
import { keepVersion } from './versions';
import { daysBetween } from './finance';
import { addStock } from './parts';
import { realInbox } from './reports';
import { isGst5 } from './tax';
import { companyTax } from './companytax';
import { sendEmail, shell, esc } from '../email';
import { typed, words } from '../asktext';
import { PRODUCT } from '../brand.ts';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const purchasing = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 10)}`;
const nowIso = () => new Date().toISOString();
const str = typed;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const q2 = (n: number) => Math.round(n * 100) / 100;   // hours and quantities
const r2 = (n: number) => roundTo(n);
const num = (v: unknown, lo: number, hi: number, dflt: number) => { const n = Number(bare(String(v ?? '').replace(/%/g, ''))); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
const cad = (n: number) => cash0(n);

export const PO_CATEGORIES = ['rental', 'subcontract', 'consumables', 'materials', 'freight', 'accommodation', 'other'] as const;
export const PO_CAT_LABEL: Record<string, string> = { rental: 'Rental', subcontract: 'Subcontract', consumables: 'Consumables', materials: 'Materials', freight: 'Freight', accommodation: 'Accommodation', other: 'Other' };
const SUPPLIER_KINDS = ['rental', 'subcontractor', 'supplier', 'lodging', 'other'];
const UOMS = ['day', 'each', 'hr', 'L', 'm3', 'km', 'night', 'lot'];
const STATUS_LABEL: Record<string, string> = { draft: 'Draft', approved: 'Approved', issued: 'Issued to supplier', closed: 'Closed', void: 'Void' };
/** Project budget category each purchase lands in. */
export const BUDGET_OF_PO = (cat: string) => (cat === 'rental' ? 'rentals' : 'other') as 'rentals' | 'other';
const approveOver = (t: Tenant) => Number((t.settings as any).poApproveOver ?? 5000);

/** One line's planned and actual cost, what it bills, and its flags, as of a day. */
export function poLineMath(l: any, today: string) {
  const rental = l.category === 'rental';
  const billRate = l.billable ? (l.bill_rate != null ? l.bill_rate : l.unit_cost * (1 + (l.markup_pct || 0) / 100)) : 0;
  let planned = 0, actual = 0, used = 0, daysOn = 0; const flags: string[] = [];
  if (rental) {
    const planDays = l.start_date && l.end_date && l.end_date >= l.start_date ? daysBetween(l.start_date, l.end_date) + 1 : 1;
    planned = l.qty * planDays * l.unit_cost;
    if (l.start_date && l.start_date <= today) {
      const off = l.returned_date || today;
      daysOn = off >= l.start_date ? daysBetween(l.start_date, off) + 1 : 0;
      used = l.qty * daysOn; actual = used * l.unit_cost;
      if (!l.returned_date && l.end_date && today > l.end_date) flags.push(`Still out ${daysBetween(l.end_date, today)} days past its off-rent date (${l.end_date})`);
    }
  } else {
    planned = l.qty * l.unit_cost; used = l.received_qty || 0; actual = used * l.unit_cost;
    if (used > l.qty + 1e-9) flags.push(`${used} received against ${l.qty} ordered`);
  }
  return { rental, planned: r2(planned), actual: r2(actual), used: q2(used), days_on: daysOn, bill_rate: l.billable ? roundRate(billRate) : null, billable_amount: r2(used * billRate), flags };
}

/** Purchasing money for one project, by budget category: committed (approved or issued and not yet spent) and actual.
 *  Plus the billable amount that is on no approved master work order yet. */
export async function poMoney(db: D1Database, projectId: string, today: string) {
  const rows = (await db.prepare(`SELECT l.*, po.status po_status, po.number po_number FROM po_lines l JOIN purchase_orders po ON po.id=l.po_id WHERE po.project_id=? AND po.status IN ('approved','issued','closed')`).bind(projectId).all<any>()).results;
  const billed = await billedDays(db, projectId);
  const committed = { rentals: 0, other: 0 }, actual = { rentals: 0, other: 0 }; let unbilled = 0, recoverable = 0; const flags: { po: string; text: string }[] = [];
  for (const l of rows) {
    const m = poLineMath(l, today); const cat = BUDGET_OF_PO(l.category);
    actual[cat] += m.actual;
    if (l.po_status !== 'closed') committed[cat] += Math.max(0, m.planned - m.actual);
    for (const f of m.flags) flags.push({ po: l.po_number, text: `${l.label}: ${f}` });
    if (l.billable) { recoverable += m.billable_amount; const u = unbilledOf(l, m, billed.get(l.id) ?? 0, today); unbilled += u.amount; if (u.amount > 0.5) flags.push({ po: l.po_number, text: `${l.label}: ${cad(u.amount)} billable not on an approved master work order` }); }
  }
  return { committed: { rentals: r2(committed.rentals), other: r2(committed.other) }, actual: { rentals: r2(actual.rentals), other: r2(actual.other) }, recoverable: r2(recoverable), unbilled: r2(unbilled), flags };
}
/** How many units of each PO line are on approved master work orders of the project. */
async function billedDays(db: D1Database, projectId: string) {
  const r = (await db.prepare(`SELECT ml.ref_id, SUM(ml.qty) q FROM master_ticket_lines ml JOIN master_tickets m ON m.id=ml.master_id WHERE m.project_id=? AND m.status='approved' AND ml.source LIKE '%"po"%' GROUP BY ml.ref_id`).bind(projectId).all<any>()).results;
  return new Map(r.map((x: any) => [x.ref_id as string, Number(x.q) || 0]));
}
function unbilledOf(l: any, m: ReturnType<typeof poLineMath>, billedQty: number, today: string) {
  // Units used up to yesterday (today's master work order is still being worked on) less what approved work orders carry.
  let usedToDate = m.used;
  if (m.rental && !l.returned_date && l.start_date <= today) usedToDate = Math.max(0, m.used - l.qty);
  if (!m.rental && l.received_date === today) usedToDate = Math.max(0, m.used - (l.received_qty || 0));
  const qty = Math.max(0, usedToDate - billedQty);
  return { qty, amount: r2(qty * (m.bill_rate ?? 0)) };
}

/** Billable purchase lines for one project's master work order: rentals on rent that day (day shift), other lines received
 *  that day. Returned in master.ts Line shape (without id), so the master work order carries them like any other line. */
export async function poMasterLines(db: D1Database, projectId: string, day: string, shift: 'day' | 'night') {
  const rows = (await db.prepare(`SELECT l.*, po.number po_number, po.id po_id2, po.status po_status, s.name supplier FROM po_lines l JOIN purchase_orders po ON po.id=l.po_id LEFT JOIN suppliers s ON s.id=po.supplier_id
    WHERE po.project_id=? AND po.status IN ('approved','issued','closed') AND l.billable=1`).bind(projectId).all<any>()).results;
  const out: any[] = [];
  for (const l of rows) {
    const m = poLineMath(l, day);
    const flags: string[] = [];
    if (l.category === 'rental') {
      if (shift !== 'day' || !l.start_date || l.start_date > day) continue;
      if (l.returned_date && l.returned_date < day) continue;
      if (!l.returned_date && l.end_date && day > l.end_date) flags.push(`Past its off-rent date ${l.end_date}, not returned`);
      out.push({ section: 'rentals', ref_id: l.id, label: l.label, what: 'rented in', detail: `${l.po_number}${l.supplier ? `, ${l.supplier}` : ''}, on rent from ${l.start_date}`, source: [['po', l.po_id2, l.po_number]], planned: true, qty: l.qty, uom: 'day', rate: m.bill_rate, book_rate: m.bill_rate, amount: r2(l.qty * (m.bill_rate ?? 0)), rate_editable: true, flags, manual: false });
    } else if (l.received_date === day && l.received_qty > 0) {
      out.push({ section: 'extras', ref_id: l.id, label: l.label, what: l.category, detail: `${l.po_number}${l.supplier ? `, ${l.supplier}` : ''}, received ${day}${l.bill_rate == null ? `, cost plus ${l.markup_pct}%` : ''}`, source: [['po', l.po_id2, l.po_number]], planned: true, qty: l.received_qty, uom: l.uom, rate: m.bill_rate, book_rate: m.bill_rate, amount: r2(l.received_qty * (m.bill_rate ?? 0)), rate_editable: true, flags, manual: false });
    }
  }
  return out;
}

async function getPo(t: Tenant, key: string) {
  const po = await t.db.prepare(`SELECT po.*, s.name supplier, s.email supplier_email, s.contact supplier_contact, p.number project_number, p.name project_name, d.code division_code FROM purchase_orders po LEFT JOIN suppliers s ON s.id=po.supplier_id LEFT JOIN projects p ON p.id=po.project_id LEFT JOIN divisions d ON d.id=po.division_id WHERE po.id=? OR po.number=?`).bind(key, key).first<any>();
  if (!po) throw fail('Purchase order not found', 404);
  const scope = await divisionScope(t);
  if (scope && po.division_id !== scope) throw fail('That purchase order belongs to another division.', 403);
  return po;
}
const poLines = async (t: Tenant, id: string) => (await t.db.prepare('SELECT * FROM po_lines WHERE po_id=? ORDER BY sort, id').bind(id).all<any>()).results;
async function saveTotal(t: Tenant, po: any) {
  const today = localToday(t.company.timezone);
  const total = (await poLines(t, po.id)).reduce((n, l) => n + poLineMath(l, today).planned, 0);
  await t.db.prepare('UPDATE purchase_orders SET total=?, updated_at=? WHERE id=?').bind(r2(total), nowIso(), po.id).run();
  return r2(total);
}
function readLine(b: any) {
  const category = PO_CATEGORIES.includes(b.category) ? b.category : 'other';
  const label = str(b.label, 120); if (!label) throw fail('Say what is being bought or rented.');
  const rental = category === 'rental';
  const start = DAY.test(b.start_date ?? '') ? b.start_date : '', end = DAY.test(b.end_date ?? '') ? b.end_date : '';
  if (rental && !start) throw fail('Pick the on-rent date.');
  if (rental && end && end < start) throw fail('The off-rent date is before the on-rent date.');
  const billable = b.billable ? 1 : 0;
  const bill = billable && b.bill_rate !== '' && b.bill_rate != null ? num(b.bill_rate, 0, 1000000, 0) : null;
  return { category, label, qty: num(b.qty, 0, 100000, 1), uom: rental ? 'day' : UOMS.includes(b.uom) ? b.uom : 'each', unit_cost: num(b.unit_cost, 0, 1000000, 0), billable, markup_pct: billable ? num(b.markup_pct, 0, 500, 0) : 0, bill_rate: bill, start_date: start, end_date: end, item_id: !rental && b.item_id ? str(b.item_id, 60) : null };
}
const editable = (po: any) => { if (po.status !== 'draft') throw fail(`${po.number} is ${STATUS_LABEL[po.status].toLowerCase()}. Lines change only on a draft; receive or return against it instead.`); };

// ---------------- suppliers ----------------
purchasing.get('/suppliers', async c => {
  const t = need(c, 'purchasing');
  const rows = (await t.db.prepare(`SELECT s.*, (SELECT COUNT(*) FROM purchase_orders po WHERE po.supplier_id=s.id AND po.status<>'void') pos FROM suppliers s ORDER BY s.active DESC, s.name`).all<any>()).results;
  return c.json({ suppliers: rows, kinds: SUPPLIER_KINDS });
});
purchasing.post('/suppliers', async c => {
  const t = need(c, 'purchasing.write'); const b = await c.req.json<any>();
  const name = str(b.name, 120); if (!name) throw fail('Give the supplier a name.');
  if (await t.db.prepare('SELECT 1 FROM suppliers WHERE LOWER(name)=LOWER(?)').bind(name).first()) throw fail(`${name} is already a supplier.`);
  const id = nid('sup');
  await t.db.prepare('INSERT INTO suppliers (id,name,kind,contact,phone,email,acct_id,active,created_at) VALUES (?,?,?,?,?,?,?,1,?)')
    .bind(id, name, SUPPLIER_KINDS.includes(b.kind) ? b.kind : 'supplier', str(b.contact, 120), str(b.phone, 40), str(b.email, 160), str(b.acct_id, 21), nowIso()).run();
  return c.json({ id });
});
purchasing.patch('/suppliers/:id', async c => {
  const t = need(c, 'purchasing.write'); const s = await t.db.prepare('SELECT * FROM suppliers WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!s) throw fail('Supplier not found', 404);
  const b = { ...s, ...(await c.req.json<any>()) };
  const name = str(b.name, 120); if (!name) throw fail('Give the supplier a name.');
  await keepVersion(t.db, 'suppliers', s.id, 'edit', t.actor);
  await t.db.prepare('UPDATE suppliers SET name=?,kind=?,contact=?,phone=?,email=?,acct_id=?,active=? WHERE id=?')
    .bind(name, SUPPLIER_KINDS.includes(b.kind) ? b.kind : 'supplier', str(b.contact, 120), str(b.phone, 40), str(b.email, 160), str(b.acct_id, 21), b.active ? 1 : 0, s.id).run();
  return c.json({ ok: true });
});

// ---------------- purchase orders ----------------
purchasing.get('/', async c => {
  const t = need(c, 'purchasing'); const today = localToday(t.company.timezone); const scope = await divisionScope(t);
  const where: string[] = []; const args: unknown[] = [];
  if (scope) { where.push('po.division_id=?'); args.push(scope); }
  const pj = c.req.query('project'); if (pj) { where.push('(po.project_id=? OR p.number=?)'); args.push(pj, pj); }
  const st = c.req.query('status'); if (st && STATUS_LABEL[st]) { where.push('po.status=?'); args.push(st); }
  const rows = (await t.db.prepare(`SELECT po.*, s.name supplier, p.number project_number, p.name project_name, d.code division_code FROM purchase_orders po LEFT JOIN suppliers s ON s.id=po.supplier_id LEFT JOIN projects p ON p.id=po.project_id LEFT JOIN divisions d ON d.id=po.division_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY CASE po.status WHEN 'draft' THEN 0 WHEN 'approved' THEN 1 WHEN 'issued' THEN 2 ELSE 3 END, po.needed_by, po.number`).bind(...args).all<any>()).results;
  const ids = rows.map(r => r.id);
  const lines = ids.length ? (await t.db.prepare(`SELECT * FROM po_lines WHERE po_id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<any>()).results : [];
  const out = rows.map(po => {
    const ls = lines.filter(l => l.po_id === po.id).map(l => ({ l, m: poLineMath(l, today) }));
    const actual = ls.reduce((n, x) => n + x.m.actual, 0);
    const flags = ls.flatMap(x => x.m.flags.map(f => `${x.l.label}: ${f}`));
    if (!po.supplier_id && po.status !== 'void') flags.unshift('No supplier picked');
    return { ...po, status_label: STATUS_LABEL[po.status], lines: ls.length, actual: r2(actual), committed: ['approved', 'issued'].includes(po.status) ? r2(Math.max(0, po.total - actual)) : 0, billable: ls.some(x => x.l.billable), flags };
  });
  const open = out.filter(x => ['approved', 'issued'].includes(x.status));
  return c.json({ today, purchase_orders: out, committed: r2(open.reduce((n, x) => n + x.committed, 0)), flagged: out.filter(x => x.flags.length).length, approve_over: approveOver(t), can_write: can(t.role, 'purchasing.write'), can_approve: can(t.role, 'purchasing.approve') });
});

/** Everything that needs a person: rentals out past their date, billable costs not billed, drafts waiting. For Ask too. */
purchasing.get('/flags', async c => {
  const t = need(c, 'purchasing'); const today = localToday(t.company.timezone); const scope = await divisionScope(t);
  const rows = (await t.db.prepare(`SELECT l.*, po.number po_number, po.status po_status, po.project_id, p.number project_number, s.name supplier FROM po_lines l JOIN purchase_orders po ON po.id=l.po_id LEFT JOIN projects p ON p.id=po.project_id LEFT JOIN suppliers s ON s.id=po.supplier_id
    WHERE po.status IN ('approved','issued','closed') ${scope ? 'AND po.division_id=?' : ''}`).bind(...(scope ? [scope] : [])).all<any>()).results;
  const billedBy = new Map<string, Map<string, number>>();
  const not_returned: any[] = [], unbilled: any[] = [];
  for (const l of rows) {
    const m = poLineMath(l, today);
    if (m.rental && !l.returned_date && l.end_date && today > l.end_date) not_returned.push({ po: l.po_number, project: l.project_number, supplier: l.supplier, item: l.label, off_rent_due: l.end_date, days_over: daysBetween(l.end_date, today), cost_per_day: r2(l.qty * l.unit_cost), extra_cost: r2(l.qty * l.unit_cost * daysBetween(l.end_date, today)) });
    if (l.billable && l.project_id) {
      if (!billedBy.has(l.project_id)) billedBy.set(l.project_id, await billedDays(t.db, l.project_id));
      const u = unbilledOf(l, m, billedBy.get(l.project_id)!.get(l.id) ?? 0, today);
      if (u.amount > 0.5) unbilled.push({ po: l.po_number, project: l.project_number, item: l.label, qty: q2(u.qty), uom: l.uom, amount: u.amount });
    }
  }
  const drafts = (await t.db.prepare(`SELECT po.number, po.total, po.needed_by, p.number project FROM purchase_orders po LEFT JOIN projects p ON p.id=po.project_id WHERE po.status='draft' ${scope ? 'AND po.division_id=?' : ''} ORDER BY po.needed_by`).bind(...(scope ? [scope] : [])).all<any>()).results;
  return c.json({ today, not_returned, unbilled, unbilled_total: r2(unbilled.reduce((n, x) => n + x.amount, 0)), drafts, method: 'Rentals are charged per day until returned. Billable means used up to yesterday and not on an approved master work order.' });
});

purchasing.get('/:id', async c => {
  const t = need(c, 'purchasing'); const today = localToday(t.company.timezone);
  const po = await getPo(t, c.req.param('id'));
  const ls = (await poLines(t, po.id)).map(l => ({ ...l, ...poLineMath(l, today) }));
  const mine = po.created_by === t.actor;
  const needsApproval = po.total > approveOver(t);
  const steps = {
    edit: po.status === 'draft' && can(t.role, 'purchasing.write'),
    approve: po.status === 'draft' && can(t.role, 'purchasing.approve') && !!po.supplier_id && ls.length > 0 && (!needsApproval || !mine || t.role === 'owner'),
    issue: po.status === 'approved' && can(t.role, 'purchasing.write'),
    email: po.status === 'approved' && !po.emailed_at && can(t.role, 'purchasing.approve') && !t.viewing,
    receive: ['approved', 'issued'].includes(po.status) && can(t.role, 'purchasing.receive'),
    close: ['approved', 'issued'].includes(po.status) && can(t.role, 'purchasing.write'),
    void: ['draft', 'approved', 'issued'].includes(po.status) && can(t.role, 'purchasing.approve'),
  };
  const suppliers = (await t.db.prepare('SELECT id, name, kind FROM suppliers WHERE active=1 ORDER BY name').all<any>()).results;
  return c.json({ purchase_order: { ...po, status_label: STATUS_LABEL[po.status] }, lines: ls, actual: r2(ls.reduce((n, l) => n + l.actual, 0)), recoverable: r2(ls.reduce((n, l) => n + l.billable_amount, 0)), needs_approval: needsApproval, approve_over: approveOver(t), email: ['draft', 'approved', 'issued'].includes(po.status) ? { ...emailOf(t, po, ls, c.get('user').name), can: !!c.env.ACS_KEY && !t.viewing } : null, steps, suppliers, today, categories: PO_CATEGORIES.map(k => [k, PO_CAT_LABEL[k]]) });
});

/** A draft order. Also made by the parts check (parts.ts). */
export async function createPo(t: Tenant, b: any) {
  const project = b.project_id ? await t.db.prepare('SELECT id, number, division_id FROM projects WHERE id=?').bind(b.project_id).first<any>() : null;
  if (b.project_id && !project) throw fail('Pick a project.');
  if (b.supplier_id && !(await t.db.prepare('SELECT 1 FROM suppliers WHERE id=?').bind(b.supplier_id).first())) throw fail('Pick a supplier.');
  const scope = await divisionScope(t);
  const division = scope ?? (b.division_id || project?.division_id || null);
  const n = (await t.db.prepare(`SELECT MAX(CAST(SUBSTR(number,4) AS INTEGER)) n FROM purchase_orders WHERE number LIKE 'PO-%'`).first<{ n: number }>())?.n ?? 5000;
  const id = nid('po'); const number = `PO-${n + 1}`; const now = nowIso();
  await t.db.prepare('INSERT INTO purchase_orders (id,number,supplier_id,project_id,job_id,division_id,status,needed_by,notes,total,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,0,?,?,?)')
    .bind(id, number, b.supplier_id || '', project?.id ?? null, b.job_id || null, division, 'draft', DAY.test(b.needed_by ?? '') ? b.needed_by : '', words(b.notes), t.actor, now, now).run();
  if (Array.isArray(b.lines)) { let i = 0; for (const raw of b.lines.slice(0, 100)) { const l = readLine(raw); await insertLine(t, id, l, ++i * 10); } await saveTotal(t, { id }); }
  return { id, number };
}
purchasing.post('/', async c => { const t = need(c, 'purchasing.write'); return c.json(await createPo(t, await c.req.json<any>())); });
async function insertLine(t: Tenant, poId: string, l: ReturnType<typeof readLine>, sort: number) {
  if (l.item_id && !(await t.db.prepare('SELECT 1 FROM items WHERE id=?').bind(l.item_id).first())) throw fail(`${l.label}: that part is not in your stock list.`);
  await t.db.prepare('INSERT INTO po_lines (id,po_id,category,label,qty,uom,unit_cost,billable,markup_pct,bill_rate,start_date,end_date,sort,item_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(nid('pol'), poId, l.category, l.label, l.qty, l.uom, l.unit_cost, l.billable, l.markup_pct, l.bill_rate, l.start_date, l.end_date, sort, l.item_id).run();
}
const ADDRESS = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/;
purchasing.patch('/:id', async c => {
  const t = need(c, 'purchasing.write'); const po = await getPo(t, c.req.param('id'));
  if (['closed', 'void'].includes(po.status)) throw fail(`${po.number} is ${STATUS_LABEL[po.status].toLowerCase()}.`);
  const b = await c.req.json<any>();
  if (b.supplier_id !== undefined && po.status !== 'draft' && b.supplier_id !== po.supplier_id) throw fail('The supplier changes only on a draft.');
  if (b.supplier_id && !(await t.db.prepare('SELECT 1 FROM suppliers WHERE id=?').bind(b.supplier_id).first())) throw fail('Pick a supplier.');
  await keepVersion(t.db, 'purchase_orders', po.id, 'edit', t.actor);
  if (b.email_to && !ADDRESS.test(str(b.email_to, 160))) throw fail('That email address does not look right.');
  await t.db.prepare('UPDATE purchase_orders SET supplier_id=?, needed_by=?, notes=?, email_to=?, email_note=?, updated_at=? WHERE id=?')
    .bind(b.supplier_id ?? po.supplier_id, DAY.test(b.needed_by ?? '') ? b.needed_by : po.needed_by, b.notes !== undefined ? words(b.notes) : po.notes, b.email_to !== undefined ? str(b.email_to, 160) : b.supplier_id && b.supplier_id !== po.supplier_id ? '' : po.email_to, b.email_note !== undefined ? words(b.email_note) : po.email_note, nowIso(), po.id).run();
  return c.json({ ok: true, updated_at: (await getPo(t, po.id)).updated_at });
});
purchasing.post('/:id/lines', async c => {
  const t = need(c, 'purchasing.write'); const po = await getPo(t, c.req.param('id')); editable(po);
  const n = (await t.db.prepare('SELECT COUNT(*) n FROM po_lines WHERE po_id=?').bind(po.id).first<any>())?.n ?? 0;
  if (n >= 2000) throw fail('A purchase order holds 2,000 lines at most.');
  await insertLine(t, po.id, readLine(await c.req.json<any>()), (n + 1) * 10);
  return c.json({ ok: true, total: await saveTotal(t, po) });
});
purchasing.patch('/:id/lines/:lid', async c => {
  const t = need(c, 'purchasing.write'); const po = await getPo(t, c.req.param('id')); editable(po);
  const row = await t.db.prepare('SELECT * FROM po_lines WHERE id=? AND po_id=?').bind(c.req.param('lid'), po.id).first<any>();
  if (!row) throw fail('Line not found', 404);
  const l = readLine({ ...row, ...(await c.req.json<any>()) });
  await t.db.prepare('UPDATE po_lines SET category=?,label=?,qty=?,uom=?,unit_cost=?,billable=?,markup_pct=?,bill_rate=?,start_date=?,end_date=?,item_id=? WHERE id=?')
    .bind(l.category, l.label, l.qty, l.uom, l.unit_cost, l.billable, l.markup_pct, l.bill_rate, l.start_date, l.end_date, l.item_id, row.id).run();
  return c.json({ ok: true, total: await saveTotal(t, po) });
});
purchasing.delete('/:id/lines/:lid', async c => {
  const t = need(c, 'purchasing.write'); const po = await getPo(t, c.req.param('id')); editable(po);
  await t.db.prepare('DELETE FROM po_lines WHERE id=? AND po_id=?').bind(c.req.param('lid'), po.id).run();
  return c.json({ ok: true, total: await saveTotal(t, po) });
});

async function move(t: Tenant, po: any, from: string[], to: string, set: Record<string, unknown>, title: string, body = '') {
  if (!from.includes(po.status)) throw fail(`${po.number} is ${STATUS_LABEL[po.status].toLowerCase()}.`);
  const keys = Object.keys(set);
  const r = await t.db.prepare(`UPDATE purchase_orders SET status=?, ${keys.map(k => `${k}=?, `).join('')}updated_at=? WHERE id=? AND status=?`).bind(to, ...keys.map(k => set[k]), nowIso(), po.id, po.status).run();
  if (!r.meta?.changes) throw fail('Someone changed this purchase order just now. Reload it.', 409);
  await logEvent(t.db, { kind: 'status', actor: t.actor, title, body, links: po.project_id ? [['project', po.project_id]] : [] } as any);
}
/** Approve. Over the company's limit, a second person approves (the requester can't, unless they are an owner). */
purchasing.post('/:id/approve', async c => {
  const t = need(c, 'purchasing.approve'); const po = await getPo(t, c.req.param('id'));
  if (!po.supplier_id) throw fail('Pick the supplier first.');
  const ls = await poLines(t, po.id); if (!ls.length) throw fail('Add what is being bought or rented first.');
  const b = await c.req.json<any>().catch(() => ({}));
  // What they approve is what they were looking at: an edit made meanwhile has to be seen first. Nothing is saved before this.
  if (b.was && b.was !== po.updated_at) throw fail('This purchase order changed after you opened it. Check it again.', 409);
  if (b.email) sendTo(t, po, ls);
  const total = await saveTotal(t, po);
  if (total > approveOver(t) && po.created_by === t.actor && t.role !== 'owner') throw fail(`Over ${cad(approveOver(t))}, someone other than the requester approves it.`, 403);
  await move(t, po, ['draft'], 'approved', { approved_by: t.actor, approved_at: nowIso() }, `${po.number} approved at ${cad(total)}`, po.supplier ?? '');
  return c.json({ ok: true, ...(b.email ? await emailPo(c.env, t, await getPo(t, po.id), c.get('user')) : {}) });
});

// ---------------- the email to the supplier ----------------
const money = (n: number) => cash(n);
const longDay = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
/** Exactly what goes out, shown on the order before anyone approves it. Nothing internal is in it: not the notes, the project or who approved. */
function emailOf(t: Tenant, po: any, ls: any[], from: string) {
  const rows = ls.map(l => ({ what: l.label, qty: l.category === 'rental' ? `${l.qty}, ${l.start_date}${l.end_date ? ` to ${l.end_date}` : ''}` : `${l.qty} ${l.uom}`, price: `${money(l.unit_cost)}${l.category === 'rental' ? ' a day' : ''}`, total: money(poLineMath(l, '0000-00-00').planned) }));
  const total = money(r2(ls.reduce((n, l) => n + poLineMath(l, '0000-00-00').planned, 0)));
  const opening = po.email_note || 'Please confirm this order, the price and when it will arrive.';
  return { to: po.email_to || po.supplier_email || '', subject: `Purchase order ${po.number} from ${t.company.name}`, hello: `Hello${po.supplier_contact ? ` ${po.supplier_contact}` : ''},`, opening, rows, total, needed_by: po.needed_by ? longDay(po.needed_by) : '', from: `${from}, ${t.company.name}` };
}
function sendTo(t: Tenant, po: any, ls: any[]) {
  if (t.viewing) throw fail('You are viewing as another role. Go back to your own view to send it.', 403);
  const to = emailOf(t, po, ls, '').to; if (!ADDRESS.test(to)) throw fail(`There is no email address for ${po.supplier ?? 'the supplier'}. Add one first.`);
  return to;
}
/** Sends it once. The order is claimed first, so two presses can't send two; a failed send gives the claim back. */
async function emailPo(env: Env, t: Tenant, po: any, u: User) {
  const ls = await poLines(t, po.id), to = sendTo(t, po, ls), m = emailOf(t, po, ls, u.name), before = isGst5(await companyTax(t)) ? 'GST' : 'tax', at = nowIso();
  const got = await t.db.prepare("UPDATE purchase_orders SET status='issued', issued_at=?, emailed_at=?, emailed_by=?, updated_at=? WHERE id=? AND emailed_at='' AND status='approved'").bind(at, at, t.actor, at, po.id).run();
  if (!got.meta.changes) return { emailed: false, why: `${po.number} was already sent, or changed just now.` };
  const log = (title: string, body: string) => logEvent(t.db, { kind: 'status', actor: t.actor, title, body, links: po.project_id ? [['project', po.project_id]] : [] } as any);
  const cell = 'padding:6px 8px 6px 0;vertical-align:top', right = `${cell};text-align:right;white-space:nowrap`;
  const html = shell(`Purchase order ${po.number}`, `<p style="margin:0 0 10px">${esc(m.hello)}</p><p style="white-space:pre-wrap;margin:0 0 14px">${esc(m.opening)}</p><table width="100%" style="font-size:14px;border-collapse:collapse"><tr style="color:#5D6589"><td style="${cell}">Item</td><td style="${right}">Qty</td><td style="${right}">Price</td><td style="${right}">Total</td></tr>${m.rows.map(x => `<tr style="border-top:1px solid #e3ddcf"><td style="${cell}">${esc(x.what)}</td><td style="${right}">${esc(x.qty)}</td><td style="${right}">${x.price}</td><td style="${right}">${x.total}</td></tr>`).join('')}<tr style="border-top:1px solid #e3ddcf"><td colspan="3" style="${cell}"><b>Total before ${before}</b></td><td style="${right}"><b>${m.total}</b></td></tr></table>${m.needed_by ? `<p style="margin:14px 0 0">Needed by <b>${m.needed_by}</b>.</p>` : ''}<p style="margin:14px 0 0">Please put ${po.number} on the invoice.</p><p style="margin:14px 0 0">${esc(m.from)}</p>`);
  const text = [m.hello, '', m.opening, '', ...m.rows.map(x => `${x.what}: ${x.qty} at ${x.price} = ${x.total}`), `Total before ${before}: ${m.total}`, ...(m.needed_by ? ['', `Needed by ${m.needed_by}.`] : []), '', `Please put ${po.number} on the invoice.`, '', m.from].join('\n');
  // A made-up address (demos, tests) is never mailed. The order still moves on, and says so.
  if (!realInbox(to)) {
    await t.db.prepare("UPDATE purchase_orders SET emailed_at='', emailed_by='' WHERE id=? AND emailed_at=?").bind(po.id, at).run();
    await log(`${po.number} issued to ${po.supplier}`, `${to} is a made-up address, so no email left ${PRODUCT}`);
    return { emailed: false, issued: true, why: `${to} is a made-up address, so no email left ${PRODUCT}.` };
  }
  try { await sendEmail(env, [to], m.subject, html, text, realInbox(u.email) ? u.email : undefined); }
  catch (e) {
    await t.db.prepare("UPDATE purchase_orders SET status='approved', issued_at='', emailed_at='', emailed_by='', updated_at=? WHERE id=? AND status='issued' AND emailed_at=?").bind(nowIso(), po.id, at).run();
    console.error(`po email ${po.number}: ${(e as Error).message.slice(0, 200)}`);
    return { emailed: false, why: (e as any).status === 403 ? (e as Error).message : 'The email did not go out. The order is approved: try Email it again, or send it yourself.' };
  }
  await log(`${po.number} emailed to ${po.supplier}`, to);
  return { emailed: true, issued: true, to };
}
purchasing.post('/:id/email', async c => {
  const t = need(c, 'purchasing.approve'); const po = await getPo(t, c.req.param('id')); if (po.status !== 'approved') throw fail(`${po.number} is ${STATUS_LABEL[po.status].toLowerCase()}. Only an approved order is emailed.`);
  return c.json({ ok: true, ...await emailPo(c.env, t, po, c.get('user')) });
});
/** Mark it issued, for an order a person sent to the supplier themselves. */
purchasing.post('/:id/issue', async c => {
  const t = need(c, 'purchasing.write'); const po = await getPo(t, c.req.param('id'));
  await move(t, po, ['approved'], 'issued', { issued_at: nowIso() }, `${po.number} issued to ${po.supplier ?? 'the supplier'}`);
  return c.json({ ok: true });
});
purchasing.post('/:id/close', async c => {
  const t = need(c, 'purchasing.write'); const po = await getPo(t, c.req.param('id'));
  const today = localToday(t.company.timezone);
  const out = (await poLines(t, po.id)).filter(l => l.category === 'rental' && !l.returned_date && l.start_date && l.start_date <= today);
  if (out.length) throw fail(`${out.map(l => l.label).join(', ')} ${out.length === 1 ? 'is' : 'are'} still on rent. Mark ${out.length === 1 ? 'it' : 'them'} returned first.`);
  await move(t, po, ['approved', 'issued'], 'closed', { closed_at: nowIso() }, `${po.number} closed`);
  return c.json({ ok: true });
});
purchasing.post('/:id/void', async c => {
  const t = need(c, 'purchasing.approve'); const po = await getPo(t, c.req.param('id'));
  const reason = str((await c.req.json<any>().catch(() => ({}))).reason, 300); if (!reason) throw fail('Say why it is void.');
  const used = (await poLines(t, po.id)).some(l => l.received_qty > 0 || (l.category === 'rental' && l.start_date && l.start_date <= localToday(t.company.timezone) && po.status !== 'draft'));
  if (used) throw fail('Something on it was already received or on rent. Close it instead, so the cost stays on the project.');
  await move(t, po, ['draft', 'approved', 'issued'], 'void', {}, `${po.number} void`, reason);
  return c.json({ ok: true });
});
/** Receive or record use against a line (not rentals). Adds to what was received; the receiving person and day are kept. */
purchasing.post('/:id/lines/:lid/receive', async c => {
  const t = need(c, 'purchasing.receive'); const po = await getPo(t, c.req.param('id'));
  if (!['approved', 'issued'].includes(po.status)) throw fail(`${po.number} is ${STATUS_LABEL[po.status].toLowerCase()}. Receive against an approved or issued order.`);
  const l = await t.db.prepare('SELECT * FROM po_lines WHERE id=? AND po_id=?').bind(c.req.param('lid'), po.id).first<any>();
  if (!l) throw fail('Line not found', 404);
  if (l.category === 'rental') throw fail('A rental is charged by the day. Mark it returned when it goes back.');
  const b = await c.req.json<any>(); const qty = num(b.qty, -100000, 100000, 0);
  if (!qty) throw fail('Type how many were received or used.');
  const day = DAY.test(b.date ?? '') ? b.date : localToday(t.company.timezone);
  const total = q2((l.received_qty || 0) + qty); if (total < 0) throw fail('That takes the received amount below zero.');
  await keepVersion(t.db, 'po_lines', l.id, 'edit', t.actor, `Received ${qty} ${l.uom}`);
  await t.db.prepare('UPDATE po_lines SET received_qty=?, received_date=? WHERE id=?').bind(total, day, l.id).run();
  // A part we stock goes onto the shelf with it: its usual place, else where most of it is, else the first place there is.
  let shelf = '';
  if (l.item_id) {
    const p = await t.db.prepare("SELECT COALESCE((SELECT bin_id FROM items WHERE id=?), (SELECT s.place_id FROM stock s JOIN assets a ON a.id=s.place_id WHERE s.item_id=? ORDER BY s.qty DESC LIMIT 1), (SELECT id FROM assets WHERE kind IN ('location','bin') AND status<>'retired' ORDER BY kind DESC, name LIMIT 1)) id").bind(l.item_id, l.item_id).first<any>();
    if (p?.id) {
      await addStock(t.db, l.item_id, p.id, qty); shelf = (await t.db.prepare('SELECT name FROM assets WHERE id=?').bind(p.id).first<any>())?.name ?? '';
      await t.db.prepare("INSERT INTO stock_moves (id,item_id,from_place,to_place,qty,person_id,kind,actor,note,at) VALUES (?,?,NULL,?,?,?,'receive',?,?,?)").bind(nid('sm'), l.item_id, p.id, qty, t.personId, t.actor, po.number, nowIso()).run();
    }
  }
  await logEvent(t.db, { kind: 'note', actor: t.actor, title: `${po.number}: ${qty} ${l.uom} ${l.label} received`, body: `${total} of ${l.qty} so far`, links: po.project_id ? [['project', po.project_id]] : [] } as any);
  return c.json({ ok: true, received_qty: total, over: total > l.qty, shelf });
});
/** A rental goes back to the supplier (or the return is taken back with date ''). */
purchasing.post('/:id/lines/:lid/return', async c => {
  const t = need(c, 'purchasing.receive'); const po = await getPo(t, c.req.param('id'));
  if (!['approved', 'issued', 'closed'].includes(po.status)) throw fail(`${po.number} is ${STATUS_LABEL[po.status].toLowerCase()}.`);
  const l = await t.db.prepare('SELECT * FROM po_lines WHERE id=? AND po_id=?').bind(c.req.param('lid'), po.id).first<any>();
  if (!l || l.category !== 'rental') throw fail('Rental line not found', 404);
  const b = await c.req.json<any>();
  const day = b.date === '' ? '' : DAY.test(b.date ?? '') ? b.date : localToday(t.company.timezone);
  if (day && day < l.start_date) throw fail('The return date is before it went on rent.');
  if (po.status === 'closed' && !day) throw fail(`${po.number} is closed.`);
  await keepVersion(t.db, 'po_lines', l.id, 'edit', t.actor, day ? `Returned ${day}` : 'Return taken back');
  await t.db.prepare('UPDATE po_lines SET returned_date=? WHERE id=?').bind(day, l.id).run();
  await logEvent(t.db, { kind: 'note', actor: t.actor, title: day ? `${po.number}: ${l.label} off rent ${day}` : `${po.number}: ${l.label} return taken back`, body: '', links: po.project_id ? [['project', po.project_id]] : [] } as any);
  return c.json({ ok: true });
});
