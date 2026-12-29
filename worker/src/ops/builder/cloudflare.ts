// A finished website, put on the company's own Cloudflare account: their account, their plan, their address. Static files only, so
// there is no code of ours running there and nothing to keep up (developers.cloudflare.com, read 2026-12-23: static-assets/
// direct-upload, "without a Worker script"; serving static files is free on every plan).
//
//  - Only files that changed are sent. Cloudflare says which ones it already has.
//  - Files are sent before anything switches over, so visitors see the old site or the new one, never half of each.
//  - A project already on their account that we didn't make is never written over: the site takes another name.
import { createHash } from 'node:crypto';

export interface Reply { status: number; d: any }
/** One request to Cloudflare. `as` replaces the sign-in with the short-lived ticket an upload uses. */
export type Ask = (method: string, path: string, body?: { json?: unknown; form?: FormData }, as?: string) => Promise<Reply>;
export interface Account { id: string; name: string }
export interface Asset { path: string; type: string; body: Uint8Array }
const oops = (m: string, status = 409, more = {}) => Object.assign(new Error(m), { status, ours: true, ...more });
/** Workers limits, read 2026-12-23: 25 MiB a file, 20,000 files a version on the free plan. */
export const FILE_MOST = 25 * 1024 * 1024, FILES_MOST = 20_000;

const codes = (r: Reply) => (Array.isArray(r.d?.errors) ? r.d.errors : []).map((e: any) => Number(e?.code)), said = (r: Reply) => String(r.d?.errors?.[0]?.message ?? '').replace(/\s+/g, ' ').slice(0, 200);
function ok(r: Reply, doing: string): any {
  if (r.status >= 200 && r.status < 300 && r.d?.success !== false) return r.d?.result;
  if (r.status === 401) throw oops('The sign-in to Cloudflare ended. Sign in again, and your site stays as it is until then.', 409, { signin: true });
  if (r.status === 403) throw oops(`Cloudflare won’t let this sign-in ${doing}. Sign in again and allow everything it asks for.`, 409, { signin: true });
  if (r.status === 429) throw oops('Cloudflare is busy with your account right now. Try again in a few minutes. Your site hasn’t changed.', 429);
  if (r.status >= 500) throw oops('Cloudflare is having trouble right now. Your site hasn’t changed. Try again in a few minutes.', 502);
  throw oops(`Cloudflare couldn’t ${doing}.${said(r) ? ` It said: ${said(r)}` : ''}`);
}
export async function accounts(ask: Ask): Promise<Account[]> {
  return (ok(await ask('GET', '/accounts?per_page=50'), 'list your accounts') ?? []).map((a: any) => ({ id: String(a.id), name: String(a.name ?? '') })).filter((a: Account) => /^[0-9a-f]{32}$/.test(a.id));
}
/** A name that works in a web address. */
export const slug = (s: string, most = 40) => s.normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, most).replace(/-+$/, '') || 'site';
const subNow = async (ask: Ask, account: string) => { const r = await ask('GET', `/accounts/${account}/workers/subdomain`); return r.status === 404 || codes(r).includes(10007) ? '' : String(ok(r, 'read your account’s address')?.subdomain ?? ''); };
/** Where a site would go, worked out without changing anything there. `fresh`: the account has no address yet, so the one asked
 *  for may turn out to be taken by somebody else. */
export async function wouldBe(ask: Ask, account: string, company: string, had = ''): Promise<{ url: string; fresh: boolean }> {
  const sub = await subNow(ask, account), name = await nameFor(ask, account, company, had); return { url: `https://${name}.${sub || slug(company, 50)}.workers.dev`, fresh: !sub };
}
/** A new account has no address of its own until one is picked. It is shared by everything on that account, so one that is there
 *  is never changed. */
