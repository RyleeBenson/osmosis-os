// Site map: one satellite map and site panel for every location in a company's workspace. The company's own data comes
// from the tenant: sites, jobs, yards, contacts and the team's notes. Oilfield companies (isOilfield) also get public
// Alberta energy data; nobody else is sent any of it.
// That public data lives in the main database: AER ST37 wells (grouped into pads by surface location), ST102 facilities,
// ST49 spuds, ST104 licensee head-office contacts, and the Alberta Township System grid for LSDs. Company data comes
// from the tenant: sites, jobs, contacts and the team's notes (comments on a pad, well, LSD, facility or site).
// AER data is shown under the closed pre-release demo (Rylee, 2026-12-05); AER written permission comes before sale.
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need, type Tenant } from './tenant';
import { parseLsd, fmtLsd, lsdLocation } from './roads';
import { localToday } from './sample';
import { askText } from '../asktext';
import { isOilfield } from './words';
import { findPlaces } from './setup';
import { countryOf } from '../country';

type Ctx = { Bindings: Env; Variables: any };
export const sitemap = new Hono<Ctx>();

const KM = 111.32;
const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const dx = (a.lon - b.lon) * KM * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180), dy = (a.lat - b.lat) * KM;
  return Math.sqrt(dx * dx + dy * dy);
};
const title = (s: string) => String(s ?? '').toLowerCase().replace(/\b([a-z])/g, m => m.toUpperCase());
const num = (v: unknown) => (v == null || v === '' ? null : Number(v));

/** Well state for the map, from ST37's mode and licence status. */
const STATE = `CASE WHEN mode IN ('Flowing','Pumping','Gas Lift','Testing','Test Completed') THEN 'producing'
  WHEN mode='Suspended' OR licence_status='Suspension' THEN 'suspended'
  WHEN mode LIKE '%Abandoned%' OR mode LIKE 'Junked%' OR licence_status='Abandoned' THEN 'abandoned'
  WHEN mode IN ('Drilling And Completing','Drilled And Cased') OR (COALESCE(mode,'')='' AND COALESCE(spud_date,'')<>'') THEN 'drilling' ELSE 'licensed' END`;
const STATES = ['producing', 'suspended', 'drilling', 'licensed', 'abandoned'] as const;

/** ST102 facility type code to the map's icon kind. */
export const facKind = (type: string) => ({ BT: 'battery', CS: 'compressor', GP: 'plant', CT: 'plant', RF: 'plant', OS: 'plant', IF: 'injection', MS: 'meter', GS: 'meter', PL: 'meter', WS: 'water', TM: 'terminal', WP: 'waste' } as Record<string, string>)[String(type ?? '').toUpperCase()] ?? 'facility';
const FAC_LABEL: Record<string, string> = { battery: 'Battery', compressor: 'Compressor station', plant: 'Gas plant or processing', injection: 'Injection or disposal', meter: 'Meter or gathering', water: 'Water source', terminal: 'Terminal', waste: 'Waste facility', facility: 'Facility' };

const bboxOf = (raw: string | undefined) => {
  const b = String(raw ?? '').split(',').map(Number);
  if (b.length !== 4 || !b.every(Number.isFinite)) throw Object.assign(new Error('Move the map to load sites.'), { status: 400 });
  const [w, s, e, n] = b;
  return { w: Math.max(w, -180), s: Math.max(s, -85), e: Math.min(e, 180), n: Math.min(n, 85) };
};

const KIND_CODES: Record<string, string[]> = { battery: ['BT'], compressor: ['CS'], plant: ['GP', 'CT', 'RF', 'OS'], injection: ['IF'], meter: ['MS', 'GS', 'PL'], water: ['WS'], terminal: ['TM'], waste: ['WP'] };
const ALL_CODES = Object.values(KIND_CODES).flat();

/** The site map's filters as SQL pieces. Operator matches the start of the name (pick it from search for an exact one). */
async function filtersOf(q: Record<string, string>, t: Tenant) {
  const wells = { sql: '', args: [] as any[] }, facs = { sql: '', args: [] as any[] }, spuds = { sql: '', args: [] as any[] };
  const active: string[] = [];
  const kinds = String(q.fac ?? '').split(',').filter(k => k in KIND_CODES || k === 'facility');
  if (kinds.length) {
    const codes = kinds.flatMap(k => KIND_CODES[k] ?? []), other = kinds.includes('facility');
    const parts = [codes.length ? `UPPER(type) IN (${codes.map(() => '?').join(',')})` : '', other ? `UPPER(COALESCE(type,'')) NOT IN (${ALL_CODES.map(() => '?').join(',')})` : ''].filter(Boolean);
    facs.sql += ` AND (${parts.join(' OR ')})`; facs.args.push(...codes, ...(other ? ALL_CODES : [])); active.push('facility type');
  }
  const op = String(q.op ?? '').trim().toUpperCase().slice(0, 80);
  if (op.length >= 2) {
    wells.sql += ' AND UPPER(licensee) LIKE ?'; wells.args.push(`${op}%`);
    facs.sql += ' AND UPPER(operator) LIKE ?'; facs.args.push(`${op}%`);
    spuds.sql += ' AND UPPER(licensee) LIKE ?'; spuds.args.push(`${op}%`); active.push('operator');
  }
  const since = /^\d{4}-\d{2}-\d{2}$/.test(q.since ?? '') ? q.since : '';
  if (since) { wells.sql += ` AND COALESCE(spud_date,'') >= ?`; wells.args.push(since); active.push('spudded since'); }
  const minWells = Math.max(1, Math.min(20, Math.floor(Number(q.minWells) || 1)));
  if (minWells > 1) active.push('pad size');
  const kmMax = Math.max(0, Math.min(200, Number(q.km) || 0));
  if (kmMax) {
    const yards = (await t.db.prepare('SELECT lat, lon FROM yards WHERE lat IS NOT NULL').all<any>().catch(() => ({ results: [] as any[] }))).results;
    // A box around each yard (close enough for a map filter; about 10 percent generous at the corners).
    const boxes = yards.map((y: any) => { const dLat = kmMax / KM, dLon = kmMax / (KM * Math.cos(Number(y.lat) * Math.PI / 180)); return [Number(y.lat) - dLat, Number(y.lat) + dLat, Number(y.lon) - dLon, Number(y.lon) + dLon]; });
    const sql = boxes.length ? ` AND (${boxes.map(() => '(lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?)').join(' OR ')})` : ' AND 1=0';
    for (const x of [wells, facs, spuds]) { x.sql += sql; x.args.push(...boxes.flat()); }
    active.push('distance from a yard');
  }
  return { wells, facs, spuds, minWells, active };
}

