// Sample data for a large-project workspace (private demo, 2026-12-07). Three projects running at once: a day-and-night
// turnaround, a shutdown and a maintenance program, about 250 people and 110 units, with bookings, teams, timesheets,
// work orders and rentals for every day so far, and a few real gaps (short against the plan, a missing timesheet,
// a work order not signed, a rate off the price book, a rental not marked out) so master work orders have something to catch.
// Every person, customer and figure is made up. Every row is marked sample. It only loads into an empty workspace
// that has projects turned on and its own sign-in page, so it can never land in a real or test company by mistake.
import type { Tenant } from '../ops/tenant';
import { ensureUnitTypes, localToday } from '../ops/sample';
import { ensurePriceBook } from '../ops/tickets';
import { addDays } from '../ops/finance';
import { ENERGY_PRICES } from './starters';
import { checkShift } from '../ops/master';

const FIRST = ['Aaron', 'Abby', 'Adrian', 'Alana', 'Alex', 'Amir', 'Andre', 'Bailey', 'Beau', 'Bianca', 'Blake', 'Brandon', 'Brooke', 'Cal', 'Carmen', 'Casey', 'Chad', 'Chloe', 'Cole', 'Connor', 'Dana', 'Dante', 'Darcy', 'Derek', 'Devon', 'Dylan', 'Elena', 'Eli', 'Emmett', 'Erin', 'Ethan', 'Faith', 'Felix', 'Gabe', 'Gavin', 'Gemma', 'Grant', 'Haley', 'Hank', 'Ivan', 'Jada', 'Jared', 'Jesse', 'Jonah', 'Kara', 'Keegan', 'Kendra', 'Kurt', 'Lacey', 'Lane', 'Leah', 'Logan', 'Luis', 'Maddie', 'Mason', 'Mia', 'Nate', 'Nico', 'Noah', 'Olivia', 'Owen', 'Paige', 'Quinn', 'Reid', 'Rhett', 'Riley', 'Rosa', 'Ryder', 'Sam', 'Seth', 'Shane', 'Sierra', 'Tanner', 'Tess', 'Troy', 'Tyson', 'Wade', 'Wyatt', 'Zane', 'Zoe'];
const LAST = ['Ambrose', 'Banfield', 'Bergeron', 'Calder', 'Corrigan', 'Dahl', 'Delorme', 'Ellery', 'Fairweather', 'Fennimore', 'Gallant', 'Greaves', 'Halloran', 'Hartwick', 'Ingram', 'Janvier', 'Kessler', 'Kowalyk', 'Lachance', 'Larocque', 'Lindqvist', 'Macklin', 'Marchuk', 'Nordstrom', 'Ostrowski', 'Pelletier', 'Prentice', 'Quill', 'Radford', 'Rousseau', 'Sandoval', 'Sauder', 'Strand', 'Tetrault', 'Underhill', 'Vandal', 'Wallin', 'Westover', 'Yablonski', 'Zelinski'];
const nowIso = () => new Date().toISOString();
const r2 = (n: number) => Math.round(n * 100) / 100;

type Plan = { key: string; name: string; customer: string; kind: string; from: number; to: number; nights: boolean; contract: number; budget: Record<string, number>;
  units: [string, number, 'day' | 'night'][]; labourers: [number, 'day' | 'night'][]; supervisors: ('day' | 'night')[]; needs: [string, string, 'day' | 'night', number][] };

