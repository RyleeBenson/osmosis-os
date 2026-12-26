// Payroll checks (private SSI demo, 2026-12-08): what the office looks at before a pay period goes to payroll.
//   - Paid vs billed: a person's paid hours against the hours billed for them on work orders that day.
//   - Missing timesheets: on the board or the project roster that day (not resting, not booked off), no timesheet.
//   - Duplicates: two timesheets for the same person and day.
//   - Overlaps: two shifts that overlap in time (a night shift running into the next day's start).
//   - Near overtime: hourly people close to or past the weekly overtime line this week.
// Read only; nothing here changes a timesheet. Owner and office (time.approve).
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need, type Tenant } from './tenant';
import { localToday } from './sample';
import { addDays, daysBetween } from './finance';
import { paySettings, periodOf, payRates } from './timesheets';
import { assignments } from './roster';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const paychecks = new Hono<Ctx>();
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const q = (n: number) => Math.round(n * 100) / 100;
const span = (a: string, b: string) => a && b ? Math.max(0, (Date.parse(b + ':00Z') - Date.parse(a + ':00Z')) / 3600_000) : 0;

export type PayCheck = { kind: 'paid_billed' | 'missing' | 'duplicate' | 'overlap' | 'overtime'; person_id: string; name: string; date: string; text: string; sheet_id?: string };