export async function homeOf(ask: Ask, account: string, company: string): Promise<{ sub: string; fresh: boolean }> {
  const had = await subNow(ask, account); if (had) return { sub: had, fresh: false };
  const base = slug(company, 50); let last: Reply | null = null;
  for (const name of [base, `${base}-site`, ...[1, 2, 3].map(() => `${base.slice(0, 44)}-${createHash('sha256').update(`${account}${Math.random()}`).digest('hex').slice(0, 5)}`)]) {
    last = await ask('PUT', `/accounts/${account}/workers/subdomain`, { json: { subdomain: name } }); if (last.status < 300 && last.d?.success !== false) return { sub: String(last.d?.result?.subdomain ?? name), fresh: true };
    if (last.status === 401 || last.status === 403 || last.status === 429 || last.status >= 500) break;   // taken by someone else: the next name
  }
  ok(last!, 'give your account an address'); throw oops('Cloudflare couldn’t give your account an address just now.');
}
/** The project's name: the one it has, or a free one. */
export async function nameFor(ask: Ask, account: string, company: string, had = ''): Promise<string> {
  const there = new Set<string>((ok(await ask('GET', `/accounts/${account}/workers/scripts`), 'list what is on your account') ?? []).map((x: any) => String(x.id)));
  if (had) return had; const base = slug(company); for (let i = 1; i < 100; i++) { const n = i === 1 ? base : `${base}-${i}`; if (!there.has(n)) return n; } throw oops('Every name close to the company’s is taken on this Cloudflare account.');
}
const print = (a: Asset) => createHash('sha256').update(a.body).update(a.path.split('.').pop() ?? '').update(a.type).digest('hex').slice(0, 32);
/** What a site is made of, in one short word: the same word means nothing has to be sent. */
export const fingerprint = (files: Asset[]) => createHash('sha256').update(files.map(f => `${f.path} ${print(f)}`).sort().join('\n')).digest('hex').slice(0, 32);
const HEADERS = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: SAMEORIGIN
/fonts/*
  Cache-Control: public, max-age=31536000, immutable
/media/*
  Cache-Control: public, max-age=86400
`;
/** The site as the files Cloudflare serves: /cars is cars.html, and it answers at /cars. */
export function assetsOf(files: { path: string; type: string; body: Uint8Array }[]): Asset[] {
  const out = files.map(f => ({ ...f, path: f.type.startsWith('text/html') ? f.path === '/' ? '/index.html' : `${f.path}.html` : f.path }));
  out.push({ path: '/_headers', type: 'text/plain', body: new TextEncoder().encode(HEADERS) });
  if (out.length > FILES_MOST) throw oops(`This site has ${out.length.toLocaleString('en-CA')} files, and Cloudflare’s free plan takes ${FILES_MOST.toLocaleString('en-CA')}. Show fewer records on it.`);
  const big = out.find(f => f.body.length > FILE_MOST); if (big) throw oops(`${big.path} is over 25 MB, which is more than Cloudflare takes for one file.`); return out;
}
/** Sends what is new, then switches the site over in one step. */
export async function putSite(ask: Ask, account: string, name: string, files: Asset[], tell: (line: string) => void = () => {}): Promise<{ sent: number }> {
  const by = new Map<string, Asset>(), manifest: Record<string, { hash: string; size: number }> = {}; for (const f of files) { const h = print(f); by.set(h, f); manifest[f.path] = { hash: h, size: f.body.length }; }
  const s = ok(await ask('POST', `/accounts/${account}/workers/scripts/${name}/assets-upload-session`, { json: { manifest } }), 'take the site'), buckets = (s?.buckets ?? []) as string[][], of = buckets.flat().length; let jwt = String(s?.jwt ?? ''), done = of ? '' : jwt, sent = 0;
  for (const b of buckets) {
    const form = new FormData(); for (const h of b) { const f = by.get(h); if (!f) throw oops('Cloudflare asked for a file this site doesn’t have.', 502); form.append(h, new File([Buffer.from(f.body).toString('base64')], h, { type: f.type })); }
    let r = await ask('POST', `/accounts/${account}/workers/assets/upload?base64=true`, { form }, jwt); if (r.status >= 500 || r.status === 429) { await new Promise(r => setTimeout(r, 1500)); r = await ask('POST', `/accounts/${account}/workers/assets/upload?base64=true`, { form }, jwt); }
    const x = ok(r, 'take the site’s files'); if (x?.jwt) done = String(x.jwt); sent += b.length; tell(`Sent ${sent} of ${of} files`);
  }
  if (!done) throw oops('Cloudflare didn’t confirm that every file arrived. Your site hasn’t changed. Try again.', 502);
  const form = new FormData(); form.append('metadata', new Blob([JSON.stringify({ assets: { jwt: done, config: { html_handling: 'auto-trailing-slash', not_found_handling: '404-page' } }, compatibility_date: '2026-12-01' })], { type: 'application/json' }));
  ok(await ask('PUT', `/accounts/${account}/workers/scripts/${name}`, { form }), 'switch the site over'); return { sent };
}
/** The free address: name.account.workers.dev. */
export async function openTo(ask: Ask, account: string, name: string, sub: string): Promise<string> {
  ok(await ask('POST', `/accounts/${account}/workers/scripts/${name}/subdomain`, { json: { enabled: true, previews_enabled: false } }), 'open the site’s address'); return `https://${name}.${sub}.workers.dev`;
}
/** Takes the site off the web. The files stay in Service Road, so it can go back up. */
export async function takeDown(ask: Ask, account: string, name: string) { const r = await ask('DELETE', `/accounts/${account}/workers/scripts/${name}`); if (r.status !== 404) ok(r, 'take the site down'); }

