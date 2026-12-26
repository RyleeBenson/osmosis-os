// Projects (large-project companies: turnarounds, shutdowns, maintenance programs; private SSI demo 2026-12-07).
// A project holds many jobs over weeks. It keeps the budget as awarded (baseline) next to the current budget
// (baseline plus approved changes), says what it needs per day and shift (people by role, units by type), and lists
// people assigned to it directly (supervisors and hands who are not on a vehicle). Assigned units and staff come from
// the board: bookings on the project's jobs. Actual cost and revenue come from finance.ts for the project's jobs,
// so every number opens down to work orders, timesheets and costs. Nothing here approves money: people edit the budget.
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need, can, divisionScope, type Tenant } from './tenant';
import { localToday } from './sample';
import { logEvent } from './timeline';
import { keepVersion } from './versions';
import { profit, addDays, daysBetween } from './finance';
import { loadProjectSample, loadRosterSample } from '../energy/project-sample';
import { loadPlanSample } from '../energy/plan-sample';
import { poMoney } from './purchasing';
import { workState, bookingDays, bookingShift, previewAdd, buildRoster, restRuleOf, warnRunOf } from './roster';
import { typed, words } from '../asktext';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const projects = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 10)}`;
const nowIso = () => new Date().toISOString();
const str = typed;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const r0 = (n: number) => Math.round(n);

export const KINDS = ['turnaround', 'shutdown', 'maintenance', 'program'] as const;
export const STATUSES = ['planned', 'active', 'closed'] as const;
export const CATEGORIES = ['labour', 'equipment', 'rentals', 'other'] as const;
export const PEOPLE_ROLES = ['supervisor', 'operator', 'swamper', 'labourer'] as const;
const SHIFTS = ['day', 'night'] as const;
const KIND_LABEL: Record<string, string> = { turnaround: 'Turnaround', shutdown: 'Shutdown', maintenance: 'Maintenance', program: 'Program' };

async function nextNumber(db: D1Database) {
  const r = await db.prepare(`SELECT MAX(CAST(SUBSTR(number,3) AS INTEGER)) n FROM projects WHERE number LIKE 'P-%'`).first<{ n: number }>();
  return `P-${(r?.n ?? 1000) + 1}`;
}
async function getProject(t: Tenant, idOrNumber: string) {
  const p = await t.db.prepare(`SELECT p.*, c.name customer, s.name site_name, s.lsd FROM projects p JOIN customers c ON c.id=p.customer_id LEFT JOIN sites s ON s.id=p.site_id WHERE p.id=? OR p.number=?`).bind(idOrNumber, idOrNumber).first<any>();
  if (!p) throw fail('Project not found', 404);
  return p;
}
/** A supervisor sees only the projects they supervise. */
async function supervisorOn(t: Tenant, projectId: string) {
  return !!t.personId && !!(await t.db.prepare(`SELECT 1 FROM project_crew WHERE project_id=? AND person_id=? AND role='supervisor'`).bind(projectId, t.personId).first());
}
const overlaps = (aFrom: string, aTo: string, bFrom: string, bTo: string) => aFrom <= bTo && bFrom <= aTo;

/** Needed against assigned for every day from `from` to `to`, in one pass: people by role and units by type, per
 *  shift. Assigned comes from bookings on the project's jobs (staff roles, unit types; a booking with no shift counts by
 *  its start time) plus people assigned directly who are working that day (not resting on rotation, not on a mob or
 *  demob day: roster.ts workState). Four queries whatever the length of the project. */
export async function staffingRange(t: Tenant, p: any, from: string, to: string) {
  const [needs, direct, booked] = await Promise.all([
    t.db.prepare('SELECT * FROM project_needs WHERE project_id=? AND start_date<=? AND end_date>=?').bind(p.id, to, from).all<any>().then(r => r.results),
    t.db.prepare('SELECT pc.* FROM project_crew pc WHERE pc.project_id=? AND pc.start_date<=? AND pc.end_date>=?').bind(p.id, to, from).all<any>().then(r => r.results),
    t.db.prepare(`SELECT b.id, b.shift, b.start_at, b.end_at, u.unit_no, u.type FROM bookings b JOIN units u ON u.id=b.unit_id JOIN jobs j ON j.id=b.job_id
      WHERE j.project_id=? AND b.start_at < ? AND b.end_at > ?`).bind(p.id, addDays(to, 1) + 'T00:00', from + 'T00:00').all<any>().then(r => r.results),
  ]);
  const crew = booked.length ? (await t.db.prepare(`SELECT cr.booking_id, cr.role, cr.person_id FROM crew cr JOIN bookings b ON b.id=cr.booking_id JOIN jobs j ON j.id=b.job_id WHERE j.project_id=? AND b.start_at < ? AND b.end_at > ?`).bind(p.id, addDays(to, 1) + 'T00:00', from + 'T00:00').all<any>()).results : [];
  const crewBy = new Map<string, any[]>(); for (const c of crew) { const l = crewBy.get(c.booking_id) ?? []; l.push(c); crewBy.set(c.booking_id, l); }
  const out = new Map<string, ReturnType<typeof dayRows>>();
  const people = new Map<string, Map<string, Set<string>>>(), units = new Map<string, Map<string, Set<string>>>();
  const addTo = (mm: Map<string, Map<string, Set<string>>>, d: string, k: string, v: string) => { if (d < from || d > to) return; let m = mm.get(d); if (!m) { m = new Map(); mm.set(d, m); } const s = m.get(k) ?? new Set<string>(); s.add(v); m.set(k, s); };
  for (const b of booked) { const sh = bookingShift(b); for (const d of bookingDays(b.start_at, b.end_at)) { addTo(units, d, `${b.type}|${sh}`, b.unit_no); for (const c of crewBy.get(b.id) ?? []) addTo(people, d, `${c.role}|${sh}`, c.person_id); } }
  for (const r of direct) for (let d = r.start_date < from ? from : r.start_date; d <= r.end_date && d <= to; d = addDays(d, 1)) if (workState(r, d) === 'on') addTo(people, d, `${r.role}|${r.shift}`, r.person_id);
  for (let d = from; d <= to; d = addDays(d, 1)) out.set(d, dayRows(d, needs.filter(n => n.start_date <= d && n.end_date >= d), people.get(d) ?? new Map(), units.get(d) ?? new Map()));
  return out;
}
function dayRows(day: string, needs: any[], people: Map<string, Set<string>>, units: Map<string, Set<string>>) {
  const rows = needs.map(n => {
    const have = (n.kind === 'units' ? units : people).get(`${n.what}|${n.shift}`)?.size ?? 0;
    return { id: n.id as string, kind: n.kind as string, what: n.what as string, shift: n.shift as string, needed: n.qty as number, assigned: have, short: Math.max(0, n.qty - have) };
  });
  // Two needs for the same role and shift on the same day add up.
  const merged: typeof rows = [];
  for (const r of rows) { const m = merged.find(x => x.kind === r.kind && x.what === r.what && x.shift === r.shift); if (m) { m.needed += r.needed; m.short = Math.max(0, m.needed - m.assigned); } else merged.push({ ...r }); }
  // Assigned with no matching need still shows, so nothing on the project is invisible.
  for (const [m, kind] of [[people, 'people'], [units, 'units']] as const) for (const [k, s] of m) {
    const [what, shift] = k.split('|');
    if (!merged.some(r => r.kind === kind && r.what === what && r.shift === shift)) merged.push({ id: '', kind, what, shift, needed: 0, assigned: s.size, short: 0 });
  }
  merged.sort((a, b) => a.kind.localeCompare(b.kind) || a.shift.localeCompare(b.shift) || a.what.localeCompare(b.what));
  const sum = (k: 'people' | 'units', f: 'needed' | 'assigned' | 'short') => merged.filter(r => r.kind === k).reduce((n, r) => n + r[f], 0);
  return { day, rows: merged, people: { needed: sum('people', 'needed'), assigned: sum('people', 'assigned'), short: sum('people', 'short') }, units: { needed: sum('units', 'needed'), assigned: sum('units', 'assigned'), short: sum('units', 'short') } };
}
/** Needed against assigned for one day. */
export async function staffing(t: Tenant, p: any, day: string) { return (await staffingRange(t, p, day, day)).get(day)!; }

/** Budget, spent to date and forecast at completion. Spent comes from finance.ts profit-by-job for the project's jobs
 *  (labour; equipment = fuel + vehicle ownership; supplier costs split into rentals and other by cost category).
 *  Forecast = spent + the current budget's share for the days still to come. Plain arithmetic, labelled as such. */
export async function money(t: Tenant, p: any, today: string) {
  const [lines, jobIds] = await Promise.all([
    t.db.prepare('SELECT * FROM project_budget WHERE project_id=?').bind(p.id).all<any>().then(r => r.results),
    t.db.prepare('SELECT id FROM jobs WHERE project_id=?').bind(p.id).all<any>().then(r => r.results.map((x: any) => x.id as string)),
  ]);
  const to = today < p.end_date ? today : p.end_date;
  const spent = { labour: 0, equipment: 0, rentals: 0, other: 0 }; let revenue = 0, tickets = 0, burden = 0;
  if (jobIds.length && p.start_date <= to) {
    const ids = new Set(jobIds);
    const rows = (await profit(t, 'job', p.start_date, to)) as any;
    // Payroll burden (employer costs on top of pay): the awarded bid's figure, else the company's setting, else none.
    const est = p.estimate_id ? await t.db.prepare('SELECT burden_pct FROM estimates WHERE id=?').bind(p.estimate_id).first<any>() : null;
    burden = Number(est?.burden_pct ?? (t.settings as any).labourBurden ?? 0) || 0;
    for (const r of (rows.rows ?? rows) as any[]) if (ids.has(r.key)) { spent.labour += r.labour * (1 + burden / 100); spent.equipment += r.fuel + r.ownership; revenue += r.revenue; tickets += r.tickets ?? 0; }
    const sup = (await t.db.prepare(`SELECT category, SUM(subtotal) s FROM costs WHERE job_id IN (${jobIds.map(() => '?').join(',')}) AND cost_date>=? AND cost_date<=? AND (po_id IS NULL OR po_id='') GROUP BY category`).bind(...jobIds, p.start_date, to).all<any>()).results;
    for (const s of sup) { if (s.category === 'rental') spent.rentals += s.s ?? 0; else spent.other += s.s ?? 0; }
  }
  // Purchase orders: actual cost by the day (rentals) or as received, and what is committed but not spent yet.
  const po = await poMoney(t.db, p.id, today);
  spent.rentals += po.actual.rentals; spent.other += po.actual.other;
  const committed = { labour: 0, equipment: 0, rentals: po.committed.rentals, other: po.committed.other };
  const [billedRow, changes] = await Promise.all([
    t.db.prepare(`SELECT COALESCE(SUM(m.subtotal),0) s FROM master_tickets m JOIN invoices i ON i.id=m.invoice_id WHERE m.project_id=? AND i.status<>'void'`).bind(p.id).first<any>(),
    t.db.prepare(`SELECT status, COUNT(*) n, COALESCE(SUM(price),0) price FROM project_changes WHERE project_id=? GROUP BY status`).bind(p.id).all<any>().then(r => r.results),
  ]);
  const total = Math.max(1, daysBetween(p.start_date, p.end_date) + 1);
  // Today counts as still to come: its work orders and timesheets are usually not in until tomorrow.
  const left = today < p.start_date ? total : today > p.end_date ? 0 : daysBetween(today, p.end_date) + 1;
  const share = left / total;
  const cats = CATEGORIES.map(cat => {
    const l = lines.find(x => x.category === cat) ?? { id: '', baseline: 0, current: 0, note: '' };
    const s = spent[cat];
    // Still to come is the larger of what is already committed and the current budget's share of the days left.
    const forecast = s + Math.max(committed[cat], l.current * share);
    return { category: cat, id: l.id, baseline: r0(l.baseline), current: r0(l.current), note: l.note, spent: r0(s), committed: r0(committed[cat]), forecast: r0(forecast), over: r0(forecast - l.current) };
  });
  const tot = (k: 'baseline' | 'current' | 'spent' | 'forecast' | 'committed') => cats.reduce((n, c) => n + c[k], 0);
  const ch = (st: string) => changes.find((x: any) => x.status === st) ?? { n: 0, price: 0 };
  const contract = p.contract_value || 0;
  return {
    categories: cats,
    total: { baseline: tot('baseline'), current: tot('current'), spent: tot('spent'), committed: tot('committed'), forecast: tot('forecast') },
    contract_value: r0(contract), burden_pct: burden, earned: r0(revenue), billed: r0(billedRow?.s ?? 0), tickets,
    progress: tot('forecast') > 0 ? Math.min(100, Math.round(tot('spent') / tot('forecast') * 100)) : 0,
    changes: { approved: ch('approved').n, approved_price: r0(ch('approved').price), pending: ch('pending').n, pending_price: r0(ch('pending').price) },
    purchasing: { recoverable: r0(po.recoverable), unbilled: r0(po.unbilled), flags: po.flags },
    margin_baseline: contract > 0 ? Math.round((contract - tot('baseline')) / contract * 1000) / 10 : null,
    margin_forecast: contract > 0 ? Math.round((contract - tot('forecast')) / contract * 1000) / 10 : null,
    days: { total, left, elapsed: total - left },
    method: 'Spent to date comes from work orders, timesheets (pay plus payroll burden), vehicle costs and supplier costs on this project\'s jobs, plus purchase orders (rentals by the day until returned, other lines as received). Committed is approved or issued purchase orders not spent yet. Forecast at completion is spent to date plus the larger of committed and the current budget\'s share for the days left. Earned is ticketed revenue; billed is approved master work orders on invoices. Progress is spent against forecast cost.',
  };
}

projects.get('/', async c => {
  const t = need(c, 'projects'); const today = localToday(t.company.timezone);
  const rows = (await t.db.prepare(`SELECT p.*, c.name customer, (SELECT COUNT(*) FROM jobs j WHERE j.project_id=p.id) jobs FROM projects p JOIN customers c ON c.id=p.customer_id ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, p.start_date`).all<any>()).results;
  const out = []; const scope = await divisionScope(t);
  for (const p of rows) {
    if (t.role === 'supervisor' && !(await supervisorOn(t, p.id))) continue;
    if (scope && p.division_id !== scope) continue;
    const day = today < p.start_date ? p.start_date : today > p.end_date ? p.end_date : today;
    const s = p.status === 'closed' ? null : await staffing(t, p, day);
    out.push({ ...p, kind_label: KIND_LABEL[p.kind] ?? p.kind, staffing_day: day, people: s?.people ?? null, units: s?.units ?? null });
  }
  return c.json({ today, projects: out });
});

/** Load the large-project sample into an empty private workspace (owner only; energy/project-sample.ts refuses anywhere else). */
projects.post('/sample', async c => {
  const t = need(c, 'admin');
  return c.json({ ok: true, ...(await loadProjectSample(t)) });
});

projects.get('/:id', async c => {
  const t = need(c, 'projects'); const today = localToday(t.company.timezone);
  const p = await getProject(t, c.req.param('id'));
  if (t.role === 'supervisor' && !(await supervisorOn(t, p.id))) throw fail('You are not a supervisor on this project.', 403);
  const scope = await divisionScope(t); if (scope && p.division_id !== scope) throw fail('That project belongs to another division.', 403);
  const q = c.req.query('day');
  const day = q && DAY.test(q) ? q : today < p.start_date ? p.start_date : today > p.end_date ? p.end_date : today;
  const [jobs, needs, crew, s] = await Promise.all([
    t.db.prepare(`SELECT j.id, j.number, j.title, j.status, j.req_date, (SELECT GROUP_CONCAT(u.unit_no, ', ') FROM bookings b JOIN units u ON u.id=b.unit_id WHERE b.job_id=j.id) units FROM jobs j WHERE j.project_id=? ORDER BY j.req_date, j.number`).bind(p.id).all<any>().then(r => r.results),
    t.db.prepare('SELECT * FROM project_needs WHERE project_id=? ORDER BY kind, shift, what, start_date').bind(p.id).all<any>().then(r => r.results),
    t.db.prepare('SELECT pc.*, pe.name, pe.position FROM project_crew pc JOIN people pe ON pe.id=pc.person_id WHERE pc.project_id=? ORDER BY pc.role, pe.name').bind(p.id).all<any>().then(r => r.results),
    staffing(t, p, day),
  ]);
  // The short days across the whole project, so the planner sees where the gaps are without stepping day by day.
  const all = await staffingRange(t, p, p.start_date, p.end_date);
  const days = [...all.values()].map(x => ({ day: x.day, people_short: x.people.short, units_short: x.units.short }));
  const showMoney = can(t.role, 'controls');
  const [changes, pos, division, estimate] = await Promise.all([
    showMoney ? t.db.prepare('SELECT * FROM project_changes WHERE project_id=? ORDER BY created_at').bind(p.id).all<any>().then(r => r.results.map((x: any) => ({ ...x, amounts: JSON.parse(x.amounts || '{}') }))) : Promise.resolve(null),
    can(t.role, 'purchasing') ? t.db.prepare(`SELECT po.id, po.number, po.status, po.total, po.needed_by, s.name supplier FROM purchase_orders po LEFT JOIN suppliers s ON s.id=po.supplier_id WHERE po.project_id=? AND po.status<>'void' ORDER BY po.number`).bind(p.id).all<any>().then(r => r.results) : Promise.resolve(null),
    p.division_id ? t.db.prepare('SELECT id, code, name, cost_centre FROM divisions WHERE id=?').bind(p.division_id).first<any>() : Promise.resolve(null),
    p.estimate_id && can(t.role, 'estimates') ? t.db.prepare('SELECT id, number, version FROM estimates WHERE id=?').bind(p.estimate_id).first<any>() : Promise.resolve(null),
  ]);
  return c.json({ project: { ...p, kind_label: KIND_LABEL[p.kind] ?? p.kind }, today, staffing: s, days, jobs, needs, crew, money: showMoney ? await money(t, p, today) : null, changes, purchase_orders: pos, division, estimate,
    can: { change: showMoney && can(t.role, 'projects.write'), decide: can(t.role, 'estimates.approve') || t.role === 'office', purchase: can(t.role, 'purchasing.write') } });
});

function readProject(b: any) {
  const name = str(b.name, 160); if (!name) throw fail('Give the project a name.');
  if (!DAY.test(b.start_date ?? '') || !DAY.test(b.end_date ?? '')) throw fail('Pick the start and end dates.');
  if (b.end_date < b.start_date) throw fail('The end date is before the start date.');
  if (daysBetween(b.start_date, b.end_date) > 1830) throw fail('A project can run for five years at most. Split a longer program into projects.');
  const kind = KINDS.includes(b.kind) ? b.kind : 'turnaround';
  const status = STATUSES.includes(b.status) ? b.status : 'planned';
  const contract = Math.max(0, Number(b.contract_value) || 0);
  return { name, kind, status, start_date: b.start_date as string, end_date: b.end_date as string, shifts: b.shifts === 'day_night' ? 'day_night' : 'day', contract_value: contract, po: str(b.po, 60), notes: words(b.notes), site_id: b.site_id || null };
}

projects.post('/', async c => {
  const t = need(c, 'projects.write'); const b = await c.req.json<any>();
  const cu = await t.db.prepare('SELECT id, name FROM customers WHERE id=?').bind(b.customer_id ?? '').first<any>();
  if (!cu) throw fail('Pick a customer.');
  const v = readProject(b); const id = nid('prj'); const number = await nextNumber(t.db); const now = nowIso();
  await t.db.prepare('INSERT INTO projects (id,number,name,customer_id,site_id,kind,status,start_date,end_date,shifts,contract_value,po,notes,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, number, v.name, cu.id, v.site_id, v.kind, v.status, v.start_date, v.end_date, v.shifts, v.contract_value, v.po, v.notes, t.actor, now, now).run();
  for (const cat of CATEGORIES) {
    const amt = Math.max(0, Number(b.budget?.[cat]) || 0);
    await t.db.prepare('INSERT INTO project_budget (id,project_id,category,baseline,current,note,updated_at) VALUES (?,?,?,?,?,?,?)').bind(nid('pb'), id, cat, amt, amt, '', now).run();
  }
  await logEvent(t.db, { kind: 'created', actor: t.actor, title: `${number} set up: ${v.name}`, body: `${cu.name} · ${v.start_date} to ${v.end_date}`, links: [['project', id], ['customer', cu.id]] } as any);
  return c.json({ id, number });
});

projects.patch('/:id', async c => {
  const t = need(c, 'projects.write'); const p = await getProject(t, c.req.param('id')); const b = await c.req.json<any>();
  const v = readProject({ ...p, ...b });
  await keepVersion(t.db, 'projects', p.id, 'edit', t.actor);
  await t.db.prepare('UPDATE projects SET name=?,kind=?,status=?,start_date=?,end_date=?,shifts=?,contract_value=?,po=?,notes=?,site_id=?,updated_at=? WHERE id=?')
    .bind(v.name, v.kind, v.status, v.start_date, v.end_date, v.shifts, v.contract_value, v.po, v.notes, v.site_id, nowIso(), p.id).run();
  return c.json({ ok: true });
});

/** Change the current budget for one category. The baseline stays as awarded; a change needs a reason. Owner and
 *  office only (money), and the earlier figure is kept as a version. */
projects.put('/:id/budget/:category', async c => {
  const t = need(c, 'billing'); need(c, 'projects.write');
  const p = await getProject(t, c.req.param('id')); const cat = c.req.param('category') as any;
  if (!CATEGORIES.includes(cat)) throw fail('Pick labour, equipment, rentals or other.');
  const b = await c.req.json<any>(); const amt = Number(b.current);
  if (!Number.isFinite(amt) || amt < 0) throw fail('Type the new budget as a number.');
  const note = words(b.note); if (!note) throw fail('Say why the budget changed, for example the approved change order.');
  const row = await t.db.prepare('SELECT * FROM project_budget WHERE project_id=? AND category=?').bind(p.id, cat).first<any>();
  const now = nowIso();
  if (row) { await keepVersion(t.db, 'project_budget', row.id, 'edit', t.actor, note); await t.db.prepare('UPDATE project_budget SET current=?, note=?, updated_at=? WHERE id=?').bind(amt, note, now, row.id).run(); }
  else await t.db.prepare('INSERT INTO project_budget (id,project_id,category,baseline,current,note,updated_at) VALUES (?,?,?,?,?,?,?)').bind(nid('pb'), p.id, cat, amt, amt, note, now).run();
  await logEvent(t.db, { kind: 'note', actor: t.actor, title: `${p.number} ${cat} budget now $${r0(amt).toLocaleString('en-CA')}`, body: note, links: [['project', p.id]] } as any);
  return c.json({ ok: true });
});

/** Change orders: scope added or taken away after award. Requested by whoever runs the project; decided by a second
 *  person (owner, manager or office; not the requester unless an owner). Approval moves the current budget per category
 *  and the contract value; the baseline stays as awarded. Each earlier figure is kept as a version. */
projects.post('/:id/changes', async c => {
  const t = need(c, 'controls'); need(c, 'projects.write');
  const p = await getProject(t, c.req.param('id')); const b = await c.req.json<any>();
  const title = str(b.title, 160); if (!title) throw fail('Say what changed in the scope.');
  const amounts: Record<string, number> = {};
  for (const cat of CATEGORIES) { const v = Number(String(b.amounts?.[cat] ?? 0).replace(/[$,\s]/g, '')); if (!Number.isFinite(v) || Math.abs(v) > 1e8) throw fail(`Type the ${cat} change as a number.`); if (v) amounts[cat] = Math.round(v * 100) / 100; }
  const price = Number(String(b.price ?? 0).replace(/[$,\s]/g, ''));
  if (!Number.isFinite(price) || Math.abs(price) > 1e9) throw fail('Type the price change as a number.');
  if (!price && !Object.keys(amounts).length) throw fail('Put in the cost change, the price change or both.');
  const n = (await t.db.prepare('SELECT COUNT(*) n FROM project_changes WHERE project_id=?').bind(p.id).first<any>())?.n ?? 0;
  const number = `CO-${n + 1}`;
  await t.db.prepare('INSERT INTO project_changes (id,project_id,number,title,reason,amounts,price,customer_ref,status,requested_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .bind(nid('pco'), p.id, number, title, words(b.reason), JSON.stringify(amounts), price, str(b.customer_ref, 60), 'pending', t.actor, nowIso()).run();
  await logEvent(t.db, { kind: 'note', actor: t.actor, title: `${p.number} ${number} requested: ${title}`, body: `Price ${price >= 0 ? '+' : '-'}$${r0(Math.abs(price)).toLocaleString('en-CA')}`, links: [['project', p.id]] } as any);
  return c.json({ ok: true, number });
});
projects.post('/:id/changes/:cid/decide', async c => {
  const t = need(c, 'controls');
  if (!(can(t.role, 'estimates.approve') || t.role === 'office')) throw fail('An owner, manager or the office decides change orders.', 403);
  const p = await getProject(t, c.req.param('id'));
  const co = await t.db.prepare('SELECT * FROM project_changes WHERE id=? AND project_id=?').bind(c.req.param('cid'), p.id).first<any>();
  if (!co) throw fail('Change order not found', 404);
  if (co.status !== 'pending') throw fail(`${co.number} was already ${co.status}.`);
  if (co.requested_by === t.actor && t.role !== 'owner') throw fail('You asked for this change, so someone else decides it.', 403);
  const b = await c.req.json<any>(); const approve = b.decision === 'approve'; const note = words(b.note);
  if (!approve && !note) throw fail('Say why it is turned down.');
  const now = nowIso();
  const r = await t.db.prepare("UPDATE project_changes SET status=?, decided_by=?, decided_at=?, decide_note=? WHERE id=? AND status='pending'").bind(approve ? 'approved' : 'rejected', t.actor, now, note, co.id).run();
  if (!r.meta?.changes) throw fail('Someone decided this just now. Reload it.', 409);
  if (approve) {
    const amounts = JSON.parse(co.amounts || '{}') as Record<string, number>;
    for (const [cat, amt] of Object.entries(amounts)) {
      const row = await t.db.prepare('SELECT * FROM project_budget WHERE project_id=? AND category=?').bind(p.id, cat).first<any>();
      if (row) { await keepVersion(t.db, 'project_budget', row.id, 'edit', t.actor, co.number); await t.db.prepare('UPDATE project_budget SET current=current+?, note=?, updated_at=? WHERE id=?').bind(amt, `${co.number} ${co.title}`, now, row.id).run(); }
      else await t.db.prepare('INSERT INTO project_budget (id,project_id,category,baseline,current,note,updated_at) VALUES (?,?,?,0,?,?,?)').bind(nid('pb'), p.id, cat, amt, `${co.number} ${co.title}`, now).run();
    }
    if (co.price) { await keepVersion(t.db, 'projects', p.id, 'edit', t.actor, co.number); await t.db.prepare('UPDATE projects SET contract_value=contract_value+?, updated_at=? WHERE id=?').bind(co.price, now, p.id).run(); }
  }
  await logEvent(t.db, { kind: 'status', actor: t.actor, title: `${p.number} ${co.number} ${approve ? 'approved' : 'turned down'}: ${co.title}`, body: note, links: [['project', p.id]] } as any);
  return c.json({ ok: true });
});

projects.post('/:id/needs', async c => {
  const t = need(c, 'projects.write'); const p = await getProject(t, c.req.param('id')); const b = await c.req.json<any>();
  const kind = b.kind === 'units' ? 'units' : 'people';
  const what = str(b.what, 40);
  if (kind === 'people' && !PEOPLE_ROLES.includes(what as any)) throw fail('Pick supervisor, operator, helper or labourer.');
  if (kind === 'units' && !(await t.db.prepare('SELECT 1 FROM unit_types WHERE code=?').bind(what).first())) throw fail('Pick a unit type.');
  const shift = b.shift === 'night' ? 'night' : 'day';
  if (shift === 'night' && p.shifts !== 'day_night') throw fail('This project runs days only. Turn on night shift on the project first.');
  const qty = Math.floor(Number(b.qty)); if (!(qty >= 1 && qty <= 500)) throw fail('Say how many, 1 to 500.');
  const from = DAY.test(b.start_date ?? '') ? b.start_date : p.start_date, to = DAY.test(b.end_date ?? '') ? b.end_date : p.end_date;
  if (from < p.start_date || to > p.end_date || to < from) throw fail(`Keep the dates inside the project, ${p.start_date} to ${p.end_date}.`);
  await t.db.prepare('INSERT INTO project_needs (id,project_id,kind,what,shift,qty,start_date,end_date,created_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(nid('pn'), p.id, kind, what, shift, qty, from, to, nowIso()).run();
  return c.json({ ok: true });
});
projects.delete('/:id/needs/:nid', async c => {
  const t = need(c, 'projects.write'); const p = await getProject(t, c.req.param('id'));
  await t.db.prepare('DELETE FROM project_needs WHERE id=? AND project_id=?').bind(c.req.param('nid'), p.id).run();
  return c.json({ ok: true });
});

/** Read a team stretch: role, shift, dates inside the project, rotation and mob/demob days. */
function readStretch(p: any, b: any) {
  const role = PEOPLE_ROLES.includes(b.role) ? b.role : 'labourer';
  const shift = b.shift === 'night' ? 'night' : 'day';
  if (shift === 'night' && p.shifts !== 'day_night') throw fail('This project runs days only. Turn on night shift on the project first.');
  const from = DAY.test(b.start_date ?? '') ? b.start_date : p.start_date, to = DAY.test(b.end_date ?? '') ? b.end_date : p.end_date;
  if (from < p.start_date || to > p.end_date || to < from) throw fail(`Keep the dates inside the project, ${p.start_date} to ${p.end_date}.`);
  const rot_on = Math.max(0, Math.floor(Number(b.rot_on) || 0)), rot_off = Math.max(0, Math.floor(Number(b.rot_off) || 0));
  if ((rot_on > 0) !== (rot_off > 0)) throw fail('A rotation needs both days on and days off, for example 14 on and 7 off.');
  if (rot_on > 180 || rot_off > 180) throw fail('Keep a rotation to 180 days on or off at most.');
  const rot_start = rot_on ? (DAY.test(b.rot_start ?? '') ? b.rot_start : from) : '';
  const mob_days = Math.min(5, Math.max(0, Math.floor(Number(b.mob_days) || 0))), demob_days = Math.min(5, Math.max(0, Math.floor(Number(b.demob_days) || 0)));
  if (mob_days + demob_days >= daysBetween(from, to) + 1) throw fail('Travel days in and out take up the whole stretch. Shorten them or lengthen the dates.');
  return { role, shift, start_date: from as string, end_date: to as string, rot_on, rot_off, rot_start, mob_days, demob_days };
}

/** Everything that stops one person going on this stretch, or that the planner should know first. Refused: off work,
 *  already on this project for those days, on another project or another job on a working day (double-booked), past
 *  the rest rule where the company works, without a reason. Warned: a long run, a night-to-day flip. */
async function checkStretch(t: Tenant, p: any, person: { id: string; name: string }, v: ReturnType<typeof readStretch>, skipRow = '', reason = '') {
  const blocks: string[] = [], warns: string[] = [];
  const mine = await t.db.prepare('SELECT 1 FROM project_crew WHERE person_id=? AND project_id=? AND id<>? AND start_date<=? AND end_date>=?').bind(person.id, p.id, skipRow, v.end_date, v.start_date).first();
  if (mine) blocks.push(`${person.name} is already on this project for some of those days.`);
  const off = await t.db.prepare('SELECT start_date, end_date FROM time_off WHERE person_id=? AND start_date<=? AND end_date>=? LIMIT 1').bind(person.id, v.end_date, v.start_date).first<any>();
  if (off) blocks.push(`${person.name} is off from ${off.start_date} to ${off.end_date}.`);
  const pv = await previewAdd(t, person.id, { project_id: p.id, ...v }, skipRow);
  if (pv.clashes.length) blocks.push(`${person.name} is already on ${pv.clashes.slice(0, 2).join(' and ')}${pv.clashes.length > 2 ? ` and ${pv.clashes.length - 2} more` : ''}. Change that first.`);
  const rest = restRuleOf(t), past = rest > 0 && pv.longest > rest;
  if (past && !reason) blocks.push(`${person.name} would work ${pv.longest} days in a row. The rule where you work is 4 days off in a row after ${rest} work days. Add a rotation, shorten it, or give the reason (for example the permit that varies it).`);
  else if (past) warns.push(`${person.name}: ${pv.longest} days in a row, past the ${rest}-day rest rule. Reason kept: ${reason}`);
  else if (pv.longest > warnRunOf(t)) warns.push(`${person.name} would work ${pv.longest} days in a row.`);
  if (pv.flips) warns.push(`${person.name} goes from nights to days with no day off ${pv.flips === 1 ? 'once' : `${pv.flips} times`}.`);
  return { blocks, warns };
}

/** Assign one or more people to the project for a date range and shift, on a rotation if given, with mob and demob
 *  days. Each person is checked on their own; the ones that pass go on, the rest come back with the reason. */
projects.post('/:id/crew', async c => {
  const t = need(c, 'projects.write'); const p = await getProject(t, c.req.param('id')); const b = await c.req.json<any>();
  const ids: string[] = Array.isArray(b.person_ids) ? b.person_ids.slice(0, 120) : [b.person_id ?? ''];
  if (!ids.length || !ids[0]) throw fail('Pick a person.');
  const v = readStretch(p, b); const reason = words(b.reason);
  const people = (await t.db.prepare(`SELECT id, name FROM people WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<any>()).results;
  if (!people.length) throw fail('Pick a person.');
  const added: string[] = [], refused: { name: string; why: string[] }[] = [], warnings: string[] = []; const now = nowIso();
  for (const person of people) {
    const { blocks, warns } = await checkStretch(t, p, person, v, '', reason);
    if (blocks.length) { refused.push({ name: person.name, why: blocks }); continue; }
    await t.db.prepare('INSERT INTO project_crew (id,project_id,person_id,role,shift,start_date,end_date,rot_on,rot_off,rot_start,mob_days,demob_days,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(nid('pc'), p.id, person.id, v.role, v.shift, v.start_date, v.end_date, v.rot_on, v.rot_off, v.rot_start, v.mob_days, v.demob_days, warns.some(w => w.includes('rest rule')) ? reason : '', now).run();
    added.push(person.name); warnings.push(...warns);
  }
  if (added.length) await logEvent(t.db, { kind: 'note', actor: t.actor, title: `${p.number}: ${added.length === 1 ? added[0] : `${added.length} people`} rostered ${v.shift} shift`, body: `${v.start_date} to ${v.end_date}${v.rot_on ? ` · ${v.rot_on} on, ${v.rot_off} off` : ''}`, links: [['project', p.id]] } as any);
  if (!added.length && people.length === 1) throw fail(refused[0].why.join(' '));
  return c.json({ ok: true, added: added.length, refused, warnings });
});
/** Change someone's stretch: dates, shift, role, rotation, travel days. Checked again; the earlier version is kept. */
projects.patch('/:id/crew/:cid', async c => {
  const t = need(c, 'projects.write'); const p = await getProject(t, c.req.param('id')); const b = await c.req.json<any>();
  const row = await t.db.prepare('SELECT pc.*, pe.name FROM project_crew pc JOIN people pe ON pe.id=pc.person_id WHERE pc.id=? AND pc.project_id=?').bind(c.req.param('cid'), p.id).first<any>();
  if (!row) throw fail('That person is not on this project.', 404);
  const v = readStretch(p, { ...row, ...b }); const reason = words(b.reason);
  const { blocks, warns } = await checkStretch(t, p, { id: row.person_id, name: row.name }, v, row.id, reason || row.note);
  if (blocks.length) throw fail(blocks.join(' '));
  await keepVersion(t.db, 'project_crew', row.id, 'edit', t.actor);
  await t.db.prepare('UPDATE project_crew SET role=?, shift=?, start_date=?, end_date=?, rot_on=?, rot_off=?, rot_start=?, mob_days=?, demob_days=?, note=? WHERE id=?')
    .bind(v.role, v.shift, v.start_date, v.end_date, v.rot_on, v.rot_off, v.rot_start, v.mob_days, v.demob_days, reason || row.note, row.id).run();
  return c.json({ ok: true, warnings: warns });
});
projects.delete('/:id/crew/:cid', async c => {
  const t = need(c, 'projects.write'); const p = await getProject(t, c.req.param('id'));
  const row = await t.db.prepare('SELECT id FROM project_crew WHERE id=? AND project_id=?').bind(c.req.param('cid'), p.id).first<any>();
  if (!row) throw fail('That person is not on this project.', 404);
  await keepVersion(t.db, 'project_crew', row.id, 'remove', t.actor);
  await t.db.prepare('DELETE FROM project_crew WHERE id=?').bind(row.id).run();
  return c.json({ ok: true });
});