const PLANS: Plan[] = [
  { key: 'A', name: 'December turnaround, Unit 2 sweetening', customer: 'Larkspur Midstream', kind: 'turnaround', from: -6, to: 14, nights: true, contract: 3_450_000,
    budget: { labour: 1_380_000, equipment: 1_240_000, rentals: 210_000, other: 120_000 },
    units: [['vac', 10, 'day'], ['hydrovac', 6, 'day'], ['pressure', 4, 'day'], ['flushby', 3, 'day'], ['pickup', 4, 'day'], ['vac', 6, 'night'], ['hydrovac', 4, 'night'], ['pressure', 2, 'night']],
    labourers: [[14, 'day'], [8, 'night']], supervisors: ['day', 'night'],
    needs: [['units', 'vac', 'day', 11], ['units', 'hydrovac', 'day', 6], ['units', 'pressure', 'day', 4], ['units', 'flushby', 'day', 3], ['units', 'pickup', 'day', 4], ['units', 'vac', 'night', 6], ['units', 'hydrovac', 'night', 5], ['units', 'pressure', 'night', 2],
      ['people', 'operator', 'day', 27], ['people', 'swamper', 'day', 16], ['people', 'labourer', 'day', 16], ['people', 'supervisor', 'day', 1], ['people', 'operator', 'night', 12], ['people', 'swamper', 'night', 10], ['people', 'labourer', 'night', 8], ['people', 'supervisor', 'night', 1]] },
  { key: 'B', name: 'Compressor station shutdown, Bannock Creek', customer: 'Bannock Creek Energy', kind: 'shutdown', from: -3, to: 6, nights: false, contract: 1_120_000,
    budget: { labour: 430_000, equipment: 470_000, rentals: 45_000, other: 40_000 },
    units: [['vac', 8, 'day'], ['hydrovac', 5, 'day'], ['pressure', 3, 'day'], ['picker', 2, 'day'], ['pickup', 3, 'day']],
    labourers: [[10, 'day']], supervisors: ['day'],
    needs: [['units', 'vac', 'day', 8], ['units', 'hydrovac', 'day', 6], ['units', 'pressure', 'day', 3], ['units', 'picker', 'day', 2], ['units', 'pickup', 'day', 3], ['people', 'operator', 'day', 21], ['people', 'swamper', 'day', 13], ['people', 'labourer', 'day', 10], ['people', 'supervisor', 'day', 1]] },
  { key: 'C', name: 'Whitemud Ridge maintenance program', customer: 'Whitemud Ridge Processing', kind: 'maintenance', from: -10, to: 40, nights: false, contract: 1_640_000,
    budget: { labour: 640_000, equipment: 690_000, rentals: 60_000, other: 50_000 },
    units: [['vac', 6, 'day'], ['hydrovac', 3, 'day'], ['pressure', 2, 'day'], ['pickup', 2, 'day']],
    labourers: [[4, 'day']], supervisors: ['day'],
    needs: [['units', 'vac', 'day', 6], ['units', 'hydrovac', 'day', 3], ['units', 'pressure', 'day', 2], ['units', 'pickup', 'day', 2], ['people', 'operator', 'day', 13], ['people', 'swamper', 'day', 9], ['people', 'labourer', 'day', 5], ['people', 'supervisor', 'day', 1]] },
];
const POOL_UNITS: [string, number][] = [['vac', 12], ['hydrovac', 6], ['pressure', 5], ['flushby', 2], ['picker', 2], ['tractor', 4], ['pickup', 6]];
const PREFIX: Record<string, string> = { vac: 'V', hydrovac: 'HV', pressure: 'P', flushby: 'FB', picker: 'PK', tractor: 'TR', pickup: 'PU' };
const SWAMPER = new Set(['vac', 'hydrovac']);
const SITES: Record<string, [string, string, number, number]> = {
  A: ['Larkspur Unit 2 gas plant', '08-14-071-05W6', 55.1402, -118.6421],
  B: ['Bannock Creek compressor station', '11-22-068-08W6', 54.8930, -119.1310],
  C: ['Whitemud Ridge processing facility', '04-31-074-03W6', 55.4410, -118.4120],
};

export async function canLoadProjectSample(t: Tenant) {
  const s: any = t.settings;
  if (!s.projects || !s.landing) return 'Projects sample data loads only into a private large-project workspace (projects and its own sign-in page turned on).';
  const n = (await t.db.prepare('SELECT (SELECT COUNT(*) FROM people) + (SELECT COUNT(*) FROM units) + (SELECT COUNT(*) FROM projects) n').first<{ n: number }>())?.n ?? 0;
  if (n > 0) return 'This workspace already has people, units or projects. Sample data loads only into an empty one.';
  return '';
}

