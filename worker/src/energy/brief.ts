// The morning brief's part on who is drilling near a company's yards, from the Alberta Energy Regulator's daily files.
// Read only for a company that picked oilfield as its kind of work.
import type { Env } from '../env';
import type { Tenant } from '../ops/tenant';
import { addDays } from '../ops/rules';
import { dayShort, mapsLink, plural, type Area, type Brief, type BriefItem, type BriefSection } from '../brief';

const KEEP = new Set(['ULC', 'LP', 'ARC', 'CNOOC', 'II', 'III', 'NAL', 'CNRL', 'ORLEN']);
/** PETROCHINA CANADA LTD. → PetroChina Canada Ltd. style, keeping known acronyms. */
export function nice(s: string) {
  return (s || '').trim().split(/\s+/).map(w => {
    if (/^(st|mt|ft|ltd|rd|hwy)\.?,?$/i.test(w)) return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();   // St. Albert, Mt. Valley
    const bare = w.replace(/[^A-Z]/gi, '').toUpperCase();
    if (KEEP.has(bare) || (bare.length > 1 && !/[AEIOUY]/.test(bare))) return w.toUpperCase();
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  }).join(' ').replace(/\bMc([a-z])/g, (_, c) => 'Mc' + c.toUpperCase());
}
const short = (s: string) => nice(s).replace(/\s+(Ltd\.?|Inc\.?|Corp\.?|Corporation|ULC|LP|Limited|Partnership)$/i, '').replace(/\s+(Ltd\.?|Inc\.?|Corp\.?|ULC)$/i, '');
function km(aLat: number, aLon: number, bLat: number, bLon: number) {
  const r = Math.PI / 180, dLat = (bLat - aLat) * r, dLon = (bLon - aLon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

// ---------- market: AER licences and spuds near the company's locations ----------
export interface Market { from: string; to: string; fileDate: string; licences: any[]; spuds: any[] }
/** The latest two days in the AER files (a file lands the morning after, so "today" is usually empty). */
export async function loadMarket(env: Env): Promise<Market | null> {
  const db = env.DB;
  const last = await db.prepare('SELECT MAX(issued_date) d FROM licences').first<{ d: string }>().catch(() => null);
  const lastSpud = await db.prepare('SELECT MAX(activity_at) d FROM spuds').first<{ d: string }>().catch(() => null);
  const to = [last?.d, lastSpud?.d?.slice(0, 10)].filter(Boolean).sort().pop();
  if (!to) return null;
  const from = addDays(to, -1);
  const [licences, spuds] = await Promise.all([
    db.prepare(`SELECT licence, issued_date, well_name, licensee, field, field_centre, purpose, substance, surface_lsd, projected_depth_m, lat, lon FROM licences WHERE issued_date>=? ORDER BY issued_date DESC`).bind(from).all<any>().then(r => r.results),
    db.prepare(`SELECT uwi, licence, well_name, contractor, rig, activity_at, field_centre, licensee, lat, lon FROM spuds WHERE activity_at>=? ORDER BY activity_at DESC`).bind(from).all<any>().then(r => r.results),
  ]);
  return { from, to, fileDate: to, licences, spuds };
}

function marketFor(m: Market, yards: { name: string; lat: number; lon: number }[], customerKeys: Map<string, string>) {
  const nearest = (lat: number | null, lon: number | null) => {
    if (lat == null || lon == null || !yards.length) return { km: null as number | null, yard: null as string | null };
    let best = { km: Infinity, yard: '' };
    for (const y of yards) { const d = km(y.lat, y.lon, lat, lon); if (d < best.km) best = { km: d, yard: y.name }; }
    return { km: Math.round(best.km), yard: best.yard };
  };
  const custOf = (licensee: string) => {
    const u = licensee.toUpperCase();
    for (const [k, name] of customerKeys) if (k && (u === k || u.startsWith(k))) return name;
    return '';
  };
  const groups = new Map<string, { lic: any[]; sp: any[] }>();
  const key = (fc: string) => (fc || '').trim() || 'Not listed';
  for (const l of m.licences) { const g = groups.get(key(l.field_centre)) ?? { lic: [], sp: [] }; g.lic.push(l); groups.set(key(l.field_centre), g); }
  for (const s of m.spuds) { const g = groups.get(key(s.field_centre)) ?? { lic: [], sp: [] }; g.sp.push(s); groups.set(key(s.field_centre), g); }
  const areas: Area[] = [...groups.entries()].map(([name, g]) => {
    const pts = [...g.lic, ...g.sp].filter(x => x.lat != null && x.lon != null);
    const lat = pts.length ? pts.reduce((n, x) => n + x.lat, 0) / pts.length : null;
    const lon = pts.length ? pts.reduce((n, x) => n + x.lon, 0) / pts.length : null;
    const count = new Map<string, number>();
    for (const x of [...g.lic, ...g.sp]) count.set(x.licensee, (count.get(x.licensee) ?? 0) + 1);
    const ops = [...count.entries()].sort((a, b) => b[1] - a[1]).map(([o]) => o);
    const n = nearest(lat, lon);
    return {
      name: name === 'Not listed' ? name : nice(name), licences: g.lic.length, spuds: g.sp.length,
      operators: ops.slice(0, 4).map(short), rigs: [...new Set(g.sp.map(s => `${short(s.contractor)}${s.rig ? ` ${s.rig}` : ''}`))].slice(0, 4),
      lat, lon, km: n.km, yard: n.yard, customers: [...new Set(ops.map(custOf).filter(Boolean))],
    };
  }).filter(a => a.name !== 'Not listed' || a.licences + a.spuds > 0);
  // Near the locations first (within 250 km), busiest first; with no locations on file, busiest first.
  areas.sort((a, b) => {
    const na = a.km != null && a.km <= 250 ? 0 : 1, nb = b.km != null && b.km <= 250 ? 0 : 1;
    return na - nb || (b.licences + b.spuds) - (a.licences + a.spuds) || (a.km ?? 9e9) - (b.km ?? 9e9);
  });
  // Individual wells: your customers first, then nearest to a location.
  const wells = [
    ...m.spuds.map(s => ({ kind: 'spud' as const, x: s, ...nearest(s.lat, s.lon), cust: custOf(s.licensee) })),
    ...m.licences.map(l => ({ kind: 'licence' as const, x: l, ...nearest(l.lat, l.lon), cust: custOf(l.licensee) })),
  ].sort((a, b) => (a.cust ? 0 : 1) - (b.cust ? 0 : 1) || (a.km ?? 9e9) - (b.km ?? 9e9));
  return { areas, wells };
}

/** The section, the busiest areas and which files they came from; null when the files hold nothing. */
export async function drilling(env: Env, t: Tenant, base: string, market?: Market | null): Promise<{ areas: Area[]; market: NonNullable<Brief['market']>; section: BriefSection } | null> {
  const m = market === undefined ? await loadMarket(env) : market;
  if (!m || !(m.licences.length || m.spuds.length)) return null;
  const [yards, custs] = await Promise.all([
    t.db.prepare('SELECT name, lat, lon FROM yards WHERE lat IS NOT NULL AND lon IS NOT NULL').all<any>().then(r => r.results).catch(() => []),
    t.db.prepare(`SELECT name, operator_key FROM customers WHERE operator_key<>''`).all<any>().then(r => r.results).catch(() => []),
  ]);
  const keys = new Map<string, string>(custs.map((c: any) => [String(c.operator_key).toUpperCase(), c.name]));
  const mk = marketFor(m, yards, keys);
  const areas = mk.areas;
  const market2: NonNullable<Brief['market']> = { from: m.from, to: m.to, licences: m.licences.length, spuds: m.spuds.length, fileDate: m.fileDate };
  const near = yards.length ? areas.filter(a => a.km != null && a.km <= 250) : areas;
  const items: BriefItem[] = mk.wells.slice(0, 40).map(w => {
    const x = w.x;
    const where = [x.surface_lsd, x.field && x.field !== 'undefined' ? nice(x.field) : '', nice(x.field_centre)].filter(Boolean).join(' · ');
    return w.kind === 'spud' ? {
      tone: w.cust ? 'good' : 'info', tag: w.cust ? 'Your customer' : 'Spudded',
      title: `${short(x.licensee)} spudded ${nice(x.well_name)}`,
      detail: `${short(x.contractor)}${x.rig ? ` rig ${x.rig}` : ''}${where ? ` · ${where}` : ''}`,
      meta: w.km != null ? `${w.km} km from ${w.yard}` : dayShort(x.activity_at.slice(0, 10)),
      href: `${base}/operators/${encodeURIComponent(x.licensee)}`, ext: mapsLink(x.lat, x.lon),
    } : {
      tone: w.cust ? 'good' : 'info', tag: w.cust ? 'Your customer' : 'New licence',
      title: `${short(x.licensee)}: ${nice(x.well_name)}`,
      detail: [x.substance && nice(x.substance), x.projected_depth_m ? `${Math.round(x.projected_depth_m).toLocaleString('en-CA')} m` : '', where].filter(Boolean).join(' · '),
      meta: w.km != null ? `${w.km} km from ${w.yard}` : dayShort(x.issued_date),
      href: `${base}/operators/${encodeURIComponent(x.licensee)}`, ext: mapsLink(x.lat, x.lon),
    };
  });
  const top = near[0];
  const lead = `${plural(m.licences.length, 'well')} licensed and ${plural(m.spuds.length, 'well')} spudded across Alberta in the AER files for ${dayShort(m.from)} and ${dayShort(m.to)}.`
    + (top ? ` The busiest area${yards.length ? ' near your locations' : ''} is ${top.name}${top.km != null ? `, ${top.km} km from your ${top.yard}` : ''}.` : '');
  return { areas, market: market2, section: { id: 'drilling', title: yards.length ? 'Who is drilling near you' : 'Who is drilling', lead, items, total: m.licences.length + m.spuds.length, more: { label: 'Open market activity', href: `${base}/sales` } } };
}
