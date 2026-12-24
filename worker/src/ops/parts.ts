// Parts, from the shelf to the supplier (Rylee, 2026-12-16): scan a part out to a unit or a job, see what next week's booked
// work will run short of, compare the saved price sheets, and draft the orders for a person to approve.
//   Scan     a part's own label (/t/<code>), the maker's barcode once it is linked, or the part number typed in.
//   Out      one statement takes it off the shelf, so two people scanning at once can't both take the last one. More than the
//            shelf says is refused unless the person says they have it in their hand; then the count goes below zero to be fixed.
//   Needs    the load list of each booking, else the usual parts for that type of unit, else nothing, and those jobs are named.
//   Compare  the cheapest supplier with ENOUGH for the order, not just some. Prices only come from a saved sheet or the last cost.
//   Orders   drafts only. Approving and emailing one is a press on the purchase order (purchasing.ts).
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need, can, isCrew, type Tenant } from './tenant';
import { localToday } from './sample';
import { addDays, daysBetween } from './finance';
import { logEvent } from './timeline';
import { keepVersion } from './versions';
import { todaysStops } from './field';
import { priceRows } from './records';
import { createPo } from './purchasing';
import { typed, words } from '../asktext';
import { PRODUCT } from '../brand.ts';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const parts = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 10)}`;
const nowIso = () => new Date().toISOString();
const str = typed;
const r2 = (n: number) => Math.round(n * 100) / 100;
const qtyOf = (v: unknown) => { const n = Number(String(v ?? '').replace(/[,\s]/g, '')); if (!Number.isFinite(n) || n <= 0 || n > 100000) throw fail('Enter how many.'); return r2(n); };
const md = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const all = <T = any>(t: Tenant, sql: string, ...a: unknown[]) => t.db.prepare(sql).bind(...a).all<T>().then(r => r.results);
const office = (t: Tenant) => can(t.role, 'fleet.write') || can(t.role, 'billing');
const plain = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// ---------------- what was scanned ----------------
const CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const randomCode = () => [...crypto.getRandomValues(new Uint8Array(6))].map(x => CHARS[x % CHARS.length]).join('');
async function freeCode(t: Tenant) {
  for (let i = 0; i < 20; i++) { const c = randomCode(); if (!await t.db.prepare('SELECT 1 FROM assets WHERE code=? UNION ALL SELECT 1 FROM items WHERE code=?').bind(c, c).first()) return c; }
  throw fail('Could not make a label code. Try again.');
}
/** The text a camera read: our own label is a link, so only what follows /t/ counts. A 12-digit UPC reads as 13 digits with a 0 in front on some phones. */
export function scanned(raw: unknown) {
  const s = str(raw, 300), m = /\/t\/([^/?#\s]+)/.exec(s); let code = m ? m[1] : s;
  try { code = decodeURIComponent(code); } catch { /* as it was */ }
  return /^0\d{12}$/.test(code) ? code.slice(1) : code.slice(0, 80);
}
async function stockOf(t: Tenant, itemId: string) {
  return all(t, `SELECT s.place_id, s.qty, COALESCE(a.name, u.unit_no, s.place_id) place, CASE WHEN u.id IS NULL THEN 0 ELSE 1 END on_truck FROM stock s LEFT JOIN assets a ON a.id=s.place_id LEFT JOIN units u ON u.id=s.place_id WHERE s.item_id=? AND s.qty<>0 ORDER BY on_truck, s.qty DESC`, itemId);
}
async function itemCard(t: Tenant, i: any) {
  const stock = await stockOf(t, i.id), total = r2(stock.reduce((n, s) => n + Number(s.qty), 0));
  return { id: i.id, sku: i.sku, name: i.name, uom: i.uom, code: i.code, min_qty: i.min_qty, total, low: i.min_qty > 0 && total <= i.min_qty, stock, from: i.bin_id && stock.some(s => s.place_id === i.bin_id && s.qty > 0) ? i.bin_id : stock.find(s => !s.on_truck && s.qty > 0)?.place_id ?? stock[0]?.place_id ?? i.bin_id ?? '' };
}
parts.get('/find', async c => {
  const t = need(c, 'ops.read'); const code = scanned(c.req.query('code')), id = str(c.req.query('id'), 60); if (!code && !id) throw fail('Nothing was scanned.');
  const one = (sql: string, ...a: unknown[]) => t.db.prepare(sql).bind(...a).first<any>();
  const item = id ? await itemBy(t, id) : await one("SELECT * FROM items WHERE code=? AND code<>''", code.toUpperCase()) ?? await one('SELECT i.* FROM item_barcodes b JOIN items i ON i.id=b.item_id WHERE b.barcode=?', code) ?? await one("SELECT * FROM items WHERE LOWER(sku)=LOWER(?) AND sku<>''", code);
  if (item) return c.json({ kind: 'item', item: await itemCard(t, item) });
  const a = await one("SELECT a.id, a.code, a.kind, a.name, a.unit_id, u.unit_no FROM assets a LEFT JOIN units u ON u.id=a.unit_id WHERE a.code=? AND a.status<>'retired'", plain(code));
  if (a?.unit_id) return c.json({ kind: 'unit', unit: { id: a.unit_id, unit_no: a.unit_no } });
  const u = await one("SELECT id, unit_no FROM units WHERE LOWER(unit_no)=LOWER(?) AND status<>'retired'", code);
  if (u) return c.json({ kind: 'unit', unit: u });
  if (a && (a.kind === 'bin' || a.kind === 'location')) return c.json({ kind: 'place', place: { id: a.id, name: a.name }, items: await all(t, 'SELECT i.id, i.name, i.sku, i.uom, s.qty FROM stock s JOIN items i ON i.id=s.item_id WHERE s.place_id=? AND s.qty<>0 ORDER BY i.name', a.id) });
  if (a) return c.json({ kind: 'asset', asset: { code: a.code, name: a.name } });
  return c.json({ kind: 'unknown', code, can_link: office(t) });
});
/** What the scan screen offers before anything is scanned: units, jobs, parts by name, and what this person just took. */
parts.get('/scan', async c => {
  const t = need(c, 'tickets.write'); const today = localToday(t.company.timezone);
  const [units, items, mine, jobs, recent] = await Promise.all([
    all(t, "SELECT id, unit_no, type FROM units WHERE status<>'retired' ORDER BY unit_no"),
    all(t, 'SELECT i.id, i.name, i.sku, i.uom, COALESCE((SELECT SUM(qty) FROM stock s WHERE s.item_id=i.id),0) total FROM items i ORDER BY i.name'),
    t.personId ? todaysStops(t, t.personId, today) : Promise.resolve([] as any[]),
    isCrew(t.role) ? Promise.resolve([] as any[]) : all(t, "SELECT j.id, j.number, c.name customer FROM jobs j JOIN customers c ON c.id=j.customer_id WHERE j.status NOT IN ('cancelled','invoiced') AND j.req_date>=? AND j.req_date<=? ORDER BY j.req_date, j.number LIMIT 200", addDays(today, -14), addDays(today, 14)),
    lastOuts(t, t.personId ? 'm.person_id=?' : 'm.actor=?', t.personId ?? t.actor, 8),
  ]);
  const list = new Map<string, any>(); for (const s of mine) if (s.job_id) list.set(s.job_id, { id: s.job_id, number: s.number, customer: s.customer, mine: true }); for (const j of jobs) if (!list.has(j.id)) list.set(j.id, j);
  return c.json({ units, items, jobs: [...list.values()], recent });
});
const lastOuts = (t: Tenant, where: string, arg: unknown, n: number) => all(t, `SELECT m.id, m.item_id, m.qty, m.at, m.actor, i.name item, i.uom, u.unit_no, j.number job_number FROM stock_moves m JOIN items i ON i.id=m.item_id LEFT JOIN units u ON u.id=m.unit_id LEFT JOIN jobs j ON j.id=m.job_id WHERE m.kind='use' AND m.undone_at='' AND ${where} ORDER BY m.at DESC LIMIT ${n}`, arg);

// ---------------- taking a part out ----------------
/** Adds to a place in one statement; a place not stocked before gets its row. */
export const addStock = (db: D1Database, item: string, place: string, delta: number, counted = '') =>
  db.prepare("INSERT INTO stock (id,item_id,place_id,qty,counted_at) VALUES (?,?,?,?,?) ON CONFLICT (id) DO UPDATE SET qty=stock.qty+excluded.qty, counted_at=CASE WHEN excluded.counted_at='' THEN stock.counted_at ELSE excluded.counted_at END").bind(`${item}|${place}`, item, place, delta, counted).run();

export async function takeOut(t: Tenant, it: any, b: { qty: unknown; from?: string; unit_id?: string; job_id?: string; note?: string; anyway?: boolean }) {
  const qty = qtyOf(b.qty);
  const unit = b.unit_id ? await t.db.prepare("SELECT id, unit_no FROM units WHERE id=? AND status<>'retired'").bind(b.unit_id).first<any>() : null; if (b.unit_id && !unit) throw fail('Unit not found.', 404);
  const job = b.job_id ? await t.db.prepare('SELECT id, number, customer_id, status FROM jobs WHERE id=?').bind(b.job_id).first<any>() : null; if (b.job_id && !job) throw fail('Job not found.', 404);
  if (job?.status === 'cancelled') throw fail(`${job.number} is cancelled.`);
  if (!unit && !job) throw fail('Say which unit or job it is for.');
  const from = b.from || (await itemCard(t, it)).from; if (!from) throw fail(`${it.name} has never been counted in anywhere. Ask the office to count it first.`);
  if (!await t.db.prepare('SELECT 1 FROM assets WHERE id=? UNION ALL SELECT 1 FROM units WHERE id=?').bind(from, from).first()) throw fail('Where did it come from?');
  const got = await t.db.prepare('UPDATE stock SET qty=qty-? WHERE id=? AND qty>=?').bind(qty, `${it.id}|${from}`, qty).run();
  if (!got.meta.changes) {
    const here = (await stockOf(t, it.id)).find(s => s.place_id === from);
    if (!b.anyway) throw Object.assign(fail(`${PRODUCT} shows ${here ? r2(here.qty) : 0} ${it.uom === 'each' ? '' : `${it.uom} of `}${it.name} ${here ? `at ${here.place}` : 'there'}.`, 409), { short: true });
    await addStock(t.db, it.id, from, -qty);
  }
  const id = nid('sm'), now = nowIso();
  await t.db.prepare("INSERT INTO stock_moves (id,item_id,from_place,to_place,qty,job_id,unit_id,person_id,kind,actor,note,at) VALUES (?,?,?,NULL,?,?,?,?,'use',?,?,?)").bind(id, it.id, from, qty, job?.id ?? null, unit?.id ?? null, t.personId, t.actor, words(b.note), now).run();
  const where = [unit?.unit_no, job?.number].filter(Boolean).join(', ');
  await logEvent(t.db, { kind: 'stock', actor: t.actor, title: `${qty} ${it.uom === 'each' ? '' : `${it.uom} `}${it.name} used on ${where}`, body: words(b.note) || (it.unit_cost && can(t.role, 'billing') ? `$${Math.round(qty * it.unit_cost).toLocaleString('en-CA')} at cost` : ''), links: [['unit', unit?.id], ['job', job?.id], ['customer', job?.customer_id]] });
  const card = await itemCard(t, it);
  return { id, qty, where, item: card, below_zero: card.stock.some(s => s.qty < 0) };
}
const itemBy = async (t: Tenant, id: unknown) => { const it = await t.db.prepare('SELECT * FROM items WHERE id=?').bind(str(id, 60)).first<any>(); if (!it) throw fail('Part not found.', 404); return it; };
parts.post('/out', async c => {
  const t = need(c, 'tickets.write'); const b = await c.req.json<any>(); const it = await itemBy(t, b.item_id);
  try { return c.json(await takeOut(t, it, b)); } catch (e: any) { if (e.short) return c.json({ error: e.message, short: true }, 409); throw e; }
});
/** A wrong scan, put back. The person who took it, within a day; the office any time. It happens once. */
parts.post('/out/:id/undo', async c => {
  const t = need(c, 'tickets.write');
  const m = await t.db.prepare("SELECT m.*, i.name item, i.uom, u.unit_no, j.number job_number FROM stock_moves m JOIN items i ON i.id=m.item_id LEFT JOIN units u ON u.id=m.unit_id LEFT JOIN jobs j ON j.id=m.job_id WHERE m.id=? AND m.kind='use'").bind(c.req.param('id')).first<any>(); if (!m) throw fail('That scan was not found.', 404);
  const own = t.personId ? m.person_id === t.personId : m.actor === t.actor;
  if (!office(t) && !(own && Date.now() - Date.parse(m.at) < 86400_000)) throw fail('Only the person who took it, within a day, or the office can put it back.', 403);
  const r = await t.db.prepare("UPDATE stock_moves SET undone_at=? WHERE id=? AND undone_at=''").bind(nowIso(), m.id).run(); if (!r.meta.changes) throw fail('That one is already put back.', 409);
  await addStock(t.db, m.item_id, m.from_place, Number(m.qty));
  await logEvent(t.db, { kind: 'stock', actor: t.actor, title: `${m.qty} ${m.uom === 'each' ? '' : `${m.uom} `}${m.item} put back, not used on ${[m.unit_no, m.job_number].filter(Boolean).join(', ')}`, links: [['unit', m.unit_id], ['job', m.job_id]] });
  return c.json({ ok: true, item: await itemCard(t, await itemBy(t, m.item_id)) });
});
/** What went onto one unit or job, for their pages. */
parts.get('/used', async c => {
  const t = need(c, 'ops.read'); const unit = c.req.query('unit'), job = c.req.query('job'); if (!unit && !job) throw fail('Say which unit or job.');
  return c.json({ used: await lastOuts(t, unit ? 'm.unit_id=?' : 'm.job_id=?', unit || job, 60) });
});

// ---------------- labels, barcodes and the part itself ----------------
parts.post('/labels', async c => {
  const t = c.get('tenant'); if (!office(t)) throw fail('Only the owner, dispatch and office make labels.', 403);
  const rows = await all(t, "SELECT id FROM items WHERE code=''"); let made = 0;
  for (const i of rows) made += (await t.db.prepare("UPDATE items SET code=? WHERE id=? AND code=''").bind(await freeCode(t), i.id).run()).meta.changes;
  return c.json({ made, items: await all(t, 'SELECT id, sku, name, code FROM items ORDER BY name') });
});
parts.post('/items/:id/barcode', async c => {
  const t = c.get('tenant'); if (!office(t)) throw fail('Only the owner, dispatch and office link a barcode to a part.', 403);
  const it = await itemBy(t, c.req.param('id')), code = scanned((await c.req.json<any>()).barcode); if (code.length < 4) throw fail('That barcode is too short.');
  const had = await t.db.prepare('SELECT b.item_id, i.name FROM item_barcodes b JOIN items i ON i.id=b.item_id WHERE b.barcode=?').bind(code).first<any>();
  if (had && had.item_id !== it.id) throw fail(`That barcode is already on ${had.name}.`, 409);
  if (!had) await t.db.prepare('INSERT INTO item_barcodes (barcode,item_id,created_by,created_at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING').bind(code, it.id, t.actor, nowIso()).run();
  return c.json({ ok: true, item: await itemCard(t, it) });
});
parts.patch('/items/:id', async c => {
  const t = c.get('tenant'); if (!office(t)) throw fail('Only the owner, dispatch and office change a part.', 403);
  const it = await itemBy(t, c.req.param('id')), b = await c.req.json<any>(), n = (v: unknown, d: number) => { if (v === undefined) return d; const x = Number(String(v).replace(/[$,\s]/g, '') || 0); if (!Number.isFinite(x) || x < 0 || x > 1e6) throw fail('Use a number, zero or more.'); return r2(x); };
  const name = b.name === undefined ? it.name : str(b.name, 120); if (!name) throw fail('Name the part.');
  const v = [str(b.sku ?? it.sku, 40), name, str(b.uom ?? it.uom, 20) || 'each', n(b.min_qty, it.min_qty), n(b.reorder_qty, it.reorder_qty), n(b.unit_cost, it.unit_cost), str(b.supplier ?? it.supplier, 120)];
  await keepVersion(t.db, 'items', it.id, 'edit', t.actor);
  await t.db.prepare('UPDATE items SET sku=?, name=?, uom=?, min_qty=?, reorder_qty=?, unit_cost=?, supplier=?, updated_at=? WHERE id=?').bind(...v, nowIso(), it.id).run();
  return c.json({ ok: true });
});

// ---------------- usual parts for a type of unit ----------------
parts.get('/usual', async c => {
  const t = need(c, 'ops.read');
  return c.json({ usual: await all(t, 'SELECT p.*, i.name item, i.sku, i.uom, ut.label type_label FROM usual_parts p JOIN items i ON i.id=p.item_id LEFT JOIN unit_types ut ON ut.code=p.unit_type ORDER BY ut.label, i.name'), types: await all(t, 'SELECT code, label FROM unit_types ORDER BY sort, label'), can_edit: office(t) });
});
parts.put('/usual', async c => {
  const t = c.get('tenant'); if (!office(t)) throw fail('Only the owner, dispatch and office set the usual parts.', 403);
  const b = await c.req.json<any>(), it = await itemBy(t, b.item_id); const type = await t.db.prepare('SELECT code FROM unit_types WHERE code=?').bind(str(b.unit_type, 60)).first<any>(); if (!type) throw fail('Pick a type of unit.');
  const id = `${type.code}|${it.id}`, had = await t.db.prepare('SELECT id FROM usual_parts WHERE id=?').bind(id).first();
  if (had) await keepVersion(t.db, 'usual_parts', id, Number(b.qty) === 0 ? 'remove' : 'edit', t.actor);
  if (Number(b.qty) === 0) { await t.db.prepare('DELETE FROM usual_parts WHERE id=?').bind(id).run(); return c.json({ ok: true, removed: !!had }); }
  const now = nowIso();
  await t.db.prepare('INSERT INTO usual_parts (id,unit_type,item_id,qty,per,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (id) DO UPDATE SET qty=excluded.qty, per=excluded.per, updated_at=excluded.updated_at').bind(id, type.code, it.id, qtyOf(b.qty), b.per === 'job' ? 'job' : 'day', t.actor, now, now).run();
  return c.json({ ok: true, id });
});

// ---------------- what booked work will run short of ----------------
/** Monday to Sunday of next week. */
export function nextWeek(today: string) { const dow = (new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7, from = addDays(today, 7 - dow); return { from, to: addDays(from, 6) }; }
interface Choice { supplier: string; price: number; in_stock: number | null; lead_days: number | null; sheet: string; enough: boolean; late: boolean }

export async function partNeeds(t: Tenant, from: string, to: string) {
  const today = localToday(t.company.timezone), start = today < from ? today : from;
  const [items, stock, books, loose, loads, usual, ordered, sheets] = await Promise.all([
    all(t, 'SELECT * FROM items ORDER BY name'), all(t, 'SELECT item_id, SUM(qty) qty FROM stock GROUP BY item_id'),
    all(t, "SELECT b.id, b.job_id, b.start_at, b.end_at, u.unit_no, u.type, j.number, c.name customer FROM bookings b JOIN units u ON u.id=b.unit_id JOIN jobs j ON j.id=b.job_id JOIN customers c ON c.id=j.customer_id WHERE b.kind='job' AND b.start_at<? AND b.end_at>=? AND j.status NOT IN ('complete','ticketed','invoiced','cancelled') ORDER BY b.start_at", to + 'T24', start + 'T00:00'),
    all(t, "SELECT j.id job_id, j.number, j.req_date, j.needs, c.name customer FROM jobs j JOIN customers c ON c.id=j.customer_id WHERE j.status IN ('requested','scheduled') AND j.req_date>=? AND j.req_date<=? AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.job_id=j.id) ORDER BY j.req_date", start, to),
    all(t, "SELECT booking_id, ref_id, qty FROM loadout_items WHERE kind='item' AND status<>'returned'"),
    all(t, 'SELECT unit_type, item_id, qty, per FROM usual_parts'),
    all(t, "SELECT l.item_id, SUM(CASE WHEN l.qty>l.received_qty THEN l.qty-l.received_qty ELSE 0 END) qty FROM po_lines l JOIN purchase_orders po ON po.id=l.po_id WHERE l.item_id IS NOT NULL AND po.status IN ('draft','approved','issued') GROUP BY l.item_id"),
    priceRows(t),
  ]);
  const have = new Map(stock.map(s => [s.item_id, Number(s.qty)])), coming = new Map(ordered.map(s => [s.item_id, Number(s.qty)]));
  const uses = new Map<string, { day: string; qty: number; job_id: string; job: string; customer: string; unit: string; from: string }[]>(), bare = new Map<string, any>(), seen = new Set<string>();
  const want = (item: string, u: any) => uses.set(item, [...(uses.get(item) ?? []), u]);
  const plan = (w: { id?: string; type: string; n: number; unit: string; job_id: string; number: string; customer: string; first: string; last: string }) => {
    const first = w.first < start ? start : w.first, last = w.last > to ? to : w.last, days = daysBetween(first, last) + 1; if (days < 1) return;
    const load = loads.filter(l => w.id && l.booking_id === w.id), base = { day: first, job_id: w.job_id, job: w.number, customer: w.customer, unit: w.unit }; let any = false;
    for (const l of load) { any = true; want(l.ref_id, { ...base, qty: Number(l.qty), from: 'load list' }); }
    for (const p of usual) if (p.unit_type === w.type && !load.some(l => l.ref_id === p.item_id)) { any = true; if (p.per === 'day') for (let i = 0; i < days; i++) want(p.item_id, { ...base, day: addDays(first, i), qty: Number(p.qty) * w.n, from: 'usual parts' }); else want(p.item_id, { ...base, qty: Number(p.qty) * w.n, from: 'usual parts' }); }
    if (last >= from) { seen.add(w.job_id); if (any) bare.set(w.job_id, null); else if (!bare.has(w.job_id)) bare.set(w.job_id, { id: w.job_id, number: w.number, customer: w.customer, day: first }); }
  };
  for (const b of books) plan({ id: b.id, type: b.type, n: 1, unit: b.unit_no, job_id: b.job_id, number: b.number, customer: b.customer, first: b.start_at.slice(0, 10), last: b.end_at.slice(0, 10) });
  for (const j of loose) { let ns: any[] = []; try { ns = JSON.parse(j.needs || '[]'); } catch { /* none */ } if (!ns.length) ns = [{ type: '', qty: 1 }]; for (const n of ns) plan({ type: String(n.type), n: Number(n.qty) || 1, unit: 'no unit booked yet', job_id: j.job_id, number: j.number, customer: j.customer, first: j.req_date, last: j.req_date }); }
  const rows = items.map(i => {
    const on = r2(have.get(i.id) ?? 0), u = (uses.get(i.id) ?? []).sort((a, b) => a.day.localeCompare(b.day)), before = r2(u.filter(x => x.day < from).reduce((n, x) => n + x.qty, 0)), during = r2(u.filter(x => x.day >= from).reduce((n, x) => n + x.qty, 0));
    const left = r2(on - before - during), min = Number(i.min_qty) || 0, on_order = r2(coming.get(i.id) ?? 0), short = left < 0 || (min > 0 && left <= min);
    let run = on, runs_out = ''; for (const x of u) { run -= x.qty; if (run < 0) { runs_out = x.day; break; } }
    const after = left + on_order, order = short && (after < 0 || (min > 0 && after <= min)) ? Math.ceil(Math.max(Number(i.reorder_qty) || 0, min > 0 ? min - after + 1 : -after)) : 0;
    const jobs = new Map<string, any>(); for (const x of u) if (x.day >= from) { const k = `${x.job_id}|${x.unit}|${x.from}`, o = jobs.get(k); if (o) o.qty = r2(o.qty + x.qty); else jobs.set(k, { job_id: x.job_id, job: x.job, customer: x.customer, unit: x.unit, day: x.day, qty: x.qty, from: x.from }); }
    const by = runs_out || u.find(x => x.day >= from)?.day || from;
    const offers = order ? compare(i, order, sheets, today, by) : null;
    return { id: i.id, name: i.name, sku: i.sku, uom: i.uom, on_hand: on, min_qty: min, before, needed: during, left, on_order, short, runs_out, order, needed_by: by, jobs: [...jobs.values()], ...(offers ? offers : { choices: [], pick: null, why: '' }) };
  });
  return { from, to, today, short: rows.filter(r => r.short).sort((a, b) => (a.runs_out || '9').localeCompare(b.runs_out || '9') || a.left - b.left || a.name.localeCompare(b.name)), jobs: seen.size, jobs_without_parts: [...bare.values()].filter(Boolean), usual: (await all(t, 'SELECT p.qty, p.per, i.name item, COALESCE(ut.label, p.unit_type) type_label FROM usual_parts p JOIN items i ON i.id=p.item_id LEFT JOIN unit_types ut ON ut.code=p.unit_type ORDER BY ut.label, i.name')).map((u: any) => `${u.type_label}: ${u.qty} ${u.item} a ${u.per}`), sheets: [...new Set(sheets.map((s: any) => s.sheet))] };
}
/** Every supplier's price for one part, and the one to order from: cheapest with enough for the whole order. */
export function compare(i: any, qty: number, sheets: any[], today: string, by: string): { choices: Choice[]; pick: Choice | null; why: string } {
  const code = plain(i.sku), name = String(i.name).trim().toLowerCase(), best = new Map<string, Choice>();
  for (const s of sheets) {
    if (!(code && s.code ? plain(s.code) === code : String(s.name).trim().toLowerCase() === name) || !(s.price > 0)) continue;
    if (best.has(s.supplier)) continue;   // newest sheet first, so an older one from the same supplier is not read
    best.set(s.supplier, { supplier: s.supplier, price: s.price, in_stock: s.in_stock, lead_days: s.lead_days, sheet: s.sheet, enough: s.in_stock !== null && s.in_stock >= qty, late: s.lead_days !== null && addDays(today, Math.ceil(s.lead_days)) > by });
  }
  const choices = [...best.values()].sort((a, b) => a.price - b.price || (a.lead_days ?? 99) - (b.lead_days ?? 99)), full = choices.filter(x => x.enough);
  if (full.length) {
    const pick = full[0], skipped = choices.filter(x => x.price < pick.price && !x.enough), soon = pick.late ? full.find(x => !x.late && x.lead_days !== null) : null;
    return { choices, pick, why: [`Cheapest with ${qty} in stock`, ...skipped.map(x => `${x.supplier} is cheaper but ${x.in_stock === null ? 'the sheet shows no stock count' : `has ${x.in_stock}`}`), ...(pick.late ? [`${pick.lead_days} days to arrive is after ${md(by)}${soon ? `; ${soon.supplier} can be here in time at $${soon.price.toFixed(2)}` : ''}`] : [])].join('. ') + '.' };
  }
  const maybe = choices.find(x => x.in_stock === null); if (maybe) return { choices, pick: maybe, why: `No sheet shows ${qty} in stock. ${maybe.supplier}'s sheet has no stock count, so ask them.` };
  if (choices.length) return { choices, pick: null, why: `No supplier shows ${qty} in stock. The most is ${[...choices].sort((a, b) => (b.in_stock ?? 0) - (a.in_stock ?? 0)).slice(0, 1).map(x => `${x.in_stock} at ${x.supplier}`)[0]}.` };
  if (i.supplier) return { choices, pick: { supplier: i.supplier, price: Number(i.unit_cost) || 0, in_stock: null, lead_days: null, sheet: '', enough: false, late: false }, why: `Not on any saved price sheet. ${i.supplier} is the usual supplier, at the last cost.` };
  return { choices, pick: null, why: 'Not on any saved price sheet, and no usual supplier is set.' };
}
const span = (t: Tenant, q: { from?: string; to?: string }) => {
  const w = nextWeek(localToday(t.company.timezone)), from = DAY.test(q.from ?? '') ? q.from! : w.from, to = DAY.test(q.to ?? '') ? q.to! : q.from ? addDays(from, 6) : w.to;
  if (to < from || daysBetween(from, to) > 366) throw fail('Pick up to a year.'); return { from, to };
};
parts.get('/needs', async c => { const t = need(c, 'purchasing'); const { from, to } = span(t, c.req.query()); return c.json({ ...(await partNeeds(t, from, to)), can_order: can(t.role, 'purchasing.write') }); });

