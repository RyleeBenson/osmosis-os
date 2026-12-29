// A domain bought somewhere else (GoDaddy and the like) that is on the company's Cloudflare and waiting for its nameservers to be changed.
// The day they change, Cloudflare's copy of the records is the only one, and whatever is missing from it stops: email first. So what the
// world sees for the domain today is compared with that copy BEFORE the owner is told to switch. Nothing here changes anything.
//
//  - Nobody outside can list every record of a domain. The names email and websites usually use are looked up, and the screen says to
//    compare the rest with the old company's own list.
//  - A lookup that failed is never read as "there is nothing there".
import type { Ask } from './cloudflare';

export interface Seen { type: string; name: string; content: string; priority?: number; mail: boolean }
export interface Move { /** Records the world sees today that Cloudflare's copy does not have. */ missing: Seen[]; /** Mail records found that the copy does have. */ kept: number; /** Signed at the old company (DNSSEC): that has to be off, and settled, before the switch. */ locked: boolean; /** The nameservers already are Cloudflare's. */ switched: boolean; /** Who answers for the domain today, when it is one we know. */ from: string; /** Names that could not be looked up just now. */ unsure: string[]; /** Mail names in the copy that have Cloudflare's web proxy on, which mail can't go through. */ proxied: string[] }
/** One public lookup. Throws when it could not be answered; an empty list means there really is nothing. */
export type Look = (name: string, type: string) => Promise<{ name: string; type: number; data: string }[]>;

const KIND: Record<number, string> = { 1: 'A', 2: 'NS', 5: 'CNAME', 15: 'MX', 16: 'TXT', 28: 'AAAA', 33: 'SRV', 43: 'DS' };
/** Names mail programs connect to. Cloudflare puts its web proxy in front of address records by default when a domain is added, and its own
 *  page says mail does not work through it (developers.cloudflare.com/dns/troubleshooting/email-issues, read 2026-12-26). */
const DIRECT = ['mail', 'smtp', 'imap', 'pop', 'autodiscover', 'autoconfig', 'enterpriseregistration', 'enterpriseenrollment', 'lyncdiscover', 'sip'];
/** Where mail services put their keys, by the names their own set-up pages give. */
const KEYS = ['google', 'selector1', 'selector2', 'default', 'dkim', 'mail', 'k1', 'k2', 'k3', 's1', 's2', 'zmail', 'zoho', 'fm1', 'fm2', 'fm3', 'protonmail', 'protonmail2', 'protonmail3', 'sig1', 'mxvault', 'pm', 'resend', 'cm', 'mandrill', 'everlytickey1', 'everlytickey2'].map(k => `${k}._domainkey`);
const MAILISH = ['mail', 'webmail', 'email', 'smtp', 'imap', 'pop', 'autodiscover', 'autoconfig', 'send', 'bounces', 'enterpriseregistration', 'enterpriseenrollment', 'lyncdiscover', 'sip'];
const SITES = ['www', 'shop', 'store', 'blog', 'app', 'portal', 'booking', 'book', 'm', 'ftp', 'cpanel', 'remote', 'vpn', 'calendar', 'drive', 'docs', 'help', 'support', 'status', 'dev', 'staging', 'api', 'cdn'];
const SRV = ['_autodiscover._tcp', '_sip._tls', '_sipfederationtls._tcp', '_imaps._tcp', '_submission._tcp', '_caldavs._tcp', '_carddavs._tcp'];
const FROM: [RegExp, string][] = [[/(^|\.)domaincontrol\.com$/, 'GoDaddy'], [/(^|\.)registrar-servers\.com$/, 'Namecheap'], [/(^|\.)wixdns\.net$/, 'Wix'], [/(^|\.)squarespacedns\.com$|(^|\.)googledomains\.com$/, 'Squarespace'], [/(^|\.)ui-dns\.(com|net|org|biz|de)$/, 'IONOS']];

const bare = (s: string) => s.trim().toLowerCase().replace(/\.$/, '');
/** Text records come in quoted pieces from both sides, cut in different places. Joined, they compare. */
const words = (s: string) => /^\s*"/.test(s) ? [...s.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => m[1].replace(/\\(.)/g, '$1')).join('') : s.trim();
function read(a: { name: string; type: number; data: string }): Omit<Seen, 'mail'> | null {
  const type = KIND[a.type], name = bare(a.name); if (!type || type === 'NS' || type === 'DS') return null;
  if (type === 'TXT') return { type, name, content: words(a.data) };
  if (type === 'MX') { const m = /^(\d+)\s+(\S+)$/.exec(a.data.trim()); return m && bare(m[2]) ? { type, name, content: bare(m[2]), priority: Number(m[1]) } : null; }
  return { type, name, content: bare(a.data) };
}
/** The same record, whatever order or priority: a wrong priority still gets mail delivered, a missing server does not. */
const key = (r: { type: string; name: string; content: string }) => `${r.type}|${r.name}|${r.type === 'TXT' ? r.content : r.content.replace(/\s+/g, ' ')}`;
const inLots = async <T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> => { const out: R[] = new Array(xs.length); let i = 0; await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (i < xs.length) { const k = i++; out[k] = await f(xs[k]); } })); return out; };

