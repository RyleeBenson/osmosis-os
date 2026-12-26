// Totals the server works out (2026-12-23). Asked five times for the profit on a car dealer's sold cars, OSMO added in his
// head and was wrong all five times ($9,000, $12,500, $38,000; it was $33,000). The records were right. So Ask never adds
// up: work_out does it here, over every record of a list, and the answer is checked against what came back before it is
// shown. No code from the AI runs: a formula is arithmetic over the list's own fields, read by calcEval.ts.
import { HOME, cur, moneyWords, sym, decimals } from './currency.ts';
import { byName, fieldsIn, readFormula, sayFormula, sayShown, showsOf, usable, workRaw, type Shows } from './workedout.ts';
import { dateWindow, DATE_RANGES, passes, withDueFields, withDueValues, type Field, type FilterItem } from './viewspec.ts';

type Row = Record<string, any>;
export type SumRow = { id: string; title: string; values: Row };
const bad = (m: string) => Object.assign(new Error(m), { status: 400 });
const s = (v: unknown, n = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const OPS = ['sum', 'average', 'count', 'smallest', 'largest', 'middle'] as const;
type Op = typeof OPS[number];
const OP_WORDS: Record<string, Op> = { total: 'sum', add: 'sum', avg: 'average', mean: 'average', min: 'smallest', max: 'largest', median: 'middle', number: 'count' };
const ROWS_BACK = 200, GROUPS_BACK = 100;

// ---------------- money as people type it ----------------
const CUR: [RegExp, string][] = [[/US\s?\$|\bUSD\b/i, 'USD'], [/CA?\s?\$|\bCAD\b/i, 'CAD'], [/A(?:U)?\$|\bAUD\b/i, 'AUD'], [/€|\bEUR\b/i, 'EUR'], [/£|\bGBP\b/i, 'GBP'], [/\bMXN\b/i, 'MXN']];
/** The currency written beside an amount. Nothing for the company's own, except Canadian dollars, which have always been named.
 *  Outside the dollar countries a plain "$" is US dollars, never the company's own money. */
export const currencyOf = (v: unknown) => {
  const t = String(v ?? ''), c = CUR.find(([re]) => re.test(t))?.[1] ?? ''; if (cur() === HOME) return c;
  return (c || (t.includes('$') && !sym().includes('$') ? 'USD' : '')).replace(cur(), '');
};
/** The company's own sign off the front or the back, whatever it is: "kr 500" and "500 kr" are 500. */
const theirs = (t: string) => { if (cur() === HOME || CUR.some(([re, c]) => c !== cur() && re.test(t))) return t; const y = sym().trim(), had = [y, cur()].find(x => t.toLowerCase().startsWith(x.toLowerCase())), end = [y, cur()].find(x => t.toLowerCase().endsWith(x.toLowerCase())); return (had ? t.slice(had.length) : end ? t.slice(0, -end.length) : t).trim(); };
/** "$45,000", "US$ 1,200.50", "45k": the amount and its currency, or null when it isn't one ("call for price", "2 of 5"). */
export function amount(v: unknown): { n: number; cur: string } | null {
  if (typeof v === 'number') return Number.isFinite(v) ? { n: v, cur: '' } : null;
  const t = theirs(String(v ?? '').trim()), m = /^(\()?\s*(-)?\s*(?:US\s?\$|CA?\s?\$|AU?\$|USD|CAD|AUD|EUR|GBP|MXN|\$|€|£)?\s*(-)?\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(k)?\s*(?:USD|CAD|AUD|EUR|GBP|MXN|€|£)?\s*(\))?$/i.exec(t);
  if (!m || !!m[1] !== !!m[6]) return null;
  const n = Number(m[4].replace(/,/g, '')) * (m[5] ? 1000 : 1) * (m[1] || m[2] || m[3] ? -1 : 1);
  return Number.isFinite(n) ? { n, cur: currencyOf(t) } : null;
}
/** A price kept in a plain number column is still dollars: "Price" less a money "Cost" is a profit, not a mix-up. */
const PRICEY = /\b(price|cost|paid|sold for|purchase|asking|revenue|sales amount|profit|expenses?|deposit|balance|fees?|invoiced?)\b/i;
const NOT_MONEY = /hour|qty|quantity|count|%|percent|\bper\b|number of|\bno\.?\b|days?\b|units?\b|\bkm\b|miles|mileage|year/i;

/** The list as the sums read it: amounts typed as text become amounts, and what can't be read is named, never guessed. */
function readable(fields: Field[], rows: SumRow[], today: string) {
  const out: Field[] = [], unread = new Map<string, string[]>(), curs = new Map<string, Map<string, string>>();
  const data = rows.map(r => ({ id: r.id, title: r.title, v: withDueValues(fields, { ...r.values }, today) }));
  for (const f of withDueFields(fields)) {
    if (f.type === 'number' && !f.unit && PRICEY.test(f.label) && !NOT_MONEY.test(f.label)) { out.push({ ...f, type: 'money' }); continue; }
    if (!['text', 'longtext', 'choice'].includes(f.type)) { out.push(f); continue; }
    const said = data.filter(r => s(r.v[f.key])), read = said.map(r => amount(r.v[f.key]));
    if (!said.length || read.filter(Boolean).length < Math.max(1, said.length * 0.5) || (!PRICEY.test(f.label) && !said.some(r => moneyWords().test(String(r.v[f.key]))))) { out.push(f); continue; }
    // A second copy of the column, so a filter on the words still works.
    const key = `${f.key}__amount`, cur = new Map<string, string>(); out.push(f, { key, label: f.label, type: 'money' });
    said.forEach((r, i) => { const a = read[i]; r.v[key] = a ? a.n : ''; if (a?.cur) cur.set(r.id, a.cur); if (!a) unread.set(key, [...(unread.get(key) ?? []), `${r.title}: "${s(r.v[f.key], 40)}"`]); });
    if (cur.size) curs.set(key, cur);
  }
  return { fields: out, data, unread, curs };
}

// ---------------- which records ----------------
export type Where = { field: string; is?: any; not?: any; has?: string; blank?: boolean; min?: number; max?: number; from?: string; to?: string; within?: string };
const COLS = (fields: Field[]) => [...new Set(fields.filter(f => !f.key.endsWith('__due')).map(f => f.label))].join(', ');
function fieldFor(name: unknown, fields: Field[], numeric = false): Field {
  const fs = numeric ? fields.filter(usable) : fields.filter(f => !f.key.endsWith('__amount')), f = byName(s(name, 80).replace(/^\[|\]$/g, ''), fs);
  if (!f) throw bad(`There is no column "${s(name, 60)}" in this list. It has: ${COLS(fields)}.`); return f;
}
const flat = (v: unknown) => s(v, 400).toLowerCase().replace(/[\s_-]+/g, ' ');
const yesNo = (v: unknown) => /^(yes|y|true|1)$/i.test(String(v)) ? 'yes' : /^(no|n|false|0)$/i.test(String(v)) ? 'no' : String(v);
/** One condition, read against the list. A value no record has is refused with the ones there are: a quiet zero reads as a fact. */
function condition(w: Where, fields: Field[], data: { v: Row }[], today: string): { test: (v: Row) => boolean; say: string } {
  const sized = w.min !== undefined || w.max !== undefined, f = sized ? fieldFor(w.field, fields, true) : fieldFor(w.field, fields), L = f.label;
  if (w.blank !== undefined) return { test: v => (s(v[f.key]) === '') === !!w.blank, say: `${L} is ${w.blank ? 'blank' : 'filled in'}` };
  if (w.within !== undefined || w.from !== undefined || w.to !== undefined) {
    if (f.type !== 'date') throw bad(`${L} is not a date, so it can't be filtered by dates.`);
    const within = w.within === undefined ? undefined : DATE_RANGES.find(x => x === s(w.within).toLowerCase().replace(/[\s-]+/g, '_'));
    if (w.within !== undefined && !within) throw bad(`within is one of ${DATE_RANGES.join(', ')}, or give from and to.`);
    for (const d of [w.from, w.to]) if (d !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(d))) throw bad('from and to are dates written YYYY-MM-DD.');
    const item = { field: f.key, ...(within ? { within } : { from: w.from, to: w.to }) } as FilterItem, r = within ? dateWindow(within, today) : { from: w.from, to: w.to };
    return { test: v => passes(v, item, today), say: `${L} ${r.from && r.to ? `from ${r.from} to ${r.to}` : r.from ? `on or after ${r.from}` : `on or before ${r.to}`}` };
  }
  if (sized) {
    const min = w.min === undefined ? undefined : Number(w.min), max = w.max === undefined ? undefined : Number(w.max); if ([min, max].some(n => n !== undefined && !Number.isFinite(n))) throw bad('min and max are numbers.');
    return { test: v => { const n = s(v[f.key]) === '' ? NaN : Number(v[f.key]); return Number.isFinite(n) && (min === undefined || n >= min) && (max === undefined || n <= max); }, say: `${L} ${min !== undefined && max !== undefined ? `from ${min} to ${max}` : min !== undefined ? `${min} or more` : `${max} or less`}` };
  }
  if (w.has !== undefined) { const h = flat(w.has); if (!h) throw bad('has needs words to look for.'); return { test: v => flat(v[f.key]).includes(h), say: `${L} has "${s(w.has, 60)}"` }; }
  const wants = (x: any) => (Array.isArray(x) ? x : [x]).map(v => flat(f.type === 'yesno' ? yesNo(v) : v)), off = w.is === undefined, list = wants(off ? w.not : w.is);
  if (off && w.not === undefined) throw bad(`Say what ${L} has to be: is, not, has, blank, min or max, or from and to.`);
  const same = (v: Row) => { const x = v[f.key], n = Number(x); return list.some(l => l === flat(x) || (['number', 'money'].includes(f.type) && s(x) !== '' && Number.isFinite(n) && amount(l)?.n === n)); };
  const there = [...new Set(data.map(r => s(r.v[f.key], 60)).filter(Boolean))], missing = (Array.isArray(off ? w.not : w.is) ? (off ? w.not : w.is) : [off ? w.not : w.is]).filter((_: any, i: number) => !there.some(t => flat(t) === list[i] || amount(t)?.n === amount(list[i])?.n && !!amount(t)));
  if (missing.length && there.length) throw bad(`No record has ${L} "${s(missing[0], 60)}". ${L} holds: ${there.slice(0, 25).join(', ')}${there.length > 25 ? ` and ${there.length - 25} more` : ''}. If none of those is what they mean, the count is 0: say what is there.`);
  return { test: v => same(v) !== off, say: `${L} is ${off ? 'not ' : ''}${(Array.isArray(off ? w.not : w.is) ? (off ? w.not : w.is) : [off ? w.not : w.is]).map((x: any) => s(x, 60)).join(' or ')}` };
}

