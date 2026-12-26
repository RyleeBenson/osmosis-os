// SAMPLE DATA. Vehicles, people, customers and a week of work, so every screen has something to show before a company
// adds its own. Every row is flagged sample=1 and can be removed in one go. The company is made up (sample-service.ts).
import { addDays, qualify, serviceState, type Cert, type Person, type UnitType } from './rules';
import { logEvents, type EventIn } from './timeline';
import { ENERGY_TYPES } from '../energy/starters';
import { SVC_CUSTOMERS, SVC_DAY_RATE, SVC_MAINT, SVC_OFF, SVC_PEOPLE, SVC_TICKET_LIFE, SVC_TYPES, SVC_STARTERS, SVC_UNITS, SVC_URGENT, SVC_WORK, SVC_YARDS, svcYardOf } from './sample-service';

export const localToday = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

function rng(seed: number) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export async function hasSample(db: D1Database) {
  return ((await db.prepare('SELECT (SELECT COUNT(*) FROM units WHERE sample=1)+(SELECT COUNT(*) FROM people WHERE sample=1) n').first<{ n: number }>())?.n ?? 0) > 0;
}

export async function clearSample(db: D1Database) {
  // Bookings anyone made on sample vehicles or sample jobs go too, as do timeline entries about sample records.
  const sampleBooking = `SELECT id FROM bookings WHERE sample=1 OR unit_id IN (SELECT id FROM units WHERE sample=1) OR job_id IN (SELECT id FROM jobs WHERE sample=1)`;
  const sampleEvent = `SELECT id FROM events WHERE sample=1 OR id IN (SELECT event_id FROM event_links WHERE (entity='unit' AND entity_id IN (SELECT id FROM units WHERE sample=1))
    OR (entity='person' AND entity_id IN (SELECT id FROM people WHERE sample=1)) OR (entity='customer' AND entity_id IN (SELECT id FROM customers WHERE sample=1)) OR (entity='job' AND entity_id IN (SELECT id FROM jobs WHERE sample=1)))`;
  await db.batch([
    db.prepare(`DELETE FROM crew WHERE booking_id IN (${sampleBooking}) OR person_id IN (SELECT id FROM people WHERE sample=1)`),
    db.prepare(`DELETE FROM bookings WHERE id IN (${sampleBooking})`),
    db.prepare(`DELETE FROM events WHERE id IN (${sampleEvent})`),
    db.prepare('DELETE FROM event_links WHERE event_id NOT IN (SELECT id FROM events)'),
    db.prepare('DELETE FROM certifications WHERE person_id IN (SELECT id FROM people WHERE sample=1)'),
    db.prepare('DELETE FROM time_off WHERE person_id IN (SELECT id FROM people WHERE sample=1)'),
    db.prepare('DELETE FROM contacts WHERE customer_id IN (SELECT id FROM customers WHERE sample=1)'),
    db.prepare('DELETE FROM sites WHERE customer_id IN (SELECT id FROM customers WHERE sample=1)'),
    db.prepare('DELETE FROM jobs WHERE sample=1'),
    db.prepare('DELETE FROM customers WHERE sample=1'),
    db.prepare('DELETE FROM people WHERE sample=1'),
    db.prepare('DELETE FROM units WHERE sample=1'),
    // A sample location that real (imported) units or people now use becomes a real location instead of being deleted.
    db.prepare('UPDATE yards SET sample=0 WHERE sample=1 AND id IN (SELECT yard_id FROM units WHERE yard_id IS NOT NULL UNION SELECT yard_id FROM people WHERE yard_id IS NOT NULL)'),
    db.prepare('DELETE FROM yards WHERE sample=1'),
  ]);
}

const T = (code: string, label: string, licence_class: number, air_brake: number, crew_size: number, powered: number, sort: number) => ({ code, label, licence_class, air_brake, tickets: '[]', crew_size, powered, sort });
/** Starter unit types per kind of work. Oilfield keeps the long-standing list (and its work orders); the others carry no
 *  work orders, since what a team needs is the company's to say. A company with no kind of work set gets 'general'. */
