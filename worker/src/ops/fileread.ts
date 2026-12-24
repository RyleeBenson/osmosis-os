// How setup reads a company's files (2026-12-22). The small model reads every file. This file decides whether that reading is
// good enough, and only a file that fails goes up a size. Nothing here trusts what a model says about its own work: a file
// with text is checked against its own text, and one without (a photo, a PDF) is read by two different models and compared.
import type { AiModel } from '../ai';

/** What a reading comes back as. `facts` is part key -> one record per line. */
export interface Reading { what: string; facts: Record<string, string>; counts: Record<string, number>; personal: boolean }
/** Parts that are lists of records, where a count the model gives can be held against the lines it wrote. */
const COUNTED = ['people', 'units', 'customers', 'equipment', 'inventory'];

/** A part's facts as lines, however the model shaped them. The small models often answer with a list, sometimes of records;
 *  the reader used to take only text, so every one of those facts was lost without a word (Luna did it on 26 of 40 files). */
export function asLines(v: unknown): string {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(x => typeof x === 'object' && x ? record(x) : asLines(x)).filter(Boolean).join('\n');
  if (typeof v === 'object') return record(v as object);
  return String(v).trim();
}
const record = (o: object): string => Array.isArray(o) ? o.map(asLines).filter(Boolean).join(', ') : Object.entries(o).map(([k, v]) => [k, asLines(v).replace(/\n/g, '; ')]).filter(([, v]) => v).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join(', ');
export function reading(d: any): Reading {
  const facts: Record<string, string> = {}, raw = d?.facts && typeof d.facts === 'object' && !Array.isArray(d.facts) ? d.facts : {};
  for (const [k, v] of Object.entries(raw)) { const t = asLines(v); if (t) facts[k] = t; }
  const counts = Object.fromEntries(Object.entries(d?.counts ?? {}).map(([k, v]) => [k, Number(v)]).filter(([, v]) => Number.isFinite(v as number))) as Record<string, number>;
  return { what: String(d?.what ?? '').trim(), facts, counts, personal: d?.personal === true };
}
export const lineCount = (r: Reading, k: string) => (r.facts[k] ?? '').split('\n').filter(x => x.trim()).length;
/** Parts it counted more records in than it wrote down: a summary instead of the rows. */
export const short = (r: Reading, skip: (k: string) => boolean = () => false) => COUNTED.filter(k => !skip(k) && r.counts[k] > lineCount(r, k));

// ---------------------------------------------------------------- numbers, phones and emails
const PHONE = /(?:\+?1[ .-]?)?\(?\b\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}(?!\d)/g;
const MAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** Everything in a text that can be right or wrong to the digit. A number is its value, so 1,200.00 and 1200 are the same. */
export function marks(text: string) {
  const phones = new Set((text.match(PHONE) ?? []).map(p => p.replace(/\D/g, '').slice(-10)));
  const mails = new Set((text.toLowerCase().match(MAIL) ?? []));
  const nums = new Set((text.replace(MAIL, ' ').replace(PHONE, ' ').replace(/(\d),(?=\d{3}(?!\d))/g, '$1').match(/\d+(?:\.\d+)?/g) ?? []).map(Number));
  return { phones, mails, nums };
}
/** What a reading says that the file's own text does not: a changed digit or something made up. */
export function unbacked(facts: string, source: string): string[] {
  // In a sheet, 120,480,500 is three prices and not one number, so the source counts both ways.
  const a = marks(facts), b = marks(source), low = source.toLowerCase(); for (const n of source.match(/\d+(?:\.\d+)?/g) ?? []) b.nums.add(Number(n));
  // "Feb 28" read as 2027-02-28 is right: a month's number counts as there when its name is.
  MONTHS.forEach((m, i) => { if (new RegExp(`\\b${m}[a-z]*\\b`).test(low)) b.nums.add(i + 1); });
  const digits = source.replace(/\D/g, '');
  return [...[...a.phones].filter(p => !b.phones.has(p) && !digits.includes(p)), ...[...a.mails].filter(m => !low.includes(m)),
    ...[...a.nums].filter(n => n > 12 && !b.nums.has(n) && !(n >= 13 && n <= 99 && b.nums.has(2000 + n))).map(String)];
}
/** What the file plainly holds and the reading left out: people's and companies' phones and emails, and most of a price list. */
export function missed(facts: string, source: string): string[] {
  // Who an email was sent to is the company itself, and no fact about anyone.
  const a = marks(facts), b = marks(source.replace(/^(to|cc|bcc|date|message-id):.*$/gim, ''));
  const out = [...[...b.phones].filter(p => !a.phones.has(p)), ...[...b.mails].filter(m => !a.mails.has(m))];
  const money = new Set((source.replace(/(\d),(?=\d{3}(?!\d))/g, '$1').match(/\$ ?\d+(?:\.\d+)?|\b\d+\.\d{2}\b/g) ?? []).map(x => Number(x.replace(/[$ ]/g, ''))));
  const gone = [...money].filter(n => !a.nums.has(n));
  if (gone.length > 8 && gone.length > money.size / 3) out.push(`${gone.length} amounts`);
  // People named in the middle of a line: a first and last name, or a list of names ("Present: Casey, Priya, Jordan, Sam").
  const said = names(facts), who = new Set([...source.matchAll(/(?:: ?|, |\band )([A-Z][a-z]{2,})(?=, [A-Z][a-z]+| and [A-Z]|\.(?:\s|$))/g)].map(m => m[1].toLowerCase()).filter(x => !SMALL_WORDS.test(x)));
  const lost = [...who].filter(n => !said.has(n)); if (lost.length > 1) out.push(...lost);
  return out;
}
const all = (r: Reading) => Object.values(r.facts).join('\n');
const SMALL_WORDS = /^(the|and|for|with|from|not|per|new|all|one|two|this|that|has|have|its|are|was|net|due|inc|ltd|co|mr|mrs|ms|dr)$/i;
/** Names as written: words that start with a capital, for holding two readings of a photo against each other. */
const names = (s: string) => new Set((s.replace(MAIL, ' ').match(/\b[A-Z][a-z]{2,}\b/g) ?? []).map(x => x.toLowerCase()).filter(x => !SMALL_WORDS.test(x)));

