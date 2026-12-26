// Office extras (private SSI demo, 2026-12-08), from their platform plan:
//   - On call: who answers after hours, by day, shown on the board and the calendar.
//   - Copy a week: repeat a week's jobs a week later, with their vehicles and staff, checked against the board's rules.
//   - Work order states on jobs: "Awaiting work order" when the work is done and no work order has come in, and
//     "Work order differs" when the work order's hours are well off what the board booked.
// Days off already show on the board (time_off). Owner and schedulers change on-call and copy weeks ('book').
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need, type Tenant } from './tenant';
import { localToday } from './sample';
import { addDays, daysBetween } from './finance';
import { checkBooking } from './rules';
import { keepVersion } from './versions';
import { logEvent } from './timeline';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const dispatch = new Hono<Ctx>();
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nowIso = () => new Date().toISOString();
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
const hrs = (a: string, b: string) => a && b ? Math.max(0, (Date.parse(b + ':00Z') - Date.parse(a + ':00Z')) / 3600_000) : 0;
const shiftAt = (at: string, days: number) => `${addDays(at.slice(0, 10), days)}${at.slice(10)}`;

// ---------------- work order states ----------------
export type TicketState = { state: 'awaiting' | 'differs'; label: string; detail: string };
/** For each job asked: awaiting a work order (booked work ended over 2 hours ago, no work order), or a work order whose hours differ
 *  from what the board booked by more than the company's tolerance (default 1.5 h). Jobs already invoiced or cancelled
 *  are left alone. Project jobs bill through master work orders, so they are left out too. */
export async function ticketStates(t: Tenant, jobIds: string[], nowLocal: string): Promise<Map<string, TicketState>> {
  const out = new Map<string, TicketState>(); if (!jobIds.length) return out;
  const tol = Number((t.settings as any).ticketHoursTolerance) > 0 ? Number((t.settings as any).ticketHoursTolerance) : 1.5;
  for (let i = 0; i < jobIds.length; i += 300) {
    const part = jobIds.slice(i, i + 300); const q = part.map(() => '?').join(',');
    const [jobs, bks, tks] = await Promise.all([
      t.db.prepare(`SELECT id, status, project_id FROM jobs WHERE id IN (${q})`).bind(...part).all<any>().then(r => r.results),
      t.db.prepare(`SELECT job_id, unit_id, start_at, end_at FROM bookings WHERE kind='job' AND job_id IN (${q})`).bind(...part).all<any>().then(r => r.results),
      t.db.prepare(`SELECT job_id, unit_id, number, start_at, end_at FROM field_tickets WHERE status<>'void' AND job_id IN (${q})`).bind(...part).all<any>().then(r => r.results),
    ]);
    for (const j of jobs) {
      if (['invoiced', 'cancelled'].includes(j.status) || j.project_id) continue;
      const mine = bks.filter(b => b.job_id === j.id); if (!mine.length) continue;
      const ended = mine.filter(b => b.end_at <= nowLocal);
      const tix = tks.filter(x => x.job_id === j.id);
      // Hours two hours after the end, so a team writing the work order on the way back is not flagged.
      const lastEnd = mine.map(b => b.end_at).sort().pop()!;
      if (!tix.length) { if (ended.length === mine.length && hrs(lastEnd, nowLocal) >= 2) out.set(j.id, { state: 'awaiting', label: 'Awaiting work order', detail: `Work ended ${lastEnd.replace('T', ' ')}, no work order yet` }); continue; }
      // Per vehicle: work order hours against booked hours on the same vehicle.
      for (const b of ended) {
        const bt = tix.filter(x => x.unit_id === b.unit_id); if (!bt.length) continue;
        const booked = hrs(b.start_at, b.end_at), ticket = bt.reduce((n, x) => n + hrs(x.start_at, x.end_at), 0);
        if (ticket && Math.abs(ticket - booked) > tol) { out.set(j.id, { state: 'differs', label: 'Work order differs', detail: `${bt.map(x => x.number).join(', ')}: ${Math.round(ticket * 4) / 4} h on the work order, ${Math.round(booked * 4) / 4} h booked` }); break; }
      }
    }
  }
  return out;
}

