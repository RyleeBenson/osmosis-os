// What doesn't match in a company's own records, found by code before anyone asks (2026-12-23). A dealer's list had two cars the
// sales book says are sold, one priced differently on the old website, five with no number, and a buyer who waited four days for one
// picture. Each was in the files; OSMO only said how many records there were. Pure functions; builder/doubts.ts reads the places.
import { sym } from './currency';
import { words as mimeWords } from '../emltext.ts';
import { parseDate } from './importer';
import { amount } from './sums.ts';
type Row = Record<string, any>;
const txt = (v: unknown, n = 80) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** A column nearly every list like this needs filled: a number, a price, a date, a phone. A note or a reason may well be blank. */
const NEEDED = /\b(vin|chassis|serial|stock|sku|part no|model|make|year|price|rate|cost|phone|email|address|expir\w*|due|licen[cs]e|plate|quantity|qty)\b|\b(no\.?|number)$|#/i, LOOSE = /note|comment|sold|remark|description|discount|old|previous|second|alt|fax|other/i;
export interface Blank { column: string; missing: number; of: number; on: string[] }
export function blanks(fields: { key: string; label: string; formula?: string }[], rows: Row[], nameOf: (r: Row) => string): Blank[] {
  if (rows.length < 2) return [];
  return fields.filter(f => !f.formula && !f.key.endsWith('__due') && NEEDED.test(f.label) && !LOOSE.test(f.label)).map(f => { const b = rows.filter(r => !txt(r[f.key]) || /^(n\/?a|none|unknown|tbd|\?+|-+)$/i.test(txt(r[f.key]))); return { column: f.label, missing: b.length, of: rows.length, on: b.slice(0, 40).map(nameOf) }; })
    .filter(b => b.missing > 0 && b.missing < b.of);   // all blank: a column nobody uses, not something forgotten
}

/** A date as people type one: "Oct 2" with no year is the last Oct 2 there was, never one to come and never 2001. */
export function looseDay(v: unknown, today: string): string {
  const t = txt(v); if (/^\d{4}-\d\d-\d\d/.test(t)) return t.slice(0, 10);
  const a = /^([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?$/i.exec(t), b = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3,9})\.?$/i.exec(t), md = a ? [a[1], a[2]] : b ? [b[2], b[1]] : null;
  if (!md) return parseDate(t) ?? '';
  const y = Number(today.slice(0, 4)), at = (yr: number) => parseDate(`${md[0]} ${md[1]}, ${yr}`) ?? '', d = at(y); return d && d > today ? at(y - 1) : d;
}
const ARRIVED = /came.?in|arriv|received|date.?in|acquired|bought|in stock since|listed on|on the lot/i, ASKED = /price|asking|\bvalue\b/i, NOT_ASKED = /paid|cost|sold|low|min|floor|reserve|old|was|unit|per\b/i;
/** What is really still there: how many, what they are listed at in all, and how long each has been here, longest first. */
export function standing(fields: { key: string; label: string; formula?: string }[], rows: Row[], gone: Set<string>, nameOf: (r: Row) => string, today: string) {
  const here = rows.filter(r => !gone.has(String(r.id))), priced = fields.find(f => ASKED.test(f.label) && !NOT_ASKED.test(f.label)), came = fields.find(f => ARRIVED.test(f.label)), out: Row = { count: here.length };
  if (priced) {
    const got = here.map(r => ({ r, a: amount(r[priced.key]) })), read = got.filter(x => x.a);
    if (read.length && new Set(read.map(x => x.a!.cur)).size === 1) out.listed_at_in_all = { column: priced.label, total: `${sym()}${read.reduce((n, x) => n + x.a!.n, 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`, over: read.length, ...(read.length < here.length ? { no_price: got.filter(x => !x.a).map(x => nameOf(x.r)) } : {}) };
  }
  if (came) {
    const got = here.map(r => ({ r, d: looseDay(r[came.key], today) })), ok = (d: string) => !!d && d <= today, noon = (d: string) => Date.parse(`${d}T12:00:00Z`);
    const read = got.filter(x => ok(x.d)).map(x => ({ record: nameOf(x.r), since: x.d, days: Math.round((noon(today) - noon(x.d)) / 864e5) })).sort((x, y) => y.days - x.days);
    if (read.length) out.how_long_here = { column: came.label, longest_first: read.slice(0, 60), ...(read.length > 60 ? { note: `The first 60 of ${read.length}.` } : {}), ...(read.length < here.length ? { no_date: got.filter(x => !ok(x.d)).map(x => nameOf(x.r)) } : {}) };
  }
  return out;
}

