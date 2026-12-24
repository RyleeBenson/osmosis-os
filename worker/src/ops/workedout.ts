// Fields Ops works out (2026-12-16): a bid's margin, days on rent, the next calibration date. The formula is arithmetic
// over the record's own fields, read by calcEval.ts, never code. The answer is worked out each time a record is read and
// is never stored or typed in, so it can't go stale. One blank field in the formula leaves the answer blank: a margin
// without a bid is not zero. Shared by the server and the screens.
import { CALC_WORDS, MixError, evalKinds, type Kind } from './calcEval.ts';
import type { Field } from './viewspec';

export type Shows = 'money' | 'percent' | 'number' | 'date' | 'yesno';
export const SHOWS: [Shows, string][] = [['money', 'Money ($)'], ['percent', 'Percent'], ['number', 'Number'], ['date', 'Date'], ['yesno', 'Yes or no']];
export const MAX_FORMULA = 3000;
type Row = Record<string, any>;
const bad = (m: string) => new Error(m), norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
const WORD = /[a-z][a-z0-9_]*/gi;
/** Kinds of field a formula can use. A date counts as days, yes is 1 and no is 0. */
export const usable = (f: Field) => !!f.formula || ['number', 'money', 'date', 'yesno', 'calc'].includes(f.type);