// ---------------- on call ----------------
dispatch.get('/oncall', async c => {
  const t = need(c, 'ops.read'); const today = localToday(t.company.timezone);
  const from = DAY.test(c.req.query('from') ?? '') ? c.req.query('from')! : today;
  const to = DAY.test(c.req.query('to') ?? '') ? c.req.query('to')! : addDays(from, 13);
  if (daysBetween(from, to) > 366) throw fail('Pick at most a year.');
  const rows = (await t.db.prepare(`SELECT o.*, p.name, p.phone, p.position FROM on_call o JOIN people p ON p.id=o.person_id WHERE o.start_date<=? AND o.end_date>=? ORDER BY o.start_date, p.name`).bind(to, from).all<any>()).results;
  return c.json({ from, to, today, on_call: rows });
});
dispatch.post('/oncall', async c => {
  const t = need(c, 'book'); const b = await c.req.json<any>();
  const p = await t.db.prepare(`SELECT id, name FROM people WHERE id=? AND status<>'inactive'`).bind(String(b.person_id ?? '')).first<any>();
  if (!p) throw fail('Pick a person.');
  const start = String(b.start_date ?? ''), end = String(b.end_date ?? start);
  if (!DAY.test(start) || !DAY.test(end) || end < start) throw fail('Pick the days they are on call.');
  if (daysBetween(start, end) > 366) throw fail('An on-call stretch is at most a year. Add another for longer.');
  if (await t.db.prepare('SELECT 1 FROM on_call WHERE person_id=? AND start_date<=? AND end_date>=?').bind(p.id, end, start).first()) throw fail(`${p.name} is already on call for some of those days.`);
  const id = nid('oc');
  await t.db.prepare('INSERT INTO on_call (id,person_id,start_date,end_date,note,created_by,created_at) VALUES (?,?,?,?,?,?,?)').bind(id, p.id, start, end, String(b.note ?? '').trim().slice(0, 200), t.actor, nowIso()).run();
  await logEvent(t.db, { kind: 'note', actor: t.actor, title: `${p.name} on call ${start === end ? start : `${start} to ${end}`}`, links: [['person', p.id]] } as any).catch(() => 0);
  return c.json({ id });
});
dispatch.delete('/oncall/:id', async c => {
  const t = need(c, 'book');
  const r = await t.db.prepare('SELECT o.*, p.name FROM on_call o JOIN people p ON p.id=o.person_id WHERE o.id=?').bind(c.req.param('id')).first<any>();
  if (!r) throw fail('Not found', 404);
  await keepVersion(t.db, 'on_call', r.id, 'remove', t.actor);
  await t.db.prepare('DELETE FROM on_call WHERE id=?').bind(r.id).run();
  await logEvent(t.db, { kind: 'note', actor: t.actor, title: `${r.name} taken off call ${r.start_date === r.end_date ? r.start_date : `${r.start_date} to ${r.end_date}`}`, links: [['person', r.person_id]] } as any).catch(() => 0);
  return c.json({ ok: true });
});

