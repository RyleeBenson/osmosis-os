// Master work orders (large-project companies, private SSI demo 2026-12-07). One per project, day and shift.
// It rolls up what was actually on the project that shift and checks it against the plan:
//   People   timesheets (hours on the project's jobs, or the whole sheet for people assigned to the project directly)
//            against staff on the shift's bookings and the project staff, and the project's needs by role.
//   Units    work orders on the project's jobs against the shift's bookings and the needs by unit type.
//   Rentals  rentals that belong to the project and are out that day.
//   Extras   mileage, standby, materials and fees from the work orders, plus lines a person adds here.
// Missing items are flagged: assigned with no hours, booked with no work order, a work order the customer has not signed,
// a role or unit type short against the plan, a rate off the price book. Vehicle charges and the team on the vehicle are
// billed on the vehicle's work order, so those people carry no rate here; people assigned to the project directly
// (supervisors, labourers) and rentals are billed here at a rate the office approves.
// Approval chain, enforced here: open -> checked (supervisor) -> reviewed (the office) -> approved (office, rates).
// While open the lines are worked out live; checking saves them as they stood. Nothing here sends anything.
import { roundRate, roundTo, sym, big } from './currency';
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need, can, type Tenant } from './tenant';
import { localToday } from './sample';
import { logEvent } from './timeline';
import { priceList } from './tickets';
import { poMasterLines } from './purchasing';
import { addDays, daysBetween } from './finance';
import { typed, words } from '../asktext';
import { companyTax } from './companytax';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const master = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 10)}`;
const nowIso = () => new Date().toISOString();
const str = typed;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const q2 = (n: number) => Math.round(n * 100) / 100;   // hours and quantities
const r2 = (n: number) => roundTo(n);
const cad = (n: number) => `${sym()}${roundRate(n).toLocaleString('en-CA')}`;

export const SECTIONS = ['people', 'units', 'rentals', 'extras'] as const;
const LABOUR_CODE: Record<string, string> = { supervisor: 'SUPER', swamper: 'SWAMPER', labourer: 'LABOUR', operator: 'OPERATOR' };
const ROLE_NOUN: Record<string, [string, string]> = { supervisor: ['supervisor', 'supervisors'], operator: ['operator', 'operators'], swamper: ['swamper', 'swampers'], labourer: ['labourer', 'labourers'] };
const UNIT_KINDS = new Set(['equipment', 'standby', 'labour']);
const EXTRA_KINDS = new Set(['mileage', 'material', 'fee']);
const STATUS_LABEL: Record<string, string> = { open: 'Not checked', checked: 'Checked by supervisor', reviewed: 'Reviewed by the office', approved: 'Approved' };

export type Line = {
  id: string; section: string; ref_id: string; label: string; what: string; detail: string;
  source: [string, string, string][]; planned: boolean; qty: number; uom: string;
  rate: number | null; book_rate: number | null; amount: number; rate_editable: boolean; flags: string[]; manual: boolean;
};

async function getProject(t: Tenant, idOrNumber: string) {
  const p = await t.db.prepare('SELECT p.*, c.name customer FROM projects p JOIN customers c ON c.id=p.customer_id WHERE p.id=? OR p.number=?').bind(idOrNumber, idOrNumber).first<any>();
  if (!p) throw fail('Project not found', 404);
  return p;
}

/** A supervisor works on the master work orders of the projects they supervise, and only those. Everyone else with the
 *  permission sees every project. Checked on the server for every read and write. */
async function supervises(t: Tenant, projectId: string, day?: string) {
  if (t.role !== 'supervisor') return true;
  if (!t.personId) return false;
  const q = day
    ? t.db.prepare(`SELECT 1 FROM project_crew WHERE project_id=? AND person_id=? AND role='supervisor' AND start_date<=? AND end_date>=?`).bind(projectId, t.personId, day, day)
    : t.db.prepare(`SELECT 1 FROM project_crew WHERE project_id=? AND person_id=? AND role='supervisor'`).bind(projectId, t.personId);
  return !!(await q.first());
}
async function mustSupervise(t: Tenant, projectId: string, day?: string) {
  if (!(await supervises(t, projectId, day))) throw fail(day ? 'You are not the supervisor on this project for that day.' : 'You are not a supervisor on this project.', 403);
}

/** Work out the master work order's lines from the records. */
export async function rollup(t: Tenant, p: any, day: string, shift: 'day' | 'night'): Promise<{ lines: Line[]; plan: any[] }> {
  const jobIds = (await t.db.prepare('SELECT id FROM jobs WHERE project_id=?').bind(p.id).all<any>()).results.map((r: any) => r.id as string);
  const inJobs = jobIds.length ? `IN (${jobIds.map(() => '?').join(',')})` : `IN ('')`;
  const shiftOf = (s: string | null | undefined) => s === 'night' ? 'night' : 'day';
  const [bookings, direct, needs, prices] = await Promise.all([
    jobIds.length ? t.db.prepare(`SELECT b.id, b.shift, b.unit_id, b.job_id, u.unit_no, u.type, j.number job_no FROM bookings b JOIN units u ON u.id=b.unit_id JOIN jobs j ON j.id=b.job_id
      WHERE b.job_id ${inJobs} AND SUBSTR(b.start_at,1,10)<=? AND SUBSTR(b.end_at,1,10)>=?`).bind(...jobIds, day, day).all<any>().then(r => r.results.filter((b: any) => shiftOf(b.shift) === shift)) : Promise.resolve([] as any[]),
    t.db.prepare('SELECT pc.*, pe.name FROM project_crew pc JOIN people pe ON pe.id=pc.person_id WHERE pc.project_id=? AND pc.shift=? AND pc.start_date<=? AND pc.end_date>=?').bind(p.id, shift, day, day).all<any>().then(r => r.results),
    t.db.prepare('SELECT * FROM project_needs WHERE project_id=? AND shift=? AND start_date<=? AND end_date>=?').bind(p.id, shift, day, day).all<any>().then(r => r.results),
    priceList(t.db, p.customer_id, day),
  ]);
  const bookIds = bookings.map((b: any) => b.id);
  const crew = bookIds.length ? (await t.db.prepare(`SELECT cr.booking_id, cr.role, cr.person_id, pe.name FROM crew cr JOIN people pe ON pe.id=cr.person_id WHERE cr.booking_id IN (${bookIds.map(() => '?').join(',')})`).bind(...bookIds).all<any>()).results : [];
  const book = (code: string) => prices.find((x: any) => x.code === code) ?? null;
  const bookForType = (type: string) => prices.find((x: any) => x.kind === 'equipment' && x.unit_type === type) ?? null;

  // ---------- people ----------
  type P = { person_id: string; name: string; role: string; direct: boolean; booking?: any; src: [string, string, string][] };
  const expected = new Map<string, P>();
  for (const c of crew) { const b = bookings.find((x: any) => x.id === c.booking_id); if (!expected.has(c.person_id)) expected.set(c.person_id, { person_id: c.person_id, name: c.name, role: c.role || 'operator', direct: false, booking: b, src: [['job', b.job_id, `${b.job_no} · ${b.unit_no}`]] }); }
  for (const d of direct) { const e = expected.get(d.person_id); if (e) { e.direct = true; } else expected.set(d.person_id, { person_id: d.person_id, name: d.name, role: d.role, direct: true, src: [['project', p.id, p.number]] }); }
  // Hours: lines on the project's jobs; for people on the project directly, the whole sheet when no line names a job.
  const sheetRows = (await t.db.prepare(`SELECT ts.id, ts.person_id, ts.status, ts.hours sheet_hours, pe.name, tl.job_id, tl.booking_id, tl.hours line_hours
    FROM timesheets ts JOIN people pe ON pe.id=ts.person_id LEFT JOIN timesheet_lines tl ON tl.timesheet_id=ts.id
    WHERE ts.work_date=? AND (ts.person_id IN (${[...expected.keys(), ''].map(() => '?').join(',')}) OR tl.job_id ${inJobs})`).bind(day, ...expected.keys(), '', ...jobIds).all<any>()).results;
  const sheets = new Map<string, { id: string; status: string; name: string; sheet_hours: number; job_hours: number; any_job_line: boolean; night: boolean; other: boolean }>();
  // People planned on the other shift that day: their hours belong to that shift's master work order.
  const otherShift = new Set((await t.db.prepare('SELECT person_id FROM project_crew WHERE project_id=? AND shift<>? AND start_date<=? AND end_date>=?').bind(p.id, shift, day, day).all<any>()).results.map((r: any) => r.person_id as string));
  for (const r of sheetRows) {
    const s = sheets.get(r.person_id) ?? { id: r.id, status: r.status, name: r.name, sheet_hours: r.sheet_hours ?? 0, job_hours: 0, any_job_line: false, night: false, other: false };
    if (r.job_id) { s.any_job_line = true; if (jobIds.includes(r.job_id)) s.job_hours += r.line_hours ?? 0; }
    if (r.booking_id && bookIds.includes(r.booking_id)) s.night = shift === 'night';
    else if (r.booking_id && r.job_id && jobIds.includes(r.job_id)) s.other = true;  // a booking of this project on the other shift
    sheets.set(r.person_id, s);
  }
  const lines: Line[] = [];
  const base = (o: Partial<Line>): Line => ({ id: '', section: 'people', ref_id: '', label: '', what: '', detail: '', source: [], planned: false, qty: 0, uom: 'hr', rate: null, book_rate: null, amount: 0, rate_editable: false, flags: [], manual: false, ...o });
  for (const e of expected.values()) {
    const s = sheets.get(e.person_id);
    const hours = s ? q2(e.direct && !s.any_job_line ? s.sheet_hours : s.job_hours) : 0;
    const flags: string[] = [];
    if (!s || hours <= 0) flags.push('No hours recorded');
    else if (s.status === 'draft') flags.push('Timesheet not submitted yet');
    const src = [...e.src]; if (s) src.push(['timesheet', s.id, 'Timesheet']);
    if (e.direct) {
      const pi = book(LABOUR_CODE[e.role] ?? '');
      if (hours > 0 && !pi) flags.push(`No ${ROLE_NOUN[e.role]?.[0] ?? e.role} rate in the price book`);
      lines.push(base({ ref_id: e.person_id, label: e.name, what: e.role, detail: 'On the project', source: src, planned: true, qty: hours, rate: pi?.rate ?? null, book_rate: pi?.rate ?? null, amount: r2(hours * (pi?.rate ?? 0)), rate_editable: true, flags }));
    } else {
      lines.push(base({ ref_id: e.person_id, label: e.name, what: e.role, detail: `On ${e.booking.unit_no}, billed on its work order`, source: src, planned: true, qty: hours, flags }));
    }
  }
  // Hours on the project's jobs from someone who was not on the plan for this shift.
  for (const [pid, s] of sheets) {
    if (expected.has(pid) || s.job_hours <= 0 || s.other || otherShift.has(pid)) continue;
    if (shift === 'night' && !s.night) continue;  // night hours show only when the line names a night booking
    lines.push(base({ ref_id: pid, label: s.name, what: 'labourer', detail: 'Hours on this project\'s jobs', source: [['timesheet', s.id, 'Timesheet']], qty: q2(s.job_hours), flags: ['Not on the plan for this shift'] }));
  }

  // ---------- units ----------
  const tickets = jobIds.length ? (await t.db.prepare(`SELECT ft.id, ft.number, ft.status, ft.unit_id, ft.booking_id, ft.job_id, u.unit_no, u.type, b.shift FROM field_tickets ft LEFT JOIN units u ON u.id=ft.unit_id LEFT JOIN bookings b ON b.id=ft.booking_id
    WHERE ft.job_id ${inJobs} AND ft.work_date=? AND ft.status<>'void'`).bind(...jobIds, day).all<any>()).results.filter((x: any) => x.booking_id ? shiftOf(x.shift) === shift : shift === 'day') : [];
  const tlines = tickets.length ? (await t.db.prepare(`SELECT * FROM ticket_lines WHERE ticket_id IN (${tickets.map(() => '?').join(',')}) ORDER BY sort`).bind(...tickets.map((x: any) => x.id)).all<any>()).results : [];
  const seenTickets = new Set<string>();
  const unitLine = (unitId: string, unitNo: string, type: string, b: any | null) => {
    const tks = tickets.filter((x: any) => x.unit_id === unitId && !seenTickets.has(x.id));
    tks.forEach((x: any) => seenTickets.add(x.id));
    const ls = tlines.filter((l: any) => tks.some((x: any) => x.id === l.ticket_id));
    const hours = q2(ls.filter((l: any) => l.kind === 'equipment' && l.uom === 'hr').reduce((n: number, l: any) => n + l.qty, 0));
    const amount = r2(ls.filter((l: any) => UNIT_KINDS.has(l.kind)).reduce((n: number, l: any) => n + l.amount, 0));
    const flags: string[] = [];
    if (b && !tks.length) flags.push('No work order');
    if (!b) flags.push('Not on the plan for this shift');
    for (const x of tks) {
      if (x.status === 'draft') flags.push(`${x.number} not submitted yet`);
      else if (x.status === 'submitted') flags.push(`${x.number} not signed by the customer yet`);
      else if (x.status === 'disputed') flags.push(`${x.number} disputed by the customer`);
    }
    for (const l of ls) if (UNIT_KINDS.has(l.kind) && l.book_rate != null && Math.abs(l.rate - l.book_rate) > 0.004) flags.push(`${l.label} at ${cad(l.rate)}, price book ${cad(l.book_rate)}`);
    const pi = bookForType(type);
    const ticketRate = ls.find((l: any) => l.kind === 'equipment')?.rate ?? null;
    const src: [string, string, string][] = [];
    if (b) src.push(['job', b.job_id, `${b.job_no}`]);
    for (const x of tks) src.push(['ticket', x.id, x.number]);
    lines.push(base({ section: 'units', ref_id: unitId, label: unitNo, what: type, detail: tks.length ? `Billed on ${tks.map((x: any) => x.number).join(', ')}, staff on the vehicle included` : 'Booked for this shift', source: src, planned: !!b, qty: hours, rate: ticketRate, book_rate: pi?.rate ?? null, amount, flags }));
  };
  const unitsDone = new Set<string>();
  for (const b of bookings) { if (unitsDone.has(b.unit_id)) continue; unitsDone.add(b.unit_id); unitLine(b.unit_id, b.unit_no, b.type, b); }
  for (const x of tickets) if (x.unit_id && !unitsDone.has(x.unit_id)) { unitsDone.add(x.unit_id); unitLine(x.unit_id, x.unit_no ?? 'Unit', x.type ?? '', null); }

  // ---------- rentals (counted on the day shift) ----------
  if (shift === 'day') {
    const rents = (await t.db.prepare(`SELECT r.id, r.number, r.status, r.qty, r.start_date, r.end_date, ri.name, ri.price_day FROM rentals r JOIN rental_items ri ON ri.id=r.rental_item_id
      WHERE r.project_id=? AND r.kind='rent' AND r.start_date<=? AND r.end_date>=? AND r.status IN ('requested','confirmed','out','returned')`).bind(p.id, day, day).all<any>()).results;
    for (const r of rents) {
      const flags: string[] = [];
      if (r.status === 'requested') flags.push(`${r.number} not confirmed yet`);
      else if (r.status === 'confirmed' && day > r.start_date) flags.push(`${r.number} not marked out`);
      if (r.price_day == null) flags.push('No day price on the rental item');
      const qty = r.qty || 1;
      lines.push(base({ section: 'rentals', ref_id: r.id, label: r.name, what: 'rental', detail: `${r.number}, out ${r.start_date} to ${r.end_date}`, source: [['rental', r.id, r.number]], planned: true, qty, uom: 'day', rate: r.price_day ?? null, book_rate: r.price_day ?? null, amount: r2(qty * (r.price_day ?? 0)), rate_editable: true, flags }));
    }
  }

  // ---------- billable purchases: rented-in equipment on rent, other lines received that day ----------
  for (const l of await poMasterLines(t.db, p.id, day, shift)) lines.push(base(l));

  // ---------- extras from the work orders ----------
  for (const l of tlines.filter((l: any) => EXTRA_KINDS.has(l.kind))) {
    const tk = tickets.find((x: any) => x.id === l.ticket_id);
    const flags: string[] = [];
    if (l.book_rate != null && Math.abs(l.rate - l.book_rate) > 0.004) flags.push(`At ${cad(l.rate)}, price book ${cad(l.book_rate)}`);
    lines.push(base({ section: 'extras', ref_id: l.price_item_id ?? '', label: l.label, what: l.kind, detail: `On ${tk?.number ?? 'a work order'}${tk?.unit_no ? ` (${tk.unit_no})` : ''}`, source: [['ticket', l.ticket_id, tk?.number ?? 'Work order']], planned: true, qty: l.qty, uom: l.uom, rate: l.rate, book_rate: l.book_rate ?? null, amount: r2(l.amount), flags }));
  }

  // ---------- against the plan: needs by role and unit type ----------
  const plan: any[] = [];
  for (const n of needs) {
    const have = n.kind === 'people'
      ? lines.filter(l => l.section === 'people' && l.what === n.what && l.qty > 0).length
      : lines.filter(l => l.section === 'units' && l.what === n.what && l.source.some(s => s[0] === 'ticket')).length;
    plan.push({ kind: n.kind, what: n.what, needed: n.qty, recorded: have, short: Math.max(0, n.qty - have) });
  }
  return { lines, plan };
}

const exceptionsOf = (lines: Line[], plan: any[]) => lines.filter(l => l.flags.length).length + plan.filter(x => x.short > 0).length;
const totalOf = (lines: Line[]) => r2(lines.reduce((n, l) => n + (l.amount || 0), 0));
const fromRow = (r: any): Line => ({ ...r, source: JSON.parse(r.source || '[]'), flags: JSON.parse(r.flags || '[]'), planned: !!r.planned, rate_editable: !!r.rate_editable, manual: !!r.manual });

async function nextNumber(db: D1Database) {
  const r = await db.prepare(`SELECT MAX(CAST(SUBSTR(number,3) AS INTEGER)) n FROM master_tickets WHERE number LIKE 'M-%'`).first<{ n: number }>();
  return `M-${(r?.n ?? 1000) + 1}`;
}
async function findMaster(t: Tenant, projectId: string, day: string, shift: string) {
  return t.db.prepare('SELECT * FROM master_tickets WHERE project_id=? AND work_date=? AND shift=?').bind(projectId, day, shift).first<any>();
}
async function ensureMaster(t: Tenant, p: any, day: string, shift: string) {
  const m = await findMaster(t, p.id, day, shift); if (m) return m;
  const now = nowIso(), id = nid('mt'), tax = await companyTax(t);
  await t.db.prepare('INSERT INTO master_tickets (id,number,project_id,work_date,shift,status,created_at,updated_at,tax_name,tax_rate) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(id, await nextNumber(t.db), p.id, day, shift, 'open', now, now, tax.name, tax.rate).run();
  return findMaster(t, p.id, day, shift);
}

function readKey(c: any, p: any) {
  const day = c.req.param('day'); const shift = c.req.param('shift');
  if (!DAY.test(day)) throw fail('Pick a day.');
  if (shift !== 'day' && shift !== 'night') throw fail('Pick day or night shift.');
  if (shift === 'night' && p.shifts !== 'day_night') throw fail('This project runs days only.');
  if (day < p.start_date || day > p.end_date) throw fail(`That day is outside the project, ${p.start_date} to ${p.end_date}.`);
  return { day, shift: shift as 'day' | 'night' };
}

/** The whole master work order: saved lines once checked, otherwise worked out now (plus manual lines). Money (rates and
 *  amounts) only for roles with billing; everyone else sees quantities and flags. */
async function view(t: Tenant, p: any, day: string, shift: 'day' | 'night') {
  const m = await findMaster(t, p.id, day, shift);
  const manual = m ? (await t.db.prepare('SELECT * FROM master_ticket_lines WHERE master_id=? AND manual=1 ORDER BY sort, created_at').bind(m.id).all<any>()).results.map(fromRow) : [];
  let lines: Line[]; let plan: any[];
  if (!m || m.status === 'open') { const r = await rollup(t, p, day, shift); lines = [...r.lines, ...manual]; plan = r.plan; }
  else {
    lines = (await t.db.prepare('SELECT * FROM master_ticket_lines WHERE master_id=? ORDER BY sort, created_at').bind(m.id).all<any>()).results.map(fromRow);
    const planRow = lines.find(l => l.section === 'plan'); plan = planRow ? JSON.parse(planRow.detail || '[]') : [];
    lines = lines.filter(l => l.section !== 'plan');
  }
  const money = can(t.role, 'billing');
  const strip = (l: Line) => money ? l : { ...l, rate: null, book_rate: null, amount: 0, flags: l.flags.filter(f => !/price book|rate in the|day price/.test(f)) };
  const out = lines.map(strip);
  const steps = {
    check: can(t.role, 'master.check') && (!m || m.status === 'open') && await supervises(t, p.id, day),
    review: can(t.role, 'master.review') && m?.status === 'checked',
    approve: can(t.role, 'master.approve') && m?.status === 'reviewed',
    send_back: m && ((m.status === 'checked' && can(t.role, 'master.review')) || (m.status === 'reviewed' && can(t.role, 'master.approve'))),
    add_extra: can(t.role, 'master.check') && (!m || m.status === 'open') && await supervises(t, p.id, day),
  };
  return {
    project: { id: p.id, number: p.number, name: p.name, customer: p.customer, customer_id: p.customer_id, shifts: p.shifts, start_date: p.start_date, end_date: p.end_date },
    day, shift, ticket: m ? { ...m, status_label: STATUS_LABEL[m.status], invoice_number: money && m.invoice_id ? (await t.db.prepare('SELECT number FROM invoices WHERE id=?').bind(m.invoice_id).first<any>())?.number ?? null : null } : { number: null, status: 'open', status_label: 'Not checked' },
    lines: out, plan, exceptions: exceptionsOf(lines, plan), total: money ? totalOf(lines) : null, money, steps,
    live: !m || m.status === 'open',
  };
}

// ---------------- routes ----------------

/** What is waiting, across projects: shifts past with no check, checked waiting for the office, reviewed waiting for the
 *  office. Supervisors see only the projects they supervise. ?project= narrows it to one project with every day. */
master.get('/', async c => {
  const t = need(c, 'master'); const today = localToday(t.company.timezone);
  const pq = c.req.query('project');
  let projects = (await t.db.prepare(`SELECT p.id, p.number, p.name, p.start_date, p.end_date, p.shifts, p.status, c.name customer FROM projects p JOIN customers c ON c.id=p.customer_id WHERE p.status<>'planned' ${pq ? 'AND (p.id=? OR p.number=?)' : ''} ORDER BY p.start_date`).bind(...(pq ? [pq, pq] : [])).all<any>()).results;
  if (t.role === 'supervisor') { const mine = []; for (const p of projects) if (await supervises(t, p.id)) mine.push(p); projects = mine; }
  const ids = projects.map(p => p.id);
  const saved = ids.length ? (await t.db.prepare(`SELECT id, number, project_id, work_date, shift, status, exceptions, subtotal, checked_by, reviewed_by, approved_by, returned_reason, updated_at FROM master_tickets WHERE project_id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<any>()).results : [];
  const money = can(t.role, 'billing');
  const rows: any[] = [];
  for (const p of projects) {
    const last = today < p.end_date ? today : p.end_date;
    const span = p.start_date <= last ? Math.min(120, daysBetween(p.start_date, last) + 1) : 0;
    for (let i = span - 1; i >= 0; i--) {
      const day = addDays(p.start_date, i);
      for (const shift of p.shifts === 'day_night' ? ['day', 'night'] : ['day']) {
        const m = saved.find(s => s.project_id === p.id && s.work_date === day && s.shift === shift);
        rows.push({ project_id: p.id, project: p.number, project_name: p.name, customer: p.customer, day, shift, number: m?.number ?? null, status: m?.status ?? 'open', status_label: m ? STATUS_LABEL[m.status] : 'Not checked', exceptions: m && m.status !== 'open' ? m.exceptions : null, subtotal: money && m?.status === 'approved' ? m.subtotal : null, returned_reason: m?.status === 'open' ? m.returned_reason : '', updated_at: m?.updated_at ?? null });
      }
    }
  }
  rows.sort((a, b) => b.day.localeCompare(a.day) || a.project.localeCompare(b.project) || (a.shift === 'day' ? -1 : 1));  // newest shift first, across projects
  const count = (s: string) => rows.filter(r => r.status === s).length;
  return c.json({ today, rows, counts: { open: count('open'), checked: count('checked'), reviewed: count('reviewed'), approved: count('approved') }, money });
});

