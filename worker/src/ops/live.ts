// Live location of people on shift (DECISIONS 2026-12-04 "Live location"; Canadian privacy law was the starting point).
// - A person turns sharing on for the day on My day, after a plain notice of what is collected, who sees it and why.
// - Their phone sends a point only while they are on shift (Start day tapped, End day not yet) with sharing on.
//   Sharing lapses at End day and at midnight; nothing is taken in the background by the server, and the web app can
//   only send while Ops is open on the phone's screen.
// - Only owner and schedulers see positions (CAN live.view). Office, sales, staff and customers never do.
// - Points are deleted after the company's keep period (settings.liveKeepDays, default LIVE_KEEP days).
// - The public demo shows made-up positions from the demo vehicle feed; nothing about a real person.
import { dayTaps, openSegment } from './clockday';
import { Hono, type Context } from 'hono';
import type { Env, User } from '../env';
import { need, type Tenant } from './tenant';
import { logEvent } from './timeline';
import { localToday } from './sample';
import { utcToLocal } from './safety';
import { PRODUCT } from '../brand.ts';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
const nowIso = () => new Date().toISOString();
const num = (v: unknown) => v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v);
const fail = (msg: string, status = 400) => Object.assign(new Error(msg), { status });

export const LIVE_KEEP = 3;
export const KEEP_CHOICES = [1, 3, 7, 30];
const MIN_GAP_S = 20;          // a phone sending faster than this is ignored (saves battery and rows)
export const SEND_EVERY_S = 60; // what the phone is asked to do
const STALE_MIN = 10;          // after this, the map says "last seen" instead of showing the person as live

export const keepDays = (t: Tenant) => KEEP_CHOICES.includes(Number(t.settings.liveKeepDays)) ? Number(t.settings.liveKeepDays) : LIVE_KEEP;

export function liveNotice(t: Tenant) {
  return `While you share your location, your phone sends where you are about once a minute, but only after you tap Start day and until you tap End day, and only while ${PRODUCT} is open on your screen.

Who sees it: the owner and schedulers at ${t.company.name}. Not the office, not other team, not customers.

Why: so the office knows who is closest to a call, when a vehicle will reach a site, and where to look if someone working alone stops checking in.

How long: positions are deleted after ${keepDays(t)} day${keepDays(t) === 1 ? '' : 's'}.

Your choice: sharing is off until you turn it on, it turns itself off at End day, and you can turn it off any time. Your timesheet works the same either way.`;
}

export const live = new Hono<Ctx>();

/** Is this person on shift right now: Start day tapped today and End day not yet. */
async function onShift(t: Tenant, personId: string, date: string) {
  // On shift while the day's last Start day has no End day after it (a reactivated day counts again).
  return !!openSegment(await dayTaps(t.db, personId, date));
}
async function sharingOn(t: Tenant, userId: string, date: string) {
  const r = await t.db.prepare('SELECT on_date FROM live_sharing WHERE user_id=?').bind(userId).first<any>();
  return r?.on_date === date;
}
function demoBlocked(t: Tenant) {
  return t.settings.presentation ? 'This is the shared demo, so no phone sends its location here. The map shows made-up positions.' : '';
}

// ---------------- the person's own switch ----------------
live.get('/me', async c => {
  const t = need(c, 'live.share'); const u = c.get('user'); const date = localToday(t.company.timezone);
  const linked = !!t.personId && !t.viewing;
  const [shift, on, last] = linked ? await Promise.all([
    onShift(t, t.personId!, date), sharingOn(t, u.id, date),
    t.db.prepare('SELECT at, accuracy FROM live_positions WHERE user_id=? AND work_date=? ORDER BY at DESC LIMIT 1').bind(u.id, date).first<any>(),
  ]) : [false, false, null];
  return c.json({
    linked, viewing: !!t.viewing, demo: demoBlocked(t), onShift: shift, on: on && shift, keepDays: keepDays(t), sendEvery: SEND_EVERY_S,
    notice: liveNotice(t), last: last ? { at: last.at, local: utcToLocal(last.at, t.company.timezone).slice(11, 16), accuracy: last.accuracy } : null,
  });
});