export async function loadProjectSample(t: Tenant) {
  const why = await canLoadProjectSample(t); if (why) throw Object.assign(new Error(why), { status: 400 });
  const db = t.db; const today = localToday(t.company.timezone); const now = nowIso();
  let seed = 42; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const st: D1PreparedStatement[] = [];
  const flush = async () => { while (st.length) await db.batch(st.splice(0, 250)); };
  const add = (sql: string, ...v: unknown[]) => st.push(db.prepare(sql).bind(...v));

  await ensureUnitTypes(db, 'oilfield');
  await ensurePriceBook(db, true, ENERGY_PRICES);
  add(`INSERT INTO price_items (id,customer_id,code,label,kind,unit_type,uom,rate,active,sample,created_at) VALUES ('pi-labour','','LABOUR','Labourer','labour','','hr',62,1,1,?)`, now);
  add(`INSERT INTO yards (id,name,address,lat,lon,sample) VALUES ('y-main','Main yard','Highway 43 west',55.1707,-118.7947,1)`);

  // People: made-up names, no two alike.
  const used = new Set<string>(); const people: { id: string; name: string }[] = [];
  while (people.length < 250) {
    const name = `${FIRST[Math.floor(rnd() * FIRST.length)]} ${LAST[Math.floor(rnd() * LAST.length)]}`;
    if (used.has(name)) continue; used.add(name);
    const id = `pp-${String(people.length + 1).padStart(3, '0')}`; people.push({ id, name });
  }
  let pi = 0; const take = () => people[pi++];
  const position = new Map<string, string>();
  // The office and schedulers people who sign off earlier shifts, so approvals carry a person's name.
  const office = people[people.length - 1], dispatcher = people[people.length - 2];
  position.set(office.id, 'Office administrator'); position.set(dispatcher.id, 'Dispatcher');
  const supName: Record<string, Record<string, string>> = {};

  // Units: 73 on projects, the rest in the location.
  const counters: Record<string, number> = {}; const units: { id: string; no: string; type: string }[] = [];
  const newUnit = (type: string) => { counters[type] = (counters[type] ?? 100) + 1; const no = `${PREFIX[type]}-${counters[type]}`; const u = { id: `pu-${no.toLowerCase()}`, no, type }; units.push(u); return u; };

  let jobNo = 31000, ftNo = 50000, tsNo = 0, rentalNo = 2000;
  const projects: any[] = [];
  for (const [ci, P] of PLANS.entries()) {
    const cid = `pc-${P.key.toLowerCase()}`, sid = `ps-${P.key.toLowerCase()}`, pid = `prj-${P.key.toLowerCase()}`, number = `P-${1001 + ci}`;
    const start = addDays(today, P.from), end = addDays(today, P.to);
    add('INSERT INTO customers (id,name,msa_status,billing_email,terms_days,sample,created_at) VALUES (?,?,?,?,?,1,?)', cid, P.customer, 'signed', `ap@${P.customer.toLowerCase().replace(/[^a-z]+/g, '')}.sample.example`, 45, now);
    const [sname, lsd, lat, lon] = SITES[P.key];
    add('INSERT INTO sites (id,customer_id,name,lsd,lat,lon) VALUES (?,?,?,?,?,?)', sid, cid, sname, lsd, lat, lon);
    add('INSERT INTO projects (id,number,name,customer_id,site_id,kind,status,start_date,end_date,shifts,contract_value,po,notes,sample,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)',
      pid, number, P.name, cid, sid, P.kind, 'active', start, end, P.nights ? 'day_night' : 'day', P.contract, `PO-${74000 + ci * 311}`, '', 'Sample', now, now);
    for (const [cat, amt] of Object.entries(P.budget)) add('INSERT INTO project_budget (id,project_id,category,baseline,current,note,sample,updated_at) VALUES (?,?,?,?,?,?,1,?)', `pb-${P.key}-${cat}`, pid, cat, amt, amt, '', now);
    // Needs match the team and units sent, except a short gap a few days out that the planner still has to fill.
    const have: Record<string, number> = {}; const bump = (k: string, n: number) => { have[k] = (have[k] ?? 0) + n; };
    for (const [type, count, shift] of P.units) { bump(`units|${type}|${shift}`, count); bump(`people|operator|${shift}`, count); if (SWAMPER.has(type)) bump(`people|swamper|${shift}`, count); }
    for (const [n, shift] of P.labourers) bump(`people|labourer|${shift}`, n);
    for (const shift of P.supervisors) bump(`people|supervisor|${shift}`, 1);
    const gapFrom = addDays(today, 2) > start ? addDays(today, 2) : start, gapTo = addDays(gapFrom, 2) < end ? addDays(gapFrom, 2) : end;
    for (const [i, [kind, what, shift, qty]] of P.needs.entries()) {
      const sent = have[`${kind}|${what}|${shift}`] ?? 0, base = Math.min(qty, sent);
      if (base > 0) add('INSERT INTO project_needs (id,project_id,kind,what,shift,qty,start_date,end_date,sample,created_at) VALUES (?,?,?,?,?,?,?,?,1,?)', `pn-${P.key}-${i}`, pid, kind, what, shift, base, start, end, now);
      if (qty > base && gapFrom <= gapTo) add('INSERT INTO project_needs (id,project_id,kind,what,shift,qty,start_date,end_date,sample,created_at) VALUES (?,?,?,?,?,?,?,?,1,?)', `pn-${P.key}-${i}-gap`, pid, kind, what, shift, qty - base, gapFrom, gapTo, now);
    }

    // One job per unit type and shift, each holding that staff's bookings for the whole project.
    const crewRows: { person: { id: string; name: string }; role: string; shift: string; unit?: any; booking?: string; job: string }[] = [];
    const generalJob: Record<string, string> = {};
    for (const [type, count, shift] of P.units) {
      const jid = `pj-${P.key}-${type}-${shift}`; const label = `${type === 'vac' ? 'Vac' : type === 'hydrovac' ? 'Hydrovac' : type === 'pressure' ? 'Pressure' : type === 'flushby' ? 'Flush-by' : type === 'picker' ? 'Picker' : 'Pickup'} support, ${shift} shift`;
      add('INSERT INTO jobs (id,number,customer_id,site_id,title,scope,status,req_date,req_start,hours,crew_size,po,sample,created_by,created_at,updated_at,project_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?)',
        jid, `J-${++jobNo}`, cid, sid, `${number} ${label}`, `${count} units on ${shift} shift for ${P.name}`, 'on_site', start, shift === 'night' ? '18:00' : '06:00', 12, SWAMPER.has(type) ? 2 : 1, `PO-${74000 + ci * 311}`, 'Sample', now, now, pid);
      generalJob[shift] ??= jid;
      for (let k = 0; k < count; k++) {
        const u = newUnit(type); const bid = `pb-${u.id}`;
        add('INSERT INTO bookings (id,unit_id,job_id,kind,start_at,end_at,note,created_by,sample,created_at,shift) VALUES (?,?,?,?,?,?,?,?,1,?,?)', bid, u.id, jid, 'job', `${start}T${shift === 'night' ? '18:00' : '06:00'}`, `${shift === 'night' ? addDays(end, 1) : end}T${shift === 'night' ? '06:00' : '18:00'}`, '', 'Sample', now, shift);
        const op = take(); position.set(op.id, 'Operator'); add('INSERT INTO crew (booking_id,person_id,role) VALUES (?,?,?)', bid, op.id, 'operator'); crewRows.push({ person: op, role: 'operator', shift, unit: u, booking: bid, job: jid });
        if (SWAMPER.has(type)) { const sw = take(); position.set(sw.id, 'Swamper'); add('INSERT INTO crew (booking_id,person_id,role) VALUES (?,?,?)', bid, sw.id, 'swamper'); crewRows.push({ person: sw, role: 'swamper', shift, unit: u, booking: bid, job: jid }); }
      }
    }
    // People on the project directly: supervisors and labourers.
    for (const shift of P.supervisors) { const s = take(); position.set(s.id, 'Supervisor'); (supName[P.key] ??= {})[shift] = s.name; add('INSERT INTO project_crew (id,project_id,person_id,role,shift,start_date,end_date,sample,created_at) VALUES (?,?,?,?,?,?,?,1,?)', `pcr-${s.id}`, pid, s.id, 'supervisor', shift, start, end, now); crewRows.push({ person: s, role: 'supervisor', shift, job: generalJob[shift] ?? generalJob.day }); }
    for (const [n, shift] of P.labourers) for (let k = 0; k < n; k++) { const l = take(); position.set(l.id, 'Labourer'); add('INSERT INTO project_crew (id,project_id,person_id,role,shift,start_date,end_date,sample,created_at) VALUES (?,?,?,?,?,?,?,1,?)', `pcr-${l.id}`, pid, l.id, 'labourer', shift, start, end, now); crewRows.push({ person: l, role: 'labourer', shift, job: generalJob[shift] ?? generalJob.day }); }

    // Every day so far: timesheets and work orders, with a few real gaps on the last two days.
    const unitsOn = [...new Map(crewRows.filter(r => r.unit).map(r => [r.unit.id, r])).values()];
    for (let d = start; d <= today; d = addDays(d, 1)) {
      const age = Math.round((Date.parse(today) - Date.parse(d)) / 86400_000);
      const tsStatus = age >= 2 ? 'approved' : age === 1 ? 'submitted' : 'draft';
      for (const [i, r] of crewRows.entries()) {
        if (age === 1 && i % 37 === 5) continue;             // went home sick: assigned, no hours
        if (age === 0 && i % 3 === 0) continue;              // today: not everyone has filled theirs in yet
        const hours = r.role === 'supervisor' ? 12 : [12, 12, 12, 12, 11.5, 11, 10.5, 13][Math.floor(rnd() * 8)];  // short days and the odd overtime hour
        const tid = `pts-${++tsNo}`;
        const st = r.shift === 'night' ? `${d}T18:00` : `${d}T06:00`, a = st, b = new Date(Date.parse(`${st}:00Z`) + hours * 3600e3).toISOString().slice(0, 16);
        add('INSERT INTO timesheets (id,person_id,work_date,status,start_at,end_at,break_min,hours,source,submitted_at,approved_by,approved_at,sample,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)',
          tid, r.person.id, d, tsStatus, a, b, 0, hours, 'crew', tsStatus === 'draft' ? '' : now, tsStatus === 'approved' ? office.name : '', tsStatus === 'approved' ? now : '', now, now);
        add('INSERT INTO timesheet_lines (id,timesheet_id,kind,job_id,booking_id,unit_id,hours,note,sort) VALUES (?,?,?,?,?,?,?,?,0)', `ptl-${tsNo}`, tid, 'work', r.job, r.booking ?? null, r.unit?.id ?? null, hours, '');
      }
      for (const [i, r] of unitsOn.entries()) {
        if (age === 1 && i % 19 === 3) continue;             // no work order for this unit yet
        if (age === 0 && i % 2 === 0) continue;
        const status = age >= 3 ? 'approved' : age === 2 ? 'signed' : age === 1 ? (i % 7 === 2 ? 'submitted' : 'signed') : 'draft';
        const ftid = `pft-${++ftNo}`, type = r.unit.type;
        const book = ({ vac: 165, hydrovac: 235, pressure: 175, flushby: 185, picker: 195, pickup: 85 } as Record<string, number>)[type] ?? 150;
        const rate = age === 1 && i % 11 === 4 ? book - 15 : book;   // one rate off the price book
        const hrs = [12, 12, 12, 11, 10, 12.5, 10.5][Math.floor(rnd() * 7)];
        const crewJson = JSON.stringify(crewRows.filter(x => x.booking === r.booking).map(x => ({ person_id: x.person.id, name: x.person.name, role: x.role })));
        const lines: [string, string, string, string, number, number, number | null][] = [[type.toUpperCase() === 'HYDROVAC' ? 'HYDROVAC' : type.toUpperCase(), `${type === 'vac' ? 'Vac truck' : type === 'hydrovac' ? 'Hydrovac' : type === 'pressure' ? 'Pressure truck' : type === 'flushby' ? 'Flush-by unit' : type === 'picker' ? 'Picker truck' : 'Pickup'}`, 'equipment', 'hr', hrs, rate, book]];
        if (SWAMPER.has(type)) lines.push(['SWAMPER', 'Swamper', 'labour', 'hr', hrs, 68, 68]);
        if (rnd() < 0.3) lines.push(['KM', 'Mileage (unit, round trip)', 'mileage', 'km', 60 + Math.floor(rnd() * 5) * 20, 2.4, 2.4]);
        if (type === 'vac' && rnd() < 0.4) lines.push(['DISPOSAL', 'Fluid disposal', 'material', 'm3', 8 + Math.floor(rnd() * 4) * 4, 38, 38]);
        const sub = r2(lines.reduce((n, l) => n + l[4] * l[5], 0));
        const st = r.shift === 'night' ? `${d}T18:00` : `${d}T06:00`, a = st, b = new Date(Date.parse(`${st}:00Z`) + hrs * 3600e3).toISOString().slice(0, 16);
        add('INSERT INTO field_tickets (id,number,job_id,booking_id,customer_id,site_id,unit_id,work_date,start_at,end_at,km,crew,description,status,subtotal,gst,total,signed_name,signed_at,signed_via,approved_by,approved_at,sample,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)',
          ftid, `FT-${ftNo}`, r.job, r.booking, cid, sid, r.unit.id, d, a, b, 0, crewJson, `${P.name}: ${r.shift} shift`, status, sub, r2(sub * 0.05), r2(sub * 1.05),
          ['signed', 'approved'].includes(status) ? 'Site rep' : '', ['signed', 'approved'].includes(status) ? now : '', ['signed', 'approved'].includes(status) ? 'phone' : '', status === 'approved' ? office.name : '', status === 'approved' ? now : '', 'Sample', now, now);
        lines.forEach((l, k) => add('INSERT INTO ticket_lines (id,ticket_id,price_item_id,code,label,kind,uom,qty,rate,amount,book_rate,sort) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', `ptl-${ftid}-${k}`, ftid, null, l[0], l[1], l[2], l[3], l[4], l[5], r2(l[4] * l[5]), l[6], k));
      }
    }
    projects.push({ id: pid, number, start, end, nights: P.nights, key: P.key, customer: cid, customer_id: cid, shifts: P.nights ? 'day_night' : 'day' });
  }
  // Someone filled in hours on the shutdown who was not on its plan.
  const extra = take(); position.set(extra.id, 'Labourer');
  { const tid = `pts-${++tsNo}`, d = addDays(today, -1); add('INSERT INTO timesheets (id,person_id,work_date,status,start_at,end_at,break_min,hours,source,submitted_at,sample,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)', tid, extra.id, d, 'submitted', `${d}T07:00`, `${d}T17:00`, 0, 10, 'crew', now, now, now);
    add('INSERT INTO timesheet_lines (id,timesheet_id,kind,job_id,booking_id,unit_id,hours,note,sort) VALUES (?,?,?,?,?,?,?,?,0)', `ptl-${tsNo}`, tid, 'work', 'pj-B-vac-day', null, null, 10, ''); }

  // The location pool, then every person and unit row.
  for (const [type, n] of POOL_UNITS) for (let k = 0; k < n; k++) newUnit(type);
  for (const u of units) add('INSERT INTO units (id,unit_no,type,make,model,year,yard_id,status,sample,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,1,?,?)', u.id, u.no, u.type, u.type === 'pickup' ? 'Ford' : 'Kenworth', u.type === 'pickup' ? 'F-350' : 'T880', 2018 + (u.no.length % 6), 'y-main', 'active', now, now);
  for (const p of people) add('INSERT INTO people (id,name,position,yard_id,phone,email,status,sample,created_at,updated_at) VALUES (?,?,?,?,?,?,?,1,?,?)', p.id, p.name, position.get(p.id) ?? 'Labourer', 'y-main', '', `${p.id}@sample.example`, 'active', now, now);

  // Rentals that belong to the projects (light towers, tanks, a washcar), one booked but not marked out.
  const items: [string, string, string, number, number][] = [['ri-light', 'Light tower', 'Lighting', 12, 95], ['ri-tank', 'Frac tank (400 bbl)', 'Tanks', 10, 85], ['ri-wash', 'Portable washcar', 'Trailers', 2, 240]];
  for (const [id, name, cat, qty, day] of items) add('INSERT INTO rental_items (id,kind,name,category,qty,rent,price_day,price_week,listed,active,sample,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?,0,1,1,?,?)', id, 'equipment', name, cat, qty, day, day * 6, now, now);
  const rent = (item: string, qty: number, P: any, from: string, to: string, status: string) => add('INSERT INTO rentals (id,number,rental_item_id,kind,qty,customer_id,contact_company,start_date,end_date,status,source,confirmed_by,confirmed_at,out_at,sample,created_at,updated_at,project_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)',
    `pr-${++rentalNo}`, `R-${rentalNo}`, item, 'rent', qty, P.customer, '', from, to, status, 'office', office.name, now, status === 'out' ? now : null, now, now, P.id);
  const [A, B, C] = projects;
  rent('ri-light', 6, A, A.start, A.end, 'out'); rent('ri-tank', 4, A, A.start, A.end, 'out');
  rent('ri-light', 2, B, addDays(today, -2), B.end, 'confirmed'); rent('ri-tank', 2, B, B.start, B.end, 'out');
  rent('ri-wash', 1, C, C.start, C.end, 'out');
  await flush();

  // Earlier shifts already through the approval path, so the queue shows every step.
  const actor = t.actor; const as = (name: string) => { (t as any).actor = name; };
  const shifts = (P: any) => P.nights ? ['day', 'night'] as const : ['day'] as const;
  for (const P of projects) for (let d = P.start; d < addDays(today, -1); d = addDays(d, 1)) for (const sh of shifts(P)) {
    const age = Math.round((Date.parse(today) - Date.parse(d)) / 86400_000);
    as(supName[P.key]?.[sh] ?? supName[P.key]?.day ?? 'Site supervisor');
    const m = await checkShift(t, P, d, sh, 'Checked against the crew list and the tickets on site.', `${d}T${sh === 'night' ? '23' : '19'}:30:00.000Z`).catch(() => null);
    if (!m || age < 3) continue;
    await db.prepare(`UPDATE master_tickets SET status='reviewed', reviewed_by=?, reviewed_at=?, updated_at=? WHERE id=?`).bind(dispatcher.name, now, now, m.id).run();
    if (age < 4) continue;
    const ls = (await db.prepare(`SELECT id, qty, rate, book_rate, amount, rate_editable FROM master_ticket_lines WHERE master_id=? AND section<>'plan'`).bind(m.id).all<any>()).results;
    let sub = 0; const up: D1PreparedStatement[] = [];
    for (const l of ls) { if (l.rate_editable) { const rate = l.rate ?? l.book_rate ?? 62; const amt = r2(l.qty * rate); sub += amt; up.push(db.prepare('UPDATE master_ticket_lines SET rate=?, amount=? WHERE id=?').bind(rate, amt, l.id)); } else sub += l.amount || 0; }
    up.push(db.prepare(`UPDATE master_tickets SET status='approved', approved_by=?, approved_at=?, subtotal=?, updated_at=? WHERE id=?`).bind(office.name, now, r2(sub), now, m.id));
    while (up.length) await db.batch(up.splice(0, 250));
  }
  as(actor);
  await db.prepare('UPDATE master_tickets SET sample=1').run();
  const r = await loadRosterSample(t);
  return { projects: projects.length + 1, people: r.people, units: units.length };
}

