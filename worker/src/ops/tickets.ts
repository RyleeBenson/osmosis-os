// The billing loop: price book → work order (phone, works offline) → customer approval (signature on site,
// emailed link, or the portal) → office review with automatic checks → invoice → export to accounting.
import { decimals, flat, roundRate, roundTo, sym, big, amountsIn, cur } from './currency';
import { kindOf } from './words';
import { Hono, type Context } from 'hono';
import { keepVersion } from './versions';
import type { Env, User } from '../env';
import { need, openCompany, type Tenant, isCrew } from './tenant';
import { logEvent } from './timeline';
import { depositCredits, checkDepositMove, extraOf } from './deposits';
import { km } from './suggest';
import { localToday } from './sample';
import { ENERGY_PRICES } from '../energy/starters';
import { SVC_DISPUTE, SVC_PRICES, SVC_SIGNERS } from './sample-service';
import { sendEmail, esc, shell } from '../email';
import { pushToUser } from '../push';
import { publicOrigin } from './calendar';
import { typed, words } from '../asktext';
import { GST5, includingTax, sameTax, taxLabel, taxOf, taxOn, type CompanyTax, type Tax } from './tax';
import { companyTax } from './companytax';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
const T = (c: Context<Ctx>) => c.get('tenant');
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
const nowIso = () => new Date().toISOString();
const str = typed;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const money = (n: number) => roundTo(n);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const $money = (n: number) => `${sym()}${roundRate(n).toFixed(Math.max(2, decimals()))}`;   // a rate
const KINDS = ['equipment', 'labour', 'mileage', 'standby', 'material', 'fee'];
const UOMS = ['hr', 'day', 'km', 'each', 'm3', 'L', 'bbl'];
export const STATUS_LABEL: Record<string, string> = { draft: 'Draft', submitted: 'Waiting on customer', signed: 'Customer approved', approved: 'Ready to invoice', disputed: 'Disputed', invoiced: 'Invoiced', void: 'Void' };
const EDITABLE = ['draft', 'submitted', 'disputed'];
const hoursBetween = (a: string, b: string) => a && b ? Math.max(0, (Date.parse(b + ':00Z') - Date.parse(a + ':00Z')) / 3600_000) : 0;
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10);

// ---------------- price book ----------------
/** Load the standard list into an empty price book. Only sample data does this on its own; a real company chooses to
 *  (Price book, "Start from the standard list") and then changes the rates to its own. Rates are never invented silently. */
export async function ensurePriceBook(db: D1Database, sample = false, list = SVC_PRICES) {
  const n = (await db.prepare(`SELECT COUNT(*) n FROM price_items WHERE customer_id=''`).first<{ n: number }>())?.n ?? 0;
  if (n > 0) return;
  const now = nowIso();
  await db.batch(list.map(([code, label, kind, ut, uom, rate]) => db.prepare('INSERT INTO price_items (id,customer_id,code,label,kind,unit_type,uom,rate,active,sample,created_at) VALUES (?,?,?,?,?,?,?,?,1,?,?)').bind(nid('pi'), '', code, label, kind, ut, uom, rate, sample ? 1 : 0, now)));
}
/** The rates that apply to one customer: their own rows win over the standard rows with the same code. */
/** The rates a customer pays on a day: their own rate for a code over the standard one, and each item's dated rate
 *  change (price_rates, migration 0050) in force that day. With no day, today. Saved work order lines keep the rate they
 *  were written with; this decides what a new line starts at. */
export async function priceList(db: D1Database, customerId: string, day?: string) {
  const rows = (await db.prepare(`SELECT * FROM price_items WHERE active=1 AND (customer_id='' OR customer_id=?) ORDER BY kind, code`).bind(customerId).all<any>()).results;
  const out = new Map<string, any>();
  for (const r of rows) if (!out.has(r.code) || r.customer_id) out.set(r.code, { ...r, special: !!r.customer_id });
  const list = [...out.values()];
  await applyDated(db, list, day && DAY.test(day) ? day : new Date().toISOString().slice(0, 10));
  return list.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.label.localeCompare(b.label));
}
/** Put each item's rate for the day on it: rate becomes the dated rate in force (if any), base_rate keeps the item's
 *  own, rate_from says since when. */
async function applyDated(db: D1Database, items: any[], day: string) {
  if (!items.length) return;
  const ids = items.map(i => i.id);
  const dated = (await db.prepare(`SELECT price_item_id, rate, effective_from FROM price_rates WHERE effective_from<=? AND price_item_id IN (${ids.map(() => '?').join(',')}) ORDER BY effective_from`).bind(day, ...ids).all<any>()).results;
  const now = new Map<string, any>(); for (const d of dated) now.set(d.price_item_id, d);
  for (const i of items) { i.base_rate = i.rate; const d = now.get(i.id); if (d) { i.rate = d.rate; i.rate_from = d.effective_from; } }
}

export const prices = new Hono<Ctx>();
prices.get('/', async c => {
  const t = need(c, 'ops.read');
  const cust = c.req.query('customer') ?? '';
  const [items, customers] = await Promise.all([
    t.db.prepare(`SELECT p.*, c.name customer FROM price_items p LEFT JOIN customers c ON c.id=p.customer_id WHERE p.active=1 ${cust ? 'AND p.customer_id IN (\'\', ?)' : ''} ORDER BY p.customer_id<>'' , c.name, p.kind, p.code`).bind(...(cust ? [cust] : [])).all<any>().then(r => r.results),
    t.db.prepare('SELECT id,name FROM customers ORDER BY name').all<any>().then(r => r.results),
  ]);
  const today = localToday(t.company.timezone);
  await applyDated(t.db, items, today);
  const ids = items.map((i: any) => i.id);
  const dated = ids.length ? (await t.db.prepare(`SELECT id, price_item_id, rate, effective_from, note, created_by, created_at FROM price_rates WHERE price_item_id IN (${ids.map(() => '?').join(',')}) ORDER BY effective_from`).bind(...ids).all<any>()).results : [];
  return c.json({ items: items.map((i: any) => ({ ...i, dated: dated.filter(d => d.price_item_id === i.id).map(d => ({ ...d, past: d.effective_from <= today })) })), customers, kinds: KINDS, uoms: UOMS, today });
});
prices.post('/standard', async c => {
  const t = need(c, 'billing');
  const n = (await t.db.prepare(`SELECT COUNT(*) n FROM price_items WHERE customer_id=''`).first<{ n: number }>())?.n ?? 0;
  if (Number(n) > 0) throw new Error('Your price book already has items. Add or change them one at a time.');
  // Oilfield rates only for a company that picked oilfield (product call, 2026-12-19); not said gets no standard list.
  const ind = kindOf(t.settings as any);
  if (!['oilfield', 'service'].includes(ind)) throw new Error('There is no standard list for your kind of work. Add your own items instead.');
  const list = ind === 'service' ? SVC_PRICES : ENERGY_PRICES;
  await ensurePriceBook(t.db, false, list);
  return c.json({ added: list.length });
});
prices.post('/', async c => {
  const t = need(c, 'billing'); const b = await c.req.json<any>();
  const code = str(b.code, 24).toUpperCase().replace(/[^A-Z0-9-]/g, ''); const label = str(b.label, 80);
  if (!code || !label) throw new Error('Give the item a code and a name.');
  const rate = roundRate(num(b.rate)); if (rate < 0) throw new Error('Rates can’t be negative.');
  const kind = KINDS.includes(b.kind) ? b.kind : 'equipment', uom = UOMS.includes(b.uom) ? b.uom : 'hr';
  const cust = str(b.customer_id, 40);
  if (b.id) {
    const old = await t.db.prepare('SELECT * FROM price_items WHERE id=?').bind(b.id).first<any>(); if (!old) throw new Error('Not found');
    const inForce = await t.db.prepare('SELECT effective_from FROM price_rates WHERE price_item_id=? AND effective_from<=? ORDER BY effective_from DESC LIMIT 1').bind(b.id, localToday(t.company.timezone)).first<any>();
    if (inForce && rate !== roundRate(old.rate)) throw new Error(`This rate changed on ${inForce.effective_from}. Add a dated rate instead, so work orders before and after keep the right rate.`);
    if (code !== old.code && await t.db.prepare('SELECT 1 x FROM price_items WHERE active=1 AND customer_id=? AND code=? AND id<>?').bind(old.customer_id ?? '', code, b.id).first()) throw new Error(`${code} already has a ${old.customer_id ? 'rate for this customer' : 'standard rate'}. Edit that one.`);
    // Every edit keeps the earlier version: the rate as it was goes to history before it changes.
    const was: string[] = [];
    if (code !== old.code) was.push(`Code ${old.code} to ${code}`);
    if (label !== old.label) was.push(`Name ${old.label} to ${label}`);
    if (rate !== roundRate(old.rate)) was.push(`Rate ${$money(old.rate)} to ${$money(rate)}`);
    if (kind !== old.kind || uom !== old.uom || str(b.unit_type, 30) !== (old.unit_type ?? '')) was.push('Type or unit changed');
    if (!was.length) return c.json({ id: b.id, unchanged: true });
    await keepVersion(t.db, 'price_items', b.id, 'edit', t.actor, was.join('; '));
    await t.db.prepare('UPDATE price_items SET code=?,label=?,kind=?,unit_type=?,uom=?,rate=? WHERE id=?').bind(code, label, kind, str(b.unit_type, 30), uom, rate, b.id).run();
    return c.json({ id: b.id });
  }
  const dup = await t.db.prepare('SELECT id FROM price_items WHERE active=1 AND customer_id=? AND code=?').bind(cust, code).first<any>();
  if (dup) throw new Error(`${code} already has a ${cust ? 'rate for this customer' : 'standard rate'}. Edit that one.`);
  const id = nid('pi');
  await t.db.prepare('INSERT INTO price_items (id,customer_id,code,label,kind,unit_type,uom,rate,active,sample,created_at) VALUES (?,?,?,?,?,?,?,?,1,0,?)').bind(id, cust, code, label, kind, str(b.unit_type, 30), uom, rate, nowIso()).run();
  return c.json({ id });
});
/** A rate change from a date: new work orders dated that day or later start at it, earlier ones keep the old rate.
 *  Rate changes are kept; one not yet in force can be taken back. */
prices.post('/:id/rates', async c => {
  const t = need(c, 'billing'); const b = await c.req.json<any>();
  const item = await t.db.prepare('SELECT * FROM price_items WHERE id=? AND active=1').bind(c.req.param('id')).first<any>(); if (!item) throw new Error('Price item not found');
  const from = str(b.effective_from, 10); if (!DAY.test(from)) throw new Error('Pick the date the new rate starts.');
  const rate = roundRate(num(b.rate)); if (!(rate >= 0) || rate > big(1_000_000)) throw new Error('Check the rate.');
  if (await t.db.prepare('SELECT 1 FROM price_rates WHERE price_item_id=? AND effective_from=?').bind(item.id, from).first()) throw new Error(`${item.code} already has a rate from ${from}. Take that one back first.`);
  const note = words(b.note);
  await t.db.prepare('INSERT INTO price_rates (id,price_item_id,rate,effective_from,note,created_by,created_at) VALUES (?,?,?,?,?,?,?)').bind(nid('prr'), item.id, rate, from, note, t.actor, nowIso()).run();
  const cust = item.customer_id ? (await t.db.prepare('SELECT name FROM customers WHERE id=?').bind(item.customer_id).first<any>())?.name : '';
  await logEvent(t.db, { kind: 'status', actor: t.actor, title: `${item.code} rate ${$money(rate)}/${item.uom} from ${from}${cust ? ` for ${cust}` : ''}`, body: note || `Was ${$money(item.rate)} as the base rate.`, links: item.customer_id ? [['customer', item.customer_id]] : [] } as any);
  return c.json({ ok: true });
});
prices.delete('/:id/rates/:rid', async c => {
  const t = need(c, 'billing');
  const r = await t.db.prepare('SELECT r.*, p.code FROM price_rates r JOIN price_items p ON p.id=r.price_item_id WHERE r.id=? AND r.price_item_id=?').bind(c.req.param('rid'), c.req.param('id')).first<any>(); if (!r) throw new Error('Rate change not found');
  if (r.effective_from <= localToday(t.company.timezone)) throw new Error('That rate is already in force and work orders may use it. Add a new dated rate instead.');
  await t.db.prepare('DELETE FROM price_rates WHERE id=?').bind(r.id).run();
  await logEvent(t.db, { kind: 'status', actor: t.actor, title: `${r.code} rate change from ${r.effective_from} taken back`, body: `It would have been ${$money(r.rate)}.`, links: [] } as any);
  return c.json({ ok: true });
});
prices.delete('/:id', async c => { const t = need(c, 'billing'); await keepVersion(t.db, 'price_items', c.req.param('id'), 'remove', t.actor, 'Rate turned off'); await t.db.prepare('UPDATE price_items SET active=0 WHERE id=?').bind(c.req.param('id')).run(); return c.json({ ok: true }); });