/** What's on the map in view. Below zoom 12, counts per grid cell; from 12 up, one point per pad and facility. */
sitemap.get('/features', async c => {
  const t = need(c, 'sitemap');
  const bb = bboxOf(c.req.query('bbox'));
  const z = Math.max(4, Math.min(18, Number(c.req.query('z') ?? 8)));
  const show = new Set((c.req.query('show') ?? 'producing,suspended,drilling,licensed,facilities,spuds,ours').split(','));
  // The public energy layers are for oilfield companies only, whatever the address bar asks for.
  const energy = isOilfield(t.settings);
  if (!energy) for (const k of [...STATES, 'facilities', 'inactive', 'spuds']) show.delete(k);
  const states = STATES.filter(s => show.has(s));
  const stateIn = states.length ? `(${STATE}) IN (${states.map(s => `'${s}'`).join(',')})` : '1=0';
  const facOn = show.has('facilities'), facAll = show.has('inactive');
  const box = [bb.s, bb.n, bb.w, bb.e];
  const db = c.env.DB;
  // Filters (R2 deploy 4): facility type, pad size, operator, spudded since, distance from one of our yards.
  const flt = await filtersOf(c.req.query(), t);
  const wellWhere = flt.wells.sql, wellArgs = flt.wells.args, facWhere = flt.facs.sql, facArgs = flt.facs.args;
  const out: any = { zoom: z, clusters: [], pads: [], facilities: [], spuds: [], ours: [], yards: [], jobs: [], tags: [], filtered: flt.active };

  if (z < 12) {
    const cell = +(57.6 / 2 ** z).toFixed(6); // zoom 6: 0.9 degrees, zoom 11: about 2 km
    const [w, f] = await Promise.all([
      states.length ? db.prepare(`SELECT FLOOR(lat/${cell}) gy, FLOOR(lon/${cell}) gx, COUNT(*) n, AVG(lat) lat, AVG(lon) lon FROM wells WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? AND ${stateIn}${wellWhere}${flt.minWells > 1 ? ` AND pad IN (SELECT pad FROM wells WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? GROUP BY pad HAVING COUNT(*) >= ${flt.minWells})` : ''} GROUP BY FLOOR(lat/${cell}), FLOOR(lon/${cell})`).bind(...box, ...wellArgs, ...(flt.minWells > 1 ? box : [])).all<any>().then(r => r.results) : [],
      facOn ? db.prepare(`SELECT FLOOR(lat/${cell}) gy, FLOOR(lon/${cell}) gx, COUNT(*) n, AVG(lat) lat, AVG(lon) lon FROM facilities WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? ${facAll ? '' : `AND UPPER(status) LIKE 'ACTIVE%'`}${facWhere} GROUP BY FLOOR(lat/${cell}), FLOOR(lon/${cell})`).bind(...box, ...facArgs).all<any>().then(r => r.results) : [],
    ]);
    const cells = new Map<string, any>();
    for (const r of w) cells.set(`${r.gy}:${r.gx}`, { lat: num(r.lat), lon: num(r.lon), wells: Number(r.n), facilities: 0 });
    for (const r of f) { const k = `${r.gy}:${r.gx}`, x = cells.get(k); if (x) x.facilities = Number(r.n); else cells.set(k, { lat: num(r.lat), lon: num(r.lon), wells: 0, facilities: Number(r.n) }); }
    out.clusters = [...cells.values()];
  } else {
    const [pads, facs] = await Promise.all([
      states.length ? db.prepare(`SELECT pad, COUNT(*) n, AVG(lat) lat, AVG(lon) lon, MIN(lsd) lsd, MAX(licensee) licensee,
          SUM(CASE WHEN (${STATE})='producing' THEN 1 ELSE 0 END) producing, SUM(CASE WHEN (${STATE})='suspended' THEN 1 ELSE 0 END) suspended,
          SUM(CASE WHEN (${STATE})='drilling' THEN 1 ELSE 0 END) drilling, SUM(CASE WHEN (${STATE})='abandoned' THEN 1 ELSE 0 END) abandoned
        FROM wells WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? AND ${stateIn}${wellWhere} GROUP BY pad${flt.minWells > 1 ? ` HAVING COUNT(*) >= ${flt.minWells}` : ''} LIMIT 6000`).bind(...box, ...wellArgs).all<any>().then(r => r.results) : [],
      facOn ? db.prepare(`SELECT id, name, operator, type, subtype, status, lsd, lat, lon FROM facilities WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? ${facAll ? '' : `AND UPPER(status) LIKE 'ACTIVE%'`}${facWhere} LIMIT 4000`).bind(...box, ...facArgs).all<any>().then(r => r.results) : [],
    ]);
    out.pads = pads.map((p: any) => {
      const n = Number(p.n), pr = Number(p.producing), su = Number(p.suspended), dr = Number(p.drilling), ab = Number(p.abandoned);
      const state = pr ? 'producing' : dr ? 'drilling' : su ? 'suspended' : ab === n ? 'abandoned' : 'licensed';
      return { id: p.pad, n, lat: num(p.lat), lon: num(p.lon), lsd: p.lsd, licensee: p.licensee, state };
    });
    out.facilities = facs.map((f: any) => ({ id: f.id, name: f.name, operator: title(f.operator), kind: facKind(f.type), sub: title(f.subtype), active: /^active/i.test(f.status), lat: f.lat, lon: f.lon }));
  }
  if (show.has('spuds') && z >= 8) {
    const since = new Date(Date.now() - 120 * 86400_000).toISOString().slice(0, 10);
    out.spuds = (await db.prepare(`SELECT uwi, licence, well_name, contractor, rig, activity_at, licensee, lat, lon FROM spuds WHERE activity_at >= ? AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?${flt.spuds.sql} ORDER BY activity_at DESC LIMIT 400`).bind(since, ...box, ...flt.spuds.args).all<any>().catch(() => ({ results: [] as any[] }))).results
      .map((s: any) => ({ id: s.licence, uwi: s.uwi, name: s.well_name, rig: [title(s.contractor), s.rig].filter(Boolean).join(' rig '), day: String(s.activity_at).slice(0, 10), licensee: title(s.licensee), lat: s.lat, lon: s.lon }));
  }
  if (show.has('yards')) {
    out.yards = (await t.db.prepare('SELECT id, name, lat, lon FROM yards WHERE lat IS NOT NULL').all<any>().catch(() => ({ results: [] as any[] }))).results;
  }
  if (show.has('jobs')) {
    const today = localToday(t.company.timezone);
    out.jobs = (await t.db.prepare(`SELECT j.id, j.number, j.title, j.status, s.id site_id, s.name site, s.lat, s.lon, cu.name customer FROM jobs j JOIN sites s ON s.id=j.site_id LEFT JOIN customers cu ON cu.id=j.customer_id
      WHERE s.lat IS NOT NULL AND s.lat BETWEEN ? AND ? AND s.lon BETWEEN ? AND ? AND j.status NOT IN ('cancelled') AND (j.req_date=? OR j.id IN (SELECT job_id FROM bookings WHERE kind='job' AND start_at < ? AND end_at > ?)) LIMIT 300`)
      .bind(...box, today, `${today}T23:59`, `${today}T00:00`).all<any>().catch(() => ({ results: [] as any[] }))).results;
  }
  if (show.has('tags') && z >= 11) {
    out.tags = (await t.db.prepare('SELECT id, lat, lon, tag, note, created_name, confirmed_name FROM imagery_tags WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? LIMIT 500').bind(...box).all<any>().catch(() => ({ results: [] as any[] }))).results
      .map((x: any) => ({ ...x, confirmed: !!x.confirmed_name }));
  }
  if (show.has('ours')) {
    out.ours = (await t.db.prepare(`SELECT s.id, s.name, s.lsd, s.lat, s.lon, cu.name customer FROM sites s LEFT JOIN customers cu ON cu.id=s.customer_id WHERE s.lat BETWEEN ? AND ? AND s.lon BETWEEN ? AND ? LIMIT 1000`).bind(...box).all<any>().catch(() => ({ results: [] as any[] }))).results;
  }
  return c.json(out);
});