master.get('/:project/:day/:shift', async c => {
  const t = need(c, 'master'); const p = await getProject(t, c.req.param('project')); const { day, shift } = readKey(c, p);
  await mustSupervise(t, p.id);
  return c.json(await view(t, p, day, shift));
});

/** The supervisor adds what the records do not show (a delivery, a callout, consumables). The office rates it. */
master.post('/:project/:day/:shift/extras', async c => {
  const t = need(c, 'master.check'); const p = await getProject(t, c.req.param('project')); const { day, shift } = readKey(c, p);
  await mustSupervise(t, p.id, day);
  const b = await c.req.json<any>();
  const label = str(b.label, 120); if (!label) throw fail('Say what the extra is.');
  const qty = Number(b.qty); if (!(qty > 0 && qty <= 100000)) throw fail('Say how many.');
  const uom = ['hr', 'day', 'each', 'km', 'm3', 'L'].includes(b.uom) ? b.uom : 'each';
  const m = await ensureMaster(t, p, day, shift);
  if (m.status !== 'open') throw fail('This master work order is already checked. Send it back first to add to it.');
  await t.db.prepare('INSERT INTO master_ticket_lines (id,master_id,section,label,what,detail,qty,uom,rate_editable,flags,manual,sort,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,1,?,1,?,?,?)')
    .bind(nid('ml'), m.id, 'extras', label, 'manual', words(b.detail) || `Added by ${t.actor}`, qty, uom, JSON.stringify(['Added on the master work order, needs a rate']), 900, t.actor, nowIso()).run();
  return c.json({ ok: true });
});
master.delete('/:project/:day/:shift/extras/:lid', async c => {
  const t = need(c, 'master.check'); const p = await getProject(t, c.req.param('project')); const { day, shift } = readKey(c, p);
  await mustSupervise(t, p.id, day);
  const m = await findMaster(t, p.id, day, shift); if (!m) throw fail('Line not found', 404);
  if (m.status !== 'open') throw fail('This master work order is already checked. Send it back first.');
  await t.db.prepare('DELETE FROM master_ticket_lines WHERE id=? AND master_id=? AND manual=1').bind(c.req.param('lid'), m.id).run();
  return c.json({ ok: true });
});

