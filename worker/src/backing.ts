// Does a record really back this answer? A small model on somebody's own computer (small-ask.ts) says a wrong thing as surely
// as a right one: in a test of 20 questions it got 8 wrong, and every time it had looked something up (2026-12-26). So the
// server holds what it says against what it read, without asking the model. An answer that fails goes back to it once with the
// reason; if it still fails, the person reads "I couldn't confirm that from your records" and not the answer.
// This can't catch everything: a true line from the right record that answers a different question still gets through.
// No imports except sums.ts, so it can be tested by itself (tests/backing.test.mjs).
import { numbersRead, strayAmounts, amountsIn, wasRead } from './ops/sums';

/** One lookup: what was asked of it and everything it gave (an object, or the text it was cut to). */
export interface Read { tool: string; input?: any; data: unknown }
/** What the question asks for: the people, customers, trucks and jobs in it, and the days it covers. */
export interface Asked { question: string; names: string[]; today: string }

export const UNCONFIRMED = "I couldn't confirm that from your records.";
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/** Jan or January, never the start of a name (Marcus 14:00). */
const MONTH = MONTHS.map(m => m === 'may' ? m : `${m.slice(0, 3)}(?:${m === 'september' ? 't|tember' : m.slice(3)})?`).join('|'), monthNo = (w: string) => MONTHS.findIndex(x => x.startsWith(w.toLowerCase().slice(0, 3))) + 1;
const low = (x: unknown) => String(x ?? '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u2010-\u2015]/g, '-');
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const CODE = /(?<![A-Za-z0-9-])[A-Z]{1,5}-\d{1,7}(?![A-Za-z0-9])/g;

/** Everything one record says, with what the records around it say (the customer above its invoices), one text for each. */
export function recordsIn(data: unknown): string[] {
  const out: string[] = [];
  const walk = (v: any, above: string) => {
    if (Array.isArray(v)) { for (const x of v) walk(x, above); return; }
    if (!v || typeof v !== 'object') { if (v !== null && v !== undefined) out.push(`${above} ${low(v)}`); return; }
    const own = Object.entries(v).flatMap(([k, x]) => x === null || x === undefined ? [] : typeof x !== 'object' ? [`${k}: ${low(x)}`] : Array.isArray(x) && x.length < 7 && x.every(y => y === null || (typeof y !== 'object' && String(y).length < 40)) ? [`${k}: ${x.map(low).join(', ')}`] : []).join(' | '), all = `${above} | ${own}`;
    if (own) out.push(all);
    for (const x of Object.values(v)) if (x && typeof x === 'object') walk(x, all);
  };
  walk(opened(data), ''); return out;
}
/** A lookup that was cut to fit ends in the middle: closed again, so what was read can still be taken apart. */
export function opened(data: unknown): any {
  if (typeof data !== 'string') return data;
  try { return JSON.parse(data); } catch { /* cut, or plain text */ }
  const text = data.replace(/\s*…\(cut here[\s\S]*$/, ''), open: string[] = []; let quoted = false, safe = 0, at = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) { if (ch === '\\') i++; else if (ch === '"') quoted = false; continue; }
    if (ch === '"') quoted = true; else if (ch === '{' || ch === '[') open.push(ch === '{' ? '}' : ']'); else if (ch === '}' || ch === ']') { open.pop(); safe = i + 1; at = [...open].reverse().join(''); }
  }
  try { return JSON.parse(text.slice(0, safe) + at); } catch { return data; }
}

