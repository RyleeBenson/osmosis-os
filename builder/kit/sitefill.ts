// Fills a website's pages with a company's own records. The AI writes plain HTML with a few extra tags; this turns them into
// finished pages, in the sealed computer while it is being made and on the server when it is shown or published. No code from
// the AI ever runs here: a page is words with gaps in it. Every value is made safe for the place it lands in.
// Two copies that must be the same (tests/site-fill.test.mjs): builder/kit/sitefill.ts and worker/src/ops/builder/sitefill.ts.
//
//   {{price|money}}                                     a value, or nothing when it is blank
//   <sr-each list="cars" where="status is For sale" sort="-price" limit="6"> .. </sr-each>     sort="-x": highest first
//   <sr-each of="photos"> .. </sr-each>                  a list inside the record: photos have src, alt, wide, high
//   <sr-if has="price"> .. <sr-else></sr-else> .. </sr-if>     also where="price over 50000" and list="cars" where=".."
//   <sr-count list="cars" where=".."></sr-count>          how many
//   <sr-part name="top"></sr-part>                        parts/top.html
//   <sr-ask> .. </sr-ask>                                a form that asks the company something, with the record it is on attached
//   <sr-page list="cars" at="/cars/{{year}}-{{make}}-{{model}}">     first thing in a file: one page for each record
export type Row = Record<string, any>;
export interface SiteData { site: Row; lists: Record<string, Row[]>; /** The company's money, when it isn't dollars and cents: its sign, and how many decimals. */ money?: Money; /** Where a question is sent. '#' while it is being made; missing when the owner has no form on the site. */ ask?: string }
export interface Money { sign: string; decimals: number }
export interface Page { path: string; html: string; from: string; /** The record this page is for. */ of?: { list: string; row: Row } }
export interface Filled { pages: Page[]; problems: string[] }
type Node = { k: 'text'; s: string } | { k: 'val'; key: string; as: string; at: 'text' | 'url' | 'json' | 'bad'; raw: string } | { k: 'tag'; name: string; a: Record<string, string>; kids: Node[]; other: Node[] };