/** Our side of a place: company sites within 400 m (or named), their customers, recent and next jobs, contacts. */
async function oursNear(t: Tenant, at: { lat: number; lon: number } | null, opts: { facilityId?: string; siteId?: string; lsd?: string } = {}) {
  const conds: string[] = [], args: any[] = [];
  if (at) { conds.push('(s.lat BETWEEN ? AND ? AND s.lon BETWEEN ? AND ?)'); args.push(at.lat - 0.004, at.lat + 0.004, at.lon - 0.0065, at.lon + 0.0065); }
  if (opts.facilityId) { conds.push('s.facility_id=?'); args.push(opts.facilityId); }
  if (opts.siteId) { conds.push('s.id=?'); args.push(opts.siteId); }
  if (opts.lsd) { conds.push(`UPPER(REPLACE(s.lsd,' ','')) LIKE ?`); args.push(`${opts.lsd.slice(0, 14)}%`); }
  if (!conds.length) return { sites: [], jobs: [], contacts: [] };
  const sites = (await t.db.prepare(`SELECT s.id, s.name, s.lsd, s.lat, s.lon, s.access_notes, s.customer_id, s.facility_id, cu.name customer FROM sites s LEFT JOIN customers cu ON cu.id=s.customer_id WHERE ${conds.join(' OR ')} LIMIT 20`).bind(...args).all<any>().catch(() => ({ results: [] as any[] }))).results
    .filter((s: any) => !at || s.id === opts.siteId || s.facility_id === opts.facilityId || (opts.lsd && String(s.lsd).replace(/\s/g, '').toUpperCase().startsWith(opts.lsd.slice(0, 14))) || (s.lat != null && km(at, s) <= 0.4));
  if (!sites.length) return { sites: [], jobs: [], contacts: [] };
  const ids = sites.map((s: any) => s.id), custIds = [...new Set(sites.map((s: any) => s.customer_id).filter(Boolean))];
  const q = (n: number) => Array(n).fill('?').join(',');
  const jobs = (await t.db.prepare(`SELECT j.id, j.number, j.title, j.status, j.req_date, j.req_start FROM jobs j WHERE j.site_id IN (${q(ids.length)}) ORDER BY j.req_date DESC, j.req_start DESC LIMIT 10`).bind(...ids).all<any>().catch(() => ({ results: [] as any[] }))).results;
  const seeContacts = ['owner', 'dispatcher', 'office', 'sales'].includes(t.role);
  const contacts = seeContacts && custIds.length ? (await t.db.prepare(`SELECT id, name, role, phone, email, customer_id FROM contacts WHERE customer_id IN (${q(custIds.length)}) ORDER BY last_touch DESC LIMIT 8`).bind(...custIds).all<any>().catch(() => ({ results: [] as any[] }))).results : [];
  const today = localToday(t.company.timezone);
  const next = jobs.filter((j: any) => String(j.req_date ?? '') >= today && !['complete', 'ticketed', 'invoiced', 'cancelled'].includes(j.status)).sort((a: any, b: any) => `${a.req_date} ${a.req_start}`.localeCompare(`${b.req_date} ${b.req_start}`))[0] ?? null;
  return { sites, jobs, contacts, next };
}

