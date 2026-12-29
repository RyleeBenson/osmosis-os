// A company's website, put together from a version's files and its records as they are right now: for the owner's preview, for the
// download, and for a web host. Nobody has to be signed in for the records to be read, so only what the owner agreed to on the
// plan is ever read (site.ts), and straight from the two places a site may show: the company's own lists and its price book.
import { nameOf } from './doubts';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Env } from '../../env';
import type { Tenant } from '../tenant';
import { withDueValues, type Field } from '../viewspec';
import { applyDated } from '../tickets';
import { localToday } from '../sample';
import { tenantFor } from '../../brief';
import { getFile } from '../../files';
import { Zip } from '../../zip';
import { assemble, canShow, companyData, cut, type Show, type SiteFile, type SiteInfo } from './site';
import { brandOf } from './film';
import { under, type Row, type SiteData } from './sitefill';

/** As many records of one list as a site is filled with. A web host takes 20,000 files, and each record can have a page. */
export const ROWS_MOST = 5000;
/** The rows of one list, whoever is asking. A list that is gone has none. The price book gives the standard rates only: a rate
 *  agreed with one customer, and that customer's name, never leave this function. */
export async function listFor(db: D1Database, list: string, today: string): Promise<Row[]> {
  if (!canShow(list)) return [];
  if (list === 'core:price_book') { const items = (await db.prepare("SELECT * FROM price_items WHERE active=1 AND (customer_id IS NULL OR customer_id='') ORDER BY kind, code").all<any>()).results; await applyDated(db, items, today); return items.map(i => ({ id: i.id, label: i.label, code: i.code, rate: i.rate, uom: i.uom, kind: i.kind })); }
  const cat = await db.prepare('SELECT fields FROM custom_categories WHERE id=? AND archived=0').bind(list.slice(4)).first<any>(); if (!cat) return [];
  const fields = JSON.parse(cat.fields || '[]') as Field[], rows = (await db.prepare(`SELECT id, data, created_at FROM custom_records WHERE category_id=? ORDER BY created_at DESC, id LIMIT ${ROWS_MOST}`).bind(list.slice(4)).all<any>()).results;
  return rows.map(r => ({ ...withDueValues(fields, JSON.parse(r.data || '{}'), today), id: r.id, __at: r.created_at }));
}
/** Something added to a list after the site was made waits until its photos are ready, or an owner says it goes up without any:
 *  a site that shows a photo of everything never shows one thing bare. Answers whether a record of a list has to wait. */
export function waiter(v: any): (as: string, r: Row) => boolean {
  const since = String(siteOf(v)?.since || v.created_at || ''); let p: any = {}; try { p = JSON.parse(JSON.parse(v.files)['src/photos.json'] ?? '{}'); } catch { /* it shows no photos */ }
  return (as, r) => !!since && !!p[as]?.of && String(r.__at ?? '') > since && !Object.prototype.hasOwnProperty.call(p[as].of, String((p[as].by === '__id' ? r.id : r[p[as].by]) ?? ''));
}
/** skip: what waits for its photos (waiter). */
export async function dataFor(t: Tenant, shows: Show[], details: string[], skip: (as: string, r: Row) => boolean = () => false): Promise<SiteData & { logo: string }> {
  const d = companyData(t.company.name, t.settings.details, brandOf(t.company.name, t.settings), details), today = localToday(t.company.timezone);
  for (const s of shows) d.lists[s.as] = cut(s, (await listFor(t.db, s.list, today)).filter(r => !skip(s.as, r)));
  return d;
}
export const siteOf = (v: any): SiteInfo | null => { try { return JSON.parse(v.touches || '{}').site ?? null; } catch { return null; } };
/** What is on the site with no photo of its own, by name: the owner can take one, or leave the thing off. few: what has that many or
 *  fewer, told only when others have more, so it looks bare beside them. */
export async function noPhoto(t: Tenant, v: any, few = 0): Promise<string[]> {
  const s = siteOf(v); if (!s) return []; let p: any; try { p = JSON.parse(JSON.parse(v.files)['src/photos.json'] ?? '{}'); } catch { return []; } const out: string[] = [], today = localToday(t.company.timezone), hold = waiter(v);
  const good = (l: any) => (Array.isArray(l) ? l : []).filter((q: any) => s.media[q?.pic]).length, count = (q: any, r: Row) => good(q.of[String((q.by === '__id' ? r.id : r[q.by]) ?? '')]), is = (n: number, q: any) => few ? n > 0 && n <= few && Object.values(q.of).some(l => good(l) > few) : !n;
  for (const x of s.shows) if (p[x.as]?.of) for (const r of await listFor(t.db, x.list, today)) if (!hold(x.as, r) && cut(x, [r]).length && is(count(p[x.as], r), p[x.as])) out.push(nameOf(r));
  return out;
}
/** ask: where its question form sends to. Nowhere, until it is online. */
export async function siteFiles(t: Tenant, v: any, ask = '#') { const info = siteOf(v); if (!info) throw Object.assign(new Error('That is not a website.'), { status: 404 }); return assemble(JSON.parse(v.files), JSON.parse(v.js), info, { ...await dataFor(t, info.shows, info.details, waiter(v)), ...(info.asks ? { ask } : {}) }); }
const bytesOf = async (env: Env, db: D1Database, f: SiteFile): Promise<Uint8Array | null> => f.text !== undefined ? new TextEncoder().encode(f.text) : f.data !== undefined ? Uint8Array.from(Buffer.from(f.data, 'base64')) : f.ref ? (await getFile(env, db, f.ref))?.body ?? null : null;