/** How long each kind took to sell, from a sales book, and which of the ones here are that kind. The kind of something here is only ever
 *  what the book says about the same make: a dealer's five Italian cars were named as one, or left out, when the AI matched them by eye. */
export interface Selling { book: string; by: string; slowest_first: { kind: string; sold: number; days_on_average: number; here_now: string[] }[]; make_not_in_the_book?: string[] }
const BOUGHT = /came.?in|arriv|received|date.?in|acquired|bought|purchased/i, SOLD_ON = /\bsold\b/i, SOLD_NOT = /who|\bby\b|\bfor\b|price|amount|\bto\b/i, PERSON = /who|\bby\b|\bfound\b|customer|buyer|seller|\bstaff\b/i;
const makeOf = (v: unknown) => txt(v, 200).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).find(w => /^[a-z]{2,}$/.test(w)) ?? '';
export function selling(here: { name: string; words: string }[], books: { name: string; rows?: Record<string, unknown>[] }[], today: string): Selling | null {
  const mine = here.map(h => ({ name: h.name, make: makeOf(h.words) })), makes = new Set(mine.map(m => m.make).filter(Boolean));
  for (const b of books) {
    const rows = b.rows ?? [], cols = Object.keys(rows[0] ?? {}), from = cols.find(k => BOUGHT.test(k)), to = cols.find(k => SOLD_ON.test(k) && !SOLD_NOT.test(k)); if (!from || !to || rows.length < 5) continue;
    const sold = rows.map(r => ({ r, a: looseDay(r[from], today), z: looseDay(r[to], today) })).filter(x => x.a && x.z && x.z >= x.a).map(x => ({ r: x.r, days: (Date.parse(`${x.z}T12:00:00Z`) - Date.parse(`${x.a}T12:00:00Z`)) / 864e5 })); if (sold.length < 5) continue;
    const thing = cols.map(k => ({ k, n: sold.filter(x => makes.has(makeOf(x.r[k]))).length, all: new Set(sold.map(x => txt(x.r[k]))).size })).filter(x => x.n && x.all * 2 >= sold.length).sort((x, y) => y.n - x.n)[0]?.k; if (!thing) continue;
    // A column that tells kinds apart says the same thing about a make every time. Who sold it doesn't.
    const kindOf = (k: string) => { const m = new Map<string, string>(); for (const x of sold) { const mk = makeOf(x.r[thing]), v = txt(x.r[k]); if (!mk || !v || (m.has(mk) && m.get(mk) !== v)) return null; m.set(mk, v); } const n = new Set(m.values()).size; return n >= 2 && n <= 12 && n < m.size ? m : null; };
    const by = cols.find(k => k !== thing && !PERSON.test(k) && !sold.every(x => /^[\d.,$\s-]+$/.test(txt(x.r[k]))) && kindOf(k)), kinds = by ? kindOf(by)! : new Map(sold.map(x => makeOf(x.r[thing])).filter(Boolean).map(m => [m, m]));
    const sums = new Map<string, { n: number; d: number; as: string }>(); for (const x of sold) { const mk = makeOf(x.r[thing]), k = kinds.get(mk); if (!k) continue; const s = sums.get(k) ?? { n: 0, d: 0, as: by ? k : txt(x.r[thing], 60).replace(/^\d{4}\s+/, '').split(' ')[0] }; s.n++; s.d += x.days; sums.set(k, s); }
    const out = [...sums].filter(([, s]) => s.n > 1).map(([k, s]) => ({ kind: s.as, sold: s.n, days_on_average: Math.round(s.d / s.n), here_now: mine.filter(m => kinds.get(m.make) === k).map(m => m.name) })).sort((x, y) => y.days_on_average - x.days_on_average); if (out.length < 2) continue;
    const none = mine.filter(m => !kinds.has(m.make)).map(m => m.name); return { book: b.name, by: by ?? 'make', slowest_first: out, ...(none.length ? { make_not_in_the_book: none } : {}) };
  }
  return null;
}