// ---------------- the sums ----------------
export interface SumAsk { sums?: { label?: string; do?: string; of?: string; where?: Where[] }[]; where?: Where[]; by?: string; every?: string; then?: { label?: string; formula?: string }[]; columns?: string[] }
const list = (v: any): any[] => Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : [];
/** Adding thousands of cents in floating point drifts; whole hundredths of a cent don't. */
const addUp = (xs: number[]) => xs.reduce((a, x) => a + Math.round(x * 1e4), 0) / 1e4;
const run: Record<Exclude<Op, 'count'>, (xs: number[]) => number> = { sum: addUp, average: xs => addUp(xs) / xs.length, smallest: xs => xs.reduce((a, b) => Math.min(a, b)), largest: xs => xs.reduce((a, b) => Math.max(a, b)),
  middle: xs => { const o = [...xs].sort((a, b) => a - b), m = o.length >> 1; return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2; } };
const tidy = (n: number, shows: Shows): number | string => shows === 'date' ? new Date(Math.floor(n) * 86400_000).toISOString().slice(0, 10) : Number((Math.round((n + Math.sign(n) * 1e-9) * (shows === 'percent' ? 10 : shows === 'money' ? 10 ** Math.max(2, decimals()) : 100)) / (shows === 'percent' ? 10 : shows === 'money' ? 10 ** Math.max(2, decimals()) : 100)).toFixed(3)) || 0;
const say = (n: number, shows: Shows, code = '') => `${sayShown({ key: '', label: '', type: 'calc', shows } as Field, tidy(n, shows))}${code && shows === 'money' ? ` ${code}` : ''}`;