async function noteCount(t: Tenant, entity: string, id: string) {
  return (await t.db.prepare(`SELECT COUNT(*) n FROM comments WHERE entity=? AND entity_id=? AND deleted=0`).bind(entity, id).first<{ n: number }>().catch(() => null))?.n ?? 0;
}

async function licenseeContact(db: D1Database, ba?: string | null, name?: string | null) {
  const r = ba ? await db.prepare('SELECT ba_id, name, address, phone FROM licensees WHERE ba_id=?').bind(ba).first<any>().catch(() => null)
    : name ? await db.prepare('SELECT ba_id, name, address, phone FROM licensees WHERE UPPER(name)=UPPER(?) LIMIT 1').bind(name).first<any>().catch(() => null) : null;
  return r ? { ba_id: r.ba_id, name: r.name, address: r.address, phone: r.phone, source: 'AER ST104 licensee list (head office, not a field contact)' } : null;
}

async function nearbyPublic(t: Tenant, db: D1Database, at: { lat: number; lon: number }, skipFac?: string) {
  if (!isOilfield(t.settings)) return { facilities: [] as any[], spuds: [] as any[] };
  const since = new Date(Date.now() - 180 * 86400_000).toISOString().slice(0, 10);
  const [facs, spuds] = await Promise.all([
    db.prepare(`SELECT id, name, operator, type, subtype, status, lsd, lat, lon FROM facilities WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? LIMIT 300`).bind(at.lat - 0.03, at.lat + 0.03, at.lon - 0.05, at.lon + 0.05).all<any>().then(r => r.results).catch(() => [] as any[]),
    db.prepare(`SELECT uwi, licence, well_name, contractor, rig, activity_at, licensee, lat, lon FROM spuds WHERE activity_at >= ? AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? ORDER BY activity_at DESC LIMIT 40`).bind(since, at.lat - 0.09, at.lat + 0.09, at.lon - 0.15, at.lon + 0.15).all<any>().then(r => r.results).catch(() => [] as any[]),
  ]);
  return {
    facilities: facs.filter((f: any) => f.id !== skipFac && f.lat != null).map((f: any) => ({ id: f.id, name: f.name, operator: title(f.operator), kind: facKind(f.type), sub: title(f.subtype), active: /^active/i.test(f.status), lsd: f.lsd, lat: f.lat, lon: f.lon, km: +km(at, f).toFixed(1) })).filter((f: any) => f.km <= 3).sort((a: any, b: any) => a.km - b.km).slice(0, 8),
    spuds: spuds.filter((s: any) => s.lat != null).map((s: any) => ({ licence: s.licence, uwi: s.uwi, name: s.well_name, rig: [title(s.contractor), s.rig].filter(Boolean).join(' rig '), day: String(s.activity_at).slice(0, 10), licensee: title(s.licensee), lat: s.lat, lon: s.lon, km: +km(at, s).toFixed(1) })).filter((s: any) => s.km <= 10).slice(0, 6),
  };
}

const wellOut = (w: any) => ({ licence: w.licence, uwi: w.uwi || '', name: w.name || `Licence ${w.licence}`, licensee: w.licensee, status: w.licence_status, mode: w.mode || '', state: w.state, fluid: w.fluid || '', type: w.wtype || '', spud: w.spud_date || '', depth: w.depth != null ? Math.round(Number(w.depth)) : null, lsd: w.lsd });