// ---------------- helpers ----------------
async function nextNumber(db: D1Database, table: 'field_tickets' | 'invoices', prefix: string, start: number) {
  const r = await db.prepare(`SELECT MAX(CAST(SUBSTR(number,${prefix.length + 1}) AS INTEGER)) n FROM ${table} WHERE number LIKE '${prefix}%'`).first<{ n: number }>();
  return `${prefix}${(r?.n ?? start) + 1}`;
}
export async function log(db: D1Database, ticketId: string, actor: string, action: string, detail = '') {
  await db.prepare('INSERT INTO ticket_log (ticket_id,at,actor,action,detail) VALUES (?,?,?,?,?)').bind(ticketId, nowIso(), actor, action, detail.slice(0, 1000)).run();
}
async function retotal(db: D1Database, id: string) {
  const s = (await db.prepare('SELECT COALESCE(SUM(amount),0) s FROM ticket_lines WHERE ticket_id=?').bind(id).first<{ s: number }>())?.s ?? 0;
  const row = await db.prepare('SELECT tax_name, tax_rate FROM field_tickets WHERE id=?').bind(id).first<any>();
  const sub = money(s), gst = taxOn(sub, taxOf(row ?? {}));   // the tax this ticket was made with
  await db.prepare('UPDATE field_tickets SET subtotal=?, gst=?, total=?, updated_at=? WHERE id=?').bind(sub, gst, money(sub + gst), nowIso(), id).run();
}
/** Is this person on the team of the work order's booking (or job)? Office roles always are. */
/** A team member's own work orders, matched by person id, never by display name (every demo staff login is called
 *  "Field staff", so a name match showed one team every team's work orders; studio, 2026-12-13). Theirs means: they are
 *  on the work order's staff list, or on the team of the booking it was written from, or, for a work order with no booking,
 *  booked on that job with that vehicle. The list, the counts and every single-ticket route use this same rule. */
const onCrewJson = (crew: unknown, pid: string) => { try { const a = typeof crew === 'string' ? JSON.parse(crew || '[]') : crew; return Array.isArray(a) && a.some((x: any) => x?.person_id === pid); } catch { return false; } };
export function crewTicketFilter(t: Tenant, a = 't'): [string, unknown[]] {
  const p = t.personId ?? '~none~';
  return [`(${a}.crew LIKE ? OR ${a}.crew LIKE ? OR ${a}.booking_id IN (SELECT booking_id FROM crew WHERE person_id=?)
    OR (${a}.booking_id IS NULL AND EXISTS (SELECT 1 FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE cr.person_id=? AND b.job_id=${a}.job_id AND (${a}.unit_id IS NULL OR b.unit_id=${a}.unit_id))))`,
    [`%"person_id":"${p}"%`, `%"person_id": "${p}"%`, p, p]];
}
async function mayTouch(t: Tenant, tk: any) {
  if (['owner', 'dispatcher', 'office'].includes(t.role)) return true;
  if (!isCrew(t.role) || !t.personId) return false;
  if (onCrewJson(tk.crew, t.personId)) return true;
  if (tk.booking_id) return !!(await t.db.prepare('SELECT 1 FROM crew WHERE booking_id=? AND person_id=?').bind(tk.booking_id, t.personId).first());
  if (!tk.job_id) return false;
  return !!(await t.db.prepare('SELECT 1 FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE b.job_id=? AND cr.person_id=? AND (? IS NULL OR b.unit_id=?)').bind(tk.job_id, t.personId, tk.unit_id ?? null, tk.unit_id ?? null).first());
}
/** For other screens (team chat, attach): may this person see this work order? */
export async function mayTouchTicket(t: Tenant, id: string) {
  const tk = await t.db.prepare('SELECT crew, booking_id, job_id, unit_id FROM field_tickets WHERE id=?').bind(id).first<any>();
  return !!tk && mayTouch(t, tk);
}

/** A work order pre-filled from a booking: hours from the board, the vehicle's rate, each extra team member, round-trip km. */
export async function draftFromBooking(db: D1Database, bookingId: string) {
  const b = await db.prepare(`SELECT b.*, j.number, j.title, j.scope, j.po, j.customer_id, j.site_id, u.unit_no, u.type, u.yard_id, s.lat, s.lon, s.name site_name, s.lsd, y.lat ylat, y.lon ylon, c.name customer
    FROM bookings b JOIN jobs j ON j.id=b.job_id JOIN units u ON u.id=b.unit_id JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=j.site_id LEFT JOIN yards y ON y.id=u.yard_id WHERE b.id=?`).bind(bookingId).first<any>();
  if (!b) throw new Error('That booking isn’t on a job.');
  const crew = (await db.prepare('SELECT cr.person_id, cr.role, p.name FROM crew cr JOIN people p ON p.id=cr.person_id WHERE cr.booking_id=? ORDER BY cr.role').bind(bookingId).all<any>()).results;
  const list = await priceList(db, b.customer_id, String(b.start_at ?? '').slice(0, 10));
  const hrs = Math.round(hoursBetween(b.start_at, b.end_at) * 4) / 4;
  const lines: any[] = [];
  const add = (p: any, qty: number, label?: string) => p && lines.push({ price_item_id: p.id, code: p.code, label: label ?? p.label, kind: p.kind, uom: p.uom, qty, rate: p.rate, book_rate: p.rate, amount: money(qty * p.rate) });
  const eq = list.find(p => p.kind === 'equipment' && p.unit_type === b.type);
  add(eq, eq?.uom === 'day' ? 1 : hrs, eq ? `${eq.label} ${b.unit_no}` : undefined);
  const helper = list.find(x => x.code === 'SWAMPER') ?? list.find(x => x.code === 'TECH2');   // a service price book bills a second technician
  for (const p of crew.filter(x => x.role !== 'operator')) add(p.role === 'supervisor' ? list.find(x => x.code === 'SUPER') : helper, hrs, `${p.role === 'supervisor' ? 'Supervisor' : helper?.code === 'TECH2' ? 'Second technician' : 'Helper'}: ${p.name}`);
  const dist = b.lat != null && b.ylat != null ? Math.round(km({ lat: b.ylat, lon: b.ylon }, { lat: b.lat, lon: b.lon }) * 1.25 * 2) : 0;   // road ≈ 1.25 × straight line
  if (dist > 0) add(list.find(x => x.code === 'KM'), dist);
  if (crew.length) add(list.find(x => x.code === 'H2S'), crew.length, `Personal H2S monitor × ${crew.length}`);
  if (/calibrat|certif/i.test(String(b.title ?? ''))) add(list.find(x => x.code === 'CERT'), 1);
  return {
    booking_id: b.id, job_id: b.job_id, customer_id: b.customer_id, customer: b.customer, site_id: b.site_id, unit_id: b.unit_id, unit_no: b.unit_no,
    work_date: b.start_at.slice(0, 10), start_at: b.start_at, end_at: b.end_at, km: dist, po: b.po ?? '', afe: '', cost_code: '',
    description: [b.title, b.scope].filter(Boolean).join('. ').slice(0, 1200), number: b.number, site: `${b.lsd ?? ''} ${b.site_name ?? ''}`.trim(),
    crew: crew.map(x => ({ person_id: x.person_id, name: x.name, role: x.role })), lines, prices: list,
  };
}