/** Save a shift's lines as they stand and mark it checked. Used by the supervisor's Check and by the sample loader. */
export async function checkShift(t: Tenant, p: any, day: string, shift: 'day' | 'night', note: string, at?: string) {
  const m0 = await findMaster(t, p.id, day, shift);
  if (m0 && m0.status !== 'open') throw fail(`Already ${STATUS_LABEL[m0.status].toLowerCase()}.`);
  const { lines, plan } = await rollup(t, p, day, shift);
  const m = await ensureMaster(t, p, day, shift);
  const manual = (await t.db.prepare('SELECT * FROM master_ticket_lines WHERE master_id=? AND manual=1').bind(m.id).all<any>()).results.map(fromRow);
  const exceptions = exceptionsOf([...lines, ...manual], plan);
  if (exceptions > 0 && !note) throw fail(`There ${exceptions === 1 ? 'is 1 item' : `are ${exceptions} items`} flagged. Say what happened before you check it.`);
  const now = at ?? nowIso();
  const st = [t.db.prepare('DELETE FROM master_ticket_lines WHERE master_id=? AND manual=0').bind(m.id)];
  const order = { people: 100, units: 200, rentals: 300, extras: 400 } as Record<string, number>;
  lines.forEach((l, i) => st.push(t.db.prepare('INSERT INTO master_ticket_lines (id,master_id,section,ref_id,label,what,detail,source,planned,qty,uom,rate,book_rate,amount,rate_editable,flags,manual,sort,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?)')
    .bind(nid('ml'), m.id, l.section, l.ref_id, l.label, l.what, l.detail, JSON.stringify(l.source), l.planned ? 1 : 0, l.qty, l.uom, l.rate, l.book_rate, l.amount, l.rate_editable ? 1 : 0, JSON.stringify(l.flags), (order[l.section] ?? 500) + i, t.actor, now)));
  st.push(t.db.prepare('INSERT INTO master_ticket_lines (id,master_id,section,label,detail,manual,sort,created_at) VALUES (?,?,?,?,?,0,0,?)').bind(nid('ml'), m.id, 'plan', 'Against the plan', JSON.stringify(plan), now));
  st.push(t.db.prepare(`UPDATE master_tickets SET status='checked', note=?, checked_by=?, checked_at=?, exceptions=?, returned_reason='', returned_by='', updated_at=? WHERE id=? AND status='open'`).bind(note, t.actor, now, exceptions, now, m.id));
  await t.db.batch(st);
  await logEvent(t.db, { at: now, sample: !!at, kind: 'status', actor: t.actor, title: `${m.number} checked: ${p.number} ${day} ${shift} shift`, body: exceptions ? `${exceptions} flagged. ${note}` : 'Nothing flagged.', links: [['project', p.id]] } as any);
  return m;
}