/** Everything about one place, for the site panel. kind: pad | well | fac | lsd | site. */
sitemap.get('/place', async c => {
  const t = need(c, 'sitemap'); const db = c.env.DB;
  const kind = c.req.query('kind') ?? '', id = (c.req.query('id') ?? '').trim();
  if (!id) throw new Error('Pick a place on the map.');
  const energy = isOilfield(t.settings);
  if (!energy && ['pad', 'well', 'fac'].includes(kind)) return c.json({ error: 'That place isn’t part of your workspace.' }, 404);
  const src = { wells: 'AER ST37 list of wells', facilities: 'AER ST102 facility list', spuds: 'AER ST49 spud data', grid: 'Government of Alberta, Alberta Township System v4.1' };

  if (kind === 'pad' || kind === 'well') {
    const padKey = kind === 'pad' ? id : (await db.prepare('SELECT pad FROM wells WHERE licence=? OR uwi=?').bind(id, id).first<any>())?.pad;
    if (!padKey) return c.json({ error: 'No well with that licence or UWI.' }, 404);
    const wells = (await db.prepare(`SELECT *, ${STATE} state FROM wells WHERE pad=? ORDER BY spud_date DESC NULLS LAST, licence LIMIT 80`).bind(padKey).all<any>()).results;
    if (!wells.length) return c.json({ error: 'That pad has no wells on the current list.' }, 404);
    const at = { lat: wells.reduce((a: number, w: any) => a + Number(w.lat), 0) / wells.length, lon: wells.reduce((a: number, w: any) => a + Number(w.lon), 0) / wells.length };
    const counts: Record<string, number> = {}; for (const w of wells) counts[w.state] = (counts[w.state] ?? 0) + 1;
    const lead = wells.find((w: any) => w.state === 'producing') ?? wells[0];
    const [licensee, near, ours, notes] = await Promise.all([licenseeContact(db, lead.ba_id, lead.licensee), nearbyPublic(t, db, at), oursNear(t, at, { lsd: lead.lsd }), noteCount(t, 'pad', padKey)]);
    const licensees = [...new Set(wells.map((w: any) => w.licensee))];
    return c.json({
      kind: 'pad', id: padKey, entity: 'pad', title: wells.length > 1 ? `${wells.length}-well pad at ${lead.lsd}` : lead.name || `Licence ${lead.licence}`, lsd: lead.lsd, lat: +at.lat.toFixed(6), lon: +at.lon.toFixed(6),
      summary: { wells: wells.length, counts, licensees, fluid: [...new Set(wells.map((w: any) => w.fluid).filter(Boolean))] },
      focus: kind === 'well' ? id : null,
      wells: wells.map(wellOut), licensee, nearby: near, ours, notes,
      sources: [src.wells, licensee ? 'AER ST104 licensee list' : null, src.facilities, src.spuds].filter(Boolean),
    });
  }

  if (kind === 'fac') {
    const f = await db.prepare('SELECT * FROM facilities WHERE id=?').bind(id).first<any>();
    if (!f) return c.json({ error: 'No facility with that ID.' }, 404);
    const at = f.lat != null ? { lat: Number(f.lat), lon: Number(f.lon) } : null;
    const [licensee, near, ours, notes, wellsNear] = await Promise.all([
      licenseeContact(db, null, f.operator), at ? nearbyPublic(t, db, at, f.id) : { facilities: [], spuds: [] }, oursNear(t, at, { facilityId: f.id }), noteCount(t, 'facility', f.id),
      at ? db.prepare(`SELECT COUNT(*) n FROM wells WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? AND (${STATE})='producing'`).bind(at.lat - 0.009, at.lat + 0.009, at.lon - 0.015, at.lon + 0.015).first<any>().then(r => Number(r?.n ?? 0)).catch(() => 0) : 0,
    ]);
    const k = facKind(f.type);
    return c.json({
      kind: 'fac', id: f.id, entity: 'facility', title: f.name, lsd: f.lsd, lat: f.lat, lon: f.lon,
      facility: { id: f.id, name: f.name, operator: title(f.operator), kind: k, kindLabel: FAC_LABEL[k], sub: title(f.subtype), status: title(f.status), lsd: f.lsd },
      summary: { producingWithin1km: wellsNear }, licensee, nearby: near, ours, notes,
      sources: [src.facilities, licensee ? 'AER ST104 licensee list' : null, src.wells, src.spuds].filter(Boolean),
    });
  }

  if (kind === 'lsd') {
    const l = parseLsd(id); if (!l) throw new Error('Type an LSD like 10-09-053-13W5.');
    const loc = await lsdLocation(l); if (!loc) return c.json({ error: `${fmtLsd(l)} isn’t on the Alberta Township System grid.` }, 404);
    const label = l.quarter ? `${l.quarter}-${fmtLsd(l).slice(3)}` : fmtLsd(l);
    const [[x0, y0], [x1, y1]] = loc.corners;
    const [wells, near, ours, notes] = await Promise.all([
      !energy ? [] : db.prepare(`SELECT pad, COUNT(*) n, MAX(licensee) licensee, MIN(lsd) lsd, AVG(lat) lat, AVG(lon) lon FROM wells WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? GROUP BY pad LIMIT 40`).bind(y0, y1, x0, x1).all<any>().then(r => r.results).catch(() => [] as any[]),
      nearbyPublic(t, db, loc), oursNear(t, loc, { lsd: fmtLsd(l) }), noteCount(t, 'lsd', label),
    ]);
    return c.json({
      kind: 'lsd', id: label, entity: 'lsd', title: label, lsd: label, lat: loc.lat, lon: loc.lon, corners: loc.corners,
      pads: wells.map((p: any) => ({ id: p.pad, n: Number(p.n), licensee: p.licensee, lsd: p.lsd, lat: num(p.lat), lon: num(p.lon) })),
      nearby: near, ours, notes, sources: energy ? [src.grid, src.wells, src.facilities] : [src.grid],
    });
  }

  if (kind === 'site') {
    const s = await t.db.prepare('SELECT s.*, cu.name customer FROM sites s LEFT JOIN customers cu ON cu.id=s.customer_id WHERE s.id=?').bind(id).first<any>();
    if (!s) return c.json({ error: 'No site with that ID.' }, 404);
    const at = s.lat != null ? { lat: Number(s.lat), lon: Number(s.lon) } : null;
    const [near, ours, notes] = await Promise.all([at ? nearbyPublic(t, db, at, s.facility_id) : { facilities: [], spuds: [] }, oursNear(t, at, { siteId: s.id }), noteCount(t, 'site', s.id)]);
    return c.json({ kind: 'site', id: s.id, entity: 'site', title: `${s.customer ?? 'Site'} · ${s.name}`, lsd: s.lsd, lat: s.lat, lon: s.lon, site: { id: s.id, name: s.name, customer: s.customer, customer_id: s.customer_id, access_notes: s.access_notes, facility_id: s.facility_id }, nearby: near, ours, notes, sources: energy ? ['Your company records', src.facilities, src.spuds] : ['Your company records'] });
  }
  if (kind === 'yard') {
    const y = await t.db.prepare('SELECT * FROM yards WHERE id=?').bind(id).first<any>();
    if (!y || y.lat == null) return c.json({ error: 'That yard has no location yet. Add one in Settings, under Yards.' }, 404);
    const at = { lat: Number(y.lat), lon: Number(y.lon) };
    const [near, ours, notes] = await Promise.all([nearbyPublic(t, db, at), oursNear(t, at), noteCount(t, 'yard', y.id)]);
    return c.json({ kind: 'yard', id: y.id, entity: 'yard', title: y.name, lsd: '', lat: at.lat, lon: at.lon, yard: { id: y.id, name: y.name, address: y.address }, nearby: near, ours, notes, sources: energy ? [src.facilities, src.spuds] : [] });
  }

  // A point with no record behind it (a brief's area, a dropped pin): "lat,lon", with an optional label.
  if (kind === 'pt') {
    const [lat, lon] = id.split(',').map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('That point is not a GPS location.');
    const at = { lat, lon };
    const [near, ours] = await Promise.all([nearbyPublic(t, db, at), oursNear(t, at)]);
    return c.json({ kind: 'pt', id, entity: null, title: (c.req.query('label') ?? '').slice(0, 80) || `${lat.toFixed(5)}, ${lon.toFixed(5)}`, lsd: '', lat, lon, nearby: near, ours, notes: 0, sources: energy ? [src.facilities, src.spuds] : [] });
  }
  throw new Error('Unknown kind of place.');
});

