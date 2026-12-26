// Vehicles coming home empty with work waiting near the way (2026-12-16): the backhaul question for anyone who hauls. Every
// figure comes from a record: where the vehicle finishes (its last booking that day), jobs nobody is booked on, the price
// book, pay rates, the fuel card. The math is written out on each row, with what could not be counted. It only lists:
// booking stays with the board or Ask's Book it, where every booking rule is checked.
import { roundTo, signed } from './currency';
import { Hono } from 'hono';
import type { Env } from '../env';
import { need, isCrew, can, type Tenant } from './tenant';
import { localToday } from './sample';
import { addDays, hourlyRate, revenueLines } from './finance';
import { payRates, hourlyCost, paySettings } from './timesheets';
import { driveTime, km } from './suggest';
import { serviceState } from './rules';
import { cardTax } from './tax';
import { companyTax } from './companytax';

type Ctx = { Bindings: Env; Variables: any };
export const returns = new Hono<Ctx>();
/** Straight-line reach, and how many pairs are measured by road. A view narrows it ("within 50 km"). */
const REACH_KM = 120, AHEAD = 7, WAITED = 30, PAIRS = 24;
const spot = (r: any, a = 'lat', b = 'lon') => r && r[a] != null && r[b] != null ? { lat: Number(r[a]), lon: Number(r[b]) } : null;
const later = (at: string, minutes: number) => new Date(Date.parse(at + ':00Z') + minutes * 60_000).toISOString().slice(0, 16);
const cad = (n: number) => signed(n), h1 = (n: number) => `${Math.round(n * 10) / 10} h`;