/** Supervisor checks: saves the lines as they stand. With exceptions, the supervisor must say what happened. */
master.post('/:project/:day/:shift/check', async c => {
  const t = need(c, 'master.check'); const p = await getProject(t, c.req.param('project')); const { day, shift } = readKey(c, p);
  await mustSupervise(t, p.id, day);
  const today = localToday(t.company.timezone);
  if (day > today) throw fail('That shift has not happened yet.');
  const b = await c.req.json<any>().catch(() => ({}));
  const m = await checkShift(t, p, day, shift, words(b.note));
  return c.json({ ok: true, number: m.number });
});

/** Office reviews the checked quantities. */
master.post('/:project/:day/:shift/review', async c => {
  const t = need(c, 'master.review'); const p = await getProject(t, c.req.param('project')); const { day, shift } = readKey(c, p);
  const m = await findMaster(t, p.id, day, shift);
  if (!m || m.status !== 'checked') throw fail('The office reviews a master work order after the supervisor checks it.');
  const now = nowIso();
  await t.db.prepare(`UPDATE master_tickets SET status='reviewed', reviewed_by=?, reviewed_at=?, updated_at=? WHERE id=? AND status='checked'`).bind(t.actor, now, now, m.id).run();
  await logEvent(t.db, { kind: 'status', actor: t.actor, title: `${m.number} reviewed by the office`, body: `${p.number} ${day} ${shift} shift`, links: [['project', p.id]] } as any);
  return c.json({ ok: true });
});