/** The facility finder (Facilities folded into the Site map, 2026-12-07): facilities and recent rigs in view, with
 * type, operator, active-only and distance-from-your-yards filters, sorted by distance, operator or name. Distance is
 * from the nearest yard with a location, or from the middle of the map when no yard has one. */
sitemap.get('/facilities', async c => {
  const t = need(c, 'sitemap'); const db = c.env.DB; const q = c.req.query();
  if (!isOilfield(t.settings)) return c.json({ total: 0, capped: false, from: 'map', results: [] });
  const bb = bboxOf(q.bbox);
  const box = [bb.s, bb.n, bb.w, bb.e];
  const flt = await filtersOf(q, t);
  const kinds = String(q.fac ?? '').split(',').filter(Boolean);
  const wantRigs = kinds.includes('rig'), onlyRigs = wantRigs && kinds.every(k => k === 'rig');
  const active = q.active !== '0';
  const sort = ['dist', 'op', 'name'].includes(q.sort ?? '') ? q.sort : 'dist';
  const yards = (await t.db.prepare('SELECT name, lat, lon FROM yards WHERE lat IS NOT NULL').all<any>().catch(() => ({ results: [] as any[] }))).results
    .map((y: any) => ({ name: y.name, lat: Number(y.lat), lon: Number(y.lon) }));
  const mid = { lat: (bb.s + bb.n) / 2, lon: (bb.w + bb.e) / 2 };
  const dist = (p: { lat: number; lon: number }) => {
    if (!yards.length) return { km: km(mid, p), from: '' };
    let best = { km: Infinity, from: '' };
    for (const y of yards) { const d = km(y, p); if (d < best.km) best = { km: d, from: y.name }; }
    return best;
  };
  const rows: any[] = [];
  if (!onlyRigs) {
    const facs = (await db.prepare(`SELECT id, name, operator, type, subtype, status, lsd, lat, lon FROM facilities WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? ${active ? `AND UPPER(status) LIKE 'ACTIVE%'` : ''}${flt.facs.sql} LIMIT 3000`).bind(...box, ...flt.facs.args).all<any>()).results;
    for (const f of facs) if (f.lat != null) rows.push({ kind: 'fac', id: f.id, name: String(f.name ?? '').trim(), operator: title(f.operator), type: facKind(f.type), sub: title(f.subtype) || FAC_LABEL[facKind(f.type)], lsd: f.lsd ?? '', active: /^active/i.test(f.status), lat: Number(f.lat), lon: Number(f.lon) });
  }
  if (wantRigs) {
    const since = new Date(Date.now() - 120 * 86400_000).toISOString().slice(0, 10);
    const spuds = (await db.prepare(`SELECT uwi, licence, well_name, contractor, rig, activity_at, licensee, lat, lon FROM spuds WHERE activity_at >= ? AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?${flt.spuds.sql} ORDER BY activity_at DESC LIMIT 600`).bind(since, ...box, ...flt.spuds.args).all<any>().catch(() => ({ results: [] as any[] }))).results;
    for (const s of spuds) if (s.lat != null) rows.push({ kind: 'rig', id: s.licence, name: s.well_name || `Licence ${s.licence}`, operator: title(s.licensee), type: 'rig', sub: `Spudded ${String(s.activity_at).slice(0, 10)}${s.rig || s.contractor ? ` · ${[title(s.contractor), s.rig].filter(Boolean).join(' rig ')}` : ''}`, lsd: s.uwi ?? '', active: true, lat: Number(s.lat), lon: Number(s.lon) });
  }
  for (const r of rows) { const d = dist(r); r.km = +d.km.toFixed(1); r.from = d.from; }
  const by = sort === 'op' ? (a: any, b: any) => a.operator.localeCompare(b.operator) || a.name.localeCompare(b.name)
    : sort === 'name' ? (a: any, b: any) => a.name.localeCompare(b.name, 'en', { numeric: true })
    : (a: any, b: any) => a.km - b.km;
  rows.sort(by);
  return c.json({ total: rows.length, capped: rows.length >= 3000, from: yards.length ? 'yards' : 'map', results: rows.slice(0, 100) });
});

