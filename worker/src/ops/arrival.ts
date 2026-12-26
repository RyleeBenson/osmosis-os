// When a job's staff gets there (2026-12-16), in one place for the customer's page, the job page, views and Ask. It comes from
// the team's own taps: "on my way" starts a trip with an expected time, "running late" moves it, "on site" ends it. With no
// trip yet it is the booked time, and it says so. It never shows where a vehicle or a person is.
import { localToUtc, utcToLocal } from './safety';
import { localToday } from './sample';

export interface Arrival { text: string; eta: string; on_the_way: boolean; running_late: boolean }
export const clock12 = (hhmm: string) => { const h = +hhmm.slice(0, 2); return `${h % 12 || 12}:${hhmm.slice(3, 5)} ${h < 12 ? 'am' : 'pm'}`; };
const LATE_AFTER = 10 * 60_000, STALE = 12 * 3600_000,   // a trip nobody closed stops counting after half a day
  DONE = ['complete', 'ticketed', 'invoiced'];
const day = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

/** For each job asked for. `now` is only passed by tests. */
export async function arrivalsFor(db: D1Database, tz: string, jobs: { id: string; status: string }[], now = Date.now()): Promise<Map<string, Arrival>> {
  const today = localToday(tz), midnight = localToUtc(`${today}T00:00`, tz), out = new Map<string, Arrival>(); if (!jobs.length) return out;
  const only = jobs.length <= 50, marks = jobs.map(() => '?').join(','), ids = only ? jobs.map(j => j.id) : [];
  const [trips, booked] = await Promise.all([
    db.prepare(`SELECT job_id, status, eta_at, arrived_at FROM journeys WHERE (status<>'closed' OR depart_at>=?) ${only ? `AND job_id IN (${marks})` : ''}`).bind(midnight, ...ids).all<any>().then(r => r.results),
    db.prepare(`SELECT job_id, MIN(start_at) start_at FROM bookings WHERE kind='job' AND end_at>=? ${only ? `AND job_id IN (${marks})` : ''} GROUP BY job_id`).bind(utcToLocal(new Date(now).toISOString(), tz), ...ids).all<any>().then(r => r.results),
  ]);
  const at = (iso: string) => clock12(utcToLocal(iso, tz).slice(11)), starts = new Map(booked.map(b => [b.job_id as string, String(b.start_at)]));
  const none = { eta: '', on_the_way: false, running_late: false };
  for (const j of jobs) {
    const mine = trips.filter(x => x.job_id === j.id), there = mine.filter(x => x.arrived_at && x.arrived_at >= midnight).map(x => x.arrived_at as string).sort(), coming = mine.filter(x => x.status === 'travelling' && x.eta_at && now - Date.parse(x.eta_at) < STALE).map(x => x.eta_at as string).sort();
    const start = starts.get(j.id);
    if (j.status === 'cancelled') out.set(j.id, { ...none, text: 'Cancelled' });
    else if (DONE.includes(j.status)) out.set(j.id, { ...none, text: 'Work finished' });
    else if (there.length) out.set(j.id, { ...none, text: `Arrived ${at(there[0])}` });
    else if (coming.length) {
      const due = Date.parse(coming[0]), late = now - due > LATE_AFTER;
      // To the next five minutes: a worked-out time is not good to the minute.
      const t = at(new Date(Math.ceil(due / 300_000) * 300_000).toISOString());
      out.set(j.id, { text: late ? `Running late, was expected ${t}` : `On the way, about ${t}`, eta: utcToLocal(coming[0], tz), on_the_way: true, running_late: late });
    } else if (j.status === 'on_site') out.set(j.id, { ...none, text: 'On site' });
    else if (j.status === 'dispatched') out.set(j.id, { ...none, on_the_way: true, text: start && start.slice(0, 10) === today ? `On the way, booked for ${clock12(start.slice(11, 16))}` : 'On the way' });
    // Units held when a quote was signed: nobody here has confirmed the day yet, so the customer isn't told it is booked.
    else if (start && j.status !== 'requested') out.set(j.id, { ...none, text: `Booked for ${start.slice(0, 10) === today ? 'today' : day(start.slice(0, 10))}, ${clock12(start.slice(11, 16))}` });
    else out.set(j.id, { ...none, text: 'No time set yet' });
  }
  return out;
}