export const TYPES_BY_INDUSTRY: Record<string, (UnitType & { sort: number })[]> = {
  oilfield: ENERGY_TYPES,
  construction: [T('pickup', 'Pickup', 5, 0, 1, 1, 10), T('dump', 'Dump truck', 3, 1, 1, 1, 20), T('excavator', 'Excavator', 5, 0, 1, 1, 30), T('skidsteer', 'Skid steer', 5, 0, 1, 1, 40), T('loader', 'Loader', 5, 0, 1, 1, 50), T('trailer', 'Trailer', 5, 0, 0, 0, 90)],
  hvac: [T('van', 'Service van', 5, 0, 1, 1, 10), T('pickup', 'Pickup', 5, 0, 1, 1, 20), T('car', 'Car', 5, 0, 1, 1, 30), T('trailer', 'Trailer', 5, 0, 0, 0, 90)],
  trades: [T('van', 'Service van', 5, 0, 1, 1, 10), T('pickup', 'Pickup', 5, 0, 1, 1, 20), T('car', 'Car', 5, 0, 1, 1, 30), T('trailer', 'Trailer', 5, 0, 0, 0, 90)],
  landscaping: [T('pickup', 'Pickup', 5, 0, 2, 1, 10), T('skidsteer', 'Skid steer', 5, 0, 1, 1, 20), T('dump', 'Dump truck', 3, 1, 1, 1, 30), T('trailer', 'Trailer', 5, 0, 0, 0, 90)],
  trucking: [T('tractor', 'Tractor', 1, 1, 1, 1, 10), T('straight', 'Straight truck', 3, 1, 1, 1, 20), T('pickup', 'Pickup', 5, 0, 1, 1, 30), T('trailer', 'Trailer', 5, 0, 0, 0, 90)],
  rentals: [T('pickup', 'Pickup', 5, 0, 1, 1, 10), T('delivery', 'Delivery truck', 3, 1, 1, 1, 20), T('trailer', 'Trailer', 5, 0, 0, 0, 90)],
  service: SVC_STARTERS,
  media: [], agency: [], shop: [],   // desk work: no starter vehicles; an owner adds the ones they have
  general: [T('pickup', 'Pickup', 5, 0, 1, 1, 10), T('van', 'Van', 5, 0, 1, 1, 20), T('car', 'Car', 5, 0, 1, 1, 30), T('trailer', 'Trailer', 5, 0, 0, 0, 90)],
};

/** Types are company configuration, not sample data: ensure the starter set for the kind of work exists (adds only;
 *  a type the owner already has, by code, stays as it is). */
export async function ensureUnitTypes(db: D1Database, industry = 'general', classed = true) {
  const starters = TYPES_BY_INDUSTRY[industry] ?? TYPES_BY_INDUSTRY.general; if (!starters.length) return;
  await db.batch(starters.map(t => db.prepare('INSERT OR IGNORE INTO unit_types (code,label,licence_class,air_brake,tickets,crew_size,powered,sort) VALUES (?,?,?,?,?,?,?,?)')
    .bind(t.code, t.label, classed ? t.licence_class : 0, classed ? t.air_brake : 0, t.tickets, t.crew_size, t.powered, t.sort)));
}

/** When a company says its kind of work and has no units yet, starter types (any kind's, exactly as given) that the new
 *  kind doesn't list, and that no rate uses, are taken off; the new kind's starter types go on. Types the owner added or
 *  renamed stay, and once a unit exists nothing is taken off. Returns the labels taken off. */