export async function insertTicket(t: Tenant, d: any, clientId: string | null = null) {
  const db = t.db; const now = nowIso(), tax: Tax = d.tax ?? await companyTax(t);
  for (let tries = 0; tries < 4; tries++) {
    const id = nid('ft'); const number = await nextNumber(db, 'field_tickets', 'FT-', 10000);
    try {
      await db.prepare(`INSERT INTO field_tickets (id,number,client_id,job_id,booking_id,customer_id,site_id,unit_id,work_date,start_at,end_at,km,crew,po,afe,cost_code,description,status,created_by,created_at,updated_at,tax_name,tax_rate) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'draft',?,?,?,?,?)`)
        .bind(id, number, clientId, d.job_id ?? null, d.booking_id ?? null, d.customer_id, d.site_id ?? null, d.unit_id ?? null, d.work_date, d.start_at ?? '', d.end_at ?? '', num(d.km), JSON.stringify(d.crew ?? []), str(d.po, 60), str(d.afe, 60), str(d.cost_code, 60), str(d.description, 2000), t.actor, now, now, tax.name, tax.rate).run();
      await writeLines(db, id, d.lines ?? []);
      await log(db, id, t.actor, 'created', d.booking_id ? 'Filled in from the board' : 'Started by hand');
      if (d.job_id) await logEvent(db, { kind: 'ticket_draft', actor: t.actor, title: `Work order ${number} started`, links: [['job', d.job_id], ['customer', d.customer_id], ['unit', d.unit_id], ['person', t.personId]] });
      return { id, number };
    } catch (e: any) { if (!/unique|duplicate/i.test(e.message)) throw e; if (clientId) { const ex = await db.prepare('SELECT id, number FROM field_tickets WHERE client_id=?').bind(clientId).first<any>(); if (ex) return ex; } }
  }
  throw new Error('Couldn’t number the work order. Try again.');
}
async function writeLines(db: D1Database, id: string, lines: any[]) {
  const st = [db.prepare('DELETE FROM ticket_lines WHERE ticket_id=?').bind(id)];
  lines.slice(0, 60).forEach((l, i) => {
    const qty = Math.round(num(l.qty) * 100) / 100, rate = roundRate(num(l.rate));
    if (!str(l.label)) return;
    st.push(db.prepare('INSERT INTO ticket_lines (id,ticket_id,price_item_id,code,label,kind,uom,qty,rate,amount,book_rate,sort) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(nid('tl'), id, l.price_item_id ?? null, str(l.code, 24), str(l.label, 120), KINDS.includes(l.kind) ? l.kind : 'equipment', UOMS.includes(l.uom) ? l.uom : 'hr', qty, rate, money(qty * rate), l.book_rate == null ? null : num(l.book_rate), i));
  });
  await db.batch(st);
  await retotal(db, id);
}
// Put back an older version of a work order, lines included (owner, office). The work order as it is now is kept first.
// Same rules as an edit: an invoiced or void work order can't change, and a change after the customer approved clears it.
export async function restoreTicketVersion(t: Tenant, v: any) {
  const tk = await full(t.db, v.row_id); if (!tk) throw Object.assign(new Error('That work order is gone.'), { status: 404 });
  if (!EDITABLE.includes(tk.status) && !['signed', 'approved'].includes(tk.status)) throw new Error(`This work order is ${STATUS_LABEL[tk.status].toLowerCase()} and can’t be changed.${tk.status === 'invoiced' ? ' Restore or edit the invoice instead, or void it first.' : ''}`);
  const d = v.data;
  await keepVersion(t.db, 'field_tickets', tk.id, 'edit', t.actor, 'Before restoring an older version', { lines: tk.lines });
  await t.db.prepare('UPDATE field_tickets SET po=?, afe=?, cost_code=?, description=?, start_at=?, end_at=?, km=?, updated_at=? WHERE id=?')
    .bind(d.po ?? tk.po, d.afe ?? tk.afe, d.cost_code ?? tk.cost_code, d.description ?? tk.description, d.start_at ?? tk.start_at, d.end_at ?? tk.end_at, d.km ?? tk.km, nowIso(), tk.id).run();
  if (Array.isArray(v.extra?.lines)) await writeLines(t.db, tk.id, v.extra.lines);
  await log(t.db, tk.id, t.actor, 'restored an older version', `The version from ${String(v.at).slice(0, 16).replace('T', ' ')} UTC. The one it replaced is kept.`);
  if (['signed', 'approved'].includes(tk.status)) {
    await t.db.prepare(`UPDATE field_tickets SET status='draft', signed_name='', signature='', signed_at='', signed_via='', approved_by='', approved_at='' WHERE id=?`).bind(tk.id).run();
    await log(t.db, tk.id, t.actor, 'approval cleared', 'The work order changed after the customer approved it, so it needs approving again.');
  }
  return { name: tk.number };
}

// Put back an older version of an invoice's dates, PO, reference and notes (owner, office). Status and amounts are never
// changed from history: amounts come from the work orders. The invoice as it is now is kept first, with its work orders and
// lines, so for a sent invoice what the customer received stays in its history as it was sent.
export async function restoreInvoiceVersion(t: Tenant, v: any) {
  const i = await t.db.prepare('SELECT * FROM invoices WHERE id=?').bind(v.row_id).first<any>(); if (!i) throw Object.assign(new Error('That invoice is gone.'), { status: 404 });
  if (i.status === 'void') throw new Error('This invoice is void.');
  const sets: string[] = []; const vals: unknown[] = []; const changes: string[] = [];
  for (const k of ['issue_date', 'due_date', 'po', 'afe', 'notes']) if (k in v.data && String(v.data[k] ?? '') !== String(i[k] ?? '')) { sets.push(`${k}=?`); vals.push(v.data[k] ?? ''); changes.push(k === 'notes' ? 'Notes' : `${k.replace('_', ' ')}: ${i[k] || '(blank)'} to ${v.data[k] || '(blank)'}`); }
  if (!sets.length) throw new Error('Nothing to put back: the dates, PO, reference and notes already match that version. Status and amounts are not changed from history.');
  const tks = (await t.db.prepare('SELECT id, number, work_date, subtotal FROM field_tickets WHERE invoice_id=?').bind(i.id).all<any>()).results;
  const lines = tks.length ? (await t.db.prepare(`SELECT ticket_id, label, qty, uom, rate, amount FROM ticket_lines WHERE ticket_id IN (${tks.map(() => '?').join(',')}) ORDER BY sort`).bind(...tks.map(x => x.id)).all<any>()).results : [];
  await keepVersion(t.db, 'invoices', i.id, 'edit', t.actor, 'Before restoring an older version', { sent: i.status !== 'draft', tickets: tks.map(x => ({ ...x, lines: lines.filter(l => l.ticket_id === x.id) })) });
  await t.db.prepare(`UPDATE invoices SET ${sets.join(',')}, updated_at=? WHERE id=?`).bind(...vals, nowIso(), i.id).run();
  await logEvent(t.db, { kind: 'invoice', actor: t.actor, title: `Invoice ${i.number} put back to an older version${i.status !== 'draft' ? ' after sending' : ''}`, body: `${changes.join('\n')}${i.status !== 'draft' ? '\nWhat the customer was sent stays in its history.' : ''}`, links: [['customer', i.customer_id]] });
  return { name: i.number, logged: true };
}

const lineSummary = (ls: any[]) => ls.map(l => `${l.qty} ${l.uom} ${l.label} @ ${sym()}${l.rate}`).join('; ');

/** What the office should look at before approving. Computed on read so it always reflects the current board. */
async function checks(db: D1Database, tk: any, lines: any[]) {
  const out: { level: 'warn' | 'block'; msg: string }[] = [];
  if (!lines.length) out.push({ level: 'block', msg: 'No line items.' });
  if (tk.booking_id) {
    const b = await db.prepare('SELECT start_at, end_at FROM bookings WHERE id=?').bind(tk.booking_id).first<any>();
    const eq = lines.find(l => l.kind === 'equipment' && l.uom === 'hr');
    if (b && eq) { const booked = hoursBetween(b.start_at, b.end_at); if (Math.abs(eq.qty - booked) > 0.5) out.push({ level: 'warn', msg: `${eq.qty} h billed on the vehicle, ${booked} h booked on the board.` }); }
    if (!b) out.push({ level: 'warn', msg: 'The booking this work order came from was removed from the board.' });
  }
  for (const l of lines) if (l.book_rate != null && Math.abs(l.rate - l.book_rate) > 0.009) out.push({ level: 'warn', msg: `${l.label}: ${sym()}${l.rate} instead of the price book’s ${sym()}${l.book_rate}.` });
  const cu = await db.prepare('SELECT requires_po FROM customers WHERE id=?').bind(tk.customer_id).first<any>();
  if (cu?.requires_po && !tk.po && !tk.afe) out.push({ level: 'block', msg: 'This customer needs a PO or reference on every work order.' });
  if (['submitted', 'draft'].includes(tk.status) && !tk.signature && tk.status === 'submitted' && tk.updated_at < new Date(Date.now() - 3 * 86400_000).toISOString()) out.push({ level: 'warn', msg: 'Waiting on the customer for more than 3 days.' });
  if (tk.job_id) {
    const dup = await db.prepare(`SELECT number FROM field_tickets WHERE job_id=? AND COALESCE(unit_id,'')=COALESCE(?,'') AND work_date=? AND id<>? AND status<>'void' LIMIT 1`).bind(tk.job_id, tk.unit_id, tk.work_date, tk.id).first<any>().catch(() => null);
    if (dup) out.push({ level: 'warn', msg: `Possible duplicate of ${dup.number} (same job, vehicle and day).` });
    const flha = await db.prepare(`SELECT 1 FROM safety_forms WHERE kind='flha' AND (booking_id=? OR (job_id=? AND form_date=?)) LIMIT 1`).bind(tk.booking_id ?? '-', tk.job_id, tk.work_date).first<any>().catch(() => ({}));
    if (!flha) out.push({ level: 'warn', msg: 'No signed safety check on file for this job that day. Most operators ask for one with the work order.' });
  }
  return out;
}

async function full(db: D1Database, id: string) {
  const tk = await db.prepare(`SELECT t.*, c.name customer, c.billing_email, c.requires_po, u.unit_no, u.type unit_type, j.number job_number, j.title job_title, s.name site_name, s.lsd, i.number invoice_number
    FROM field_tickets t JOIN customers c ON c.id=t.customer_id LEFT JOIN units u ON u.id=t.unit_id LEFT JOIN jobs j ON j.id=t.job_id LEFT JOIN sites s ON s.id=t.site_id LEFT JOIN invoices i ON i.id=t.invoice_id WHERE t.id=? OR t.number=?`).bind(id, id).first<any>();
  if (!tk) return null;
  const [lines, photos, history] = await Promise.all([
    db.prepare('SELECT * FROM ticket_lines WHERE ticket_id=? ORDER BY sort').bind(tk.id).all<any>().then(r => r.results),
    db.prepare('SELECT id, caption, created_at FROM ticket_photos WHERE ticket_id=? ORDER BY created_at').bind(tk.id).all<any>().then(r => r.results),
    db.prepare('SELECT * FROM ticket_log WHERE ticket_id=? ORDER BY id DESC').bind(tk.id).all<any>().then(r => r.results),
  ]);
  return { ...tk, crew: JSON.parse(tk.crew || '[]'), lines, photos, history, checks: await checks(db, tk, lines), status_label: STATUS_LABEL[tk.status] };
}
const publicView = (tk: any) => ({ id: tk.id, number: tk.number, customer: tk.customer, work_date: tk.work_date, start_at: tk.start_at, end_at: tk.end_at, unit_no: tk.unit_no, job_number: tk.job_number, job_title: tk.job_title, site: `${tk.lsd ?? ''} ${tk.site_name ?? ''}`.trim(), po: tk.po, afe: tk.afe, cost_code: tk.cost_code, description: tk.description, crew: tk.crew.map((x: any) => ({ name: x.name, role: x.role })), lines: tk.lines.map((l: any) => ({ label: l.label, uom: l.uom, qty: l.qty, rate: l.rate, amount: l.amount })), subtotal: tk.subtotal, gst: tk.gst, total: tk.total, tax: taxOf(tk), status: tk.status, status_label: tk.status_label, signed_name: tk.signed_name, signed_at: tk.signed_at, signed_via: tk.signed_via, dispute_reason: tk.dispute_reason, photos: tk.photos.map((p: any) => p.id), invoice_number: tk.invoice_number });

async function markJob(db: D1Database, jobId: string | null, status: 'ticketed' | 'invoiced') {
  if (!jobId) return;
  const rank = ['requested', 'scheduled', 'dispatched', 'on_site', 'complete', 'ticketed', 'invoiced'];
  const j = await db.prepare('SELECT status FROM jobs WHERE id=?').bind(jobId).first<any>();
  if (j && rank.indexOf(j.status) < rank.indexOf(status)) await db.prepare('UPDATE jobs SET status=?, updated_at=? WHERE id=?').bind(status, nowIso(), jobId).run();
}
async function setSigned(db: D1Database, tk: any, name: string, data: string, via: string, actor: string) {
  if (!name) throw new Error('Type the name of the person approving.');
  if (data && !/^data:image\/(png|jpeg);base64,/.test(data)) throw new Error('Bad signature image.');
  if (data.length > 300_000) throw new Error('Signature image is too large.');
  await db.prepare(`UPDATE field_tickets SET status='signed', signed_name=?, signature=?, signed_at=?, signed_via=?, dispute_reason='', updated_at=? WHERE id=?`).bind(str(name, 80), data, nowIso(), via, nowIso(), tk.id).run();
  await log(db, tk.id, actor, 'customer approved', `${str(name, 80)} · ${via === 'onsite' ? 'signed on site' : via === 'email' ? 'approved from the emailed link' : 'approved in the customer portal'}`);
  await markJob(db, tk.job_id, 'ticketed');
  if (tk.job_id) await logEvent(db, { kind: 'ticket', actor, title: `Work order ${tk.number} approved by ${str(name, 80)}`, body: `${flat(tk.total)} · ${via === 'onsite' ? 'signed on site' : via === 'email' ? 'approved by email' : 'approved in the portal'}`, links: [['job', tk.job_id], ['customer', tk.customer_id]] });
}

// ---------------- work orders (signed-in staff) ----------------
export const tickets = new Hono<Ctx>();

tickets.get('/', async c => {
  const t = need(c, 'ops.read'); const db = t.db;
  const status = c.req.query('status') ?? '', q = str(c.req.query('q'), 60), cust = c.req.query('customer') ?? '';
  const where: string[] = [], args: unknown[] = [];
  if (status) { where.push('t.status=?'); args.push(status); } else where.push(`t.status<>'void'`);
  if (cust) { where.push('t.customer_id=?'); args.push(cust); }
  if (q) { where.push('(UPPER(t.number) LIKE ? OR UPPER(c.name) LIKE ? OR UPPER(COALESCE(j.number,\'\')) LIKE ? OR UPPER(t.po) LIKE ? OR UPPER(COALESCE(u.unit_no,\'\')) LIKE ?)'); const p = `%${q.toUpperCase()}%`; args.push(p, p, p, p, p); }
  if (isCrew(t.role)) { const [w, a] = crewTicketFilter(t); where.push(w); args.push(...a); }
  const rows = (await db.prepare(`SELECT t.id,t.number,t.status,t.work_date,t.total,t.po,t.afe,t.signed_name,t.signed_via,t.customer_id,t.job_id,t.booking_id,t.unit_id,t.updated_at,t.created_at,t.sample,t.created_by,t.invoice_id,c.name customer,u.unit_no,yd.name yard,j.number job_number,(SELECT COUNT(*) FROM ticket_lines l WHERE l.ticket_id=t.id) nlines
    FROM field_tickets t JOIN customers c ON c.id=t.customer_id LEFT JOIN units u ON u.id=t.unit_id LEFT JOIN yards yd ON yd.id=u.yard_id LEFT JOIN jobs j ON j.id=t.job_id WHERE ${where.join(' AND ')} ORDER BY t.work_date DESC, t.number DESC LIMIT 400`).bind(...args).all<any>()).results;
  // Cheap checks for the list (the full set runs on the work order page).
  const bk = rows.filter(r => r.booking_id).map(r => r.booking_id);
  const booked = bk.length ? (await db.prepare(`SELECT id, start_at, end_at FROM bookings WHERE id IN (${bk.map(() => '?').join(',')})`).bind(...bk).all<any>()).results : [];
  const eq = rows.length ? (await db.prepare(`SELECT ticket_id, qty FROM ticket_lines WHERE kind='equipment' AND uom='hr' AND ticket_id IN (${rows.map(() => '?').join(',')})`).bind(...rows.map(r => r.id)).all<any>()).results : [];
  const rateOff = rows.length ? new Set((await db.prepare(`SELECT DISTINCT ticket_id FROM ticket_lines WHERE book_rate IS NOT NULL AND ABS(rate-book_rate)>0.009 AND ticket_id IN (${rows.map(() => '?').join(',')})`).bind(...rows.map(r => r.id)).all<any>()).results.map(r => r.ticket_id)) : new Set();
  const out = rows.map(r => {
    const flags: string[] = [];
    if (!r.nlines) flags.push('No line items');
    const b = booked.find(x => x.id === r.booking_id), e = eq.find(x => x.ticket_id === r.id);
    if (b && e && Math.abs(e.qty - hoursBetween(b.start_at, b.end_at)) > 0.5) flags.push('Hours differ from the board');
    if (rateOff.has(r.id)) flags.push('Rate changed');
    return { ...r, flags, status_label: STATUS_LABEL[r.status] };
  });
  const counts = Object.fromEntries((await db.prepare(`SELECT status, COUNT(*) n, COALESCE(SUM(total),0) v FROM field_tickets t ${isCrew(t.role) ? 'WHERE ' + crewTicketFilter(t)[0] : ''} GROUP BY status`).bind(...(isCrew(t.role) ? crewTicketFilter(t)[1] : [])).all<any>()).results.map(r => [r.status, { n: r.n, v: r.v }]));
  return c.json({ tickets: out, counts, labels: STATUS_LABEL });
});

/** Work done but never ticketed: the money that leaks. One row per vehicle per job. */
export async function unbilledWork(db: D1Database, today: string) {
  const rows = (await db.prepare(`SELECT b.id booking_id, b.start_at, b.end_at, j.id job_id, j.number, j.title, j.status, c.name customer, c.id customer_id, u.id unit_id, u.unit_no, u.type
    FROM bookings b JOIN jobs j ON j.id=b.job_id JOIN customers c ON c.id=j.customer_id JOIN units u ON u.id=b.unit_id
    WHERE b.kind='job' AND b.start_at < ? AND j.status IN ('on_site','complete','ticketed','dispatched')
      AND NOT EXISTS (SELECT 1 FROM field_tickets ft WHERE ft.booking_id=b.id AND ft.status<>'void')
      AND NOT EXISTS (SELECT 1 FROM field_tickets ft WHERE ft.job_id=j.id AND ft.unit_id=b.unit_id AND ft.work_date=SUBSTR(b.start_at,1,10) AND ft.status<>'void')
    ORDER BY b.start_at DESC LIMIT 200`).bind(today + 'T23:59').all<any>()).results;
  const books = new Map<string, any[]>();
  const list = await Promise.all(rows.map(async r => {
    const bk = `${r.customer_id}|${String(r.start_at).slice(0, 10)}`;
    if (!books.has(bk)) books.set(bk, await priceList(db, r.customer_id, String(r.start_at).slice(0, 10)));
    const eq = books.get(bk)!.find(x => x.kind === 'equipment' && x.unit_type === r.type); const h = hoursBetween(r.start_at, r.end_at);
    return { ...r, hours: h, est: eq ? money((eq.uom === 'day' ? 1 : h) * eq.rate) : 0 };
  }));
  return { rows: list, total: money(list.reduce((s, r) => s + r.est, 0)) };
}
tickets.get('/unbilled', async c => { const t = need(c, 'tickets.approve'); return c.json(await unbilledWork(t.db, localToday(t.company.timezone))); });

/** Billing facts for the owner's home screen and brief. */
export async function billingFacts(db: D1Database, today: string) {
  const un = await unbilledWork(db, today);
  const stale = new Date(Date.now() - 3 * 86400_000).toISOString();
  const [byStatus, disputed, waiting, overdue] = await Promise.all([
    db.prepare(`SELECT status, COUNT(*) n, COALESCE(SUM(total),0) v FROM field_tickets WHERE status<>'void' GROUP BY status`).all<any>().then(r => r.results),
    db.prepare(`SELECT t.id, t.number, t.total, t.dispute_reason, c.id customer_id, c.name customer FROM field_tickets t JOIN customers c ON c.id=t.customer_id WHERE t.status='disputed' ORDER BY t.updated_at DESC LIMIT 5`).all<any>().then(r => r.results),
    db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(total),0) v FROM field_tickets WHERE status='submitted' AND updated_at < ?`).bind(stale).first<any>(),
    db.prepare(`SELECT i.id, i.number, i.total, i.due_date, c.id customer_id, c.name customer FROM invoices i JOIN customers c ON c.id=i.customer_id WHERE i.status='sent' AND i.due_date < ? ORDER BY i.due_date LIMIT 5`).bind(today).all<any>().then(r => r.results),
  ]);
  const st = (k: string) => byStatus.find(r => r.status === k) ?? { n: 0, v: 0 };
  return {
    unbilled: { n: un.rows.length, value: un.total, top: un.rows.slice(0, 4).map(r => ({ booking_id: r.booking_id, job_id: r.job_id, number: r.number, customer: r.customer, unit_id: r.unit_id, unit_no: r.unit_no, day: r.start_at.slice(0, 10), est: r.est })) },
    toReview: { n: st('signed').n, value: money(st('signed').v) }, readyToInvoice: { n: st('approved').n, value: money(st('approved').v) },
    withCrew: { n: st('draft').n, value: money(st('draft').v) }, waitingOnCustomer: { n: st('submitted').n, stale: waiting?.n ?? 0 },
    disputed, overdueInvoices: overdue,
  };
}

/** What was ticketed and invoiced, by customer, over a date range. Feeds Ask ("what did we bill X last month?"). */
tickets.get('/summary', async c => {
  const t = need(c, 'billing'); const db = t.db; const today = localToday(t.company.timezone);
  const from = DAY.test(c.req.query('from') ?? '') ? c.req.query('from')! : today.slice(0, 8) + '01';
  const to = DAY.test(c.req.query('to') ?? '') ? c.req.query('to')! : today;
  const q = str(c.req.query('customer'), 80);
  const cust = q ? (await db.prepare(`SELECT id, name FROM customers WHERE id=? OR UPPER(name) LIKE ? ORDER BY name LIMIT 1`).bind(q, `%${q.toUpperCase()}%`).first<any>()) : null;
  if (q && !cust) throw new Error(`No customer matches “${q}”.`);
  const cf = cust ? ' AND t.customer_id=?' : '', ca = cust ? [cust.id] : [];
  const [tks, invs, lines] = await Promise.all([
    db.prepare(`SELECT t.number, t.work_date, t.status, t.total, t.subtotal, t.po, t.afe, t.signed_name, c.name customer, u.unit_no, j.number job, i.number invoice FROM field_tickets t JOIN customers c ON c.id=t.customer_id LEFT JOIN units u ON u.id=t.unit_id LEFT JOIN jobs j ON j.id=t.job_id LEFT JOIN invoices i ON i.id=t.invoice_id WHERE t.status<>'void' AND t.work_date BETWEEN ? AND ?${cf} ORDER BY t.work_date`).bind(from, to, ...ca).all<any>().then(r => r.results),
    db.prepare(`SELECT i.number, i.issue_date, i.due_date, i.status, i.total, i.po, c.name customer FROM invoices i JOIN customers c ON c.id=i.customer_id WHERE i.status<>'void' AND i.issue_date BETWEEN ? AND ?${cust ? ' AND i.customer_id=?' : ''} ORDER BY i.issue_date`).bind(from, to, ...ca).all<any>().then(r => r.results),
    db.prepare(`SELECT l.kind, COALESCE(NULLIF(l.code,''), l.label) item, MIN(l.label) example, l.uom, SUM(l.qty) qty, SUM(l.amount) amount FROM ticket_lines l JOIN field_tickets t ON t.id=l.ticket_id WHERE t.status<>'void' AND t.work_date BETWEEN ? AND ?${cf} GROUP BY l.kind, COALESCE(NULLIF(l.code,''), l.label), l.uom ORDER BY amount DESC LIMIT 25`).bind(from, to, ...ca).all<any>().then(r => r.results),
  ]);
  const byCust = new Map<string, any>();
  for (const x of tks) { const r = byCust.get(x.customer) ?? { customer: x.customer, tickets: 0, ticketed: 0, invoiced: 0, approved_not_invoiced: 0, waiting_or_draft: 0, disputed: 0 }; r.tickets++; r.ticketed += x.total; if (x.status === 'invoiced') r.invoiced += x.total; else if (x.status === 'approved' || x.status === 'signed') r.approved_not_invoiced += x.total; else if (x.status === 'disputed') r.disputed += x.total; else r.waiting_or_draft += x.total; byCust.set(x.customer, r); }
  const round = (o: any) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? money(v) : v]));
  return c.json({
    from, to, customer: cust?.name ?? 'all customers', amounts_include_gst: true,
    totals: round({ ticketed: tks.reduce((s, x) => s + x.total, 0), invoiced_in_range: invs.reduce((s, x) => s + x.total, 0), paid: invs.filter(x => x.status === 'paid').reduce((s, x) => s + x.total, 0), outstanding: invs.filter(x => x.status === 'sent').reduce((s, x) => s + x.total, 0) }),
    by_customer: [...byCust.values()].map(round).sort((a: any, b: any) => b.ticketed - a.ticketed),
    by_item: lines.map(l => ({ ...l, amount: money(l.amount) })),
    invoices: invs, tickets: tks.slice(-60),
  });
});

tickets.get('/draft/:bookingId', async c => { need(c, 'tickets.write'); return c.json(await draftFromBooking(T(c).db, c.req.param('bookingId'))); });

tickets.post('/from-booking', async c => {
  const t = need(c, 'tickets.write'); const { booking_id } = await c.req.json<{ booking_id: string }>();
  const ex = await t.db.prepare(`SELECT id, number FROM field_tickets WHERE booking_id=? AND status<>'void' ORDER BY created_at LIMIT 1`).bind(booking_id).first<any>();
  if (ex) return c.json({ ...ex, existing: true });
  const d = await draftFromBooking(t.db, booking_id);
  if (!(await mayTouch(t, { crew: JSON.stringify(d.crew), job_id: d.job_id, booking_id: booking_id, unit_id: d.unit_id }))) throw Object.assign(new Error('Only the team on this job can start its work order.'), { status: 403 });
  return c.json(await insertTicket(t, d));
});

tickets.post('/', async c => {
  const t = need(c, 'tickets.approve'); const b = await c.req.json<any>();
  if (!b.customer_id) throw new Error('Pick a customer.'); if (!DAY.test(b.work_date ?? '')) throw new Error('Pick the work date.');
  return c.json(await insertTicket(t, { ...b, tax: undefined, lines: [] }));
});

/** One call from a phone that was offline: create-or-update by client_id, with lines, photos and a signature. */
tickets.post('/sync', async c => {
  const t = need(c, 'tickets.write'); const db = t.db; const b = await c.req.json<any>();
  const clientId = str(b.client_id, 60); if (!clientId) throw new Error('Missing client id');
  let tk = await db.prepare('SELECT * FROM field_tickets WHERE client_id=?').bind(clientId).first<any>();
  if (!tk && b.booking_id) tk = await db.prepare(`SELECT * FROM field_tickets WHERE booking_id=? AND status<>'void' ORDER BY created_at LIMIT 1`).bind(b.booking_id).first<any>();
  let id: string;
  if (!tk) {
    const base = b.booking_id ? await draftFromBooking(db, b.booking_id) : null;
    const d = { ...(base ?? {}), ...b.ticket, tax: undefined, lines: b.lines ?? base?.lines ?? [] };
    if (!d.customer_id || !DAY.test(d.work_date ?? '')) throw new Error('Work order is missing its customer or date.');
    if (!(await mayTouch(t, { crew: JSON.stringify(d.crew ?? []), job_id: d.job_id, booking_id: b.booking_id ?? d.booking_id ?? null, unit_id: d.unit_id ?? null }))) throw Object.assign(new Error('Only the team on this job can write its work order.'), { status: 403 });
    id = (await insertTicket(t, d, clientId)).id;
    await log(db, id, t.actor, 'synced', 'Written offline on the phone, uploaded when signal came back');
  } else {
    id = tk.id;
    if (!(await mayTouch(t, tk))) throw Object.assign(new Error('Not your work order.'), { status: 403 });
    if (!EDITABLE.includes(tk.status)) return c.json({ id, number: tk.number, skipped: `Already ${STATUS_LABEL[tk.status].toLowerCase()}; offline changes not applied.` });
    const x = b.ticket ?? {};
    await db.prepare('UPDATE field_tickets SET start_at=?, end_at=?, km=?, po=?, afe=?, cost_code=?, description=?, client_id=COALESCE(client_id, ?), updated_at=? WHERE id=?').bind(x.start_at ?? tk.start_at, x.end_at ?? tk.end_at, num(x.km ?? tk.km), str(x.po ?? tk.po, 60), str(x.afe ?? tk.afe, 60), str(x.cost_code ?? tk.cost_code, 60), str(x.description ?? tk.description, 2000), clientId, nowIso(), id).run();
    if (Array.isArray(b.lines)) await writeLines(db, id, b.lines);
    await log(db, id, t.actor, 'synced', 'Offline changes uploaded');
  }
  for (const p of (b.photos ?? []).slice(0, 8)) if (typeof p === 'string' && p.startsWith('data:image/') && p.length < 900_000) await db.prepare('INSERT INTO ticket_photos (id,ticket_id,data,caption,created_at) VALUES (?,?,?,?,?)').bind(nid('tp'), id, p, '', nowIso()).run();
  if (b.signature?.name) { const fresh = await full(db, id); await setSigned(db, fresh, str(b.signature.name, 80), b.signature.data ?? '', 'onsite', t.actor); }
  const out = await db.prepare('SELECT id, number, status FROM field_tickets WHERE id=?').bind(id).first<any>();
  return c.json(out);
});

tickets.get('/export.csv', async c => {
  const t = need(c, 'billing'); const status = c.req.query('status') ?? '';
  const rows = (await t.db.prepare(`SELECT t.number, t.work_date, t.status, c.name customer, j.number job, u.unit_no, t.po, t.afe, t.cost_code, l.code, l.label, l.qty, l.uom, l.rate, l.amount, t.signed_name, t.signed_at
    FROM field_tickets t JOIN customers c ON c.id=t.customer_id LEFT JOIN jobs j ON j.id=t.job_id LEFT JOIN units u ON u.id=t.unit_id LEFT JOIN ticket_lines l ON l.ticket_id=t.id
    WHERE t.status<>'void' ${status ? 'AND t.status=?' : ''} ORDER BY t.work_date, t.number, l.sort`).bind(...(status ? [status] : [])).all<any>()).results;
  return csv(c, `work-orders-${localToday(t.company.timezone)}.csv`, ['Work order', 'Date', 'Status', 'Customer', 'Job', 'Unit', 'PO', 'Reference', 'Cost code', 'Item', 'Description', 'Qty', 'UOM', 'Rate', 'Amount', 'Approved by', 'Approved at'], rows.map(r => [r.number, r.work_date, STATUS_LABEL[r.status], r.customer, r.job, r.unit_no, r.po, r.afe, r.cost_code, r.code, r.label, r.qty, r.uom, r.rate, r.amount, r.signed_name, r.signed_at]));
});

tickets.post('/batch-approve', async c => {
  const t = need(c, 'tickets.approve'); const { ids } = await c.req.json<{ ids: string[] }>();
  let ok = 0; const skipped: string[] = [];
  for (const id of (ids ?? []).slice(0, 200)) {
    const tk = await full(t.db, id); if (!tk) continue;
    if (!['signed', 'submitted'].includes(tk.status) || tk.checks.some((x: any) => x.level === 'block')) { skipped.push(tk.number); continue; }
    await approve(t, tk); ok++;
  }
  return c.json({ approved: ok, skipped });
});
async function approve(t: Tenant, tk: any) {
  await t.db.prepare(`UPDATE field_tickets SET status='approved', approved_by=?, approved_at=?, updated_at=? WHERE id=?`).bind(t.actor, nowIso(), nowIso(), tk.id).run();
  await log(t.db, tk.id, t.actor, 'approved for invoicing', tk.status === 'submitted' ? 'Approved by the office without a customer signature' : '');
  await markJob(t.db, tk.job_id, 'ticketed');
}

tickets.get('/:id', async c => {
  const t = need(c, 'ops.read'); const tk = await full(t.db, c.req.param('id'));
  if (!tk) throw Object.assign(new Error('Work order not found'), { status: 404 });
  if (isCrew(t.role) && !(await mayTouch(t, { ...tk, crew: JSON.stringify(tk.crew) }))) throw Object.assign(new Error('Not your work order.'), { status: 403 });
  const prices = await priceList(t.db, tk.customer_id, tk.work_date);
  const { signature, approval_token, ...rest } = tk;
  const tax = taxOf(tk), now = EDITABLE.includes(tk.status) ? await companyTax(t) : null;
  return c.json({ ...rest, tax, tax_now: now && now.rate != null && !sameTax(now, tax) ? { name: now.name, rate: now.rate } : null, has_signature: !!signature, signature: signature || null, approval_link: approval_token ? `/approve/${approval_token}` : null, prices, can: { edit: EDITABLE.includes(tk.status) || (['signed', 'approved'].includes(tk.status) && ['owner', 'office', 'dispatcher'].includes(t.role)), approve: ['owner', 'office', 'dispatcher'].includes(t.role), bill: ['owner', 'office'].includes(t.role) } });
});

tickets.put('/:id', async c => {
  const t = need(c, 'tickets.write'); const db = t.db;
  const tk = await full(db, c.req.param('id')); if (!tk) throw new Error('Work order not found');
  if (!(await mayTouch(t, { ...tk, crew: JSON.stringify(tk.crew) }))) throw Object.assign(new Error('Not your work order.'), { status: 403 });
  const office = ['owner', 'office', 'dispatcher'].includes(t.role);
  if (!EDITABLE.includes(tk.status) && !(office && ['signed', 'approved'].includes(tk.status))) throw new Error(`This work order is ${STATUS_LABEL[tk.status].toLowerCase()} and can’t be changed.`);
  const b = await c.req.json<any>();
  const changes: string[] = [];
  const f = (k: string, label: string, v: unknown) => { if (v !== undefined && String(v) !== String(tk[k] ?? '')) changes.push(`${label}: ${tk[k] || '—'} → ${v || '—'}`); };
  f('po', 'PO', b.po); f('afe', 'Reference', b.afe); f('cost_code', 'Cost code', b.cost_code); f('start_at', 'Start', b.start_at); f('end_at', 'End', b.end_at); f('km', 'km', b.km);
  if (b.description !== undefined && b.description !== tk.description) changes.push('Description edited');
  // A ticket keeps the tax it was made with. Whoever edits it can move it to the one the company charges now.
  const wasTax = taxOf(tk), tax = b.tax === 'current' ? await companyTax(t) : wasTax, retax = !sameTax(tax, wasTax);
  if (retax) changes.push(`Tax: ${taxLabel(wasTax) || (wasTax.rate === 0 ? 'none' : 'not said')} → ${taxLabel(tax) || 'none'}`);
  const linesChanged = Array.isArray(b.lines) && lineSummary(tk.lines) !== lineSummary(b.lines.map((l: any) => ({ ...l, qty: Math.round(num(l.qty) * 100) / 100, rate: roundRate(num(l.rate)) })));
  if (changes.length || linesChanged) { const { lines } = tk as any; await keepVersion(db, 'field_tickets', tk.id, 'edit', t.actor, changes.join('; ') || 'Lines edited', { lines }); }
  await db.prepare('UPDATE field_tickets SET po=?, afe=?, cost_code=?, description=?, start_at=?, end_at=?, km=?, updated_at=? WHERE id=?')
    .bind(str(b.po ?? tk.po, 60), str(b.afe ?? tk.afe, 60), str(b.cost_code ?? tk.cost_code, 60), str(b.description ?? tk.description, 2000), b.start_at ?? tk.start_at, b.end_at ?? tk.end_at, num(b.km ?? tk.km), nowIso(), tk.id).run();
  if (retax) { await db.prepare('UPDATE field_tickets SET tax_name=?, tax_rate=? WHERE id=?').bind(tax.name, tax.rate, tk.id).run(); await retotal(db, tk.id); }
  if (Array.isArray(b.lines)) {
    const before = lineSummary(tk.lines), after = lineSummary(b.lines.map((l: any) => ({ ...l, qty: Math.round(num(l.qty) * 100) / 100, rate: roundRate(num(l.rate)) })));
    if (before !== after) { await writeLines(db, tk.id, b.lines); changes.push(`Lines: ${after || 'none'}`); }
  }
  if (changes.length) {
    await log(db, tk.id, t.actor, 'edited', changes.join('\n'));
    // A change after the customer approved voids that approval: they approved different numbers.
    if (['signed', 'approved'].includes(tk.status)) {
      await db.prepare(`UPDATE field_tickets SET status='draft', signed_name='', signature='', signed_at='', signed_via='', approved_by='', approved_at='' WHERE id=?`).bind(tk.id).run();
      await log(db, tk.id, t.actor, 'approval cleared', 'The work order changed after the customer approved it, so it needs approving again.');
    }
  }
  return c.json({ ok: true, changed: changes.length });
});

tickets.post('/:id/photos', async c => {
  const t = need(c, 'tickets.write'); const tk = await full(t.db, c.req.param('id')); if (!tk) throw new Error('Work order not found');
  if (!(await mayTouch(t, { ...tk, crew: JSON.stringify(tk.crew) }))) throw Object.assign(new Error('Not your work order.'), { status: 403 });
  const { data, caption } = await c.req.json<{ data: string; caption?: string }>();
  if (!/^data:image\/(png|jpeg|webp);base64,/.test(data ?? '') || data.length > 900_000) throw new Error('Photo must be an image under about 650 KB.');
  if (tk.photos.length >= 12) throw new Error('12 photos per work order is the limit.');
  const id = nid('tp'); await t.db.prepare('INSERT INTO ticket_photos (id,ticket_id,data,caption,created_at) VALUES (?,?,?,?,?)').bind(id, tk.id, data, words(caption), nowIso()).run();
  await log(t.db, tk.id, t.actor, 'photo added', words(caption));
  return c.json({ id });
});
tickets.get('/:id/photos/:pid', async c => {
  const t = need(c, 'ops.read'); const p = await t.db.prepare('SELECT data FROM ticket_photos WHERE id=? AND ticket_id=?').bind(c.req.param('pid'), c.req.param('id')).first<any>();
  if (!p) return c.text('Not found', 404);
  return imgResponse(p.data);
});
tickets.delete('/:id/photos/:pid', async c => {
  const t = need(c, 'tickets.write'); const tk = await full(t.db, c.req.param('id')); if (!tk || !EDITABLE.includes(tk.status)) throw new Error('Can’t change this work order.');
  if (!(await mayTouch(t, { ...tk, crew: JSON.stringify(tk.crew) }))) throw Object.assign(new Error('Not your work order.'), { status: 403 });
  // Edits keep history: the photo is copied, picture and all, before it leaves the work order. Restore from Settings, Removed records.
  const ph = await t.db.prepare('SELECT id FROM ticket_photos WHERE id=? AND ticket_id=?').bind(c.req.param('pid'), tk.id).first<any>(); if (!ph) throw Object.assign(new Error('That photo is already gone.'), { status: 404 });
  await keepVersion(t.db, 'ticket_photos', ph.id, 'remove', t.actor, `Removed from ${tk.number}`);
  await t.db.prepare('DELETE FROM ticket_photos WHERE id=? AND ticket_id=?').bind(ph.id, tk.id).run(); await log(t.db, tk.id, t.actor, 'photo removed', 'a copy is kept');
  return c.json({ ok: true });
});

tickets.post('/:id/copy', async c => {
  const t = need(c, 'tickets.write'); const tk = await full(t.db, c.req.param('id')); if (!tk) throw new Error('Work order not found');
  if (!(await mayTouch(t, { ...tk, crew: JSON.stringify(tk.crew) }))) throw Object.assign(new Error('Not your work order.'), { status: 403 });
  const { date } = await c.req.json<{ date?: string }>().catch(() => ({} as { date?: string }));
  const day = date && DAY.test(date) ? date : addDays(tk.work_date, 1);
  const shift = (iso: string) => iso ? day + iso.slice(10) : '';
  const prices = await priceList(t.db, tk.customer_id, day);
  const r = await insertTicket(t, { ...tk, booking_id: null, work_date: day, start_at: shift(tk.start_at), end_at: shift(tk.end_at), lines: tk.lines.map((l: any) => ({ ...l, rate: prices.find(p => p.code === l.code)?.rate ?? l.rate, book_rate: prices.find(p => p.code === l.code)?.rate ?? l.book_rate })) });
  await log(t.db, r.id, t.actor, 'copied', `From ${tk.number}`);
  return c.json(r);
});

tickets.post('/:id/sign', async c => {
  const t = need(c, 'tickets.write'); const tk = await full(t.db, c.req.param('id')); if (!tk) throw new Error('Work order not found');
  if (!(await mayTouch(t, { ...tk, crew: JSON.stringify(tk.crew) }))) throw Object.assign(new Error('Not your work order.'), { status: 403 });
  if (!EDITABLE.includes(tk.status)) throw new Error(`Already ${STATUS_LABEL[tk.status].toLowerCase()}.`);
  if (!tk.lines.length) throw new Error('Add at least one line before the customer signs.');
  const { name, data } = await c.req.json<{ name: string; data: string }>();
  if (!data) throw new Error('Have the customer sign in the box.');
  await setSigned(t.db, tk, str(name, 80), data, 'onsite', t.actor);
  await tellOffice(c.env, t, `Work order ${tk.number} signed`, `${tk.customer} · ${flat(tk.total)} · ${str(name, 40)}`, `/tickets/${tk.id}`);
  return c.json({ ok: true });
});

tickets.post('/:id/submit', async c => {
  const t = need(c, 'tickets.write'); const db = t.db; const tk = await full(db, c.req.param('id')); if (!tk) throw new Error('Work order not found');
  if (!(await mayTouch(t, { ...tk, crew: JSON.stringify(tk.crew) }))) throw Object.assign(new Error('Not your work order.'), { status: 403 });
  if (!EDITABLE.includes(tk.status)) throw new Error(`Already ${STATUS_LABEL[tk.status].toLowerCase()}.`);
  if (!tk.lines.length) throw new Error('Add at least one line first.');
  const { email } = await c.req.json<{ email?: string }>().catch(() => ({} as { email?: string }));
  const to = str(email, 120);
  if (to && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw new Error('That email address doesn’t look right.');
  const token = `${t.company.id}~${crypto.randomUUID().replace(/-/g, '')}`;
  await db.prepare(`UPDATE field_tickets SET status='submitted', approval_token=?, approval_email=?, updated_at=? WHERE id=?`).bind(token, to, nowIso(), tk.id).run();
  const origin = publicOrigin(c.req.url); const link = `${origin}/approve/${encodeURIComponent(token)}`;
  let emailed = false, emailError = '';
  if (to && c.env.MAIL_FROM && !t.viewing) {
    try {
      await sendEmail(c.env, [to], `Work order ${tk.number} from ${t.company.name}: please approve`,
        shell(`Work order ${tk.number}`, `<p>${esc(t.company.name)} sent you work order <b>${esc(tk.number)}</b> for ${esc(tk.work_date)}${tk.unit_no ? `, unit ${esc(tk.unit_no)}` : ''}${tk.job_number ? `, job ${esc(tk.job_number)}` : ''}.</p><p>Total <b>${flat(tk.total)}</b>${includingTax(taxOf(tk)) && ` ${esc(includingTax(taxOf(tk)))}`}.${amountsIn() && ` ${amountsIn()}`}</p><p><a href="${esc(link)}" style="display:inline-block;background:#1B2FC4;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Review and approve</a></p><p style="color:#777;font-size:12px">You can approve or dispute it from that page. No sign-in needed.</p>`),
        `${t.company.name} sent you work order ${tk.number} (${tk.work_date}), total ${flat(tk.total)}.${amountsIn() && ` ${amountsIn()}`} Review and approve: ${link}`);
      emailed = true;
    } catch (e: any) { emailError = e.message.slice(0, 120); }
  }
  await log(db, tk.id, t.actor, 'sent for approval', to ? (emailed ? `Emailed to ${to}` : `Link made for ${to}${emailError ? ' (email failed)' : ''}`) : 'Waiting on the customer in their portal');
  return c.json({ ok: true, link, emailed, emailError });
});