/** The office approves the rates: lines billed here (people on the project, rentals, added extras) take the rate the
 *  office confirms; lines billed on work orders keep the work order's amounts. Every billable line needs a rate. */
master.post('/:project/:day/:shift/approve', async c => {
  const t = need(c, 'master.approve'); need(c, 'billing');
  const p = await getProject(t, c.req.param('project')); const { day, shift } = readKey(c, p);
  const m = await findMaster(t, p.id, day, shift);
  if (!m || m.status !== 'reviewed') throw fail('The office approves a master work order after the office reviews it.');
  const b = await c.req.json<any>().catch(() => ({}));
  const rates: Record<string, unknown> = b.rates ?? {};
  const rows = (await t.db.prepare(`SELECT * FROM master_ticket_lines WHERE master_id=? AND section<>'plan'`).bind(m.id).all<any>()).results;
  const st: D1PreparedStatement[] = []; const changed: string[] = []; let subtotal = 0;
  for (const l of rows) {
    let rate = l.rate as number | null;
    if (l.rate_editable && rates[l.id] != null && rates[l.id] !== '') {
      const v = Number(rates[l.id]); if (!Number.isFinite(v) || v < 0 || v > big(100000)) throw fail(`Check the rate for ${l.label}.`);
      rate = roundRate(v);
    }
    if (l.rate_editable) {
      if (l.qty > 0 && rate == null) throw fail(`Set a rate for ${l.label} before approving.`);
      const amount = r2(l.qty * (rate ?? 0)); subtotal += amount;
      if (rate !== l.rate) changed.push(`${l.label} ${cad(rate ?? 0)}${l.book_rate != null ? ` (book ${cad(l.book_rate)})` : ''}`);
      st.push(t.db.prepare('UPDATE master_ticket_lines SET rate=?, amount=? WHERE id=?').bind(rate, amount, l.id));
    } else subtotal += l.amount || 0;
  }
  const now = nowIso(), tax = await companyTax(t);   // approving is what fixes the price, so it takes the tax charged now
  st.push(t.db.prepare(`UPDATE master_tickets SET status='approved', approved_by=?, approved_at=?, subtotal=?, tax_name=?, tax_rate=?, updated_at=? WHERE id=? AND status='reviewed'`).bind(t.actor, now, r2(subtotal), tax.name, tax.rate, now, m.id));
  await t.db.batch(st);
  await logEvent(t.db, { kind: 'status', actor: t.actor, title: `${m.number} approved at ${cad(subtotal)}`, body: changed.length ? `Rates set: ${changed.join('; ')}` : 'Rates as on the price book and work orders.', links: [['project', p.id]] } as any);
  return c.json({ ok: true, subtotal: r2(subtotal) });
});

