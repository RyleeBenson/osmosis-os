// Site map: one satellite map and side panel for every location in a company's workspace: its customers' sites, today's
// jobs, its own locations, and what the team marked on the picture. Contacts and notes come with each place.
import { Hono } from 'hono';
import type { Env } from '../env';
import { need, type Tenant } from './tenant';
import { localToday } from './sample';
import { askText } from '../asktext';
import { isOilfield } from './words';
import { ENERGY_TAGS } from '../energy/starters';
import { findPlaces } from './setup';
import { countryOf } from '../country';

type Ctx = { Bindings: Env; Variables: any };
export const sitemap = new Hono<Ctx>();

const KM = 111.32;
const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const dx = (a.lon - b.lon) * KM * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180), dy = (a.lat - b.lat) * KM;
  return Math.sqrt(dx * dx + dy * dy);
};
const num = (v: unknown) => (v == null || v === '' ? null : Number(v));

const bboxOf = (raw: string | undefined) => {
  const b = String(raw ?? '').split(',').map(Number);
  if (b.length !== 4 || !b.every(Number.isFinite)) throw Object.assign(new Error('Move the map to load sites.'), { status: 400 });
  const [w, s, e, n] = b;
  return { w: Math.max(w, -180), s: Math.max(s, -85), e: Math.min(e, 180), n: Math.min(n, 85) };
};

