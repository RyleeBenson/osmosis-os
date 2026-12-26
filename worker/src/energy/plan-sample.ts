// Sample top-up for the private large-project workspace (SSI demo, 2026-12-08): divisions and cost centres, bids in
// every state (the awarded one behind P-1001), change orders, suppliers and purchase orders with a rental still out past
// its date and billable consumables not billed yet. Made-up names and figures only. Loads once, after the project and
// roster samples, and only into a private workspace (same rule as project-sample.ts).
import type { Tenant } from '../ops/tenant';
import { localToday } from '../ops/sample';
import { addDays } from '../ops/finance';
import { totals } from '../ops/estimates';
import { money } from '../ops/projects';

const nowIso = () => new Date().toISOString();
const r2 = (n: number) => Math.round(n * 100) / 100;

// cost per hour (equipment: owning and running with fuel, operator not included), bill per hour from the price book
const EQ: Record<string, [number, number]> = { vac: [108, 175], hydrovac: [155, 245], pressure: [97, 175], flushby: [102, 185], pickup: [42, 85], picker: [122, 195] };
const LAB: Record<string, [number, number | null]> = { operator: [42, 62], swamper: [34, 68], labourer: [31, 62], supervisor: [58, 95] };
type Crew = { units: [string, number, 'day' | 'night'][]; people: [string, number, 'day' | 'night'][] };
type L = { category: string; label: string; role?: string; unit_type?: string; shift?: string; qty: number; days: number; hours?: number; uom: string; cost_rate: number; bill_rate: number | null; markup_pct?: number };

function crewLines(c: Crew, days: number, bump = 0): L[] {
  const out: L[] = [];
  for (const [role, qty, shift] of c.people) {
    const [cost, bill] = LAB[role];
    out.push({ category: role === 'supervisor' ? 'supervision' : 'labour', label: `${role[0].toUpperCase()}${role.slice(1)}s, ${shift} shift`, role, shift, qty, days, uom: 'hr', cost_rate: cost, bill_rate: bill == null ? null : bill + (role === 'supervisor' ? 0 : bump) });
  }
  for (const [type, qty, shift] of c.units) {
    const [cost, bill] = EQ[type];
    out.push({ category: 'equipment', label: `${type === 'vac' ? 'Vac trucks' : type === 'hydrovac' ? 'Hydrovacs' : type === 'pressure' ? 'Pressure trucks' : type === 'flushby' ? 'Flush-bys' : type === 'picker' ? 'Picker trucks' : 'Pickups'}, ${shift} shift`, unit_type: type, shift, qty, days, uom: 'hr', cost_rate: cost, bill_rate: bill + (type === 'pickup' ? 0 : bump * 2) });
  }
  return out;
}
const extras = (days: number, beds: number, k = 1): L[] => [
  { category: 'rentals', label: 'Light towers', qty: Math.round(8 * k), days, uom: 'day', cost_rate: 95, bill_rate: null, markup_pct: 15 },
  { category: 'rentals', label: 'Frac tanks', qty: Math.round(4 * k), days, uom: 'day', cost_rate: 180, bill_rate: null, markup_pct: 15 },
  { category: 'accommodation', label: 'Camp beds', qty: beds, days, uom: 'night', cost_rate: 165, bill_rate: null, markup_pct: 10 },
  { category: 'consumables', label: 'Absorbent pads, poly, hoses', qty: 1, days: 1, uom: 'each', cost_rate: Math.round(850 * days * k), bill_rate: null, markup_pct: 20 },
  { category: 'subcontract', label: 'Waste disposal at an approved facility', qty: 1, days: 1, uom: 'each', cost_rate: Math.round(3100 * days * k), bill_rate: null, markup_pct: 12 },
  { category: 'travel', label: 'Crew travel', qty: Math.round(850 * days * k), days: 1, uom: 'km', cost_rate: 0.85, bill_rate: 1.1 },
  { category: 'mobilization', label: 'Mobilization and demobilization', qty: 1, days: 1, uom: 'each', cost_rate: Math.round(48000 * k), bill_rate: Math.round(62000 * k) },
];
const HEAD = { hours_per_shift: 12, burden_pct: 22, ot_after: 8, dt_after: 0, ot_cost: 1.5, dt_cost: 2, ot_bill: 1.5, dt_bill: 2, overhead_pct: 8, contingency_pct: 5 };