const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === '' || (Array.isArray(v) && !v.length);
export const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
export const slug = (s: unknown) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
/** An amount as people type it: "$58,900", "58900.00". null when it isn't one, so "Call us" stays as it was written. */
const num = (v: unknown, m?: Money) => { let s = String(v ?? '').trim(); if (m) s = s.replace(m.sign, '').trim(); return /^-?\$?\s*-?\d{1,3}(,\d{3})+(\.\d+)?$|^-?\$?\s*-?\d+(\.\d+)?$/.test(s) ? Number(s.replace(/[$,\s]/g, '')) : null; };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const FORMS: Record<string, (v: any, m?: Money) => string> = {
  money: (v, m) => { const n = num(v, m), d = m?.decimals ?? 2; return n === null ? String(v) : `${n < 0 ? '-' : ''}${m?.sign ?? '$'}${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : d, maximumFractionDigits: d })}`; },
  number: v => { const n = num(v); return n === null ? String(v) : n.toLocaleString('en-US', { maximumFractionDigits: 2 }); },
  date: v => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(v)); return m && MONTHS[+m[2] - 1] ? `${MONTHS[+m[2] - 1]} ${+m[3]}, ${m[1]}` : String(v); },
  upper: v => String(v).toUpperCase(), lower: v => String(v).toLowerCase(), slug,
  tel: v => String(v).replace(/(?!^\+)[^\d]/g, ''),
};
/** Only somewhere a link may go. Anything else, such as javascript:, becomes a link to nowhere. */
export const safeUrl = (v: unknown) => { const s = String(v ?? '').replace(/[\u0000-\u0020]+/g, ''); return /^(https?:\/\/|mailto:|tel:|sms:|\/(?!\/)|#|\?|media\/)/i.test(s) ? s : /^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('//') ? '#' : s; };

// ---------------- reading a page ----------------
const TAG = /<(\/?)sr-([a-z]+)((?:\s+[a-z-]+\s*=\s*"[^"]*")*)\s*(\/?)>|\{\{([^{}]*)\}\}/g;
const KNOWN = ['each', 'if', 'else', 'part', 'page', 'count', 'ask'];
/** Where in the page a value lands: that decides how it is made safe. Worked out from the page as written, before anything is filled in. */
function placeOf(before: string): 'text' | 'url' | 'json' | 'bad' {
  const open = /<(script|style)\b([^>]*)>(?![\s\S]*<\/\1\s*>)[\s\S]*$/i.exec(before.slice(Math.max(0, before.search(/<(script|style)\b(?![\s\S]*<\/(script|style)\s*>)/i))));
  if (open && before.search(/<(script|style)\b/i) >= 0) return /application\/ld\+json/i.test(open[2]) ? 'json' : 'bad';
  const lt = before.lastIndexOf('<'), gt = before.lastIndexOf('>'); if (lt <= gt) return 'text';
  const inside = before.slice(lt), attr = /([a-z:-]+)\s*=\s*("[^"]*|'[^']*)$/i.exec(inside); if (!attr) return 'bad';   // a value may never be a tag, an attribute's name or unquoted
  const name = attr[1].toLowerCase(), so = attr[2].slice(1);
  if (name.startsWith('on') || name === 'style' || name === 'srcdoc') return 'bad';
  return ['href', 'src', 'action', 'formaction', 'poster', 'xlink:href'].includes(name) && !so.trim() ? 'url' : 'text';
}
export function read(html: string, file: string, bad: string[]): Node[] {
  const top: Node[] = [], stack: { n: Extract<Node, { k: 'tag' }>; into: Node[] }[] = []; let at = 0, m: RegExpExecArray | null; TAG.lastIndex = 0;
  const here = () => stack.length ? stack[stack.length - 1].into : top, put = (n: Node) => { here().push(n); };
  while ((m = TAG.exec(html))) {
    if (m.index > at) put({ k: 'text', s: html.slice(at, m.index) }); at = m.index + m[0].length;
    if (m[5] !== undefined) {
      const [key, as = ''] = m[5].split('|').map(x => x.trim()), place = placeOf(html.slice(0, m.index).replace(/\{\{[^{}]*\}\}/g, ''));
      if (!/^(site\.)?[A-Za-z_][\w-]*$/.test(key)) bad.push(`${file}: {{${m[5].slice(0, 60)}}} is not a field. Use {{field}} or {{field|${Object.keys(FORMS).join('} or {{field|')}}.`);
      else if (as && !FORMS[as]) bad.push(`${file}: {{${key}|${as}}}: there is no "${as}". There is ${Object.keys(FORMS).join(', ')}.`);
      else if (place === 'bad') bad.push(`${file}: {{${key}}} can't go there. A value can be words on the page, inside a quoted attribute (not style or on..), or in a JSON-LD script. For a script, put it in a data- attribute and read that.`);
      put({ k: 'val', key, as, at: place, raw: m[0] }); continue;
    }
    const name = m[2]; if (!KNOWN.includes(name)) { bad.push(`${file}: there is no <sr-${name}>. There is ${KNOWN.map(x => `sr-${x}`).join(', ')}.`); continue; }
    if (m[1]) {
      if (name === 'else' || name === 'part' || name === 'count' || name === 'page') continue;
      const s = stack.pop(); if (!s || s.n.name !== name) { bad.push(`${file}: </sr-${name}> closes ${s ? `<sr-${s.n.name}>` : 'nothing'}.`); if (s) stack.push(s); } continue;
    }
    const a: Record<string, string> = {}; for (const x of m[3].matchAll(/([a-z-]+)\s*=\s*"([^"]*)"/g)) a[x[1]] = x[2].replace(/&amp;/g, '&').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"');
    if (name === 'else') { const s = stack[stack.length - 1]; if (!s || s.n.name !== 'if') bad.push(`${file}: <sr-else> goes inside <sr-if>.`); else s.into = s.n.other; continue; }
    const n: Extract<Node, { k: 'tag' }> = { k: 'tag', name, a, kids: [], other: [] }; put(n);
    if ((name === 'each' || name === 'if' || name === 'ask') && !m[4]) stack.push({ n, into: n.kids });
  }
  if (at < html.length) put({ k: 'text', s: html.slice(at) });
  for (const s of stack) bad.push(`${file}: <sr-${s.n.name}> is never closed.`);
  return top;
}

// ---------------- which records ----------------
const COND = /^(.+?)\s+(is not|is|over|under|has)\s+(.+)$/i, FLAG = /^(.+?)\s+is\s+(not\s+)?blank$/i;
export function test(where: string, r: Row): boolean {
  return where.split(/\s+and\s+/i).every(part => {
    const f = FLAG.exec(part.trim()); if (f) return blank(r[f[1].trim()]) !== !!f[2];
    const c = COND.exec(part.trim()); if (!c) return false;
    const v = r[c[1].trim()], want = c[3].trim(), a = String(v ?? '').trim().toLowerCase(), b = want.toLowerCase();
    switch (c[2].toLowerCase()) {
      case 'is': return a === b; case 'is not': return a !== b; case 'has': return a.includes(b);
      default: { const x = num(v), y = num(want); return x !== null && y !== null && (c[2].toLowerCase() === 'over' ? x > y : x < y); }   // a blank price is not under anything
    }
  });
}
const keysIn = (where: string) => where.split(/\s+and\s+/i).map(p => (FLAG.exec(p.trim()) ?? COND.exec(p.trim()))?.[1].trim() ?? null);
/** Blanks go last whichever way it is sorted. */
export function sorted(rows: Row[], by: string) {
  const down = by.startsWith('-'), k = by.replace(/^-/, '');
  return [...rows].sort((a, b) => { const x = a[k], y = b[k]; if (blank(x) || blank(y)) return Number(blank(x)) - Number(blank(y)); const n = num(x), m = num(y), d = n !== null && m !== null ? n - m : String(x).localeCompare(String(y), 'en', { numeric: true }); return down ? -d : d; });
}

// ---------------- filling ----------------
interface Ctx { data: SiteData; parts: Record<string, string>; file: string; bad: Set<string>; deep: number }
const fieldsOf = (rows: Row[]) => new Set(rows.flatMap(r => Object.keys(r)));
function pick(a: Record<string, string>, scope: Row[], c: Ctx): Row[] {
  let rows: Row[];
  if (a.of) { const v = value(a.of, scope, c, true); rows = Array.isArray(v) ? v : []; }
  else { const l = c.data.lists[a.list ?? '']; if (!l) { c.bad.add(`${c.file}: there is no list called "${a.list ?? ''}". There is ${Object.keys(c.data.lists).join(', ') || 'none'}.`); return []; } rows = l; }
  const known = fieldsOf(rows);
  if (a.where) { for (const k of keysIn(a.where)) if (k === null) c.bad.add(`${c.file}: where="${a.where}" can't be read. Use "status is For sale", "price over 50000", "name has GT", "price is blank", joined with "and".`); else if (rows.length && !known.has(k)) c.bad.add(`${c.file}: where="${a.where}": there is no field called ${k}.`); rows = rows.filter(r => test(a.where, r)); }
  if (a.not === 'this') { const me = scope.find(s => s.__id !== undefined); rows = rows.filter(r => r.__id === undefined || r.__id !== me?.__id); }
  if (a.sort) { const k = a.sort.replace(/^-/, ''); if (known.size && !known.has(k)) c.bad.add(`${c.file}: sort="${a.sort}": there is no field called ${k}.`); rows = sorted(rows, a.sort); }
  if (a.limit) { const n = Math.floor(Number(a.limit)); if (!(n > 0)) c.bad.add(`${c.file}: limit="${a.limit}" has to be a number.`); else rows = rows.slice(0, n); }
  return rows;
}
function value(key: string, scope: Row[], c: Ctx, quiet = false): any {
  if (key.startsWith('site.')) { const k = key.slice(5); if (!(k in c.data.site)) c.bad.add(`${c.file}: there is no {{site.${k}}}. There is ${Object.keys(c.data.site).map(x => `site.${x}`).join(', ')}.`); return c.data.site[k]; }
  for (const r of scope) if (Object.prototype.hasOwnProperty.call(r, key)) return r[key];
  if (!quiet) c.bad.add(`${c.file}: there is no field called ${key} here.${scope[0] ? ` There is ${Object.keys(scope[0]).filter(k => k !== '__id').join(', ')}.` : ' It is outside any record: put it inside <sr-each>, or use {{site.name}}.'}`);
  return undefined;
}
function draw(nodes: Node[], scope: Row[], c: Ctx): string {
  let out = '';
  for (const n of nodes) {
    if (n.k === 'text') { out += n.s; continue; }
    if (n.k === 'val') {
      const v = value(n.key, scope, c); if (blank(v) || n.at === 'bad') continue; if (Array.isArray(v) || typeof v === 'object') { c.bad.add(`${c.file}: {{${n.key}}} is a list. Use <sr-each of="${n.key}">.`); continue; }
      const s = n.as && FORMS[n.as] ? FORMS[n.as](v, c.data.money) : v === true ? 'Yes' : v === false ? 'No' : String(v);
      out += n.at === 'url' ? esc(safeUrl(s)) : n.at === 'json' ? JSON.stringify(s).slice(1, -1).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' ') : esc(s); continue;
    }
    if (n.name === 'each') { const rows = pick(n.a, scope, c); rows.forEach((r, i) => { out += draw(n.kids, [{ ...r, n: i + 1 }, ...scope], c); }); }
    else if (n.name === 'ask') {
      if (!c.data.ask) { c.bad.add(`${c.file}: the plan has no question form, so <sr-ask> can't be used. People call or write instead.`); continue; }
      // The address, the record it is about and the trap for robots are ours; the boxes, words and look are the maker's.
      out += `<form data-ask method="post" action="${esc(c.data.ask)}" accept-charset="utf-8"><input type="hidden" name="about" value="${esc(scope.find(r => r.page)?.page ?? '')}"><span style="display:none" aria-hidden="true"><input name="website" tabindex="-1" autocomplete="off" aria-label="Leave this empty"></span>${draw(n.kids, scope, c)}<p data-ask-said role="status" hidden></p></form>`;
    }
    else if (n.name === 'count') out += String(pick(n.a, scope, c).length);
    else if (n.name === 'if') {
      let yes: boolean;
      if (n.a.list || n.a.of) yes = pick(n.a, scope, c).length > 0;
      else if (n.a.has) yes = !blank(value(n.a.has, scope, c));
      else if (n.a.where) { for (const k of keysIn(n.a.where)) if (k) value(k, scope, c); yes = test(n.a.where, Object.assign({}, ...[...scope].reverse())); }
      else { c.bad.add(`${c.file}: <sr-if> needs has="field", where="price over 5", or list="..".`); yes = false; }
      out += draw(yes ? n.kids : n.other, scope, c);
    } else if (n.name === 'part') {
      const src = c.parts[n.a.name ?? '']; if (src === undefined) { c.bad.add(`${c.file}: there is no parts/${n.a.name}.html.`); continue; } if (c.deep > 6) { c.bad.add(`${c.file}: parts/${n.a.name}.html goes round in a circle.`); continue; }
      const bad: string[] = [], tree = read(src, `parts/${n.a.name}.html`, bad); for (const b of bad) c.bad.add(b); out += draw(tree, scope, { ...c, file: `parts/${n.a.name}.html`, deep: c.deep + 1 });
    }
  }
  return out;
}
export const pathOf = (file: string) => { const p = file.replace(/\.html$/, ''); return p === 'index' ? '/' : `/${p.replace(/\/index$/, '')}`; };
/** Every finished page. files: the site's own, with names like index.html, parts/top.html. A page made for each record says so in
 *  its first line, and two records that would share an address get a number each. */