export async function payChecks(t: Tenant, date: string) {
  const pay = paySettings(t); const per = periodOf(pay, date); const today = localToday(t.company.timezone);
  const last = per.end < today ? per.end : addDays(today, -1);   // today's shift is still going
  const tol = Number((t.settings as any).payBillTolerance) > 0 ? Number((t.settings as any).payBillTolerance) : 1;
  const [people, sheets, tickets, rates] = await Promise.all([
    t.db.prepare('SELECT id, name FROM people').all<any>().then(r => new Map(r.results.map((x: any) => [x.id, x.name as string]))),
    t.db.prepare('SELECT id, person_id, work_date, start_at, end_at, hours, break_min, status FROM timesheets WHERE work_date>=? AND work_date<=? ORDER BY person_id, start_at').bind(addDays(per.start, -1), per.end).all<any>().then(r => r.results),
    t.db.prepare(`SELECT id, number, work_date, start_at, end_at, crew FROM field_tickets WHERE work_date>=? AND work_date<=? AND status<>'void'`).bind(per.start, last).all<any>().then(r => r.results),
    payRates(t.db),
  ]);
  const nm = (id: string) => people.get(id) ?? 'Someone';
  const out: PayCheck[] = [];
  const byPD = new Map<string, any[]>();
  for (const s of sheets) { const k = `${s.person_id}|${s.work_date}`; byPD.set(k, [...(byPD.get(k) ?? []), s]); }

  // Duplicates and overlaps.
  for (const [k, list] of byPD) {
    const [pid, d] = k.split('|'); if (d < per.start) continue;
    if (list.length > 1) out.push({ kind: 'duplicate', person_id: pid, name: nm(pid), date: d, text: `${list.length} timesheets for the same day (${list.map(s => `${q(s.hours)} h`).join(', ')})`, sheet_id: list[1].id });
  }
  const byP = new Map<string, any[]>(); for (const s of sheets) byP.set(s.person_id, [...(byP.get(s.person_id) ?? []), s]);
  for (const [pid, list] of byP) {
    const ss = list.filter(s => s.start_at && s.end_at).sort((a, b) => a.start_at.localeCompare(b.start_at));
    for (let i = 1; i < ss.length; i++) {
      const a = ss[i - 1], b = ss[i];
      if (a.work_date === b.work_date) continue;   // same day is already a duplicate
      if (b.start_at < a.end_at && b.work_date >= per.start) out.push({ kind: 'overlap', person_id: pid, name: nm(pid), date: b.work_date, text: `Shift starts ${b.start_at.slice(11)} before the ${a.work_date.slice(5)} shift ends at ${a.end_at.slice(11)} (${a.end_at.slice(0, 10) > a.work_date ? 'next day' : 'same day'})`, sheet_id: b.id });
    }
  }

  // Paid vs billed: hours billed for a person are the span of each work order they are on that day.
  const billed = new Map<string, { h: number; tickets: string[] }>();
  for (const tk of tickets) {
    const h = span(tk.start_at, tk.end_at); if (!h) continue;
    let crew: any[] = []; try { crew = JSON.parse(tk.crew || '[]'); } catch { /* none */ }
    for (const c of crew) { if (!c?.person_id) continue; const k = `${c.person_id}|${tk.work_date}`; const b = billed.get(k) ?? { h: 0, tickets: [] }; b.h += h; b.tickets.push(tk.number); billed.set(k, b); }
  }
  for (const [k, b] of billed) {
    const [pid, d] = k.split('|'); if (!byPD.has(k)) continue;   // no timesheet at all: listed under missing
    const paid = byPD.get(k)!.reduce((n, s) => n + (Number(s.hours) || 0), 0);
    // A work order bills time on site; the timesheet pays it less the unpaid break. Compare like with like.
    const onSite = paid + byPD.get(k)!.reduce((n, s) => n + (Number(s.break_min) || 0) / 60, 0);
    const diff = q(onSite - b.h);
    if (Math.abs(diff) > tol) out.push({ kind: 'paid_billed', person_id: pid, name: nm(pid), date: d, text: diff > 0 ? `Paid ${q(paid)} h ${onSite !== paid ? ` (${q(onSite)} h with break)` : ''}, billed ${q(b.h)} h on ${b.tickets.join(', ')}: ${diff} h paid and not billed` : `Billed ${q(b.h)} h on ${b.tickets.join(', ')}, paid ${q(paid)} h ${onSite !== paid ? ` (${q(onSite)} h with break)` : ''}: ${-diff} h billed and not paid`, sheet_id: byPD.get(k)![0].id });
  }

  // Missing timesheets: working that day on the board or the project roster, or on a work order, and no sheet.
  if (last >= per.start) {
    const { by, offDays } = await assignments(t, per.start, last);
    const seen = new Set<string>();
    for (const [pid, days] of by) for (const [d, list] of days) {
      if (!list.some(a => a.state !== 'rest') || offDays.get(pid)?.has(d)) continue;
      const k = `${pid}|${d}`; if (byPD.has(k) || seen.has(k)) continue; seen.add(k);
      if ((rates.get(pid)?.pay_type ?? 'hourly') === 'salary') continue;   // salaried people need no timesheet
      out.push({ kind: 'missing', person_id: pid, name: nm(pid), date: d, text: `On ${[...new Set(list.filter(a => a.state !== 'rest').map(a => a.label))].join(', ')} (${list[0].shift} shift), no timesheet` });
    }
    for (const [k, b] of billed) if (!byPD.has(k) && !seen.has(k)) { seen.add(k); const [pid, d] = k.split('|'); out.push({ kind: 'missing', person_id: pid, name: nm(pid), date: d, text: `On work order ${b.tickets.join(', ')} (${q(b.h)} h billed), no timesheet` }); }
  }

  // Near overtime this week: hourly people within 4 h of the weekly line, or past it.
  const wk0 = addDays(per.start, Math.floor(daysBetween(per.start, today < per.end ? today : per.end) / 7) * 7);
  const weekHours = new Map<string, number>();
  for (const s of sheets) if (s.work_date >= wk0 && s.work_date <= addDays(wk0, 6)) weekHours.set(s.person_id, (weekHours.get(s.person_id) ?? 0) + (Number(s.hours) || 0));
  for (const [pid, h] of weekHours) {
    if (!pay.otSet) break;   // nobody has said where overtime starts
    if ((rates.get(pid)?.pay_type ?? 'hourly') !== 'hourly') continue;
    if (h >= pay.otWeekly) out.push({ kind: 'overtime', person_id: pid, name: nm(pid), date: wk0, text: `${q(h)} h in the week of ${wk0.slice(5)}: ${q(h - pay.otWeekly)} h past the ${pay.otWeekly} h weekly line` });
    else if (h >= pay.otWeekly - 4) out.push({ kind: 'overtime', person_id: pid, name: nm(pid), date: wk0, text: `${q(h)} h in the week of ${wk0.slice(5)}: ${q(pay.otWeekly - h)} h before weekly overtime` });
  }
  const order = { missing: 0, paid_billed: 1, duplicate: 2, overlap: 3, overtime: 4 } as const;
  out.sort((a, b) => order[a.kind] - order[b.kind] || a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  const counts = { missing: 0, paid_billed: 0, duplicate: 0, overlap: 0, overtime: 0 } as Record<PayCheck['kind'], number>;
  for (const c of out) counts[c.kind]++;
  return { period: per, checked_to: last, week_start: wk0, tolerance: tol, counts, checks: out };
}

paychecks.get('/', async c => {
  const t = need(c, 'time.approve');
  const date = DAY.test(c.req.query('date') ?? '') ? c.req.query('date')! : localToday(t.company.timezone);
  const r = await payChecks(t, date);
  return c.json({ ...r, checks: r.checks.slice(0, 600), more: Math.max(0, r.checks.length - 600) });
});