export interface Mail { file: string; from: string; to: string; at: number; day: string; subject: string }
const addr = (h: string) => (/<([^>]+)>/.exec(h)?.[1] ?? /[^\s<>",;]+@[^\s<>",;]+/.exec(h)?.[0] ?? '').toLowerCase(), who = (h: string) => txt(h.replace(/<[^>]*>/, '').replace(/"/g, '')) || addr(h);
export function mailHead(file: string, raw: string): Mail | null {
  const top = raw.split(/\r?\n\r?\n/, 1)[0].replace(/\r?\n[ \t]+/g, ' '), h = (k: string) => mimeWords(new RegExp(`^${k}:\\s*(.*)$`, 'im').exec(top)?.[1] ?? '').trim(), date = h('Date'), at = Date.parse(date);
  // The day as the sender's own clock had it, not ours.
  const m = /(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})/.exec(date); return h('From') && Number.isFinite(at) ? { file, from: h('From'), to: h('To'), at, day: m ? `${m[2]} ${Number(m[1])}, ${m[3]}` : new Date(at).toISOString().slice(0, 10), subject: h('Subject') } : null;
}
const topic = (s: string) => s.replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, '').toLowerCase().replace(/\s+/g, ' ').trim();
export interface Wait { /** In plain words, so an answer four days late is never told as no answer. */ says: string; who: string; about: string; asked: string; answered: string | null; days: number | null; from: string }
/** People outside who wrote in and waited more than two days, or for whom no answer was found among the same emails. */
export function waits(mails: Mail[], ours: string[]): Wait[] {
  const own = new Set(ours.map(x => x.toLowerCase().split('@').pop()!).filter(Boolean)), mine = (h: string) => own.has(addr(h).split('@').pop() ?? ''), out: Wait[] = [], done = new Set<string>();
  for (const m of [...mails].sort((a, b) => a.at - b.at)) {
    if (mine(m.from) || !mine(m.to) || /no-?reply|newsletter|notification/i.test(m.from)) continue; const k = `${addr(m.from)}|${topic(m.subject)}`; if (done.has(k)) continue; done.add(k);
    const a = mails.filter(x => x.at > m.at && mine(x.from) && x.to.toLowerCase().includes(addr(m.from)) && topic(x.subject) === topic(m.subject)).sort((x, y) => x.at - y.at)[0], days = a ? Math.round((a.at - m.at) / 864e5) : null;
    if (days === null || days > 2) out.push({ says: a ? `${who(m.from)} asked on ${m.day} and was answered ${days} days later, on ${a.day}.` : `${who(m.from)} asked on ${m.day}. No answer is among the emails here.`, who: who(m.from), about: txt(m.subject), asked: m.day, answered: a?.day ?? null, days, from: a ? `${m.file} and ${a.file}` : m.file });
  }
  return out;
}

export const LOOKOVER_DEF = { name: 'look_over', description: "Hold the company's own lists against everything else it has: its other lists, the files the person can open (sales books, notes, saved emails) and its website. Returns what doesn't match, found by code: things listed for sale that another place says are sold, prices that differ, records missing a number or price the others have, and people who wrote in and waited. Also what is really still there: how many, what they are listed at in all, and how long each has been here, longest first. Call it, unasked, whenever they ask you to go through, look over, check or tell them about what they have, say something was just brought in, or ask what is sitting or not selling, what they have for sale, what needs attention or what to build next; and tell them everything it found. It changes nothing.", input_schema: { type: 'object', properties: { list: { type: 'string', description: 'One list by name. Leave out for all of them.' } } } };