/** Send it back to the supervisor with a reason (the office from checked, the office from reviewed). Lines go back to
 *  being worked out live, so a fixed timesheet or work order shows up. Lines a person added stay. */
master.post('/:project/:day/:shift/send-back', async c => {
  const t = need(c, 'master'); const p = await getProject(t, c.req.param('project')); const { day, shift } = readKey(c, p);
  const m = await findMaster(t, p.id, day, shift);
  if (!m) throw fail('Nothing to send back.');
  if (!((m.status === 'checked' && can(t.role, 'master.review')) || (m.status === 'reviewed' && can(t.role, 'master.approve')))) throw fail(m.status === 'approved' ? 'An approved master work order stays approved.' : 'Your role can\'t send this one back.', 403);
  const b = await c.req.json<any>().catch(() => ({}));
  const reason = words(b.reason); if (!reason) throw fail('Say what needs fixing.');
  const now = nowIso();
  await t.db.batch([
    t.db.prepare('DELETE FROM master_ticket_lines WHERE master_id=? AND manual=0').bind(m.id),
    t.db.prepare(`UPDATE master_tickets SET status='open', returned_by=?, returned_reason=?, checked_by='', checked_at='', reviewed_by='', reviewed_at='', updated_at=? WHERE id=?`).bind(t.actor, reason, now, m.id),
  ]);
  await logEvent(t.db, { kind: 'status', actor: t.actor, title: `${m.number} sent back to the supervisor`, body: reason, links: [['project', p.id]] } as any);
  return c.json({ ok: true });
});