tickets.post('/:id/approve', async c => {
  const t = need(c, 'tickets.approve'); const tk = await full(t.db, c.req.param('id')); if (!tk) throw new Error('Work order not found');
  if (!['signed', 'submitted', 'draft', 'disputed'].includes(tk.status)) throw new Error(`Already ${STATUS_LABEL[tk.status].toLowerCase()}.`);
  const block = tk.checks.find((x: any) => x.level === 'block'); if (block) throw new Error(block.msg);
  await approve(t, tk); return c.json({ ok: true });
});
tickets.post('/:id/dispute', async c => {
  const t = need(c, 'tickets.approve'); const tk = await full(t.db, c.req.param('id')); if (!tk) throw new Error('Work order not found');
  if (['invoiced', 'void'].includes(tk.status)) throw new Error(`Already ${STATUS_LABEL[tk.status].toLowerCase()}.`);
  const { reason } = await c.req.json<{ reason: string }>();
  await t.db.prepare(`UPDATE field_tickets SET status='disputed', dispute_reason=?, updated_at=? WHERE id=?`).bind(words(reason), nowIso(), tk.id).run();
  await log(t.db, tk.id, t.actor, 'disputed', words(reason)); return c.json({ ok: true });
});
tickets.post('/:id/reopen', async c => {
  const t = need(c, 'tickets.approve'); const tk = await full(t.db, c.req.param('id')); if (!tk) throw new Error('Work order not found');
  if (['invoiced'].includes(tk.status)) throw new Error('It’s on an invoice. Void the invoice first.');
  await t.db.prepare(`UPDATE field_tickets SET status='draft', approved_by='', approved_at='', updated_at=? WHERE id=?`).bind(nowIso(), tk.id).run();
  await log(t.db, tk.id, t.actor, 'reopened', `Was ${STATUS_LABEL[tk.status].toLowerCase()}`); return c.json({ ok: true });
});
tickets.post('/:id/void', async c => {
  const t = need(c, 'tickets.approve'); const tk = await full(t.db, c.req.param('id')); if (!tk) throw new Error('Work order not found');
  if (tk.status === 'invoiced') throw new Error('It’s on an invoice. Void the invoice first.');
  const { reason } = await c.req.json<{ reason?: string }>().catch(() => ({} as { reason?: string }));
  await t.db.prepare(`UPDATE field_tickets SET status='void', updated_at=? WHERE id=?`).bind(nowIso(), tk.id).run();
  await log(t.db, tk.id, t.actor, 'voided', words(reason)); return c.json({ ok: true });
});