/** One draft order per supplier for what is short. What is already on an open order is not ordered twice. */
export async function draftOrders(t: Tenant, from: string, to: string, want?: { item_id: string; supplier?: string; qty?: unknown }[]) {
  const n = await partNeeds(t, from, to), left: { item: string; why: string }[] = [], by = new Map<string, any[]>();
  const rows = want ? want.map(w => { const r = n.short.find(x => x.id === w.item_id); if (!r) throw fail('One of those parts is no longer short. Reload the list.', 409); return { r, w }; }) : n.short.map(r => ({ r, w: undefined }));
  for (const { r, w } of rows) {
    if (!r.order) { left.push({ item: r.name, why: `${r.on_order} ${r.uom} already on order` }); continue; }
    const pick = w?.supplier ? r.choices.find((x: Choice) => x.supplier === w.supplier) ?? (r.pick?.supplier === w.supplier ? r.pick : null) : r.pick;
    if (!pick) { left.push({ item: r.name, why: r.why }); continue; }
    by.set(pick.supplier, [...(by.get(pick.supplier) ?? []), { r, pick, qty: w?.qty !== undefined ? qtyOf(w.qty) : r.order }]);
  }
  const orders: any[] = [];
  for (const [name, ls] of by) {
    const s = await t.db.prepare('SELECT id, email FROM suppliers WHERE LOWER(name)=LOWER(?) ORDER BY active DESC').bind(name).first<any>(); let sid = s?.id;
    if (!sid) { sid = nid('sup'); await t.db.prepare("INSERT INTO suppliers (id,name,kind,contact,phone,email,acct_id,active,created_at) VALUES (?,?,'supplier','','','','',1,?)").bind(sid, name, nowIso()).run(); }
    const po = await createPo(t, { supplier_id: sid, needed_by: ls.map(x => x.r.needed_by).sort()[0], notes: `Parts for ${md(from)} to ${md(to)}. ${[...new Set(ls.map(x => x.pick.sheet).filter(Boolean))].map(x => `Prices from ${x}`).join('. ') || 'Prices are the last cost: check them with the supplier'}.`,
      lines: ls.map(x => ({ category: 'materials', label: [x.r.sku, x.r.name].filter(Boolean).join(' '), qty: x.qty, uom: 'each', unit_cost: x.pick.price, billable: false, start_date: x.r.needed_by, item_id: x.r.id })) });
    orders.push({ id: po.id, number: po.number, supplier: name, email: s?.email ?? '', total: r2(ls.reduce((m, x) => m + x.qty * x.pick.price, 0)), lines: ls.map(x => ({ item: x.r.name, qty: x.qty, price: x.pick.price, why: x.r.why })) });
  }
  return { orders, left };
}
parts.post('/orders', async c => {
  const t = need(c, 'purchasing.write'); const b = await c.req.json<any>().catch(() => ({})); const { from, to } = span(t, b);
  return c.json(await draftOrders(t, from, to, Array.isArray(b.items) ? b.items.slice(0, 200) : undefined));
});