/** How many there are of everything that was read: each list, and in each list how many share a value ("status: complete"). */
export function countsIn(data: unknown): { name: string; n: number }[] {
  const out: { name: string; n: number }[] = [];
  const walk = (v: any, name: string) => {
    if (Array.isArray(v)) {
      out.push({ name, n: v.length });
      const objects = v.filter(x => x && typeof x === 'object' && !Array.isArray(x)), by = new Map<string, number>(), ids = new Map<string, Set<string>>();
      for (const x of objects) for (const [k, y] of Object.entries(x)) if (['string', 'number', 'boolean'].includes(typeof y) && String(y).length < 60) { by.set(`${k}: ${y}`, (by.get(`${k}: ${y}`) ?? 0) + 1); (ids.get(k) ?? ids.set(k, new Set()).get(k)!).add(String(y)); }
      for (const [k, n] of by) out.push({ name: `${name}, ${k}`, n });
      for (const [k, s] of ids) if (s.size !== v.length) out.push({ name: `${name}, different ${k}`, n: s.size });
      for (const x of v) walk(x, name);
    } else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(opened(data), 'records'); return out;
}

/** The days said in a text, as they are kept in the records. A year that isn't said is left open (????). */
export function daysIn(text: string): string[] {
  const out: string[] = [], t = String(text ?? ''), add = (month: string, day: string, year?: string) => out.push(iso(0, monthNo(month), Number(day)).replace(/^0/, year ?? '????'));
  for (const m of t.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) out.push(m[0]);
  for (const m of t.matchAll(new RegExp(`\\b(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!:)(?:,?\\s+(\\d{4}))?`, 'gi'))) add(m[1], m[2], m[3]);
  for (const m of t.matchAll(new RegExp(`(?<![:\\d])\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH})\\b(?:,?\\s+(\\d{4}))?`, 'gi'))) add(m[2], m[1], m[3]);
  return [...new Set(out)];
}
const holdsDay = (text: string, day: string) => day.startsWith('????') ? text.includes(day.slice(4)) : text.includes(day);

/** The whole month or months a question names, first day to last: "in October", "last month". The closest one to today that fits. */
export function monthsAsked(question: string, today: string): { from: string; to: string; key: string; name: string }[] {
  const q = low(question), [y, m] = today.split('-').map(Number), of = (year: number, month: number) => { const d = new Date(Date.UTC(year, month - 1, 1)), Y = d.getUTCFullYear(), M = d.getUTCMonth() + 1; return { from: iso(Y, M, 1), to: iso(Y, M, new Date(Date.UTC(Y, M, 0)).getUTCDate()), key: iso(Y, M, 1).slice(0, 7), name: MONTHS[M - 1] }; };
  const out = [...(/\blast month\b/.test(q) ? [of(y, m - 1)] : []), ...(/\bnext month\b/.test(q) ? [of(y, m + 1)] : []), ...(/\bthis month\b/.test(q) ? [of(y, m)] : [])];
  const ahead = /\b(will|expir\w*|due|upcoming|coming|booked|scheduled|next)\b/.test(q);
  MONTHS.forEach((name, i) => {
    const hit = new RegExp(`\\b(?:in|for|of|during|since|this|last|next)\\s+${name}\\b(?!\\s+\\d{1,2}(?!\\d))(?:\\s+(\\d{4}))?`).exec(q); if (!hit) return;
    let year = Number(hit[1]) || y; if (!hit[1]) { const off = i + 1 - m; if (ahead ? off < 0 : off > 0) year += ahead ? 1 : -1; }
    out.push(of(year, i + 1));
  });
  return out;
}

/** The part of a name people say: "Bluestem" for Bluestem Grain Co-op, "Elena" for Elena Torres. Only when one name has it. */
export function saidNames(question: string, names: string[]): string[] {
  const q = ` ${low(question).replace(/'s\b/g, '').replace(/[^a-z0-9-]+/g, ' ')} `, plain = (n: string) => low(n).replace(/[^a-z0-9-]+/g, ' ').trim(), first = (n: string) => plain(n).split(' ')[0];
  return names.filter(n => n && (q.includes(` ${plain(n)} `) || (first(n).length > 3 && q.includes(` ${first(n)} `) && names.filter(o => first(o) === first(n)).length === 1)));
}
const LOSES = /^(spend|supplier_costs|purchasing|labour_cost|quote_costs|price_book|price_sheets|payroll_checks)$/;   // what the company pays, not what it is paid
const EARNS = /\b(spen[dt] with us|spen[dt] on us|owes?|owing|bill(ed)? (?!from)|invoiced?|revenue|earn(ed)?|brought in|brings? in|paid us|pays? us)\b/;
const NO_ANSWER = /\b(i|we) (could ?n[o']t|can ?n[o']t|can't|am not able|was(n't| not) able|do ?n[o']t have|did ?n[o']t find|found no)\b|\b(could(n't| not) be (found|confirmed)|unable to|do(es)?(n't| not) (say|show|give|hold|include|list|mention|provide))\b/;
/** It looked and didn't find it. Not the same as being asked for something it can't do ("I can't book that"), which stands as it said it. */
export const saysNotFound = (headline: string) => /\b(could ?n[o']t|can ?n[o']t|can't|did ?n[o']t|unable to|not able to|(could|can) not be) (be )?(find|found|confirm(ed)?|see|locate|determine|tell)\b|\b(do(es)?(n't| not)|none of (them|these)) (contain|hold|show|include|list|mention|provide|give|say)\b/.test(low(headline));
/** With nothing looked up, these words still claim something about the records. */
const CLAIMS = /\d(?!\d*[.)]\s)|^\W*(yes|no|none|nobody|nothing|there (is|are))\b|\b(could ?n[o']t|can't|can ?not) (find|see|locate|confirm)\b|\bi (looked|checked|searched|found)\b/;
/** It says it has no answer, which is an honest thing to say and needs nothing behind it. */
export const saysNone = (headline: string) => NO_ANSWER.test(low(headline));

/** What is wrong with an answer, in words the model can act on, or '' when the records back it. */
export function unbacked(asked: Asked, headline: string, rest: string[], reads: Read[]): string {
  const q = low(asked.question), all = [headline, ...rest].join('\n');
  if (!reads.length) return CLAIMS.test(low(headline)) || asked.names.some(n => low(all).includes(low(n))) ? 'nothing was looked up, so no record backs it. Call the lookup that fits the question first' : '';   // hello, thanks, what can you do
  if (saysNone(headline)) return '';
  const texts = reads.map(r => low(typeof r.data === 'string' ? r.data : JSON.stringify(r.data))), inputs = reads.map(r => low(JSON.stringify(r.input ?? {}))), everything = [...texts, ...inputs].join('\n'), given = `${q}\n${asked.today}`;
  const numbers = numbersRead(...texts, q), counts = reads.flatMap(r => countsIn(r.data)), codes = (t: string) => [...new Set(t.match(CODE) ?? [])];

  // 1. Every number, code, day and amount has to be one that was read.
  const strange = [...strayAmounts(all, numbers), ...codes(all).filter(c => !everything.includes(low(c)) && !q.includes(low(c))), ...daysIn(all).filter(d => !holdsDay(everything, d) && !holdsDay(given, d)).map(d => d.replace('????-', ''))];
  if (strange.length) return `${strange.slice(0, 5).join(', ')} ${strange.length === 1 ? "isn't" : "aren't"} in anything you looked up`;
  const others = asked.names.filter(n => n.length > 5 && low(all).includes(low(n)) && !everything.includes(low(n)) && !q.includes(low(n)));
  if (others.length) return `${others.slice(0, 3).join(', ')} ${others.length === 1 ? "isn't" : "aren't"} in anything you looked up`;
  const bare = headline.replace(CODE, ' ').replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(new RegExp(`\\b(${MONTH})\\.?\\s+\\d{1,2}(?!\\d)(st|nd|rd|th)?(,?\\s+\\d{4})?`, 'gi'), ' ').replace(/\b\d{1,2}(:\d{2})?\s*([ap]\.?m\.?)|\b\d{1,2}:\d{2}\b/gi, ' ').replace(/(?:[$€£]\s?)[\d,.]+\s?(k|m|million|thousand)?/gi, ' ').replace(/[\d,.]+\s?(%|percent)/gi, ' ').replace(/\b(19|20)\d{2}\b/g, ' ');
  const plain = [...bare.matchAll(/(?<![A-Za-z0-9_.,-])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?![A-Za-z0-9_-])/g)].map(x => Number(x[0].replace(/,/g, '')));
  const loose = plain.filter(n => n > 1 && !wasRead({ n, tol: 0.05 }, numbers) && !counts.some(c => c.n === n));
  if (loose.length) return `${loose.slice(0, 3).join(', ')} isn't a number or a count in anything you looked up`;

  // 2. What the question is about has to be in the same record as the answer to it.
  const about = [...codes(asked.question).map(low), ...saidNames(asked.question, asked.names).map(low)], records = reads.flatMap((r, i) => recordsIn(r.data).map(t => ({ t: `${t} | asked: ${inputs[i]}`, tool: r.tool })));
  const missing = about.filter(a => !everything.includes(a)); if (missing.length) return `nothing you looked up mentions ${missing[0]}`;
  const amounts = amountsIn(headline), days = daysIn(headline).filter(d => !holdsDay(given, d)), found = codes(headline).map(low).filter(c => !about.includes(c));
  const says = (t: string) => amounts.some(a => wasRead(a, numbersRead(t))) || days.some(d => holdsDay(t, d)) || found.some(c => t.includes(c)), figures = amounts.length + days.length + found.length > 0;
  if (figures) {
    const hits = records.filter(r => says(r.t)), summed = hits.some(r => r.tool === 'work_out');   // the server's own sums carry a label, not the record's name
    for (const a of about) if (hits.length && !summed && !hits.some(r => r.t.includes(a))) return `that figure isn't on a record of ${a}`;
    // 3. For the month that was asked about.
    const months = monthsAsked(q, asked.today);
    if (amounts.length && !summed) for (const m of months) if (!hits.some(r => r.t.includes(m.key) || new RegExp(`\\b${m.name}\\b`).test(r.t) || (/last month/.test(q) && /last.?month/.test(r.t)) || (/this month/.test(q) && /this.?month|month.?to.?date/.test(r.t)))) return `that amount isn't on a record for ${m.name} ${m.key.slice(0, 4)}`;
    // 4. Money coming in is not money going out.
    if (amounts.length && EARNS.test(`${q} `) && hits.length && hits.every(r => LOSES.test(r.tool))) return `that amount is what the company paid out (${hits[0].tool}), and the question is about money coming in`;
  }
  // Each line of it too: the right name beside another record's date is a wrong answer.
  for (const line of [...headline.split(/(?<=[a-z)\d])[.;]\s+/), ...rest]) {
    const marks = [...new Set([...codes(line).map(low), ...asked.names.map(low).filter(n => low(line).includes(n))])]; if (marks.length !== 1) continue;
    for (const d of daysIn(line)) if (!holdsDay(asked.today, d) && !records.some(r => r.t.includes(marks[0]) && holdsDay(r.t, d))) return `no record you read has ${marks[0]} and ${d.replace('????-', '')} together`;
    for (const x of amountsIn(line)) if (!records.some(r => (r.t.includes(marks[0]) || r.tool === 'work_out') && wasRead(x, numbersRead(r.t)))) return `no record you read has ${marks[0]} and ${x.said} together`;
  }
  // 5. A list for a stretch of days has to come from a lookup that covers all of them.
  if (!amounts.length) for (const m of monthsAsked(q, asked.today)) {
    const spans = reads.map(r => spanOf(r.input, asked.today)).filter(Boolean) as { from: string; to: string }[];
    if (spans.length && !spans.some(s => s.from <= (m.from < asked.today && m.to >= asked.today ? asked.today : m.from > asked.today && s.from <= asked.today ? s.from : m.from) && s.to >= m.to)) return `the question covers ${m.from} to ${m.to}, and the lookup stopped at ${spans.map(s => s.to).sort().pop()}`;
  }
  // 6. "What jobs are on Wednesday" leaves nobody guessing which: every one on that day has to be there.
  const listed = codes(all), day = daysOnly(q, asked.today), prefix = listed.length > 2 ? listed[0].split('-')[0] : '';
  if (day && prefix && listed.every(c => c.startsWith(`${prefix}-`)) && !amounts.length) {
    const there = new Set(records.filter(r => r.t.includes(day) && about.every(a => r.t.includes(a))).flatMap(r => codes(r.t.toUpperCase())).filter(c => c.startsWith(`${prefix}-`))), left = [...there].filter(c => !listed.includes(c));
    if (left.length) return `it leaves out ${left.slice(0, 12).join(', ')}. Name every one, ${there.size} in all`;
  }
  // 7. The same for a month, and for "there are none": the records of that month that fit the question's own words.
  for (const m of monthsAsked(q, asked.today)) for (const r of reads) for (const list of listsIn(r.data)) {
    const fits = fitting(q, list), inside = (t: string) => (t.match(/\d{4}-\d{2}-\d{2}/g) ?? []).some(d => d >= m.from && d <= m.to), due = fits.filter(inside);
    if (!due.length) continue;
    if (/\b(no|none|nothing|nobody|not any|did ?n[o']t (show|find|have|list) any|are ?n[o']t any|is ?n[o']t any)\b/.test(low(headline)) && !codes(headline).length && !daysIn(headline).length) return `it says there are none in ${m.name}, but this was read: ${due[0].slice(0, 160)}`;
    if (amounts.length) continue;
    const told = low(all), tells = (t: string) => { const ds = daysIn(t), marks = [...codes(t.toUpperCase()).map(low), ...asked.names.map(low).filter(n => t.includes(n))]; return daysIn(all).some(d => ds.some(x => holdsDay(x, d))) && (!marks.length || marks.some(k => told.includes(k))); };
    const left = due.filter(t => !tells(t)); if (left.length && left.length < due.length && due.length - left.length > 1) return `it leaves out ${left.slice(0, 6).map(t => t.replace(/^[\s|]+/, '').slice(0, 90)).join('; ')}. Name every one, ${due.length} in all`;
  }
  // 8. "The biggest" has to come out on top of a list it was read from. One big receipt doesn't make the biggest supplier.
  if (/\b(biggest|largest|highest|most|top|best|least|lowest|smallest|cheapest|worst)\b/.test(q) && !/\b(at (most|least)|most recent)\b/.test(q)) {
    const ranks = reads.flatMap(r => ranked(r.data)), said = (names: string[]) => names.some(n => n.length > 2 && low(headline).includes(n)), inOne = ranks.filter(l => said(l.names));
    if (inOne.length && !inOne.some(l => !l.pieces && said(l.top))) return inOne.every(l => l.pieces) ? 'its records are single amounts that were never added up, so nothing shows it comes first' : "it isn't the first or the last in any list you read";
  }
  // "More than 30 days late" is not answered with everything that is late.
  const past = q.match(/\b(?:more than|over|at least|older than) (\d+) days\b/);
  if (past) {
    const most = Number(past[1]), under = new Set<string>();
    const walk = (v: any) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { const late = Object.entries(v).find(([k, x]) => typeof x === 'number' && /days?_?(late|overdue|past)|(late|overdue)_days/.test(k)); if (late && (late[1] as number) < most) for (const x of Object.values(v)) if (typeof x === 'string' && new RegExp(`^(?:${CODE.source})$`).test(x) && all.includes(x)) under.add(`${x} (${late[1]} days)`); Object.values(v).forEach(walk); } };
    reads.forEach(r => walk(opened(r.data)));
    for (const l of [headline, ...rest]) { const n = low(l).match(/\b(\d+) days? (late|overdue|past)/); if (n && Number(n[1]) < most) under.add(l.slice(0, 80)); }
    if (under.size) return `the question is only about more than ${most} days, and these are less: ${[...under].slice(0, 6).join('; ')}. Leave them out`;
  }
  // 9. "Which kind of truck" is not answered with one truck.
  if (/\b(which|what) (kind|type|sort|category|class)\b/.test(q) && codes(headline).length === 1 && !about.length) return `the question asks for a kind, and ${codes(headline)[0]} is one record`;
  return '';
}
/** Every list that was read, each thing in it as one text. */
function listsIn(data: unknown): string[][] {
  const out: string[][] = [], walk = (v: any) => {
    if (Array.isArray(v)) { if (v.length) out.push(v.map(x => low(x && typeof x === 'object' ? Object.values(x).filter(y => typeof y !== 'object').join(' | ') : x))); v.forEach(walk); }
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(opened(data)); return out;
}
/** The things in a list that the question's words pick out: "safety tickets" among everything that runs out. A word none of them has ("without a crew") is a test this can't make: then none are given back. */
function fitting(q: string, list: string[]): string[] {
  const words = q.replace(/'s\b/g, '').replace(/[^a-z' ]+/g, ' ').split(/\s+/).filter(w => w.length > 2 && !EVERY.has(w) && !MONTHS.includes(w) && !/^(expir|due|coming|run|renew|month|end|need|happen|up$|out$)/.test(w)).map(w => w.replace(/(ies|es|s)$/, ''));
  return words.every(w => list.some(t => t.includes(w))) ? list.filter(t => words.every(w => t.includes(w))) : [];
}
/** Each list of named things with a number, and which names come first and last by any of its numbers. `pieces`: the same name is there more than once. */
function ranked(data: unknown): { names: string[]; top: string[]; pieces: boolean }[] {
  const out: { names: string[]; top: string[]; pieces: boolean }[] = [], add = (rows: { name: string; n: number[] }[]) => {
    const names = rows.map(r => r.name); if (rows.length < 2) return; const top = new Set<string>();
    for (let i = 0; i < Math.max(...rows.map(r => r.n.length)); i++) { const has = rows.filter(r => Number.isFinite(r.n[i])), v = has.map(r => r.n[i]); if (has.length > 1) for (const r of has) if (r.n[i] === Math.max(...v) || r.n[i] === Math.min(...v)) top.add(r.name); }
    out.push({ names: [...new Set(names)], top: [...top], pieces: new Set(names).size < names.length });
  };
  const walk = (v: any) => {
    if (Array.isArray(v)) {
      if (v.every(x => typeof x === 'string')) add(v.map(x => /^(.{2,80}?): .*?(-?[\d,]+(?:\.\d+)?)/.exec(x)).filter(Boolean).map(m => ({ name: low(m![1]), n: [Number(m![2].replace(/,/g, ''))] })));
      const rows = v.filter(x => x && typeof x === 'object' && !Array.isArray(x)), keys = [...new Set(rows.flatMap(x => Object.keys(x)))], nums = keys.filter(k => rows.some(x => typeof x[k] === 'number'));
      if (nums.length) for (const k of keys) if (!/(^|_)(id|date|at)$/.test(k) && rows.filter(x => typeof x[k] === 'string' && x[k].length > 2).length > 1) add(rows.filter(x => typeof x[k] === 'string').map(x => ({ name: low(x[k]), n: nums.map(n => typeof x[n] === 'number' ? x[n] : NaN) })));
      v.forEach(walk);
    } else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(opened(data)); return out;
}
/** The one day a question is about, when it asks for nothing narrower ("late", "without a crew") that would leave some out on purpose. */
function daysOnly(q: string, today: string): string {
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay(), at = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10), week = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], hits: string[] = [];
  if (/\btoday\b/.test(q)) hits.push(at(0)); if (/\btomorrow\b/.test(q)) hits.push(at(1)); if (/\byesterday\b/.test(q)) hits.push(at(-1));
  week.forEach((w, i) => { if (new RegExp(`\\b${w}\\b`).test(q)) { const on = (i - dow + 7) % 7 || 7; hits.push(at(new RegExp(`\\blast ${w}\\b`).test(q) ? on - 7 || -7 : on)); } });
  const extra = q.replace(/[^a-z' ]+/g, ' ').split(/\s+/).filter(w => w && !EVERY.has(w)); return hits.length === 1 && !extra.length ? hits[0] : '';
}
const EVERY = new Set('what which jobs job are is on we have do did the for a all list show me our today tomorrow yesterday last next this sunday monday tuesday wednesday thursday friday saturday booked scheduled there happening going work any and us you can see tell'.split(' '));
/** The days a lookup was asked for, when it was asked for days. */
export function spanOf(input: any, today: string): { from: string; to: string } | null {
  if (!input || typeof input !== 'object') return null;
  const day = (x: unknown) => /^\d{4}-\d{2}-\d{2}/.exec(String(x ?? ''))?.[0], from = day(input.from ?? input.start ?? input.start_date), to = day(input.to ?? input.end ?? input.end_date);
  if (from && to) return { from, to };
  const n = Number(input.days); if (Number.isFinite(n) && n > 0) return { from: today, to: new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10) };
  return null;
}

/**
 * A small model lists every lookup it was given as if it had opened them all ("I also checked `renewals` and `people`"). A
 * sentence naming one it never called is dropped, unless it is all there is, and the ones it did call are said in plain words.
 */
export function sansUncalled(text: string, called: string[], offered: string[]): string {
  const names = offered.filter(n => n.includes('_') || new RegExp(`\`${n}\``).test(text)), has = (t: string, n: string) => new RegExp(`(^|[^\\w])${n}([^\\w]|$)`).test(t);
  if (!names.some(n => has(text, n))) return text;
  const parts = text.split(/(?<=[.!?])\s+/), kept = parts.filter(x => !names.some(n => !called.includes(n) && has(x, n)));
  return names.reduce((t, n) => t.replace(new RegExp(`\`?\\b${n}\\b\`?`, 'g'), n.replace(/_/g, ' ')), (kept.length ? kept : parts).join(' '));
}
