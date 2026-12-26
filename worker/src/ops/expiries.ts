// Everything with a date it runs out on, in one list (2026-12-16): licences, certificates, inspections, registrations,
// services, saved documents and the expiry dates on the company's own lists (a hauler's insurance, a gauge's next
// calibration). Expired ones always come first: three separate answers each missed something because each looked in one
// place, or only at the next 30 days. Everyone but teams and customers; own lists and documents keep their own rules.
import { Hono } from 'hono';
import type { Env } from '../env';
import { need, isCrew, can } from './tenant';
import { localToday } from './sample';
import { serviceState } from './rules';
import { visibleCategories } from './custom';
import { asShown, withWorkedOut } from './workedout';
import { dueOf, daysUntilDate, isExpiryField, type Field } from './viewspec';

type Ctx = { Bindings: Env; Variables: any };
export const expiries = new Hono<Ctx>();
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** `ref` and `field` say where the date is kept; `person_id` whose it is; `set` whether a new date can be saved straight to it. */
export interface Expiry { id: string; kind: string; name: string; what: string; date: string; days_left: number; due: string; link: string; note: string; ref: string; field: string; person_id: string; unit_id: string; set: boolean }
const entry = (today: string, x: Omit<Expiry, 'days_left' | 'due' | 'note' | 'field' | 'person_id' | 'unit_id' | 'set'> & Partial<Expiry>): Expiry | null => {
  const date = String(x.date ?? '').slice(0, 10); if (!YMD.test(date)) return null;
  return { note: '', field: '', person_id: '', unit_id: '', set: true, ...x, date, days_left: daysUntilDate(today, date), due: dueOf(date, today) };
};

/** People's licences and certificates, and units' inspections, registrations and services. */
export async function coreExpiries(db: D1Database, today: string): Promise<Expiry[]> {
  const all = (q: string) => db.prepare(q).all<any>().then(r => r.results);
  const [people, certs, units] = await Promise.all([
    all(`SELECT id, name, licence_class, air_brake, licence_expiry FROM people WHERE status<>'inactive'`),
    all(`SELECT c.id, c.name, c.expires, p.name person, p.id person_id FROM certifications c JOIN people p ON p.id=c.person_id WHERE p.status<>'inactive'`),
    all(`SELECT * FROM units WHERE status<>'retired'`),
  ]);
  const out: (Expiry | null)[] = [];
  for (const p of people) out.push(entry(today, { id: `lic-${p.id}`, kind: 'Licence', name: p.name, what: `Driver's licence${p.licence_class ? `, Class ${p.licence_class}${Number(p.air_brake) ? ' with air brake' : ''}` : ''}`, date: p.licence_expiry, link: `/people/${p.id}`, ref: p.id, person_id: p.id }));
  for (const x of certs) out.push(entry(today, { id: `cert-${x.id}`, kind: 'Safety certificate', name: x.person, what: x.name, date: x.expires, link: `/people/${x.person_id}`, ref: x.id, person_id: x.person_id }));
  for (const u of units) {
    const at = { name: u.unit_no, link: `/fleet/${u.id}`, ref: u.id, unit_id: u.id };
    out.push(entry(today, { ...at, id: `cvip-${u.id}`, kind: 'Inspection', what: 'inspection', date: u.cvip_expiry }));
    out.push(entry(today, { ...at, id: `reg-${u.id}`, kind: 'Registration', what: 'Registration', date: u.reg_expiry }));
    out.push(entry(today, { ...at, id: `svc-${u.id}`, kind: 'Service', what: 'Service', date: u.service_due_date, note: serviceState(u, today).blocked ?? '', set: false }));
  }
  return out.filter(Boolean) as Expiry[];
}
/** The dates on one of the company's own lists. A date Ops works out from other fields is shown, but is changed on the record. */
export async function listExpiries(db: D1Database, cat: { id: string; name: string; slug: string; fields: string }, today: string): Promise<Expiry[]> {
  const own = JSON.parse(cat.fields || '[]') as Field[], all = own.map(asShown), fs = all.filter(isExpiryField), out: Expiry[] = []; if (!fs.length) return out;
  const typed = new Set(own.filter(f => f.type === 'date').map(f => f.key)), ids = all.filter(f => ['text', 'number'].includes(f.type)).slice(0, 4);   // a serial number tells two gauges with one name apart
  const recs = (await db.prepare('SELECT id, title, data FROM custom_records WHERE category_id=? LIMIT 2000').bind(cat.id).all<any>()).results;
  for (const r of recs) {
    const data = withWorkedOut(own, JSON.parse(r.data || '{}'), today), note = ids.map(f => data[f.key]).filter(v => v !== undefined && v !== '' && String(v) !== r.title).slice(0, 2).join(', ');
    for (const f of fs) { const e = entry(today, { id: `rec-${r.id}-${f.key}`, kind: cat.name, name: r.title || 'Untitled', what: f.label, date: data[f.key], link: `/custom/${cat.slug}?record=${r.id}`, note, ref: r.id, field: f.key, set: typed.has(f.key) }); if (e) out.push(e); }
  }
  return out;
}
export const byDate = (a: Expiry, b: Expiry) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name);

expiries.get('/', async c => {
  const t = need(c, 'ops.read');
  if (isCrew(t.role)) throw Object.assign(new Error('This list is for the office.'), { status: 403 });
  const today = localToday(t.company.timezone), out = await coreExpiries(t.db, today);
  const docs = (await t.db.prepare(`SELECT d.id, d.title, d.expires_on, d.roles, d.person_id, d.unit_id, p.name person, u.unit_no FROM documents d LEFT JOIN people p ON p.id=d.person_id LEFT JOIN units u ON u.id=d.unit_id WHERE d.expires_on<>''`).all<any>()).results;
  for (const d of docs) if (`,${d.roles},`.includes(`,${t.role},`)) { const e = entry(today, { id: `doc-${d.id}`, kind: 'Document', name: d.person ?? d.unit_no ?? d.title, what: d.title, date: d.expires_on, link: d.person_id ? `/people/${d.person_id}` : d.unit_id ? `/fleet/${d.unit_id}` : '/records', ref: d.id, set: false }); if (e) out.push(e); }
  if (can(t.role, 'custom')) for (const cat of (await visibleCategories(c)).rows) out.push(...await listExpiries(t.db, cat, today));
  out.sort(byDate);
  const n = (d: string) => out.filter(x => x.due === d).length;
  return c.json({ today, counts: { expired: n('expired'), within_30_days: n('within 30 days'), later: n('later') }, expiries: out });
});