/** The project's roster: everyone on it for the weeks asked, by day and shift, with what each shift needs against
 *  who is working it, and the flags (roster.ts). Supervisors see only projects they supervise. */
projects.get('/:id/roster', async c => {
  const t = need(c, 'projects'); const p = await getProject(t, c.req.param('id'));
  if (t.role === 'supervisor' && !(await supervisorOn(t, p.id))) throw fail('You are not a supervisor on this project.', 403);
  const today = localToday(t.company.timezone);
  const qf = c.req.query('from');
  const from = qf && DAY.test(qf) ? qf : today < p.start_date || today > p.end_date ? p.start_date : addDays(today, -2);
  const weeks = Math.min(8, Math.max(1, Math.floor(Number(c.req.query('weeks')) || 4)));
  const r = await buildRoster(t, from, weeks * 7, { project: p.id });
  const lo = from < p.start_date ? p.start_date : from, hi = r.to > p.end_date ? p.end_date : r.to;
  const range = lo <= hi ? await staffingRange(t, p, lo, hi) : new Map();
  // Demand rows: one per role/unit type and shift, needed and assigned for each day of the window.
  const keys = new Map<string, { kind: string; what: string; shift: string; needed: number[]; assigned: number[] }>();
  r.days.forEach((d, i) => { for (const row of range.get(d)?.rows ?? []) { const k = `${row.kind}|${row.what}|${row.shift}`; let e = keys.get(k); if (!e) { e = { kind: row.kind, what: row.what, shift: row.shift, needed: r.days.map(() => 0), assigned: r.days.map(() => 0) }; keys.set(k, e); } e.needed[i] = row.needed; e.assigned[i] = row.assigned; } });
  const demand = [...keys.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.shift.localeCompare(b.shift) || a.what.localeCompare(b.what));
  const crewRows = (await t.db.prepare('SELECT pc.id, pc.person_id, pc.role, pc.shift, pc.start_date, pc.end_date, pc.rot_on, pc.rot_off, pc.rot_start, pc.mob_days, pc.demob_days, pc.note FROM project_crew pc WHERE pc.project_id=? AND pc.start_date<=? AND pc.end_date>=?').bind(p.id, r.to, from).all<any>()).results;
  return c.json({ project: { id: p.id, number: p.number, name: p.name, start_date: p.start_date, end_date: p.end_date, shifts: p.shifts }, today, weeks, ...r, demand, stretches: crewRows });
});