const dayNo = (v: unknown) => { const d = String(v ?? '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(`${d}T00:00:00Z`) / 86400_000 : NaN; };
const dayOf = (n: number) => { const d = new Date(Math.floor(n) * 86400_000); return Number.isFinite(d.getTime()) && d.getUTCFullYear() > 1900 && d.getUTCFullYear() < 2200 ? d.toISOString().slice(0, 10) : null; };
const round = (n: number, d: number) => { const k = 10 ** d, r = Math.round((n + Math.sign(n) * 1e-9) * k) / k; return r === 0 ? 0 : r; };
function plain(f: Field, v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = f.type === 'date' ? dayNo(v) : f.type === 'yesno' ? (v === 'yes' || v === true ? 1 : 0) : Number(String(v).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}
/** The fields a stored formula names, in order. A word before a bracket is a function, not a field. */
function named(formula: string, fields: Field[]): Field[] {
  const out: Field[] = [];
  for (const m of formula.matchAll(WORD)) { if (/^\s*\(/.test(formula.slice(m.index! + m[0].length))) continue; const f = fields.find(x => x.key === m[0].toLowerCase()); if (f && !out.includes(f)) out.push(f); }
  return out;
}
/** What kind of figure a field is in a formula. */
const kindOf = (f: Field): Kind => { const t = f.formula || f.type === 'calc' ? f.shows ?? 'number' : f.unit === '%' ? 'percent' : f.type; return t === 'money' ? 'money' : t === 'percent' ? 'pct' : t === 'date' ? 'date' : 'num'; };
const kindsOf = (fields: Field[]): Record<string, Kind> => ({ today: 'date', ...Object.fromEntries(fields.map(f => [f.key, kindOf(f)])) });
const KIND_WORD: Record<Kind, string> = { lit: 'a number', num: 'a plain number', money: 'money', pct: 'a percent', ratio: 'a share of 1', date: 'a date' };
/** The answer in the unit it is shown in: a percent in points, a date in days. */
function raw(f: Field, fields: Field[], row: Row, today: string, depth = 0): number | null {
  if (!f.formula || depth > 8) return null;
  const vars: Record<string, number> = { today: dayNo(today) }, used = named(f.formula, fields);
  for (const x of used) { const v = x.formula ? raw(x, fields, row, today, depth + 1) : plain(x, row[x.key]); if (v === null) return null; vars[x.key] = v; }
  try { const v = evalKinds(f.formula, vars, kindsOf(used)), n = f.shows === 'percent' && v.k !== 'pct' ? v.n * 100 : v.n; return Number.isFinite(n) ? n : null; } catch { return null; }
}
/** One field's answer on one record, as it is shown and filtered: 22.9 for 22.9%, a YYYY-MM-DD date, yes or no. Null when it can't be worked out. */
export function workOut(f: Field, fields: Field[], row: Row, today: string): number | string | null {
  const n = raw(f, fields, row, today); if (n === null) return null;
  return f.shows === 'percent' ? round(n, 1) : f.shows === 'date' ? dayOf(n) : f.shows === 'yesno' ? (n ? 'yes' : 'no') : round(n, 2);
}
/** The same before rounding, for adding many records up: percents in points, dates in days (a list's totals, sums.ts). */
export const workRaw = (f: Field, fields: Field[], row: Row, today: string) => raw(f, fields, row, today);
/** How the answer of a stored formula reads: dollars, a percent, a date or a plain number. */
export function showsOf(formula: string, fields: Field[]): Shows {
  const used = named(formula, fields), k = evalKinds(formula, { today: 1, ...Object.fromEntries(used.map(f => [f.key, 1])) }, kindsOf(used)).k;
  return k === 'money' ? 'money' : k === 'date' ? 'date' : k === 'pct' || k === 'ratio' ? 'percent' : 'number';
}
/** The fields a stored formula reads. */
export const fieldsIn = (formula: string, fields: Field[]) => named(formula, fields);
/** Put every worked-out answer on a row. */
export function withWorkedOut<T extends Row>(fields: Field[], row: T, today: string): T {
  const set = fields.filter(f => f.formula).map(f => [f.key, workOut(f, fields, row, today) ?? ''] as const);
  return set.length ? { ...row, ...Object.fromEntries(set) } : row;
}
/** How views, filters and Ask read a worked-out field: as a plain number, money, date or yes/no. */
export const asShown = (f: Field): Field => f.formula ? { ...f, required: undefined, type: f.shows === 'money' ? 'money' : f.shows === 'date' ? 'date' : f.shows === 'yesno' ? 'yesno' : 'number', ...(f.shows === 'percent' ? { unit: '%' } : {}) } : f;

const num = (n: number) => n.toLocaleString('en-CA', { maximumFractionDigits: 2 }), cad = (n: number) => n.toLocaleString('en-CA', { style: 'currency', currency: 'CAD', minimumFractionDigits: 2 });
export const sayShown = (f: Field, v: number | string | null) => v === null || v === '' ? '' : f.shows === 'money' ? cad(Number(v)) : f.shows === 'percent' ? `${num(Number(v))}%` : f.shows === 'yesno' ? (v === 'yes' ? 'Yes' : 'No') : typeof v === 'number' ? num(v) : v;
/** The math behind an answer with the record's own figures in it, or what is still blank. */
export function mathOf(f: Field, fields: Field[], row: Row, today: string): string {
  if (!f.formula) return '';
  const used = named(f.formula, fields), blank = used.filter(x => (x.formula ? raw(x, fields, row, today) : plain(x, row[x.key])) === null);
  if (blank.length) return `Needs ${blank.map(x => x.label).join(' and ')}.`;
  const v = workOut(f, fields, row, today); if (v === null) return "Can't be worked out from these figures.";
  const said = f.formula.replace(WORD, (w, i: number) => {
    if (/^\s*\(/.test(f.formula!.slice(i + w.length))) return w;
    const x = used.find(y => y.key === w.toLowerCase()); if (!x) return w.toLowerCase() === 'today' ? today : w;
    if (x.formula) { const r = raw(x, fields, row, today)!; return x.shows === 'money' ? cad(round(r, 2)) : x.shows === 'percent' ? `${num(round(r, 1))}%` : x.shows === 'date' ? dayOf(r) ?? w : num(round(r, 4)); }
    return x.type === 'money' ? cad(plain(x, row[x.key])!) : x.type === 'date' ? String(row[x.key]).slice(0, 10) : x.type === 'yesno' ? (plain(x, row[x.key]) ? 'yes' : 'no') : num(plain(x, row[x.key])!);
  });
  return `${said} = ${sayShown(f, v)}`;
}
/** A stored formula with the fields' names in it: [Customer rate] - [Bid]. */
export function sayFormula(formula: string, fields: Field[]) {
  return formula.replace(WORD, (w, i: number) => { if (/^\s*\(/.test(formula.slice(i + w.length))) return w; const f = fields.find(x => x.key === w.toLowerCase()); return !f ? w : /[[\]]/.test(f.label) ? `[${f.key}]` : `[${f.label}]`; });
}
/** The field a name means: its key, its exact label, then a loose match when only one fits. Margin and Margin % are two fields. */
export function byName<F extends { key: string; label: string }>(w: string, fields: F[]): F | undefined {
  const said = w.replace(/\s+/g, ' ').trim().toLowerCase(), exact = fields.find(x => x.label.toLowerCase() === said) ?? fields.find(x => x.key === said); if (exact) return exact;
  const loose = norm(w) ? fields.filter(x => norm(x.label) === norm(w)) : []; return loose.length === 1 ? loose[0] : undefined;
}
/** A formula as a person or the AI wrote it, with field names, [field names] or keys, as it is stored: keys only.
 *  Throws a plain reason when it names something that isn't there or can't be worked out. */
export function readFormula(said: unknown, fields: Field[], self: Pick<Field, 'key' | 'label' | 'shows'>): string {
  let s = String(said ?? '').replace(/\s+/g, ' ').trim().replace(/^=\s*/, '').replace(/[×✕]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-');
  if (!s) throw bad(`"${self.label}" is worked out: give it a formula, for example [Customer rate] - [Bid].`);
  const can = () => fields.filter(f => f.key !== self.key && usable(f)).map(f => f.label).join(', ') || 'none yet: add a number, money or date field first';
  const hold: Field[] = [], put = (f: Field) => { if (!hold.includes(f)) hold.push(f); return `\u0001${hold.indexOf(f)}\u0001`; };
  s = s.replace(/\[([^[\]]{1,80})\]|\{([^{}]{1,80})\}/g, (_m, a, b) => {
    const w = String(a ?? b), f = byName(w, fields);
    if (!f) { if (norm(w) === 'today') return 'today'; throw bad(`"${self.label}" uses ${w}, which is not a field here. It can use: ${can()}.`); } return put(f);
  });
  // Names typed without brackets, longest first, so Bid total is not read as Bid.
  for (const f of [...fields].sort((a, b) => b.label.length - a.label.length)) s = s.replace(new RegExp(`(?<![a-z0-9_\\u0001])${f.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9_\\u0001])(?!\\s*\\()`, 'gi'), () => put(f));
  s = s.replace(WORD, (w, i: number, all: string) => {
    const fn = /^\s*\(/.test(all.slice(i + w.length)), f = fn ? undefined : fields.find(x => x.key === w.toLowerCase()); if (f) return put(f);
    if (fn || w.toLowerCase() === 'today' || CALC_WORDS.includes(w.toLowerCase())) return w.toLowerCase();
    throw bad(`"${self.label}" uses ${w}, which is not a field here. It can use: ${can()}.`);
  });
  for (const f of hold) { if (f.key === self.key) throw bad(`"${self.label}" can't use itself.`); if (!usable(f)) throw bad(`"${self.label}" uses ${f.label}, which is not a number, money, a date or yes/no. It can use: ${can()}.`); }
  s = s.replace(/\u0001(\d+)\u0001/g, (_m, i) => hold[Number(i)].key);
  if (s.length > MAX_FORMULA) throw bad(`The formula of "${self.label}" is too long.`);
  try {
    const k = evalKinds(s, { today: 1, ...Object.fromEntries(hold.map(f => [f.key, 1])) }, kindsOf(hold)).k, want = self.shows ?? 'number';
    if (want === 'date' ? k !== 'date' : k === 'date') throw bad(k === 'date' ? 'The answer is a date, so show it as a date.' : 'The answer is not a date. A date needs a date to start from, for example [Last checked] + 365.');
    if (want === 'money' ? k === 'pct' || k === 'ratio' : want === 'percent' && k === 'money') throw bad(want === 'money' ? 'The answer is a percent, not dollars, so show it as a percent.' : 'The answer is dollars, not a percent. For a percent divide, for example ([Rate] - [Bid]) / [Rate].');
  } catch (e) { throw bad(`"${self.label}": ${(e as Error).message}${e instanceof MixError && hold.length ? ` Here ${hold.map(f => `${f.label} is ${KIND_WORD[kindOf(f)]}`).join(', ')}. Use fields of the same kind: a percent with a percent target, money with money.` : ''}`); }
  return s;
}
/** Worked-out fields may use each other, but never in a circle. */
export function checkCircles(fields: Field[]) {
  const walk = (f: Field, path: Field[]) => { if (path.includes(f)) throw bad(`"${path[0].label}" ends up using itself, through ${f === path[0] && path.length > 1 ? path.at(-1)!.label : f.label}.`); if (path.length > 8) throw bad(`"${path[0].label}" goes through too many other worked-out fields.`); if (f.formula) for (const x of named(f.formula, fields)) walk(x, [...path, f]); };
  for (const f of fields) if (f.formula) walk(f, []);
}
export const readShows = (v: unknown): Shows => SHOWS.some(([k]) => k === v) ? v as Shows : 'number';
/** For the AI: what a worked-out field is. */
export const CALC_HELP = `formula: arithmetic over the other fields of the same record, each name in square brackets, with + - * / ( ), comparisons and ${CALC_WORDS.join(', ')}; a date counts in days and today is the company's date. shows: ${SHOWS.map(([k]) => k).join(' | ')}. For percent the formula divides: ([Customer rate] - [Bid]) / [Customer rate] shows as 22.9%, and that field then counts as 22.9 in a filter and in another formula, so points over a target of 20 are [Margin %] - [Target margin]. Never add, subtract or compare money with a percent or a plain number: use the percent field against a percent target. Examples: [Return date] - [Out date] as number; [Last calibrated] + 365 as date; [Margin %] < [Target margin] as yesno. A blank field leaves the answer blank`;
