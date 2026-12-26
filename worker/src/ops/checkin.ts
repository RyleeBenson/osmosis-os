// Check-in (Rylee, 2026-12-16): one word from the person does everything that follows from it. "Start my timesheet",
// "I'm on this job", "I'm in V-104", "I'm done": the day starts, the job moves, the office is told, the timesheet drafts
// and the pre-trip is filled in with what Ops knows. The button on My day, Ask in the app and Ask by text all come here.
// - Only ever the signed-in person's own day. Never for someone else, never while viewing as another role.
// - It can't put anyone on a job. A job they aren't booked on is passed to the office, and a person there decides.
// - It drafts the timesheet; the person still checks it and sends it in. It never marks a pre-trip as passed.
import { Hono, type Context } from 'hono';
import type { Env, User } from '../env';
import { need, isCrew, type Tenant } from './tenant';
import { logEvent } from './timeline';
import { localToday } from './sample';
import { utcToLocal, journeyFromStatus, setEta, drivingNow } from './safety';
import { pushToUser } from '../push';
import { clockTap, todaysStops } from './field';
import { dayTaps, openSegment, CARRY_MS } from './clockday';
import { addDays } from './rules';
import { clock12 } from './arrival';
import { checkedToday, needsPretrip, prefill, unitRow } from './pretrip';
import { typed, words } from '../asktext';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
const nowIso = () => new Date().toISOString();
const str = typed;
const fail = (msg: string, status = 400) => Object.assign(new Error(msg), { status });
const CLOSED = ['complete', 'ticketed', 'invoiced', 'cancelled'];

// ---------------- the team's status on a job (also the buttons on My day) ----------------
export async function onJobCrew(t: Tenant, jobId: string) {
  if (['owner', 'dispatcher'].includes(t.role)) return true;
  if (!isCrew(t.role) || !t.personId) return false;
  return !!(await t.db.prepare('SELECT 1 FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE b.job_id=? AND cr.person_id=?').bind(jobId, t.personId).first());
}
export async function tellDispatch(env: Env, t: Tenant, title: string, body: string, url: string) {
  const disp = (await env.DB.prepare(`SELECT user_id FROM memberships WHERE company_id=? AND role IN ('owner','dispatcher')`).bind(t.company.id).all<any>()).results;
  if (!t.viewing) for (const d of disp) await pushToUser(env, d.user_id, { title, body, url });
}
const FIELD_STEPS: Record<string, string> = { dispatched: 'on the way', on_site: 'on site', complete: 'done' };
export async function fieldStatus(env: Env, t: Tenant, user: User, jobId: string, status: string, note?: string, pos?: { lat?: any; lon?: any }) {
  const j = await t.db.prepare('SELECT j.*, c.name customer FROM jobs j JOIN customers c ON c.id=j.customer_id WHERE j.id=?').bind(jobId).first<any>();
  if (!j) throw new Error('Job not found');
  if (!(await onJobCrew(t, j.id))) throw fail('Only the team on this job can update it from the field.', 403);
  if (!FIELD_STEPS[status]) throw new Error('Unknown status');
  await t.db.prepare('UPDATE jobs SET status=?, updated_at=? WHERE id=?').bind(status, nowIso(), j.id).run();
  await logEvent(t.db, { kind: 'status', actor: t.actor, title: `${j.number} ${FIELD_STEPS[status]}${isCrew(t.role) ? ` (${t.actor})` : ''}`, body: words(note), links: [['job', j.id], ['customer', j.customer_id], ['person', t.personId]] });
  await journeyFromStatus(t, user.id, j.id, status, env, pos).catch(e => console.error('journey', e));
  if (status !== 'dispatched') await tellDispatch(env, t, `${j.number} ${FIELD_STEPS[status]}`, `${j.customer} · ${t.actor}${note ? ` · ${words(note)}` : ''}`, `/jobs/${j.id}`);
}