/** People free to fill a gap: not on any project or job on a working day of the range, not off, best fit first
 *  (position matches the role, then fewest days worked in the four weeks before). A planner picks; nothing assigns. */
projects.get('/:id/roster/free', async c => {
  const t = need(c, 'projects.write'); const p = await getProject(t, c.req.param('id'));
  const v = readStretch(p, { role: c.req.query('role'), shift: c.req.query('shift'), start_date: c.req.query('from'), end_date: c.req.query('to') });
  const look = addDays(v.start_date, -28);
  const r = await buildRoster(t, look, daysBetween(look, v.end_date) + 1, { everyone: true });
  const offRows = (await t.db.prepare('SELECT DISTINCT person_id FROM time_off WHERE start_date<=? AND end_date>=?').bind(v.end_date, v.start_date).all<any>()).results;
  const off = new Set(offRows.map((x: any) => x.person_id));
  const startIdx = daysBetween(look, v.start_date);
  const want = v.role.toLowerCase();
  const rows = r.people.filter((x: any) => !off.has(x.id) && x.cells.slice(startIdx).every((cell: string) => !cell || cell.split(' ').every(k => k === 'O' || k.endsWith('R'))))
    .map((x: any) => {
      const worked = x.cells.slice(0, startIdx).filter((cell: string) => cell && cell.split(' ').some(k => k !== 'O' && !k.endsWith('R'))).length;
      let run = 0; for (let i = startIdx - 1; i >= 0; i--) { const cell = x.cells[i]; if (cell && cell.split(' ').some((k: string) => k !== 'O' && !k.endsWith('R'))) run++; else break; }
      return { id: x.id, name: x.name, position: x.position, fits: x.position.toLowerCase() === want, worked_28: worked, run_before: run };
    })
    .sort((a: any, b: any) => Number(b.fits) - Number(a.fits) || a.worked_28 - b.worked_28 || a.name.localeCompare(b.name));
  return c.json({ total: rows.length, fits: rows.filter((x: any) => x.fits).length, people: rows.slice(0, 80) });
});