// ---------------- a domain of their own ----------------
// developers.cloudflare.com/workers/configuration/routing/custom-domains, read 2026-12-26 and tried the same day on an empty domain:
// a free name works within seconds, certificate included. A name that already has an address record (A, AAAA or CNAME: an old
// website) is refused with 100117 until those records are gone; the "override" the reference tools send is ignored. Email records on
// the same name are left alone, and taking a name off removes only what Cloudflare added for it.
export interface Zone { id: string; name: string; status: string; ns: string[] }
/** What a name pointed at before: a record, or (SITE) another site of theirs on the same account. Kept, so it can go back. */
export interface Rec { id?: string; type: string; name: string; content: string; ttl: number; proxied: boolean; comment?: string }
export interface Spot { host: string; now: Rec[]; mine: boolean; blocked: string }
const ADDRESS = new Set(['A', 'AAAA', 'CNAME']);
export const hostName = (s: string) => /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/.test(s);
export async function zonesOf(ask: Ask, account: string): Promise<Zone[]> {
  const out: Zone[] = [];
  for (let page = 1; page <= 20; page++) { const l = (ok(await ask('GET', `/zones?account.id=${account}&per_page=50&page=${page}`), 'list your domains') ?? []) as any[]; out.push(...l.map(z => ({ id: String(z.id), name: String(z.name).toLowerCase(), status: String(z.status ?? ''), ns: (z.name_servers ?? []).map(String) }))); if (l.length < 50) break; }
  return out.filter(z => /^[0-9a-f]{32}$/.test(z.id) && hostName(z.name)).sort((a, b) => a.name.localeCompare(b.name));
}
const attached = async (ask: Ask, account: string, zone: string) => ((ok(await ask('GET', `/accounts/${account}/workers/domains?zone_id=${zone}`), 'read what is on that domain') ?? []) as any[]).map(d => ({ id: String(d.id), host: String(d.hostname).toLowerCase(), service: String(d.service) }));
/** What is on each name today, read and nothing else. */
export async function spotsOf(ask: Ask, account: string, { id: zone, name: zoneName }: { id: string; name: string }, hosts: string[], service: string): Promise<Spot[]> {
  const on = await attached(ask, account, zone), out: Spot[] = [];
  for (const host of hosts) {
    const site = on.find(d => d.host === host), recs = ((ok(await ask('GET', `/zones/${zone}/dns_records?name.exact=${host}&per_page=100`), 'read the records of that domain') ?? []) as any[]).filter(r => String(r.name).toLowerCase() === host);
    out.push({ host, mine: site?.service === service, blocked: host !== zoneName && recs.some(r => r.type === 'NS') ? 'another company answers for this name' : '',
      now: site ? site.service === service ? [] : [{ type: 'SITE', name: host, content: site.service, ttl: 1, proxied: true }] : recs.filter(r => ADDRESS.has(r.type) && !r.meta?.origin_worker_id).map(r => ({ id: String(r.id), type: r.type, name: host, content: String(r.content), ttl: Number(r.ttl) || 1, proxied: !!r.proxied, ...(r.comment ? { comment: String(r.comment) } : {}) })) });
  }
  return out;
}
/** How many email records a domain has: said back to the owner, never touched. */
export async function mailOn(ask: Ask, zone: string): Promise<number> { return ((ok(await ask('GET', `/zones/${zone}/dns_records?type=MX&per_page=100`), 'read the records of that domain') ?? []) as any[]).length; }
/** The last gate before Cloudflare, and it trusts nothing above it: it is given only the names on the Allow card, and whatever the code
 *  behind it asks for, a change goes out only for one of those names. A record or a name goes by its id there, so an id counts only
 *  when Cloudflare itself has just said it is an address record on one of them. The sign-in could reach every domain on the account. */