/** Letters or digits that would have to change to turn one into the other. */
function apart(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
  return row[b.length];
}
/** The same thing read two ways: close enough to be a misread digit or letter, and not the same. */
function clash(p: string[], q: string[], far: (l: number) => number, least: number): string[] {
  const only = p.filter(v => !q.includes(v)), theirs = q.filter(v => !p.includes(v));
  return only.flatMap(v => { const w = v.length >= least ? theirs.find(t => Math.abs(t.length - v.length) <= 1 && apart(v, t) <= far(v.length)) : undefined; return w ? [`${v} or ${w}`] : []; });
}
const digits = (s: Set<number>) => [...s].filter(n => n > 12).map(String);
/** Where two readings of the same photo or PDF disagree: the same phone, price, email or name read two ways. One of them
 *  leaving something out is not that (joined() keeps it); a total one wrote down and the other did not is no quarrel. */
export function differ(a: Reading, b: Reading): string[] {
  const x = marks(all(a)), y = marks(all(b));
  return [...clash([...x.phones], [...y.phones], () => 3, 10), ...clash([...x.mails], [...y.mails], () => 3, 5), ...clash(digits(x.nums), digits(y.nums), () => 1, 3), ...clash([...names(all(a))], [...names(all(b))], l => l > 5 ? 2 : 1, 4)];
}
/** Two readings that agree, as one: the fuller, with any line of the other that names someone or something it lacks. */
export function joined(a: Reading, b: Reading): Reading {
  const size = (r: Reading) => { const m = marks(all(r)); return m.phones.size * 3 + m.mails.size * 3 + m.nums.size + names(all(r)).size * 2; };
  const [main, more] = size(a) >= size(b) ? [a, b] : [b, a], facts = { ...main.facts }, have = marks(all(main)), known = names(all(main));
  for (const [k, v] of Object.entries(more.facts)) for (const line of v.split('\n')) {
    const m = marks(line); if (![...m.phones].some(p => !have.phones.has(p)) && ![...m.mails].some(e => !have.mails.has(e)) && ![...names(line)].some(n => !known.has(n))) continue;
    facts[k] = [facts[k], line].filter(Boolean).join('\n'); names(line).forEach(n => known.add(n)); m.phones.forEach(p => have.phones.add(p)); m.mails.forEach(e => have.mails.add(e));
  }
  return { ...main, facts, personal: a.personal || b.personal };
}
export interface Check { ok: boolean; why: string[] }
/** Is this reading good enough to keep? `source` is the file's text, '' when it has none. */
export function check(r: Reading, source: string, skip?: (k: string) => boolean): Check {
  const why: string[] = [], text = all(r);
  if (short(r, skip).length) why.push('records summed up');
  if (source) {
    if (unbacked(text, source).length) why.push('not in the file');
    if (missed(text, source).length) why.push('left out');
    if (source.replace(/\s+/g, ' ').length > 400 && text.length < 40) why.push('almost nothing read');
  } else if (!text && !r.personal) why.push('nothing read');
  return { ok: !why.length, why };
}
/** Where a third, stronger reading of a photo or PDF goes against what the two small ones agreed on. */
export function outvoted(r: Reading, a: Reading, b: Reading): string[] {
  const x = marks(all(a)), y = marks(all(b)), z = marks(all(r)), agreed = <T>(p: Set<T>, q: Set<T>) => new Set([...p].filter(v => q.has(v)));
  return [...clash([...z.phones], [...agreed(x.phones, y.phones)], () => 3, 10), ...clash(digits(z.nums), digits(agreed(x.nums, y.nums)), () => 1, 3)];
}