/** What's on the map in view: the company's sites, today's jobs, its own locations and the team's tags. */
sitemap.get('/features', async c => {
  const t = need(c, 'sitemap');
  const bb = bboxOf(c.req.query('bbox'));
  const z = Math.max(4, Math.min(18, Number(c.req.query('z') ?? 8)));
  const show = new Set((c.req.query('show') ?? 'ours').split(','));
  const box = [bb.s, bb.n, bb.w, bb.e];
  const out: any = { zoom: z, ours: [], yards: [], jobs: [], tags: [] };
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
async function oursNear(t: Tenant, at: { lat: number; lon: number } | null, opts: { siteId?: string } = {}) {
  const conds: string[] = [], args: any[] = [];
  if (at) { conds.push('(s.lat BETWEEN ? AND ? AND s.lon BETWEEN ? AND ?)'); args.push(at.lat - 0.004, at.lat + 0.004, at.lon - 0.0065, at.lon + 0.0065); }
  if (opts.siteId) { conds.push('s.id=?'); args.push(opts.siteId); }
  if (!conds.length) return { sites: [], jobs: [], contacts: [] };
  const sites = (await t.db.prepare(`SELECT s.id, s.name, s.lsd, s.lat, s.lon, s.access_notes, s.customer_id, cu.name customer FROM sites s LEFT JOIN customers cu ON cu.id=s.customer_id WHERE ${conds.join(' OR ')} LIMIT 20`).bind(...args).all<any>().catch(() => ({ results: [] as any[] }))).results
    .filter((s: any) => !at || s.id === opts.siteId || (s.lat != null && km(at, s) <= 0.4));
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

/** Everything about one place, for the side panel. kind: site | yard | pt. */
sitemap.get('/place', async c => {
  const t = need(c, 'sitemap');
  const kind = c.req.query('kind') ?? '', id = (c.req.query('id') ?? '').trim();
  if (!id) throw new Error('Pick a place on the map.');
  if (kind === 'site') {
    const s = await t.db.prepare('SELECT s.*, cu.name customer FROM sites s LEFT JOIN customers cu ON cu.id=s.customer_id WHERE s.id=?').bind(id).first<any>();
    if (!s) return c.json({ error: 'No site with that ID.' }, 404);
    const at = s.lat != null ? { lat: Number(s.lat), lon: Number(s.lon) } : null;
    const [ours, notes] = await Promise.all([oursNear(t, at, { siteId: s.id }), noteCount(t, 'site', s.id)]);
    return c.json({ kind: 'site', id: s.id, entity: 'site', title: `${s.customer ?? 'Site'} · ${s.name}`, lsd: s.lsd, lat: s.lat, lon: s.lon, site: { id: s.id, name: s.name, customer: s.customer, customer_id: s.customer_id, access_notes: s.access_notes }, ours, notes });
  }
  if (kind === 'yard') {
    const y = await t.db.prepare('SELECT * FROM yards WHERE id=?').bind(id).first<any>();
    if (!y || y.lat == null) return c.json({ error: 'That location isn’t on the map yet. Add its address in Settings.' }, 404);
    const at = { lat: Number(y.lat), lon: Number(y.lon) };
    const [ours, notes] = await Promise.all([oursNear(t, at), noteCount(t, 'yard', y.id)]);
    return c.json({ kind: 'yard', id: y.id, entity: 'yard', title: y.name, lsd: '', lat: at.lat, lon: at.lon, yard: { id: y.id, name: y.name, address: y.address }, ours, notes });
  }

  // A point with no record behind it (an address, a dropped pin): "lat,lon", with an optional label.
  if (kind === 'pt') {
    const [lat, lon] = id.split(',').map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('That point is not a GPS location.');
    const at = { lat, lon };
    const ours = await oursNear(t, at);
    return c.json({ kind: 'pt', id, entity: null, title: (c.req.query('label') ?? '').slice(0, 80) || `${lat.toFixed(5)}, ${lon.toFixed(5)}`, lsd: '', lat, lon, ours, notes: 0 });
  }
  throw new Error('Unknown kind of place.');
});

/** Where the map opens: around the company's own sites and locations. Null when none has a location yet. */
sitemap.get('/start', async c => {
  const t = need(c, 'sitemap');
  const b = await t.db.prepare(`SELECT MIN(lat) s, MAX(lat) n, MIN(lon) w, MAX(lon) e FROM (SELECT lat, lon FROM sites WHERE lat IS NOT NULL UNION ALL SELECT lat, lon FROM yards WHERE lat IS NOT NULL) x`).first<any>().catch(() => null);
  return c.json({ bounds: b?.s == null ? null : [[num(b.w), num(b.s)], [num(b.e), num(b.n)]] });
});

/** One box for everything: a customer's site, one of our locations, or any address. */
sitemap.get('/search', async c => {
  const t = need(c, 'sitemap');
  const q = (c.req.query('q') ?? '').trim().slice(0, 80);
  if (q.length < 2) return c.json({ results: [] });
  const results: any[] = [];
  const like = `%${q.toUpperCase()}%`;
  const sites = (await t.db.prepare(`SELECT s.id, s.name, s.lsd, s.lat, s.lon, cu.name customer FROM sites s LEFT JOIN customers cu ON cu.id=s.customer_id WHERE s.lat IS NOT NULL AND (UPPER(s.name) LIKE ? OR UPPER(s.lsd) LIKE ? OR UPPER(cu.name) LIKE ?) LIMIT 6`).bind(like, like, like).all<any>().catch(() => ({ results: [] as any[] }))).results;
  for (const s of sites) results.push({ kind: 'site', id: s.id, label: `${s.customer ?? 'Site'} · ${s.name}`, sub: `Your site · ${s.lsd || ''}`.replace(/ · $/, ''), lat: s.lat, lon: s.lon });
  const yards = (await t.db.prepare('SELECT id, name, address, lat, lon FROM yards WHERE lat IS NOT NULL AND (UPPER(name) LIKE ? OR UPPER(address) LIKE ?) LIMIT 4').bind(like, like).all<any>().catch(() => ({ results: [] as any[] }))).results;
  for (const y of yards) results.push({ kind: 'yard', id: y.id, label: y.name, sub: `Your location · ${y.address ?? ''}`.replace(/ · $/, ''), lat: num(y.lat), lon: num(y.lon) });
  // Any address, once nothing of the company's own matches.
  if (!results.length && q.length >= 3) {
    for (const p of await findPlaces(c.env, q, countryOf(t.company.timezone))) results.push({ kind: 'pt', id: `${p.lat},${p.lon}`, label: p.label, sub: 'Address', lat: p.lat, lon: p.lon });
  }
  return c.json({ results: results.slice(0, 20) });
});

// ---------------- imagery tags ----------------
// People mark what they see on the satellite picture. A tag stays "not confirmed" until a second person, or the owner
// or a scheduler, confirms it.
const TAGS = ['Entrance', 'Gate', 'Parking', 'Loading area', 'Building', 'Storage', 'Power line', 'Tank', 'Water', 'Hazard', 'Other'];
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
  if (x.created_by === u.id && !['owner', 'dispatcher'].includes(t.role)) return c.json({ error: 'Someone else confirms your tag, or the owner or a scheduler.' }, 403);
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
