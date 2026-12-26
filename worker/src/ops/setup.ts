// Setting a company up without help: locations with a real location, new unit types, the company's own logo, and the
// "Set up your company" checklist on the owner's Home. Company details, areas on/off and the time zone are saved
// through PATCH /api/ops/settings (routes.ts). Permissions are enforced here with need().
import { keepVersion } from './versions';
import { deskWork } from './words';
import { Hono } from 'hono';
import type { Env } from '../env';
import { need, type Tenant } from './tenant';
import { logEvent } from './timeline';
import { standardCode } from './unitneeds';
import { licenceClasses } from './rules';
import { isGst5 } from './tax';
import { companyTax } from './companytax';
import { typed, words } from '../asktext';
import { AGENT } from '../brand.ts';

type Ctx = { Bindings: Env; Variables: any };
import { countryIn, countryOf } from '../country';
export const setup = new Hono<Ctx>();

const str = typed;
const fail = (msg: string, status = 400) => Object.assign(new Error(msg), { status });
const coord = (v: unknown, lo: number, hi: number) => { const n = Number(v); return v === '' || v == null || !Number.isFinite(n) || n < lo || n > hi ? null : +n.toFixed(6); };
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);

export interface Place { label: string; lat: number; lon: number; source: string }

/** Up to 5 places for an address or a town. It is looked
 *  up in the country it names, else the company's own; the whole world only when that finds nothing, because every country has a
 *  Main Street. Azure Maps "Get Search Address" 1.0: countrySet limits the search to those countries, and is left out for all. */
export async function findPlaces(env: Env, q: string, country = 'CA'): Promise<Place[]> {
  if (!env.MAPS_KEY) return [];
  const look = async (only: string): Promise<Place[]> => {
    const u = `${env.MAPS_URL || 'https://atlas.microsoft.com'}/search/address/json?api-version=1.0${only && `&countrySet=${only}`}&limit=5&query=${encodeURIComponent(q)}&subscription-key=${env.MAPS_KEY}`;
    try {
      const j = await (await fetch(u, { signal: AbortSignal.timeout(6000) })).json() as any;
      return (j.results ?? []).map((r: any) => ({ label: [r.address?.freeformAddress ?? q, r.address?.countryCode && r.address.countryCode !== country ? r.address.country : ''].filter(Boolean).join(', '), lat: +r.position.lat.toFixed(6), lon: +r.position.lon.toFixed(6), source: 'Azure Maps' }));
    } catch { return []; }
  };
  const near = await look(countryIn(q) || country); return near.length ? near : look('');
}

setup.get('/places', async c => {
  need(c, 'fleet.write');
  const q = str(c.req.query('q'), 200);
  if (q.length < 3) return c.json({ places: [] });
  return c.json({ places: await findPlaces(c.env, q, countryOf(c.get('tenant').company.timezone)) });
});

// ---------------- locations ----------------
async function yardBody(c: any, b: any) {
  const name = str(b.name, 80);
  if (!name) throw fail('Give the location a name, like "Main shop".');
  const address = words(b.address);
  let lat = coord(b.lat, -90, 90), lon = coord(b.lon, -180, 180), found = '';   // found: the address the map picked, so a wrong one is noticed
  if ((lat == null || lon == null) && address) {
    const [p] = await findPlaces(c.env, address, countryOf(c.get('tenant').company.timezone));
    if (p) { lat = p.lat; lon = p.lon; found = p.label; }
  }
  return { name, address, lat, lon, found };
}

/** Every location on the map: directions links start at the nearest one. Any role may read it. */
setup.get('/yards', async c => {
  const t = c.get('tenant') as Tenant;
  return c.json({ yards: (await t.db.prepare('SELECT id, name, lat, lon FROM yards WHERE lat IS NOT NULL ORDER BY name').all<any>()).results });
});
setup.post('/yards', async c => {
  const t = need(c, 'fleet.write');
  const y = await yardBody(c, await c.req.json<any>());
  const id = `y-${slug(y.name) || 'yard'}-${crypto.randomUUID().slice(0, 4)}`;
  await t.db.prepare('INSERT INTO yards (id,name,address,lat,lon,sample) VALUES (?,?,?,?,?,0)').bind(id, y.name, y.address, y.lat, y.lon).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Location added: ${y.name}`, body: y.lat == null ? 'No location found yet: drive times from this location are off until it has one.' : y.address, links: [] });
  return c.json({ id, ...y, located: y.lat != null });
});

setup.patch('/yards/:id', async c => {
  const t = need(c, 'fleet.write');
  const cur = await t.db.prepare('SELECT * FROM yards WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!cur) throw fail('That location is gone.', 404);
  const b = await c.req.json<any>();
  const y = await yardBody(c, { name: b.name ?? cur.name, address: b.address ?? cur.address, lat: b.lat === undefined && b.address === undefined ? cur.lat : b.lat, lon: b.lon === undefined && b.address === undefined ? cur.lon : b.lon });
  await t.db.prepare('UPDATE yards SET name=?, address=?, lat=?, lon=? WHERE id=?').bind(y.name, y.address, y.lat, y.lon, cur.id).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Location changed: ${y.name}`, body: y.address, links: [] });
  return c.json({ id: cur.id, ...y, located: y.lat != null });
});