/** The roster top-up (2026-12-08): the bench that takes the workspace to 300 people, a second rotating staff on the
 *  maintenance program (14 days on, 7 off), and a planned January turnaround that starts the day after the December
 *  one ends (the maintenance program is brought in to 24 days), part-rostered, with travel days in and out. A few rows break the rules on purpose, the way an imported
 *  workbook does, so the roster has something real to catch: six December night operators carried straight onto
 *  January (past the 24-day rest rule, two of them flipping from nights to days), two shutdown operators put on the
 *  program while the shutdown still runs (double-booked), and one bench hand rostered over booked time off.
 *  Loads once, only into the private sample workspace that already has the large-project sample. */
export async function loadRosterSample(t: Tenant) {
  const s: any = t.settings; const db = t.db;
  if (!s.projects || !s.landing) throw Object.assign(new Error('The roster sample loads only into a private large-project workspace.'), { status: 400 });
  const A = await db.prepare(`SELECT * FROM projects WHERE id='prj-a' AND sample=1`).first<any>();
  const C = await db.prepare(`SELECT * FROM projects WHERE id='prj-c' AND sample=1`).first<any>();
  if (!A || !C) throw Object.assign(new Error('Load the large-project sample first.'), { status: 400 });
  if (await db.prepare(`SELECT 1 FROM projects WHERE id='prj-d'`).first()) throw Object.assign(new Error('The roster sample is already loaded.'), { status: 400 });
  const now = nowIso(); const today = localToday(t.company.timezone);
  let seed = 4242; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const st: D1PreparedStatement[] = []; const add = (sql: string, ...v: unknown[]) => st.push(db.prepare(sql).bind(...v));

  // The bench: 50 more made-up people, no name repeated.
  const have = (await db.prepare('SELECT name FROM people').all<any>()).results;
  const used = new Set<string>(have.map((x: any) => x.name));
  const count = (await db.prepare('SELECT COUNT(*) n FROM people').first<any>())?.n ?? 0;
  const bench: Record<string, string[]> = { Operator: [], Swamper: [], Labourer: [], Supervisor: [] };
  const plan: [string, number][] = [['Operator', 20], ['Swamper', 12], ['Labourer', 14], ['Supervisor', 4]];
  let n = 250;
  for (const [pos, k] of plan) for (let i = 0; i < k; i++) {
    let name = ''; do { name = `${FIRST[Math.floor(rnd() * FIRST.length)]} ${LAST[Math.floor(rnd() * LAST.length)]}`; } while (used.has(name)); used.add(name);
    const id = `pp-${String(++n).padStart(3, '0')}`; bench[pos].push(id);
    add('INSERT INTO people (id,name,position,yard_id,phone,email,status,sample,created_at,updated_at) VALUES (?,?,?,?,?,?,?,1,?,?)', id, name, pos, 'y-main', '', `${id}@sample.example`, 'active', now, now);
  }
  const crewRow = (id: string, pid: string, person: string, role: string, shift: string, from: string, to: string, x: { on?: number; off?: number; anchor?: string; mob?: number; demob?: number } = {}) =>
    add('INSERT INTO project_crew (id,project_id,person_id,role,shift,start_date,end_date,rot_on,rot_off,rot_start,mob_days,demob_days,note,sample,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)',
      id, pid, person, role, shift, from, to, x.on ?? 0, x.off ?? 0, x.on ? (x.anchor ?? from) : '', x.mob ?? 0, x.demob ?? 0, '', now);

  // Maintenance program: brought in to 24 days, so the teams on its vehicles stay inside the 24-day rest rule. The team
  // assigned directly works 14 on, 7 off from the program's start; a second staff from the bench covers their days off,
  // starting with a travel day.
  C.end_date = addDays(C.start_date, 23);
  await db.batch([
    db.prepare(`UPDATE projects SET end_date=? WHERE id='prj-c'`).bind(C.end_date),
    db.prepare(`UPDATE project_needs SET end_date=? WHERE project_id='prj-c' AND end_date>?`).bind(C.end_date, C.end_date),
    db.prepare(`UPDATE project_crew SET end_date=? WHERE project_id='prj-c' AND end_date>?`).bind(C.end_date, C.end_date),
    db.prepare(`UPDATE bookings SET end_at=? WHERE job_id LIKE 'pj-C-%' AND end_at>?`).bind(`${C.end_date}T18:00`, `${C.end_date}T18:00`),
    db.prepare(`UPDATE rentals SET end_date=? WHERE project_id='prj-c' AND end_date>?`).bind(C.end_date, C.end_date),
  ]);
  const anchor2 = addDays(C.start_date, 14);
  await db.prepare(`UPDATE project_crew SET rot_on=14, rot_off=7, rot_start=start_date WHERE project_id='prj-c' AND sample=1`).run();
  const cCrew2 = [bench.Supervisor.shift()!, ...bench.Labourer.splice(0, 4)];
  cCrew2.forEach((pid, i) => crewRow(`pcr-c2-${pid}`, 'prj-c', pid, i === 0 ? 'supervisor' : 'labourer', 'day', addDays(anchor2, -1), C.end_date, { on: 14, off: 7, anchor: anchor2, mob: 1 }));

  // January turnaround: the day after December's ends, 24 days with the travel days, days and nights.
  const dFrom = addDays(A.end_date, 1), dTo = addDays(dFrom, 23);
  add('INSERT INTO projects (id,number,name,customer_id,site_id,kind,status,start_date,end_date,shifts,contract_value,po,notes,sample,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)',
    'prj-d', 'P-1004', 'January turnaround, Unit 4 amine', A.customer_id, A.site_id, 'turnaround', 'planned', dFrom, dTo, 'day_night', 2_380_000, 'PO-75240', 'Crew travels in the day before the first shift and out the day after the last.', 'Sample', now, now);
  for (const [cat, amt] of Object.entries({ labour: 980_000, equipment: 820_000, rentals: 150_000, other: 90_000 })) add('INSERT INTO project_budget (id,project_id,category,baseline,current,note,sample,updated_at) VALUES (?,?,?,?,?,?,1,?)', `pb-D-${cat}`, 'prj-d', cat, amt, amt, '', now);
  const dNeeds: [string, string, 'day' | 'night', number][] = [['people', 'supervisor', 'day', 1], ['people', 'operator', 'day', 14], ['people', 'swamper', 'day', 8], ['people', 'labourer', 'day', 10],
    ['people', 'supervisor', 'night', 1], ['people', 'operator', 'night', 8], ['people', 'swamper', 'night', 4], ['people', 'labourer', 'night', 6],
    ['units', 'vac', 'day', 8], ['units', 'hydrovac', 'day', 4], ['units', 'pressure', 'day', 2], ['units', 'vac', 'night', 4], ['units', 'hydrovac', 'night', 2]];
  dNeeds.forEach(([kind, what, shift, qty], i) => add('INSERT INTO project_needs (id,project_id,kind,what,shift,qty,start_date,end_date,sample,created_at) VALUES (?,?,?,?,?,?,?,?,1,?)', `pn-D-${i}`, 'prj-d', kind, what, shift, qty, addDays(dFrom, 1), addDays(dTo, -1), now));
  const onD = (ids: string[], role: string, shift: string) => ids.forEach(pid => crewRow(`pcr-d-${pid}`, 'prj-d', pid, role, shift, dFrom, dTo, { mob: 1, demob: 1 }));
  onD(bench.Supervisor.splice(0, 1), 'supervisor', 'day'); onD(bench.Supervisor.splice(0, 1), 'supervisor', 'night');
  onD(bench.Operator.splice(0, 12), 'operator', 'day'); onD(bench.Operator.splice(0, 4), 'operator', 'night');
  onD(bench.Swamper.splice(0, 6), 'swamper', 'day'); onD(bench.Swamper.splice(0, 3), 'swamper', 'night');
  const dDayLab = bench.Labourer.splice(0, 6); onD(dDayLab, 'labourer', 'day'); onD(bench.Labourer.splice(0, 2), 'labourer', 'night');

  // What the roster should catch.
  const aNight = (await db.prepare(`SELECT cr.person_id FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE b.job_id LIKE 'pj-A-%-night' AND cr.role='operator' ORDER BY cr.person_id LIMIT 6`).all<any>()).results.map((x: any) => x.person_id);
  aNight.forEach((pid, i) => crewRow(`pcr-d-${pid}`, 'prj-d', pid, 'operator', i < 4 ? 'night' : 'day', dFrom, dTo));
  const bDay = (await db.prepare(`SELECT cr.person_id FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE b.job_id LIKE 'pj-B-%-day' AND cr.role='operator' ORDER BY cr.person_id LIMIT 2`).all<any>()).results.map((x: any) => x.person_id);
  bDay.forEach(pid => crewRow(`pcr-c-${pid}`, 'prj-c', pid, 'operator', 'day', addDays(today, 5), C.end_date));
  // Each project job says how many units it asked for, so the board counts them against what is booked.
  const perJob = (await db.prepare(`SELECT b.job_id, u.type, COUNT(*) n FROM bookings b JOIN units u ON u.id=b.unit_id WHERE b.job_id LIKE 'pj-%' GROUP BY b.job_id, u.type`).all<any>()).results;
  for (const r of perJob) add(`UPDATE jobs SET needs=? WHERE id=? AND (needs IS NULL OR needs='' OR needs='[]')`, JSON.stringify([{ type: r.type, qty: Number(r.n) }]), r.job_id);
  while (st.length) await db.batch(st.splice(0, 250));
  const offPerson = dDayLab[0];
  if (offPerson) await db.prepare('INSERT INTO time_off (id,person_id,start_date,end_date,reason) VALUES (?,?,?,?,?)').bind(`pto-${offPerson}`, offPerson, addDays(dFrom, 9), addDays(dFrom, 11), 'Family wedding (booked in November)').run();
  const people = (await db.prepare('SELECT COUNT(*) n FROM people').first<any>())?.n ?? count;
  return { people, bench_free: Object.values(bench).reduce((k, l) => k + l.length, 0), project: 'P-1004' };
}