async function tellOffice(env: Env, t: Tenant, title: string, body: string, url: string) {
  if (t.viewing) return;
  const rows = (await env.DB.prepare(`SELECT user_id FROM memberships WHERE company_id=? AND role IN ('owner','office')`).bind(t.company.id).all<any>()).results;
  for (const r of rows) await pushToUser(env, r.user_id, { title, body, url }).catch(() => 0);
}

// ---------------- invoices ----------------
export const invoices = new Hono<Ctx>();
invoices.get('/', async c => {
  const t = need(c, 'billing');
  const [list, ready] = await Promise.all([
    t.db.prepare(`SELECT i.*, c.name customer, (SELECT COUNT(*) FROM field_tickets ft WHERE ft.invoice_id=i.id) ntickets, (SELECT COUNT(*) FROM master_tickets m WHERE m.invoice_id=i.id) nmasters FROM invoices i JOIN customers c ON c.id=i.customer_id ORDER BY i.issue_date DESC, i.number DESC LIMIT 300`).all<any>().then(r => r.results),
    // Work orders on a project's jobs bill through the project's master work orders, so they are not offered one by one.
    t.db.prepare(`SELECT t.id, t.number, t.work_date, t.subtotal, t.total, t.tax_name, t.tax_rate, t.po, t.afe, t.customer_id, c.name customer, u.unit_no, j.number job_number FROM field_tickets t JOIN customers c ON c.id=t.customer_id LEFT JOIN units u ON u.id=t.unit_id LEFT JOIN jobs j ON j.id=t.job_id WHERE t.status='approved' AND j.project_id IS NULL ORDER BY c.name, t.po, t.work_date`).all<any>().then(r => r.results),
  ]);
  const masters = (await t.db.prepare(`SELECT m.id, m.number, m.work_date, m.shift, m.subtotal, m.tax_name, m.tax_rate, m.approved_by, p.id project_id, p.number project, p.name project_name, p.po, p.customer_id, c.name customer FROM master_tickets m JOIN projects p ON p.id=m.project_id JOIN customers c ON c.id=p.customer_id WHERE m.status='approved' AND m.invoice_id IS NULL ORDER BY c.name, p.number, m.work_date, m.shift`).all<any>()).results;
  const { held } = await masterHolds(t.db, masters.map(m => m.id)), co = await companyTax(t);
  const today = localToday(t.company.timezone);
  return c.json({ invoices: list.map(i => ({ ...i, overdue: i.status === 'sent' && i.due_date < today })), ready: ready.map(({ subtotal, ...r }) => r.tax_rate == null ? { ...r, ...billAs(r, co), total: money(subtotal + taxOn(subtotal, billTax(r, co))) } : r), masters: masters.map(m => ({ ...m, ...billAs(m, co), total: money(m.subtotal * (1 + (billTax(m, co).rate ?? 0) / 100)), held: held.get(m.id) ?? '' })), today });
});
/** Approved work orders → one invoice per customer per PO/AFE (what a customer's accounts team expects). */
invoices.post('/', async c => {
  const t = need(c, 'billing'); const { ticket_ids } = await c.req.json<{ ticket_ids: string[] }>();
  return c.json({ invoices: await makeInvoices(t, ticket_ids) });
});
/** An invoice has one tax: the one its tickets were made with. Tickets made under another go on an invoice of their
 *  own. Tickets from before the owner said which tax they charge told the customer that tax wasn't included, so it is added here. */
