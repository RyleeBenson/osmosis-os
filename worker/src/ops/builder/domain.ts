// A website on the company's own domain, when that domain is on the Cloudflare account the site is on (Rylee, 2026-12-26). The owner
// picks the domain, reads what it shows today and what stays, and allows exactly that.
//
//  - Only address records (A, AAAA, CNAME) on the names on the card are taken off (cloudflare.ts takeOff). Email is read to say how
//    many records there are, and never changed.
//  - What was there is written down before anything is taken off. It goes back by itself when connecting fails, and with one press later.
//  - The free address keeps working underneath the whole time. Every change is in the company's history, old records included.
import { createHash } from 'node:crypto';
import type { Env } from '../../env';
import type { Tenant } from '../tenant';
import { hostOf, testOrigin } from '../outside';
import { safeFetch } from '../../safefetch';
import { logEvent } from '../timeline';
import { hostName, letGo, mailOn, only, putBack, spotsOf, stillOn, takeOver, zonesOf, type Ask, type Rec, type Zone } from './cloudflare';
import { beforeMoving, type Look, type Move } from './moving';
import { domainsOn } from './siteson';

const nowIso = () => new Date().toISOString(), oops = (m: string, status = 409, more = {}) => Object.assign(new Error(m), { status, ours: true, ...more });
/** connecting: on the site, not seen there yet. off: the site is down, the names wait for it. broken: connecting failed and the old
 *  records are not all back. */