export function only(ask: Ask, account: string, zone: { id: string; name: string }, hosts: string[]): Ask {
  const may = new Set(hosts.filter(h => hostName(h) && (h === zone.name || h.endsWith(`.${zone.name}`)))), recs = new Set<string>(), sites = new Set<string>();
  const R = `/zones/${zone.id}/dns_records`, D = `/accounts/${account}/workers/domains`, no = () => { throw oops('That is not a name you allowed, so nothing there was changed.', 403); };
  return async (method, path, body, as) => {
    const j = (body?.json ?? {}) as any, one = (at: string) => path.startsWith(`${at}/`) ? path.slice(at.length + 1) : '';
    if (method === 'GET') {
      const a = await ask(method, path, body, as), at = path.split('?')[0], list = at === R || at === D ? a.d?.result : null;
      for (const x of Array.isArray(list) ? list : []) { if (at === R && ADDRESS.has(x.type) && may.has(String(x.name).toLowerCase())) recs.add(String(x.id)); if (at === D && may.has(String(x.hostname).toLowerCase())) sites.add(String(x.id)); }
      return a;
    }
    const ok = method === 'DELETE' ? recs.has(one(R)) || sites.has(one(D)) : method === 'POST' ? path === R && ADDRESS.has(j.type) && may.has(j.name) : method === 'PUT' && path === D && j.zone_id === zone.id && may.has(j.hostname);
    return ok ? ask(method, path, body, as) : no();
  };
}
const point = async (ask: Ask, account: string, zone: string, host: string, service: string) => String(ok(await ask('PUT', `/accounts/${account}/workers/domains`, { json: { hostname: host, service, zone_id: zone, override_existing_origin: true } }), `put ${host} on the site`)?.id ?? '');
/** Takes a name off, only while it is on the site we put it on. */
export async function letGo(ask: Ask, account: string, zone: string, host: string, service: string) {
  const d = (await attached(ask, account, zone)).find(x => x.host === host && x.service === service); if (!d) return;
  const r = await ask('DELETE', `/accounts/${account}/workers/domains/${d.id}`); if (r.status !== 404) ok(r, `take ${host} off the site`);
}
/** Only ever an address record, on exactly the name the owner allowed. Everything else on their domain is out of reach here: this is
 *  the one place a record is taken off, whatever it is called with. */
async function takeOff(ask: Ask, zone: string, host: string, r: Rec) {
  if (!r.id || !ADDRESS.has(r.type) || r.name !== host) throw oops('That record is not one the site needs, so it was left alone.');
  const x = await ask('DELETE', `/zones/${zone}/dns_records/${r.id}`); if (x.status !== 404) ok(x, `take off what ${host} points at now`);
}
/** Puts back what each name pointed at. One that is there already is left as it is. */
export async function putBack(ask: Ask, account: string, zone: string, was: Rec[]) {
  for (const w of was) {
    if (w.type === 'SITE') { await point(ask, account, zone, w.name, w.content); continue; } if (!ADDRESS.has(w.type)) continue;
    const r = await ask('POST', `/zones/${zone}/dns_records`, { json: { type: w.type, name: w.name, content: w.content, ttl: w.ttl, proxied: w.proxied, ...(w.comment ? { comment: w.comment } : {}) } }); if (!codes(r).includes(81058)) ok(r, `put back what ${w.name} pointed at`);
  }
}
/** Puts every name on the site, or none of them: what was taken off goes back by itself when one is refused. `left`: it could not. */
export async function takeOver(ask: Ask, account: string, zone: string, service: string, spots: Spot[]) {
  const off: Rec[] = [], on: string[] = [];
  try {
    for (const s of spots) {
      if (s.mine) continue;
      for (const r of s.now) { if (r.type !== 'SITE') await takeOff(ask, zone, s.host, r); off.push(r); }
      await point(ask, account, zone, s.host, service); on.push(s.host);
    }
  } catch (e: any) {
    const why = e?.ours ? e.message : 'Cloudflare didn’t answer just now.';
    try { for (const h of on) await letGo(ask, account, zone, h, service); await putBack(ask, account, zone, off); } catch { throw oops(`${why} What was there before is written down here, but could not all be put back yet.`, 409, { left: true }); }
    throw oops(`${why}${off.length ? ' What was there before is back, so the domain works as it did.' : ''}`);
  }
}
/** The names of a site that are still on it, for one changed on Cloudflare's own page. */
export const stillOn = async (ask: Ask, account: string, zone: string, service: string) => (await attached(ask, account, zone)).filter(d => d.service === service).map(d => d.host);
