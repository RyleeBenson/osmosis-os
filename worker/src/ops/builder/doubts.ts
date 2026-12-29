// Before anything goes on a public site (2026-12-23): every record on it is held against what else the company has, its other lists
// and the files the owner can open. A car marked sold in the sales book, or priced differently on the old website, is a question for
// the owner, never a guess. Plain code does the comparing, so it can't be skipped or misremembered; the owner decides.
import { bare, moneyWords, sym } from '../currency.ts';
import type { Context } from 'hono';
import { getFile } from '../../files';
import { readDocx, readXlsx } from '../../xlsx';
import { FILE_MAX, holdsPasswords, sortFile } from '../folderscan';
import { headerAt, parseCsv, parseDate } from '../importer';
import { parse, readSite } from '../siteread';
import { openable, visibleFiles } from '../vault';
import { test, type Row } from './sitefill';
import type { Show } from './site';
import { mailHead, type Mail } from '../lookover.ts';

export interface Doubt { id: string; as: string; row: string; name: string; kind: 'sold' | 'price'; /** What the other place says. */ says: string; from: string; /** What the site would show. */ shows: string; /** Read on the website they have now, which is only read while planning. */ web?: true }
/** Another place to look: rows with their headings, or plain lines. */
export interface Source { name: string; /** The own list it is, so a list is never held against itself. */ list?: string; web?: true; rows?: Record<string, unknown>[]; lines?: string[] }
/** What was looked at, and which files could not be. */
export interface Checked { doubts: Doubt[]; looked: string[]; unread: string[]; /** The saved emails among them: who wrote, when, about what (lookover.ts). */ mails?: Mail[]; /** The places that are tables, for how fast things sell (lookover.ts). */ tables?: Source[] }