export async function swapStarterTypes(db: D1Database, industry: string, classed = true): Promise<string[]> {
  const keep = new Set((TYPES_BY_INDUSTRY[industry] ?? TYPES_BY_INDUSTRY.general).map(t => t.code));
  const units = Number((await db.prepare('SELECT COUNT(*) AS n FROM units').first<any>())?.n ?? 0);
  const off: string[] = [];
  if (!units) {
    const starters = new Map(Object.values(TYPES_BY_INDUSTRY).flat().filter(g => !keep.has(g.code)).map(g => [`${g.code}|${g.label}`, g]));
    for (const g of starters.values()) {
      const row = await db.prepare('SELECT code,label FROM unit_types WHERE code=? AND label=?').bind(g.code, g.label).first<any>();
      if (!row) continue;
      const rates = Number((await db.prepare('SELECT COUNT(*) AS n FROM price_items WHERE unit_type=?').bind(g.code).first<any>())?.n ?? 0);
      if (rates) continue;
      await db.prepare('DELETE FROM unit_types WHERE code=?').bind(g.code).run();
      off.push(g.label);
    }
  }
  await ensureUnitTypes(db, industry, classed);
  return off;
}

/** After the setup assistant built the fleet: starter types (any kind's, exactly as given) that no unit and no rate
 *  uses are taken off, so the company's list is what the owner runs. Only once at least one unit exists, or for a company
 *  that works at desks (desk) and may never have one. */
export async function dropUnusedStarters(db: D1Database, desk = false): Promise<string[]> {
  const units = Number((await db.prepare('SELECT COUNT(*) AS n FROM units').first<any>())?.n ?? 0);
  if (!units && !desk) return [];
  const off: string[] = [];
  const starters = new Map(Object.values(TYPES_BY_INDUSTRY).flat().map(g => [`${g.code}|${g.label}`, g]));
  for (const g of starters.values()) {
    const row = await db.prepare('SELECT code FROM unit_types WHERE code=? AND label=?').bind(g.code, g.label).first<any>();
    if (!row) continue;
    const used = Number((await db.prepare('SELECT (SELECT COUNT(*) FROM units WHERE type=?) + (SELECT COUNT(*) FROM price_items WHERE unit_type=?) AS n').bind(g.code, g.code).first<any>())?.n ?? 0);
    if (used) continue;
    await db.prepare('DELETE FROM unit_types WHERE code=?').bind(g.code).run();
    off.push(g.label);
  }
  return off;
}

/** The one made-up company the sample shows: an instrument, scale and equipment service company (sample-service.ts). */
function profile() {
  return {
    yards: SVC_YARDS, types: SVC_TYPES, units: SVC_UNITS, people: SVC_PEOPLE, baseTickets: ['Standard First Aid', 'WHMIS'], life: (t: string) => SVC_TICKET_LIFE[t] ?? 3,
    work: SVC_WORK, urgent: SVC_URGENT, urgentNote: 'Scale house called at 5:40 AM. Trucks are being weighed on the backup scale until it is fixed.',
    light: (type: string) => (SVC_TYPES.find(t => t.code === type)?.licence_class ?? 5) === 5, cvipUnpowered: (type: string) => type === 'trailer', dayRate: SVC_DAY_RATE,
    tweak: (U: (n: string) => any, C: (n: string, t: string) => any, D: (n: number) => string) => {
      Object.assign(U('ST-22'), { status: 'in_shop', status_note: 'Boom hydraulic hose leaking, parts on order. Back ' + D(3) });
      Object.assign(U('PU-61'), { status: 'out_of_service', status_note: 'Cracked windshield, failed pre-trip inspection' });
      Object.assign(U('SV-13'), { service_due_date: D(2), last_service_date: addDays(D(2), -120) });          // drops out in two days
      Object.assign(U('DV-41'), { service_due_date: D(5), last_service_date: addDays(D(5), -120) });
      Object.assign(U('ST-21'), { cvip_expiry: D(11) });
      Object.assign(U('SV-14'), { last_service_km: U('SV-14').odometer_km - 11600 });                           // 400 km from its km-based service
      C('Tyler Ng', 'Standard First Aid').expires = D(-6);             // expired: can't be put on any unit until renewed
      C('Hannah Kowal', 'Boom Truck Operator').expires = D(9);         // expiring soon: warns
      C('Luis Mendoza', 'Electrical Safety').expires = D(20);
    },
    off: SVC_OFF, maint: SVC_MAINT,
    customers: SVC_CUSTOMERS.map(([name, msa, contact, role, sites]) => ({ name, msa, contact, role, email: `${contact.toLowerCase().replace(' ', '.')}@${name.split(' ')[0].toLowerCase()}.example`, rateNote: msa === 'signed' ? 'Service agreement and 2026 rates on file' : '',
      sites: sites.map(([sn, addr, lat, lon]) => ({ name: sn, lsd: '', facility_id: '', lat, lon, addr })) })),
    yardOf: (s: { lon: number }) => svcYardOf(s.lon), place: (s: { name: string }) => s.name, firstJob: 31180, ticketedBy: "signed by the customer's contact", phone: (y: string) => y === 'second' ? '613' : '905',
  };
}

