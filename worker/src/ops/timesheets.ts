// Timesheets and payroll. Each person's day is drafted from what already happened (bookings on the board,
// the signed work order's start/end, and check-ins for travel), each person confirms or fixes theirs on the
// phone, the office approves, and each pay period exports to payroll with overtime worked out: the greater of hours
// over so many in a day or so many in a week. The starting numbers follow the province or state (overtime.ts); the owner's win.
import { ZONE_DEFAULT } from '../zones';
const roundTo = (n: number) => Math.round(n * 100) / 100, fixed = (n: number) => n.toFixed(2);
import { Hono, type Context } from 'hono';
import { keepVersion } from './versions';
import type { Env, User } from '../env';
import { need, can, type Tenant } from './tenant';
import { localToday } from './sample';
import { utcToLocal } from './safety';
import { logEvent } from './timeline';
import { dayTaps, segments, stoppages, overlapH, type Tap } from './clockday';
import { typed, words } from '../asktext';
import { isOilfield } from './words';
import { countryOf } from '../country';
import { NO_DAILY, OVERTIME, overtimePlaces, placeInAddress } from './overtime';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
const T = (c: Context<Ctx>) => c.get('tenant');
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
const nowIso = () => new Date().toISOString();
const str = typed;
const DAY = /^\d{4}-\d{2}-\d{2}$/, LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400_000);
const q = (h: number) => Math.round(h * 4) / 4;   // quarter hours
const hrs = (a: string, b: string) => a && b ? Math.max(0, (Date.parse(b + ':00Z') - Date.parse(a + ':00Z')) / 3600_000) : 0;
const KINDS = ['work', 'travel', 'standby', 'shop', 'training'];
export const KIND_LABEL: Record<string, string> = { work: 'On the job', travel: 'Travel', standby: 'Standby', shop: 'Shop or office', training: 'Training' };

// ---------------- pay settings ----------------
export interface PaySettings { /** Where the company is, for its general holidays. Not saved with the rest. */ zone?: string; /** The province or state whose overtime rule it follows (overtime.ts), or ''. */ place?: string; /** False when nobody has said which rule applies: overtime is not worked out. */ otSet?: boolean; period: 'weekly' | 'biweekly'; anchor: string; otDaily: number; otWeekly: number; /** Hours in a day after which every hour is paid double, where the law says so. */ otDouble?: number; otRate: number; loaRate: number; breakAfter: number; breakMin: number }
export const DEFAULT_PAY: PaySettings = { period: 'biweekly', anchor: '2026-01-04', otDaily: NO_DAILY, otWeekly: 168, otRate: 1.5, loaRate: 0, breakAfter: 5, breakMin: 30 };
/** A company's pay settings. Overtime comes from the numbers an owner saved, else the province or state picked, else the one in the
 *  company's own address. With none of those it is not worked out. */
export function payOf(settings: any, zone: string): PaySettings {
  const saved = settings?.pay ?? {}, place = saved.place || placeInAddress(settings?.details?.address, countryOf(zone)), rule = OVERTIME[place];
  return { ...DEFAULT_PAY, ...(rule ? { otDaily: rule.daily, otWeekly: rule.weekly, otDouble: rule.double } : {}), ...saved, place, otSet: !!(rule || saved.otWeekly), zone };
}
export const paySettings = (t: Tenant): PaySettings => payOf(t.settings, t.company.timezone);
const NO_RULE = 'Overtime isn’t worked out yet, because nobody has said which province or state your people work in. An owner or the office picks it in Timesheets, under Pay settings.';
export function periodOf(p: PaySettings, d: string) {
  const len = p.period === 'weekly' ? 7 : 14;
  const off = Math.floor(daysBetween(p.anchor, d) / len) * len;
  const start = addDays(p.anchor, off);
  return { start, end: addDays(start, len - 1), len };
}

/** The company's own week for hours and pay: seven days from the day its pay period starts. */
export function payWeek(settings: any, zone: string, today: string) {
  const { anchor } = payOf(settings, zone), from = addDays(anchor, Math.floor(daysBetween(anchor, today) / 7) * 7);
  return { from, to: addDays(from, 6), last: { from: addDays(from, -7), to: addDays(from, -1) } };
}

// ---------------- pay types ----------------
// How a person is paid. `rate` in pay_rates means: hourly $ an hour, salary $ a year, day $ a day worked, job $ a job.
// Only hourly people earn overtime here; for everyone else hours are optional and kept for job costing.
export type PayType = 'hourly' | 'salary' | 'day' | 'job';
export const PAY_TYPES: PayType[] = ['hourly', 'salary', 'day', 'job'];
export const PAY_TYPE_LABEL: Record<PayType, string> = { hourly: 'Hourly', salary: 'Salary', day: 'Day rate', job: 'Per job' };
export const payType = (v: unknown): PayType => PAY_TYPES.includes(v as PayType) ? v as PayType : 'hourly';
export interface PayRate { rate: number | null; pay_type: PayType; employee_no: string }
/** Every person's pay set-up. The rate is for payroll roles only: callers that are not payroll use just pay_type. */
export async function payRates(db: D1Database): Promise<Map<string, PayRate>> {
  const rows = (await db.prepare('SELECT person_id, rate, employee_no, pay_type FROM pay_rates').all<any>().catch(() => ({ results: [] as any[] }))).results;
  return new Map(rows.map(r => [r.person_id, { rate: r.rate == null ? null : Number(r.rate), pay_type: payType(r.pay_type), employee_no: r.employee_no ?? '' }]));
}
export const payTypesOf = (rates: Map<string, PayRate>) => new Map([...rates].map(([k, v]) => [k, v.pay_type]));
/** What an hour of this person's time costs, for job costing. Salary is spread over 2,080 hours a year and a day rate
 *  over a standard day. Per-job pay is not spread over hours (null). */
export function hourlyCost(r: PayRate | undefined, p: PaySettings): number | null {
  if (!r?.rate) return null;
  return r.pay_type === 'hourly' ? r.rate : r.pay_type === 'salary' ? r.rate / 2080 : r.pay_type === 'day' ? r.rate / (p.otDaily <= 12 ? p.otDaily : 8) : null;
}
/** Gross for a pay period by pay type. `c` is the payCalc row; `jobs` is how many jobs the person worked in the period. */
export function grossFor(r: PayRate | undefined, p: PaySettings, c: { regular: number; ot: number; double?: number; holiday: number; loa: number; worked: number }, jobs: number): number | null {
  if (!r?.rate) return null;
  const base = r.pay_type === 'hourly' ? c.regular * r.rate + (c.ot + c.holiday) * r.rate * p.otRate + (c.double ?? 0) * r.rate * 2
    : r.pay_type === 'salary' ? r.rate / (p.period === 'weekly' ? 52 : 26)
    : r.pay_type === 'day' ? c.worked * r.rate : jobs * r.rate;
  return roundTo(base + c.loa * p.loaRate);
}
/** Jobs each person worked in a range (distinct jobs on their timesheet lines), for per-job pay. */
export async function jobsWorked(db: D1Database, from: string, to: string): Promise<Map<string, number>> {
  const rows = (await db.prepare(`SELECT s.person_id, COUNT(DISTINCT l.job_id) n FROM timesheet_lines l JOIN timesheets s ON s.id=l.timesheet_id WHERE s.work_date >= ? AND s.work_date <= ? AND l.job_id IS NOT NULL AND l.kind IN ('work','standby') GROUP BY s.person_id`).bind(from, to).all<any>().catch(() => ({ results: [] as any[] }))).results;
  return new Map(rows.map(r => [r.person_id, Number(r.n) || 0]));
}