/** Where the map opens: around the company's own sites and yards. Null when none has a location yet. */
sitemap.get('/start', async c => {
  const t = need(c, 'sitemap');
  const b = await t.db.prepare(`SELECT MIN(lat) s, MAX(lat) n, MIN(lon) w, MAX(lon) e FROM (SELECT lat, lon FROM sites WHERE lat IS NOT NULL UNION ALL SELECT lat, lon FROM yards WHERE lat IS NOT NULL) x`).first<any>().catch(() => null);
  return c.json({ bounds: b?.s == null ? null : [[num(b.w), num(b.s)], [num(b.e), num(b.n)]] });
});

/** One box for everything: one of our sites or yards, or any address. Oilfield companies can also type an LSD, UWI,
 * licence, well, facility or operator. */
sitemap.get('/search', async c => {
  const t = need(c, 'sitemap'); const db = c.env.DB;
  const q = (c.req.query('q') ?? '').trim().slice(0, 80);
  if (q.length < 2) return c.json({ results: [] });
  const results: any[] = [];
  const l = parseLsd(q);
  if (l) {
    const loc = await lsdLocation(l);
    const label = l.quarter ? `${l.quarter}-${fmtLsd(l).slice(3)}` : fmtLsd(l);
    if (loc) results.push({ kind: 'lsd', id: label, label, sub: 'Legal subdivision', lat: loc.lat, lon: loc.lon });
  }
  const up = q.toUpperCase(), like = `%${up}%`;
  // A UWI or LSD typed in any form also finds wells whose UWI names that location (UWI is 00/LS-SC-TWP-RGWM/0).
  const uwiLoc = l && !l.quarter ? `%/${fmtLsd(l)}/%` : '__none__';
  const energy = isOilfield(t.settings);
  const [wells, facs, lic, sites] = await Promise.all([
    !energy ? [] as any[] : db.prepare(`SELECT licence, uwi, name, licensee, lsd, lat, lon, pad FROM wells WHERE licence=? OR UPPER(uwi) LIKE ? OR UPPER(uwi) LIKE ? OR UPPER(name) LIKE ? ORDER BY CASE WHEN licence=? THEN 0 ELSE 1 END LIMIT 8`).bind(q.padStart(7, '0'), `%${up.replace(/^1\d\d\//, '')}%`, uwiLoc, like, q.padStart(7, '0')).all<any>().then(r => r.results).catch(() => [] as any[]),
    !energy ? [] as any[] : db.prepare(`SELECT id, name, operator, type, lsd, lat, lon FROM facilities WHERE lat IS NOT NULL AND (UPPER(id)=? OR UPPER(name) LIKE ?) ORDER BY CASE WHEN UPPER(status) LIKE 'ACTIVE%' THEN 0 ELSE 1 END LIMIT 6`).bind(up, like).all<any>().then(r => r.results).catch(() => [] as any[]),
    energy && up.length >= 3 ? db.prepare(`SELECT licensee, COUNT(*) n, MIN(lat) s, MAX(lat) n2, MIN(lon) w, MAX(lon) e FROM wells WHERE UPPER(licensee) LIKE ? AND (${STATE}) IN ('producing','suspended','drilling') GROUP BY licensee ORDER BY COUNT(*) DESC LIMIT 4`).bind(like).all<any>().then(r => r.results).catch(() => [] as any[]) : [],
    t.db.prepare(`SELECT s.id, s.name, s.lsd, s.lat, s.lon, cu.name customer FROM sites s LEFT JOIN customers cu ON cu.id=s.customer_id WHERE s.lat IS NOT NULL AND (UPPER(s.name) LIKE ? OR UPPER(s.lsd) LIKE ? OR UPPER(cu.name) LIKE ?) LIMIT 6`).bind(like, like, like).all<any>().then(r => r.results).catch(() => [] as any[]),
  ]);
  for (const o of lic) results.push({ kind: 'licensee', id: o.licensee, label: o.licensee, sub: `${Number(o.n).toLocaleString('en-CA')} standing wells`, bounds: [[num(o.w), num(o.s)], [num(o.e), num(o.n2)]] });
  for (const s of sites) results.push({ kind: 'site', id: s.id, label: `${s.customer ?? 'Site'} · ${s.name}`, sub: `Your site · ${s.lsd || ''}`.trim(), lat: s.lat, lon: s.lon });
  if (!results.length || (!energy && !l)) {
    const yards = (await t.db.prepare('SELECT id, name, address, lat, lon FROM yards WHERE lat IS NOT NULL AND (UPPER(name) LIKE ? OR UPPER(address) LIKE ?) LIMIT 4').bind(like, like).all<any>().catch(() => ({ results: [] as any[] }))).results;
    for (const y of yards) results.push({ kind: 'yard', id: y.id, label: y.name, sub: `Your location · ${y.address ?? ''}`.replace(/ · $/, ''), lat: num(y.lat), lon: num(y.lon) });
  }
  // Any address, once nothing of the company's own matches. An LSD was already answered above.
  if (!results.length && !l && !wells.length && !facs.length && q.length >= 3) {
    for (const p of await findPlaces(c.env, q, countryOf(t.company.timezone))) results.push({ kind: 'pt', id: `${p.lat},${p.lon}`, label: p.label, sub: 'Address', lat: p.lat, lon: p.lon });
  }
  for (const w of wells) results.push({ kind: 'well', id: w.licence, label: w.name || `Licence ${w.licence}`, sub: `${w.uwi || w.lsd} · ${w.licensee}`, lat: num(w.lat), lon: num(w.lon) });
  for (const f of facs) results.push({ kind: 'fac', id: f.id, label: f.name, sub: `${FAC_LABEL[facKind(f.type)]} · ${title(f.operator)} · ${f.lsd ?? ''}`, lat: f.lat, lon: f.lon });
  return c.json({ results: results.slice(0, 20) });
});