const billTax = (r: any, co: Tax): Tax => { const x = taxOf(r); return x.rate == null ? { name: co.name, rate: co.rate } : x; };
const billAs = (r: any, co: Tax) => { const x = billTax(r, co); return { tax_name: x.name, tax_rate: x.rate }; };
export const taxKey = (r: any, co: Tax) => { const x = billTax(r, co); return `${x.name}|${x.rate}`; };
async function makeInvoices(t: Tenant, ticket_ids: string[]) {
  const db = t.db, co = await companyTax(t);
  if (!ticket_ids?.length) throw new Error('Pick the approved work orders to invoice.');
  const all = (await db.prepare(`SELECT t.*, c.terms_days, j.project_id FROM field_tickets t JOIN customers c ON c.id=t.customer_id LEFT JOIN jobs j ON j.id=t.job_id WHERE t.status='approved' AND t.id IN (${ticket_ids.map(() => '?').join(',')})`).bind(...ticket_ids).all<any>()).results;
  const rows = all.filter(r => !r.project_id);
  if (!rows.length) throw new Error(all.length ? 'Those work orders are on a project. They go on an invoice with the project\'s approved master work orders.' : 'None of those work orders are approved.');
  const groups = new Map<string, any[]>();
  for (const r of rows) { const k = `${r.customer_id}|${r.po}|${r.afe}|${taxKey(r, co)}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
  const today = localToday(t.company.timezone); const made: { id: string; number: string }[] = [];
  for (const g of groups.values()) {
    const tax = billTax(g[0], co), work = money(g.reduce((s, r) => s + r.subtotal, 0)), gst = taxOn(work, tax);
    const { credits, off } = await depositCredits(db, g.map(r => r.job_id), work), sub = money(work - off);
    let number = ''; let id = '';
    for (let tries = 0; tries < 4 && !id; tries++) {
      number = await nextNumber(db, 'invoices', 'INV-', 5000); const cand = nid('inv'); const now = nowIso();
      try {
        await db.prepare('INSERT INTO invoices (id,number,customer_id,status,issue_date,due_date,po,afe,subtotal,gst,total,extra,created_by,created_at,updated_at,tax_name,tax_rate) VALUES (?,?,?,\'draft\',?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .bind(cand, number, g[0].customer_id, today, addDays(today, g[0].terms_days ?? 30), g[0].po, g[0].afe, sub, gst, money(sub + gst), credits.length ? JSON.stringify({ credits }) : '{}', t.actor, now, now, tax.name, tax.rate).run();
        id = cand;
      } catch (e: any) { if (!/unique|duplicate/i.test(e.message)) throw e; }
    }
    await db.batch(g.map(r => db.prepare(`UPDATE field_tickets SET status='invoiced', invoice_id=?, updated_at=? WHERE id=?`).bind(id, nowIso(), r.id)));
    for (const r of g) { await log(db, r.id, t.actor, 'invoiced', number); await markJob(db, r.job_id, 'invoiced'); }
    await logEvent(db, { kind: 'invoice', actor: t.actor, title: `Invoice ${number}: ${g.length} ticket${g.length > 1 ? 's' : ''}, ${flat(money(sub + gst))}`, links: [['customer', g[0].customer_id], ...g.filter(r => r.job_id).map(r => ['job', r.job_id] as ['job', string])] });
    made.push({ id, number });
  }
  return made;
}
/** Approved master work orders -> one invoice per project (its customer and PO). The invoice carries each master work order as
 *  the office approved it: the lines billed on it at the approved rates, and the work orders it rolled up, which are
 *  marked invoiced with it so they are never billed again on their own. A rolled-up work order that is not signed or
 *  approved, or is already on another invoice, stops it: that is fixed on the work order first. */
invoices.post('/masters', async c => {
  const t = need(c, 'billing'); const { master_ids } = await c.req.json<{ master_ids: string[] }>();
  const r = await makeMasterInvoices(t, (master_ids ?? []).slice(0, 400));
  return c.json({ invoices: r.made, held: r.held });
});
async function makeMasterInvoices(t: Tenant, ids: string[]) {
  const db = t.db, co = await companyTax(t);
  if (!ids.length) throw new Error('Pick the approved master work orders to invoice.');
  const ms = (await db.prepare(`SELECT m.*, p.number project, p.name project_name, p.po, p.customer_id, c.terms_days FROM master_tickets m JOIN projects p ON p.id=m.project_id JOIN customers c ON c.id=p.customer_id WHERE m.status='approved' AND m.invoice_id IS NULL AND m.id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<any>()).results;
  if (!ms.length) throw new Error('None of those master work orders are approved and waiting to invoice.');
  const { tix, held } = await masterHolds(db, ms.map(m => m.id));
  const ok = ms.filter(m => !held.has(m.id));
  const heldOut = ms.filter(m => held.has(m.id)).map(m => ({ number: m.number, why: held.get(m.id)! }));
  if (!ok.length) throw new Error(`Fix the work orders first. ${heldOut.slice(0, 3).map(h => `${h.number}: ${h.why}`).join(' ')}${heldOut.length > 3 ? ` And ${heldOut.length - 3} more held.` : ''}`);
  const groups = new Map<string, any[]>();
  for (const m of ok) { const k = `${m.project_id}|${m.po}|${taxKey(m, co)}`; groups.set(k, [...(groups.get(k) ?? []), m]); }
  const today = localToday(t.company.timezone); const made: { id: string; number: string }[] = [];
  for (const g of groups.values()) {
    g.sort((a, b) => a.work_date.localeCompare(b.work_date) || a.shift.localeCompare(b.shift));
    const tax = billTax(g[0], co), work = money(g.reduce((s, m) => s + (m.subtotal || 0), 0)), gst = taxOn(work, tax);
    const onProject = (await db.prepare('SELECT id FROM jobs WHERE project_id=?').bind(g[0].project_id).all<any>()).results.map(x => x.id as string);
    const { credits, off } = await depositCredits(db, onProject, work), sub = money(work - off);
    const first = g[0].work_date, last = g[g.length - 1].work_date;
    const notes = `${g[0].project} ${g[0].project_name}: ${g.length} approved master work order${g.length > 1 ? 's' : ''}, ${first === last ? first : `${first} to ${last}`}.`;
    let number = ''; let id = '';
    for (let tries = 0; tries < 4 && !id; tries++) {
      number = await nextNumber(db, 'invoices', 'INV-', 5000); const cand = nid('inv'); const now = nowIso();
      try {
        await db.prepare(`INSERT INTO invoices (id,number,customer_id,status,issue_date,due_date,po,afe,subtotal,gst,total,notes,extra,created_by,created_at,updated_at,tax_name,tax_rate) VALUES (?,?,?,'draft',?,?,?,'',?,?,?,?,?,?,?,?,?,?)`)
          .bind(cand, number, g[0].customer_id, today, addDays(today, g[0].terms_days ?? 30), g[0].po, sub, gst, money(sub + gst), notes, credits.length ? JSON.stringify({ credits }) : '{}', t.actor, now, now, tax.name, tax.rate).run();
        id = cand;
      } catch (e: any) { if (!/unique|duplicate/i.test(e.message)) throw e; }
    }
    const now = nowIso(); const st: D1PreparedStatement[] = [];
    for (const m of g) {
      st.push(db.prepare('UPDATE master_tickets SET invoice_id=?, updated_at=? WHERE id=? AND invoice_id IS NULL').bind(id, now, m.id));
      for (const tid of tix.get(m.id) ?? []) st.push(db.prepare(`UPDATE field_tickets SET status='invoiced', invoice_id=?, updated_at=? WHERE id=? AND invoice_id IS NULL`).bind(id, now, tid));
    }
    while (st.length) await db.batch(st.splice(0, 200));
    for (const m of g) for (const tid of tix.get(m.id) ?? []) await log(db, tid, t.actor, 'invoiced', `${number} with ${m.number}`);
    await logEvent(db, { kind: 'invoice', actor: t.actor, title: `Invoice ${number}: ${g.length} master work order${g.length > 1 ? 's' : ''} on ${g[0].project}, ${flat(money(sub + gst))}`, links: [['customer', g[0].customer_id], ['project', g[0].project_id]] } as any);
    made.push({ id, number });
  }
  return { made, held: heldOut };
}
/** A master work order waits off the invoice while a work order it rolled up is not signed or approved by the office,
 *  or is already on another invoice. The reason names the work orders so the office knows what to fix. */