live.post('/me', async c => {
  const t = need(c, 'live.share'); const u = c.get('user'); const b = await c.req.json<any>(); const date = localToday(t.company.timezone);
  if (t.viewing) throw fail('You are viewing as another role. Sharing location is only for your own sign-in.', 403);
  if (demoBlocked(t)) throw fail(demoBlocked(t), 403);
  if (!t.personId) throw fail('Your sign-in isn\'t linked to an employee record yet. Ask the office to link it under People.');
  const on = b.on === true;
  if (on && !(await onShift(t, t.personId, date))) throw fail('Tap Start day first. Location is only shared while you are on shift.', 409);
  const now = nowIso();
  await t.db.prepare(`INSERT INTO live_sharing (user_id, person_id, on_date, on_at, updated_at) VALUES (?,?,?,?,?)
    ON CONFLICT (user_id) DO UPDATE SET person_id=excluded.person_id, on_date=excluded.on_date, on_at=excluded.on_at, updated_at=excluded.updated_at`)
    .bind(u.id, t.personId, on ? date : '', on ? now : '', now).run();
  // A record that the person turned it on or off, for their own peace of mind and the company's (no position in it).
  await t.db.prepare(`INSERT INTO observations (id,kind,action,at,work_date,person_id,user_id,note,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
    .bind(nid('ob'), 'live', on ? 'on' : 'off', now, date, t.personId, u.id, on ? 'Turned on location sharing for the shift' : 'Turned off location sharing', now).run();
  await logEvent(t.db, { kind: 'clock', actor: t.actor, title: `${t.actor} turned location sharing ${on ? 'on' : 'off'}`, body: '', links: [['person', t.personId]] });
  return c.json({ ok: true, on });
});

live.post('/point', async c => {
  const t = need(c, 'live.share'); const u = c.get('user'); const b = await c.req.json<any>(); const date = localToday(t.company.timezone);
  if (t.viewing || demoBlocked(t) || !t.personId) throw fail('Location sharing is not available for this sign-in.', 403);
  const lat = num(b.lat), lon = num(b.lon);
  if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw fail('No position in that request.');
  // The two rules that make this lawful are checked here, not on the phone.
  if (!(await onShift(t, t.personId, date))) {
    await t.db.prepare(`UPDATE live_sharing SET on_date='', updated_at=? WHERE user_id=?`).bind(nowIso(), u.id).run();
    return c.json({ ok: false, stop: true, reason: 'Your shift has ended, so sharing stopped.' });
  }
  if (!(await sharingOn(t, u.id, date))) return c.json({ ok: false, stop: true, reason: 'Sharing is off.' });
  const prev = await t.db.prepare('SELECT at FROM live_positions WHERE user_id=? ORDER BY at DESC LIMIT 1').bind(u.id).first<any>();
  if (prev && Date.now() - Date.parse(prev.at) < MIN_GAP_S * 1000) return c.json({ ok: true, skipped: true, next: SEND_EVERY_S });
  // Which vehicle and job: the booking this person is on right now, if any.
  const here = utcToLocal(nowIso(), t.company.timezone);
  const stop = await t.db.prepare(`SELECT b.id booking_id, b.job_id, b.unit_id FROM crew cr JOIN bookings b ON b.id=cr.booking_id
    WHERE cr.person_id=? AND b.kind='job' AND b.start_at <= ? AND b.end_at >= ? ORDER BY b.start_at LIMIT 1`).bind(t.personId, here, here).first<any>()
    ?? await t.db.prepare(`SELECT b.id booking_id, b.job_id, b.unit_id FROM crew cr JOIN bookings b ON b.id=cr.booking_id
    WHERE cr.person_id=? AND b.kind='job' AND b.start_at < ? AND b.end_at > ? ORDER BY b.start_at LIMIT 1`).bind(t.personId, date + 'T23:59', date + 'T00:00').first<any>();
  const speed = num(b.speed), heading = num(b.heading), acc = num(b.accuracy);
  await t.db.prepare(`INSERT INTO live_positions (id,person_id,user_id,unit_id,booking_id,job_id,lat,lon,accuracy,speed_kmh,heading,at,work_date) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(nid('lp'), t.personId, u.id, stop?.unit_id ?? null, stop?.booking_id ?? null, stop?.job_id ?? null, +lat.toFixed(6), +lon.toFixed(6),
      acc == null ? null : Math.round(acc), speed == null || speed < 0 ? null : Math.round(speed * 3.6), heading == null ? null : Math.round(heading), nowIso(), date).run();
  return c.json({ ok: true, next: SEND_EVERY_S });
});

// ---------------- the map for owner and schedulers ----------------
live.get('/', async c => {
  const t = need(c, 'live.view'); const date = localToday(t.company.timezone);
  if (t.settings.presentation) return c.json(await demoLive(t, date));
  const since = new Date(Date.now() - 3 * 3600_000).toISOString();
  const [pts, shift, sharing] = await Promise.all([
    t.db.prepare(`SELECT lp.person_id, lp.unit_id, lp.job_id, lp.lat, lp.lon, lp.accuracy, lp.speed_kmh, lp.heading, lp.at FROM live_positions lp WHERE lp.work_date=? AND lp.at >= ? ORDER BY lp.at`).bind(date, since).all<any>().then(r => r.results),
    t.db.prepare(`SELECT o.person_id, o.action FROM observations o WHERE o.kind='clock' AND o.work_date=? AND o.action IN ('start','end') ORDER BY o.at`).bind(date).all<any>().then(r => r.results),
    t.db.prepare(`SELECT person_id FROM live_sharing WHERE on_date=?`).bind(date).all<any>().then(r => r.results.map(x => x.person_id)),
  ]);
  const lastTap = new Map<string, string>(); for (const r of shift) lastTap.set(r.person_id, r.action);
  const onShiftIds = [...lastTap].filter(([, a]) => a === 'start').map(([id]) => id);
  const ids = [...new Set([...onShiftIds, ...pts.map(p => p.person_id)])];
  const names = await lookup(t, ids, pts);
  const people = ids.map(id => {
    const mine = pts.filter(p => p.person_id === id); const last = mine.at(-1);
    const n = names.people.get(id);
    return {
      person_id: id, name: n?.name ?? 'Unknown', onShift: onShiftIds.includes(id), sharing: sharing.includes(id) && onShiftIds.includes(id),
      at: last?.at ?? null, local: last ? utcToLocal(last.at, t.company.timezone).slice(11, 16) : null,
      minutes: last ? Math.max(0, Math.round((Date.now() - Date.parse(last.at)) / 60000)) : null,
      lat: last?.lat ?? null, lon: last?.lon ?? null, accuracy: last?.accuracy ?? null, speed_kmh: last?.speed_kmh ?? null,
      unit: last?.unit_id ? names.units.get(last.unit_id) ?? null : null, job: last?.job_id ? names.jobs.get(last.job_id) ?? null : null,
      trail: mine.slice(-40).map(p => [p.lon, p.lat]),
    };
  }).sort((a, z) => Number(z.at != null) - Number(a.at != null) || a.name.localeCompare(z.name));
  return c.json({ demo: false, date, keepDays: keepDays(t), staleMinutes: STALE_MIN, people });
});

async function lookup(t: Tenant, ids: string[], pts: any[]) {
  const unitIds = [...new Set(pts.map(p => p.unit_id).filter(Boolean))], jobIds = [...new Set(pts.map(p => p.job_id).filter(Boolean))];
  const q = (n: number) => Array(n).fill('?').join(',');
  const [people, units, jobs] = await Promise.all([
    ids.length ? t.db.prepare(`SELECT id, name FROM people WHERE id IN (${q(ids.length)})`).bind(...ids).all<any>().then(r => r.results) : [],
    unitIds.length ? t.db.prepare(`SELECT id, unit_no, type FROM units WHERE id IN (${q(unitIds.length)})`).bind(...unitIds).all<any>().then(r => r.results) : [],
    jobIds.length ? t.db.prepare(`SELECT j.id, j.number, c.name customer, s.name site, s.lsd FROM jobs j LEFT JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=j.site_id WHERE j.id IN (${q(jobIds.length)})`).bind(...jobIds).all<any>().then(r => r.results) : [],
  ]);
  return {
    people: new Map(people.map((p: any) => [p.id, p])),
    units: new Map(units.map((u: any) => [u.id, { id: u.id, unit_no: u.unit_no, type: u.type }])),
    jobs: new Map(jobs.map((j: any) => [j.id, { id: j.id, number: j.number, customer: j.customer, site: j.lsd || j.site }])),
  };
}

/** The demo's made-up teams, placed on the demo vehicle feed (worker/src/connectors/gps.ts). */
async function demoLive(t: Tenant, date: string) {
  const { refreshDemoPositions } = await import('../connectors/gps');
  await refreshDemoPositions(t).catch(() => null);
  const here = utcToLocal(nowIso(), t.company.timezone);
  const [pos, crew] = await Promise.all([
    t.db.prepare(`SELECT p.unit_id, p.lat, p.lon, p.speed_kmh, p.heading, p.status, p.place, p.at, u.unit_no, u.type FROM unit_positions p JOIN units u ON u.id=p.unit_id WHERE u.status<>'retired'`).all<any>().then(r => r.results),
    t.db.prepare(`SELECT cr.person_id, pe.name, b.unit_id, b.job_id, b.start_at, b.end_at, j.number, c.name customer, s.name site, s.lsd FROM crew cr JOIN bookings b ON b.id=cr.booking_id JOIN people pe ON pe.id=cr.person_id
      LEFT JOIN jobs j ON j.id=b.job_id LEFT JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=j.site_id
      WHERE b.kind='job' AND b.start_at < ? AND b.end_at > ? ORDER BY b.start_at`).bind(date + 'T23:59', date + 'T00:00').all<any>().then(r => r.results),
  ]);
  const byUnit = new Map(pos.map((p: any) => [p.unit_id, p]));
  const seen = new Set<string>(); const people: any[] = [];
  // Each person once: the booking they're on now, else the next one, else the last one today.
  const ordered = [...crew].sort((a, z) => rank(a, here) - rank(z, here));
  for (const r of ordered) {
    if (seen.has(r.person_id)) continue; seen.add(r.person_id);
    const p = byUnit.get(r.unit_id); if (!p) continue;
    const jitter = (r.person_id.charCodeAt(r.person_id.length - 1) % 7) * 0.00004; // two staff in one vehicle don't stack exactly
    people.push({
      person_id: r.person_id, name: r.name, onShift: true, sharing: true, at: p.at, local: here.slice(11, 16), minutes: 0,
      lat: p.lat + jitter, lon: p.lon + jitter, accuracy: 8, speed_kmh: p.speed_kmh, status: p.status, place: p.place,
      unit: { id: r.unit_id, unit_no: p.unit_no, type: p.type }, job: r.job_id ? { id: r.job_id, number: r.number, customer: r.customer, site: r.lsd || r.site } : null, trail: [],
    });
  }
  people.sort((a, z) => a.name.localeCompare(z.name));
  return { demo: true, date, keepDays: keepDays(t), staleMinutes: STALE_MIN, people };
}
const rank = (r: any, here: string) => r.start_at <= here && r.end_at >= here ? 0 : r.start_at > here ? 1 : 2;

/** Nightly: delete points past each company's keep period, and switch off sharing left on from earlier days. */
export async function purgeLive(db: D1Database, days: number) {
  const cut = new Date(Date.now() - days * 86400_000).toISOString();
  await db.prepare('DELETE FROM live_positions WHERE at < ?').bind(cut).run();
  await db.prepare(`UPDATE live_sharing SET on_date='' WHERE on_date <> '' AND on_date < ?`).bind(new Date(Date.now() - 86400_000).toISOString().slice(0, 10)).run();
}