export async function emptyReturns(env: Env, t: Tenant) {
  const db = t.db, today = localToday(t.company.timezone), end = addDays(today, AHEAD), money = can(t.role, 'finance');
  const all = <T = any>(q: string, ...a: unknown[]) => db.prepare(q).bind(...a).all<T>().then(r => r.results);
  const [books, waiting, prices, crew] = await Promise.all([
    all(`SELECT b.id, b.unit_id, b.start_at, b.end_at, b.kind, j.id job_id, j.number, c.name customer, s.name site, s.lsd, s.lat, s.lon, u.*, u.id unit_id, b.id booking_id, y.name yard, y.lat ylat, y.lon ylon
      FROM bookings b JOIN units u ON u.id=b.unit_id LEFT JOIN unit_types ut ON ut.code=u.type LEFT JOIN jobs j ON j.id=b.job_id LEFT JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=j.site_id LEFT JOIN yards y ON y.id=u.yard_id
      WHERE b.end_at>=? AND b.start_at<? AND u.status='active' AND COALESCE(ut.powered,1)=1 AND (j.id IS NULL OR j.status<>'cancelled') ORDER BY b.start_at`, today + 'T00:00', addDays(end, 3) + 'T00:00'),
    all(`SELECT j.id, j.number, j.title, j.req_date, j.req_start, j.hours, j.needs, j.customer_id, c.name customer, s.name site, s.lsd, s.lat, s.lon FROM jobs j LEFT JOIN customers c ON c.id=j.customer_id JOIN sites s ON s.id=j.site_id
      WHERE j.status IN ('requested','scheduled') AND s.lat IS NOT NULL AND j.req_date>=? AND j.req_date<=? AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.job_id=j.id) ORDER BY j.req_date LIMIT 300`, addDays(today, -WAITED), addDays(end, 1)),
    all(`SELECT customer_id, unit_type, rate, uom FROM price_items WHERE active=1 AND kind='equipment'`),
    all('SELECT cr.booking_id, cr.person_id FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE b.end_at>=? AND b.start_at<?', today + 'T00:00', addDays(end, 1) + 'T00:00'),
  ]);
  const pay = paySettings(t), rates = money ? await payRates(db) : new Map();
  // Fuel for an hour of work, from each vehicle's card charges and work order hours over the last 90 days (before GST).
  const fuel = new Map<string, number>();
  if (money) {
    const from = addDays(today, -90), hours = new Map<string, number>(), inCard = cardTax(await companyTax(t));
    for (const l of await revenueLines(db, from, today)) if (l.src === 'app' && l.unit_id) hours.set(l.unit_id, (hours.get(l.unit_id) ?? 0) + (l.hours || 0));
    for (const f of await all(`SELECT unit_id, SUM(amount) amount FROM card_transactions WHERE category='fuel' AND unit_id IS NOT NULL AND posted_at>=? GROUP BY unit_id`, from + 'T00:00').catch(() => [])) if ((hours.get(f.unit_id) ?? 0) >= 20) fuel.set(f.unit_id, Number(f.amount) / inCard / hours.get(f.unit_id)!);
  }
  // The last stop before home: a job with a place, and nothing else booked on that vehicle until another day.
  const legs = books.filter(b => b.job_id && spot(b) && b.start_at < end + 'T23:59' && !serviceState(b, b.end_at.slice(0, 10)).blocked && !books.some(x => x.unit_id === b.unit_id && x.booking_id !== b.booking_id && x.end_at > b.end_at && x.start_at.slice(0, 10) <= b.end_at.slice(0, 10)));
  const fits = (j: any, type: string) => { try { const n = JSON.parse(j.needs || '[]') as { type: string }[]; return !n.length || n.some(x => x.type === type); } catch { return false; } };
  const near = legs.flatMap(b => waiting.filter(j => fits(j, b.type) && j.req_date <= addDays(b.end_at.slice(0, 10), 1)).map(j => ({ b, j, straight: km(spot(b)!, spot(j)!) }))).filter(x => x.straight <= REACH_KM).sort((a, b) => a.straight - b.straight).slice(0, PAIRS);

  const rows: Record<string, any>[] = (await Promise.all(near.map(async ({ b, j }) => {
    const from = spot(b)!, to = spot(j)!, yard = spot(b, 'ylat', 'ylon');
    const [go, back, home] = await Promise.all([driveTime(env, from, to), yard ? driveTime(env, to, yard) : null, yard ? driveTime(env, from, yard) : null]);
    const there = later(b.end_at, go.minutes), asks = `${j.req_date}T${j.req_start}`, start = there > asks ? there : asks, done = later(start, Number(j.hours) * 60);
    // A day late is worth a call to the customer; a week late is not a match. Work already overdue is judged from today.
    if (start.slice(0, 10) > addDays(j.req_date > today ? j.req_date : today, 1)) return null;
    if (books.some(x => x.unit_id === b.unit_id && x.booking_id !== b.booking_id && x.start_at < done && x.end_at > b.end_at)) return null;   // the vehicle is spoken for
    const extraKm = home && back ? Math.max(0, go.km + back.km - home.km) : null, extraMin = home && back ? Math.max(0, go.minutes + back.minutes - home.minutes) : null;
    const row: Record<string, any> = {
      id: `${b.booking_id}:${j.id}`, unit: b.unit_no, unit_id: b.unit_id, finishes: b.number, finish_place: b.site || b.lsd || '', finish_customer: b.customer ?? '', done: b.end_at.slice(0, 10), free_at: b.end_at.slice(11, 16), yard: b.yard ?? '',
      empty_km: home?.km ?? null, waiting_job: j.number, waiting_work: j.title, customer: j.customer ?? '', pickup_place: j.site || j.lsd || '', wanted: j.req_date, could_start: start.replace('T', ' '), km_away: go.km, minutes_away: go.minutes, extra_km: extraKm, measured: go.source === 'azure' ? 'by road' : go.km < 1 ? 'same place' : 'estimate', lat: from.lat, lon: from.lon, link: `/jobs/${j.number}`,
    };
    if (!money) return row;
    const rate = hourlyRate(prices, b, j.customer_id), hrs = Number(j.hours) || 0, pays = rate * hrs, out: string[] = [], missing: string[] = [];
    const people = crew.filter(c => c.booking_id === b.booking_id), costs = people.map(p => hourlyCost(rates.get(p.person_id), pay)), priced = costs.filter((x): x is number => x !== null), more = hrs + (extraMin ?? 0) / 60;
    const wages = priced.reduce((n, x) => n + x, 0) * more, gas = fuel.has(b.unit_id) ? fuel.get(b.unit_id)! * more : 0;
    if (priced.length) out.push(`crew ${cad(wages)} (${priced.length} at ${cad(priced.reduce((n, x) => n + x, 0) / priced.length)}/h for ${h1(more)})`);
    if (gas) out.push(`fuel ${cad(gas)} (${cad(fuel.get(b.unit_id)!)}/h, its last 90 days)`);
    if (!people.length) missing.push('staff pay, nobody is on the booking'); else if (priced.length < people.length) missing.push(`pay for ${people.length - priced.length} of ${people.length} staff, no hourly cost set`);
    if (!gas) missing.push('fuel, too little on the card for this vehicle'); if (extraMin === null) missing.push('the extra drive, the vehicle has no location on the map'); missing.push('overtime');
    if (!rate) return { ...row, math: `No price for this vehicle: set a day rate on ${b.unit_no} or an hourly price in the price book.` };
    const margin = pays - wages - gas, r2 = (n: number) => roundTo(n);
    return { ...row, pays: r2(pays), extra_cost: r2(wages + gas), extra_margin: r2(margin), math: `${cad(pays)} (${h1(hrs)} at ${cad(rate)}/h)${out.length ? ' - ' + out.join(' - ') : ''} = ${cad(margin)}. Not counted: ${missing.join('; ')}.` };
  }))).filter((x): x is Record<string, any> => !!x);
  // One row per vehicle and waiting job. `best` pairs them off, nearest first: a trip home takes one job and a job goes to one
  // vehicle, so a total never counts the same trip or the same job twice.
  const met = new Set<string>(); rows.sort((a, b) => a.km_away - b.km_away);
  for (const r of rows) { const trip = r.id.split(':')[0]; const job = `job ${r.waiting_job}`; r.best = met.has(trip) || met.has(job) ? 'no' : 'yes'; if (r.best === 'yes') met.add(trip).add(job); }
  return { today, trips_home: legs.length, waiting: waiting.length, returns: rows };
}

returns.get('/', async c => {
  const t = need(c, 'ops.read') as Tenant;
  if (isCrew(t.role)) throw Object.assign(new Error('This list is for the office.'), { status: 403 });
  return c.json(await emptyReturns(c.env, t));
});