setup.delete('/yards/:id', async c => {
  const t = need(c, 'fleet.write');
  const id = c.req.param('id');
  const used = await t.db.prepare(`SELECT (SELECT COUNT(*) FROM units WHERE yard_id=? AND status<>'retired') units, (SELECT COUNT(*) FROM people WHERE yard_id=? AND status<>'inactive') people`).bind(id, id).first<any>();
  const n = Number(used?.units ?? 0) + Number(used?.people ?? 0);
  if (n) throw fail(`${Number(used.units)} vehicles and ${Number(used.people)} people are based at this location. Move them to another location first.`);
  const y = await t.db.prepare('SELECT name FROM yards WHERE id=?').bind(id).first<any>();
  await keepVersion(t.db, 'yards', id, 'remove', t.actor, 'Removed');
  await t.db.prepare('DELETE FROM yards WHERE id=?').bind(id).run();
  if (y) await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Location removed: ${y.name}`, body: '', links: [] });
  return c.json({ ok: true });
});

// ---------------- unit types ----------------
setup.post('/types', async c => {
  const t = need(c, 'fleet.write');
  const b = await c.req.json<any>();
  const label = str(b.label, 60);
  if (!label) throw fail('Name the unit type, like "Service van" or "Skid steer".');
  const plain = slug(label), std = standardCode(label);
  if (!plain) throw fail('Use letters or numbers in the name.');
  const code = std && !(await t.db.prepare('SELECT 1 AS ok FROM unit_types WHERE code=?').bind(std).first()) ? std : plain;
  if (await t.db.prepare('SELECT 1 AS ok FROM unit_types WHERE code=? OR LOWER(label)=LOWER(?)').bind(code, label).first()) throw fail(`There is already a unit type called ${label}.`);
  const tickets = (Array.isArray(b.tickets) ? b.tickets : String(b.tickets ?? '').split(',')).map((x: unknown) => str(x, 60)).filter(Boolean);
  const powered = b.powered === false || b.powered === 0 ? 0 : 1;
  const sort = Number((await t.db.prepare('SELECT MAX(sort) AS s FROM unit_types').first<any>())?.s ?? 0) + 10;
  await t.db.prepare('INSERT INTO unit_types (code,label,licence_class,air_brake,tickets,crew_size,powered,sort) VALUES (?,?,?,?,?,?,?,?)')
    .bind(code, label, Math.min(7, Math.max(0, Number(b.licence_class ?? (licenceClasses(t.settings, t.company.timezone) ? 5 : 0)) || 0)), b.air_brake ? 1 : 0, JSON.stringify(tickets), Math.min(60, Math.max(0, Number(b.crew_size ?? 1) || 0)), powered, sort).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Unit type added: ${label}`, body: tickets.length ? `Needs ${tickets.join(', ')}` : '', links: [] });
  return c.json({ code, label });
});