export interface Dom { zone: string; zone_id: string; hosts: string[]; state: 'connecting' | 'live' | 'off' | 'broken'; since: string; was: Rec[]; free: string }
export interface Site { tool_id: string; account: string; name: string; url: string; status: string; domain: string }
export const domOf = (r: { domain?: string } | null | undefined): Dom | null => { try { const d = JSON.parse(r?.domain || 'null'); return d?.hosts?.length ? d : null; } catch { return null; } };
const at = (d: Dom) => ({ id: d.zone_id, name: d.zone }), both = (h: string[]) => h.join(' and '), listed = (xs: Rec[]) => xs.map(w => w.type === 'SITE' ? `${w.name} showed ${w.content}, a site on the same Cloudflare account` : `${w.name} ${w.type} ${w.content}`).join('\n');
/** Search engines are told which address is the real one, because the free one, the bare name and www all show the same site. */
export function named<T extends { path: string; type: string; body: Uint8Array }>(files: T[], d: Dom | null): T[] {
  if (d?.state !== 'live') return files;
  return files.map(f => { if (!f.type.startsWith('text/html')) return f; const h = new TextDecoder().decode(f.body); return /<link\b[^>]*\brel=["']?canonical/i.test(h) || !/<\/head>/i.test(h) ? f : { ...f, body: new TextEncoder().encode(h.replace(/<\/head>/i, () => `<link rel="canonical" href="https://${d.hosts[0]}${encodeURI(f.path)}"></head>`)) }; });
}
const rowOf = (t: Tenant, tool: string) => t.db.prepare('SELECT * FROM web_sites WHERE tool_id=?').bind(tool).first<Site>();
/** Only while the row still says what it said when it was read, so two presses never both go through. The stamp goes too: the next look
 *  at the records sends the pages again, with the right address in them. */
async function save(t: Tenant, r: Site, d: Dom | null, url = r.url) {
  const next = d ? JSON.stringify(d) : '', got = await t.db.prepare("UPDATE web_sites SET domain=?, url=?, stamp='' WHERE tool_id=? AND domain=? RETURNING tool_id").bind(next, url, r.tool_id, r.domain).first();
  if (!got) throw oops('Something else just changed this website’s address. Look at it again.'); r.domain = next; r.url = url;
}
const log = async (t: Tenant, r: Site, title: string, body: string) => { const n = (await t.db.prepare('SELECT name FROM builder_tools WHERE id=?').bind(r.tool_id).first<any>())?.name ?? 'Website'; await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${n}: ${title}`, body, links: [] }); };
async function host(env: Env, t: Tenant): Promise<{ ask: Ask; see: boolean; swap: boolean }> {
  const h = await hostOf(env, t.company.id); if (h.state !== 'ready') throw oops(h.state === 'look' ? 'Cloudflare is connected at Look only. Change it to Look and change under Connections first.' : 'Sign in to Cloudflare again first.', 409, { host: h.state });
  const swap = h.may.includes('dns.write'); return { ask: h.ask, see: h.may.includes('zone.read') && (swap || h.may.includes('dns.read')), swap };
}
const siteAt = async (env: Env, t: Tenant, tool: string) => { if (!domainsOn(env, t.company.id)) throw oops('Using your own domain is not on here yet.', 404); const r = await rowOf(t, tool); if (!r?.name || !['live', 'held'].includes(r.status)) throw oops('Put the website online first. Then it can go on your own domain.'); return r; };
/** The domains on the account the site is on. `again`: they signed in before this was asked for, or left it unticked. */
export async function domainsFor(env: Env, t: Tenant, tool: string) {
  const r = await siteAt(env, t, tool), h = await host(env, t); if (!h.see) return { again: true, zones: [] };
  return { zones: (await zonesOf(h.ask, r.account)).map(z => ({ name: z.name, ready: z.status === 'active', ...(z.status === 'active' ? {} : { ns: z.ns }) })) };
}
/** What the world sees for a name, from Cloudflare's public lookup. Only the domain's own name is sent, and it is public already. */
const lookup = (env: Env): Look => { const test = testOrigin(env), go = safeFetch({ ms: 6000, max: 300_000, test }); return async (name, type) => {
  for (let n = 0; ; n++) try { const r = await go(`${test || 'https://cloudflare-dns.com'}/dns-query?name=${encodeURIComponent(name)}&type=${type}`, { headers: { accept: 'application/dns-json' } }), d = JSON.parse(await r.text()); if (r.status !== 200 || ![0, 3].includes(d.Status)) throw new Error('no answer'); return d.Answer ?? []; } catch (e) { if (n) throw e; }
}; };
/** A domain that is on their Cloudflare but still answered for somewhere else: what would be lost if they switched now. Reads only. */
export async function movingOf(env: Env, t: Tenant, tool: string, name: string): Promise<Move & { name: string; ns: string[]; at: string }> {
  const r = await siteAt(env, t, tool), h = await host(env, t); if (!h.see) throw oops('Sign in to Cloudflare again, and leave the boxes about domains ticked.', 409, { again: true });
  const z = (await zonesOf(h.ask, r.account)).find(x => x.name === name.trim().toLowerCase()); if (!z) throw oops('That domain is not on this Cloudflare account.', 404); if (z.status === 'active') throw oops(`${z.name} is ready now. Pick it from the list.`);
  let m: Move; try { m = await beforeMoving(h.ask, lookup(env), z); } catch (e: any) { if (e?.ours) throw e; throw oops(`${z.name} could not be checked just now, so don’t change its nameservers yet. Try again in a minute.`, 503); }
  return { ...m, name: z.name, ns: z.ns, at: `https://dash.cloudflare.com/${r.account}/${z.name}/dns/records` };
}
export interface Points { name: string; hosts: string[]; now: { host: string; type: string; at: string }[]; mail: number; allow: string; /** No permission to change records: the owner takes these off on Cloudflare's own page. */ byhand?: string }
/** What pointing a domain at the site would change. The same call with the `allow` it answered does it, if nothing moved since. */
export async function pointAt(env: Env, t: Tenant, tool: string, o: { name: string; front?: string; allow?: string }): Promise<{ point?: Points }> {
  const r = await siteAt(env, t, tool), had = domOf(r); if (had) throw oops(`${had.hosts[0]} is this site’s domain already. Go back to the free address first.`);
  const h = await host(env, t); if (!h.see) throw oops('Sign in to Cloudflare again, and leave the boxes about domains ticked.', 409, { again: true });
  const name = o.name.trim().toLowerCase(), front = (o.front ?? '').trim().toLowerCase().replace(/^\.+|\.+$/g, ''), z = (await zonesOf(h.ask, r.account)).find(x => x.name === name); if (!z) throw oops('That domain is not on this Cloudflare account.', 404);
  if (z.status !== 'active') throw oops(`Cloudflare doesn’t answer for ${name} yet. Finish its steps there first.`); if (front === 'www') throw oops('www comes with the whole domain. Leave that box empty.', 400);
  const hosts = front ? [`${front}.${name}`] : [name, `www.${name}`]; if (!hosts.every(hostName)) throw oops('Use letters, numbers and dashes in front of the domain, like shop.', 400);
  h.ask = only(h.ask, r.account, z, hosts);
  const spots = await spotsOf(h.ask, r.account, z, hosts, r.name), no = spots.find(s => s.blocked); if (no) throw oops(`${no.host} can’t be used here: ${no.blocked}.`);
  const taken = spots.flatMap(s => s.now), mail = await mailOn(h.ask, z.id), allow = createHash('sha256').update(JSON.stringify([r.name, hosts, taken.map(x => [x.type, x.name, x.content])])).digest('hex').slice(0, 24), byhand = !h.swap && taken.some(x => x.type !== 'SITE');
  if (byhand || o.allow !== allow) return { point: { name, hosts, now: taken.map(x => ({ host: x.name, type: x.type, at: x.content })), mail, allow, ...(byhand ? { byhand: `https://dash.cloudflare.com/${r.account}/${name}/dns/records` } : {}) } };
  const free = r.url, d: Dom = { zone: name, zone_id: z.id, hosts, state: 'connecting', since: nowIso(), was: taken.map(({ id: _, ...x }) => x), free };
  await save(t, r, d);   // written down first: whatever happens next, what was there is known
  try { await takeOver(h.ask, r.account, z.id, r.name, spots); }
  catch (e: any) { await save(t, r, e?.left ? { ...d, state: 'broken' } : null, free); await log(t, r, `${both(hosts)} could not be connected`, `${e?.ours ? e.message : 'Something went wrong on our side.'}${taken.length ? `\nWhat was there:\n${listed(taken)}` : ''}`); throw e; }
  // Another website of theirs made here had the name: that one is back on its free address.
  for (const x of (await t.db.prepare("SELECT * FROM web_sites WHERE domain<>'' AND tool_id<>?").bind(tool).all<Site>()).results) { const y = domOf(x), left = y?.hosts.filter(q => !hosts.includes(q)) ?? []; if (y && left.length < y.hosts.length) await save(t, x, left.length ? { ...y, hosts: left } : null, left.length && y.state === 'live' ? `https://${left[0]}` : y.free).catch(() => null); }
  await log(t, r, `now on ${both(hosts)}`, `${taken.length ? `Taken off, and kept here so it can be put back:\n${listed(taken)}` : 'Nothing was on that name before.'}\nEmail and every other record on ${name} were left alone.`); return {};
}
/** Back to the free address. `old`: what each name pointed at before goes back too, unless somebody has pointed it elsewhere since. */
export async function backToFree(env: Env, t: Tenant, tool: string, old: boolean) {
  const r = await rowOf(t, tool), d = domOf(r); if (!r || !d) throw oops('This website is on its free address already.', 404); const h = await host(env, t), was = d.was.filter(w => d.hosts.includes(w.name)); h.ask = only(h.ask, r.account, at(d), d.hosts);
  if (old && was.some(w => w.type !== 'SITE') && !h.swap) throw oops('Putting the old website back needs the box about changing records on Cloudflare’s page. Sign in again and leave it ticked.', 409, { again: true });
  if (d.state !== 'off') for (const x of d.hosts) await letGo(h.ask, r.account, d.zone_id, x, r.name);
  let skipped: string[] = [];
  if (old && was.length) { const same = (a: Rec, b: Rec) => a.type === b.type && a.content === b.content, there = await spotsOf(h.ask, r.account, at(d), d.hosts, r.name); skipped = there.filter(s => s.now.some(n => !was.some(w => w.name === s.host && same(w, n)))).map(s => s.host); await putBack(h.ask, r.account, d.zone_id, was.filter(w => !skipped.includes(w.name))); }
  await save(t, r, null, d.free);
  await log(t, r, `${both(d.hosts)} taken off the website`, `The website is at ${d.free}.${old && was.length ? skipped.length < d.hosts.length ? `\nPut back:\n${listed(was.filter(w => !skipped.includes(w.name)))}` : '' : was.length ? `\nWhat was there before was not put back:\n${listed(was)}` : ''}${skipped.length ? `\n${both(skipped)} pointed somewhere new by then, so it was left as it is.` : ''}`);
}
/** Whether every name shows this very site yet: the same file is read at the free address and at each of them. */
async function shows(env: Env, d: Dom): Promise<boolean> {
  const test = testOrigin(env), get = async (host: string) => { const r = await safeFetch({ ms: 6000, max: 400_000, test })(test ? `${test}/visit/${host}/fonts.css` : `https://${host}/fonts.css`, { headers: { 'cache-control': 'no-cache' } }); return r.status === 200 ? await r.text() : null; };
  try { const [a, ...b] = await Promise.all([new URL(d.free).host, ...d.hosts].map(get)); return a !== null && b.every(x => x === a); } catch { return false; }   // no address or no certificate yet
}
/** Looked at while the owner waits on the page, and every 15 minutes. */
export async function connecting(env: Env, t: Tenant, tool: string) {
  const r = await rowOf(t, tool), d = domOf(r); if (!r || d?.state !== 'connecting' || !['live', 'held'].includes(r.status) || !await shows(env, d)) return;
  await save(t, r, { ...d, state: 'live' }, `https://${d.hosts[0]}`).then(() => log(t, r, `answers at ${both(d.hosts)}`, `The free address, ${d.free}, keeps working too.`), () => null);
}
const kept = (d: Dom) => { const s = Math.max(300, ...d.was.map(w => w.ttl > 1 ? w.ttl : 300)); return s <= 300 ? 'about 5 minutes' : s < 3600 ? `about ${Math.ceil(s / 60)} minutes` : s < 7200 ? 'about an hour' : `up to ${Math.ceil(s / 3600)} hours`; };
/** What a person can do about it, by how long it has been. */
function says(d: Dom): string {
  const min = (Date.now() - Date.parse(d.since)) / 60_000, most = Math.max(15, ...d.was.map(w => w.ttl > 1 ? w.ttl / 60 * 2 : 15));
  if (d.state === 'broken') return `Connecting ${both(d.hosts)} stopped part way, and what was there before isn’t all back yet. Press Put the old website back.`;
  if (d.state === 'off') return `${both(d.hosts)} show${d.hosts.length > 1 ? '' : 's'} nothing while the website is off the web.`;
  if (min > most) return `This is taking longer than it should. Look at ${d.zone} on Cloudflare: its status should be Active, and under Workers Routes nothing else should answer for it. The website works at its free address meanwhile.`;
  return d.was.some(w => w.type !== 'SITE') ? `Phones and computers that opened the old website lately can keep showing it for ${kept(d)}. Nothing for you to do.` : 'Cloudflare is making the security certificate, usually a minute or two. Nothing for you to do.';
}
/** For the owner's screen. */
export function domainSays(env: Env, t: Tenant, r: Site) {
  const d = domOf(r), on = domainsOn(env, t.company.id); return { may: on && !d, ...(d ? { at: { hosts: d.hosts, state: d.state, free: d.free, old: d.was.length ? listed(d.was).split('\n') : [], says: d.state === 'live' ? '' : says(d) } } : {}) };
}
/** After the pages went out: names that waited while the site was down go back on, and ones taken off on Cloudflare's own page are let
 *  go of here. Answers a line for the owner when something changed. */
export async function keepUp(env: Env, t: Tenant, tool: string): Promise<string> {
  const r = await rowOf(t, tool), d = domOf(r); if (!r || !d || d.state === 'broken') return ''; const h = await host(env, t); h.ask = only(h.ask, r.account, at(d), d.hosts);
  if (d.state === 'off') {
    const spots = h.see ? await spotsOf(h.ask, r.account, at(d), d.hosts, r.name) : [];
    if (!h.see || spots.some(s => s.now.length || s.blocked)) { await save(t, r, null, d.free); await log(t, r, `${both(d.hosts)} not put back on the website`, h.see ? 'It points somewhere else now.' : 'The sign-in to Cloudflare no longer covers domains.'); return `${both(d.hosts)} ${h.see ? 'pointed somewhere else by then' : 'needs you to sign in to Cloudflare again'}, so the website is on its free address. Press Use your own domain to change that.`; }
    await takeOver(h.ask, r.account, d.zone_id, r.name, spots); await save(t, r, { ...d, state: 'connecting', since: nowIso() }); return '';
  }
  const on = await stillOn(h.ask, r.account, d.zone_id, r.name), left = d.hosts.filter(x => on.includes(x)), gone = d.hosts.filter(x => !left.includes(x)); if (!gone.length) return '';
  await save(t, r, left.length ? { ...d, hosts: left } : null, left.length && d.state === 'live' ? `https://${left[0]}` : d.free); await log(t, r, `${both(gone)} is off the website`, 'It was taken off on Cloudflare’s own page.'); return `${both(gone)} was taken off this website on Cloudflare’s own page.`;
}
/** The site is going off the web: its names are let go first, and kept in mind for when it comes back. */
export async function restDomain(env: Env, t: Tenant, tool: string) {
  const r = await rowOf(t, tool), d = domOf(r); if (!r || !d || d.state === 'off' || d.state === 'broken') return; const ask = only((await hostOf(env, t.company.id)).ask, r.account, at(d), d.hosts);
  for (const x of d.hosts) await letGo(ask, r.account, d.zone_id, x, r.name); await save(t, r, { ...d, state: 'off' });
}
export type { Zone };
