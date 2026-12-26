// Rostering at scale (large-project companies, private SSI demo 2026-12-08). One engine answers "who is where, on
// which shift, for the next weeks" from the records already in the app: people assigned to projects directly
// (project_crew, with rotations and mob/demob days) and teams on board bookings (staff + bookings, by job and project).
// It flags what a planner must see before the day comes:
//   double   the same person on two projects (or two jobs, or both shifts) the same day
//   off      rostered on a day they booked off
//   run      more consecutive working days than the company's warning (default 21, a common camp hitch)
//   rest     past the rest rule where the company works. The only one known here is Alberta's: after 24 consecutive
//            work days, 4 consecutive days off (https://www.alberta.ca/hours-work-rest, checked 2026-12-08). A permit
//            can vary it, so a planner may go past it with a written reason; the roster still shows it. A company
//            anywhere else gets only the long-run warning, at the number of days it picks.
//   flip     night shift then day shift the next day with no rest day between
// Nothing here assigns anyone. People pick; the server refuses double-bookings and time off (projects.ts, rules.ts).
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need, type Tenant } from './tenant';
import { localToday } from './sample';
import { addDays, daysBetween } from './finance';
import { payOf } from './timesheets';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const roster = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const REST_RULES: Record<string, number> = { 'CA-AB': 24 };   // work days in a row before 4 days off in a row are due
const LONGEST = 24, LOOKBACK = LONGEST + 1;
/** Work days in a row the law where this company is allows before a rest is due, or 0 when no such rule is known. */
export const restRuleOf = (t: Tenant) => REST_RULES[payOf(t.settings, t.company.timezone).place ?? ''] ?? 0;
export const warnRunOf = (t: Tenant) => { const n = Number((t.settings as any).rosterWarnRun); return n >= 5 && n <= LONGEST ? Math.floor(n) : 21; };