async function masterHolds(db: D1Database, masterIds: string[]) {
  const tix = await masterTickets(db, masterIds);
  const allT = [...new Set([...tix.values()].flatMap(s => [...s]))];
  const tk = new Map<string, any>();
  for (let i = 0; i < allT.length; i += 300) { const part = allT.slice(i, i + 300); for (const r of (await db.prepare(`SELECT id, number, status, invoice_id FROM field_tickets WHERE id IN (${part.map(() => '?').join(',')})`).bind(...part).all<any>()).results) tk.set(r.id, r); }
  const held = new Map<string, string>();
  for (const id of masterIds) {
    const notReady: string[] = []; const elsewhere: string[] = [];
    for (const tid of tix.get(id) ?? []) { const r = tk.get(tid); if (!r) continue; if (r.invoice_id) elsewhere.push(r.number); else if (!['signed', 'approved'].includes(r.status)) notReady.push(r.number); }
    const why = [notReady.length && `${notReady.length} work order${notReady.length > 1 ? 's' : ''} not signed yet (${notReady.slice(0, 3).join(', ')}${notReady.length > 3 ? '…' : ''})`, elsewhere.length && `${elsewhere.join(', ')} already on an invoice`].filter(Boolean).join('; ');
    if (why) held.set(id, why);
  }
  return { tix, held };
}
/** The work orders each master work order rolled up, read from its saved lines. */
async function masterTickets(db: D1Database, masterIds: string[]) {
  const tix = new Map<string, Set<string>>(); if (!masterIds.length) return tix;
  const lines = (await db.prepare(`SELECT master_id, source FROM master_ticket_lines WHERE section<>'plan' AND master_id IN (${masterIds.map(() => '?').join(',')})`).bind(...masterIds).all<any>()).results;
  for (const l of lines) for (const s of JSON.parse(l.source || '[]') as [string, string, string][]) if (s[0] === 'ticket') { const set = tix.get(l.master_id) ?? new Set<string>(); set.add(s[1]); tix.set(l.master_id, set); }
  return tix;
}
/** What accounting software calls the tax on a line: the owner's own code for the tax they charge now, else its name. No tax, no code. */
const taxCode = (r: any, co: CompanyTax) => { const x = taxOf(r); return !x.rate ? '' : r.untaxed ? 'Out of Scope' : co.code && sameTax(x, co) ? co.code : x.name; };
invoices.get('/export.csv', async c => {
  const t = need(c, 'billing'); const ids = (c.req.query('ids') ?? '').split(',').filter(Boolean);
  const rows = (await t.db.prepare(`SELECT i.number, i.issue_date, i.due_date, i.po, i.afe, c.name customer, c.terms_days, ft.number ticket, ft.work_date, l.code, l.label, l.qty, l.uom, l.rate, l.amount, i.tax_name, i.tax_rate
    FROM invoices i JOIN customers c ON c.id=i.customer_id JOIN field_tickets ft ON ft.invoice_id=i.id JOIN ticket_lines l ON l.ticket_id=ft.id
    WHERE i.status<>'void' AND NOT EXISTS (SELECT 1 FROM master_tickets mx WHERE mx.invoice_id=i.id) ${ids.length ? `AND i.id IN (${ids.map(() => '?').join(',')})` : ''}
    UNION ALL
    SELECT i.number, i.issue_date, i.due_date, i.po, i.afe, c.name customer, c.terms_days, m.number ticket, m.work_date, '' code, ml.label, ml.qty, ml.uom, ml.rate, ml.amount, i.tax_name, i.tax_rate
    FROM invoices i JOIN customers c ON c.id=i.customer_id JOIN master_tickets m ON m.invoice_id=i.id JOIN master_ticket_lines ml ON ml.master_id=m.id
    WHERE i.status<>'void' AND ml.section<>'plan' AND ml.amount<>0 ${ids.length ? `AND i.id IN (${ids.map(() => '?').join(',')})` : ''}
    ORDER BY 1, 9, 8`).bind(...ids, ...ids).all<any>()).results;
  // A deposit has no work order, and a deposit taken off a later invoice is a line of its own. Neither carries tax.
  const own = (await t.db.prepare(`SELECT i.number, i.issue_date, i.due_date, i.po, i.afe, i.kind, i.subtotal, i.extra, i.tax_name, i.tax_rate, c.name customer, c.terms_days FROM invoices i JOIN customers c ON c.id=i.customer_id WHERE i.status<>'void' AND (i.kind='deposit' OR i.extra LIKE '%"credits"%') ${ids.length ? `AND i.id IN (${ids.map(() => '?').join(',')})` : ''}`).bind(...ids).all<any>()).results;
  for (const i of own) { const x = extraOf(i), l = (label: string, amount: number) => ({ ...i, ticket: '', code: 'DEPOSIT', label, qty: 1, uom: 'each', rate: amount, amount, work_date: i.issue_date, untaxed: true });
    if (i.kind === 'deposit') rows.push(l(x.label ?? 'Deposit', i.subtotal)); for (const k of x.credits ?? []) rows.push(l(`Less deposit ${k.number}`, -k.amount)); }
  rows.sort((a, b) => String(a.number).localeCompare(String(b.number)));   // the sort is stable: each invoice keeps its own line order
  if (ids.length) await t.db.prepare(`UPDATE invoices SET exported_at=? WHERE id IN (${ids.map(() => '?').join(',')})`).bind(nowIso(), ...ids).run();
  const now = await companyTax(t);
  // Column names match the QuickBooks Online invoice import; Sage 50 and most others map them directly.
  return csv(c, `invoices-${localToday(t.company.timezone)}.csv`, ['InvoiceNo', 'Customer', 'InvoiceDate', 'DueDate', 'Terms', 'Memo', 'Item(Product/Service)', 'ItemDescription', 'ItemQuantity', 'ItemRate', 'ItemAmount', 'ItemTaxCode', 'ServiceDate'],
    rows.map(r => [r.number, r.customer, r.issue_date, r.due_date, `Net ${r.terms_days}`, [r.po && (/^PO\b/i.test(r.po) ? r.po : `PO ${r.po}`), r.afe && (/^AFE\b/i.test(r.afe) ? r.afe : `reference ${r.afe}`)].filter(Boolean).join(' · '), r.code || r.label, r.ticket ? `${r.ticket} · ${r.label} (${r.uom})` : r.label, r.qty, r.rate, r.amount, taxCode(r, now), r.work_date]));
});
invoices.get('/:id', async c => {
  const t = need(c, 'billing'); const i = await t.db.prepare(`SELECT i.*, c.name customer, c.billing_email, c.terms_days FROM invoices i JOIN customers c ON c.id=i.customer_id WHERE i.id=? OR i.number=?`).bind(c.req.param('id'), c.req.param('id')).first<any>();
  if (!i) throw Object.assign(new Error('Invoice not found'), { status: 404 });
  const tks = (await t.db.prepare(`SELECT ft.id, ft.number, ft.work_date, ft.subtotal, ft.signed_name, u.unit_no, j.number job_number, s.lsd FROM field_tickets ft LEFT JOIN units u ON u.id=ft.unit_id LEFT JOIN jobs j ON j.id=ft.job_id LEFT JOIN sites s ON s.id=ft.site_id WHERE ft.invoice_id=? ORDER BY ft.work_date, ft.number`).bind(i.id).all<any>()).results;
  const lines = tks.length ? (await t.db.prepare(`SELECT * FROM ticket_lines WHERE ticket_id IN (${tks.map(() => '?').join(',')}) ORDER BY sort`).bind(...tks.map(x => x.id)).all<any>()).results : [];
  const ms = (await t.db.prepare(`SELECT m.id, m.number, m.work_date, m.shift, m.subtotal, m.checked_by, m.reviewed_by, m.approved_by, p.id project_id, p.number project, p.name project_name FROM master_tickets m JOIN projects p ON p.id=m.project_id WHERE m.invoice_id=? ORDER BY m.work_date, m.shift`).bind(i.id).all<any>()).results;
  const mlines = ms.length ? (await t.db.prepare(`SELECT id, master_id, section, label, what, detail, qty, uom, rate, amount FROM master_ticket_lines WHERE section<>'plan' AND amount<>0 AND master_id IN (${ms.map(() => '?').join(',')}) ORDER BY sort, created_at`).bind(...ms.map(m => m.id)).all<any>()).results : [];
  const covered = await masterTickets(t.db, ms.map(m => m.id));
  const onMaster = new Map<string, string>(); for (const m of ms) for (const tid of covered.get(m.id) ?? []) onMaster.set(tid, m.number);
  const x = extraOf(i), from = i.quote_id ? await t.db.prepare('SELECT q.id, q.number, j.id job_id, j.number job_number FROM quotes q LEFT JOIN jobs j ON j.id=q.job_id WHERE q.id=?').bind(i.quote_id).first<any>() : null;
  return c.json({ ...i, extra: undefined, tax: taxOf(i), company: t.company.name, own_line: i.kind === 'deposit' ? { label: x.label ?? 'Deposit', amount: i.subtotal } : null, credits: x.credits ?? [], from_quote: from,
    masters: ms.map(m => ({ ...m, lines: mlines.filter(l => l.master_id === m.id), tickets: tks.filter(x => covered.get(m.id)?.has(x.id)).map(x => ({ id: x.id, number: x.number, unit_no: x.unit_no, subtotal: x.subtotal })) })),
    tickets: tks.filter(x => !onMaster.has(x.id)).map(x => ({ ...x, lines: lines.filter(l => l.ticket_id === x.id) })) });
});
// Edit an invoice. Dates, PO, reference and notes; the lines come from its work orders.
// The invoice as it was (with its work orders and lines) is kept first, so a sent invoice stays visible as it was sent.
invoices.patch('/:id', async c => {
  const t = need(c, 'billing'); const b = await c.req.json<any>();
  const i = await t.db.prepare('SELECT * FROM invoices WHERE id=?').bind(c.req.param('id')).first<any>(); if (!i) throw new Error('Invoice not found');
  if (i.status === 'void') throw new Error('This invoice is void.');
  const F: [string, string, number][] = [['issue_date', 'Issued', 10], ['due_date', 'Due', 10], ['po', 'PO', 60], ['afe', 'Reference', 60], ['notes', 'Notes', 2000]];
  const changes: string[] = []; const sets: string[] = []; const vals: unknown[] = [];
  for (const [k, label, max] of F) if (b[k] !== undefined && String(b[k]) !== String(i[k] ?? '')) {
    if (k.endsWith('_date') && !/^\d{4}-\d{2}-\d{2}$/.test(String(b[k]))) throw new Error(`${label} must be a date.`);
    changes.push(k === 'notes' ? 'Notes edited' : `${label}: ${i[k] || '(blank)'} to ${b[k] || '(blank)'}`); sets.push(`${k}=?`); vals.push(str(b[k], max));
  }
  if (!changes.length) return c.json({ ok: true, changed: 0 });
  const tks = (await t.db.prepare('SELECT id, number, work_date, subtotal FROM field_tickets WHERE invoice_id=?').bind(i.id).all<any>()).results;
  const lines = tks.length ? (await t.db.prepare(`SELECT ticket_id, label, qty, uom, rate, amount FROM ticket_lines WHERE ticket_id IN (${tks.map(() => '?').join(',')}) ORDER BY sort`).bind(...tks.map(x => x.id)).all<any>()).results : [];
  await keepVersion(t.db, 'invoices', i.id, 'edit', t.actor, changes.join('; '), { sent: i.status !== 'draft', tickets: tks.map(x => ({ ...x, lines: lines.filter(l => l.ticket_id === x.id) })) });
  await t.db.prepare(`UPDATE invoices SET ${sets.join(',')}, updated_at=? WHERE id=?`).bind(...vals, nowIso(), i.id).run();
  await logEvent(t.db, { kind: 'invoice', actor: t.actor, title: `Invoice ${i.number} edited${i.status !== 'draft' ? ' after sending' : ''}`, body: changes.join('\n'), links: [['customer', i.customer_id]] });
  return c.json({ ok: true, changed: changes.length });
});
invoices.post('/:id/status', async c => {
  const t = need(c, 'billing'); const { status } = await c.req.json<{ status: string }>();
  if (!['draft', 'sent', 'paid', 'void'].includes(status)) throw new Error('Unknown status');
  const i = await t.db.prepare('SELECT * FROM invoices WHERE id=?').bind(c.req.param('id')).first<any>(); if (!i) throw new Error('Invoice not found');
  if (i.status === 'void') throw new Error('This invoice is void.');
  await checkDepositMove(t.db, i, status);
  if (status !== i.status) await keepVersion(t.db, 'invoices', i.id, 'edit', t.actor, `Marked ${status}`);
  await t.db.prepare(`UPDATE invoices SET status=?, updated_at=?, paid_at=? WHERE id=?`).bind(status, nowIso(), status === 'paid' ? (i.paid_at || nowIso()) : '', i.id).run();
  if (status === 'void') {
    const tks = (await t.db.prepare('SELECT id FROM field_tickets WHERE invoice_id=?').bind(i.id).all<any>()).results;
    await t.db.batch(tks.map(x => t.db.prepare(`UPDATE field_tickets SET status='approved', invoice_id=NULL, updated_at=? WHERE id=?`).bind(nowIso(), x.id)));
    for (const x of tks) await log(t.db, x.id, t.actor, 'back to ready', `Invoice ${i.number} voided`);
    await t.db.prepare('UPDATE master_tickets SET invoice_id=NULL, updated_at=? WHERE invoice_id=?').bind(nowIso(), i.id).run();
  }
  await logEvent(t.db, { kind: 'invoice', actor: t.actor, title: `Invoice ${i.number} marked ${status}`, links: [['customer', i.customer_id]] });
  return c.json({ ok: true });
});