type Result = { label: string; how: string; shows: Shows; n: number | null; out: Row };
/** Work out figures over a list. Every record is read; a blank is left out and named, never counted as zero. */
export function workOutList(fieldsIn_: Field[], all: SumRow[], ask: SumAsk, today: string) {
  const { fields, data, unread, curs } = readable(fieldsIn_, all, today), sums = list(ask.sums).slice(0, 12);
  if (!sums.length) throw bad('Say what to work out: sums needs at least one, for example { "label": "Cars sold", "do": "count" }.');
  const base = list(ask.where).map(w => condition(w, fields, data, today)), kept = data.filter(r => base.every(b => b.test(r.v)));
  const curField = fields.find(f => ['text', 'choice'].includes(f.type) && /currency/i.test(f.label));
  const calcFields = fields.filter(f => !(fields.some(x => x.key === `${f.key}__amount`)));   // a formula reads the amount, a filter the words
  const specs = sums.map((x, i) => {
    const said = s(x.do ?? 'sum').toLowerCase(), op = (OPS as readonly string[]).includes(said) ? said as Op : OP_WORDS[said]; if (!op) throw bad(`do is one of ${OPS.join(', ')}.`);
    const label = s(x.label, 80) || `Figure ${i + 1}`, where = list(x.where).map(w => condition(w, fields, data, today));
    if (op === 'count' && !s(x.of)) return { label, op, where, shows: 'number' as Shows, how: 'count of records' };
    if (!s(x.of)) throw bad(`"${label}" needs of: the column or the math, for example [Sold price] - [Cost].`);
    // A column kept as words that holds no amounts can still be counted.
    const alone = byName(s(x.of, 80).replace(/^\[|\]$/g, ''), fields.filter(f => !f.key.endsWith('__amount')));
    if (op === 'count' && alone) return { label, op, where: [...where, condition({ field: alone.key, blank: false }, fields, data, today)], shows: 'number' as Shows, how: `count of records with ${alone.label} filled in` };
    const self = { key: '_sum', label, shows: undefined as Shows | undefined }; let formula = '', shows: Shows = 'number';
    for (const as of ['number', 'money', 'percent', 'date'] as Shows[]) { try { formula = readFormula(x.of, calcFields, { ...self, shows: as }); shows = showsOf(formula, calcFields); break; } catch (e) { if (as === 'date') throw bad(`${(e as Error).message}`); } }
    if (shows === 'percent' && op === 'sum') throw bad(`"${label}" adds up percents, which means nothing. Average them, or work out the two totals and divide them in then.`);
    if (shows === 'date' && !['smallest', 'largest'].includes(op)) throw bad(`"${label}" can't ${op} dates. Take one date from another for days, or use smallest or largest.`);
    const f: Field = { key: '_sum', label, type: 'calc', formula, shows }, used = fieldsIn(formula, calcFields), labelled = [...new Set(used.map(u => currencyOf(u.label)).filter(Boolean))];
    if (labelled.length > 1) throw bad(`"${label}" mixes ${labelled.join(' and ')} columns. Never convert without a rate they gave: work them out one currency at a time.`);
    return { label, op, where, shows, how: `${op} of ${sayFormula(formula, calcFields)}`, f, used, cur: labelled[0] ?? '' };
  });
  const curOf = (r: { id: string; v: Row }, used: Field[] = [], own = '') => { const c = [...new Set(used.map(u => curs.get(u.key)?.get(r.id)).filter(Boolean))]; return c.length > 1 ? 'mixed' : c[0] ?? (curField ? currencyOf(r.v[curField.key]) || s(r.v[curField.key], 12).toUpperCase() : '') ?? own; };
  const one = (rows: typeof data, x: typeof specs[number]): Result => {
    const mine = rows.filter(r => x.where.every(w => w.test(r.v))), cond = x.where.map(w => w.say).join(', '), head = { label: x.label, how: `${x.how}${cond ? `, where ${cond}` : ''}` };
    if (x.op === 'count' && !x.f) return { ...head, shows: 'number', n: mine.length, out: { ...head, answer: String(mine.length), records: mine.length } };
    const got: { r: typeof mine[number]; n: number }[] = [], blank: typeof mine = [];
    for (const r of mine) { const n = workRaw(x.f!, [...calcFields, x.f!], r.v, today); if (n === null) blank.push(r); else got.push({ r, n }); }
    const notRead = (x.used ?? []).flatMap(u => unread.get(u.key) ?? []);
    const left = { ...(blank.length ? { left_out_because_blank: blank.length, left_out: blank.slice(0, 20).map(r => r.title) } : {}), ...(notRead.length ? { not_a_number: notRead.slice(0, 10) } : {}) };
    if (x.op === 'count') return { ...head, shows: 'number', n: got.length, out: { ...head, answer: String(got.length), records: got.length, ...left } };
    if (!got.length) return { ...head, shows: x.shows, n: null, out: { ...head, answer: null, records: 0, note: mine.length ? 'Every matching record has a blank in it, so there is no figure. It is not zero.' : 'No record matches, so there is no figure. It is not zero.', ...left } };
    if (x.shows === 'money') {
      const by = new Map<string, number[]>(); for (const g of got) { const k = curOf(g.r, x.used, x.cur) || x.cur || ''; by.set(k, [...(by.get(k) ?? []), g.n]); }
      if (by.size > 1) return { ...head, shows: 'money', n: null, out: { ...head, answer: null, records: got.length, by_currency: Object.fromEntries([...by].map(([k, xs]) => [k || 'no currency written', { answer: say(run[x.op as 'sum'](xs), 'money', k), records: xs.length }])), note: 'These records are in more than one currency, so there is no single figure. Give each one, and never convert without a rate they gave.', ...left } };
      const k = [...by.keys()][0], n = run[x.op as 'sum'](got.map(g => g.n)); return { ...head, shows: 'money', n, out: { ...head, answer: say(n, 'money', k), records: got.length, ...left } };
    }
    const n = run[x.op as 'sum'](got.map(g => g.n)); return { ...head, shows: x.shows, n, out: { ...head, answer: say(n, x.shows), records: got.length, ...left } };
  };
  const results = (rows: typeof data) => { const rs = specs.map(x => one(rows, x)); return [...rs.map(r => r.out), ...thenOf(list(ask.then), rs, today)]; };
  // Grouped: one line for each value of a column, or each month or year of a date.
  let groups: Row | undefined;
  if (s(ask.by)) {
    const f = fieldFor(ask.by, fields), every = s(ask.every).toLowerCase(); if (every && !['month', 'year', 'day'].includes(every)) throw bad('every is month, year or day.');
    const keyOf = (v: Row) => { const x = s(v[f.key], 80); return !x ? '(blank)' : f.type === 'date' ? x.slice(0, every === 'year' ? 4 : every === 'day' ? 10 : 7) : x; };
    const m = new Map<string, typeof data>(); for (const r of kept) { const k = keyOf(r.v), at = [...m.keys()].find(x => x.toLowerCase() === k.toLowerCase()) ?? k; m.set(at, [...(m.get(at) ?? []), r]); }
    const rows = [...m].map(([k, rs]) => ({ k, first: one(rs, specs[0]).n, rs })).sort((a, b) => f.type === 'date' ? a.k.localeCompare(b.k) : (b.first ?? -Infinity) - (a.first ?? -Infinity));
    groups = { by: f.label, groups: rows.length, each: rows.slice(0, GROUPS_BACK).map(g => ({ [f.label]: g.k, records: g.rs.length, ...Object.fromEntries(results(g.rs).map(o => [o.label, o.answer ?? o.by_currency ?? null])) })), ...(rows.length > GROUPS_BACK ? { note: `The first ${GROUPS_BACK} of ${rows.length}.` } : {}) };
  }
  // The records behind it, with each one's own figure, so the table in the answer is copied and not remembered.
  const seen = kept.filter(r => specs.some(x => x.where.every(w => w.test(r.v)))), calc = specs.filter(x => x.f && x.op !== 'count' && (x.used!.length > 1 || (x.f.formula && x.f.formula !== x.used![0]?.key)));
  const show = [...new Set([...list(ask.columns).length || Array.isArray(ask.columns) ? (ask.columns ?? []).slice(0, 8).map(n => fieldFor(n, fields)) : [], ...specs.flatMap(x => x.used ?? [])])];
  const rowOut = (r: typeof data[number]) => ({ record: r.title, ...Object.fromEntries(show.filter(f => s(r.v[f.key]) !== '').map(f => [f.label, f.type === 'money' ? say(Number(r.v[f.key]), 'money', curOf(r, [f])) : f.formula ? sayShown(f, r.v[f.key]) : r.v[f.key]])), ...Object.fromEntries(calc.filter(x => x.where.every(w => w.test(r.v))).map(x => { const n = workRaw(x.f!, [...calcFields, x.f!], r.v, today); return [`${x.label} (this record)`, n === null ? 'blank' : say(n, x.shows, x.shows === 'money' ? curOf(r, x.used) : '')]; })) });
  return { records_in_list: all.length, records_matched: kept.length, ...(base.length ? { where: base.map(b => b.say).join(', ') } : {}), results: results(kept), ...(groups ? { grouped: groups } : {}),
    records: seen.slice(0, ROWS_BACK).map(rowOut), ...(seen.length > ROWS_BACK ? { records_note: `The first ${ROWS_BACK} of ${seen.length} records are listed here. The figures count all of them.` } : {}) };
}
/** Figures worked out from the figures above: a margin from two totals, a share, what is left. */
function thenOf(then: any[], rs: Result[], today: string): Row[] {
  const fields: Field[] = rs.map((r, i) => ({ key: `r${i + 1}_`, label: r.label, type: r.shows === 'money' ? 'money' : r.shows === 'date' ? 'date' : 'number', ...(r.shows === 'percent' ? { unit: '%' } : {}) })), row: Row = Object.fromEntries(rs.map((r, i) => [`r${i + 1}_`, r.n === null ? '' : r.shows === 'date' ? tidy(r.n, 'date') : r.n]));
  return then.slice(0, 12).map((t, i) => {
    const label = s(t?.label, 80) || `Then ${i + 1}`; let formula = '', shows: Shows = 'number', why = '';
    for (const as of ['number', 'money', 'percent', 'date'] as Shows[]) { try { formula = readFormula(t?.formula, fields, { key: '_then', label, shows: as }); shows = showsOf(formula, fields); why = ''; break; } catch (e) { why = (e as Error).message; } }
    if (why) throw bad(why);
    const f: Field = { key: '_then', label, type: 'calc', formula, shows }, n = workRaw(f, [...fields, f], row, today), how = sayFormula(formula, fields);
    fields.push({ key: `t${i + 1}_`, label, type: shows === 'money' ? 'money' : shows === 'date' ? 'date' : 'number', ...(shows === 'percent' ? { unit: '%' } : {}) }); row[`t${i + 1}_`] = n ?? '';
    return { label, how, answer: n === null ? null : say(n, shows), ...(n === null ? { note: "One of its figures is blank or is in two currencies, so this can't be worked out." } : {}) };
  });
}