// ---------------- imagery tags (R2 deploy 4) ----------------
// People mark what they see on the satellite picture. A tag stays "not confirmed" until a second person, or the owner
// or dispatch, confirms it. Automatic image reading waits for a cost check (Rylee, 2026-12-05).
const TAGS = ['Entrance', 'Gate', 'Parking', 'Loading area', 'Building', 'Storage', 'Power line', 'Tank', 'Water', 'Hazard', 'Other'];
const ENERGY_TAGS = ['Tank', 'Pump jack', 'Wellhead', 'Flare stack', 'Separator or building', 'Pond or pit', 'Lease road', 'Gate', 'Power line', 'Pipeline marker', 'Other'];
const tagsFor = (t: Tenant) => (isOilfield(t.settings) ? ENERGY_TAGS : TAGS);
const tagOut = (x: any) => ({ id: x.id, lat: x.lat, lon: x.lon, tag: x.tag, note: x.note, by: x.created_name, at: x.created_at, confirmed: !!x.confirmed_name, confirmedBy: x.confirmed_name ?? null, mine: false });

sitemap.get('/tags', async c => {
  const t = need(c, 'sitemap'); const u = c.get('user');
  const lat = Number(c.req.query('lat')), lon = Number(c.req.query('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('Pick a place on the map.');
  const rows = (await t.db.prepare('SELECT * FROM imagery_tags WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? ORDER BY created_at DESC LIMIT 40').bind(lat - 0.0025, lat + 0.0025, lon - 0.004, lon + 0.004).all<any>()).results;
  return c.json({ kinds: tagsFor(t), tags: rows.map((x: any) => ({ ...tagOut(x), mine: x.created_by === u.id, km: +km({ lat, lon }, x).toFixed(2) })) });
});

sitemap.post('/tags', async c => {
  const t = need(c, 'sitemap'); const u = c.get('user');
  const b = await c.req.json<any>();
  const lat = Number(b.lat), lon = Number(b.lon), tag = String(b.tag ?? '');
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('Pick a spot on the map to tag.');
  if (!tagsFor(t).includes(tag)) throw new Error('Pick what you see from the list.');
  const id = crypto.randomUUID();
  await t.db.prepare('INSERT INTO imagery_tags (id,lat,lon,tag,note,created_by,created_name,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(id, +lat.toFixed(6), +lon.toFixed(6), tag, askText(b.note), u.id, t.actor, new Date().toISOString()).run();
  return c.json({ ok: true, id });
});

sitemap.post('/tags/:id/confirm', async c => {
  const t = need(c, 'sitemap'); const u = c.get('user');
  const x = await t.db.prepare('SELECT * FROM imagery_tags WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!x) return c.json({ error: 'That tag is gone.' }, 404);
  if (x.created_by === u.id && !['owner', 'dispatcher'].includes(t.role)) return c.json({ error: 'Someone else confirms your tag, or the owner or dispatch.' }, 403);
  await t.db.prepare('UPDATE imagery_tags SET confirmed_by=?, confirmed_name=?, confirmed_at=? WHERE id=?').bind(u.id, t.actor, new Date().toISOString(), x.id).run();
  return c.json({ ok: true });
});

sitemap.delete('/tags/:id', async c => {
  const t = need(c, 'sitemap'); const u = c.get('user');
  const x = await t.db.prepare('SELECT created_by FROM imagery_tags WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!x) return c.json({ ok: true });
  if (x.created_by !== u.id && t.role !== 'owner') return c.json({ error: 'Only the person who tagged it, or the owner, can remove a tag.' }, 403);
  await t.db.prepare('DELETE FROM imagery_tags WHERE id=?').bind(c.req.param('id')).run();
  return c.json({ ok: true });
});