// ---------------- customer portal ----------------
export const portalTickets = new Hono<Ctx>();
portalTickets.get('/', async c => {
  const t = need(c, 'portal');
  const rows = (await t.db.prepare(`SELECT t.id, t.number, t.status, t.work_date, t.total, t.po, t.afe, t.signed_name, t.dispute_reason, u.unit_no, j.number job_number, s.lsd FROM field_tickets t LEFT JOIN units u ON u.id=t.unit_id LEFT JOIN jobs j ON j.id=t.job_id LEFT JOIN sites s ON s.id=t.site_id WHERE t.customer_id=? AND t.status NOT IN ('draft','void') ORDER BY t.status='submitted' DESC, t.work_date DESC LIMIT 200`).bind(t.customerId).all<any>()).results;
  const inv = (await t.db.prepare(`SELECT id, number, status, issue_date, due_date, total, po, afe, pay_token FROM invoices WHERE customer_id=? AND status IN ('sent','paid') ORDER BY issue_date DESC LIMIT 60`).bind(t.customerId).all<any>()).results;
  // A sent invoice with a pay link offers "Pay online" (the link's own page checks what is owed; ops/payments.ts).
  return c.json({ tickets: rows.map(r => ({ ...r, status_label: r.status === 'submitted' ? 'Needs your approval' : STATUS_LABEL[r.status] })), invoices: inv.map(({ pay_token, ...i }) => ({ ...i, pay_url: i.status === 'sent' && pay_token ? `/pay/${pay_token}` : null })) });
});
async function portalTicket(t: Tenant, id: string) {
  const tk = await full(t.db, id);
  if (!tk || tk.customer_id !== t.customerId || ['draft', 'void'].includes(tk.status)) throw Object.assign(new Error('Work order not found'), { status: 404 });
  return tk;
}
portalTickets.get('/:id', async c => { const t = need(c, 'portal'); return c.json(publicView(await portalTicket(t, c.req.param('id')))); });
portalTickets.get('/:id/photos/:pid', async c => { const t = need(c, 'portal'); const tk = await portalTicket(t, c.req.param('id')); const p = await t.db.prepare('SELECT data FROM ticket_photos WHERE id=? AND ticket_id=?').bind(c.req.param('pid'), tk.id).first<any>(); return p ? imgResponse(p.data) : c.text('Not found', 404); });
portalTickets.post('/batch-approve', async c => {
  const t = need(c, 'portal'); const { ids, name } = await c.req.json() as { ids: string[]; name: string }; let n = 0;
  for (const id of (ids ?? []).slice(0, 100)) { const tk = await portalTicket(t, id).catch(() => null); if (tk?.status === 'submitted') { await setSigned(t.db, tk, str(name, 80) || t.actor, '', 'portal', t.actor); n++; } }
  if (n) await tellOffice(c.env, t, `${n} ticket${n > 1 ? 's' : ''} approved in the portal`, t.actor, '/tickets?status=signed');
  return c.json({ approved: n });
});
portalTickets.post('/:id/approve', async c => {
  const t = need(c, 'portal'); const tk = await portalTicket(t, c.req.param('id'));
  if (tk.status !== 'submitted') throw new Error(`Already ${STATUS_LABEL[tk.status].toLowerCase()}.`);
  const { name, data } = await c.req.json() as { name?: string; data?: string };
  await setSigned(t.db, tk, str(name, 80) || t.actor, data ?? '', 'portal', t.actor);
  await tellOffice(c.env, t, `Work order ${tk.number} approved`, `${tk.customer} · ${str(name, 40) || t.actor}`, `/tickets/${tk.id}`);
  return c.json({ ok: true });
});
portalTickets.post('/:id/dispute', async c => {
  const t = need(c, 'portal'); const tk = await portalTicket(t, c.req.param('id'));
  if (tk.status !== 'submitted') throw new Error(`Already ${STATUS_LABEL[tk.status].toLowerCase()}.`);
  const { reason } = await c.req.json<{ reason: string }>(); if (!words(reason)) throw new Error('Say what’s wrong so the office can fix it.');
  await t.db.prepare(`UPDATE field_tickets SET status='disputed', dispute_reason=?, updated_at=? WHERE id=?`).bind(words(reason), nowIso(), tk.id).run();
  await log(t.db, tk.id, t.actor, 'disputed by the customer', words(reason));
  await tellOffice(c.env, t, `Work order ${tk.number} disputed`, `${tk.customer}: ${words(reason)}`, `/tickets/${tk.id}`);
  return c.json({ ok: true });
});

// ---------------- public approval link (no sign-in) ----------------
export const approveLink = new Hono<{ Bindings: Env }>();
async function byToken(env: Env, token: string) {
  const [companyId] = token.split('~');
  if (!companyId || token.length < 30) throw Object.assign(new Error('This link isn’t valid.'), { status: 404 });
  const x = await openCompany(env, companyId), co: any = x?.co, db = x?.db;
  if (!db) throw Object.assign(new Error('This link isn’t valid.'), { status: 404 });
  const row = await db.prepare('SELECT id FROM field_tickets WHERE approval_token=?').bind(token).first<any>();
  if (!row) throw Object.assign(new Error('This link has expired or was replaced by a newer one.'), { status: 404 });
  return { db, company: co.name as string, companyId: co.id as string, tk: (await full(db, row.id))! };
}
approveLink.onError((e, c) => c.json({ error: e.message }, ((e as any).status ?? 400) as any));
approveLink.get('/:token', async c => { const { company, tk } = await byToken(c.env, c.req.param('token')); return c.json({ company, currency: cur(), ticket: publicView(tk) }); });
approveLink.get('/:token/photos/:pid', async c => { const { db, tk } = await byToken(c.env, c.req.param('token')); const p = await db.prepare('SELECT data FROM ticket_photos WHERE id=? AND ticket_id=?').bind(c.req.param('pid'), tk.id).first<any>(); return p ? imgResponse(p.data) : c.text('Not found', 404); });
approveLink.post('/:token', async c => {
  const { db, tk, companyId } = await byToken(c.env, c.req.param('token'));
  if (tk.status !== 'submitted') throw new Error(`This work order is already ${STATUS_LABEL[tk.status].toLowerCase()}.`);
  const b = await c.req.json<{ decision: 'approve' | 'dispute'; name: string; reason?: string; data?: string }>();
  const name = str(b.name, 80); if (!name) throw new Error('Type your name.');
  const who = `${name} (${tk.approval_email || 'email link'})`;
  if (b.decision === 'dispute') {
    if (!words(b.reason)) throw new Error('Say what’s wrong so they can fix it.');
    await db.prepare(`UPDATE field_tickets SET status='disputed', dispute_reason=?, updated_at=? WHERE id=?`).bind(words(b.reason), nowIso(), tk.id).run();
    await log(db, tk.id, who, 'disputed by the customer', words(b.reason));
  } else await setSigned(db, tk, name, b.data ?? '', 'email', who);
  const rows = (await c.env.DB.prepare(`SELECT user_id FROM memberships WHERE company_id=? AND role IN ('owner','office')`).bind(companyId).all<any>()).results;
  for (const r of rows) await pushToUser(c.env, r.user_id, { title: `Work order ${tk.number} ${b.decision === 'dispute' ? 'disputed' : 'approved'}`, body: `${tk.customer} · ${name}`, url: `/tickets/${tk.id}` }).catch(() => 0);
  return c.json({ ok: true });
});

// ---------------- shared ----------------
function imgResponse(data: string) {
  const m = /^data:([^;]+);base64,(.*)$/.exec(data); if (!m) return new Response('Bad image', { status: 500 });
  const bin = Uint8Array.from(atob(m[2]), ch => ch.charCodeAt(0));
  return new Response(bin, { headers: { 'content-type': m[1], 'cache-control': 'private, max-age=86400' } });
}
function csv(c: Context<any>, name: string, head: string[], rows: unknown[][]) {
  const cell = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return new Response([head, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n', { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"` } });
}

// ---------------- sample data ----------------
/** Work orders for the sample company's finished jobs, spread across every stage, plus a few invoices. */
export async function seedSampleTickets(t: Tenant) {
  const db = t.db; await ensurePriceBook(db, true);
  if (((await db.prepare('SELECT COUNT(*) n FROM field_tickets').first<{ n: number }>())?.n ?? 0) > 0) return;
  const today = localToday(t.company.timezone);
  const custs = (await db.prepare('SELECT id, name FROM customers WHERE sample=1 ORDER BY name LIMIT 3').all<any>()).results;
  const now = nowIso();
  // A couple of customer-specific rates, so the price book shows how overrides work.
  const own: [string, string, string, string, string, number][] = [['VAN', 'Service van and technician (agreement rate)', 'equipment', 'van', 'hr', 125], ['SCALETRUCK', 'Scale test truck with weights (agreement rate)', 'equipment', 'scaletruck', 'hr', 275]];
  if (custs[0]) await db.batch([
    ...own.map(([code, label, kind, ut, uom, rate]) => db.prepare('INSERT INTO price_items (id,customer_id,code,label,kind,unit_type,uom,rate,active,sample,created_at) VALUES (?,?,?,?,?,?,?,?,1,1,?)').bind(nid('pi'), custs[0].id, code, label, kind, ut, uom, rate, now)),
    db.prepare('UPDATE customers SET requires_po=1 WHERE id=?').bind(custs[0].id),
  ]);
  const bks = (await db.prepare(`SELECT b.id, b.start_at, j.id job_id, j.status FROM bookings b JOIN jobs j ON j.id=b.job_id WHERE b.kind='job' AND j.sample=1 AND b.start_at < ? AND j.status IN ('complete','ticketed') ORDER BY b.start_at`).bind(today + 'T00:00').all<any>()).results;
  const made: { id: string; job_id: string; customer_id: string; status: string; date: string }[] = [];
  let i = 0;
  const sys: Tenant = { ...t, actor: 'Field crew' } as Tenant;
  for (const b of bks.slice(-70)) {
    i++;
    if (i % 11 === 0) continue;   // a few finished jobs nobody ticketed: the money that leaks
    const d = await draftFromBooking(db, b.id).catch(() => null); if (!d) continue;
    if (!d.po) d.po = `PO-${4100 + (i * 37) % 900}`;
    if (i % 9 === 0 && d.lines[0]) d.lines[0].qty = Math.round((d.lines[0].qty + 1.5) * 4) / 4;    // hours that don't match the board
    if (i % 13 === 0 && d.lines[0]) d.lines[0].rate = d.lines[0].rate + 15;                         // a rate someone typed over
    const r = await insertTicket(sys, { ...d, tax: GST5 }, null);
    const age = Math.round((Date.parse(today) - Date.parse(d.work_date)) / 86400_000);
    // Oldest third invoiced, then ready to invoice, then customer-approved; the newest still with the team or the customer.
    const pos = (i - 1) / Math.max(1, Math.min(70, bks.length) - 1);
    let status = b.status === 'complete' || pos > 0.86 ? (age <= 1 || pos > 0.95 ? 'draft' : 'submitted') : pos < 0.34 ? 'invoiced' : pos < 0.55 ? 'approved' : i % 5 === 0 ? 'disputed' : 'signed';
    if (status !== 'draft') {
      const signer = (SVC_SIGNERS)[i % 5];
      const via = ['onsite', 'onsite', 'email', 'portal'][i % 4];
      if (['signed', 'approved', 'invoiced'].includes(status)) await db.prepare(`UPDATE field_tickets SET status='signed', signed_name=?, signed_at=?, signed_via=?, sample=1 WHERE id=?`).bind(signer, `${d.work_date}T${d.end_at.slice(11) || '17:00'}:00.000Z`, via, r.id).run();
      if (status === 'submitted') await db.prepare(`UPDATE field_tickets SET status='submitted', approval_token=?, sample=1 WHERE id=?`).bind(`${t.company.id}~${crypto.randomUUID().replace(/-/g, '')}`, r.id).run();
      if (status === 'disputed') await db.prepare(`UPDATE field_tickets SET status='disputed', dispute_reason=?, sample=1 WHERE id=?`).bind(SVC_DISPUTE, r.id).run();
      if (status === 'approved' || status === 'invoiced') await db.prepare(`UPDATE field_tickets SET status='approved', approved_by='Office', approved_at=? WHERE id=?`).bind(now, r.id).run();
    }
    await db.prepare('UPDATE field_tickets SET sample=1 WHERE id=?').bind(r.id).run();
    made.push({ id: r.id, job_id: b.job_id, customer_id: d.customer_id, status, date: d.work_date });
  }
  // Invoice the oldest approved ones through the real path.
  const old = made.filter(m => m.status === 'invoiced');
  if (old.length) {
    for (const inv of await makeInvoices({ ...t, actor: 'Office' } as Tenant, old.map(o => o.id))) await db.prepare(`UPDATE invoices SET status=?, sample=1 WHERE id=?`).bind(Math.random() < 0.5 ? 'paid' : 'sent', inv.id).run();
  }
  await db.prepare(`UPDATE ticket_log SET actor='Field crew' WHERE ticket_id IN (SELECT id FROM field_tickets WHERE sample=1) AND action='created'`).run();
}
export async function clearSampleTickets(db: D1Database) {
  await db.batch([
    db.prepare('DELETE FROM ticket_lines WHERE ticket_id IN (SELECT id FROM field_tickets WHERE sample=1 OR job_id IN (SELECT id FROM jobs WHERE sample=1))'),
    db.prepare('DELETE FROM ticket_photos WHERE ticket_id IN (SELECT id FROM field_tickets WHERE sample=1 OR job_id IN (SELECT id FROM jobs WHERE sample=1))'),
    db.prepare('DELETE FROM ticket_log WHERE ticket_id IN (SELECT id FROM field_tickets WHERE sample=1 OR job_id IN (SELECT id FROM jobs WHERE sample=1))'),
    db.prepare('DELETE FROM field_tickets WHERE sample=1 OR job_id IN (SELECT id FROM jobs WHERE sample=1)'),
    db.prepare('DELETE FROM invoices WHERE sample=1'),
    db.prepare('DELETE FROM price_items WHERE sample=1 AND customer_id<>\'\''),
  ]);
}