export async function loadPlanSample(t: Tenant, main: D1Database) {
  const s: any = t.settings; const db = t.db;
  if (!s.projects || !s.landing) throw Object.assign(new Error('The planning sample loads only into a private large-project workspace.'), { status: 400 });
  const A = await db.prepare(`SELECT * FROM projects WHERE id='prj-a' AND sample=1`).first<any>();
  const B = await db.prepare(`SELECT * FROM projects WHERE id='prj-b' AND sample=1`).first<any>();
  const C = await db.prepare(`SELECT * FROM projects WHERE id='prj-c' AND sample=1`).first<any>();
  if (!A || !B || !C) throw Object.assign(new Error('Load the large-project sample first.'), { status: 400 });
  if (await db.prepare(`SELECT 1 FROM divisions WHERE id='dv-ind'`).first()) throw Object.assign(new Error('The planning sample is already loaded.'), { status: 400 });
  const now = nowIso(); const today = localToday(t.company.timezone);
  const st: D1PreparedStatement[] = []; const add = (sql: string, ...v: unknown[]) => st.push(db.prepare(sql).bind(...v));

  // Divisions and cost centres. Industrial services runs the turnarounds and shutdowns; North runs the programs.
  const DIV: [string, string, string, string, string][] = [['dv-ind', 'IND', 'Industrial services', '230', 'NORTH-YARD'], ['dv-nor', 'NOR', 'North field services', '210', 'NORTH-YARD'], ['dv-sou', 'SOU', 'South field services', '220', 'SOUTH-YARD']];
  for (const [id, code, name, cc, loc] of DIV) add('INSERT INTO divisions (id,code,name,cost_centre,location,active,sample,created_at,updated_at) VALUES (?,?,?,?,?,1,1,?,?)', id, code, name, cc, loc, now, now);
  add(`UPDATE projects SET division_id='dv-ind' WHERE id IN ('prj-a','prj-b','prj-d') AND sample=1`);
  add(`UPDATE projects SET division_id='dv-nor' WHERE id='prj-c' AND sample=1`);
  const people = (await db.prepare('SELECT id FROM people WHERE sample=1 ORDER BY id').all<any>()).results.map((x: any) => x.id as string);
  const units = (await db.prepare('SELECT id FROM units WHERE sample=1 ORDER BY id').all<any>()).results.map((x: any) => x.id as string);
  const split = (ids: string[]) => ids.forEach((id, i) => add('UPDATE people SET division_id=? WHERE id=?', i % 10 < 6 ? 'dv-ind' : i % 10 < 9 ? 'dv-nor' : 'dv-sou', id));
  split(people);
  units.forEach((id, i) => add('UPDATE units SET division_id=? WHERE id=?', i % 10 < 6 ? 'dv-ind' : i % 10 < 9 ? 'dv-nor' : 'dv-sou', id));
  add(`UPDATE customers SET acct_id='C-LARK01' WHERE id='pc-a'`); add(`UPDATE customers SET acct_id='C-BANN01' WHERE id='pc-b'`); add(`UPDATE customers SET acct_id='C-WHIT01' WHERE id='pc-c'`);
  // Pay rates (with an employee number for payroll exports) and each vehicle's daily owning and running cost with fuel, so project controls
  // count real labour and equipment cost from the timesheets and work orders already in the sample.
  const PAY: Record<string, number> = { Operator: 42, Swamper: 34, Labourer: 31, Supervisor: 58 };
  const staff = (await db.prepare('SELECT id, position FROM people WHERE sample=1 ORDER BY id').all<any>()).results;
  staff.forEach((p: any, i: number) => add('INSERT OR IGNORE INTO pay_rates (person_id,rate,employee_no,pay_type,sample,updated_at) VALUES (?,?,?,?,1,?)', p.id, PAY[p.position] ?? 34, `E-${10001 + i}`, 'hourly', now));
  const DAILY: Record<string, number> = { vac: 1296, hydrovac: 1860, pressure: 1164, flushby: 1224, pickup: 504, picker: 1464, tractor: 1020, tank: 85, lighttower: 60 };
  for (const [type, cost] of Object.entries(DAILY)) add('UPDATE units SET daily_cost=? WHERE type=? AND sample=1 AND daily_cost IS NULL', cost, type);
  // Two division managers (made-up people, no sign-in until an owner invites one).
  add(`INSERT INTO people (id,name,position,yard_id,phone,email,status,division_id,sample,created_at,updated_at) VALUES ('pp-mgr-ind','Corinne Vasquez-Hall','Division manager','y-main','','pp-mgr-ind@sample.example','active','dv-ind',1,?,?)`, now, now);
  add(`INSERT INTO people (id,name,position,yard_id,phone,email,status,division_id,sample,created_at,updated_at) VALUES ('pp-mgr-nor','Darnell Okonkwo-Reid','Division manager','y-main','','pp-mgr-nor@sample.example','active','dv-nor',1,?,?)`, now, now);

  // Bids. Each is built from the same cost model the Estimates screen uses; totals saved from estimates.ts totals().
  const bids: { id: string; number: string; version: number; family?: string; customer: string; division: string; name: string; kind: string; from: string; to: string; shifts: string; status: string; target: number; lines: L[]; project?: string; lost?: string; scope: string; round?: boolean; contingency?: number }[] = [];
  const A_DAYS = 21;
  const aCrew: Crew = { units: [['vac', 11, 'day'], ['hydrovac', 6, 'day'], ['pressure', 4, 'day'], ['flushby', 3, 'day'], ['pickup', 4, 'day'], ['vac', 6, 'night'], ['hydrovac', 5, 'night'], ['pressure', 2, 'night']], people: [['operator', 27, 'day'], ['swamper', 16, 'day'], ['labourer', 16, 'day'], ['supervisor', 1, 'day'], ['operator', 12, 'night'], ['swamper', 10, 'night'], ['labourer', 8, 'night'], ['supervisor', 1, 'night']] };
  bids.push({ id: 'est-s1001', number: 'E-1001', version: 1, customer: 'pc-a', division: 'dv-ind', name: A.name, kind: 'turnaround', from: A.start_date, to: addDays(A.start_date, A_DAYS - 1), shifts: 'day_night', status: 'awarded', target: 20, project: 'prj-a', lines: [...crewLines(aCrew, A_DAYS), ...extras(A_DAYS, 60)], round: true,
    scope: 'Vacuum, hydrovac, pressure and flush-by support for the Unit 2 sweetening turnaround, day and night shifts, 21 days. Operators, swampers, labourers and a supervisor on each shift. Camp, light towers and frac tanks supplied; disposal at an approved facility.' });
  const sCrew: Crew = { units: [['vac', 9, 'day'], ['hydrovac', 5, 'day'], ['pressure', 3, 'day'], ['vac', 5, 'night'], ['hydrovac', 3, 'night']], people: [['operator', 20, 'day'], ['swamper', 14, 'day'], ['labourer', 12, 'day'], ['supervisor', 1, 'day'], ['operator', 8, 'night'], ['swamper', 8, 'night'], ['labourer', 6, 'night'], ['supervisor', 1, 'night']] };
  const sFrom = addDays(today, 110), sTo = addDays(today, 123);
  bids.push({ id: 'est-s1002a', number: 'E-1002', version: 1, family: 'est-s1002a', customer: 'pc-a', division: 'dv-ind', name: 'Spring turnaround, Unit 4 amine', kind: 'turnaround', from: sFrom, to: sTo, shifts: 'day_night', status: 'sent', target: 15, lines: [...crewLines(sCrew, 14), ...extras(14, 45, 0.7)],
    scope: 'Vacuum and hydrovac support for the Unit 4 amine turnaround, 14 days, day and night shifts.' });
  bids.push({ id: 'est-s1002b', number: 'E-1002', version: 2, family: 'est-s1002a', customer: 'pc-a', division: 'dv-ind', name: 'Spring turnaround, Unit 4 amine', kind: 'turnaround', from: sFrom, to: sTo, shifts: 'day_night', status: 'submitted', target: 15, contingency: 3, lines: [...crewLines(sCrew, 14, -5), ...extras(14, 45, 0.7)],
    scope: 'Vacuum and hydrovac support for the Unit 4 amine turnaround, 14 days, day and night shifts. Revised after the customer asked for sharper equipment rates.' });
  const iCrew: Crew = { units: [['hydrovac', 4, 'day'], ['vac', 2, 'day'], ['pickup', 2, 'day']], people: [['operator', 6, 'day'], ['swamper', 4, 'day'], ['labourer', 6, 'day'], ['supervisor', 1, 'day']] };
  const iFrom = addDays(today, 30), iTo = addDays(today, 59);
  bids.push({ id: 'est-s1003', number: 'E-1003', version: 1, customer: 'pc-b', division: 'dv-ind', name: 'Pipeline integrity dig program, Bannock Creek', kind: 'program', from: iFrom, to: iTo, shifts: 'day', status: 'approved', target: 18, lines: [...crewLines(iCrew, 30, 0), ...extras(30, 0, 0.25).filter(l => l.category !== 'accommodation')],
    scope: 'Hydrovac daylighting and excavation support for integrity digs along the Bannock Creek gathering system, 30 days, day shift.' });
  const wCrew: Crew = { units: [['vac', 4, 'day'], ['pressure', 2, 'day'], ['pickup', 1, 'day']], people: [['operator', 6, 'day'], ['swamper', 4, 'day'], ['labourer', 2, 'day'], ['supervisor', 1, 'day']] };
  bids.push({ id: 'est-s1004', number: 'E-1004', version: 1, customer: 'pc-c', division: 'dv-nor', name: 'Tank cleaning program, Whitemud Ridge east', kind: 'maintenance', from: addDays(today, -40), to: addDays(today, -19), shifts: 'day', status: 'lost', target: 18, lost: 'Price. Awarded to another contractor about 6 percent lower; our equipment rates were the gap.', lines: [...crewLines(wCrew, 22), ...extras(22, 0, 0.3).filter(l => l.category !== 'accommodation')],
    scope: 'Vacuum and pressure truck support for the east tank farm cleaning program, 22 days.' });
  const dCrew: Crew = { units: [['vac', 2, 'day'], ['hydrovac', 1, 'day']], people: [['operator', 3, 'day'], ['swamper', 3, 'day']] };
  bids.push({ id: 'est-s1005', number: 'E-1005', version: 1, customer: 'pc-c', division: 'dv-nor', name: 'Separator cleanout, Whitemud Ridge west', kind: 'service', from: addDays(today, 9), to: addDays(today, 11), shifts: 'day', status: 'draft', target: 25, lines: crewLines(dCrew, 3),
    scope: 'Three-day separator cleanout with two vac trucks and a hydrovac.' });

  let estCost = 0;
  for (const b of bids) {
    const head = { ...HEAD, contingency_pct: b.contingency ?? 5, target_margin: b.target };
    const ls = b.lines.map((l, i) => ({ id: `${b.id}-l${i + 1}`, ...l, role: l.role ?? '', unit_type: l.unit_type ?? '', shift: l.shift ?? 'day', hours: l.hours ?? 0, markup_pct: l.markup_pct ?? 0, sort: (i + 1) * 10 }));
    let sums = totals(head, ls);
    if (b.round) { // the awarded bid: priced to a round figure (mobilization takes the difference), which becomes the contract value
      const target = Math.round(sums.price / 10000) * 10000;
      const mob = ls.find(l => l.category === 'mobilization')!; mob.bill_rate = r2((mob.bill_rate ?? 0) + (target - sums.price)); sums = totals(head, ls);
      add(`UPDATE projects SET contract_value=? WHERE id='prj-a' AND sample=1`, target);
    }
    if (b.id === 'est-s1001') { // the project's budget as awarded is this bid's cost build-up
      estCost = sums.cost - sums.overhead;
      for (const [cat, amt] of Object.entries(sums.budget)) add(`UPDATE project_budget SET baseline=?, current=?, note='' WHERE project_id='prj-a' AND category=?`, Math.round(amt), Math.round(amt), cat);
    }
    const by = b.status === 'draft' ? '' : 'Sample';
    add(`INSERT INTO estimates (id,number,version,family,customer_id,division_id,name,kind,start_date,end_date,shifts,hours_per_shift,burden_pct,ot_after,dt_after,ot_cost,dt_cost,ot_bill,dt_bill,overhead_pct,contingency_pct,target_margin,scope,notes,status,cost,price,submitted_by,submitted_at,approved_by,approved_at,approve_note,sent_at,awarded_at,lost_reason,project_id,sample,created_by,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
      b.id, b.number, b.version, b.family ?? b.id, b.customer, b.division, b.name, b.kind, b.from, b.to, b.shifts, head.hours_per_shift, head.burden_pct, head.ot_after, head.dt_after, head.ot_cost, head.dt_cost, head.ot_bill, head.dt_bill, head.overhead_pct, head.contingency_pct, head.target_margin,
      b.scope, '', b.status, sums.cost, sums.price, by, by ? now : '', ['approved', 'sent', 'awarded', 'lost'].includes(b.status) ? 'Sample' : '', ['approved', 'sent', 'awarded', 'lost'].includes(b.status) ? now : '', '',
      ['sent', 'awarded', 'lost'].includes(b.status) ? now : '', b.status === 'awarded' ? now : '', b.lost ?? '', b.project ?? null, 'Sample', now, now);
    for (const l of ls) add('INSERT INTO estimate_lines (id,estimate_id,category,label,role,unit_type,shift,qty,days,hours,uom,cost_rate,bill_rate,markup_pct,sort) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', l.id, b.id, l.category, l.label, l.role, l.unit_type, l.shift, l.qty, l.days, l.hours, l.uom, l.cost_rate, l.bill_rate, l.markup_pct, l.sort);
  }
  add(`UPDATE projects SET estimate_id='est-s1001' WHERE id='prj-a' AND sample=1`);

  // Change orders on the turnaround: one approved (budget and contract already moved), one waiting for a decision.
  add(`INSERT INTO project_changes (id,project_id,number,title,reason,amounts,price,customer_ref,status,requested_by,decided_by,decided_at,decide_note,sample,created_at) VALUES ('pco-s1','prj-a','CO-1','Extra hydrovac crew for the exchanger bundle pull','Customer added the E-205 bundle pull to scope on day 3.',?,96000,'FWO-2291','approved','Sample','Sample',?,'Customer field work order signed.',1,?)`,
    JSON.stringify({ labour: 38000, equipment: 42000 }), now, now);
  add(`INSERT INTO project_changes (id,project_id,number,title,reason,amounts,price,customer_ref,status,requested_by,sample,created_at) VALUES ('pco-s2','prj-a','CO-2','Night shift extended three days','Startup moved; the customer asked to keep the night crew three more nights.',?,148000,'FWO-2304','pending','Sample',1,?)`,
    JSON.stringify({ labour: 61000, equipment: 52000, other: 9000 }), now);
  add(`UPDATE project_budget SET current=current+38000, note='CO-1 Extra hydrovac crew for the exchanger bundle pull' WHERE project_id='prj-a' AND category='labour'`);
  add(`UPDATE project_budget SET current=current+42000, note='CO-1 Extra hydrovac crew for the exchanger bundle pull' WHERE project_id='prj-a' AND category='equipment'`);
  add(`UPDATE projects SET contract_value=contract_value+96000 WHERE id='prj-a' AND sample=1`);

  // Suppliers and purchase orders.
  const SUP: [string, string, string, string][] = [['sup-s1', 'Boreal Light Tower Rentals', 'rental', 'V-BORE01'], ['sup-s2', 'Peace Country Tank Rentals', 'rental', 'V-PEAC01'], ['sup-s3', 'Northline Camp Services', 'lodging', 'V-NORT01'], ['sup-s4', 'Ridgeback Disposal', 'subcontractor', 'V-RIDG01'], ['sup-s5', 'Prairie Industrial Supply', 'supplier', 'V-PRAI01']];
  for (const [id, name, kind, acct] of SUP) add('INSERT INTO suppliers (id,name,kind,contact,phone,email,acct_id,active,sample,created_at) VALUES (?,?,?,?,?,?,?,1,1,?)', id, name, kind, 'Dispatch desk', '', `${id}@sample.example`, acct, now);
  type PL = [string, string, number, string, number, number, number, number | null, string, string, string, number, string];
  // category, label, qty, uom, unit_cost, billable, markup, bill_rate, start, end, returned, received_qty, received_date
  const POS: { id: string; number: string; sup: string; project: string; div: string; status: string; notes: string; lines: PL[] }[] = [
    { id: 'po-s1', number: 'PO-5001', sup: 'sup-s1', project: 'prj-a', div: 'dv-ind', status: 'issued', notes: 'Night lighting for the turnaround.', lines: [
      ['rental', 'Light tower, diesel, 4 head', 6, 'day', 95, 1, 15, null, addDays(today, -2), A.end_date, '', 0, ''],
      ['rental', 'Light tower, extra for the flare area', 2, 'day', 95, 1, 15, null, addDays(today, -6), addDays(today, -3), '', 0, '']] },
    { id: 'po-s2', number: 'PO-5002', sup: 'sup-s3', project: 'prj-a', div: 'dv-ind', status: 'issued', notes: 'Camp beds for both shifts.', lines: [
      ['accommodation', 'Camp bed nights', 1260, 'night', 165, 0, 0, null, A.start_date, '', '', 60 * 6, addDays(today, -1)]] },
    { id: 'po-s3', number: 'PO-5003', sup: 'sup-s5', project: 'prj-a', div: 'dv-ind', status: 'approved', notes: 'Spill kit restock.', lines: [
      ['consumables', 'Absorbent pads, bale of 100', 60, 'each', 72, 1, 20, null, '', '', '', 40, addDays(today, -1)],
      ['consumables', 'Poly sheeting, 6 mil roll', 12, 'each', 140, 1, 20, null, '', '', '', 0, '']] },
    { id: 'po-s4', number: 'PO-5004', sup: 'sup-s2', project: 'prj-b', div: 'dv-ind', status: 'issued', notes: 'Frac tanks for the station blowdown.', lines: [
      ['rental', 'Frac tank, 400 bbl', 3, 'day', 180, 1, 0, 230, B.start_date, addDays(today, -1), addDays(today, -1), 0, ''],
      ['rental', 'Frac tank, 400 bbl, standby', 2, 'day', 180, 0, 0, null, B.start_date, addDays(today, -2), '', 0, '']] },
    { id: 'po-s5', number: 'PO-5005', sup: 'sup-s4', project: 'prj-c', div: 'dv-nor', status: 'draft', notes: 'Disposal of tank bottoms, quote attached by the supplier.', lines: [
      ['subcontract', 'Tank bottoms disposal', 185, 'm3', 100, 1, 12, null, addDays(today, 4), '', '', 0, '']] },
  ];
  for (const po of POS) {
    let total = 0;
    po.lines.forEach((l, i) => {
      const [cat, label, qty, uom, cost, billable, markup, bill, start, end, ret, rq, rd] = l;
      const days = cat === 'rental' ? Math.max(1, Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1) : 1;
      total += qty * cost * days;
      add('INSERT INTO po_lines (id,po_id,category,label,qty,uom,unit_cost,billable,markup_pct,bill_rate,start_date,end_date,returned_date,received_qty,received_date,sort) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        `${po.id}-l${i + 1}`, po.id, cat, label, qty, uom, cost, billable, markup, bill, start, end, ret, rq, rd, (i + 1) * 10);
    });
    const approved = po.status !== 'draft';
    add('INSERT INTO purchase_orders (id,number,supplier_id,project_id,division_id,status,needed_by,notes,total,approved_by,approved_at,issued_at,source,sample,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)',
      po.id, po.number, po.sup, po.project, po.div, po.status, po.lines[0][8] || today, po.notes, r2(total), approved ? 'Sample' : '', approved ? now : '', po.status === 'issued' ? now : '', po.id === 'po-s1' || po.id === 'po-s2' ? 'E-1001' : '', 'Sample', now, now);
  }
  while (st.length) await db.batch(st.splice(0, 200));
  // Company settings the controls, purchasing and payroll read: payroll burden on timesheet pay, the PO approval limit and a living-out allowance rate.
  const cur = await main.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first<any>();
  const next = { ...JSON.parse(cur?.settings || '{}') }; next.labourBurden ??= 22; next.poApproveOver ??= 5000; if (!(next.pay?.loaRate > 0)) next.pay = { ...(next.pay ?? {}), loaRate: 165 };  // living-out allowance per day, a sample figure
  await main.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify(next), t.company.id).run();
  (t.settings as any).labourBurden = next.labourBurden;

  // The shutdown and the maintenance program were sampled with budgets and contracts that the sample's own work orders and
  // timesheets do not come near. Now that cost is counted, set both from what the sample actually runs at: the shutdown
  // on budget, the program running about 6% over (the one controls should raise), each awarded at about 14% margin.
  const rescaled: Record<string, number> = {};
  for (const [p, f] of [[B, 1.0], [C, 0.94]] as [any, number][]) {
    const m = await money(t, p, today); const done = Math.max(1, m.days.elapsed);
    const budget: Record<string, number> = {};
    for (const c of m.categories) if (c.category === 'labour' || c.category === 'equipment') budget[c.category] = Math.round(c.spent / done * m.days.total * f / 1000) * 1000;
    const core = (budget.labour ?? 0) + (budget.equipment ?? 0);
    budget.rentals = Math.round(core * 0.03 / 1000) * 1000; budget.other = Math.round(core * 0.04 / 1000) * 1000;
    const totalB = Object.values(budget).reduce((n, v) => n + v, 0);
    const contract = Math.round(totalB / 0.86 / 10000) * 10000;
    for (const [cat, amt] of Object.entries(budget)) await db.prepare('UPDATE project_budget SET baseline=?, current=? WHERE project_id=? AND category=?').bind(amt, amt, p.id, cat).run();
    await db.prepare('UPDATE projects SET contract_value=? WHERE id=? AND sample=1').bind(contract, p.id).run();
    rescaled[p.number] = contract;
  }
  return { rescaled, divisions: DIV.length, estimates: bids.length, change_orders: 2, suppliers: SUP.length, purchase_orders: POS.length, estimate_budget: Math.round(estCost) };
}
