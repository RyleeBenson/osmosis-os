// Reads a company's own public website for the setup assistant (2026-12-16). The owner gives the address; this fetches a
// limited number of public pages the way a careful visitor would, and turns them into plain text with the page each came
// from. No model in here, and nothing is stored.
//
// The address comes from a person and the pages come from anyone, so every request is checked:
//  - web addresses by name only, standard ports, no sign-in details in them
//  - the name is looked up here and the connection goes to that checked answer, so a name that points inside our own
//    network (or changes its answer between the check and the connection) is refused, on every redirect too
//  - robots.txt is followed; pages, size, time and redirects are all capped
//  - page text is only ever data. Parsing is a single pass, so a hostile page can't tie up the server.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { gunzipSync, inflateSync, brotliDecompressSync } from 'node:zlib';

export const AGENT = 'OSMOSIS-Setup/1.0 (+https://github.com/RyleeBenson/osmosis-os)';
const ROBOT = 'serviceroadops-setup';
// 80 pages: a rental or product catalogue has a page per item. The time limit is what really stops a read, so one request never runs past the server's own.
export const LIMITS = { pages: 80, pdfs: 4, page: 2_000_000, pdf: 6_000_000, image: 220_000, ms: 70_000, one: 12_000, hops: 5, text: 14_000, all: 400_000 };
const say = (m: string) => Object.assign(new Error(m), { plain: true });

// ---------------------------------------------------------------- addresses
/** Every IPv4 range that is not an ordinary public host. The looking browser (looker.ts) refuses the same ones from inside. */
export const NOT_PUBLIC4: [string, number][] = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]];
export const ODD6: [string, number][] = [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]];
const blocked = new net.BlockList();
for (const [a, n] of NOT_PUBLIC4) blocked.addSubnet(a, n, 'ipv4');
// Azure answers its own platform services on this public-looking address.
blocked.addAddress('168.63.129.16', 'ipv4');
const global6 = new net.BlockList(); global6.addSubnet('2000::', 3, 'ipv6');
// Inside 2000::/3 but not plain public hosts: documentation, Teredo and 6to4 (both can wrap a private IPv4 address).
const odd6 = new net.BlockList(); for (const [a, n] of ODD6) odd6.addSubnet(a, n, 'ipv6');
/** True for any address that is not an ordinary public host. */
export function privateIp(ip: string) {
  const v = net.isIP(ip);
  if (v === 4) return blocked.check(ip, 'ipv4');
  if (v === 6) return !global6.check(ip, 'ipv6') || odd6.check(ip, 'ipv6');
  return true;
}