// ---------------- general holidays ----------------
// Hours on one are paid at the overtime rate, so a wrong list is a wrong pay cheque: until 2026-12-26 every company got
// Alberta's. Now a company in Alberta gets Alberta's, the rest of Canada the five that hold in every province, and
// anywhere else none, because holiday pay there is the employer's rule and not one the clock can know.
function nthWeekday(y: number, m: number, wd: number, n: number) { const d = new Date(Date.UTC(y, m, 1)); const shift = (wd - d.getUTCDay() + 7) % 7; return new Date(Date.UTC(y, m, 1 + shift + (n - 1) * 7)).toISOString().slice(0, 10); }
function easter(y: number) { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1; return new Date(Date.UTC(y, mo - 1, da)).toISOString().slice(0, 10); }
export function holidays(y: number, zone: string | undefined, place = ''): Record<string, string> {
  if (!zone || zone === ZONE_DEFAULT || countryOf(zone) !== 'CA') return {};
  if (place !== 'CA-AB') return { [`${y}-01-01`]: 'New Year’s Day', [addDays(easter(y), -2)]: 'Good Friday', [`${y}-07-01`]: 'Canada Day', [nthWeekday(y, 8, 1, 1)]: 'Labour Day', [`${y}-12-25`]: 'Christmas Day' };
  const victoria = (() => { const d = new Date(Date.UTC(y, 4, 24)); d.setUTCDate(24 - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); })();
  return {
    [`${y}-01-01`]: 'New Year’s Day', [nthWeekday(y, 1, 1, 3)]: 'Family Day', [addDays(easter(y), -2)]: 'Good Friday', [victoria]: 'Victoria Day',
    [`${y}-07-01`]: 'Canada Day', [nthWeekday(y, 8, 1, 1)]: 'Labour Day', [nthWeekday(y, 9, 1, 2)]: 'Thanksgiving Day', [`${y}-11-11`]: 'Remembrance Day', [`${y}-12-25`]: 'Christmas Day',
  };
}
const holidayOn = (d: string, p: PaySettings) => holidays(Number(d.slice(0, 4)), p.zone, p.place ?? '')[d] ?? '';

// ---------------- drafting a day from the records ----------------
async function dayRecords(db: D1Database, tz: string, personId: string, date: string) {
  const next = addDays(date, 1);
  const bks = (await db.prepare(`SELECT b.id, b.start_at, b.end_at, b.job_id, b.unit_id, u.unit_no, j.number, c.name customer,
      (SELECT t.start_at || '|' || t.end_at FROM field_tickets t WHERE t.booking_id=b.id AND t.status<>'void' AND t.start_at<>'' AND t.end_at<>'' LIMIT 1) ticket
    FROM crew cr JOIN bookings b ON b.id=cr.booking_id JOIN units u ON u.id=b.unit_id LEFT JOIN jobs j ON j.id=b.job_id LEFT JOIN customers c ON c.id=j.customer_id
    WHERE cr.person_id=? AND b.start_at < ? AND b.end_at > ? ORDER BY b.start_at`).bind(personId, next + 'T00:00', date + 'T00:00').all<any>()).results;
  const jr = (await db.prepare(`SELECT booking_id, depart_at, arrived_at, left_at, closed_at FROM journeys WHERE person_id=? AND booking_id IN (${bks.map(() => '?').join(',') || "''"})`).bind(personId, ...bks.map(b => b.id)).all<any>().catch(() => ({ results: [] as any[] }))).results;
  const clip = (v: string) => v < date + 'T00:00' ? date + 'T00:00' : v > next + 'T00:00' ? next + 'T00:00' : v;
  const L = (iso: string) => iso ? utcToLocal(iso, tz) : '';
  return bks.map(b => {
    const [ts, te] = (b.ticket ?? '').split('|');
    const ws = clip(ts || b.start_at), we = clip(te || b.end_at);
    const j = jr.find(x => x.booking_id === b.id);
    const out = j ? hrs(L(j.depart_at), L(j.arrived_at) || ws) : 0, back = j?.closed_at && j?.left_at ? hrs(L(j.left_at), L(j.closed_at)) : 0;
    return { ...b, ws, we, work: hrs(ws, we), from_ticket: !!ts, travel: q(out + back), first: j ? L(j.depart_at) : '', last: j?.closed_at ? L(j.closed_at) : '' };
  });
}
/** Nothing booked that day, but they clocked in: the phone clock is the record (Rylee, 2026-12-16). One line with no job
 *  on it, flagged "Nothing booked that day" for the office, who can put it on the right job. */