// ---------------- the person's day right now ----------------
/** The work day they're on: today, or last evening's call-out when it is still open after midnight. */
async function workDay(t: Tenant, personId: string) {
  const today = localToday(t.company.timezone); const taps = await dayTaps(t.db, personId, today);
  if (!taps.length) {
    const open = openSegment(await dayTaps(t.db, personId, addDays(today, -1)));
    if (open && Date.now() - Date.parse(open.start) < CARRY_MS) return { date: addDays(today, -1), open };
  }
  return { date: today, open: openSegment(taps) };
}
/** Which stop they mean now: the one they're inside, else the only one left, else the next one. */
function stopNow(stops: any[], here: string) {
  const left = stops.filter(s => !CLOSED.includes(s.job_status));
  return left.find(s => s.start_at <= here && s.end_at >= here) ?? left.find(s => s.start_at > here) ?? left.at(-1) ?? stops.at(-1) ?? null;
}
/** The pre-trip this person owes today, if any: for the vehicle they said they're in, else the one they're booked on. */
export async function pretripState(t: Tenant, date: string, stops: any[]) {
  if (!t.personId) return { pretrip: null, own_vehicle: false };
  const said = await t.db.prepare(`SELECT data, unit_id FROM observations WHERE person_id=? AND work_date=? AND kind IN ('clock','vehicle') AND data LIKE '%"vehicle"%' ORDER BY at DESC, created_at DESC LIMIT 1`).bind(t.personId, date).first<any>();
  let v = ''; try { v = JSON.parse(said?.data || '{}').vehicle ?? ''; } catch { /* none */ }
  if (v === 'own') return { pretrip: null, own_vehicle: true };
  const stop = stopNow(stops, utcToLocal(nowIso(), t.company.timezone));
  const unitId = v === 'unit' ? said.unit_id : stop?.unit_id; if (!unitId) return { pretrip: null, own_vehicle: false };
  const u = await unitRow(t, unitId); if (!u) return { pretrip: null, own_vehicle: false };
  const done = (await checkedToday(t, date)).get(u.id) ?? null;
  return { own_vehicle: false, pretrip: { unit_id: u.id, unit_no: u.unit_no, needed: needsPretrip(u), done } };
}

// ---------------- check in ----------------
export const CHECKINS = ['start', 'on_my_way', 'late', 'on_site', 'leaving', 'done', 'end'] as const;
export type Checkin = typeof CHECKINS[number];
const squash = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export const checkin = new Hono<Ctx>();
checkin.post('/', async c => {
  const t = need(c, 'time.write'); const b = await c.req.json<any>();
  return c.json(await checkIn(c, t, b));
});

