// Vehicle locations. A real telematics connection (Samsara, Geotab, Motive) writes unit_positions directly;
// until then the demo feed places each vehicle from the day's board: at its base, driving to the site,
// on site, or heading back. Same table, same screens, so connecting the real feed changes nothing else.
import type { Tenant } from '../ops/tenant';
import { km } from '../ops/suggest';
import { localToday } from '../ops/sample';

const SPEED = 75; // km/h average between base and site

function localNow(t: Tenant) {
  const s = new Intl.DateTimeFormat('sv-SE', { timeZone: t.company.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date()).replace(' ', 'T');
  let ms = Date.parse(s + 'Z');
  // Demo companies filmed after hours: run the feed on a mid-morning clock that still advances in real time.
  const h = Number(s.slice(11, 13));
  if (t.settings.presentation && (h < 7 || h >= 15)) ms = Date.parse(`${s.slice(0, 10)}T07:05:00Z`) + (Date.now() % 3_600_000);
  return ms;
}
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const toMs = (s: string) => Date.parse(s + ':00Z');
const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
const bearing = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => (Math.atan2(b.lon - a.lon, b.lat - a.lat) * 180 / Math.PI + 360) % 360;

export async function telematicsSource(t: Tenant) {
  const rows = (await t.db.prepare(`SELECT provider, status FROM connectors WHERE company_id=? AND provider IN ('samsara','geotab','motive') AND status IN ('demo','connected')`).bind(t.company.id).all<any>().catch(() => ({ results: [] as any[] }))).results;
  return rows.find(r => r.status === 'connected') ?? rows[0] ?? null;
}

/** Recompute demo positions for every vehicle (cheap; called on read). */
export async function refreshDemoPositions(t: Tenant) {
  const db = t.db; const now = localNow(t); const day = localToday(t.company.timezone);
  const [units, yards, bookings] = await Promise.all([
    db.prepare(`SELECT u.id, u.unit_no, u.status, u.yard_id FROM units u WHERE u.status<>'retired'`).all<any>().then(r => r.results),
    db.prepare('SELECT * FROM yards WHERE lat IS NOT NULL').all<any>().then(r => r.results),
    db.prepare(`SELECT b.unit_id, b.start_at, b.end_at, j.number, s.lat, s.lon, s.name site FROM bookings b JOIN jobs j ON j.id=b.job_id JOIN sites s ON s.id=j.site_id WHERE b.kind='job' AND s.lat IS NOT NULL AND b.start_at < ? AND b.end_at > ? ORDER BY b.start_at`).bind(`${day}T23:59`, `${day}T00:00`).all<any>().then(r => r.results),
  ]);
  const st: D1PreparedStatement[] = [];
  // A vehicle out of service stays where it stopped (shown as down) instead of jumping back to its base.
  const last = new Map((await db.prepare(`SELECT unit_id, lat, lon, status, place FROM unit_positions`).all<any>().catch(() => ({ results: [] as any[] }))).results.map(r => [r.unit_id, r]));
  for (const u of units) {
    // Reported broken, parked, or being fixed where it stopped: it stays there, greyed, off the live vehicles.
    if (['pending', 'out_of_service', 'repair_on_site'].includes(u.status) && last.get(u.id)) {
      const l = last.get(u.id); const pin = u.status === 'repair_on_site' ? 'repair' : 'down';
      const label = u.status === 'repair_on_site' ? 'Repair on site' : u.status === 'pending' ? 'Reported broken' : 'Out of service';
      const where = String(l.place ?? '').replace(/^(Reported broken|Repair on site|Out of service|Broke down)( at )?/, '');
      if (l.status !== pin || !String(l.place ?? '').startsWith(label)) st.push(db.prepare(`UPDATE unit_positions SET at=?, speed_kmh=0, heading=0, status=?, place=? WHERE unit_id=?`)
        .bind(new Date().toISOString(), pin, /^(to|back to) /.test(where) || !where ? label : `${label} at ${where}`, u.id));
      continue;
    }
    const y = yards.find(x => x.id === u.yard_id) ?? yards[0]; if (!y) continue;
    let p = { lat: y.lat, lon: y.lon, speed: 0, heading: 0, status: u.status === 'active' ? 'at yard' : u.status === 'in_shop' ? 'in shop' : 'parked', place: y.name };
    let from = { lat: y.lat, lon: y.lon, name: y.name };
    for (const b of bookings.filter(x => x.unit_id === u.id)) {
      const site = { lat: b.lat, lon: b.lon };
      const go = km(from, site) / SPEED * 3600_000, back = km(site, y) / SPEED * 3600_000;
      const s = toMs(b.start_at), e = toMs(b.end_at);
      if (now >= s - go && now < s) { const f = (now - (s - go)) / go; p = { lat: lerp(from.lat, site.lat, f), lon: lerp(from.lon, site.lon, f), speed: 68 + (u.unit_no.charCodeAt(u.unit_no.length - 1) % 25), heading: bearing(from, site), status: 'driving', place: `to ${b.number} · ${b.site}` }; }
      else if (now >= s && now < e) { p = { lat: site.lat + 0.0004, lon: site.lon + 0.0005, speed: 0, heading: 0, status: 'on site', place: `${b.number} · ${b.site}` }; }
      else if (now >= e && now < e + back) { const f = (now - e) / back; p = { lat: lerp(site.lat, y.lat, f), lon: lerp(site.lon, y.lon, f), speed: 72, heading: bearing(site, y), status: 'driving', place: `back to ${y.name}` }; }
      from = { ...site, name: b.site };
    }
    st.push(db.prepare('INSERT OR REPLACE INTO unit_positions (unit_id,at,lat,lon,speed_kmh,heading,status,place,source) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(u.id, new Date().toISOString(), +p.lat.toFixed(6), +p.lon.toFixed(6), p.speed, Math.round(p.heading), p.status, p.place, 'demo'));
  }
  for (let i = 0; i < st.length; i += 80) await db.batch(st.slice(i, i + 80));
  return iso(now);
}