/** A web address as a person types it ("acme.ca", "www.acme.ca/about"), or a plain reason it can't be used. */
export function siteUrl(raw: string, max = 500): URL {
  const s = String(raw ?? '').trim();
  if (!s || s.length > max || /\s/.test(s)) throw say('That does not look like a web address. Try it like yourcompany.ca.');
  let u: URL;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`); } catch { throw say('That does not look like a web address. Try it like yourcompany.ca.'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw say('Only ordinary web addresses can be read (http or https).');
  if (u.username || u.password) throw say('Leave sign-in details out of the address.');
  if (u.port) throw say('Only ordinary public websites can be read.');
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (net.isIP(h.replace(/^\[|\]$/g, '')) || !h.includes('.') || !/[a-z]/.test(h.split('.').pop()!) || /\.(local|localhost|internal|intranet|lan|home|corp|arpa|onion)$/.test(h)) throw say('Only ordinary public websites can be read.');
  u.hostname = h; u.hash = '';
  return u;
}

const SOCIAL: [RegExp, string][] = [[/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, 'Facebook'], [/(^|\.)instagram\.com$/, 'Instagram'], [/(^|\.)linkedin\.com$/, 'LinkedIn'], [/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube'], [/(^|\.)(tiktok\.com)$/, 'TikTok'], [/(^|\.)(x\.com|twitter\.com)$/, 'X'], [/^(g\.page|maps\.app\.goo\.gl|maps\.google\.[a-z.]+|business\.google\.com|g\.co)$/, 'Google Business']];
/** Which social platform an address belongs to, or ''. These are kept as links and never fetched. */
export function socialOf(u: URL) {
  const h = u.hostname.toLowerCase();
  if (/^(www\.)?google\.[a-z.]+$/.test(h) && /^\/maps/.test(u.pathname)) return 'Google Business';
  return SOCIAL.find(([re]) => re.test(h))?.[1] ?? '';
}
/** A company's own profile, not a share button or a single post. */
const profileLink = (u: URL) => u.pathname.length > 1 && !/\/(sharer?|share|intent|dialog|plugins|embed|watch|hashtag|p|reel|posts|status|login|shareArticle)(\/|\.php|$)/i.test(u.pathname);
const bare = (h: string) => h.toLowerCase().replace(/^www\./, '');

// ---------------------------------------------------------------- one request
export interface Got { url: URL; status: number; type: string; body: Buffer }
type Lookup = (host: string, opts: any, cb: (err: any, address?: any, family?: number) => void) => void;
/** Looks a name up and hands back only addresses that were checked. One private answer refuses the whole name. */
export const safeLookup: Lookup = (host, opts, cb) => {
  dns.lookup(host, { all: true, family: opts?.family || 0 }, (err, list) => {
    if (err) return cb(err);
    if (!list.length || list.some(a => privateIp(a.address))) return cb(Object.assign(say('Only ordinary public websites can be read.'), { code: 'EPRIVATE' }));
    if (opts?.all) cb(null, list); else cb(null, list[0].address, list[0].family);
  });
};

function once(u: URL, max: number, ms: number, accept: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((res, rej) => {
    let done = false;
    const end = (fn: () => void) => { if (!done) { done = true; clearTimeout(timer); fn(); } };
    const q = (u.protocol === 'https:' ? https : http).request(u, { method: 'GET', lookup: safeLookup as any, agent: false, headers: { 'user-agent': AGENT, accept, 'accept-encoding': 'gzip, deflate, br', 'accept-language': 'en-CA,en;q=0.9' } }, r => {
      const parts: Buffer[] = []; let n = 0;
      r.on('data', (d: Buffer) => { n += d.length; if (n > max) { end(() => rej(say('That page is too large to read.'))); q.destroy(); } else parts.push(d); });
      r.on('error', e => end(() => rej(e)));
      r.on('end', () => end(() => {
        try {
          let body = Buffer.concat(parts); const enc = String(r.headers['content-encoding'] ?? '').toLowerCase(), o = { maxOutputLength: max };
          if (body.length) body = enc.includes('br') ? brotliDecompressSync(body, o) : enc.includes('gzip') ? gunzipSync(body, o) : enc.includes('deflate') ? inflateSync(body, o) : body;
          res({ status: r.statusCode ?? 0, headers: r.headers, body });
        } catch { rej(say('That page could not be opened.')); }
      }));
    });
    const timer = setTimeout(() => { end(() => rej(say('It took too long to answer.'))); q.destroy(); }, ms);
    q.on('error', e => end(() => rej(e)));
    q.end();
  });
}

/** Fetch one address, following redirects. Every hop is checked again; `stay` keeps it on the same site. */
export async function get(start: URL, o: { max?: number; ms?: number; stay?: string; accept?: string; ok?: (u: URL) => boolean } = {}): Promise<Got> {
  let u = siteUrl(start.href);
  const until = Date.now() + (o.ms ?? LIMITS.one);
  for (let hop = 0; hop <= LIMITS.hops; hop++) {
    const left = until - Date.now(); if (left <= 0) throw say('It took too long to answer.');
    const r = await once(u, o.max ?? LIMITS.page, left, o.accept ?? 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5');
    if (r.status >= 300 && r.status < 400 && r.headers.location) {
      let next: URL; try { next = siteUrl(new URL(r.headers.location, u).href); } catch { throw say('It sends visitors to an address that can\'t be read.'); }
      const social = socialOf(next); if (social) throw Object.assign(say(`It goes straight to ${social}.`), { social: next.href });
      if (o.stay && bare(next.hostname) !== o.stay) throw say('It leads to a different website.');
      if (o.ok && !o.ok(next)) throw say('The site asks automated readers not to open it.');
      u = next; continue;
    }
    return { url: u, status: r.status, type: String(r.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase(), body: r.body };
  }
  throw say('It redirects too many times.');
}

// ---------------------------------------------------------------- robots.txt (RFC 9309)
/** The rules that apply to us: our own group if there is one, else the one for everybody. */
export function robots(text: string) {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = []; let cur: (typeof groups)[0] | null = null, open = false;
  const maps: string[] = [];
  for (const line of text.slice(0, 500_000).split(/\r?\n/)) {
    const at = line.indexOf(':'); if (at < 0) continue;
    const k = line.slice(0, at).trim().toLowerCase(), v = line.slice(at + 1).split('#')[0].trim();
    if (k === 'user-agent') { if (!open || !cur) { cur = { agents: [], rules: [] }; groups.push(cur); open = true; } cur.agents.push(v.toLowerCase()); }
    else if (k === 'allow' || k === 'disallow') { open = false; if (cur && v && v.length <= 300) cur.rules.push({ allow: k === 'allow', path: v }); }
    else if (k === 'sitemap') { if (maps.length < 5) maps.push(line.slice(at + 1).trim()); }
  }
  const own = groups.filter(g => g.agents.includes(ROBOT)), use = (own.length ? own : groups.filter(g => g.agents.includes('*'))).flatMap(g => g.rules).slice(0, 2000);
  return { maps, ok: (u: URL) => {
    const p = u.pathname + u.search; let best = -1, allow = true;
    for (const r of use) if (r.path.length >= best && hits(r.path, p)) { if (r.path.length > best || r.allow) allow = r.allow; best = r.path.length; }
    return allow;
  } };
}
/** A robots path with * and a closing $, matched without a regular expression. */
function hits(rule: string, path: string) {
  const end = rule.endsWith('$'), bits = (end ? rule.slice(0, -1) : rule).split('*');
  if (!path.startsWith(bits[0])) return false;
  let at = bits[0].length;
  for (let i = 1; i < bits.length; i++) {
    if (end && i === bits.length - 1) return path.length - bits[i].length >= at && path.endsWith(bits[i]);
    const f = path.indexOf(bits[i], at); if (f < 0) return false; at = f + bits[i].length;
  }
  return !end || at === path.length;
}

// ---------------------------------------------------------------- page to text
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: '...', copy: '(c)', reg: '', trade: '', bull: '-', middot: '-', deg: ' deg', frac12: '1/2', times: 'x' };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z0-9]{2,10});/gi, (m, e: string) => {
  if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
  const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 31 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : ' ';
});
const attrs = (tag: string) => { const o: Record<string, string> = {}; for (const m of tag.slice(0, 4000).matchAll(/([a-zA-Z][\w:-]*)\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+)/g)) { const k = m[1].toLowerCase(); if (!(k in o)) o[k] = decode(m[2].replace(/^["']|["']$/g, '')); } return o; };
const BLOCK = new Set(['p', 'div', 'br', 'li', 'ul', 'ol', 'tr', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article', 'header', 'footer', 'nav', 'main', 'aside', 'address', 'form', 'dt', 'dd', 'blockquote', 'figure', 'figcaption', 'hr', 'option', 'button']);
const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'textarea', 'select']);
export interface Parsed { title: string; description: string; text: string; links: { href: string; text: string }[]; images: { src: string; hint: string }[]; icon: string; share: string; css: string[]; inline: string; themeColor: string; frame: boolean }
export function parse(html: string): Parsed {
  const low = html.replace(/[A-Z]+/g, x => x.toLowerCase());
  const out: string[] = [], p: Parsed = { title: '', description: '', text: '', links: [], images: [], icon: '', share: '', css: [], inline: '', themeColor: '', frame: false };
  let i = 0, inTitle = false, link: { href: string; from: number } | null = null; const gone = new Set<string>();
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    const chunk = html.slice(i, lt < 0 ? html.length : lt);
    if (chunk) { if (inTitle) p.title += chunk; else out.push(chunk); }
    if (lt < 0) break;
    if (low.startsWith('<!--', lt)) { const e = html.indexOf('-->', lt + 4); if (e < 0) break; i = e + 3; continue; }
    const m = /^<(\/?)([a-z][a-z0-9:-]{0,30})/.exec(low.slice(lt, lt + 40));
    if (!m) { if (/^<[!?]/.test(low.slice(lt, lt + 2))) { const e = html.indexOf('>', lt); if (e < 0) break; i = e + 1; } else { out.push('<'); i = lt + 1; } continue; }
    // The end of the tag, past any > inside quotes. An unclosed quote ends the page here instead of scanning it again.
    let e = lt + m[0].length, q = '';
    for (; e < html.length; e++) { const ch = html[e]; if (q) { if (ch === q) q = ''; } else if (ch === '"' || ch === "'") q = ch; else if (ch === '>') break; }
    if (e >= html.length) break;
    const raw = html.slice(lt, e + 1), name = m[2], close = !!m[1]; i = e + 1;
    if (name === 'title') { inTitle = !close && !p.title; continue; }
    if (close) { if (name === 'a' && link) { if (p.links.length < 800) p.links.push({ href: link.href, text: out.slice(link.from).join('').replace(/\s+/g, ' ').trim().slice(0, 120) }); link = null; } if (BLOCK.has(name)) out.push('\n'); continue; }
    if (SKIP.has(name)) {
      const a = attrs(raw); if (name === 'iframe') p.frame = true;
      if (gone.has(name)) break;
      const stop = raw.endsWith('/>') && name === 'svg' ? i : low.indexOf(`</${name}`, i);
      if (stop < 0) { gone.add(name); if (name === 'svg' || name === 'iframe') continue; break; }
      const inner = html.slice(i, stop);
      if (name === 'style' && p.inline.length < 200_000) p.inline += inner.slice(0, 100_000);
      if (name === 'script' && /ld\+json/i.test(a.type ?? '') && inner.length < 20_000) out.push('\n', jsonFacts(inner), '\n');
      if (stop > i || !raw.endsWith('/>')) { const g = html.indexOf('>', stop); if (g < 0) break; i = Math.max(i, g + 1); }
      continue;
    }
    if (name === 'a') { const a = attrs(raw); if (a.href) { link = { href: a.href, from: out.length }; if (/^(tel|mailto):/i.test(a.href)) out.push(` ${a.href.replace(/^(tel|mailto):/i, '').split('?')[0]} `); } }
    else if (name === 'img') { const a = attrs(raw); const src = a.src && !a.src.startsWith('data:') ? a.src : a['data-src'] ?? ''; if (src && p.images.length < 200) p.images.push({ src, hint: `${a.alt ?? ''} ${a.class ?? ''} ${a.id ?? ''} ${src.split('/').pop() ?? ''}`.slice(0, 300) }); if (a.alt) out.push(` ${a.alt.slice(0, 200)} `); }
    else if (name === 'meta') { const a = attrs(raw), k = (a.name ?? a.property ?? '').toLowerCase(); if (k === 'description' || (k === 'og:description' && !p.description)) p.description = a.content ?? ''; if (k === 'theme-color') p.themeColor = a.content ?? ''; if (k === 'og:image') p.share ||= a.content ?? ''; }
    else if (name === 'link') { const a = attrs(raw), r = (a.rel ?? '').toLowerCase(); if (r.includes('stylesheet') && a.href && p.css.length < 10) p.css.push(a.href); if (r.includes('apple-touch-icon')) p.icon = a.href ?? ''; }
    if (BLOCK.has(name)) out.push('\n'); else if (name === 'td' || name === 'th') out.push(' | ');
  }
  p.title = decode(p.title).replace(/\s+/g, ' ').trim().slice(0, 200); p.description = p.description.replace(/\s+/g, ' ').trim().slice(0, 500);
  // Zero-width and direction marks hide text from the person reading the source; none belong in a fact.
  p.text = decode(out.join('')).replace(/[​-‏‪-‮⁠-⁩﻿]/g, '').split('\n').map(l => l.replace(/[ \t\r\f\v ]+/g, ' ').trim()).filter(l => l && l !== '|').join('\n');
  return p;
}
/** The business facts a site publishes for search engines: name, phone, address, hours. */
function jsonFacts(s: string) {
  const keep = /^(name|legalName|telephone|email|streetAddress|addressLocality|addressRegion|postalCode|openingHours|dayOfWeek|opens|closes|description|slogan|foundingDate|areaServed|priceRange)$/, got: string[] = [];
  const walk = (v: any, k: string, d: number) => { if (d > 8 || got.length > 60) return; if (Array.isArray(v)) v.forEach(x => walk(x, k, d + 1)); else if (v && typeof v === 'object') for (const [a, b] of Object.entries(v)) walk(b, a, d + 1); else if (keep.test(k) && v != null) got.push(`${k}: ${String(v).replace(/.*schema\.org\//, '').slice(0, 400)}`); };
  try { walk(JSON.parse(s), '', 0); } catch { return ''; }
  return got.join('\n');
}

// ---------------------------------------------------------------- look: colours and fonts
/** The site's own colours (most used first, greys left out) and its first-choice fonts. */
export function look(css: string, theme = '') {
  const n = new Map<string, number>(), f = new Map<string, number>();
  const add = (hex: string, by = 1) => {
    let h = hex.toLowerCase(); if (h.length === 4) h = `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}`;
    const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); if (Math.max(r, g, b) - Math.min(r, g, b) < 48) return;
    n.set(h, (n.get(h) ?? 0) + by);
  };
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(theme.trim())) add(theme.trim(), 1000);
  // WordPress writes its stock palette into every page whether the site uses it or not.
  const own = css.replace(/--wp--preset--[^;}]{0,200}[;}]/g, ';');
  for (const m of own.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) add(m[0]);
  // A colour is often named once and used by its name: count those uses too.
  const uses = new Map<string, number>(); for (const m of own.matchAll(/var\(\s*(--[\w-]{1,60})/g)) uses.set(m[1], (uses.get(m[1]) ?? 0) + 1);
  for (const m of own.matchAll(/(--[\w-]{1,60})\s*:\s*(#(?:[0-9a-f]{6}|[0-9a-f]{3}))\b/gi)) { const k = uses.get(m[1]); if (k) { add(m[2], k); uses.delete(m[1]); } }
  for (const m of own.matchAll(/font-family\s*:\s*([^;}]{1,200})/gi)) { const x = m[1].split(',')[0].replace(/["']|!important/g, '').trim(); if (/^[a-z][\w -]{1,40}$/i.test(x) && !/^(inherit|initial|unset|var|sans-serif|serif|monospace|system-ui|arial|helvetica|times|georgia|verdana|-apple-system|blinkmacsystemfont)/i.test(x) && !/icon|awesome|dashicons|glyph|swiper|slick|eleg|star|woocommerce/i.test(x)) f.set(x, (f.get(x) ?? 0) + 1); }
  const top = (m: Map<string, number>, k: number) => [...m].sort((a, b) => b[1] - a[1]).slice(0, k).map(x => x[0]);
  return { colours: top(n, 4), fonts: top(f, 2) };
}

// ---------------------------------------------------------------- the whole site
export interface Page { id: string; url: string; title: string; text: string; pdf?: string }
export interface Site { home: string; host: string; pages: Page[]; missed: { url: string; why: string }[]; more: number; social: { platform: string; url: string }[]; colours: string[]; fonts: string[]; logo: string; at: string }
const WANT: [RegExp, number][] = [[/about|who-we-are|our-story|company/i, 9], [/service|what-we-do|capabilit|solution/i, 9], [/contact|location|find-us|hours|yard|branch/i, 9], [/equipment|fleet|truck|unit/i, 8], [/rate|pric/i, 8], [/rental|product|catalog/i, 7], [/safety|certif|cor\b|quality|hse/i, 7], [/area|region|where/i, 6], [/team|staff|people/i, 4], [/project|work|gallery|portfolio/i, 4], [/testimonial|review/i, 4], [/faq/i, 4], [/career|job/i, 2], [/blog|news|20\d\d\//i, -4]];
const NOT = /\/(wp-admin|wp-login|wp-json|wp-content\/(?!uploads\/.*\.pdf)|cart|checkout|my-account|account|login|signin|sign-in|logout|register|search|feed|xmlrpc|cdn-cgi|tag|author|category|privacy|terms|cookie)([\/?.-]|$)/i;
const reason = (e: any) => e?.plain ? String(e.message) : e?.code === 'ENOTFOUND' || e?.code === 'EAI_AGAIN' ? 'There is no website at that address.' : /CERT|SSL|TLS|self.signed/i.test(`${e?.code} ${e?.message}`) ? 'Its security certificate is not valid.' : 'It did not answer.';

/** A page without the menu and footer earlier pages already had. Those come as a run of known lines: at the top, at the bottom,
 *  or a long one in between. A single repeated line is content ("per day" under every item, the headings of each price table),
 *  and so is any line with a price or table cells. Adds this page's lines to `seen`. */
export function unrepeated(page: string[], seen: Set<string>): string[] {
  const old = page.map(l => seen.has(l.toLowerCase()) && !/\p{Sc}\s?\d| \| |^\|/u.test(l)), out: string[] = [];
  for (let i = 0; i < page.length;) {
    let j = i; while (j < page.length && old[j]) j++;
    if (j > i && i > 0 && j < page.length && j - i < 6) out.push(...page.slice(i, j));
    if (j < page.length) out.push(page[j]);
    i = j + 1;
  }
  for (const l of page) seen.add(l.toLowerCase());
  return out;
}

/** Read a site: the home page, then the pages most likely to describe the company, within the limits. */
export async function readSite(start: string, o: { pages?: number } = {}): Promise<Site> {
  const t0 = Date.now(), cap = Math.min(o.pages ?? LIMITS.pages, LIMITS.pages), left = () => LIMITS.ms - (Date.now() - t0);
  const first = siteUrl(start); const s = socialOf(first);
  if (s) throw Object.assign(say(`That is a ${s} page, not a website.`), { social: first.href });
  const rulesFor = async (u: URL) => {
    try {
      const r = await get(new URL('/robots.txt', u), { max: 600_000, ms: 8000 });
      // No robots.txt means no rules. A server error means "don't know", which the standard treats as no.
      return r.status >= 500 ? { maps: [], ok: () => false } : r.status >= 400 || /html/.test(r.type) ? robots('') : robots(r.body.toString('utf8'));
    } catch { return robots(''); }
  };
  let rules = await rulesFor(first), home: Got;
  const refuse = () => say('The site asks automated readers not to open it. Upload its text, or a brochure, instead.');
  if (!rules.ok(first)) throw refuse();
  try { home = await get(first); }
  catch (e: any) {
    if (e?.social) throw e;
    // Plenty of small sites still have no https, or only answer with www.
    const typed = /^[a-z][a-z0-9+.-]*:\/\//i.test(String(start).trim());
    if (typed || e?.code === 'EPRIVATE') throw say(reason(e));
    try { const u = new URL(first.href); u.protocol = 'http:'; home = await get(u); } catch { throw say(reason(e)); }
  }
  const host = bare(home.url.hostname);
  if (host !== bare(first.hostname)) { rules = await rulesFor(home.url); if (!rules.ok(home.url)) throw refuse(); }
  if (home.status === 401 || home.status === 403 || home.status === 429) throw say('The site turned our reader away. Upload its text, or a brochure, instead.');
  if (home.status >= 400) throw say(`The site answered with an error (${home.status}).`);
  if (!/html/.test(home.type)) throw say('That address is a file, not a website. Upload the file instead.');

  const site: Site = { home: home.url.href, host, pages: [], missed: [], more: 0, social: [], colours: [], fonts: [], logo: '', at: new Date().toISOString() };
  const key = (u: URL) => `${bare(u.hostname)}${u.pathname.replace(/\/(index\.(html?|php))?$/, '')}${u.search}`.toLowerCase();
  const queue = new Map<string, { u: URL; score: number; pdf: boolean }>(), seen = new Set<string>([key(home.url)]), lines = new Set<string>();
  let total = 0;
  const offer = (href: string, text: string, base: URL) => {
    let u: URL; try { u = siteUrl(new URL(href, base).href); } catch { return; }
    const plat = socialOf(u); if (plat) { if (profileLink(u) && !site.social.some(x => x.platform === plat)) site.social.push({ platform: plat, url: u.href }); return; }
    if (bare(u.hostname) !== host || NOT.test(u.pathname) || u.search.length > 60) return;
    const pdf = /\.pdf$/i.test(u.pathname); if (!pdf && /\.[a-z0-9]{2,5}$/i.test(u.pathname) && !/\.(html?|php|aspx?)$/i.test(u.pathname)) return;
    const k = key(u); if (seen.has(k) || queue.has(k) || queue.size > 600) return;
    const words = `${decodeURIComponent(u.pathname.replace(/%(?![0-9a-f]{2})/gi, '%25').replace(/%[89a-f][0-9a-f]/gi, ''))} ${text}`;
    queue.set(k, { u, pdf, score: WANT.reduce((n, [re, w]) => n + (re.test(words) ? w : 0), 0) - u.pathname.split('/').filter(Boolean).length - (u.search ? 2 : 0) });
  };
  const take = (g: Got) => {
    const p = parse(g.body.toString('utf8'));
    const fresh = unrepeated(p.text.split('\n'), lines).join('\n');
    const text = [p.description && !lines.has(p.description.toLowerCase()) ? p.description : '', fresh].filter(Boolean).join('\n').slice(0, Math.max(0, Math.min(LIMITS.text, LIMITS.all - total)));
    total += text.length;
    for (const l of p.links) offer(l.href, l.text, g.url);
    if (text.length > 20) site.pages.push({ id: `P${site.pages.length + 1}`, url: g.url.href, title: p.title || g.url.pathname, text });
    return p;
  };
  const front = take(home);
  if (front.text.length < 200 && site.pages.length) site.missed.push({ url: home.url.href, why: 'Its front page has almost no text to read (it is mostly pictures or built by scripts).' });

  // Sitemaps name pages the menu leaves out.
  const maps = [...rules.maps, new URL('/sitemap.xml', home.url).href].slice(0, 2);
  for (let i = 0; i < maps.length && i < 5 && left() > 40_000; i++) {
    try {
      const u = siteUrl(new URL(maps[i], home.url).href); if (bare(u.hostname) !== host || !rules.ok(u)) continue;
      const r = await get(u, { stay: host, ms: 8000, ok: rules.ok }); if (r.status !== 200) continue;
      const x = r.body.toString('utf8'); let n = 0;
      for (const m of x.matchAll(/<loc>\s*([^<\s]{1,500})\s*<\/loc>/g)) { if (++n > 400) break; const loc = decode(m[1]); if (/\.xml(\?|$)/i.test(loc)) { if (maps.length < 5 && !maps.includes(loc) && !/post|tag|author|category/i.test(loc)) maps.push(loc); } else offer(loc, '', u); }
    } catch { /* a missing sitemap is normal */ }
  }

  // A few at a time, best first; links found on the way join the queue.
  let pdfs = 0, started = 1;
  const next = () => { let k = '', best: any = null; for (const [a, b] of queue) if ((!b.pdf || pdfs < LIMITS.pdfs) && (!best || b.score > best.score)) { k = a; best = b; } if (best) { queue.delete(k); seen.add(k); if (best.pdf) pdfs++; } return best; };
  const worker = async () => {
    while (started < cap && left() > 3000 && total < LIMITS.all) {
      const q = next(); if (!q) return; started++;
      if (!rules.ok(q.u)) { site.missed.push({ url: q.u.href, why: 'The site asks automated readers not to open it.' }); started--; continue; }
      try {
        const g = await get(q.u, { stay: host, ms: Math.min(LIMITS.one, left()), max: q.pdf ? LIMITS.pdf : LIMITS.page, ok: rules.ok });
        if (g.status !== 200) { if (g.status !== 404) site.missed.push({ url: q.u.href, why: `It answered with an error (${g.status}).` }); continue; }
        const k = key(g.url); if (k !== key(q.u)) { if (seen.has(k)) continue; seen.add(k); }
        if (g.type === 'application/pdf' && g.body.subarray(0, 5).toString('latin1') === '%PDF-') site.pages.push({ id: `P${site.pages.length + 1}`, url: g.url.href, title: decodeName(g.url), text: '', pdf: g.body.toString('base64') });
        else if (/html/.test(g.type)) take(g);
      } catch (e) { site.missed.push({ url: q.u.href, why: reason(e) }); }
    }
  };
  while (started < cap && queue.size && left() > 3000 && total < LIMITS.all) { const was = started; await Promise.all([worker(), worker(), worker(), worker()]); if (started === was) break; }
  site.more = queue.size;

  // The look: styles from the same site, and one logo picture.
  let css = front.inline;
  for (const h of front.css.slice(0, 4)) { if (left() < 2000 || css.length > 600_000) break; try { const u = siteUrl(new URL(h, home.url).href); if (bare(u.hostname) !== host || !rules.ok(u)) continue; const r = await get(u, { stay: host, max: 600_000, ms: Math.min(5000, left()), ok: rules.ok }); if (r.status === 200 && /css/.test(r.type)) css += r.body.toString('utf8'); } catch { /* the look is a bonus */ } }
  Object.assign(site, look(css.slice(0, 900_000), front.themeColor));
  const marks = [...front.images.filter(x => (/logo|lockup|wordmark/i.test(x.hint) || x === front.images[0] && /brand/i.test(x.src)) && !/partner|client|customer|member|sponsor|payment|award|footer/i.test(x.hint)).slice(0, 2).map(x => x.src), front.icon].filter(Boolean);
  for (const m of marks) {
    if (site.logo || left() < 1500) break;
    try {
      const u = siteUrl(new URL(m, home.url).href); if (bare(u.hostname) === host && !rules.ok(u)) continue;
      const r = await get(u, { max: LIMITS.image, ms: Math.min(6000, left()), accept: 'image/png,image/jpeg,image/webp,image/svg+xml' });
      const type = imageType(r.body); if (r.status === 200 && type) site.logo = `data:${type};base64,${r.body.toString('base64')}`;
    } catch { /* no logo is fine */ }
  }
  if (!site.pages.length) throw say('The pages opened, but there was no text on them to read. Upload a brochure or a price sheet instead.');
  return site;
}
const decodeName = (u: URL) => { const n = u.pathname.split('/').pop() ?? 'PDF'; try { return decodeURIComponent(n); } catch { return n; } };
/** By its first bytes, not by what the site calls it. */
function imageType(b: Buffer) {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  const s = b.subarray(0, 600).toString('utf8').trimStart(); if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]{0,300}?-->\s*)?(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(s)) return 'image/svg+xml';
  return '';
}