// ---------------- copy a week ----------------
async function nextJobNumber(db: D1Database) {
  const r = await db.prepare(`SELECT MAX(CAST(SUBSTR(number,3) AS INTEGER)) n FROM jobs WHERE number LIKE 'J-%'`).first<{ n: number }>();
  return (r?.n ?? 24000) + 1;
}
/** What copying a week would do, without doing it: the jobs, and each vehicle that would clash. */
async function plan(t: Tenant, from: string, to: string, only: string[] | null) {
  const days = daysBetween(from, to);
  const jobs = (await t.db.prepare(`SELECT j.*, c.name customer FROM jobs j JOIN customers c ON c.id=j.customer_id WHERE j.req_date>=? AND j.req_date<=? AND j.status<>'cancelled' AND j.project_id IS NULL ORDER BY j.req_date, j.req_start`).bind(from, addDays(from, 6)).all<any>()).results
    .filter(j => !only || only.includes(j.id));
  const out: any[] = [];
  for (const j of jobs) {
    const bks = (await t.db.prepare(`SELECT * FROM bookings WHERE job_id=? AND kind='job'`).bind(j.id).all<any>()).results;
    const items: any[] = [];
    for (const b of bks) {
      const crew = (await t.db.prepare('SELECT person_id, role FROM crew WHERE booking_id=?').bind(b.id).all<any>()).results;
      const nb = { unit_id: b.unit_id, kind: 'job' as const, start_at: shiftAt(b.start_at, days), end_at: shiftAt(b.end_at, days), crew };
      const cf = await checkBooking(t.db, t.settings, nb);
      items.push({ booking: b, crew, next: nb, blocks: cf.filter(x => x.level === 'block').map(x => x.msg), warns: cf.filter(x => x.level === 'warn').map(x => x.msg) });
    }
    out.push({ job: j, date: addDays(j.req_date, days), items });
  }
  return { days, jobs: out };
}
dispatch.post('/copy-week', async c => {
  const t = need(c, 'book'); const b = await c.req.json<any>();
  const from = String(b.from ?? ''), to = String(b.to ?? '');
  if (!DAY.test(from) || !DAY.test(to)) throw fail('Pick the week to copy and the week to copy it to.');
  const days = daysBetween(from, to); if (days <= 0 || days % 7) throw fail('Copy to a later week, starting on the same weekday.');
  if (days > 366) throw fail('Copy at most a year ahead.');
  const only = Array.isArray(b.job_ids) && b.job_ids.length ? b.job_ids.map(String).slice(0, 300) : null;
  const p = await plan(t, from, to, only);
  const preview = { jobs: p.jobs.map(x => ({ id: x.job.id, number: x.job.number, title: x.job.title, customer: x.job.customer, from: x.job.req_date, to: x.date, trucks: x.items.length, blocked: x.items.filter((i: any) => i.blocks.length).map((i: any) => i.blocks[0]), warns: x.items.flatMap((i: any) => i.warns).slice(0, 3) })) };
  if (!b.confirm) return c.json({ preview: true, ...preview });
  if (!p.jobs.length) throw fail('No jobs in that week to copy. Project work repeats from its roster instead.');
  let n = await nextJobNumber(t.db); const now = nowIso(); const made: string[] = []; let trucks = 0, left = 0;
  for (const x of p.jobs) {
    const j = x.job; const jid = nid('j'); const number = `J-${n++}`;
    const st: D1PreparedStatement[] = [t.db.prepare(`INSERT INTO jobs (id,number,customer_id,site_id,title,scope,status,priority,req_date,req_start,hours,needs,crew_size,contact_id,po,notes,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(jid, number, j.customer_id, j.site_id, j.title, j.scope, 'requested', j.priority, x.date, j.req_start, j.hours, j.needs, j.crew_size, j.contact_id, j.po, j.notes, t.actor, now, now)];
    let booked = 0;
    for (const it of x.items) {
      if (it.blocks.length) { left++; continue; }
      const bid = nid('bk'); booked++;
      st.push(t.db.prepare('INSERT INTO bookings (id,unit_id,job_id,kind,start_at,end_at,note,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(bid, it.booking.unit_id, jid, 'job', it.next.start_at, it.next.end_at, it.booking.note ?? '', t.actor, now));
      for (const cr of it.crew) st.push(t.db.prepare('INSERT INTO crew (booking_id,person_id,role) VALUES (?,?,?)').bind(bid, cr.person_id, cr.role));
    }
    if (booked) st.push(t.db.prepare(`UPDATE jobs SET status='scheduled' WHERE id=?`).bind(jid));
    await t.db.batch(st); trucks += booked; made.push(number);
    await logEvent(t.db, { kind: 'created', actor: t.actor, title: `${number} copied from ${j.number} (${j.req_date} to ${x.date})`, body: `${booked} truck${booked === 1 ? '' : 's'} booked${x.items.length > booked ? `, ${x.items.length - booked} left off for clashes` : ''}`, links: [['job', jid], ['job', j.id], ['customer', j.customer_id]] } as any);
  }
  return c.json({ ok: true, jobs: made, trucks, left_off: left });
});
