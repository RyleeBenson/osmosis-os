// Estimates and bids (large-project companies, private SSI demo 2026-12-08). Built from costs, for a simple service
// quote or a major tender: burdened labour with straight time, overtime and double time per shift, equipment at cost
// rates, rentals, subcontractors, consumables, travel, accommodation, fuel, mobilization and supervision, then company
// overhead, contingency and margin. Each line has a cost and a price (a bill rate per unit, or cost plus markup).
//   Versions   every version is kept as it was; a new version starts as a copy (estimates.family).
//   Approval   draft -> submitted -> approved (by someone other than the submitter; an owner may approve their own)
//              -> sent (a person sends the proposal; nothing is emailed from here) -> awarded or lost.
//   Award      an approved or sent bid seeds the project: budget as awarded (the baseline), what each shift needs,
//              the customer's agreed bill rates in the price book, and draft purchase orders for rentals, subcontracts,
//              consumables and accommodation. The estimate stays as the baseline; later changes are change orders.
//   Learn      checks against the price book and the margin past projects of the same kind are heading for.
// Money is everywhere here, so the whole module is for owner, office, sales and managers (tenant.ts CAN estimates).
import { bare, cash0, roundRate, roundTo } from './currency';
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need, can, divisionScope, type Tenant } from './tenant';
import { localToday } from './sample';
import { logEvent } from './timeline';
import { priceList } from './tickets';
import { addDays, daysBetween } from './finance';
import { typed, words } from '../asktext';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const estimates = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 10)}`;
const nowIso = () => new Date().toISOString();
const str = typed;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const q2 = (n: number) => Math.round(n * 100) / 100;   // hours and quantities
const r2 = (n: number) => roundTo(n);
const num = (v: unknown, lo: number, hi: number, dflt: number) => { const n = Number(bare(String(v ?? '').replace(/%/g, ''))); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
const cad = (n: number) => cash0(n);

export const CATEGORIES = ['labour', 'supervision', 'equipment', 'rentals', 'subcontract', 'consumables', 'travel', 'accommodation', 'fuel', 'mobilization', 'other'] as const;
export const CAT_LABEL: Record<string, string> = { labour: 'Labour', supervision: 'Supervision', equipment: 'Equipment', rentals: 'Rentals', subcontract: 'Subcontractors', consumables: 'Consumables', travel: 'Travel', accommodation: 'Accommodation', fuel: 'Fuel', mobilization: 'Mobilization and demob', other: 'Other' };
/** Where each estimate category lands in the project budget (labour, equipment, rentals, other). Contingency goes to
 *  other; company overhead stays out of the project budget (it is not a project cost). */
export const BUDGET_OF: Record<string, 'labour' | 'equipment' | 'rentals' | 'other'> = { labour: 'labour', supervision: 'labour', equipment: 'equipment', fuel: 'equipment', rentals: 'rentals', subcontract: 'other', consumables: 'other', travel: 'other', accommodation: 'other', mobilization: 'other', other: 'other' };
const UOMS = ['hr', 'day', 'each', 'km', 'L', 'night', 'm3'];
const ROLES = ['operator', 'swamper', 'labourer', 'supervisor'];
const KINDS = ['service', 'turnaround', 'shutdown', 'maintenance', 'program'];
const STATUS_LABEL: Record<string, string> = { draft: 'Draft', submitted: 'Waiting for approval', approved: 'Approved', sent: 'Sent to the customer', awarded: 'Awarded', lost: 'Lost', void: 'Void' };
const LABOUR_CODE: Record<string, string> = { supervisor: 'SUPER', swamper: 'SWAMPER', labourer: 'LABOUR', operator: 'OPERATOR' };
const PO_CATS: Record<string, string> = { rentals: 'rental', subcontract: 'subcontract', consumables: 'consumables', accommodation: 'accommodation' };
const isLabour = (cat: string) => cat === 'labour' || cat === 'supervision';

/** One line's quantities, cost and price, worked out the same way everywhere (screen, totals, award). */
export const inTruckRate = (l: any) => l.category === 'labour' && l.role === 'operator' && l.bill_rate == null && !(l.markup_pct > 0);

export function lineMath(e: any, l: any) {
  const h = l.hours > 0 ? l.hours : e.hours_per_shift;
  const days = Math.max(0, l.days || 0), qty = Math.max(0, l.qty || 0);
  let units = 0, cost = 0, price = 0, reg = 0, ot = 0, dt = 0;
  if (isLabour(l.category) && l.uom === 'hr') {
    reg = Math.min(h, e.ot_after || h);
    dt = e.dt_after > 0 ? Math.max(0, h - e.dt_after) : 0;
    ot = Math.max(0, h - reg - dt);
    const pd = qty * days; units = pd * h;
    const base = l.cost_rate * (1 + (e.burden_pct || 0) / 100);
    cost = pd * (reg + ot * e.ot_cost + dt * e.dt_cost) * base;
    // Operators with no bill rate of their own are billed inside the vehicle's rate, so they add cost and no price.
    price = l.bill_rate != null ? pd * (reg + ot * e.ot_bill + dt * e.dt_bill) * l.bill_rate : inTruckRate(l) ? 0 : cost * (1 + (l.markup_pct || 0) / 100);
  } else {
    units = l.uom === 'hr' ? qty * days * h : l.uom === 'day' || l.uom === 'night' ? qty * days : qty;
    cost = units * l.cost_rate;
    price = l.bill_rate != null ? units * l.bill_rate : cost * (1 + (l.markup_pct || 0) / 100);
  }
  return { units: q2(units), hours_per_day: h, reg: q2(reg), ot: q2(ot), dt: q2(dt), cost: r2(cost), price: r2(price), margin: r2(price - cost) };
}

/** Totals: direct cost by category, overhead, contingency, total cost, price, margin; and the project budget it seeds. */
export function totals(e: any, lines: any[]) {
  const byCat: Record<string, { cost: number; price: number }> = {};
  let direct = 0, price = 0;
  for (const l of lines) { const m = lineMath(e, l); const c = byCat[l.category] ?? { cost: 0, price: 0 }; c.cost += m.cost; c.price += m.price; byCat[l.category] = c; direct += m.cost; price += m.price; }
  const overhead = direct * (e.overhead_pct || 0) / 100;
  const contingency = (direct + overhead) * (e.contingency_pct || 0) / 100;
  const cost = direct + overhead + contingency;
  const budget = { labour: 0, equipment: 0, rentals: 0, other: 0 };
  for (const [cat, v] of Object.entries(byCat)) budget[BUDGET_OF[cat] ?? 'other'] += v.cost;
  budget.other += contingency;
  const margin = price - cost;
  return {
    categories: CATEGORIES.filter(k => byCat[k]).map(k => ({ category: k, label: CAT_LABEL[k], cost: r2(byCat[k].cost), price: r2(byCat[k].price) })),
    direct: r2(direct), overhead: r2(overhead), contingency: r2(contingency), cost: r2(cost), price: r2(price), margin: r2(margin),
    margin_pct: price > 0 ? Math.round(margin / price * 1000) / 10 : null,
    budget: Object.fromEntries(Object.entries(budget).map(([k, v]) => [k, r2(v)])) as Record<string, number>,
    gross_margin_pct: price > 0 ? Math.round((price - (cost - overhead)) / price * 1000) / 10 : null,
  };
}

async function nextNumber(db: D1Database) {
  const r = await db.prepare(`SELECT MAX(CAST(SUBSTR(number,3) AS INTEGER)) n FROM estimates WHERE number LIKE 'E-%'`).first<{ n: number }>();
  return `E-${(r?.n ?? 1000) + 1}`;
}
/** The live (latest) version by id or number, or a given version by id. */
async function getEstimate(t: Tenant, key: string, exact = false) {
  let e = await t.db.prepare(`SELECT e.*, c.name customer, d.code division_code, d.name division_name FROM estimates e LEFT JOIN customers c ON c.id=e.customer_id LEFT JOIN divisions d ON d.id=e.division_id WHERE e.id=?`).bind(key).first<any>();
  if (!e || !exact) {
    const fam = e?.family ?? (await t.db.prepare('SELECT family FROM estimates WHERE number=? LIMIT 1').bind(key).first<any>())?.family;
    if (!fam) throw fail('Estimate not found', 404);
    e = await t.db.prepare(`SELECT e.*, c.name customer, d.code division_code, d.name division_name FROM estimates e LEFT JOIN customers c ON c.id=e.customer_id LEFT JOIN divisions d ON d.id=e.division_id WHERE e.family=? ORDER BY e.version DESC LIMIT 1`).bind(fam).first<any>();
  }
  if (!e) throw fail('Estimate not found', 404);
  const scope = await divisionScope(t);
  if (scope && e.division_id !== scope) throw fail('That estimate belongs to another division.', 403);
  return e;
}
const lines = async (t: Tenant, id: string) => (await t.db.prepare('SELECT * FROM estimate_lines WHERE estimate_id=? ORDER BY sort, id').bind(id).all<any>()).results;
async function saveTotals(t: Tenant, e: any) {
  const s = totals(e, await lines(t, e.id));
  await t.db.prepare('UPDATE estimates SET cost=?, price=?, updated_at=? WHERE id=?').bind(s.cost, s.price, nowIso(), e.id).run();
  return s;
}
const editable = (e: any) => { if (e.status !== 'draft') throw fail(`${e.number} v${e.version} is ${STATUS_LABEL[e.status].toLowerCase()}. Start a new version to change it.`); };

/** What past projects of the same kind are heading for: the forecast margin of awarded and closed projects, from the
 *  project controls (projects.ts money), counting only projects closed or at least 60% through (earlier forecasts
 *  are mostly budget). Plain average; says how many projects it is based on. */
async function history(t: Tenant, kind: string, customerId: string | null) {
  const { money } = await import('./projects');
  const today = localToday(t.company.timezone);
  const rows = (await t.db.prepare(`SELECT p.* FROM projects p WHERE p.kind=? AND p.contract_value>0 AND p.status<>'planned' ORDER BY p.start_date DESC LIMIT 20`).bind(kind === 'service' ? 'maintenance' : kind).all<any>()).results;
  const out: { number: string; name: string; customer_id: string; margin_baseline: number | null; margin_forecast: number | null }[] = [];
  for (const p of rows) { const m = await money(t, p, today); if (p.status !== 'closed' && m.days.elapsed / m.days.total < 0.6) continue; out.push({ number: p.number, name: p.name, customer_id: p.customer_id, margin_baseline: m.margin_baseline, margin_forecast: m.margin_forecast }); }
  const f = out.filter(x => x.margin_forecast != null);
  const avg = f.length ? Math.round(f.reduce((n, x) => n + (x.margin_forecast as number), 0) / f.length * 10) / 10 : null;
  const slip = f.length ? Math.round(f.reduce((n, x) => n + ((x.margin_baseline ?? 0) - (x.margin_forecast as number)), 0) / f.length * 10) / 10 : null;
  return { kind, projects: out, avg_forecast_margin: avg, avg_slip: slip, same_customer: customerId ? out.filter(x => x.customer_id === customerId).map(x => x.number) : [] };
}

/** Checks a person reads before approving: margin under target, rates under the customer's price book or under cost,
 *  margin under what past projects of this kind are actually making. Facts only; nobody is stopped by them. */
async function checks(t: Tenant, e: any, ls: any[], s: ReturnType<typeof totals>) {
  const out: { level: 'warn' | 'info'; text: string }[] = [];
  if (s.margin_pct != null && s.margin_pct < e.target_margin) out.push({ level: 'warn', text: `Margin ${s.margin_pct}% is under the ${e.target_margin}% target for this work.` });
  if (e.customer_id) {
    const book = await priceList(t.db, e.customer_id, e.start_date);
    for (const l of ls) {
      if (l.bill_rate == null) continue;
      const pi = isLabour(l.category) ? book.find((x: any) => x.code === LABOUR_CODE[l.role]) : l.category === 'equipment' && l.unit_type ? book.find((x: any) => x.kind === 'equipment' && x.unit_type === l.unit_type && x.uom === l.uom) : null;
      if (pi && l.bill_rate < pi.rate - 0.004) out.push({ level: 'warn', text: `${l.label} bills at ${cad(l.bill_rate)}/${l.uom}, under the ${pi.special ? `${e.customer}` : 'standard'} rate of ${cad(pi.rate)}.` });
    }
  }
  for (const l of ls) { const m = lineMath(e, l); if (l.category !== 'fuel' && (l.bill_rate != null || l.markup_pct > 0) && m.price < m.cost - 0.5) out.push({ level: 'warn', text: `${l.label} is priced under its cost (${cad(m.price)} against ${cad(m.cost)}).` }); }
  const unpriced = ls.filter(l => l.bill_rate == null && !(l.markup_pct > 0) && l.category !== 'fuel' && !(l.category === 'labour' && l.role === 'operator'));
  if (unpriced.length) out.push({ level: 'info', text: `${unpriced.length === 1 ? `${unpriced[0].label} has` : `${unpriced.length} lines have`} no bill rate or markup, so ${unpriced.length === 1 ? 'it is' : 'they are'} carried at cost with no margin.` });
  const h = await history(t, e.kind, e.customer_id);
  if (h.avg_forecast_margin != null && s.margin_pct != null && s.margin_pct < h.avg_forecast_margin - 2) out.push({ level: 'warn', text: `Past ${e.kind} projects are heading for ${h.avg_forecast_margin}% margin on average (${h.projects.length} projects); this bid is at ${s.margin_pct}%.` });
  if (h.avg_slip != null && h.avg_slip > 1) out.push({ level: 'info', text: `Past ${e.kind} projects lose ${h.avg_slip} margin points on average between award and forecast. Contingency here is ${e.contingency_pct}%.` });
  return { checks: out, history: h };
}

function readHeader(b: any, base: any = {}) {
  const v = { ...base, ...b };
  const name = str(v.name, 160); if (!name) throw fail('Give the estimate a name.');
  if (!DAY.test(v.start_date ?? '') || !DAY.test(v.end_date ?? '')) throw fail('Pick the start and end dates.');
  if (v.end_date < v.start_date) throw fail('The end date is before the start date.');
  if (daysBetween(v.start_date, v.end_date) > 1830) throw fail('An estimate covers five years at most.');
  return {
    name, kind: KINDS.includes(v.kind) ? v.kind : 'turnaround', start_date: v.start_date as string, end_date: v.end_date as string,
    shifts: v.shifts === 'day_night' ? 'day_night' : 'day', hours_per_shift: num(v.hours_per_shift, 1, 16, 12),
    burden_pct: num(v.burden_pct, 0, 100, 22), ot_after: num(v.ot_after, 0, 24, 8), dt_after: num(v.dt_after, 0, 24, 0),
    ot_cost: num(v.ot_cost, 1, 3, 1.5), dt_cost: num(v.dt_cost, 1, 3, 2), ot_bill: num(v.ot_bill, 1, 3, 1.5), dt_bill: num(v.dt_bill, 1, 3, 2),
    overhead_pct: num(v.overhead_pct, 0, 50, 8), contingency_pct: num(v.contingency_pct, 0, 50, 5), target_margin: num(v.target_margin, 0, 90, 25),
    scope: words(v.scope), notes: words(v.notes), site_id: v.site_id || null, division_id: v.division_id || null,
    customer_id: v.customer_id || null, opportunity_id: v.opportunity_id || null,
  };
}
function readLine(e: any, b: any) {
  const category = CATEGORIES.includes(b.category) ? b.category : 'other';
  const label = str(b.label, 120); if (!label) throw fail('Say what the line is.');
  const role = isLabour(category) ? (ROLES.includes(b.role) ? b.role : category === 'supervision' ? 'supervisor' : 'labourer') : '';
  const uom = UOMS.includes(b.uom) ? b.uom : isLabour(category) || category === 'equipment' ? 'hr' : 'each';
  const shift = b.shift === 'night' ? 'night' : 'day';
  if (shift === 'night' && e.shifts !== 'day_night') throw fail('This estimate is days only. Turn on night shift first.');
  const days = num(b.days, 0, 400, 1);
  const bill = b.bill_rate === '' || b.bill_rate == null ? null : num(b.bill_rate, 0, 100000, 0);
  return { category, label, role, unit_type: category === 'equipment' ? str(b.unit_type, 40) : '', shift, qty: num(b.qty, 0, 10000, 1), days, hours: num(b.hours, 0, 24, 0), uom, cost_rate: num(b.cost_rate, 0, 100000, 0), bill_rate: bill, markup_pct: num(b.markup_pct, 0, 500, 0) };
}

// ---------------- routes ----------------

/** Live version of every bid, newest first, with totals. A division manager sees their division. */
estimates.get('/', async c => {
  const t = need(c, 'estimates'); const scope = await divisionScope(t);
  const rows = (await t.db.prepare(`SELECT e.id, e.number, e.version, e.name, e.kind, e.status, e.start_date, e.end_date, e.cost, e.price, e.customer_id, e.division_id, e.project_id, e.updated_at, e.submitted_by, e.approved_by, c.name customer, d.code division_code, p.number project_number
    FROM estimates e LEFT JOIN customers c ON c.id=e.customer_id LEFT JOIN divisions d ON d.id=e.division_id LEFT JOIN projects p ON p.id=e.project_id
    WHERE e.version=(SELECT MAX(version) FROM estimates x WHERE x.family=e.family) ${scope ? 'AND e.division_id=?' : ''} ORDER BY CASE e.status WHEN 'submitted' THEN 0 WHEN 'draft' THEN 1 WHEN 'approved' THEN 2 WHEN 'sent' THEN 3 ELSE 4 END, e.updated_at DESC`).bind(...(scope ? [scope] : [])).all<any>()).results;
  const out = rows.map(r => ({ ...r, status_label: STATUS_LABEL[r.status], margin_pct: r.price > 0 ? Math.round((r.price - r.cost) / r.price * 1000) / 10 : null }));
  const open = out.filter(r => ['draft', 'submitted', 'approved', 'sent'].includes(r.status));
  const decided = out.filter(r => r.status === 'awarded' || r.status === 'lost');
  return c.json({
    estimates: out, counts: Object.fromEntries(Object.keys(STATUS_LABEL).map(k => [k, out.filter(r => r.status === k).length])),
    pipeline: r2(open.reduce((n, r) => n + r.price, 0)),
    win_rate: decided.length ? Math.round(decided.filter(r => r.status === 'awarded').length / decided.length * 100) : null,
    can_approve: can(t.role, 'estimates.approve'), can_write: can(t.role, 'estimates.write'),
  });
});

/** Open bids with their checks (for Ask: "which bids may be underpriced"). */
estimates.get('/checks/open', async c => {
  const t = need(c, 'estimates'); const scope = await divisionScope(t);
  const rows = (await t.db.prepare(`SELECT e.*, c.name customer FROM estimates e LEFT JOIN customers c ON c.id=e.customer_id WHERE e.status IN ('draft','submitted','approved','sent') AND e.version=(SELECT MAX(version) FROM estimates x WHERE x.family=e.family) ${scope ? 'AND e.division_id=?' : ''}`).bind(...(scope ? [scope] : [])).all<any>()).results;
  const out = [];
  for (const e of rows) { const ls = await lines(t, e.id); const s = totals(e, ls); const k = await checks(t, e, ls, s); out.push({ number: e.number, version: e.version, name: e.name, customer: e.customer, status: STATUS_LABEL[e.status], price: s.price, margin_pct: s.margin_pct, target_margin: e.target_margin, warnings: k.checks.filter(x => x.level === 'warn').map(x => x.text), past_projects_avg_margin: k.history.avg_forecast_margin }); }
  return c.json({ estimates: out, method: 'Margin is price less direct cost, overhead and contingency. Past margin is the forecast margin of projects of the same kind from project controls.' });
});

estimates.get('/:id', async c => {
  const t = need(c, 'estimates');
  const e = await getEstimate(t, c.req.param('id'), c.req.query('exact') === '1');
  const ls = await lines(t, e.id);
  const s = totals(e, ls);
  const versions = (await t.db.prepare('SELECT id, version, status, price, cost, updated_at, created_by FROM estimates WHERE family=? ORDER BY version DESC').bind(e.family).all<any>()).results;
  const k = await checks(t, e, ls, s);
  const latest = versions[0]?.id === e.id;
  const steps = {
    edit: latest && e.status === 'draft' && can(t.role, 'estimates.write'),
    submit: latest && e.status === 'draft' && can(t.role, 'estimates.write') && ls.length > 0,
    approve: latest && e.status === 'submitted' && can(t.role, 'estimates.approve') && (t.role === 'owner' || e.submitted_by !== t.actor),
    send_back: latest && e.status === 'submitted' && can(t.role, 'estimates.approve'),
    sent: latest && e.status === 'approved' && can(t.role, 'estimates.write'),
    award: latest && ['approved', 'sent'].includes(e.status) && can(t.role, 'estimates.approve') && can(t.role, 'projects.write'),
    lost: latest && ['submitted', 'approved', 'sent'].includes(e.status) && can(t.role, 'estimates.write'),
    new_version: latest && !['awarded', 'void'].includes(e.status) && e.status !== 'draft' && can(t.role, 'estimates.write'),
  };
  const project = e.project_id ? await t.db.prepare('SELECT id, number, name FROM projects WHERE id=?').bind(e.project_id).first<any>() : null;
  return c.json({ estimate: { ...e, status_label: STATUS_LABEL[e.status] }, lines: ls.map(l => ({ ...l, ...lineMath(e, l) })), totals: s, versions, latest, steps, project, ...k, categories: CATEGORIES.map(k2 => [k2, CAT_LABEL[k2]]) });
});

estimates.post('/', async c => {
  const t = need(c, 'estimates.write'); const b = await c.req.json<any>();
  const v = readHeader(b);
  if (!v.customer_id && !v.opportunity_id) throw fail('Pick the customer (or the deal, for a prospect).');
  if (v.customer_id && !(await t.db.prepare('SELECT 1 FROM customers WHERE id=?').bind(v.customer_id).first())) throw fail('Pick a customer.');
  const scope = await divisionScope(t); if (scope) v.division_id = scope;
  const id = nid('est'); const number = await nextNumber(t.db); const now = nowIso();
  await t.db.prepare(`INSERT INTO estimates (id,number,version,family,customer_id,opportunity_id,site_id,division_id,name,kind,start_date,end_date,shifts,hours_per_shift,burden_pct,ot_after,dt_after,ot_cost,dt_cost,ot_bill,dt_bill,overhead_pct,contingency_pct,target_margin,scope,notes,status,created_by,created_at,updated_at)
    VALUES (?,?,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'draft',?,?,?)`).bind(id, number, id, v.customer_id, v.opportunity_id, v.site_id, v.division_id, v.name, v.kind, v.start_date, v.end_date, v.shifts, v.hours_per_shift, v.burden_pct, v.ot_after, v.dt_after, v.ot_cost, v.dt_cost, v.ot_bill, v.dt_bill, v.overhead_pct, v.contingency_pct, v.target_margin, v.scope, v.notes, t.actor, now, now).run();
  const e = await getEstimate(t, id, true);
  if (Array.isArray(b.lines)) { let i = 0; for (const raw of b.lines.slice(0, 200)) { const l = readLine(e, raw); await insertLine(t, id, l, ++i * 10); } await saveTotals(t, e); }
  await logEvent(t.db, { kind: 'created', actor: t.actor, title: `${number} started: ${v.name}`, body: '', links: v.customer_id ? [['customer', v.customer_id]] : [] } as any);
  return c.json({ id, number });
});
async function insertLine(t: Tenant, estimateId: string, l: ReturnType<typeof readLine>, sort: number) {
  await t.db.prepare('INSERT INTO estimate_lines (id,estimate_id,category,label,role,unit_type,shift,qty,days,hours,uom,cost_rate,bill_rate,markup_pct,sort) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(nid('el'), estimateId, l.category, l.label, l.role, l.unit_type, l.shift, l.qty, l.days, l.hours, l.uom, l.cost_rate, l.bill_rate, l.markup_pct, sort).run();
}

estimates.patch('/:id', async c => {
  const t = need(c, 'estimates.write'); const e = await getEstimate(t, c.req.param('id')); editable(e);
  const v = readHeader(await c.req.json<any>(), e);
  const scope = await divisionScope(t); if (scope) v.division_id = scope;
  await t.db.prepare(`UPDATE estimates SET name=?,kind=?,start_date=?,end_date=?,shifts=?,hours_per_shift=?,burden_pct=?,ot_after=?,dt_after=?,ot_cost=?,dt_cost=?,ot_bill=?,dt_bill=?,overhead_pct=?,contingency_pct=?,target_margin=?,scope=?,notes=?,site_id=?,division_id=?,customer_id=?,updated_at=? WHERE id=?`)
    .bind(v.name, v.kind, v.start_date, v.end_date, v.shifts, v.hours_per_shift, v.burden_pct, v.ot_after, v.dt_after, v.ot_cost, v.dt_cost, v.ot_bill, v.dt_bill, v.overhead_pct, v.contingency_pct, v.target_margin, v.scope, v.notes, v.site_id, v.division_id, v.customer_id, nowIso(), e.id).run();
  return c.json({ ok: true, totals: await saveTotals(t, { ...e, ...v }) });
});

estimates.post('/:id/lines', async c => {
  const t = need(c, 'estimates.write'); const e = await getEstimate(t, c.req.param('id')); editable(e);
  const l = readLine(e, await c.req.json<any>());
  const n = (await t.db.prepare('SELECT COUNT(*) n FROM estimate_lines WHERE estimate_id=?').bind(e.id).first<any>())?.n ?? 0;
  if (n >= 5000) throw fail('An estimate holds 5,000 lines at most.');
  await insertLine(t, e.id, l, (n + 1) * 10);
  return c.json({ ok: true, totals: await saveTotals(t, e) });
});
estimates.patch('/:id/lines/:lid', async c => {
  const t = need(c, 'estimates.write'); const e = await getEstimate(t, c.req.param('id')); editable(e);
  const row = await t.db.prepare('SELECT * FROM estimate_lines WHERE id=? AND estimate_id=?').bind(c.req.param('lid'), e.id).first<any>();
  if (!row) throw fail('Line not found', 404);
  const l = readLine(e, { ...row, ...(await c.req.json<any>()) });
  await t.db.prepare('UPDATE estimate_lines SET category=?,label=?,role=?,unit_type=?,shift=?,qty=?,days=?,hours=?,uom=?,cost_rate=?,bill_rate=?,markup_pct=? WHERE id=?')
    .bind(l.category, l.label, l.role, l.unit_type, l.shift, l.qty, l.days, l.hours, l.uom, l.cost_rate, l.bill_rate, l.markup_pct, row.id).run();
  return c.json({ ok: true, totals: await saveTotals(t, e) });
});
estimates.delete('/:id/lines/:lid', async c => {
  const t = need(c, 'estimates.write'); const e = await getEstimate(t, c.req.param('id')); editable(e);
  await t.db.prepare('DELETE FROM estimate_lines WHERE id=? AND estimate_id=?').bind(c.req.param('lid'), e.id).run();
  return c.json({ ok: true, totals: await saveTotals(t, e) });
});

/** A new version: a copy of this one as a draft. The earlier version stays exactly as it was. */
estimates.post('/:id/version', async c => {
  const t = need(c, 'estimates.write'); const e = await getEstimate(t, c.req.param('id'));
  if (e.status === 'draft') throw fail('This version is still a draft. Change it directly.');
  if (e.status === 'awarded' || e.status === 'void') throw fail(`${e.number} is ${STATUS_LABEL[e.status].toLowerCase()}. Changes after award are change orders on the project.`);
  const b = await c.req.json<any>().catch(() => ({}));
  const id = nid('est'); const now = nowIso(); const version = e.version + 1;
  const cols = ['number', 'family', 'customer_id', 'opportunity_id', 'site_id', 'division_id', 'name', 'kind', 'start_date', 'end_date', 'shifts', 'hours_per_shift', 'burden_pct', 'ot_after', 'dt_after', 'ot_cost', 'dt_cost', 'ot_bill', 'dt_bill', 'overhead_pct', 'contingency_pct', 'target_margin', 'scope', 'notes', 'cost', 'price', 'sample'];
  await t.db.prepare(`INSERT INTO estimates (id,version,status,created_by,created_at,updated_at,${cols.join(',')}) SELECT ?,?,'draft',?,?,?,${cols.join(',')} FROM estimates WHERE id=?`).bind(id, version, t.actor, now, now, e.id).run();
  const ls = await lines(t, e.id); let i = 0;
  for (const l of ls) await insertLine(t, id, l, ++i * 10);
  await logEvent(t.db, { kind: 'note', actor: t.actor, title: `${e.number} version ${version} started`, body: words(b.reason) || `From version ${e.version} (${STATUS_LABEL[e.status].toLowerCase()})`, links: e.customer_id ? [['customer', e.customer_id]] : [] } as any);
  return c.json({ id, version });
});

async function step(t: Tenant, e: any, from: string[], to: string, set: Record<string, unknown>, title: string, body = '') {
  if (!from.includes(e.status)) throw fail(`${e.number} v${e.version} is ${STATUS_LABEL[e.status].toLowerCase()}.`);
  const keys = Object.keys(set);
  const r = await t.db.prepare(`UPDATE estimates SET status=?, ${keys.map(k => `${k}=?`).join(', ')}${keys.length ? ',' : ''} updated_at=? WHERE id=? AND status=?`).bind(to, ...keys.map(k => set[k]), nowIso(), e.id, e.status).run();
  if (!r.meta?.changes) throw fail('Someone changed this estimate just now. Reload it.', 409);
  await logEvent(t.db, { kind: 'status', actor: t.actor, title, body, links: e.customer_id ? [['customer', e.customer_id]] : [] } as any);
}
estimates.post('/:id/submit', async c => {
  const t = need(c, 'estimates.write'); const e = await getEstimate(t, c.req.param('id'));
  const ls = await lines(t, e.id); if (!ls.length) throw fail('Add the costs first.');
  if (!e.customer_id) throw fail('Pick the customer before submitting. A prospect becomes a customer first.');
  const s = await saveTotals(t, e);
  await step(t, e, ['draft'], 'submitted', { submitted_by: t.actor, submitted_at: nowIso(), approved_by: '', approved_at: '', approve_note: '' }, `${e.number} v${e.version} submitted for approval at ${cad(s.price)}`, `Margin ${s.margin_pct ?? '—'}%`);
  return c.json({ ok: true });
});
/** Approve the bid. A second person: whoever submitted it can't approve it, unless they are an owner. */
estimates.post('/:id/approve', async c => {
  const t = need(c, 'estimates.approve'); const e = await getEstimate(t, c.req.param('id'));
  if (e.submitted_by === t.actor && t.role !== 'owner') throw fail('You submitted this bid, so someone else approves it.', 403);
  const b = await c.req.json<any>().catch(() => ({}));
  const s = totals(e, await lines(t, e.id));
  const note = words(b.note);
  if (s.margin_pct != null && s.margin_pct < e.target_margin && !note) throw fail(`Margin is ${s.margin_pct}%, under the ${e.target_margin}% target. Say why it is approved anyway.`);
  await step(t, e, ['submitted'], 'approved', { approved_by: t.actor, approved_at: nowIso(), approve_note: note }, `${e.number} v${e.version} approved at ${cad(s.price)}`, note || `Margin ${s.margin_pct ?? '—'}%`);
  return c.json({ ok: true });
});
estimates.post('/:id/send-back', async c => {
  const t = need(c, 'estimates.approve'); const e = await getEstimate(t, c.req.param('id'));
  const reason = str((await c.req.json<any>().catch(() => ({}))).reason, 500); if (!reason) throw fail('Say what needs changing.');
  await step(t, e, ['submitted'], 'draft', { approve_note: reason, submitted_by: '', submitted_at: '' }, `${e.number} v${e.version} sent back to draft`, reason);
  return c.json({ ok: true });
});
/** Mark the approved proposal as sent. A person sends it (printed, PDF, their own email); nothing leaves from here. */
estimates.post('/:id/sent', async c => {
  const t = need(c, 'estimates.write'); const e = await getEstimate(t, c.req.param('id'));
  await step(t, e, ['approved'], 'sent', { sent_at: nowIso() }, `${e.number} v${e.version} marked sent to ${e.customer ?? 'the customer'}`);
  return c.json({ ok: true });
});
estimates.post('/:id/lost', async c => {
  const t = need(c, 'estimates.write'); const e = await getEstimate(t, c.req.param('id'));
  const reason = str((await c.req.json<any>().catch(() => ({}))).reason, 500); if (!reason) throw fail('Say why it was lost (price, schedule, scope, went elsewhere). It feeds the next bid.');
  await step(t, e, ['submitted', 'approved', 'sent'], 'lost', { lost_reason: reason }, `${e.number} lost`, reason);
  return c.json({ ok: true });
});

/** The customer's proposal: scope, dates and the price by section at bill rates. No costs, no margin, no notes. */
estimates.get('/:id/proposal', async c => {
  const t = need(c, 'estimates'); const e = await getEstimate(t, c.req.param('id'), c.req.query('exact') === '1');
  const ls = await lines(t, e.id); const s = totals(e, ls);
  const details = (t.settings as any).details ?? {};
  const sections = CATEGORIES.map(cat => {
    const rows = ls.filter(l => l.category === cat).map(l => { const m = lineMath(e, l); return { label: l.label, shift: l.shift, qty: l.qty, days: l.days, uom: l.uom, units: m.units, rate: l.bill_rate ?? (m.units > 0 ? roundRate(m.price / m.units) : null), price: m.price }; }).filter(r => r.price > 0);
    return { category: cat, label: CAT_LABEL[cat], rows, price: r2(rows.reduce((n, r) => n + r.price, 0)) };
  }).filter(x => x.rows.length);
  // Contingency and overhead live inside the bill rates' margin, not as lines the customer sees.
  return c.json({ company: { name: t.company.name, ...details }, estimate: { number: e.number, version: e.version, name: e.name, customer: e.customer, kind: e.kind, start_date: e.start_date, end_date: e.end_date, shifts: e.shifts, hours_per_shift: e.hours_per_shift, scope: e.scope, status: e.status, ot_after: e.ot_after, ot_bill: e.ot_bill, dt_after: e.dt_after, dt_bill: e.dt_bill }, sections, price: s.price, valid_days: 30 });
});

/** Award: the bid becomes a project. Budget as awarded from the cost build-up, needs per shift from the labour and
 *  equipment lines, the customer's bill rates into the price book, and draft purchase orders for what has to be bought
 *  or rented. Owner or manager, with project rights. Everything it made is listed back. */
estimates.post('/:id/award', async c => {
  const t = need(c, 'estimates.approve'); need(c, 'projects.write');
  const e = await getEstimate(t, c.req.param('id'));
  if (!['approved', 'sent'].includes(e.status)) throw fail('Only an approved bid can be awarded. Approve it first.');
  if (!e.customer_id) throw fail('Pick the customer first.');
  const b = await c.req.json<any>().catch(() => ({}));
  const ls = await lines(t, e.id); const s = totals(e, ls);
  const now = nowIso(); const today = localToday(t.company.timezone);
  const pnum = await t.db.prepare(`SELECT MAX(CAST(SUBSTR(number,3) AS INTEGER)) n FROM projects WHERE number LIKE 'P-%'`).first<{ n: number }>();
  const number = `P-${(pnum?.n ?? 1000) + 1}`; const pid = nid('prj');
  const shifts = e.shifts === 'day_night' || ls.some(l => l.shift === 'night') ? 'day_night' : 'day';
  const kind = e.kind === 'service' ? 'maintenance' : e.kind;
  const st: D1PreparedStatement[] = []; const add = (sql: string, ...v: unknown[]) => st.push(t.db.prepare(sql).bind(...v));
  add('INSERT INTO projects (id,number,name,customer_id,site_id,kind,status,start_date,end_date,shifts,contract_value,po,notes,division_id,estimate_id,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    pid, number, e.name, e.customer_id, e.site_id, kind, 'planned', e.start_date, e.end_date, shifts, s.price, str(b.po, 60), `Awarded from ${e.number} v${e.version}.`, e.division_id, e.id, t.actor, now, now);
  for (const cat of ['labour', 'equipment', 'rentals', 'other']) add('INSERT INTO project_budget (id,project_id,category,baseline,current,note,updated_at) VALUES (?,?,?,?,?,?,?)', nid('pb'), pid, cat, s.budget[cat], s.budget[cat], '', now);
  // What each shift needs: people by role, units by type, for the days the line covers from the start.
  const needs: string[] = [];
  for (const l of ls) {
    const kindN = isLabour(l.category) && l.role ? 'people' : l.category === 'equipment' && l.unit_type ? 'units' : null;
    if (!kindN || l.qty < 1) continue;
    const to = addDays(e.start_date, Math.max(0, Math.ceil(l.days) - 1)); const end = to > e.end_date ? e.end_date : to;
    add('INSERT INTO project_needs (id,project_id,kind,what,shift,qty,start_date,end_date,created_at) VALUES (?,?,?,?,?,?,?,?,?)', nid('pn'), pid, kindN, kindN === 'people' ? l.role : l.unit_type, l.shift, Math.round(l.qty), e.start_date, end, now);
    needs.push(`${Math.round(l.qty)} ${kindN === 'people' ? l.role : l.unit_type}, ${l.shift} shift`);
  }
  // Agreed bill rates: a customer price item for each labour role and unit type the bid priced. An existing customer
  // rate that differs gets a dated change from the project's start; the earlier rate stays for earlier work.
  const book = await priceList(t.db, e.customer_id, e.start_date);
  const rates: string[] = [];
  const seen = new Set<string>();
  for (const l of ls) {
    if (l.bill_rate == null) continue;
    const pi = isLabour(l.category) ? book.find((x: any) => x.code === LABOUR_CODE[l.role]) : l.category === 'equipment' && l.unit_type ? book.find((x: any) => x.kind === 'equipment' && x.unit_type === l.unit_type && x.uom === l.uom) : null;
    if (!isLabour(l.category) && !(l.category === 'equipment' && l.unit_type)) continue;
    const code = pi?.code ?? (isLabour(l.category) ? LABOUR_CODE[l.role] : l.unit_type.toUpperCase());
    if (seen.has(code)) continue; seen.add(code);
    if (pi && Math.abs(pi.rate - l.bill_rate) < 0.005) continue;
    // The bid's rate applies for the project's dates only: a dated rate from the start, and the rate in force before it
    // comes back the day after the end, so one bid never reprices the customer's later work.
    const back = addDays(e.end_date, 1), before = pi?.rate ?? null;
    let itemId = pi?.special ? pi.id : null;
    if (!itemId) {
      itemId = nid('pi');
      add('INSERT INTO price_items (id,customer_id,code,label,kind,unit_type,uom,rate,active,created_at) VALUES (?,?,?,?,?,?,?,?,1,?)', itemId, e.customer_id, code, pi?.label ?? l.label, isLabour(l.category) ? 'labour' : 'equipment', isLabour(l.category) ? '' : l.unit_type, l.uom, before ?? l.bill_rate, now);
    }
    const dated = async (day: string, rate: number) => {
      if (pi?.special && await t.db.prepare('SELECT 1 FROM price_rates WHERE price_item_id=? AND effective_from=?').bind(itemId, day).first()) return;
      add('INSERT INTO price_rates (id,price_item_id,rate,effective_from,note,created_by,created_at) VALUES (?,?,?,?,?,?,?)', nid('prt'), itemId, rate, day, `${number} awarded from ${e.number}`, t.actor, now);
    };
    await dated(e.start_date, l.bill_rate);
    if (before != null) await dated(back, before);
    rates.push(`${pi?.label ?? l.label} ${cad(l.bill_rate)}/${l.uom} for ${e.start_date} to ${e.end_date}${before != null ? `, then back to ${cad(before)}` : ''}`);
  }
  // Draft purchase orders, one per kind of purchase, supplier still to pick.
  const pos: string[] = [];
  let poN = (await t.db.prepare(`SELECT MAX(CAST(SUBSTR(number,4) AS INTEGER)) n FROM purchase_orders WHERE number LIKE 'PO-%'`).first<{ n: number }>())?.n ?? 5000;
  for (const [cat, poCat] of Object.entries(PO_CATS)) {
    const group = ls.filter(l => l.category === cat); if (!group.length) continue;
    const poId = nid('po'); const poNumber = `PO-${++poN}`; let total = 0;
    group.forEach((l, i) => {
      const m = lineMath(e, l); total += m.cost;
      const end = addDays(e.start_date, Math.max(0, Math.ceil(l.days) - 1));
      const rental = poCat === 'rental';
      add('INSERT INTO po_lines (id,po_id,category,label,qty,uom,unit_cost,billable,markup_pct,bill_rate,start_date,end_date,sort) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
        nid('pol'), poId, poCat, l.label, rental ? l.qty : m.units, rental ? 'day' : l.uom, l.cost_rate, l.bill_rate != null || l.markup_pct > 0 ? 1 : 0, l.markup_pct, l.bill_rate, e.start_date, rental ? (end > e.end_date ? e.end_date : end) : '', (i + 1) * 10);
    });
    add('INSERT INTO purchase_orders (id,number,supplier_id,project_id,division_id,status,needed_by,notes,total,source,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      poId, poNumber, '', pid, e.division_id, 'draft', e.start_date, `${CAT_LABEL[cat]} from ${e.number}. Pick the supplier and confirm the costs.`, r2(total), e.number, t.actor, now, now);
    pos.push(`${poNumber} ${CAT_LABEL[cat].toLowerCase()} ${cad(total)}`);
  }
  add(`UPDATE estimates SET status='awarded', awarded_at=?, project_id=?, updated_at=? WHERE id=? AND status IN ('approved','sent')`, now, pid, now, e.id);
  while (st.length) await t.db.batch(st.splice(0, 200));
  await logEvent(t.db, { kind: 'created', actor: t.actor, title: `${e.number} awarded: ${number} set up at ${cad(s.price)}`, body: `Budget as awarded ${cad(s.cost - s.overhead)}. ${needs.length} needs, ${rates.length} rates, ${pos.length} draft purchase orders.`, links: [['project', pid], ['customer', e.customer_id]] } as any);
  return c.json({ ok: true, project: number, budget: s.budget, needs, rates, purchase_orders: pos, today });
});