// ---------------------------------------------------------------- numbers that must never be kept
const luhn = (d: string) => { let s = 0; for (let i = 0; i < d.length; i++) { let n = Number(d[d.length - 1 - i]); if (i % 2) { n *= 2; if (n > 9) n -= 9; } s += n; } return s % 10 === 0; };
const NINE = /(?<![\d.-])(\d{3})([ -]?)(\d{3})\2(\d{3})(?![\d]|-\d|\.\d| ?R[TPC]\d{4})/g, CARD = /(?<![\d.-])\d(?:[ -]?\d){12,18}(?![\d-])/g;
const SIN_WORD = /\bs\.?i\.?n\b\.?|social (insurance|security)|assurance sociale|\bNAS\b/i, OTHER_WORD = /account|acct|order|serial|invoice|\binv\b|\bpo\b|p\.o\.|purchase|gst|hst|business (number|no)|\bbn\b|part|sku|model|tag|certificate|\bcert\b|licen[cs]e|permit|policy|wcb|tracking|quote|ticket|job|ref|asset|unit|phone|tel|cell|fax|transit/i;
/** Social insurance and card numbers out of a text, whatever a model did with its instructions. A nine-digit number is one
 *  when the words beside it say so, or when it is written 123 456 789, passes the check digit and nothing beside it says it
 *  is an account, order, serial or tax number. Those stay: they are the company's own records. */
export function scrub(text: string): { text: string; found: string[] } {
  const found = new Set<string>();
  const near = (s: string, at: number, len: number) => { const line = s.lastIndexOf('\n', at) + 1, end = s.indexOf('\n', at + len); return [s.slice(Math.max(line, at - 40), at), s.slice(at + len, Math.min(end < 0 ? s.length : end, at + len + 25))]; };
  let out = text.replace(CARD, (m, at: number, s: string) => {
    const d = m.replace(/\D/g, ''); if (d.length < 13 || !/^(4|5[1-5]|2[2-7]|3[47]|6(011|5))/.test(d) || !luhn(d)) return m;
    const [before] = near(s, at, m.length); if (/serial|order|tracking|invoice|\bvin\b/i.test(before)) return m;
    found.add('a card number'); return '(card number left out)';
  });
  out = out.replace(NINE, (m, a: string, sep: string, b: string, c: string, at: number, s: string) => {
    const [before, after] = near(s, at, m.length), d = a + b + c;
    // The nearest word wins: "Order 123456789, SIN on file" is an order.
    const last = (re: RegExp) => { let i = -1; for (const x of before.matchAll(new RegExp(re.source, 'gi'))) i = x.index!; return i; };
    const sin = last(SIN_WORD), other = last(OTHER_WORD), says = sin >= 0 && sin >= other || other < 0 && /^\W{0,4}(\(?SIN\b|\(?social insurance)/i.test(after);
    if (!says && !(sep && other < 0 && d[0] !== '0' && d[0] !== '8' && luhn(d))) return m;
    found.add('a social insurance number'); return '(social insurance number left out)';
  });
  return { text: out, found: [...found] };
}

// ---------------------------------------------------------------- reading one file
/** Asks one model for one reading. `other` is the small model of the other company, so two readers never share a blind spot. */
export type Ask = (who: 'small' | 'other' | AiModel, more?: string) => Promise<any>;
export interface Read { d: Reading; /** Who read it in the end. */ by: 'small' | 'middle' | 'large'; /** Things in the last reading nothing else backs up. */ doubt: string[] }
/** Read a file with the least that gets it right: small, then middle, then large. */
export async function readFile(ask: Ask, source: string, skip?: (k: string) => boolean): Promise<Read> {
  const tidy = async (who: Parameters<Ask>[0], more = '') => reading(await ask(who, more));
  const again = (r: Reading) => { const s = short(r, skip); return s.length ? `\nAn earlier read summed up ${s.join(' and ')} and lost records. Write every record on its own line, with its name or number.` : ''; };
  let a: Reading | null = null, b: Reading | null = null, more = '';
  if (source) {
    a = await tidy('small').catch(() => null);
    if (a && check(a, source, skip).ok) return { d: a, by: 'small', doubt: [] };
    if (a) more = again(a);
  } else {
    [a, b] = await Promise.all([tidy('small').catch(() => null), tidy('other').catch(() => null)]);
    if (a && b && check(a, '', skip).ok && check(b, '', skip).ok && !differ(a, b).length) return { d: joined(a, b), by: 'small', doubt: [] };
    if (a) more = again(a);
  }
  const wrong = (r: Reading) => source ? unbacked(all(r), source) : a && b ? outvoted(r, a, b) : [];
  const mid = await tidy('sr-sonnet', more).catch(() => null);
  if (mid && !wrong(mid).length && !short(mid, skip).length && (all(mid) || mid.personal || (a && !all(a)))) return { d: mid, by: 'middle', doubt: [] };
  const big = await tidy('sr-opus', mid ? again(mid) || more : more).catch(e => { if (mid ?? a) return null; throw e; });
  const best = big ?? mid ?? a!;
  return { d: best, by: big ? 'large' : mid ? 'middle' : 'small', doubt: wrong(best) };
}