async function clockOnly(t: Tenant, personId: string, date: string, p: PaySettings) {
  const rows = (await t.db.prepare(`SELECT action, at, note FROM observations WHERE kind='clock' AND person_id=? AND work_date=? AND action IN ('start','end') ORDER BY at`).bind(personId, date).all<any>().catch(() => ({ results: [] as any[] }))).results;
  const segs = segments(rows); if (!segs.length) return null;
  const L = (iso: string) => utcToLocal(iso, t.company.timezone).slice(0, 16);
  const worked = segs.filter(s => s.end).reduce((n, s) => n + hrs(L(s.start), L(s.end)), 0);
  const brk = worked > p.breakAfter ? p.breakMin : 0, hours = q(Math.max(0, worked - brk / 60)), open = !segs.at(-1)!.end;
  const said = rows.map(r => String(r.note ?? '')).find(n => n.startsWith('Said they are on')) ?? '';
  const start = L(segs[0].start), end = L(segs.at(-1)!.end || segs.at(-1)!.start);
  const line = { kind: 'work', job_id: null as any, booking_id: null as any, unit_id: null as any, hours, note: `Phone clock, nothing booked${said ? `. ${said}` : ''}${open ? '. Still on shift' : ''}`, sort: 0 };
  return { start_at: start, end_at: end, break_min: brk, hours, lines: [line], stop_h: q(stoppages(rows).reduce((n, x) => n + hrs(L(x.from), L(x.to)), 0)), booked: 0 };
}
/** What the records say this person's day was. */
export async function draftDay(t: Tenant, personId: string, date: string) {
  const p = paySettings(t); const recs = await dayRecords(t.db, t.company.timezone, personId, date);
  if (!recs.length) return clockOnly(t, personId, date, p);
  // Phone clock taps: each stretch from Start day to End day adds location time before its first job and after its last.
  // A day reactivated after End day has a stoppage between the stretches, and it is never paid (Rylee 2026-12-13).
  const taps = await dayTaps(t.db, personId, date).catch(() => [] as Tap[]);
  const L = (iso: string) => utcToLocal(iso, t.company.timezone);
  const segs = segments(taps).map(x => ({ s: L(x.start), e: x.end ? L(x.end) : '' }));
  const stops = stoppages(taps).map(x => [L(x.from), L(x.to)] as [string, string]);
  const stopH = (a: string, b: string) => stops.reduce((n, [x, y]) => n + overlapH(a, b, x, y), 0);
  const jobIv = recs.map(r => [r.first && r.first < r.ws ? r.first : r.ws, r.last && r.last > r.we ? r.last : r.we] as [string, string]);
  const yardIv: [string, string][] = [];
  for (const g of segs) {
    const inside = jobIv.filter(([a, z]) => a < (g.e || '9999') && z > g.s);
    if (!inside.length) { if (g.e) yardIv.push([g.s, g.e]); continue; }
    const first = inside.map(x => x[0]).sort()[0], last = inside.map(x => x[1]).sort()[inside.length - 1];
    if (g.s < first) yardIv.push([g.s, first]);
    if (g.e && g.e > last) yardIv.push([last, g.e]);
  }
  // Paid time is the union of work, travel and location periods, so a split day (night shift ending at 06:00, back at 13:00) isn't counted as one long shift.
  const iv = [...recs.flatMap(r => [[r.ws, r.we], ...(r.first && r.first < r.ws ? [[r.first, r.ws]] : []), ...(r.last && r.last > r.we ? [[r.we, r.last]] : [])] as [string, string][]), ...yardIv].sort((a, z) => a[0].localeCompare(z[0]));
  const start = iv[0][0], end = iv.map(x => x[1]).sort()[iv.length - 1];
  let span = 0, cs = '', ce = '';
  for (const [a, z] of iv) { if (!cs) { cs = a; ce = z; } else if (a <= ce) { if (z > ce) ce = z; } else { span += hrs(cs, ce) - stopH(cs, ce); cs = a; ce = z; } }
  if (cs) span += hrs(cs, ce) - stopH(cs, ce);
  span = Math.max(0, span);
  const brk = span > p.breakAfter ? p.breakMin : 0;
  const lines = recs.map((r, i) => ({ kind: 'work', job_id: r.job_id, booking_id: r.id, unit_id: r.unit_id, hours: q(Math.max(0, r.work - stopH(r.ws, r.we))), note: `${r.number ?? 'Booking'} · ${r.customer ?? ''} · ${r.unit_no}${r.from_ticket ? ' (times from the finished work)' : ''}`, sort: i }));
  const travel = q(recs.reduce((s, r) => s + r.travel, 0));
  // The unpaid break comes off the longest stretch of work, so the lines add up to the paid hours.
  if (brk) { const big = lines.reduce((a, l) => l.hours > a.hours ? l : a, lines[0]); big.hours = q(Math.max(0, big.hours - brk / 60)); }
  const yard = q(yardIv.reduce((n, [a, z]) => n + hrs(a, z) - stopH(a, z), 0));
  if (yard > 0) lines.push({ kind: 'shop', job_id: null as any, booking_id: null as any, unit_id: null as any, hours: yard, note: 'Location time from the phone clock (Start day / End day)', sort: 80 });
  if (travel > 0) lines.push({ kind: 'travel', job_id: recs[0].job_id, booking_id: null as any, unit_id: recs[0].unit_id, hours: travel, note: 'Location to site and back (trip check-ins)', sort: 90 });
  return { start_at: start, end_at: end, break_min: brk, hours: q(Math.max(0, span - brk / 60)), lines, stop_h: q(stops.reduce((n, [a, z]) => n + overlapH(start, end, a, z), 0)), booked: q(recs.reduce((s, r) => s + hrs(r.start_at < date + 'T00:00' ? date + 'T00:00' : r.start_at, r.end_at > addDays(date, 1) + 'T00:00' ? addDays(date, 1) + 'T00:00' : r.end_at), 0)) };
}
async function writeLines(db: D1Database, id: string, lines: any[]) {
  const st = [db.prepare('DELETE FROM timesheet_lines WHERE timesheet_id=?').bind(id), ...lines.slice(0, 20).map((l, i) => db.prepare('INSERT INTO timesheet_lines (id,timesheet_id,kind,job_id,booking_id,unit_id,hours,note,sort) VALUES (?,?,?,?,?,?,?,?,?)').bind(nid('tl'), id, KINDS.includes(l.kind) ? l.kind : 'work', l.job_id || null, l.booking_id || null, l.unit_id || null, q(Math.max(0, Number(l.hours) || 0)), words(l.note), i))];
  await db.batch(st);
}
/** Hours of a day's stoppages that fall between two local times. */
async function stopHours(t: Tenant, personId: string, date: string, start: string, end: string) {
  const L = (iso: string) => utcToLocal(iso, t.company.timezone);
  return stoppages(await dayTaps(t.db, personId, date).catch(() => [] as Tap[])).reduce((n, x) => n + overlapH(start, end, L(x.from), L(x.to)), 0);
}
/** The day's stoppages for the timesheet: when it stopped, when it was reactivated and by whom. */
async function stopList(t: Tenant, personId: string, date: string) {
  const L = (iso: string) => utcToLocal(iso, t.company.timezone);
  const list = stoppages(await dayTaps(t.db, personId, date).catch(() => [] as Tap[]));
  if (!list.length) return [];
  // Clock taps are only ever made by the person themselves (field.ts uses the signed-in person), so they reactivated it.
  const who = (await t.db.prepare('SELECT name FROM people WHERE id=?').bind(personId).first<any>())?.name ?? '';
  return list.map(x => ({ from: L(x.from), to: L(x.to), by: who }));
}
/** After a phone clock tap: rebuild that day's sheet if it's still an automatic draft, or make one. */
export async function redraftFromClock(t: Tenant, personId: string, date: string) {
  const s = await t.db.prepare('SELECT id, status, source FROM timesheets WHERE person_id=? AND work_date=?').bind(personId, date).first<any>();
  if (s && (s.status !== 'draft' || s.source !== 'auto')) return false;
  const d = await draftDay(t, personId, date); if (!d) return false;
  const now = nowIso();
  if (s) await t.db.prepare('UPDATE timesheets SET start_at=?, end_at=?, break_min=?, hours=?, updated_at=? WHERE id=?').bind(d.start_at, d.end_at, d.break_min, d.hours, now, s.id).run();
  const id = s?.id ?? nid('ts');
  if (!s) await t.db.prepare('INSERT INTO timesheets (id,person_id,work_date,status,start_at,end_at,break_min,hours,source,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(id, personId, date, 'draft', d.start_at, d.end_at, d.break_min, d.hours, 'auto', now, now).run();
  await writeLines(t.db, id, d.lines);
  return true;
}
/** Make an automatic draft for every person who worked on each day in the range (up to today) that has no sheet yet. */
export async function ensureDrafts(t: Tenant, from: string, to: string, personId?: string | null, sample = false) {
  const today = localToday(t.company.timezone); const last = to > today ? today : to; if (last < from) return 0;
  const rows = (await t.db.prepare(`SELECT DISTINCT cr.person_id, SUBSTR(b.start_at,1,10) d FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE b.kind='job' AND b.start_at >= ? AND b.start_at < ? ${personId ? 'AND cr.person_id=?' : ''}`).bind(from + 'T00:00', addDays(last, 1) + 'T00:00', ...(personId ? [personId] : [])).all<any>()).results;
  const have = new Set((await t.db.prepare(`SELECT person_id || '|' || work_date k FROM timesheets WHERE work_date >= ? AND work_date <= ?`).bind(from, last).all<any>()).results.map(r => r.k));
  const types = payTypesOf(await payRates(t.db));
  let n = 0;
  for (const r of rows) {
    if (have.has(`${r.person_id}|${r.d}`)) continue;
    if (types.get(r.person_id) === 'salary') continue;   // salaried people don't owe a timesheet
    const d = await draftDay(t, r.person_id, r.d); if (!d) continue;
    const id = nid('ts'), now = nowIso();
    await t.db.prepare('INSERT INTO timesheets (id,person_id,work_date,status,start_at,end_at,break_min,hours,source,sample,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(id, r.person_id, r.d, 'draft', d.start_at, d.end_at, d.break_min, d.hours, 'auto', sample ? 1 : 0, now, now).run();
    await writeLines(t.db, id, d.lines); have.add(`${r.person_id}|${r.d}`); n++;
  }
  return n;
}

// ---------------- checks and overtime ----------------
async function flagsFor(t: Tenant, s: any, booked: number | null, type: PayType = 'hourly') {
  const p = paySettings(t); const out: string[] = [];
  // Hours only decide pay for hourly people. Everyone else keeps just the long-day check, which is about fatigue.
  if (type !== 'hourly') { if (s.hours > t.settings.maxHours) out.push(`${q(s.hours)} h worked (company limit ${t.settings.maxHours} h)`); return out; }
  if (s.hours > t.settings.maxHours) out.push(`${q(s.hours)} h worked (company limit ${t.settings.maxHours} h)`);
  if (s.hours > p.breakAfter && !s.break_min) out.push(`No break recorded over ${p.breakAfter} h`);
  if (booked != null && booked > 0 && s.hours - booked > 1.5) out.push(`${q(s.hours - booked)} h more than the board and the finished work show`);
  if (booked === 0 && s.hours > 0 && !s.lines?.some((l: any) => ['shop', 'training'].includes(l.kind))) out.push('Nothing booked that day');
  const hol = holidayOn(s.work_date, p); if (hol && s.hours > 0) out.push(`Worked ${hol} (general holiday pay)`);
  return out;
}
/** Regular / overtime / holiday hours per person for a set of days: OT = max(daily over X, weekly over Y). */
export function payCalc(p: PaySettings, sheets: any[], periodStart: string, types?: Map<string, PayType>) {
  const byP = new Map<string, any[]>(); for (const s of sheets) { const a = byP.get(s.person_id) ?? []; a.push(s); byP.set(s.person_id, a); }
  const out = new Map<string, { total: number; regular: number; ot: number; double: number; holiday: number; loa: number; worked: number }>();
  for (const [pid, list] of byP) {
    let regular = 0, ot = 0, dbl = 0, holiday = 0, loa = 0, days = 0, total = 0;
    const weeks = new Map<number, any[]>(); for (const s of list) { const w = Math.floor(daysBetween(periodStart, s.work_date) / 7); weeks.set(w, [...(weeks.get(w) ?? []), s]); }
    for (const wk of weeks.values()) {
      const work = wk.filter(s => !holidayOn(s.work_date, p));
      holiday += wk.filter(s => holidayOn(s.work_date, p)).reduce((n, s) => n + s.hours, 0);
      const sum = work.reduce((n, s) => n + s.hours, 0);
      const daily = work.reduce((n, s) => n + Math.max(0, s.hours - p.otDaily), 0);
      const o = Math.max(daily, Math.max(0, sum - p.otWeekly));
      const twice = p.otDouble ? work.reduce((n, s) => n + Math.max(0, s.hours - p.otDouble!), 0) : 0;   // past 12 h a day in BC and California
      ot += o - twice; dbl += twice; regular += sum - o;
    }
    for (const s of list) { total += s.hours; if (s.loa) loa++; if (s.hours > 0) days++; }
    // Not hourly: no overtime or holiday premium, and a day counts as worked even with no hours written down.
    if (types && (types.get(pid) ?? 'hourly') !== 'hourly') { out.set(pid, { total: q(total), regular: q(total), ot: 0, double: 0, holiday: 0, loa, worked: list.length }); continue; }
    out.set(pid, { total: q(total), regular: q(regular), ot: q(ot), double: q(dbl), holiday: q(holiday), loa, worked: days });
  }
  return out;
}

async function periodData(t: Tenant, date: string, onlyPerson?: string | null) {
  const p = paySettings(t); const per = periodOf(p, date);
  await ensureDrafts(t, per.start, per.end, onlyPerson);
  const sheets = (await t.db.prepare(`SELECT s.* FROM timesheets s WHERE s.work_date >= ? AND s.work_date <= ? ${onlyPerson ? 'AND s.person_id=?' : ''} ORDER BY s.work_date`).bind(per.start, per.end, ...(onlyPerson ? [onlyPerson] : [])).all<any>()).results;
  const people = (await t.db.prepare(`SELECT id, name, position FROM people WHERE ${onlyPerson ? 'id=?' : "status<>'inactive' OR id IN (SELECT person_id FROM timesheets WHERE work_date>=? AND work_date<=?)"} ORDER BY name`).bind(...(onlyPerson ? [onlyPerson] : [per.start, per.end])).all<any>()).results;
  const booked = new Map((await t.db.prepare(`SELECT cr.person_id || '|' || SUBSTR(b.start_at,1,10) k, SUM((julianday(b.end_at)-julianday(b.start_at))*24) h FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE b.start_at >= ? AND b.start_at < ? GROUP BY 1`).bind(per.start + 'T00:00', addDays(per.end, 1) + 'T00:00').all<any>()).results.map(r => [r.k, Number(r.h) || 0]));
  const lines = sheets.length ? (await t.db.prepare(`SELECT timesheet_id, kind, hours FROM timesheet_lines WHERE timesheet_id IN (SELECT id FROM timesheets WHERE work_date >= ? AND work_date <= ?)`).bind(per.start, per.end).all<any>()).results : [];
  const allRates = await payRates(t.db); const types = payTypesOf(allRates);
  const calc = payCalc(p, sheets, per.start, types);
  const rates = can(t.role, 'payroll') ? allRates : null;
  const jobsBy = await jobsWorked(t.db, per.start, per.end);
  const rows = [];
  for (const pe of people) {
    const mine = sheets.filter(s => s.person_id === pe.id);
    const type = types.get(pe.id) ?? 'hourly';
    // People with no days still show when they work on jobs, or have a rate (they are on the payroll).
    if (!mine.length && onlyPerson == null && !allRates.get(pe.id)?.rate && !['operator', 'technician', 'helper', 'swamper', 'supervisor'].some(k => (pe.position ?? '').toLowerCase().includes(k))) continue;
    const days: Record<string, any> = {};
    for (const s of mine) { const ls = lines.filter(l => l.timesheet_id === s.id); const rec = ls.filter(l => ['work', 'travel'].includes(l.kind)).reduce((n, l) => n + Number(l.hours || 0), 0); days[s.work_date] = { id: s.id, hours: s.hours, status: s.status, loa: !!s.loa, flags: await flagsFor(t, { ...s, lines: ls }, rec || (booked.get(`${pe.id}|${s.work_date}`) ?? 0), type) }; }
    const c = calc.get(pe.id) ?? { total: 0, regular: 0, ot: 0, double: 0, holiday: 0, loa: 0, worked: 0 };
    const r = rates?.get(pe.id); const jobs = jobsBy.get(pe.id) ?? 0;
    const gross = grossFor(r, p, c, jobs);
    rows.push({ person_id: pe.id, name: pe.name, position: pe.position, pay_type: type, jobs, days, ...c, loa_amount: c.loa * p.loaRate, gross, rate: rates ? r?.rate ?? null : undefined, employee_no: rates ? r?.employee_no ?? '' : undefined, status: { draft: mine.filter(s => s.status === 'draft').length, submitted: mine.filter(s => s.status === 'submitted').length, approved: mine.filter(s => s.status === 'approved').length, exported: mine.filter(s => s.status === 'exported').length } });
  }
  const hol = Object.entries({ ...holidays(Number(per.start.slice(0, 4)), p.zone, p.place), ...holidays(Number(per.end.slice(0, 4)), p.zone, p.place) }).filter(([d]) => d >= per.start && d <= per.end).map(([date, name]) => ({ date, name }));
  return { period: per, prev: addDays(per.start, -1), next: addDays(per.end, 1), today: localToday(t.company.timezone), pay: p, holidays: hol, people: rows };
}

/** One calendar month of hours and pay per person, each next to the average of everyone else who worked it. */
async function monthPay(t: Tenant, ym: string, today: string) {
  const from = `${ym}-01`, to = (() => { const d = new Date(`${from}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); })();
  if (from > today) return [];
  // Days with clock taps but no sheet yet get their draft, as the timesheet screen does.
  await ensureDrafts(t, from, to < today ? to : today);
  const p = paySettings(t);
  const sheets = (await t.db.prepare('SELECT * FROM timesheets WHERE work_date >= ? AND work_date <= ? ORDER BY work_date').bind(from, to).all<any>()).results;
  const ids = [...new Set(sheets.map(s => s.person_id))];
  const ppl = ids.length ? (await t.db.prepare(`SELECT id, name, position FROM people WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY name`).bind(...ids).all<any>()).results : [];
  const rates = await payRates(t.db), types = payTypesOf(rates);
  const calc = payCalc(p, sheets, from, types), jobsBy = await jobsWorked(t.db, from, to);
  const mine = ppl.map(pe => {
    const cc = calc.get(pe.id) ?? { total: 0, regular: 0, ot: 0, double: 0, holiday: 0, loa: 0, worked: 0 };
    const r = rates.get(pe.id);
    // A salary is a twelfth of the year for a month; the other pay types count what was worked.
    const pay = r?.pay_type === 'salary' && r.rate ? roundTo(r.rate / 12) : grossFor(r, p, cc, jobsBy.get(pe.id) ?? 0);
    return { id: pe.id, name: pe.name, position: pe.position ?? '', month: ym, hours: cc.total, overtime: cc.ot + cc.double, days_worked: cc.worked, pay };
  }).filter(r => r.hours > 0 || r.days_worked > 0);
  const avg = (xs: number[]) => xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length * 100) / 100 : null;
  // The average is everyone else that month, with no names, and blank when fewer than 3 others worked (PIPA: no one
  // person can be worked out from it).
  return mine.map(r => {
    const others = mine.filter(o => o.id !== r.id), paid = others.filter(o => o.pay != null), enough = others.length >= 3;
    return { ...r, crew_avg_hours: enough ? avg(others.map(o => o.hours)) : null, crew_avg_pay: enough && paid.length >= 3 ? roundTo(avg(paid.map(o => o.pay as number))!) : null, crew_count: enough ? others.length : null };
  });
}

// ---------------- routes ----------------
export const timesheets = new Hono<Ctx>();
const approver = (t: Tenant) => can(t.role, 'time.approve');
async function sheetFor(t: Tenant, id: string) {
  const s = await t.db.prepare('SELECT s.*, p.name FROM timesheets s JOIN people p ON p.id=s.person_id WHERE s.id=?').bind(id).first<any>();
  if (!s) throw Object.assign(new Error('Timesheet not found'), { status: 404 });
  if (!approver(t) && s.person_id !== t.personId) throw Object.assign(new Error('You can only see your own timesheets.'), { status: 403 });
  return s;
}

timesheets.get('/period', async c => {
  const t = need(c, 'time.write'); const date = DAY.test(c.req.query('date') ?? '') ? c.req.query('date')! : localToday(t.company.timezone);
  const mine = !approver(t) || c.req.query('mine') === '1';
  if (mine && !t.personId) return c.json({ error: 'Your sign-in isn’t linked to an employee record yet. Ask the office to link it (Settings → Team).' }, 400);
  return c.json({ ...(await periodData(t, date, mine ? t.personId : null)), can_approve: approver(t), can_payroll: can(t.role, 'payroll'), mine });
});
/** Hours and pay for one calendar month, one row per person who worked it, each next to the average of everyone else
 *  who worked that month. Owners only (pay is private: PIPA). The average carries no names and is left blank when fewer
 *  than 3 others worked, so no one person can be worked out from it. Reads timesheets as they are (drafts are not made). */
timesheets.get('/month-pay', async c => {
  const t = need(c, 'payroll');
  if (t.role !== 'owner') throw Object.assign(new Error('Only an owner sees pay next to the average.'), { status: 403 });
  const today = localToday(t.company.timezone), q0 = c.req.query('month') ?? 'both';
  const lastYm = (() => { const d = new Date(`${today.slice(0, 7)}-15T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
  const months: [string, string][] = /^\d{4}-\d{2}$/.test(q0) ? [[q0, q0]] : q0 === 'this' ? [[today.slice(0, 7), 'this month']] : q0 === 'last' ? [[lastYm, 'last month']] : [[lastYm, 'last month'], [today.slice(0, 7), 'this month']];
  const people: any[] = [];
  for (const [ym, period] of months) people.push(...(await monthPay(t, ym, today)).map(r => ({ ...r, period })));
  return c.json({ months: months.map(m => m[0]), people });
});
timesheets.get('/day/:person/:date', async c => {
  const t = need(c, 'time.write'); const pid = c.req.param('person'), date = c.req.param('date');
  if (!DAY.test(date)) throw new Error('Bad date');
  if (!approver(t) && pid !== t.personId) throw Object.assign(new Error('You can only see your own timesheets.'), { status: 403 });
  await ensureDrafts(t, date, date, pid);
  let s = await t.db.prepare('SELECT s.*, p.name FROM timesheets s JOIN people p ON p.id=s.person_id WHERE s.person_id=? AND s.work_date=? ORDER BY s.created_at LIMIT 1').bind(pid, date).first<any>();
  const person = await t.db.prepare('SELECT id, name FROM people WHERE id=?').bind(pid).first<any>(); if (!person) throw new Error('Person not found');
  const draft = await draftDay(t, pid, date);
  const lines = s ? (await t.db.prepare(`SELECT l.*, j.number job_number, u.unit_no FROM timesheet_lines l LEFT JOIN jobs j ON j.id=l.job_id LEFT JOIN units u ON u.id=l.unit_id WHERE l.timesheet_id=? ORDER BY l.sort`).bind(s.id).all<any>()).results : [];
  const jobs = (await t.db.prepare(`SELECT DISTINCT j.id, j.number, c.name customer FROM jobs j JOIN customers c ON c.id=j.customer_id WHERE j.req_date >= ? AND j.req_date <= ? ORDER BY j.number`).bind(addDays(date, -3), addDays(date, 3)).all<any>()).results;
  const type = (await payRates(t.db)).get(pid)?.pay_type ?? 'hourly';
  if (s) s = { ...s, lines, flags: await flagsFor(t, { ...s, lines }, (draft ? draft.lines.reduce((n: number, l: any) => n + l.hours, 0) : 0), type) };
  return c.json({ sheet: s, person, date, pay_type: type, holiday: holidayOn(date, paySettings(t)), records: draft, stops: await stopList(t, pid, date), jobs, pay: paySettings(t), can_approve: approver(t), mine: pid === t.personId });
});
/** A day with nothing on the board (shop day, training): start a sheet by hand. */
timesheets.post('/new', async c => {
  const t = need(c, 'time.write'); const b = await c.req.json<any>();
  const pid = approver(t) ? str(b.person_id, 40) || t.personId : t.personId; if (!pid) throw new Error('Pick a person.');
  if (!DAY.test(b.date ?? '') || b.date > localToday(t.company.timezone)) throw new Error('Pick a day up to today.');
  const ex = await t.db.prepare('SELECT id FROM timesheets WHERE person_id=? AND work_date=?').bind(pid, b.date).first<any>(); if (ex) return c.json({ id: ex.id });
  const id = nid('ts'), now = nowIso();
  await t.db.prepare('INSERT INTO timesheets (id,person_id,work_date,status,start_at,end_at,break_min,hours,source,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(id, pid, b.date, 'draft', `${b.date}T07:00`, `${b.date}T15:30`, 30, 8, approver(t) ? 'office' : 'crew', now, now).run();
  await writeLines(t.db, id, [{ kind: 'shop', hours: 8, note: '' }]);
  return c.json({ id });
});
timesheets.put('/:id', async c => {
  const t = need(c, 'time.write'); const s = await sheetFor(t, c.req.param('id')); const b = await c.req.json<any>();
  if (s.status === 'exported') throw new Error('This day was already exported to payroll. Ask the office to fix it in payroll.');
  if (s.status === 'approved' && !approver(t)) throw new Error('This day is approved. Ask the office to send it back if it needs a change.');
  const start = LOCAL.test(b.start_at ?? '') ? b.start_at : s.start_at, end = LOCAL.test(b.end_at ?? '') ? b.end_at : s.end_at;
  if (start && end && end <= start) throw new Error('The end time is before the start time. For a night shift, set the end on the next day.');
  if (hrs(start, end) > 24) throw new Error('That’s more than 24 hours.');
  const brk = Math.max(0, Math.min(240, Math.round(Number(b.break_min ?? s.break_min) || 0)));
  // A stoppage (End day, then Start day again) inside the hours is never paid, whoever edits the sheet.
  const hours = q(Math.max(0, hrs(start, end) - brk / 60 - await stopHours(t, s.person_id, s.work_date, start, end)));
  await keepVersion(t.db, 'timesheets', s.id, 'edit', t.actor);
  await t.db.prepare('UPDATE timesheets SET start_at=?, end_at=?, break_min=?, hours=?, loa=?, notes=?, source=?, updated_at=? WHERE id=?').bind(start, end, brk, hours, b.loa === undefined ? s.loa : b.loa ? 1 : 0, words(b.notes ?? s.notes), s.person_id === t.personId ? 'crew' : 'office', nowIso(), s.id).run();
  if (Array.isArray(b.lines)) await writeLines(t.db, s.id, b.lines);
  if (b.submit && s.status === 'draft') await t.db.prepare(`UPDATE timesheets SET status='submitted', submitted_at=? WHERE id=?`).bind(nowIso(), s.id).run();
  return c.json({ ok: true, hours });
});
/** Re-draft a day from the records (after the board or the finished work changed). */
timesheets.post('/:id/redraft', async c => {
  const t = need(c, 'time.write'); const s = await sheetFor(t, c.req.param('id'));
  if (!['draft', 'submitted'].includes(s.status)) throw new Error('Only drafts and submitted days can be rebuilt.');
  const d = await draftDay(t, s.person_id, s.work_date); if (!d) throw new Error('Nothing on the board that day to rebuild from.');
  await t.db.prepare(`UPDATE timesheets SET start_at=?, end_at=?, break_min=?, hours=?, source='auto', updated_at=? WHERE id=?`).bind(d.start_at, d.end_at, d.break_min, d.hours, nowIso(), s.id).run();
  await writeLines(t.db, s.id, d.lines);
  return c.json({ ok: true });
});
timesheets.post('/submit', async c => {
  const t = need(c, 'time.write'); const b = await c.req.json<any>();
  const ids: string[] = (b.ids ?? []).slice(0, 100); let n = 0;
  for (const id of ids) { const s = await sheetFor(t, id); if (s.status !== 'draft') continue; await t.db.prepare(`UPDATE timesheets SET status='submitted', submitted_at=?, updated_at=? WHERE id=?`).bind(nowIso(), nowIso(), id).run(); n++; }
  return c.json({ submitted: n });
});
timesheets.post('/approve', async c => {
  const t = need(c, 'time.approve'); const b = await c.req.json<any>();
  const ids: string[] = (b.ids ?? []).slice(0, 500); let n = 0;
  for (const id of ids) { const r = await t.db.prepare(`UPDATE timesheets SET status='approved', approved_by=?, approved_at=?, updated_at=? WHERE id=? AND status IN ('draft','submitted')`).bind(t.actor, nowIso(), nowIso(), id).run(); n += (r as any).meta?.changes ?? 1; }
  return c.json({ approved: n });
});
timesheets.post('/:id/reject', async c => {
  const t = need(c, 'time.approve'); const s = await sheetFor(t, c.req.param('id')); const b = await c.req.json<any>();
  if (s.status === 'exported') throw new Error('Already exported to payroll.');
  await t.db.prepare(`UPDATE timesheets SET status='draft', approved_by='', approved_at='', notes=?, updated_at=? WHERE id=?`).bind(str(`${s.notes ? s.notes + '\n' : ''}Sent back by ${t.actor}: ${words(b.note)}`, 900), nowIso(), s.id).run();
  return c.json({ ok: true });
});

// ---------------- payroll ----------------
/** Payroll for people paid by the hour waits until the overtime rule is known: a guess is a wrong pay cheque. */
const needsRule = (d: { pay: PaySettings; people: any[] }) => { if (!d.pay.otSet && d.people.some(r => r.pay_type === 'hourly' && r.total > 0)) throw Object.assign(new Error(NO_RULE), { status: 409 }); };
const csvCell = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
timesheets.get('/export.csv', async c => {
  const t = need(c, 'payroll'); const d = await periodData(t, DAY.test(c.req.query('start') ?? '') ? c.req.query('start')! : localToday(t.company.timezone));
  const format = c.req.query('format') === 'daily' ? 'daily' : 'summary'; const p = d.pay; let rows: unknown[][];
  if (format === 'summary') {
    needsRule(d);
    rows = [['Employee number', 'Employee', 'Period start', 'Period end', 'Days worked', 'Regular hours', `Overtime hours (${p.otRate}x)`, ...(p.otDouble ? ['Double time hours'] : []), 'General holiday hours worked', 'LOA days', 'LOA amount', 'Total hours', 'Pay type', 'Rate', 'Rate is per', 'Jobs worked', 'Gross estimate', 'Unapproved days']];
    const per: Record<PayType, string> = { hourly: 'hour', salary: 'year', day: 'day worked', job: 'job' };
    for (const r of d.people) if (r.total > 0 || r.worked > 0 || (r.pay_type === 'salary' && r.gross != null)) rows.push([r.employee_no, r.name, d.period.start, d.period.end, r.worked, r.regular, r.ot, ...(p.otDouble ? [r.double] : []), r.holiday, r.loa, fixed(r.loa_amount), r.total, PAY_TYPE_LABEL[r.pay_type as PayType], r.rate ?? '', per[r.pay_type as PayType], r.pay_type === 'job' ? r.jobs : '', r.gross == null ? '' : fixed(r.gross), r.status.draft + r.status.submitted]);
  } else {
    const lines = (await t.db.prepare(`SELECT s.work_date, s.start_at, s.end_at, s.break_min, s.hours sheet_hours, s.loa, s.status, p.name, l.kind, l.hours, j.number, c.name customer, u.unit_no FROM timesheets s JOIN people p ON p.id=s.person_id LEFT JOIN timesheet_lines l ON l.timesheet_id=s.id LEFT JOIN jobs j ON j.id=l.job_id LEFT JOIN customers c ON c.id=j.customer_id LEFT JOIN units u ON u.id=l.unit_id WHERE s.work_date >= ? AND s.work_date <= ? ORDER BY p.name, s.work_date, l.sort`).bind(d.period.start, d.period.end).all<any>()).results;
    rows = [['Employee', 'Date', 'Start', 'End', 'Unpaid break (min)', 'Paid hours (day)', 'LOA', 'Status', 'Type', 'Hours', 'Job', 'Customer', 'Unit']];
    for (const l of lines) rows.push([l.name, l.work_date, l.start_at.slice(11), l.end_at.slice(11), l.break_min, l.sheet_hours, l.loa ? 'yes' : '', l.status, KIND_LABEL[l.kind] ?? '', l.hours ?? '', l.number ?? '', l.customer ?? '', l.unit_no ?? '']);
  }
  return new Response(rows.map(r => r.map(csvCell).join(',')).join('\r\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="payroll-${d.period.start}-${format}.csv"` } });
});
/** Close a pay period: approved days become exported (locked) and the run is recorded. */
timesheets.post('/lock', async c => {
  const t = need(c, 'payroll'); const b = await c.req.json<any>();
  const d = await periodData(t, DAY.test(b.start ?? '') ? b.start : localToday(t.company.timezone));
  if (d.period.end >= d.today) throw new Error('This pay period isn’t over yet.');
  needsRule(d);
  const open = d.people.reduce((n, r) => n + r.status.draft + r.status.submitted, 0);
  if (open && !b.force) throw Object.assign(new Error(`${open} day${open > 1 ? 's are' : ' is'} not approved yet. Approve or fix them first.`), { status: 409 });
  const id = nid('px');
  const totals = d.people.reduce((a, r) => ({ hours: a.hours + r.total, regular: a.regular + r.regular, ot: a.ot + r.ot + (r.double ?? 0), holiday: a.holiday + r.holiday, loa: a.loa + r.loa, gross: a.gross + (r.gross ?? 0) }), { hours: 0, regular: 0, ot: 0, holiday: 0, loa: 0, gross: 0 });
  await t.db.batch([
    t.db.prepare('INSERT INTO pay_exports (id,period_start,period_end,people,totals,created_by,created_at) VALUES (?,?,?,?,?,?,?)').bind(id, d.period.start, d.period.end, d.people.filter(r => r.total > 0 || r.gross).length, JSON.stringify(totals), t.actor, nowIso()),
    t.db.prepare(`UPDATE timesheets SET status='exported', exported_at=?, export_id=? WHERE work_date >= ? AND work_date <= ? AND status='approved'`).bind(nowIso(), id, d.period.start, d.period.end),
  ]);
  await logEvent(t.db, { kind: 'payroll', actor: t.actor, title: `Payroll exported for ${d.period.start} to ${d.period.end}`, body: `${q(totals.hours)} h · ${q(totals.ot)} h overtime · ${totals.loa} LOA days`, links: [] });
  return c.json({ id, totals });
});
timesheets.get('/exports', async c => { const t = need(c, 'payroll'); return c.json({ exports: (await t.db.prepare('SELECT * FROM pay_exports ORDER BY period_start DESC LIMIT 26').all<any>()).results.map(r => ({ ...r, totals: JSON.parse(r.totals || '{}') })) }); });
timesheets.get('/rates', async c => {
  const t = need(c, 'payroll');
  const rows = (await t.db.prepare(`SELECT p.id person_id, p.name, p.position, r.rate, COALESCE(r.employee_no,'') employee_no, COALESCE(r.pay_type,'hourly') pay_type FROM people p LEFT JOIN pay_rates r ON r.person_id=p.id WHERE p.status<>'inactive' ORDER BY p.name`).all<any>()).results;
  return c.json({ rates: rows });
});
timesheets.put('/rates/:person', async c => {
  const t = need(c, 'payroll'); const b = await c.req.json<any>(); const pid = c.req.param('person');
  const type = payType(b.pay_type); const max = { hourly: 500, salary: 1_000_000, day: 5000, job: 20000 }[type];
  const rate = b.rate === '' || b.rate == null ? null : Number(b.rate); if (rate != null && (!Number.isFinite(rate) || rate < 0 || rate > max)) throw new Error(type === 'salary' ? 'Enter the salary for a full year.' : 'Rate looks wrong.');
  if (!(await t.db.prepare('SELECT id FROM people WHERE id=?').bind(pid).first<any>())) throw Object.assign(new Error('Person not found'), { status: 404 });
  await t.db.batch([t.db.prepare('DELETE FROM pay_rates WHERE person_id=?').bind(pid), t.db.prepare('INSERT INTO pay_rates (person_id,rate,employee_no,pay_type,updated_at) VALUES (?,?,?,?,?)').bind(pid, rate, str(b.employee_no, 30), type, nowIso())]);
  return c.json({ ok: true, pay_type: type });
});
timesheets.patch('/settings', async c => {
  const t = need(c, 'payroll'); const b = await c.req.json<any>(); const cur = paySettings(t);
  // Picking a province or state brings its own numbers; numbers typed with it, or later, win. With neither, nothing about overtime is saved.
  const rule = b.place === undefined ? null : OVERTIME[words(b.place)]; if (b.place && !rule) throw new Error('Pick a province or state from the list.');
  const place = b.place === undefined ? cur.place ?? '' : rule ? words(b.place) : '', typedNow = b.otDaily !== undefined || b.otWeekly !== undefined;
  const base = rule ? { otDaily: rule.daily, otWeekly: rule.weekly } : { otDaily: cur.otDaily, otWeekly: cur.otSet ? cur.otWeekly : 0 };
  const ot = { otDaily: Number(b.otDaily ?? base.otDaily), otWeekly: Number(b.otWeekly ?? base.otWeekly) }, known = typedNow || !!rule || !!cur.otSet;
  const rest = {
    period: b.period === 'weekly' ? 'weekly' : b.period === 'biweekly' ? 'biweekly' : cur.period,
    anchor: DAY.test(b.anchor ?? '') ? b.anchor : cur.anchor, otRate: Number(b.otRate ?? cur.otRate),
    loaRate: Number(b.loaRate ?? cur.loaRate), breakAfter: Number(b.breakAfter ?? cur.breakAfter), breakMin: Number(b.breakMin ?? cur.breakMin),
  };
  if (known && !(ot.otDaily > 0 && ot.otDaily <= 24 && ot.otWeekly > 0 && ot.otWeekly <= 168) || !(rest.otRate >= 1 && rest.loaRate >= 0 && rest.breakMin >= 0)) throw new Error('Those numbers don’t look right.');
  const next = { ...rest, place, ...(known ? ot : {}) };
  const row = await c.env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first<any>();
  let s: any = {}; try { s = JSON.parse(row?.settings || '{}'); } catch { /* */ }
  await c.env.DB.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify({ ...s, pay: next }), t.company.id).run();
  return c.json({ pay: payOf({ ...s, pay: next }, t.company.timezone) });
});
/** Labour cost per job from approved hours × pay rates (owner/office). Feeds job profit. */
timesheets.get('/job-costs', async c => {
  const t = need(c, 'payroll'); const today = localToday(t.company.timezone);
  const from = DAY.test(c.req.query('from') ?? '') ? c.req.query('from')! : addDays(today, -30), to = DAY.test(c.req.query('to') ?? '') ? c.req.query('to')! : today;
  const p = paySettings(t); const rates = await payRates(t.db);
  const lines = (await t.db.prepare(`SELECT j.id job_id, j.number, c.name customer, s.person_id, SUM(l.hours) hours
    FROM timesheet_lines l JOIN timesheets s ON s.id=l.timesheet_id JOIN jobs j ON j.id=l.job_id JOIN customers c ON c.id=j.customer_id
    WHERE s.work_date >= ? AND s.work_date <= ? GROUP BY j.id, j.number, c.name, s.person_id`).bind(from, to).all<any>()).results;
  const by = new Map<string, any>();
  for (const l of lines) {
    const j = by.get(l.job_id) ?? { job_id: l.job_id, number: l.number, customer: l.customer, hours: 0, cost: 0, unpriced: 0 }; by.set(l.job_id, j);
    const hours = Number(l.hours) || 0, r = rates.get(l.person_id), per = hourlyCost(r, p);
    j.hours += hours;
    if (r?.rate && r.pay_type === 'job') j.cost += r.rate;   // paid per job: the job carries the whole amount once
    else if (per != null) j.cost += hours * per; else j.unpriced += hours;
  }
  const rows = [...by.values()].sort((a, b) => b.cost - a.cost);
  return c.json({ from, to, note: 'Straight-time labour: hourly rates, salaries spread over 2,080 hours a year, day rates over a standard day, and per-job pay once per job. Overtime premium not included.', jobs: rows.map(r => ({ ...r, hours: q(Number(r.hours) || 0), cost: Math.round(Number(r.cost) || 0), unpriced: q(Number(r.unpriced) || 0) })) });
});

/** For Home: days waiting on approval, and who hasn't submitted as the period closes. */
export async function timeFacts(t: Tenant) {
  if (!can(t.role, 'time.approve')) return null;
  const p = paySettings(t); const today = localToday(t.company.timezone); const per = periodOf(p, today);
  const prevPer = periodOf(p, addDays(per.start, -1));
  const [waiting, prevOpen] = await Promise.all([
    t.db.prepare(`SELECT COUNT(*) n FROM timesheets WHERE status='submitted'`).first<{ n: number }>(),
    t.db.prepare(`SELECT COUNT(*) n, COUNT(DISTINCT person_id) people FROM timesheets WHERE work_date >= ? AND work_date <= ? AND status IN ('draft','submitted')`).bind(prevPer.start, prevPer.end).first<any>(),
  ]);
  const exported = await t.db.prepare('SELECT id FROM pay_exports WHERE period_start=?').bind(prevPer.start).first<any>();
  return { period: per, daysLeft: daysBetween(today, per.end), waiting: waiting?.n ?? 0, lastPeriod: { ...prevPer, open: prevOpen?.n ?? 0, people: prevOpen?.people ?? 0, exported: !!exported } };
}

// ---------------- demo ----------------
export async function seedSampleTime(t: Tenant, env: Env) {
  const db = t.db;
  if (((await db.prepare('SELECT COUNT(*) n FROM timesheets WHERE sample=1').first<{ n: number }>())?.n ?? 0) > 0) return;
  const p = paySettings(t); const today = localToday(t.company.timezone);
  const cur = periodOf(p, today), prev = periodOf(p, addDays(cur.start, -1)), prev2 = periodOf(p, addDays(prev.start, -1));
  await ensureDrafts(t, prev2.start, today, null, true);
  const now = nowIso();
  const people = (await db.prepare(`SELECT id, name, position FROM people WHERE status<>'inactive' ORDER BY name`).all<any>()).results;
  const st: D1PreparedStatement[] = [];
  // Mostly hourly staff, with a salaried supervisor and day-rate picker operators so every pay type shows.
  people.forEach((pe, i) => { const pos = String(pe.position ?? ''); const [type, rate] = /upervisor/.test(pos) ? ['salary', 92000] : /^Picker/.test(pos) ? ['day', 520] : ['hourly', [32, 36, 29, 41, 34, 38, 30, 44][i % 8]];
    st.push(db.prepare('INSERT INTO pay_rates (person_id,rate,employee_no,pay_type,sample,updated_at) VALUES (?,?,?,?,1,?)').bind(pe.id, rate, `E${1040 + i}`, type, now)); });
  const exportId = 'px-sample';
  st.push(db.prepare(`UPDATE timesheets SET status='exported', approved_by='Office', approved_at=?, exported_at=?, export_id=?, submitted_at=? WHERE sample=1 AND work_date >= ? AND work_date <= ?`).bind(addDays(prev2.end, 1) + 'T17:00:00Z', addDays(prev2.end, 2) + 'T17:00:00Z', exportId, prev2.end + 'T23:00:00Z', prev2.start, prev2.end));
  const inPrev2 = await db.prepare('SELECT COUNT(DISTINCT person_id) n FROM timesheets WHERE sample=1 AND work_date >= ? AND work_date <= ?').bind(prev2.start, prev2.end).first<{ n: number }>();
  if (inPrev2?.n) st.push(db.prepare(`INSERT INTO pay_exports (id,period_start,period_end,people,totals,created_by,sample,created_at) VALUES (?,?,?,?,?,?,1,?)`).bind(exportId, prev2.start, prev2.end, inPrev2.n, '{}', 'Office', addDays(prev2.end, 2) + 'T17:00:00Z'));
  st.push(db.prepare(`UPDATE timesheets SET status='approved', approved_by='Office', approved_at=?, submitted_at=? WHERE sample=1 AND work_date >= ? AND work_date <= ?`).bind(addDays(prev.end, 1) + 'T17:00:00Z', prev.end + 'T23:00:00Z', prev.start, prev.end));
  st.push(db.prepare(`UPDATE timesheets SET status='submitted', submitted_at=work_date || 'T23:30:00Z' WHERE sample=1 AND work_date >= ? AND work_date < ?`).bind(cur.start, addDays(today, -1)));
  await db.batch(st);
  // A last-period day left unapproved (so closing the period has something to catch), LOA on remote jobs, one long day.
  const sheets = (await db.prepare(`SELECT id, person_id, work_date, hours, end_at FROM timesheets WHERE sample=1 ORDER BY work_date, person_id`).all<any>()).results;
  const up: D1PreparedStatement[] = [];
  sheets.forEach((s, i) => {
    if (i % 7 === 3) up.push(db.prepare('UPDATE timesheets SET loa=1 WHERE id=?').bind(s.id));
    if (i % 23 === 5 && s.work_date >= cur.start) up.push(db.prepare(`UPDATE timesheets SET hours=?, end_at=?, notes=?, source='crew' WHERE id=?`).bind(q(s.hours + 2), new Date(Date.parse(s.end_at + ':00Z') + 2 * 3600_000).toISOString().slice(0, 16), (isOilfield(t.settings) ? 'Waited 2 h at the gate for the operator’s permit.' : 'Waited 2 h for the plant to shut the line down so we could start.'), s.id));
  });
  const lastPrev = sheets.filter(s => s.work_date >= prev.start && s.work_date <= prev.end).pop();
  if (lastPrev) up.push(db.prepare(`UPDATE timesheets SET status='submitted', approved_by='', approved_at='' WHERE id=?`).bind(lastPrev.id));
  for (let i = 0; i < up.length; i += 100) await db.batch(up.slice(i, i + 100));
  // Demo company: a typical living-out allowance so LOA shows up in the export.
  if (t.settings.presentation && !(t.settings as any).pay?.loaRate) {
    const row = await env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first<any>();
    let s: any = {}; try { s = JSON.parse(row?.settings || '{}'); } catch { /* */ }
    await env.DB.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify({ ...s, pay: { ...p, loaRate: 150 } }), t.company.id).run();
  }
}
export async function clearSampleTime(db: D1Database) {
  await db.batch([
    db.prepare('DELETE FROM timesheet_lines WHERE timesheet_id IN (SELECT id FROM timesheets WHERE sample=1)'),
    db.prepare('DELETE FROM timesheets WHERE sample=1'), db.prepare('DELETE FROM pay_exports WHERE sample=1'), db.prepare('DELETE FROM pay_rates WHERE sample=1 OR person_id IN (SELECT id FROM people WHERE sample=1)'), // rates written before the sample column existed
  ]);
}