// Remove a unit type the company does not run. Refused while a vehicle or a price book rate still uses it.
setup.delete('/types/:code', async c => {
  const t = need(c, 'fleet.write');
  const cur = await t.db.prepare('SELECT code,label FROM unit_types WHERE code=?').bind(c.req.param('code')).first<any>();
  if (!cur) throw fail('That unit type is already gone.');
  const units = Number((await t.db.prepare('SELECT COUNT(*) AS n FROM units WHERE type=?').bind(cur.code).first<any>())?.n ?? 0);
  if (units) throw fail(`${units} unit${units === 1 ? ' is' : 's are'} set up as ${cur.label}. Change ${units === 1 ? 'its' : 'their'} type first, then remove this one.`);
  const rates = Number((await t.db.prepare('SELECT COUNT(*) AS n FROM price_items WHERE unit_type=?').bind(cur.code).first<any>())?.n ?? 0);
  if (rates) throw fail(`${rates} price book rate${rates === 1 ? ' is' : 's are'} for ${cur.label}. Remove ${rates === 1 ? 'it' : 'them'} from the price book first.`);
  await t.db.prepare('DELETE FROM unit_types WHERE code=?').bind(cur.code).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Unit type removed: ${cur.label}`, body: '', links: [] });
  return c.json({ ok: true });
});

// ---------------- logo (stored in the company's settings; never sent with meta) ----------------
const LOGO_MAX = 300_000;   // characters of data URL, about 220 KB of image
setup.get('/logo', async c => {
  const t = need(c, 'ops.read');
  const row = await c.env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first<any>();
  let logo = '';
  try { logo = JSON.parse(row?.settings || '{}').logo ?? ''; } catch { /* none */ }
  const m = /^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,([A-Za-z0-9+/=]+)$/.exec(logo);
  if (!m) return c.body(null, 404);
  const bytes = Uint8Array.from(atob(m[2]), ch => ch.charCodeAt(0));
  return new Response(bytes, { headers: { 'content-type': m[1], 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } });
});

async function saveSettings(c: any, t: Tenant, patch: (s: any) => void) {
  const row = await c.env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first();
  let s: any = {};
  try { s = JSON.parse(row?.settings || '{}'); } catch { /* start fresh */ }
  patch(s);
  await c.env.DB.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify(s), t.company.id).run();
}

setup.put('/logo', async c => {
  const t = need(c, 'admin');
  const { data } = await c.req.json<{ data?: string }>();
  const v = String(data ?? '');
  if (!/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(v)) throw fail('Use a PNG, JPG, WebP or SVG image.');
  if (v.length > LOGO_MAX) throw fail('That image is too large. Use one under 200 KB.');
  await saveSettings(c, t, s => { s.logo = v; });
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: 'Company logo changed', body: '', links: [] });
  return c.json({ ok: true });
});

setup.delete('/logo', async c => {
  const t = need(c, 'admin');
  await saveSettings(c, t, s => { delete s.logo; });
  return c.json({ ok: true });
});

// ---------------- the checklist ----------------
/** What a new company still has to set up. Every line is computed from its own records; nothing is stored. */
setup.get('/checklist', async c => {
  const t = need(c, 'admin');
  const db = t.db;
  const n = async (sql: string) => Number((await db.prepare(sql).first<any>().catch(() => null))?.n ?? 0);
  const [yards, located, units, people, customers, prices, jobs, invoices, members, invites] = await Promise.all([
    n('SELECT COUNT(*) n FROM yards WHERE sample=0'),
    n('SELECT COUNT(*) n FROM yards WHERE sample=0 AND lat IS NOT NULL'),
    n(`SELECT COUNT(*) n FROM units WHERE sample=0 AND status<>'retired'`),
    n(`SELECT COUNT(*) n FROM people WHERE sample=0 AND status<>'inactive'`),
    n('SELECT COUNT(*) n FROM customers WHERE sample=0'),
    n('SELECT COUNT(*) n FROM price_items WHERE sample=0'),
    n('SELECT COUNT(*) n FROM jobs WHERE sample=0'),
    n('SELECT COUNT(*) n FROM invoices WHERE sample=0'),
    Number((await c.env.DB.prepare('SELECT COUNT(*) n FROM memberships WHERE company_id=?').bind(t.company.id).first<any>())?.n ?? 0),
    Number((await c.env.DB.prepare('SELECT COUNT(*) n FROM company_invites WHERE company_id=?').bind(t.company.id).first<any>())?.n ?? 0),
  ]);
  const s: any = t.settings, tax = await companyTax(t);
  const d = s.details ?? {};
  const profile = s.profile ?? {};
  const steps = [
    { key: 'details', label: 'Company details for invoices', hint: isGst5(tax) ? 'Legal name, address, GST number and payment terms print on every invoice.' : `Legal name, address${tax.rate == null ? ', the tax you charge' : ''} and payment terms print on every invoice.`, done: !!(d.legalName && d.address && tax.rate != null), to: '/settings#company' },
    { key: 'profile', label: `Describe the company for ${AGENT}`, hint: `What you do and who for. ${AGENT}, the brief and reports use it.`, done: !!(profile.about || profile.services), to: '/settings#profile' },
    // A company that works at desks is never sent to add locations and vehicles; the screens are under Add if it has them.
    ...(deskWork(s) && !yards ? [] : [{ key: 'yards', label: 'Add your locations', hint: located < yards ? 'A location has no address yet: drive times need one.' : 'Where people and vehicles start from. Drive times and suggestions use them.', done: yards > 0 && located === yards, to: '/settings#yards' }]),
    ...(deskWork(s) && !units ? [] : [{ key: 'units', label: 'Add vehicles and equipment', hint: 'One at a time on Fleet, or import a spreadsheet.', done: units > 0, to: '/fleet' }]),
    { key: 'people', label: 'Add your people', hint: 'Names, what they do, and any licences or certificates they need.', done: people > 0, to: '/people' },
    { key: 'invite', label: 'Invite your team to sign in', hint: 'Everyone gets their own sign-in and sees only what their role allows.', done: members > 1 || invites > 0, to: '/settings#team' },
    { key: 'customers', label: 'Add customers', hint: 'Who you work for, with billing email and terms.', done: customers > 0, to: '/customers' },
    { key: 'prices', label: 'Set up your price book', hint: 'What you charge, used on quotes and invoices.', done: prices > 0, to: '/prices' },
    { key: 'job', label: 'Book your first job', hint: 'Create a job and put people on it from the board.', done: jobs > 0, to: '/jobs' },
    { key: 'invoice', label: 'Send your first invoice', hint: 'Approve the work that was done, then invoice it.', done: invoices > 0, to: '/invoices' },
  ];
  return c.json({ steps, done: steps.filter(x => x.done).length, total: steps.length, hidden: !!s.setupHidden });
});