export async function loadSample(db: D1Database, today: string, actor: string, presentation = false) {
  await clearSample(db);
  const pf = profile();
  await db.batch(pf.types.map(t => db.prepare('INSERT OR IGNORE INTO unit_types (code,label,licence_class,air_brake,tickets,crew_size,powered,sort) VALUES (?,?,?,?,?,?,?,?)')
    .bind(t.code, t.label, t.licence_class, t.air_brake, t.tickets, t.crew_size, t.powered, t.sort)));
  const R = rng(20261127);
  const pick = <T,>(a: T[]) => a[Math.floor(R() * a.length)];
  const now = new Date().toISOString();
  const D = (n: number) => addDays(today, n);
  const stmts: D1PreparedStatement[] = [];

  for (const y of pf.yards) stmts.push(db.prepare('INSERT INTO yards (id,name,address,lat,lon,sample) VALUES (?,?,?,?,?,1) ON CONFLICT(id) DO UPDATE SET lat=COALESCE(yards.lat, excluded.lat), lon=COALESCE(yards.lon, excluded.lon)').bind(y.id, y.name, y.address, y.lat, y.lon));

  // ---- fleet ----
  const units = pf.units.map(([no, type, yard, make, model, year, cap], i) => {
    const t = pf.types.find(x => x.code === type)!; const light = pf.light(type);
    const u: any = {
      id: 'u-' + no.toLowerCase(), unit_no: no, type, yard_id: yard, make, model, year, capacity: cap, status: 'active', status_note: '',
      vin: `${['1XK', '2NP', '1FU', '5KJ'][i % 4]}${String(100000 + Math.floor(R() * 899999))}${'ABCDEFGH'[i % 8]}${String(Math.floor(R() * 90000) + 10000)}`.slice(0, 17),
      plate: t.powered ? `${['B', 'C', 'D'][i % 3]}${'KLMNPRST'[i % 8]}${Math.floor(R() * 9000 + 1000)}` : `T${Math.floor(R() * 90000 + 10000)}`,
      reg_expiry: D(40 + Math.floor(R() * 300)), cvip_expiry: t.powered || pf.cvipUnpowered(type) ? D(30 + Math.floor(R() * 330)) : null,
      odometer_km: t.powered ? Math.floor((2026 - year + 0.5) * (52000 + R() * 30000)) : null,
      engine_hours: t.powered && !light ? Math.floor((2026 - year + 0.5) * (1400 + R() * 800)) : null,
      service_interval_days: t.powered ? (light ? 120 : 90) : 365, service_interval_km: t.powered ? (light ? 12000 : 25000) : null,
      service_interval_hours: t.powered && !light ? 500 : null,
      day_rate: pf.dayRate[type] ?? null,
    };
    u.last_service_date = D(-Math.floor(R() * 70) - 5);
    u.service_due_date = addDays(u.last_service_date, u.service_interval_days);
    u.last_service_km = u.odometer_km ? u.odometer_km - Math.floor(R() * 15000) : null;
    u.last_service_hours = u.engine_hours ? u.engine_hours - Math.floor(R() * 300) : null;
    return u;
  });
  const U = (no: string) => units.find(u => u.unit_no === no)!;

  // ---- people and certificates ----
  const people: (Person & { position: string })[] = [];
  const certs: (Cert & { id: string; issued: string })[] = [];
  pf.people.forEach(([name, position, yard, cls, ab, extra], i) => {
    const id = 'p-' + name.toLowerCase().replace(/[^a-z]+/g, '-');
    people.push({ id, name, position, yard_id: yard, licence_class: cls, air_brake: ab, licence_expiry: D(200 + Math.floor(R() * 1200)), status: 'active' });
    for (const t of [...pf.baseTickets, ...extra]) {
      const life = pf.life(t);
      const issued = D(-Math.floor(R() * life * 340) - 10);
      certs.push({ id: `c-${i}-${t.replace(/\W+/g, '').toLowerCase()}`, person_id: id, name: t, issued, expires: addDays(issued, life * 365) });
    }
  });
  const P = (n: string) => people.find(p => p.name === n)!;
  const C = (n: string, t: string) => certs.find(c => c.person_id === P(n).id && c.name === t)!;
  // Situations a scheduler deals with every week: vehicles down or due, expired and expiring work orders.
  pf.tweak(U, C, D);
  // Units go in after the tweaks, so a vehicle that is down or due is saved that way.
  for (const u of units) {
    stmts.push(db.prepare(`INSERT INTO units (id,unit_no,type,make,model,year,vin,plate,yard_id,status,status_note,reg_expiry,cvip_expiry,odometer_km,engine_hours,service_interval_days,service_interval_km,last_service_date,last_service_km,service_due_date,capacity,day_rate,notes,service_interval_hours,last_service_hours,sample,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`).bind(u.id, u.unit_no, u.type, u.make, u.model, u.year, u.vin, u.plate, u.yard_id, u.status, u.status_note, u.reg_expiry, u.cvip_expiry,
      u.odometer_km, u.engine_hours, u.service_interval_days, u.service_interval_km, u.last_service_date, u.last_service_km, u.service_due_date, u.capacity, u.day_rate, '', u.service_interval_hours, u.last_service_hours, now, now));
  }
  const people2 = people.map(p => ({ ...p, phone: `905-555-${String(1000 + Math.floor(R() * 8999))}`, email: `${p.name.toLowerCase().replace(/[^a-z ]/g, '').replace(' ', '.')}@${presentation ? 'fairmeasure.example' : 'sample.example'}` }));
  for (const p of people2) stmts.push(db.prepare(`INSERT INTO people (id,name,position,yard_id,phone,email,licence_class,air_brake,licence_expiry,status,on_call,notes,sample,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`)
    .bind(p.id, p.name, p.position, p.yard_id, p.phone, p.email, p.licence_class, p.air_brake, p.licence_expiry, p.status, '', '', now, now));
  for (const c of certs) stmts.push(db.prepare('INSERT INTO certifications (id,person_id,name,issued,expires) VALUES (?,?,?,?,?)').bind(c.id, c.person_id, c.name, c.issued, c.expires));
  const off = pf.off.map(o => ({ id: o.id, person_id: P(o.person).id, start_date: D(o.start), end_date: D(o.end), reason: o.reason }));
  for (const o of off) stmts.push(db.prepare('INSERT INTO time_off (id,person_id,start_date,end_date,reason) VALUES (?,?,?,?,?)').bind(o.id, o.person_id, o.start_date, o.end_date, o.reason));

  // ---- customers and their sites ----
  // Sample customers are always made up, never a real operator's name: a tester or an ad must never show a real company
  // as our customer.
  const customers: { id: string; name: string; sites: any[]; contact: string }[] = [];
  for (const c of pf.customers) {
    const id = 'cu-' + c.name.toLowerCase().replace(/[^a-z]+/g, '-').replace(/-$/, '');
    const sites = c.sites.map((x, i) => ({ id: `s-${id.slice(3)}-${i}`, customer_id: id, ...x }));
    const contact = `ct-${id.slice(3)}`;
    customers.push({ id, name: c.name, sites, contact });
    stmts.push(db.prepare('INSERT INTO customers (id,name,operator_key,msa_status,rate_note,billing_email,notes,sample,created_at) VALUES (?,?,?,?,?,?,?,1,?)')
      .bind(id, c.name, '', c.msa, c.msa === 'signed' ? c.rateNote : '', '', '', now));
    stmts.push(db.prepare('INSERT INTO contacts (id,customer_id,name,role,phone,email) VALUES (?,?,?,?,?,?)').bind(contact, id, c.contact, c.role, `${pf.phone(sites[0] ? pf.yardOf(sites[0]) : '')}-555-${String(2000 + customers.length * 37)}`, c.email));
    for (const x of sites) stmts.push(db.prepare('INSERT INTO sites (id,customer_id,name,lsd,facility_id,lat,lon,access_notes) VALUES (?,?,?,?,?,?,?,?)').bind(x.id, x.customer_id, x.name, x.lsd, x.facility_id, x.lat, x.lon, x.addr ? `Address: ${x.addr}` : ''));
  }
  for (let i = 0; i < stmts.length; i += 90) await db.batch(stmts.slice(i, i + 90));

  // ---- jobs + bookings for the week ----
  const types: UnitType[] = pf.types;
  const busyUnit = new Map<string, [string, string][]>(), busyPerson = new Map<string, [string, string][]>();
  const overlaps = (m: Map<string, [string, string][]>, k: string, a: string, b: string) => (m.get(k) ?? []).some(([x, y]) => x < b && y > a);
  const hoursOn = (k: string, d: string) => (busyPerson.get(k) ?? []).filter(([x]) => x.startsWith(d)).reduce((n, [x, y]) => n + (Date.parse(y + ':00Z') - Date.parse(x + ':00Z')) / 3600_000, 0);
  const mark = (m: Map<string, [string, string][]>, k: string, a: string, b: string) => m.set(k, [...(m.get(k) ?? []), [a, b]]);
  const isOff = (pid: string, d: string) => off.some(o => o.person_id === pid && o.start_date <= d && o.end_date >= d);
  const unitFree = (u: any, d: string, a: string, b: string) => u.status === 'active' && !serviceState(u, d).blocked && !overlaps(busyUnit, u.id, a, b);

  const ops: D1PreparedStatement[] = [];
  const evts: EventIn[] = [];
  let seq = pf.firstJob;
  // Maintenance blocks.
  const maint = pf.maint.map(m => ({ unit: m.unit, start: `${D(m.start)}T${m.startT}`, end: `${D(m.end)}T${m.endT}`, note: m.note }));
  for (const [i, m] of maint.entries()) {
    const u = U(m.unit); const id = `bk-m${i}`;
    mark(busyUnit, u.id, m.start, m.end);
    ops.push(db.prepare('INSERT INTO bookings (id,unit_id,job_id,kind,start_at,end_at,note,created_by,sample,created_at) VALUES (?,?,NULL,?,?,?,?,?,1,?)').bind(id, u.id, 'maintenance', m.start, m.end, m.note, 'Shop', now));
    evts.push({ kind: 'maintenance', title: `Shop booked ${m.unit}: ${m.note}`, body: `${m.start.replace('T', ' ')} → ${m.end.replace('T', ' ')}`, actor: 'Shop', sample: true, links: [['unit', u.id]] });
  }

  // Jobs: today has a full board (some booked, most waiting in the tray); the rest of the week is mostly booked.
  const plan: { day: number; n: number; bookShare: number }[] = [
    { day: -3, n: 6, bookShare: 1 }, { day: -2, n: 7, bookShare: 1 }, { day: -1, n: 8, bookShare: 1 },
    { day: 0, n: 13, bookShare: 0.3 }, { day: 1, n: 14, bookShare: 0.85 }, { day: 2, n: 13, bookShare: 0.8 },
    { day: 3, n: 12, bookShare: 0.75 }, { day: 4, n: 11, bookShare: 0.7 }, { day: 5, n: 8, bookShare: 0.6 }, { day: 6, n: 5, bookShare: 0.5 },
  ];
  const starts = ['06:00', '06:30', '07:00', '07:00', '07:30', '08:00', '09:00', '12:00', '13:00'];
  for (const { day, n, bookShare } of plan) {
    const d = D(day);
    for (let k = 0; k < n; k++) {
      const w = day === 0 && k === 0 ? pf.work[pf.urgent] : pick(pf.work);
      const cu = customers[(k + day + 8) % customers.length];
      const site = cu.sites.length ? cu.sites[(k + Math.abs(day)) % cu.sites.length] : null;
      const start = w[0].startsWith('Night') ? '18:00' : pick(starts);
      const hours = w[2] + (R() < 0.3 ? -2 : 0);
      const id = `j-${++seq}`;
      const urgent = day === 0 && k === 0;
      const status = day < 0 ? (R() < 0.6 ? 'ticketed' : 'complete') : 'requested';
      const job = { id, number: `J-${seq}`, customer_id: cu.id, site_id: site?.id ?? null, title: w[0], scope: w[4], status, priority: urgent ? 'urgent' : 'normal', req_date: d, req_start: start, hours, needs: JSON.stringify(w[1]), crew_size: w[3] };
      ops.push(db.prepare(`INSERT INTO jobs (id,number,customer_id,site_id,title,scope,status,priority,req_date,req_start,hours,needs,crew_size,contact_id,po,notes,sample,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`)
        .bind(job.id, job.number, job.customer_id, job.site_id, job.title, job.scope, job.status, job.priority, job.req_date, job.req_start, job.hours, job.needs, job.crew_size, cu.contact, R() < 0.5 ? `PO ${4500000 + Math.floor(R() * 99999)}` : '', urgent ? pf.urgentNote : '', 'Office', now, now));
      evts.push({ kind: 'created', title: `${job.number} requested: ${job.title}`, body: `${cu.name}${site ? ` · ${pf.place(site)}` : ''} · ${d} ${start}, ${hours} h`, actor: 'Office', at: new Date(Date.parse(d + 'T12:00:00Z') - (3 + R() * 48) * 3600_000).toISOString(), sample: true, links: [['job', id], ['customer', cu.id], ['site', site?.id]] });
      if (R() > bookShare && !(day === 0 && k < 4)) continue;
      if (day === 0 && k >= 4) continue; // today's tray: everything after the first four waits for the scheduler
      const a = `${d}T${start}`;
      const endMs = Date.parse(a + ':00Z') + hours * 3600_000;
      const b = new Date(endMs).toISOString().slice(0, 16);
      const want = site ? pf.yardOf(site) : pf.yards[0].id;
      let booked = 0;
      for (const need of w[1]) {
        for (let q = 0; q < need.qty; q++) {
          const t = types.find(x => x.code === need.type)!;
          const cands = units.filter(u => u.type === need.type && unitFree(u, d, a, b)).sort((x, y) => (x.yard_id === want ? 0 : 1) - (y.yard_id === want ? 0 : 1));
          const u = cands[0]; if (!u) continue;
          const crewIds: { person_id: string; role: string }[] = [];
          if (t.powered) {
            const fits = (role: string) => people.filter(p => !crewIds.some(c => c.person_id === p.id) && !isOff(p.id, d) && !overlaps(busyPerson, p.id, a, b) && hoursOn(p.id, d) + hours <= 12 && qualify(p, certs, t, role, d, 30).ok)
              .sort((x, y) => (x.yard_id === u.yard_id ? 0 : 1) - (y.yard_id === u.yard_id ? 0 : 1) || (role === 'swamper' ? (x.licence_class ?? 9) < (y.licence_class ?? 9) ? 1 : -1 : 0));
            const op = fits('operator')[0]; if (!op) continue;
            crewIds.push({ person_id: op.id, role: 'operator' });
            for (let s = 1; s < w[3]; s++) { const sw = fits('swamper').filter(p => p.licence_class === 5 || p.position.includes('Swamper') || R() < 0.2)[0]; if (sw) crewIds.push({ person_id: sw.id, role: 'swamper' }); }
          }
          const bid = `bk-${id}-${need.type}-${q}`;
          mark(busyUnit, u.id, a, b); for (const c of crewIds) mark(busyPerson, c.person_id, a, b);
          ops.push(db.prepare('INSERT INTO bookings (id,unit_id,job_id,kind,start_at,end_at,note,created_by,sample,created_at) VALUES (?,?,?,?,?,?,?,?,1,?)').bind(bid, u.id, id, 'job', a, b, '', actor, now));
          for (const c of crewIds) ops.push(db.prepare('INSERT INTO crew (booking_id,person_id,role) VALUES (?,?,?)').bind(bid, c.person_id, c.role));
          const names = crewIds.map(c => people.find(p => p.id === c.person_id)!.name).join(', ');
          evts.push({ kind: 'booked', title: `${u.unit_no} booked on ${job.number}${names ? ` with ${names}` : ''}`, body: `${a.replace('T', ' ')} → ${b.slice(11)} · ${cu.name}`, actor: 'Dispatch', at: new Date(Date.parse(d + 'T12:00:00Z') - (2 + R() * 20) * 3600_000).toISOString(), sample: true,
            links: [['job', id], ['unit', u.id], ['customer', cu.id], ...crewIds.map(c => ['person', c.person_id] as ['person', string])] });
          booked++;
        }
      }
      if (booked && day >= 0) ops.push(db.prepare(`UPDATE jobs SET status='scheduled' WHERE id=?`).bind(id));
      if (day < 0) evts.push({ kind: 'status', title: `${job.number} ${status === 'ticketed' ? 'completed and ticketed' : 'completed'}`, body: status === 'ticketed' ? `Field ticket FT-${seq}-1 ${pf.ticketedBy}.` : '', actor: 'Field', at: `${d}T${String(Math.min(23, +start.slice(0, 2) + Math.round(hours) + 7)).padStart(2, '0')}:10:00.000Z`, sample: true, links: [['job', id], ['customer', cu.id]] });
    }
  }
  for (let i = 0; i < ops.length; i += 90) await db.batch(ops.slice(i, i + 90));

  // History so the entity timelines have a past.
  for (const u of units) evts.push({ kind: 'maintenance', title: `${u.unit_no} serviced`, body: `${u.odometer_km ? `${u.last_service_km?.toLocaleString('en-CA')} km · ` : ''}next due ${u.service_due_date}`, actor: 'Shop', at: u.last_service_date + 'T16:00:00.000Z', sample: true, links: [['unit', u.id]] });
  for (const u of units.filter(u => u.status !== 'active')) evts.push({ kind: 'status', title: `${u.unit_no} ${u.status === 'in_shop' ? 'into the shop' : 'out of service'}`, body: u.status_note, actor: 'Shop', at: D(-1) + 'T15:20:00.000Z', sample: true, links: [['unit', u.id]] });
  for (const c of certs.filter(c => c.expires && c.expires < D(45))) evts.push({ kind: 'cert', title: `${c.name} ${c.expires! < today ? 'expired' : 'expires soon'} for ${people.find(p => p.id === c.person_id)!.name}`, body: `Expiry ${c.expires}`, actor: 'System', at: (c.expires! < today ? c.expires! : D(-1)) + 'T13:00:00.000Z', sample: true, links: [['person', c.person_id]] });
  for (const p of people) evts.push({ kind: 'created', title: `${p.name} added as ${p.position}`, body: `Class ${p.licence_class}${p.air_brake ? ' with air brake' : ''}`, actor: 'Sample data', at: D(-30) + 'T15:00:00.000Z', sample: true, links: [['person', p.id]] });
  evts.push({ kind: 'import', title: 'Sample fleet, crew and week loaded', body: `${units.length} units, ${people.length} people, ${customers.length} customers. Replace with the real lists from Import.`, actor, sample: true, links: units.map(u => ['unit', u.id] as ['unit', string]) });
  // Nothing in the sample history may be dated after now (bookings for next week were "made" in the last few days).
  for (const e of evts) if (e.at && e.at > now) e.at = new Date(Date.now() - (0.5 + R() * 70) * 3600_000).toISOString();
  evts.sort((a, b) => (a.at ?? now).localeCompare(b.at ?? now));
  await logEvents(db, evts);
  return { units: units.length, people: people.length, customers: customers.length };
}