export function fill(files: Record<string, string>, data: SiteData, most = 2000): Filled {
  const bad = new Set<string>(), parts: Record<string, string> = {}, pages: Page[] = [], taken = new Map<string, number>();
  for (const [f, s] of Object.entries(files)) { const m = /^parts\/([\w-]+)\.html$/.exec(f); if (m) parts[m[1]] = s; }
  const add = (path: string, html: string, from: string, of?: Page['of']) => { let p = path; const n = (taken.get(path) ?? 0) + 1; taken.set(path, n); if (n > 1) p = `${path}-${n}`; if (pages.length < most) pages.push({ path: p, html, from, ...(of ? { of } : {}) }); };
  for (const [f, src] of Object.entries(files)) {
    if (!f.endsWith('.html') || f.startsWith('parts/')) continue;
    const said: string[] = [], tree = read(src, f, said), first = tree.findIndex(n => n.k !== 'text' || n.s.trim() !== ''), p = tree[first]; for (const b of said) bad.add(b);
    const c: Ctx = { data, parts, file: f, bad, deep: 0 };
    if (p?.k === 'tag' && p.name === 'page') {
      const rows = pick(p.a, [], c), at = read(p.a.at ?? '', f, said), rest = tree.slice(first + 1);
      if (!/^\/[\w-]+\/\{\{/.test(p.a.at ?? '')) bad.add(`${f}: <sr-page> needs at="/cars/{{year}}-{{make}}", an address with a folder and fields.`);
      for (const r of rows) { const [, dir, tail] = /^(\/[\w-]+\/)(.*)$/s.exec(at.map(n => n.k === 'text' ? n.s : n.k === 'val' ? String(value(n.key, [r], c) ?? '') : '').join('')) ?? [, '/page/', '']; add(`${dir}${slug(tail) || slug(r.__id) || 'item'}`, draw(rest, [r], c).trimStart(), f, { list: p.a.list ?? '', row: r }); }
    } else add(pathOf(f), draw(tree, [], c), f);
  }
  return { pages: [...pages.filter(p => p.path === '/'), ...pages.filter(p => p.path !== '/')], problems: [...bad] };
}
/** The address of each record's own page, put on the record as "page" so a list can link to it. Runs before fill. */
export function withPages(files: Record<string, string>, data: SiteData): SiteData {
  const lists = { ...data.lists };
  for (const [f, src] of Object.entries(files)) {
    if (!f.endsWith('.html') || f.startsWith('parts/')) continue; const m = /^\s*<sr-page((?:\s+[a-z-]+\s*=\s*"[^"]*")*)\s*\/?>/.exec(src); if (!m) continue;
    const list = /\slist\s*=\s*"([^"]*)"/.exec(m[1])?.[1] ?? '', rows = lists[list]; if (!rows) continue;
    const mark = rows.map((r, i) => ({ ...r, __id: r.__id ?? `r${i}` })), made = fill({ 'x.html': `${m[0]}\u0001{{__id}}`, }, { ...data, lists: { ...lists, [list]: mark } }).pages, at = new Map(made.map(p => [p.html.replace(/^[\s\S]*\u0001/, ''), p.path]));
    lists[list] = mark.map(r => ({ ...r, page: at.get(String(r.__id)) ?? '' }));
  }
  return { ...data, lists };
}

// ---------------- is everything about a record there ----------------
const OURS = /^(__.*|page|photos|cut|cut_wide|cut_high|n|sound|sound_.*)$/;
const BOX = /<dialog\b((?:[^>"']|"[^"]*"|'[^']*')*)>[\s\S]*?<\/dialog>/gi;
/** What a person can read or follow there. A value only in a tag nobody sees doesn't count as shown. */
const seen = (h: string) => h.replace(/<head\b[\s\S]*?<\/head>|<(script|style|template)\b[\s\S]*?<\/\1>/gi, '').replace(/<a\b[^>]*?\shref\s*=\s*"([^"]*)"[^>]*>/gi, ' $1 ').replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, ' ').replace(/\s+/g, ' ');
/** What a record's own page and its panel leave out. Each filled-in fact is blanked in turn: when nothing a person can see changes,
 *  it was never shown, however it is written or formatted. One record at a time, so another one's price can't stand in for it.
 *  Something the same on every record (all of them "For sale") may be left out. Runs on the data after withPhotos and withPages. */
export function thin(files: Record<string, string>, data: SiteData, most = 60): string[] {
  const out: string[] = [];
  for (const [f, src] of Object.entries(files)) {
    if (!f.endsWith('.html') || f.startsWith('parts/')) continue; const list = /^\s*<sr-page(?:\s+[a-z-]+\s*=\s*"[^"]*")*?\s+list\s*=\s*"([^"]*)"/.exec(src)?.[1] ?? '', rows = data.lists[list]; if (!rows?.length) continue;
    const some = Object.fromEntries(Object.entries(files).filter(([k, x]) => k === f || !/^\s*<sr-page\b/.test(x))), keys = [...fieldsOf(rows)].filter(k => !OURS.test(k) && rows.some(r => !blank(r[k]) && typeof r[k] !== 'object') && (rows.length === 1 || new Set(rows.map(r => String(r[k] ?? ''))).size > 1));
    const at = (r: Row) => { const made = fill(some, { ...data, lists: { ...data.lists, [list]: [r] } }).pages; let panel: string | undefined; for (const p of made) for (const m of p.html.matchAll(BOX)) if (r.page && m[1].includes(`data-details="${esc(String(r.page))}"`)) panel ??= m[0]; return { page: made.find(p => p.from === f)?.html, panel }; };
    const lost = { page: new Map<string, number>(), panel: new Map<string, number>() }, few = { page: [] as string[], panel: [] as string[] }, mute = { page: 0, panel: 0 }, where = { page: 'a record\u2019s own page', panel: 'the details panel' };
    for (const r of rows.slice(0, most)) {
      const now = at(r), without = new Map(keys.filter(k => !blank(r[k])).map(k => [k, at({ ...r, [k]: '' })]));
      for (const w of ['page', 'panel'] as const) {
        const h = now[w]; if (h === undefined) continue; const mine = seen(h); for (const [k, x] of without) if (x[w] !== undefined && seen(x[w]!) === mine) lost[w].set(k, (lost[w].get(k) ?? 0) + 1);
        const pics: any[] = Array.isArray(r.photos) ? r.photos : [], shown = pics.filter(p => h.includes(p.src)).length + (r.cut && h.includes(String(r.cut)) ? 1 : 0); if (shown < pics.length) few[w].push(`${String(r.page || r.__id)} shows ${shown} of its ${pics.length}`);
        if (data.ask && !/<form\s+data-ask\s/i.test(h)) mute[w]++;
      }
    }
    for (const w of ['page', 'panel'] as const) {
      if (lost[w].size) out.push(`${f}: ${where[w]} never shows ${[...lost[w]].map(([k, n]) => `${k} (${n} ${n === 1 ? 'has' : 'have'} it)`).join(', ')}. People press it to learn everything: show each fact that is filled in, inside <sr-if has="..">, with a plain label.`);
      if (few[w].length) out.push(`${f}: ${where[w]} leaves out photos: ${few[w].slice(0, 6).join('; ')}${few[w].length > 6 ? ` and ${few[w].length - 6} more` : ''}. Use <sr-each of="photos">.`);
      if (mute[w]) out.push(`${f}: ${where[w]} has no question form. Put <sr-ask> there, so the question arrives with the record it is about.`);
    }
  }
  return out;
}

// ---------------- pictures ----------------
/** wide and high: the picture's own size. small: a copy for phones, at most SMALL across. */
export interface Media { src: string; small?: string; wide: number; high: number }
export const SMALL = 900;
/** src/photos.json: which pictures belong to which record. { "cars": { "by": "stock", "of": { "TV-101": [{ "pic": "picture1", "alt": "Front, from the left" }] }, "cut": { "TV-101": "cut1" } } }.
 *  cut: the record standing free of its background. On the record it is cut, cut_wide and cut_high, blank where there is none. */
export type Photos = Record<string, { by: string; of: Record<string, { pic: string; alt: string }[]>; cut?: Record<string, string> }>;
export function withPhotos(data: SiteData, photos: Photos | undefined, media: Record<string, Media>, problems: string[] = []): SiteData {
  const lists: Record<string, Row[]> = {}; for (const [k, rows] of Object.entries(data.lists)) lists[k] = rows.map(r => ({ ...r, photos: Array.isArray(r.photos) ? r.photos : [], cut: '', cut_wide: '', cut_high: '' }));
  for (const [k, p] of Object.entries(photos ?? {})) {
    if (!lists[k]) { problems.push(`src/photos.json: there is no list called "${k}".`); continue; }
    const seen = new Set<string>();
    lists[k] = lists[k].map(r => { const id = String(r[p.by] ?? ''), mine = id && Object.prototype.hasOwnProperty.call(p.of ?? {}, id) ? p.of[id] : null; if (!mine) return r; seen.add(id);
      return { ...r, photos: [...r.photos, ...mine.flatMap(x => { const m = media[x.pic]; if (!m) { problems.push(`src/photos.json: there is no ${x.pic}.`); return []; } return [{ src: m.src, alt: x.alt, wide: m.wide, high: m.high }]; })] }; });
    for (const id of Object.keys(p.of ?? {})) if (!seen.has(id)) problems.push(`src/photos.json: no record in ${k} has ${p.by} "${id}".`);
    lists[k] = lists[k].map(r => { const id = String(r[p.by] ?? ''), n = id && Object.prototype.hasOwnProperty.call(p.cut ?? {}, id) ? p.cut![id] : ''; if (!n) return r; const m = Object.prototype.hasOwnProperty.call(media, n) ? media[n] : null; if (!m) { problems.push(`src/photos.json: there is no ${n}.`); return r; } return { ...r, cut: m.src, cut_wide: m.wide, cut_high: m.high }; });
  }
  return { ...data, lists };
}
/** What is said beside a recording. Put there by Ops from where it came from, never typed by the AI. credit and the rest are blank on the company's own. */
export interface Heard { is: string; credit: string; page: string; licence: string; licence_url: string }
const QUIET = { sound: '', sound_is: '', sound_credit: '', sound_page: '', sound_licence: '', sound_licence_url: '' };
/** src/sounds.json, like photos.json with one recording a record: { "cars": { "by": "stock", "of": { "TV-101": "sound1" } } }. */
export type Sounds = Record<string, { by: string; of: Record<string, string> }>;
export const soundOf = (k: string, h: Heard) => ({ sound: `/media/${k}.mp3`, sound_is: h.is, sound_credit: h.credit, sound_page: h.page, sound_licence: h.licence, sound_licence_url: h.licence_url });
export function withSounds(data: SiteData, sounds: Sounds | undefined, heard: Record<string, Heard>, problems: string[] = []): SiteData {
  const lists = { ...data.lists };
  for (const [k, p] of Object.entries(sounds ?? {})) {
    if (!lists[k]) { problems.push(`src/sounds.json: there is no list called "${k}".`); continue; }
    const seen = new Set<string>();
    lists[k] = lists[k].map(r => { const id = String(r[p.by] ?? ''), n = id && Object.prototype.hasOwnProperty.call(p.of ?? {}, id) ? p.of[id] : ''; if (!n) return { ...r, ...QUIET }; seen.add(id); const h = Object.prototype.hasOwnProperty.call(heard, n) ? heard[n] : null; if (!h) { problems.push(`src/sounds.json: there is no ${n}.`); return { ...r, ...QUIET }; } return { ...r, ...soundOf(n, h) }; });
    for (const id of Object.keys(p.of ?? {})) if (!seen.has(id)) problems.push(`src/sounds.json: no record in ${k} has ${p.by} "${id}".`);
  }
  return { ...data, lists };
}
/** Every picture gets its size, so nothing jumps while it loads, and a small copy for phones. The first is fetched at once, the rest when near. */
export function finishImages(html: string, media: Record<string, Media>): string {
  const by = new Map(Object.values(media).map(m => [m.src, m])); let n = 0;
  return html.replace(/<img\b((?:[^>"']|"[^"]*"|'[^']*')*?)\s*\/?>/gi, (all, a: string) => {
    n++; const has = (k: string) => new RegExp(`(^|\\s)${k}\\s*=`, 'i').test(a), m = by.get((/(?:^|\s)src\s*=\s*["']([^"']*)["']/i.exec(a)?.[1] ?? '').split(/[?#]/)[0]); let more = '';
    if (m) { if (!has('width') && !has('height') && m.wide) more += ` width="${m.wide}" height="${m.high}"`; if (m.small && !has('srcset') && m.wide > SMALL) more += ` srcset="${m.small} ${Math.round(SMALL * Math.min(1, m.wide / m.high))}w, ${m.src} ${Math.min(2000, m.wide)}w"${has('sizes') ? '' : ' sizes="(max-width: 700px) 100vw, 70vw"'}`; }
    if (!has('loading') && !has('fetchpriority')) more += n > 1 ? ' loading="lazy"' : ' fetchpriority="high"'; if (!has('decoding')) more += ' decoding="async"';
    return `<img${a}${more}>`;
  });
}
/** The same page under another address, for the preview: every link and file that starts at the top of the site is moved under it. */
export function under(text: string, base: string, css = false): string {
  const url = (s: string) => s.replace(/url\(\s*(["']?)\/(?!\/)/gi, `url($1${base}/`).replace(/(@import\s+|image-set\(\s*|,\s*)(["'])\/(?!\/)(?=[^"'\s]+\.[a-z0-9]{2,5}["'])/gi, `$1$2${base}/`); if (css) return url(text);
  return text.split(/(<script\b[\s\S]*?<\/script\s*>)/i).map((x, i) => i % 2 ? x.replace(/^<script\b[^>]*>/i, t => t.replace(/(\ssrc\s*=\s*["'])\/(?!\/)/i, `$1${base}/`)) : url(x.replace(/<[a-z][^\s>]*(?:[^>"']|"[^"]*"|'[^']*')*>/gi, t => t.replace(/(\s(?:href|src|poster|action|data-src|data-href|data-details)\s*=\s*["'])\/(?!\/)/gi, `$1${base}/`).replace(/(\s(?:srcset|data-srcset|data-frames)\s*=\s*)(["'])([^"']*)\2/gi, (_, k, q, v) => `${k}${q}${v.replace(/(^|,\s*|\s)\/(?!\/)/g, `$1${base}/`)}${q}`)))).join('');
}

// ---------------- moving with the scroll ----------------
/** Sent with every site as /scroll.js. A page says what moves and when, in its own HTML and CSS; this only works out how far along the
 *  reader is. Without it, or with reduced motion, every var(--t, 1) is the finished state and nothing is pinned or tall. */
export const SCROLL_JS = `(function () {
  var root = document.documentElement; if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var clamp = function (x) { return x < 0 ? 0 : x > 1 ? 1 : x; }, soft = function (x) { return x * x * (3 - 2 * x); }, over = function (p, a, b) { return b > a ? clamp((p - a) / (b - a)) : p >= b ? 1 : 0; };
  root.classList.add('moving');
  var scenes = [].map.call(document.querySelectorAll('[data-scene]'), function (el) {
    var stage = el.querySelector('[data-stage]') || el.firstElementChild, turns = [].slice.call(el.querySelectorAll('[data-turn]')), many = turns.length, long = many ? Math.min(24, Math.max(1.5, many)) : Math.min(12, Math.max(1.5, parseFloat(el.dataset.scene) || 3));
    el.style.height = long * 100 + 'svh'; stage.style.cssText += ';position:sticky;top:0;height:100svh;overflow:clip';
    return { el: el, now: -1, want: 0, parts: [].map.call(el.querySelectorAll('[data-at],[data-turn]'), function (x) {
      // A turn gets an even share of the scene, and what is inside it counts from 0 to 1 within that share, so a record added later fits by itself.
      var own = x.hasAttribute('data-turn'), i = many ? turns.indexOf(x.closest('[data-turn]')) : -1, n = ((own ? x.dataset.turn : x.dataset.at).trim() || '0 0.25 0.75 1').split(/[ ,]+/).map(Number);
      if (i >= 0) n = n.map(function (v) { return (i + v) / many; });
      x.srAt = n.slice(); if (own && i === 0) n[0] = n[1] = 0; if (i === many - 1 && i >= 0) n = n.slice(0, 2);   // the first is there already and the last one stays
      return { el: x, n: n, even: x.dataset.ease === 'even', only: own || x.hasAttribute('data-only') };
    }) };
  });
  if (!scenes.length) return;
  function draw(s) {
    s.el.style.setProperty('--p', s.now.toFixed(4));
    s.parts.forEach(function (x) { var t = over(s.now, x.n[0], x.n[1]), o = x.n.length > 3 ? over(s.now, x.n[2], x.n[3]) : 0; if (!x.even) { t = soft(t); o = soft(o); } x.el.style.setProperty('--t', t.toFixed(4)); x.el.style.setProperty('--o', o.toFixed(4)); if (x.only) x.el.style.visibility = (t === 0 && x.n[1] > 0) || o === 1 ? 'hidden' : ''; });
  }
  function aim() { var h = innerHeight; scenes.forEach(function (s) { var r = s.el.getBoundingClientRect(); s.want = clamp(-r.top / Math.max(1, r.height - h)); }); }
  var last = 0, on = false;
  function step(at) {
    var k = 1 - Math.exp(-Math.min(64, at - last || 16) / 110), more = false; last = at;
    scenes.forEach(function (s) { if (s.now === s.want) return; s.now = s.now < 0 || Math.abs(s.want - s.now) < .0006 ? s.want : s.now + (s.want - s.now) * k; if (s.now !== s.want) more = true; draw(s); });
    if (more) requestAnimationFrame(step); else on = false;
  }
  function go() { aim(); if (!on) { on = true; last = performance.now(); requestAnimationFrame(step); } }
  addEventListener('scroll', go, { passive: true }); addEventListener('resize', go); addEventListener('load', go); go();
})();
`;

// ---------------- opening and playing on a press ----------------
/** Sent with every site as /press.js. A link to a record's page opens the panel already filled in on this page, if there is one for it; a
 *  link to a sound plays it where it is; a question is sent without leaving the page. Without it the links go to the page and to the sound,
 *  and the form still sends. Nothing here starts by itself. */
export const PRESS_JS = `(function () {
  var root = document.documentElement, playing = null, pushed = false, all = function (q, e) { return [].slice.call((e || document).querySelectorAll(q)); };
  function hush() { if (!playing) return; var x = playing; playing = null; x.sound.pause(); x.link.setAttribute('aria-pressed', 'false'); x.link.style.setProperty('--s', 0); }
  function play(link) {
    var again = playing && playing.link === link; hush(); if (again) return;
    var sound = new Audio(link.href), x = playing = { link: link, sound: sound }; link.setAttribute('aria-pressed', 'true');
    sound.addEventListener('timeupdate', function () { if (playing === x && sound.duration) link.style.setProperty('--s', (sound.currentTime / sound.duration).toFixed(3)); });
    sound.addEventListener('ended', function () { if (playing === x) hush(); });
    var lost = function () { if (playing === x) { hush(); link.dataset.failed = 'true'; } }, went = sound.play();
    if (went) went.catch(function () { if (playing !== x) return; fetch(link.href).then(function (r) { if (!r.ok) throw r; return r.blob(); }).then(function (b) { if (playing !== x) return; sound.src = URL.createObjectURL(b); return sound.play(); }).catch(lost); });
  }
  all('a[data-sound]').forEach(function (a) { a.setAttribute('role', 'button'); a.setAttribute('aria-pressed', 'false'); });
  var boxes = all('dialog[data-details]').filter(function (d) { return d.showModal; }), here = function () { return boxes.filter(function (d) { return d.open; })[0]; };
  var find = function (at) { return boxes.filter(function (d) { return d.getAttribute('data-details') === at; })[0]; };
  function hold(on) { var gap = innerWidth - root.clientWidth; root.style.overflow = on ? 'hidden' : ''; root.style.paddingRight = on && gap > 0 ? gap + 'px' : ''; }
  function mark(how, box) { var at = box.getAttribute('data-details'); try { history[how]({ details: at }, '', at); return true; } catch (e) { try { history[how]({ details: at }, ''); return true; } catch (f) { return false; } } }
  function show(box, from) { var was = here(); if (was === box) return; hush(); if (was) { was.dataset.swap = '1'; box.from = was.from; was.close(); } else { box.from = from; hold(true); } box.showModal(); box.scrollTop = 0; }
  function open(box, from) { var was = here(); show(box, from); if (was) mark('replaceState', box); else pushed = mark('pushState', box); }
  boxes.forEach(function (box) {
    box.addEventListener('close', function () { if (box.dataset.swap) { delete box.dataset.swap; return; } hush(); hold(false); var f = box.from; if (f && f.isConnected) f.focus({ preventScroll: true }); if (pushed) { pushed = false; history.back(); } });
  });
  addEventListener('popstate', function (e) { var at = e.state && e.state.details, box = at && find(at), was = here(); if (box) { pushed = true; show(box, null); } else if (was) { pushed = false; was.close(); } });
  function step(box, by) { var i = boxes.indexOf(box); open(boxes[(i + by + boxes.length) % boxes.length]); }
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !e.target.closest) return;
    var sound = e.target.closest('a[data-sound]'), box = e.target.closest('dialog[data-details]'), way = e.target.closest('[data-step]'), a = e.target.closest('a[href]');
    if (sound) { e.preventDefault(); play(sound); return; }
    if (box && e.target.closest('[data-close]')) { e.preventDefault(); box.close(); return; }
    if (box && way) { e.preventDefault(); step(box, Number(way.dataset.step) || 1); return; }
    if (box && e.target === box) { var r = box.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) box.close(); return; }
    if (!a || a.target || box && a.getAttribute('href') === box.getAttribute('data-details')) return;
    var to = find(a.getAttribute('href')); if (to) { e.preventDefault(); open(to, a); }
  });
  document.addEventListener('keydown', function (e) {
    var s = e.target.closest && e.target.closest('a[data-sound]'), box = here(); if (s && e.key === ' ') { e.preventDefault(); play(s); return; }
    if (box && box.querySelector('[data-step]') && !e.altKey && !e.metaKey && !e.ctrlKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); step(box, e.key === 'ArrowRight' ? 1 : -1); }
  });
  document.addEventListener('submit', function (e) {
    var f = e.target; if (!f.matches || !f.matches('form[data-ask]')) return; e.preventDefault(); if (f.dataset.state === 'sending' || f.dataset.state === 'sent') return;
    var p = f.querySelector('[data-ask-said]'), to = f.getAttribute('action'), tell = function (state, words) { f.dataset.state = state; p.hidden = false; p.textContent = words; };
    if (to === '#' || self.origin === 'null') { tell('preview', 'This is a preview, so nothing was sent. It works once the site is online.'); return; }
    var d = new URLSearchParams(new FormData(f)); f.dataset.once = f.dataset.once || Date.now().toString(36) + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12); d.set('once', f.dataset.once); tell('sending', 'Sending\u2026');
    fetch(to, { method: 'POST', body: d, headers: { accept: 'application/json' } }).then(function (r) { return r.json().then(function (j) { if (!r.ok || !j.ok) throw { said: j.error }; f.reset(); tell('sent', j.said); }); }).catch(function (x) { tell('failed', x && x.said || 'That did not send. Check your connection and press it again, or call.'); });
  });
  document.addEventListener('input', function (e) { var f = e.target.closest && e.target.closest('form[data-ask]'); if (f && f.dataset.state === 'sent') { delete f.dataset.state; delete f.dataset.once; f.querySelector('[data-ask-said]').hidden = true; } });
  document.addEventListener('visibilitychange', function () { if (document.hidden) hush(); }); addEventListener('pagehide', hush);
})();
`;