export async function checkIn(c: Context<any>, t: Tenant, b: any) {
  const u = c.get('user') as User; const action = String(b.action ?? '') as Checkin;
  if (t.viewing) throw fail('You are viewing as another role. Only the person themselves can check in.', 403);
  if (!t.personId) throw fail('Your sign-in isn\'t linked to an employee record yet. Ask the office to link it under People.');
  if (!CHECKINS.includes(action)) throw fail('Say what to do: start the day, on my way, running late, on site, leaving, job done or end the day.');
  const day = await workDay(t, t.personId); const tz = t.company.timezone, here = utcToLocal(nowIso(), tz);
  const stops = await todaysStops(t, t.personId, day.date);
  const did: string[] = [], notes: string[] = [];
  if (action === 'late') {
    const trip = await drivingNow(t), n = b.minutes_late === undefined || b.minutes_late === null || b.minutes_late === '' ? NaN : Number(b.minutes_late);
    if (!trip) throw fail('You have no trip on its way, so there is no arrival time to move. Say you are on your way first, or call the office.', 409);
    if (!b.arrive_at && !Number.isFinite(n)) throw fail('How late? Say the minutes, or the time you expect to get there.');
    // "30 late" is 30 past what was expected, or past now once that time has gone by.
    const r = await setEta(c, t, trip, b.arrive_at ? { at: b.arrive_at } : { minutes: (Math.max(Date.parse(trip.eta_at) || 0, Date.now()) - Date.now()) / 60_000 + n });
    await tellDispatch(c.env, t, `${t.actor} is running late`, `${r.number ? `${r.number}: ` : ''}now expected at ${clock12(r.local)}.`, trip.job_id ? `/jobs/${trip.job_id}` : '/safety/journeys');
    return { ok: true, action, title: `Arrival moved to ${clock12(r.local)}${r.number ? ` for ${r.number}` : ''}. The office has been told`, notes, date: day.date, own_vehicle: false, job: null, pretrip: null, timesheet: null, location: null };
  }

  // The vehicle they say they're in. Their own vehicle: no pre-trip. Another company vehicle: the board stays as it is and the office hears.
  let unit: any = null;
  if (b.unit && !b.own_vehicle) { unit = await unitRow(t, str(b.unit, 40)); if (!unit || unit.status === 'retired') throw fail(`There is no unit called ${str(b.unit, 40)}. Check the number on the door.`, 404); }
  const vehicle = b.own_vehicle === true ? { vehicle: 'own' } : unit ? { vehicle: 'unit' } : {};

  // The job they mean: the one they named, when they're booked on it; otherwise the one the clock says they're on.
  const said = squash(b.job); const jobMove = ['on_my_way', 'on_site', 'leaving', 'done'].includes(action);
  let stop: any = null, notBooked = '';
  if (said) {
    stop = stops.find(s => squash(s.number) === said || squash(s.job_id) === said) ?? null;
    if (!stop) notBooked = str(b.job, 30).toUpperCase();
  } else if (jobMove) {
    const left = stops.filter(s => !CLOSED.includes(s.job_status)), now = left.filter(s => s.start_at <= here && s.end_at >= here);
    if (left.length > 1 && now.length !== 1) throw fail(`Which job? Today you have ${left.map(s => `${s.number} (${s.customer ?? 'no customer'}, ${s.start_at.slice(11)})`).join(', ')}.`, 409);
    stop = now[0] ?? stopNow(stops, here);
  }
  if (action === 'done' && !stop) throw fail(notBooked ? `${notBooked} isn't on your day, so you can't mark it done. The office can.` : 'You have no job booked today to mark done. Say "end my day" to clock out.', 409);

  // Everything but ending starts the day if it isn't started.
  const taps: any[] = [];
  const tap = async (a: string) => { const r = await clockTap(c, t, { action: a, booking_id: stop?.booking_id, lat: b.lat, lon: b.lon, accuracy: b.accuracy, note: notBooked && a === 'start' ? `Said they are on ${notBooked}, not booked on it` : '' }, { data: { via: b.via === 'ask' ? 'ask' : 'app', ...vehicle }, unit_id: unit?.id ?? null }); taps.push(r); if (r.warn) notes.push(r.warn); return r; };
  let started = day.open ? utcToLocal(day.open.start, tz).slice(11, 16) : '';
  if (action !== 'end') {
    if (!day.open && action !== 'leaving' && action !== 'done') { const r = await tap('start'); started = r.local; did.push(r.reactivated ? `Day restarted at ${r.local}. The time since you ended it is not paid` : `Day started at ${r.local}`); }
    else if (action === 'start') did.push(`Your day was already started at ${started}`);
  }
  if (stop && jobMove) {
    // Someone in the office can be booked on a job; only staff, schedulers and the owner move its status.
    const open = !CLOSED.includes(stop.job_status), may = await onJobCrew(t, stop.job_id);
    if (!may && action === 'done') throw fail('Only the team on this job or the office can mark it done.', 403);
    if (action === 'on_my_way') { if (open && stop.job_status !== 'on_site') { if (may) await fieldStatus(c.env, t, u, stop.job_id, 'dispatched', undefined, { lat: b.lat, lon: b.lon }); did.push(`On your way to ${stop.number}`); } else notes.push(`${stop.number} is already ${open ? 'on site' : 'marked done'}, so its status stays.`); }
    if (action === 'on_site') {
      await tap('arrived'); did.push(`On site at ${stop.number}`);
      if (open && may && stop.job_status !== 'on_site') await fieldStatus(c.env, t, u, stop.job_id, 'on_site');
      else if (open) await journeyFromStatus(t, u.id, stop.job_id, 'on_site').catch(e => console.error('journey', e));
      else notes.push(`${stop.number} is already marked done, so its status stays.`);
    }
    if (action === 'leaving') { await tap('leaving'); did.push(`Left ${stop.number}`); }
    if (action === 'done') { if (open) { await fieldStatus(c.env, t, u, stop.job_id, 'complete', words(b.note)); did.push(`${stop.number} marked done. The office has been told`); } else did.push(`${stop.number} was already marked done`); }
  } else if (action === 'leaving') { await tap('leaving'); did.push('Left site'); }
  if (action === 'end') { const r = await tap('end'); did.push(`Day ended at ${r.local}`); }

  // A vehicle said with no clock tap to carry it is kept on the day too, so the pre-trip follows it.
  if ((b.own_vehicle === true || unit) && !taps.length) await t.db.prepare(`INSERT INTO observations (id,kind,action,at,work_date,person_id,user_id,unit_id,note,data,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(`ob-${crypto.randomUUID().slice(0, 8)}`, 'vehicle', 'said', nowIso(), day.date, t.personId, u.id, unit?.id ?? null, unit ? `In ${unit.unit_no}` : 'In their own vehicle', JSON.stringify(vehicle), nowIso()).run();


  // Not booked on the job they named: they can't put themselves on it, so the office is told and decides.
  if (notBooked) {
    const j = (await t.db.prepare(`SELECT id, number, customer_id FROM jobs WHERE UPPER(REPLACE(number,'-',''))=?`).bind(said).first<any>());
    if (j) {
      await logEvent(t.db, { kind: 'dispatch', actor: t.actor, title: `${t.actor} says they are on ${j.number}, and is not booked on it`, body: 'Book them on the board if that is right.', links: [['job', j.id], ['person', t.personId]] });
      await tellDispatch(c.env, t, `${t.actor} says they're on ${j.number}`, 'They are not booked on it. Book them on the board if that is right.', `/jobs/${j.id}`);
    }
    notes.push(j ? `${notBooked} isn't on your day. The office has been told, and they can book you on it.` : `There is no job ${notBooked} on your day. Check the number with the office.`);
  }
  if (!jobMove && !said) stop = stopNow(stops, here);
  if (unit && stop?.unit_id && unit.id !== stop.unit_id && action !== 'end') {
    const was = await unitRow(t, stop.unit_id);
    await logEvent(t.db, { kind: 'dispatch', actor: t.actor, title: `${t.actor} is in ${unit.unit_no}; the board has ${was?.unit_no ?? 'another unit'}`, body: `${stop.number ?? 'Booking'} today. Change the booking if that is right.`, links: [['job', stop.job_id], ['unit', unit.id], ['person', t.personId]] });
    await tellDispatch(c.env, t, `${t.actor} is in ${unit.unit_no}`, `The board has ${was?.unit_no ?? 'another unit'} on ${stop.number ?? 'this booking'}.`, `/jobs/${stop.job_id}`);
    notes.push(`The board has you in ${was?.unit_no ?? 'another unit'}. The office has been told you're in ${unit.unit_no}.`);
  }

  const st = await pretripState(t, day.date, stops);
  const sheet = await t.db.prepare('SELECT id, status, start_at, end_at, hours FROM timesheets WHERE person_id=? AND work_date=?').bind(t.personId, day.date).first<any>();
  const due = action !== 'end' && action !== 'done' && action !== 'leaving' && st.pretrip?.needed && !st.pretrip.done ? st.pretrip : null;
  return {
    ok: true, action, title: did.join('. '), notes, date: day.date, own_vehicle: st.own_vehicle,
    job: stop ? { id: stop.job_id, number: stop.number, customer: stop.customer, site: stop.site_name || stop.lsd || '' } : null,
    pretrip: due ? { unit_id: due.unit_id, unit_no: due.unit_no, prefill: await prefill(t, await unitRow(t, due.unit_id), stop) } : null,
    timesheet: sheet ? { status: sheet.status, start: String(sheet.start_at ?? '').slice(11, 16), end: String(sheet.end_at ?? '').slice(11, 16), hours: sheet.hours } : null,
    location: taps.length ? (Number.isFinite(Number(b.lat)) && b.lat != null ? 'taken' : 'none') : null,
  };
}