const flat = (v: unknown) => String(v ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const NAMED = /^(name|title|year|make|model|car|vehicle|item|product|description|label|unit|machine|boat|bike|property|address)$/i, CODED = /(^|[_\s])(stock|sku|serial|vin|chassis|code|part|tag|reg|plate|mls)/i;
const PRICED = /price|asking|\brrp\b|retail|\brate\b/i, NOT_PRICE = /paid|cost|sold|low|min|floor|reserve|old|was|unit/i, CAME = /came.?in|arriv|received|date.?in|acquired|bought/i;
const SOLD = /\bsold\b/i, NOT_SOLD = /who|\bby\b|\bfor\b|price|amount|\bto\b/i, STATE = /status|state|availab/i, NO = /^(no|n|false|0|-|–|not? (yet|sold)|for sale|available|unsold)?$/i;
const GONE = /\b(sold|gone|delivered|off the market)\b/i, NOT_GONE = /\b(not|never|isn.?t|un)\s*sold\b|\bsold (as|by|with|separately|in)\b/i;
const money = (v: unknown): number | null => { const s = bare(String(v ?? '').replace(/cad|usd/gi, '')); return /^\d+(\.\d+)?$/.test(s) && Number(s) > 0 ? Number(s) : null; };
const dollars = (n: number) => `${sym()}${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`, short = (v: unknown, n = 80) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const day = (v: unknown) => { const s = String(v ?? '').trim(); return /^\d{4}-\d\d-\d\d/.test(s) ? s.slice(0, 10) : parseDate(s) ?? ''; };

/** Compare what a site would show with every other place. Pure, so it can be tested without a company. */
export function compare(shows: { as: string; list?: string; where: string; rows: Row[] }[], sources: Source[]): Doubt[] {
  const out = new Map<string, Doubt>();
  for (const s of shows) {
    const rows = s.rows.filter(r => !s.where || test(s.where, r)); if (!rows.length) continue;
    const keys = Object.keys(rows[0]).filter(k => k !== 'id'), named = keys.filter(k => NAMED.test(k)), coded = keys.filter(k => CODED.test(k)), priced = keys.find(k => PRICED.test(k) && !NOT_PRICE.test(k)), came = keys.find(k => CAME.test(k));
    const items = rows.map(r => { const name = named.map(k => short(r[k])).filter(Boolean).join(' '), words = flat(name); return { r, name, words, set: words.split(' ').filter(Boolean), codes: coded.map(k => flat(r[k])).filter(x => x.length >= 5 && /\d/.test(x)) }; });
    const twice = new Set(items.map(i => i.words).filter((w, i, a) => a.indexOf(w) !== i));
    const add = (i: typeof items[number], kind: Doubt['kind'], says: string, from: string, web?: true) => { const id = `${s.as}:${i.r.id}:${kind}:${flat(says).slice(0, 60)}`; if (![...out.values()].some(d => d.row === String(i.r.id) && d.as === s.as && d.kind === kind)) out.set(id, { id, as: s.as, row: String(i.r.id), name: i.name || short(i.r[keys[0]]), kind, says, from, shows: priced && money(i.r[priced]) ? dollars(money(i.r[priced])!) : '', ...(web ? { web } : {}) }); };
    // The record itself: a note that says it is gone, in a column strangers don't see.
    for (const i of items) for (const k of keys) { const v = i.r[k]; if (typeof v === 'string' && !NAMED.test(k) && GONE.test(v) && !NOT_GONE.test(v)) add(i, 'sold', `“${short(v)}”`, 'its own record'); }
    /** The one record a set of words is about: every word of its name is there, and no longer name fits too. */
    const whose = (has: Set<string>, codes: string) => { const c = items.filter(i => i.codes.some(x => ` ${codes} `.includes(` ${x} `))); if (c.length === 1) return c[0]; const n = items.filter(i => i.set.length > 1 && !twice.has(i.words) && i.set.every(w => has.has(w))).sort((a, b) => b.set.length - a.set.length); return n.length && n[0].set.length > (n[1]?.set.length ?? 0) ? n[0] : null; };
    for (const x of sources) {
      if (x.list && x.list === s.list) continue;
      for (const o of x.rows ?? []) {
        const all = flat(Object.values(o).join(' ')), i = whose(new Set(all.split(' ')), all); if (!i) continue;
        for (const [k, v] of Object.entries(o)) {
          const t = short(v); if (!t) continue; const when = day(t), back = came ? day(i.r[came]) : '';
          if ((SOLD.test(k) && !NOT_SOLD.test(k) && !NO.test(t)) || (STATE.test(k) && GONE.test(t) && !NOT_GONE.test(t))) { if (!(when && back && when < back)) add(i, 'sold', when ? `sold on ${new Date(`${when}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}` : `${short(k, 30)}: ${t}`, x.name); }   // sold before it last came in: they had it twice
          else if (priced && PRICED.test(k) && !NOT_PRICE.test(k)) { const a = money(t), b = money(i.r[priced]); if (a && b && a !== b) add(i, 'price', dollars(a), x.name); }
        }
      }
      for (const [n, line] of (x.lines ?? []).entries()) {
        const f = ` ${flat(line)} `, i = items.filter(i => i.set.length > 1 && !twice.has(i.words) && f.includes(` ${i.words} `)).sort((a, b) => b.words.length - a.words.length)[0]; if (!i) continue;
        // What is said about it: the rest of its own line and the next one, up to the next thing named.
        const at = line.toLowerCase().indexOf(i.name.toLowerCase()), next = x.lines![n + 1] ?? '', rest = `${at >= 0 ? line.slice(at + i.name.length) : line}${items.some(y => y !== i && y.set.length > 1 && ` ${flat(next)} `.includes(` ${y.words} `)) ? '' : ` ${next}`}`.slice(0, 120), a = money(([...rest.matchAll(moneyWords())].find(m => m[0].replace(/[^\d,]/g, '').length >= 3)?.[0] ?? '').replace(/[^\d.,]/g, '')), b = priced ? money(i.r[priced]) : null;
        if (/\bsold\b/i.test(rest) && !NOT_GONE.test(rest)) add(i, 'sold', `“${short(rest, 60)}”`, x.name, x.web); else if (a && b && a !== b) add(i, 'price', dollars(a), x.name, x.web);
      }
    }
  }
  return [...out.values()].sort((a, b) => a.kind === b.kind ? 0 : a.kind === 'sold' ? -1 : 1);
}

/** What the owner said: show it as it is, or leave it off. Asked once, unless the other place says something new. */
export const settle = (shows: Show[], d: Doubt, keep: boolean): Show[] => shows.map(s => s.as !== d.as ? s : { ...s, settled: [...new Set([...(s.settled ?? []), d.id])], hide: keep ? (s.hide ?? []).filter(x => x !== d.row) : [...new Set([...(s.hide ?? []), d.row])] });
export const open = (shows: Show[], doubts: Doubt[]) => doubts.filter(d => { const s = shows.find(s => s.as === d.as); return !s?.settled?.includes(d.id) && !(s?.hide?.includes(d.row) && s.settled?.some(x => x.startsWith(`${d.as}:${d.row}:`))); });   // left off by the owner: nothing more to ask about it
/** Until they answer, what may be sold stays off. */
export const holdBack = (shows: Show[], doubts: Doubt[]): Show[] => open(shows, doubts).filter(d => d.kind === 'sold').reduce((all, d) => all.map(s => s.as === d.as ? { ...s, hide: [...new Set([...(s.hide ?? []), d.row])] } : s), shows);
export const nameOf = (r: Row) => Object.keys(r).filter(k => NAMED.test(k)).map(k => short(r[k])).filter(Boolean).join(' ') || short(Object.entries(r).find(([k, v]) => k !== 'id' && v)?.[1]);

const TEXT = /\.(txt|md|html?|eml|docx|xlsx|csv|tsv)$/i;
/** Files read for one check, newest first: about ten seconds of reading. The ones past it are named, never passed over in silence. */
export const FILES_MOST = 80;
const grid = (name: string, rows: string[][]): Source => { const h = headerAt(rows), head = rows[h] ?? []; return { name, rows: rows.slice(h + 1).filter(r => r.some(Boolean)).map(r => Object.fromEntries(head.map((k, i) => [k || `column ${i + 1}`, r[i] ?? '']))) }; };
/** Never passwords, keys or personal papers. A saved web page counts: an old site is where old prices are. */
const mayRead = (name: string) => TEXT.test(name) && !['secret', 'personal', 'system', 'program'].includes(sortFile(name, 1000).kind);
export function readSource(name: string, bytes: Uint8Array): Source[] {
  if (!mayRead(name)) return [];
  if (/\.xlsx$/i.test(name)) return readXlsx(bytes).map((s, _i, a) => grid(a.length > 1 ? `${name}, ${s.name}` : name, s.rows));
  const text = /\.docx$/i.test(name) ? readDocx(bytes) : new TextDecoder().decode(bytes); if (holdsPasswords(text)) return [];
  if (/\.(csv|tsv)$/i.test(name)) return [grid(name, /\.tsv$/i.test(name) ? text.split(/\r?\n/).map(l => l.split('\t')) : parseCsv(text))];
  const page = /\.html?$/i.test(name) ? parse(text) : null;
  return [{ name: page?.title ? `${name} (${short(page.title, 60)})` : name, lines: (page ? page.text : text).split(/\r?\n/).map(l => l.trim()).filter(Boolean) }];
}
/** Everything else the owner can open: their other lists, the files that hold words, and, while planning, the website they have now. */
export async function check(c: Context<any>, shows: Show[], lists: { id: string; name: string; labels: Map<string, string> }[], rowsOf: (list: string) => Promise<Row[]>, website = ''): Promise<Checked> {
  const t = c.get('tenant'), used = new Set(shows.map(s => s.list)), alone = used.size < 2, looked: string[] = [], unread: string[] = [], sources: Source[] = [], mails: Mail[] = [];
  for (const l of lists) if (!alone || !used.has(l.id)) { const rows = await rowsOf(l.id).catch(() => null); if (!rows) { unread.push(l.name); continue; } if (rows.length) { looked.push(l.name); sources.push({ name: l.name, list: l.id, rows: rows.map(({ id, ...r }) => Object.fromEntries(Object.entries(r).map(([k, v]) => [l.labels.get(k) ?? k, v]))) }); } }
  const all = (await visibleFiles(c)).entries.filter(e => e.id.startsWith('vault:') && mayRead(e.name)).sort((a, b) => a.at < b.at ? 1 : -1), files = all.slice(0, FILES_MOST); unread.push(...all.slice(FILES_MOST).map(e => e.name));
  for (let i = 0; i < files.length; i += 8) await Promise.all(files.slice(i, i + 8).map(async e => { try { const o = await openable(c, e.id.slice(6)), n = o && Number((await t.db.prepare('SELECT bytes FROM files WHERE id=?').bind(o.r.file_id).first())?.bytes), f = o && n! <= FILE_MAX && await getFile(c.env, t.db, o.r.file_id); if (!f) throw new Error('gone'); const got = readSource(e.name, f.body); if (got.length && /\.eml$/i.test(e.name)) { const m = mailHead(e.name, new TextDecoder().decode(f.body)); if (m) mails.push(m); } if (got.length) { sources.push(...got); looked.push(e.name); } } catch { unread.push(e.name); } }));
  if (website) try { const s = await readSite(website, { pages: 40 }); sources.push(...s.pages.map(p => ({ name: s.host, web: true as const, lines: p.text.split('\n').map(l => l.trim()).filter(Boolean) }))); looked.unshift(s.host); if (s.more) unread.push(`${s.more} more pages of ${s.host}`); } catch { unread.unshift(website.slice(0, 80)); }
  return { doubts: compare(await Promise.all(shows.map(async s => ({ as: s.as, list: s.list, where: s.where, rows: await rowsOf(s.list) }))), sources), looked, unread, mails, tables: sources.filter(x => x.rows) };
}