/** Cloudflare's own copy of the records, every page of it. */
async function copyOf(ask: Ask, zone: string): Promise<{ type: string; name: string; content: string; proxied: boolean }[]> {
  const out: { type: string; name: string; content: string; proxied: boolean }[] = [];
  for (let page = 1; page <= 50; page++) {
    const r = await ask('GET', `/zones/${zone}/dns_records?per_page=100&page=${page}`), l = r.d?.result; if (r.status >= 400 || !Array.isArray(l)) throw new Error('copy');
    out.push(...l.map((x: any) => { const type = String(x.type), d = x.data ?? {}; return { type, name: bare(String(x.name)), proxied: x.proxied === true, content: type === 'TXT' ? words(String(x.content)) : type === 'SRV' && d.target !== undefined ? bare(`${d.priority} ${d.weight} ${d.port} ${d.target}`) : bare(String(x.content)) }; }));
    if (l.length < 100) return out;
  }
  return out;
}
export async function beforeMoving(ask: Ask, look: Look, zone: { id: string; name: string; ns: string[] }): Promise<Move> {
  const z = zone.name, at = (p: string) => `${p}.${z}`, [ns, ds, copy, wild] = await Promise.all([look(z, 'NS'), look(z, 'DS'), copyOf(ask, zone.id), look(at('no-such-name-7f3c1b'), 'A')]);
  const now = ns.filter(a => a.type === 2).map(a => bare(a.data)), theirs = new Set(zone.ns.map(bare)), switched = now.length > 0 && now.every(n => theirs.has(n)), from = FROM.find(([re]) => now.some(n => re.test(n)))?.[1] ?? '';
  const asks: [string, string][] = [[z, 'MX'], [z, 'TXT'], [z, 'A'], [z, 'AAAA'], [at('_dmarc'), 'TXT'], ...KEYS.map(k => [at(k), 'TXT'] as [string, string]), ...[...MAILISH, ...SITES].map(k => [at(k), 'A'] as [string, string]), [at('send'), 'MX'], [at('send'), 'TXT'], [at('mail'), 'MX'], ...SRV.map(k => [at(k), 'SRV'] as [string, string])];
  // One odd name that doesn't answer is said, not hidden. The domain itself not answering ends the check.
  const unsure = new Set<string>(), all1 = (l: [string, string][]) => inLots(l, 8, async ([n, t]) => { try { return await look(n, t); } catch (e) { if (n === z || n === at('_dmarc')) throw e; unsure.add(n); return []; } });
  const answers = await all1(asks);
  // Their own mail server can have any name (mx1.yourcompany.com). The mail record says which, so those are looked up too.
  const servers = [...new Set(answers.flat().filter(a => a.type === 15).map(a => read(a)?.content ?? '').filter(s => s.endsWith(`.${z}`)))], more = servers.filter(s => !asks.some(([n, t]) => n === s && t === 'A')).flatMap(s => [[s, 'A'], [s, 'AAAA']] as [string, string][]);
  asks.push(...more); answers.push(...await all1(more));
  // A domain where every name answers: those answers say nothing about the names we happened to ask for. The rule itself is what is missing.
  const any = new Set(wild.filter(a => bare(a.name) === at('no-such-name-7f3c1b')).map(a => `${a.type}|${bare(a.data)}`)), found = new Map<string, Seen>(), mailNames = new Set([...KEYS, ...MAILISH, ...SRV, '_dmarc'].map(at)); servers.forEach(s => mailNames.add(s));
  const add = (r: Omit<Seen, 'mail'> | null) => { if (r) found.set(key(r), { ...r, mail: r.type === 'MX' || r.type === 'TXT' || mailNames.has(r.name) }); };
  asks.forEach(([n], i) => answers[i].forEach(a => { if (bare(a.name) === n && (n === z || !any.has(`${a.type}|${bare(a.data)}`))) add(read(a)); }));
  for (const a of wild) if (any.has(`${a.type}|${bare(a.data)}`)) { const r = read(a); add(r && { ...r, name: `*.${z}` }); }
  // A website's address can differ by where it is asked from, so any address there counts. A mail name has to match exactly.
  const ADDR = ['A', 'AAAA', 'CNAME'], have = new Set(copy.map(key)), placed = new Set(copy.filter(r => ADDR.includes(r.type)).map(r => r.name)), held = (r: Seen) => have.has(key(r)) || (!r.mail && ADDR.includes(r.type) && placed.has(r.name));
  const direct = new Set([...DIRECT.map(at), ...KEYS.map(at), ...servers]), all = [...found.values()], missing = all.filter(r => !held(r)).sort((a, b) => Number(b.mail) - Number(a.mail) || a.name.localeCompare(b.name) || a.type.localeCompare(b.type) || a.content.localeCompare(b.content));
  return { missing, kept: all.filter(r => r.mail && have.has(key(r))).length, locked: ds.some(a => a.type === 43), switched, from, unsure: [...unsure].sort(), proxied: [...new Set(copy.filter(r => r.proxied && direct.has(r.name)).map(r => r.name))].sort() };
}