// ---------------- the preview ----------------
// The site runs its own scripts, so it is shown walled off, where it has no sign-in to send. The address itself is the key: it
// names one version, is signed, and stops working after an hour.
const HOUR = 3600_000, KEPT = 20_000;
const sign = (key: string, s: string) => createHmac('sha256', `site:${key}`).update(s).digest('base64url').slice(0, 32);
export function previewKey(env: any, company: string, version: string) { if (!env.MAIL_TOKEN_KEY) throw Object.assign(new Error('The preview is not set up here.'), { status: 503 }); const s = `${Date.now() + HOUR}~${company}~${version}`; return `${Buffer.from(s).toString('base64url')}.${sign(env.MAIL_TOKEN_KEY, s)}`; }
export function readKey(env: any, key: string): { company: string; version: string } | null {
  const [a, b = ''] = key.split('.'), s = Buffer.from(a, 'base64url').toString(); if (!env.MAIL_TOKEN_KEY) return null; const x = Buffer.from(b), y = Buffer.from(sign(env.MAIL_TOKEN_KEY, s)); if (x.length !== y.length || !timingSafeEqual(x, y)) return null;
  const [until, company, version] = s.split('~'); return Number(until) > Date.now() && company && version ? { company, version } : null;
}
const plain = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
/** One page view asks for a few dozen files: the site is put together once for them. */
const made = new Map<string, { until: number; site: ReturnType<typeof siteFiles>; t: Tenant }>();
export async function preview(env: Env, req: Request, key: string, at: string): Promise<Response> {
  const gone = (m: string, status: number) => new Response(m, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } }), k = readKey(env, key); if (!k) return gone('This preview has closed. Open it again from the website’s page.', 410);
  let m = made.get(key); if (!m || m.until < Date.now()) {
    const co = await env.DB.prepare('SELECT id company_id, name, timezone, db_binding, settings FROM companies WHERE id=?').bind(k.company).first() as any, t = co && await tenantFor(env, { ...co, role: 'owner' }, 'Preview'), v = t && await t.db.prepare('SELECT touches, files, js, created_at FROM builder_versions WHERE id=?').bind(k.version).first(); if (!t || !v) return gone('This website is not there any more.', 404);
    for (const [x, y] of made) if (y.until < Date.now()) made.delete(x); m = { until: Date.now() + KEPT, site: siteFiles(t, v), t }; m.site.catch(() => made.delete(key)); made.set(key, m);
  }
  const { files } = await m.site, base = `/api/site/${key}`, path = plain(at || '/').replace(/(.)\/$/, '$1'), f = files.get(path), body = f && await bytesOf(env, m.t.db, f); if (!f || !body) return gone('There is no page at this address.', 404);
  const html = f.type.startsWith('text/html'), css = f.type.startsWith('text/css'), out = html || css ? new TextEncoder().encode(under(new TextDecoder().decode(body), base, css)) : body, from = `${new URL(req.url).host}${base}/`;
  // Safari plays a recording only from a host that can send a part of it.
  const part = f.type.startsWith('audio/') ? /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('range') ?? '') : null, a = Number(part?.[1] ?? 0), z = Math.min(out.length - 1, part?.[2] ? Number(part[2]) : out.length - 1); if (part && (a >= out.length || z < a)) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${out.length}` } });
  return new Response((part ? out.subarray(a, z + 1) : out) as any, { status: part ? 206 : 200, headers: { ...(f.type.startsWith('audio/') ? { 'accept-ranges': 'bytes' } : {}), ...(part ? { 'content-range': `bytes ${a}-${z}/${out.length}` } : {}), 'content-type': f.type, 'cache-control': f.ref ? 'private, max-age=3600' : 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex', 'x-frame-options': 'SAMEORIGIN', 'access-control-allow-origin': '*',
    // No same-origin, so it can never act as the person looking at it; nothing loads from anywhere but this one site.
    'content-security-policy': `sandbox allow-scripts allow-popups; default-src 'none'; img-src ${from} data:; style-src ${from} 'unsafe-inline'; script-src ${from} 'unsafe-inline'; font-src ${from}; media-src ${from}; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'` } });
}
/** The finished site with every picture read in, for a web host. A picture that can't be read stops it: no site goes up with holes. */
export async function siteBytes(env: Env, t: Tenant, v: any, ask = '#') {
  const { files, pages, problems } = await siteFiles(t, v, ask), out: { path: string; type: string; body: Uint8Array }[] = [];
  for (const [path, f] of files) { const body = await bytesOf(env, t.db, f); if (!body) throw Object.assign(new Error('One of its pictures could not be read just now. Try again in a minute.'), { status: 503, ours: true }); out.push({ path, type: f.type, body }); } return { files: out, pages, problems };
}
/** One word for what a site is filled with right now, worked out without reading any picture: the same word, the same site. */
export function stampOf(files: Map<string, SiteFile>): string { const h = createHash('sha256'); for (const k of [...files.keys()].sort()) { const f = files.get(k)!; h.update(`${k}\n${f.type}\n${f.ref ?? f.text ?? f.data ?? ''}\n`); } return h.digest('hex').slice(0, 32); }
/** The finished site as files any web host takes: /cars becomes cars.html, which hosts serve at /cars. */
export async function zipSite(env: Env, t: Tenant, v: any, ask = '#'): Promise<Uint8Array[]> {
  const { files } = await siteFiles(t, v, ask), z = new Zip();
  for (const [p, f] of files) { const b = await bytesOf(env, t.db, f); if (!b) throw Object.assign(new Error('One of its pictures could not be read just now. Try again in a minute.'), { status: 503 }); await z.add(f.type.startsWith('text/html') ? p === '/' ? 'index.html' : `${p.slice(1)}.html` : p.slice(1), b, /^text\/|svg/.test(f.type)); }
  return z.finish();
}