export type State = 'on' | 'rest' | 'mob' | 'demob';
/** What a project_crew row means for one day: working, resting on rotation, travelling in or out, or nothing. */
export function workState(r: { start_date: string; end_date: string; rot_on?: number; rot_off?: number; rot_start?: string; mob_days?: number; demob_days?: number }, day: string): State | null {
  if (day < r.start_date || day > r.end_date) return null;
  if (daysBetween(r.start_date, day) < (r.mob_days || 0)) return 'mob';
  if (daysBetween(day, r.end_date) < (r.demob_days || 0)) return 'demob';
  const on = r.rot_on || 0, off = r.rot_off || 0;
  if (on > 0 && off > 0) { const cyc = on + off; const i = ((daysBetween(r.rot_start || r.start_date, day) % cyc) + cyc) % cyc; if (i >= on) return 'rest'; }
  return 'on';
}
/** Calendar days a board booking works. A night booking that ends in the early morning belongs to the day it started. */
export function bookingDays(start_at: string, end_at: string): string[] {
  const a = start_at.slice(0, 10); let b = end_at.slice(0, 10);
  if (b > a && Number(end_at.slice(11, 13)) <= 8) b = addDays(b, -1);
  const out: string[] = []; for (let d = a; d <= b && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}
export const bookingShift = (b: { shift?: string; start_at: string }) => b.shift === 'night' || b.shift === 'day' ? b.shift : Number(b.start_at.slice(11, 13)) >= 15 ? 'night' : 'day';

export type Assign = { key: string; project: string | null; label: string; shift: 'day' | 'night'; role: string; state: State; src: 'crew' | 'board'; row?: string };
export type PersonDays = Map<string, Assign[]>;

/** Every assignment for every person (or the ones named) from `from` to `to`, by day. */
export async function assignments(t: Tenant, from: string, to: string, personIds?: string[]) {
  const pf = personIds?.length ? ` AND pc.person_id IN (${personIds.map(() => '?').join(',')})` : '';
  const bf = personIds?.length ? ` AND cr.person_id IN (${personIds.map(() => '?').join(',')})` : '';
  const [crew, board, off] = await Promise.all([
    t.db.prepare(`SELECT pc.*, pr.number, pr.name pname FROM project_crew pc JOIN projects pr ON pr.id=pc.project_id WHERE pr.status<>'closed' AND pc.start_date<=? AND pc.end_date>=?${pf}`).bind(to, from, ...(personIds ?? [])).all<any>().then(r => r.results),
    t.db.prepare(`SELECT cr.person_id, cr.role, b.id, b.start_at, b.end_at, b.shift, j.id job_id, j.number jnum, j.project_id, pr.number pnum FROM crew cr JOIN bookings b ON b.id=cr.booking_id JOIN jobs j ON j.id=b.job_id LEFT JOIN projects pr ON pr.id=j.project_id
      WHERE b.kind='job' AND b.start_at < ? AND b.end_at > ?${bf}`).bind(addDays(to, 1) + 'T00:00', from + 'T00:00', ...(personIds ?? [])).all<any>().then(r => r.results),
    t.db.prepare(`SELECT person_id, start_date, end_date, reason FROM time_off WHERE start_date<=? AND end_date>=?${personIds?.length ? ` AND person_id IN (${personIds.map(() => '?').join(',')})` : ''}`).bind(to, from, ...(personIds ?? [])).all<any>().then(r => r.results),
  ]);
  const by = new Map<string, PersonDays>();
  const put = (pid: string, d: string, a: Assign) => {
    if (d < from || d > to) return;
    let m = by.get(pid); if (!m) { m = new Map(); by.set(pid, m); }
    const list = m.get(d) ?? []; m.set(d, list);
    const same = list.find(x => x.key === a.key && x.shift === a.shift);
    if (same) { if (same.state !== 'on' && a.state === 'on') Object.assign(same, { state: 'on' }); return; }
    list.push(a);
  };
  for (const r of crew) for (let d = r.start_date < from ? from : r.start_date; d <= r.end_date && d <= to; d = addDays(d, 1)) {
    const s = workState(r, d); if (s) put(r.person_id, d, { key: r.project_id, project: r.project_id, label: r.number, shift: r.shift === 'night' ? 'night' : 'day', role: r.role, state: s, src: 'crew', row: r.id });
  }
  for (const b of board) for (const d of bookingDays(b.start_at, b.end_at)) {
    put(b.person_id, d, { key: b.project_id ?? `job:${b.job_id}`, project: b.project_id ?? null, label: b.pnum ?? b.jnum, shift: bookingShift(b), role: b.role, state: 'on', src: 'board' });
  }
  const offDays = new Map<string, Set<string>>();
  for (const o of off) { const s = offDays.get(o.person_id) ?? new Set<string>(); offDays.set(o.person_id, s); for (let d = o.start_date < from ? from : o.start_date; d <= o.end_date && d <= to; d = addDays(d, 1)) s.add(d); }
  return { by, offDays };
}

const works = (list: Assign[] | undefined) => !!list?.some(a => a.state !== 'rest');
export type DayFlag = 'double' | 'off' | 'run' | 'rest' | 'flip';
/** Flags for one person over the days asked, using the lookback days for the run of consecutive work days. */
export function flagsFor(days: PersonDays | undefined, off: Set<string> | undefined, lookFrom: string, from: string, to: string, warnRun: number, restRule: number) {
  const out = new Map<string, DayFlag[]>(); let run = 0; let longest = 0;
  for (let d = lookFrom; d <= to; d = addDays(d, 1)) {
    const list = days?.get(d); const w = works(list);
    run = w ? run + 1 : 0; if (d >= from) longest = Math.max(longest, run);
    if (d < from) continue;
    const f: DayFlag[] = [];
    if (list) {
      const live = list.filter(a => a.state !== 'rest');
      const keys = new Set(live.map(a => a.key)), shifts = new Set(live.filter(a => a.state === 'on').map(a => a.shift));
      if (keys.size > 1 || shifts.size > 1) f.push('double');
      if (w && off?.has(d)) f.push('off');
      if (restRule && run > restRule) f.push('rest'); else if (run > warnRun) f.push('run');
      const prev = days?.get(addDays(d, -1));
      if (live.some(a => a.state === 'on' && a.shift === 'day') && prev?.some(a => a.state === 'on' && a.shift === 'night')) f.push('flip');
    }
    if (f.length) out.set(d, f);
  }
  return { flags: out, longest };
}

const STATE_CODE: Record<State, string> = { on: '', rest: 'R', mob: 'M', demob: 'X' };
/** The roster grid. Cells are compact strings: "<key index><D|N><R|M|X?>" joined by spaces, "O" for a day booked off
 *  with nothing on it. Only people with something in the window (or every active person when `everyone`) come back. */
export async function buildRoster(t: Tenant, from: string, days: number, opts: { project?: string; everyone?: boolean; role?: string; q?: string; flagged?: boolean } = {}) {
  const to = addDays(from, days - 1), lookFrom = addDays(from, -LOOKBACK), warnRun = warnRunOf(t), restRule = restRuleOf(t);
  const [people, { by, offDays }] = await Promise.all([
    t.db.prepare(`SELECT id, name, position FROM people WHERE status<>'inactive' ORDER BY name`).all<any>().then(r => r.results),
    assignments(t, lookFrom, to),
  ]);
  const keys: { key: string; label: string; project: boolean }[] = []; const keyIdx = new Map<string, number>();
  const kOf = (a: Assign) => { let i = keyIdx.get(a.key); if (i == null) { i = keys.length; keyIdx.set(a.key, i); keys.push({ key: a.key, label: a.label, project: !!a.project }); } return i; };
  const dayList: string[] = []; for (let i = 0; i < days; i++) dayList.push(addDays(from, i));
  const q = (opts.q ?? '').trim().toLowerCase();
  const counts = { double: 0, off: 0, run: 0, rest: 0, flip: 0 }; const peopleFlagged = { double: new Set<string>(), off: new Set<string>(), run: new Set<string>(), rest: new Set<string>(), flip: new Set<string>() };
  const rows: any[] = []; let free = 0;
  for (const p of people) {
    const pd = by.get(p.id); const off = offDays.get(p.id);
    const inWindow = dayList.some(d => pd?.get(d)?.length);
    if (!inWindow) free++;
    if (opts.project && !dayList.some(d => pd?.get(d)?.some(a => a.project === opts.project))) continue;
    if (!inWindow && !opts.everyone) continue;
    if (opts.role && (p.position ?? '').toLowerCase() !== opts.role.toLowerCase()) continue;
    if (q && !p.name.toLowerCase().includes(q)) continue;
    const { flags, longest } = flagsFor(pd, off, lookFrom, from, to, warnRun, restRule);
    if (opts.flagged && !flags.size) continue;
    const fl: Record<number, DayFlag[]> = {};
    const cells = dayList.map((d, i) => {
      const f = flags.get(d); if (f) { fl[i] = f; for (const x of f) { counts[x]++; peopleFlagged[x].add(p.id); } }
      const list = pd?.get(d);
      if (!list?.length) return off?.has(d) ? 'O' : '';
      return list.map(a => `${kOf(a)}${a.shift === 'night' ? 'N' : 'D'}${STATE_CODE[a.state]}`).join(' ') + (off?.has(d) ? ' O' : '');
    });
    const roles = new Set<string>(); for (const d of dayList) for (const a of pd?.get(d) ?? []) roles.add(a.role);
    rows.push({ id: p.id, name: p.name, position: p.position ?? '', roles: [...roles], cells, flags: fl, longest });
  }
  return {
    from, to, days: dayList, warnRun, restRule, keys, people: rows, total: people.length, free,
    counts, people_flagged: Object.fromEntries(Object.entries(peopleFlagged).map(([k, s]) => [k, s.size])),
  };
}

/** Longest run of work days for one person if a new stretch were added, and whether it double-books them. */
export async function previewAdd(t: Tenant, personId: string, row: { project_id: string; start_date: string; end_date: string; shift: string; rot_on?: number; rot_off?: number; rot_start?: string; mob_days?: number; demob_days?: number }, skipRow = '') {
  const lookFrom = addDays(row.start_date, -LOOKBACK), lookTo = addDays(row.end_date, LOOKBACK);
  const { by, offDays } = await assignments(t, lookFrom, lookTo, [personId]);
  const pd: PersonDays = new Map(); for (const [d, l] of by.get(personId) ?? []) pd.set(d, l.filter(a => !(skipRow && a.row === skipRow)));
  const clashes: string[] = [];
  for (let d = row.start_date; d <= row.end_date; d = addDays(d, 1)) {
    const s = workState(row, d); if (!s || s === 'rest') continue;
    const other = (pd.get(d) ?? []).filter(a => a.state !== 'rest' && (a.key !== row.project_id || a.shift !== (row.shift === 'night' ? 'night' : 'day')));
    for (const o of other) if (!clashes.some(c => c.startsWith(o.label + ' '))) clashes.push(`${o.label} ${o.shift} shift on ${d}`);
    const l = pd.get(d) ?? []; l.push({ key: row.project_id, project: row.project_id, label: 'this', shift: row.shift === 'night' ? 'night' : 'day', role: '', state: s, src: 'crew' }); pd.set(d, l);
  }
  const { flags, longest } = flagsFor(pd, offDays.get(personId), lookFrom, row.start_date, row.end_date, warnRunOf(t), restRuleOf(t));
  let flips = 0, offs = 0; for (const f of flags.values()) { if (f.includes('flip')) flips++; if (f.includes('off')) offs++; }
  return { clashes, longest, flips, offs };
}

roster.get('/', async c => {
  const t = need(c, 'roster'); const today = localToday(t.company.timezone);
  const qf = c.req.query('from'); const from = qf && DAY.test(qf) ? qf : today;
  const weeks = Math.min(8, Math.max(1, Math.floor(Number(c.req.query('weeks')) || 4)));
  let project: string | undefined;
  const pq = c.req.query('project');
  if (pq) { const p = await t.db.prepare('SELECT id FROM projects WHERE id=? OR number=?').bind(pq, pq).first<any>(); if (!p) throw fail('Project not found', 404); project = p.id; }
  const out = await buildRoster(t, from, weeks * 7, { project, everyone: c.req.query('everyone') === '1', role: c.req.query('role') || undefined, q: c.req.query('q') || undefined, flagged: c.req.query('flagged') === '1' });
  const projects = (await t.db.prepare(`SELECT id, number, name, status, start_date, end_date, shifts FROM projects WHERE status<>'closed' AND start_date<=? AND end_date>=? ORDER BY start_date`).bind(out.to, from).all<any>()).results;
  return c.json({ today, weeks, ...out, projects });
});