// ---------------- plain arithmetic on figures already read ----------------
/** "1200 + 350.50": figures another lookup or the person gave. Each has to be one that was really read. */
export function workOutMath(math: any[], known: (n: number) => boolean) {
  const rs: Result[] = [], out: Row[] = [];
  for (const [i, m] of list(math).slice(0, 20).entries()) {
    const label = s(m?.label, 80) || `Figure ${i + 1}`, src = String(m?.formula ?? '').replace(/(\d),(?=\d{3}(?!\d))/g, '$1').slice(0, 3000), money = /\p{Sc}/u.test(src) || m?.money === true;
    const bare = src.replace(/\[[^\]]*\]/g, ' ').replace(/\p{Sc}/gu, ''), typed = [...bare.matchAll(/(?<![\w.])\d+(?:\.\d+)?/g)].map(x => Number(x[0]));
    const odd = typed.filter(n => !PLAIN.has(n) && !(n > 0 && n < 1) && !known(n)); if (odd.length) throw bad(`"${label}" uses ${odd.slice(0, 5).join(', ')}, which no lookup returned and they did not say. Look it up first, or copy it exactly as it was given.`);
    const fields: Field[] = rs.map((r, j) => ({ key: `r${j + 1}_`, label: r.label, type: 'number' })), row = Object.fromEntries(rs.map((r, j) => [`r${j + 1}_`, r.n ?? '']));
    const formula = readFormula(src.replace(/\p{Sc}/gu, '').replace(/(\d)\s*%/g, '$1/100'), fields, { key: '_m', label, shows: 'number' }), n = workRaw({ key: '_m', label, type: 'calc', formula, shows: 'number' }, [...fields], row, '2000-01-01');
    if (n === null) throw bad(`"${label}" can't be worked out: ${src.slice(0, 120)}`);
    const pct = m?.percent === true, asMoney = money && !pct;
    rs.push({ label, how: src, shows: 'number', n, out: {} }); out.push({ label, how: src, answer: pct ? say(n * 100, 'percent') : say(n, asMoney ? 'money' : 'number') });
  }
  if (!out.length) throw bad('Say what to work out: a list and its sums, or math with a formula.'); return { results: out };
}
const PLAIN = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 24, 30, 31, 52, 60, 90, 100, 360, 365, 1000]);