// ---------------- the sample ----------------
// Made-up suppliers; sku, price, on hand, days. The third column of one is short on purpose: cheapest is not always enough.
const SAMPLE_SHEETS: [string, string, [string, number, number, number][]][] = [
  ['doc-sample-prices-1', 'Norvane Parts Depot', [['HOS-2SUC', 189.5, 14, 2], ['CAM-2', 17.2, 60, 2], ['FLT-OIL', 43.9, 30, 1], ['FLT-AIR', 98.4, 12, 1], ['ABS-PAD', 66.1, 20, 2], ['ABS-BOOM', 47.25, 24, 2], ['DEF-20', 23.4, 40, 1], ['GLV-NIT', 15.8, 90, 1], ['H2S-CAL', 219, 6, 3], ['LC-SHEAR', 655, 4, 5], ['LC-CABLE', 118, 10, 2], ['JBOX-4', 192, 6, 3], ['GAUGE-100', 46.5, 40, 1], ['FIT-NPT', 34.9, 25, 1], ['RTD-PT100', 96, 8, 3], ['PH-BUF', 61, 20, 2], ['LBL-CAL', 44, 15, 2]]],
  ['doc-sample-prices-2', 'Kestrun Field Supply', [['HOS-2SUC', 178.75, 2, 4], ['CAM-2', 18.9, 35, 3], ['FLT-OIL', 38.6, 5, 2], ['FLT-AIR', 93.1, 16, 2], ['ABS-PAD', 61.4, 12, 3], ['ABS-BOOM', 49.9, 10, 1], ['DEF-20', 21.95, 64, 2], ['GLV-NIT', 16.6, 50, 2], ['H2S-CAL', 204.5, 8, 4], ['LC-SHEAR', 619, 2, 7], ['LC-CABLE', 126, 6, 3], ['JBOX-4', 179.5, 3, 4], ['GAUGE-100', 49.9, 22, 2], ['FIT-NPT', 37.5, 12, 2], ['RTD-PT100', 88.4, 5, 4], ['PH-BUF', 57.25, 30, 1], ['LBL-CAL', 39.9, 40, 1]]],
];
/** Sample stock gets labels, two price sheets to compare and what a hydrovac or vac truck usually goes through. Adds only what is missing. */
export async function ensureSampleParts(db: D1Database) {
  const items = (await db.prepare('SELECT id, sku, name, code FROM items WHERE sample=1').all<any>()).results; if (!items.length) return;
  for (const i of items) if (!i.code) await db.prepare("UPDATE items SET code=? WHERE id=? AND code=''").bind(await freeCode({ db } as Tenant), i.id).run();
  const now = nowIso(), name = (sku: string) => items.find(i => i.sku === sku)?.name;
  for (const [id, who, rows] of SAMPLE_SHEETS) await db.prepare('INSERT INTO documents (id,title,kind,source,file_id,body,job_id,unit_id,person_id,customer_id,roles,created_by,sample,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?) ON CONFLICT DO NOTHING')
    .bind(id, `${who} price sheet (sample)`, 'document', 'upload', null, ['sku,name,price,in_stock,lead_days', ...rows.filter(r => name(r[0])).map(r => `${r[0]},"${String(name(r[0])).replace(/"/g, '""')}",${r[1]},${r[2]},${r[3]}`)].join('\n'), null, null, null, null, 'owner,office,dispatcher,manager', 'Office', now).run();
  if (await db.prepare('SELECT 1 FROM usual_parts LIMIT 1').first()) return;
  const types = (await db.prepare("SELECT code FROM unit_types WHERE code IN ('hydrovac','vac','van','scaletruck')").all<any>()).results.map(r => r.code);
  for (const ty of types) for (const [sku, qty, per] of (['van', 'scaletruck'].includes(ty) ? [['GLV-NIT', 1, 'job'], ['LBL-CAL', 1, 'day'], ['FIT-NPT', 1, 'job']] : [['GLV-NIT', 1, 'job'], ['ABS-PAD', 1, 'job'], ['DEF-20', 1, 'day']]) as [string, number, string][]) {
    const it = items.find(i => i.sku === sku); if (it) await db.prepare('INSERT INTO usual_parts (id,unit_type,item_id,qty,per,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING').bind(`${ty}|${it.id}`, ty, it.id, qty, per, 'Office', now, now).run();
  }
}