/** Top up the large-project sample with the January plan and the bench (owner, private sample workspace only). */
projects.post('/sample/roster', async c => {
  const t = need(c, 'admin');
  return c.json({ ok: true, ...(await loadRosterSample(t)) });
});

/** Top up with divisions, bids, change orders, suppliers and purchase orders (owner, private sample workspace only). */
projects.post('/sample/plan', async c => {
  const t = need(c, 'admin');
  return c.json({ ok: true, ...(await loadPlanSample(t, c.env.DB)) });
});

/** Put a job on the project or take it off. The job must be for the project's customer and inside its dates. */
projects.post('/:id/jobs', async c => {
  const t = need(c, 'projects.write'); need(c, 'jobs.write');
  const p = await getProject(t, c.req.param('id')); const b = await c.req.json<any>();
  const j = await t.db.prepare('SELECT id, number, customer_id, req_date, project_id FROM jobs WHERE id=? OR number=?').bind(b.job_id ?? '', b.job_id ?? '').first<any>();
  if (!j) throw fail('Job not found', 404);
  if (b.remove) { if (j.project_id !== p.id) throw fail(`${j.number} is not on this project.`); await keepVersion(t.db, 'jobs', j.id, 'edit', t.actor); await t.db.prepare('UPDATE jobs SET project_id=NULL, updated_at=? WHERE id=?').bind(nowIso(), j.id).run(); return c.json({ ok: true }); }
  if (j.customer_id !== p.customer_id) throw fail(`${j.number} is for another customer.`);
  if (!overlaps(j.req_date, j.req_date, p.start_date, p.end_date)) throw fail(`${j.number} is on ${j.req_date}, outside the project's dates.`);
  if (j.project_id && j.project_id !== p.id) throw fail(`${j.number} is on another project. Take it off that one first.`);
  await keepVersion(t.db, 'jobs', j.id, 'edit', t.actor);
  await t.db.prepare('UPDATE jobs SET project_id=?, updated_at=? WHERE id=?').bind(p.id, nowIso(), j.id).run();
  return c.json({ ok: true });
});