// ---------------- was every figure in an answer really read? ----------------
type Num = { n: number; tol: number; said: string };
/** The amounts and percents an answer states: "$58,664", "$1.2k", "22.9%". Rounding is allowed as far as it shows. */
export function amountsIn(text: string): Num[] {
  return [...String(text ?? '').matchAll(/(?:(?:US|CA|C|A)?\$|€|£)\s?(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s?(k|m|million|thousand)?\b|(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s?(?:%|percent\b)/gi)].map(m => {
    const raw = (m[1] ?? m[3]).replace(/,/g, ''), x = m[2] ? (/^(k|t)/i.test(m[2]) ? 1e3 : 1e6) : 1, dec = raw.split('.')[1]?.length ?? 0, zeros = dec || x > 1 ? 0 : Math.min(3, /0*$/.exec(raw)![0].length), n = Math.abs(Number(raw)) * x;
    const step = m[3] !== undefined ? 0.5 / 10 ** dec : x > 1 ? 0.5 * x / 10 ** dec : dec ? 0.005 : Math.max(0.5, Math.min(0.5 * 10 ** zeros, n * 0.005));
    return { n, tol: step + 1e-6, said: m[0].trim() };
  }).filter(x => Number.isFinite(x.n) && x.n !== 0);
}
/** Every number in what was read, as a sorted list. Dates and the digits inside ids are not amounts. */
export function numbersRead(...texts: string[]): number[] {
  const out = new Set<number>();
  for (const t of texts) {
    const plain = String(t ?? '').replace(/\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?/g, ' ');
    // 12,500 is one number in a sentence and two in a list of figures: both readings count.
    for (const x of [plain, plain.replace(/(\d),(?=\d{3}(?!\d))/g, '$1')]) for (const m of x.matchAll(/(?<![A-Za-z0-9_])(\d+(?:\.\d+)?)\s?(k\b|m\b|million\b|thousand\b)?(?![A-Za-z0-9_])/gi)) out.add(Number(m[1]) * (m[2] ? (/^(k|t)/i.test(m[2]) ? 1e3 : 1e6) : 1));
  }
  return [...out].sort((a, b) => a - b);
}
export function wasRead({ n, tol }: { n: number; tol: number }, read: number[]) {
  let lo = 0, hi = read.length; while (lo < hi) { const m = (lo + hi) >> 1; if (read[m] < n - tol) lo = m + 1; else hi = m; } return lo < read.length && read[lo] <= n + tol;
}
/** Amounts in a text that nothing behind it holds. A share kept as 0.229 also reads as 22.9%. */
export const strayAmounts = (text: string, read: number[]) => [...new Set(amountsIn(text).filter(x => !wasRead(x, read) && !(/%|percent/i.test(x.said) && wasRead({ n: x.n / 100, tol: x.tol / 100 }, read))).map(x => x.said))];
/** Lines written by the AI from facts it was given, without the ones that state an amount the facts don't hold. */
export function withoutStrays(text: string, facts: unknown) {
  const read = numbersRead(typeof facts === 'string' ? facts : JSON.stringify(facts)), lines = text.split('\n'), good = lines.filter(l => !strayAmounts(l, read).length);
  return { text: good.join('\n').trim(), dropped: lines.length - good.length };
}
/** Does it state a total, a profit, an average or a count, rather than one record's own figure? */
export const saysTotal = (t: string) => /\b(totals?|totall?ing|altogether|in all|combined|sum|profits?|margins?|averag\w*|median|worth of|gross|net)\b/i.test(t) && /\d/.test(t);

export const WORK_DEF = { name: 'work_out', description: `Do the arithmetic. Never add, subtract, average, count or compare amounts yourself: call this and copy its answer. It reads EVERY record of one of the company's own lists, however long, and returns each figure, the records it came from with their own figure, and which were left out because something was blank. Use it for totals, profit, averages, how many, highest and lowest, days between dates, and any of those by month, person or status. Give list with sums. Put every figure the answer needs in one call. Example, a shop's sold bikes: {"list":"Bikes","where":[{"field":"Status","is":"Sold"}],"sums":[{"label":"Bikes sold","do":"count"},{"label":"Total sales","do":"sum","of":"[Sold price]"},{"label":"Total profit","do":"sum","of":"[Sold price] - [Cost] - [Repairs]"},{"label":"Average days to sell","do":"average","of":"[Sold on] - [Bought on]"}],"then":[{"label":"Margin","formula":"[Total profit] / [Total sales]"}]}. For figures that came from other lookups, a file or the question, give math instead: {"math":[{"label":"Owed in all","formula":"$1,200 + $350.50"}]}. If it refuses, it says why and which columns or values there are: fix the call and try again.`,
  input_schema: { type: 'object', properties: {
    list: { type: 'string', description: 'Name of the company\'s own list.' },
    where: { type: 'array', description: 'Which records, all must match. One of: {field, is: value or [values]}, {field, not: value or [values]}, {field, has: words}, {field, blank: true or false}, {field, min, max} for amounts, {field, from, to} as YYYY-MM-DD, {field, within: this_month | last_month | this_year | last_30_days | ...}.', items: { type: 'object' } },
    sums: { type: 'array', description: 'Each: label, do (sum, average, count, smallest, largest, middle), of (a column in square brackets, or math over columns of one record; a date less a date is days; today is the date today; if a cost may be blank and that means none, say so in the caveat, never as a zero), and its own where when only some records count.', items: { type: 'object', properties: { label: { type: 'string' }, do: { type: 'string', enum: [...OPS] }, of: { type: 'string' }, where: { type: 'array', items: { type: 'object' } } }, required: ['label', 'do'] } },
    by: { type: 'string', description: 'A column to split the figures by, such as Salesperson, Make or Sold on.' }, every: { type: 'string', enum: ['day', 'month', 'year'], description: 'With by on a date.' },
    then: { type: 'array', description: 'Figures worked out from the sums above by their labels: {label, formula}.', items: { type: 'object', properties: { label: { type: 'string' }, formula: { type: 'string' } } } },
    columns: { type: 'array', items: { type: 'string' }, description: 'Other columns to show on each record, for the table in the answer.' },
    math: { type: 'array', description: 'Without a list: {label, formula, percent: true when the answer is a share}. Figures copied exactly from lookups, a file or the question; an earlier label in square brackets.', items: { type: 'object', properties: { label: { type: 'string' }, formula: { type: 'string' }, percent: { type: 'boolean' } } } },
  } } };
