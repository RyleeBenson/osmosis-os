// Calculators (Mac app review finding 12c). A calculator is a description, never code: a few inputs and a few
// formulas. This file reads the formulas. It knows numbers, + - * / ^, brackets, comparisons and a short list of
// functions. It cannot reach company data, the network or the page, so a calculator carries no data risk.
// Used by the server (to check a calculator before it is saved) and by the screen (to work out the answer).
import { cur, HOME, plainName } from './currency.ts';
import { oneLine } from '../asktext.ts';

export type CalcInput = { key: string; label: string; unit?: string; kind: 'number' | 'choice'; default?: number; min?: number; max?: number; options?: { label: string; value: number }[] };
export type CalcOutput = { key?: string; label: string; unit?: string; formula: string; decimals?: number };
export type CalcSpec = { inputs: CalcInput[]; outputs: CalcOutput[]; notes?: string };

const FUNCS: Record<string, [number, number, (...a: number[]) => number]> = {
  min: [1, 8, Math.min], max: [1, 8, Math.max], abs: [1, 1, Math.abs], sqrt: [1, 1, Math.sqrt], ceil: [1, 1, Math.ceil], floor: [1, 1, Math.floor],
  round: [1, 2, (x, d = 0) => { const k = 10 ** Math.max(0, Math.min(6, Math.round(d))); return Math.round((x + Number.EPSILON) * k) / k; }],
  if: [3, 3, (c, a, b) => (c ? a : b)],
};
const CONSTS: Record<string, number> = { pi: Math.PI };
export const CALC_WORDS = [...Object.keys(FUNCS), ...Object.keys(CONSTS)];
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);   // never read a name off the prototype
const bad = (m: string) => new Error(m);

type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string };
function tokens(src: string): Tok[] {
  if (src.length > 3000) throw bad('A formula can be up to 3,000 characters.');
  const out: Tok[] = []; let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\n') { i++; continue; }
    const num = /^(\d+(\.\d+)?|\.\d+)/.exec(src.slice(i)); if (num) { out.push({ t: 'num', v: Number(num[0]) }); i += num[0].length; continue; }
    const id = /^[a-z][a-z0-9_]*/i.exec(src.slice(i)); if (id) { out.push({ t: 'id', v: id[0].toLowerCase() }); i += id[0].length; continue; }
    const two = src.slice(i, i + 2); if (['<=', '>=', '==', '!='].includes(two)) { out.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/^(),<>'.includes(ch)) { out.push({ t: 'op', v: ch }); i++; continue; }
    throw bad(`A formula cannot use "${ch}".`);
  }
  if (out.length > 1500) throw bad('That formula is too long.');
  return out;
}

/** What a figure is, so dollars are never taken from a percent. 'lit' is a number written in the formula and goes with
 *  anything; 'num' is a plain number field; 'ratio' is one amount over another (0.229); 'pct' counts in points (22.9). */
export type Kind = 'lit' | 'num' | 'money' | 'pct' | 'ratio' | 'date';
type Val = { n: number; k: Kind };
const SAY: Record<Kind, string> = { lit: 'a number', num: 'a plain number', money: 'dollars', pct: 'a percent', ratio: 'a share of 1', date: 'a date' };
const said = (k: Kind) => k === 'money' && cur() !== HOME ? plainName() : SAY[k];
export class MixError extends Error {}
const mix = (a: Kind, b: Kind) => new MixError(`This mixes ${said(a)} with ${said(b)}, so the answer would be wrong.`);
/** Two figures brought to one kind, for adding, comparing and choosing between. */
function level(a: Val, b: Val): [number, number, Kind] {
  if (a.k === b.k) return [a.n, b.n, a.k]; if (a.k === 'lit') return [a.n, b.n, b.k]; if (b.k === 'lit') return [a.n, b.n, a.k];
  const has = (x: Kind, y: Kind) => (a.k === x && b.k === y) || (a.k === y && b.k === x);
  if (has('pct', 'num')) return [a.n, b.n, 'pct']; if (has('pct', 'ratio')) return [a.k === 'ratio' ? a.n * 100 : a.n, b.k === 'ratio' ? b.n * 100 : b.n, 'pct'];
  throw mix(a.k, b.k);
}
function add(a: Val, b: Val, sign: 1 | -1): Val {
  if (a.k === 'date' && b.k === 'date') { if (sign > 0) throw mix('date', 'date'); return { n: a.n - b.n, k: 'num' }; }
  if (a.k === 'date' && b.k === 'num') return { n: a.n + sign * b.n, k: 'date' }; if (b.k === 'date' && a.k === 'num' && sign > 0) return { n: a.n + b.n, k: 'date' };
  if (b.k === 'date' && sign < 0) throw mix(a.k, 'date'); const [x, y, k] = level(a, b); return { n: x + sign * y, k };
}
function times(a: Val, b: Val): Val {
  if (a.k === 'date' || b.k === 'date' || (a.k === 'money' && b.k === 'money')) throw mix(a.k, b.k);
  if (a.k === 'lit' || b.k === 'lit') { const x = a.k === 'lit' ? b : a, l = a.k === 'lit' ? a : b; return { n: a.n * b.n, k: x.k === 'ratio' ? (l.n === 100 ? 'pct' : 'num') : x.k }; }
  if (a.k === 'pct' || b.k === 'pct') { const [q, x] = a.k === 'pct' ? [a, b] : [b, a]; return { n: q.n / 100 * x.n, k: x.k }; }
  return { n: a.n * b.n, k: a.k === 'money' || b.k === 'money' ? 'money' : a.k === 'ratio' && b.k === 'ratio' ? 'ratio' : 'num' };
}
function over(a: Val, b: Val): Val {
  if (a.k === 'date' || b.k === 'date') throw mix(a.k, b.k); if (b.k === 'lit') return { n: a.n / b.n, k: a.k === 'ratio' ? 'num' : a.k };
  if (a.k === b.k) return { n: a.n / b.n, k: a.k === 'money' || a.k === 'pct' ? 'ratio' : 'num' }; if (b.k === 'pct') return { n: a.n / (b.n / 100), k: a.k === 'lit' ? 'num' : a.k };
  if (a.k === 'pct' && b.k !== 'num') throw mix(a.k, b.k); return { n: a.n / b.n, k: b.k === 'money' || a.k === 'lit' ? 'num' : a.k };
}

/** Work out one formula. `vars` holds the inputs (and earlier results) by key. Throws a plain message when it cannot. */
export const evalFormula = (src: string, vars: Record<string, number>): number => evalKinds(src, vars).n;
/** The same, knowing what kind of figure each name is, and what kind the answer is. With no kinds it is plain arithmetic. */
export function evalKinds(src: string, vars: Record<string, number>, kinds: Record<string, Kind> = {}): Val {
  const tk = tokens(String(src ?? '')); let p = 0, depth = 0; const lit = (n: number): Val => ({ n, k: 'lit' });
  const peek = () => tk[p]; const isOp = (v: string) => peek()?.t === 'op' && peek()!.v === v;
  const eat = (v: string) => { if (!isOp(v)) throw bad(`A formula is missing "${v}".`); p++; };
  function call(name: string, a: Val[]): Val {
    const n = a.map(x => x.n);
    if (name === 'if') { if ((a[1].k === 'date') !== (a[2].k === 'date')) throw mix(a[1].k, a[2].k); const [x, y, k] = level(a[1], a[2]); return { n: FUNCS.if[2](n[0], x, y), k }; }
    if (name === 'min' || name === 'max') return a.slice(1).reduce((m, x) => { const [l, r, k] = level(m, x); return { n: FUNCS[name][2](l, r), k }; }, a[0]);
    return { n: FUNCS[name][2](...n), k: name === 'sqrt' ? 'num' : a[0].k };
  }
  function primary(): Val {
    const k = peek(); if (!k) throw bad('A formula stops part way.');
    if (k.t === 'num') { p++; return lit(k.v); }
    if (k.t === 'id') {
      p++;
      if (isOp('(')) {
        const f = own(FUNCS, k.v) ? FUNCS[k.v] : null; if (!f) throw bad(`A formula cannot use "${k.v}(...)". It can use ${Object.keys(FUNCS).join(', ')}.`);
        p++; const args: Val[] = []; if (!isOp(')')) { do { args.push(compare()); } while (isOp(',') && ++p); } eat(')');
        if (args.length < f[0] || args.length > f[1]) throw bad(`"${k.v}" takes ${f[0] === f[1] ? f[0] : `${f[0]} to ${f[1]}`} value${f[1] === 1 ? '' : 's'}.`);
        return call(k.v, args);
      }
      if (own(CONSTS, k.v) && !own(vars, k.v)) return lit(CONSTS[k.v]);
      if (!own(vars, k.v) || typeof vars[k.v] !== 'number') throw bad(`A formula uses "${k.v}", which is not one of the inputs.`);
      return { n: vars[k.v], k: own(kinds, k.v) ? kinds[k.v] : 'lit' };
    }
    if (k.v === '(') { if (++depth > 30) throw bad('That formula has too many brackets.'); p++; const v = compare(); eat(')'); depth--; return v; }
    throw bad(`A formula has "${k.v}" where a number belongs.`);
  }
  function power(): Val { const base = primary(); if (isOp('^')) { p++; const e = unary(); return { n: Math.pow(base.n, e.n), k: base.k === 'lit' && e.k === 'lit' ? 'lit' : 'num' }; } return base; }
  function unary(): Val { if (isOp('-')) { p++; const v = unary(); if (v.k === 'date') throw mix('date', 'lit'); return { n: -v.n, k: v.k }; } if (isOp('+')) { p++; return unary(); } return power(); }
  function term(): Val { let v = unary(); while (isOp('*') || isOp('/')) { const o = tk[p++].v; const r = unary(); v = o === '*' ? times(v, r) : over(v, r); } return v; }
  function sum(): Val { let v = term(); while (isOp('+') || isOp('-')) { const o = tk[p++].v; v = add(v, term(), o === '+' ? 1 : -1); } return v; }
  function compare(): Val {
    const v = sum(); const k = peek();
    if (k?.t === 'op' && ['<', '>', '<=', '>=', '==', '!='].includes(k.v)) { p++; const r = sum(); if ((v.k === 'date') !== (r.k === 'date')) throw mix(v.k, r.k); const [a, b] = level(v, r); return { n: Number(k.v === '<' ? a < b : k.v === '>' ? a > b : k.v === '<=' ? a <= b : k.v === '>=' ? a >= b : k.v === '==' ? a === b : a !== b), k: 'num' }; }
    return v;
  }
  const v = compare(); if (p < tk.length) throw bad(`A formula has something extra after it: "${(tk[p] as Tok).v}".`);
  return v;
}

/** Work out every result of a calculator from the values typed in. A result that cannot be worked out is null. */
export function runCalc(spec: CalcSpec, values: Record<string, number>): (number | null)[] {
  const vars: Record<string, number> = {}; for (const i of spec.inputs) vars[i.key] = Number.isFinite(values[i.key]) ? values[i.key] : NaN;
  return spec.outputs.map(o => {
    let v: number | null = null;
    try { const r = evalFormula(o.formula, vars); if (Number.isFinite(r)) v = r; } catch { v = null; }
    if (o.key) vars[o.key] = v ?? NaN;
    return v;
  });
}

const KEY = /^[a-z][a-z0-9_]{0,23}$/; const txt = oneLine;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Check a calculator and return a clean copy, or throw a plain message saying what is wrong. Nothing unknown is kept. */
export function checkSpec(raw: unknown): CalcSpec {
  const s = raw as any; if (!s || !Array.isArray(s.inputs) || !Array.isArray(s.outputs)) throw bad('A calculator needs inputs and results.');
  if (s.inputs.length < 1 || s.inputs.length > 60) throw bad('A calculator has 1 to 60 inputs.');
  if (s.outputs.length < 1 || s.outputs.length > 40) throw bad('A calculator has 1 to 40 results.');
  const keys = new Set<string>();
  const key = (k: unknown) => { const v = String(k ?? '').toLowerCase(); if (!KEY.test(v)) throw bad(`"${String(k ?? '').slice(0, 30)}" is not a usable short name. Use letters, numbers and _.`); if (keys.has(v) || CALC_WORDS.includes(v)) throw bad(`The short name "${v}" is used twice or is a reserved word.`); keys.add(v); return v; };
  const inputs: CalcInput[] = s.inputs.map((i: any) => {
    const k = key(i?.key); const label = txt(i?.label, 60); if (!label) throw bad('Every input needs a label.');
    if (i?.kind === 'choice') {
      const options = (Array.isArray(i.options) ? i.options : []).map((o: any) => ({ label: txt(o?.label, 60), value: num(o?.value) })).filter((o: any) => o.label && o.value !== undefined);
      if (options.length < 2 || options.length > 200) throw bad(`"${label}" needs 2 to 200 choices, each with a number.`);
      const d = num(i.default); return { key: k, label, unit: txt(i.unit, 12), kind: 'choice', options, default: options.some((o: any) => o.value === d) ? d : options[0].value };
    }
    const min = num(i?.min), max = num(i?.max); if (min !== undefined && max !== undefined && min > max) throw bad(`"${label}" has a lowest value above its highest.`);
    return { key: k, label, unit: txt(i?.unit, 12), kind: 'number', default: num(i?.default), min, max };
  });
  const vars: Record<string, number> = {}; for (const i of inputs) vars[i.key] = i.default ?? i.min ?? 1;
  const outputs: CalcOutput[] = s.outputs.map((o: any) => {
    const label = txt(o?.label, 60); if (!label) throw bad('Every result needs a label.'); const formula = txt(o?.formula, 1000); if (!formula) throw bad(`"${label}" needs a formula.`); if (formula.length > 3000) throw bad(`The formula of "${label}" is too long. Split it into two results.`);
    let v: number; try { v = evalFormula(formula, vars); } catch (e) { throw bad(`${label}: ${(e as Error).message}`); }
    const k = o?.key ? key(o.key) : undefined; if (k) vars[k] = Number.isFinite(v) ? v : 1;
    const d = num(o?.decimals); return { key: k, label, unit: txt(o?.unit, 12), formula, decimals: d === undefined ? 2 : Math.max(0, Math.min(4, Math.round(d))) };
  });
  return { inputs, outputs, notes: txt(s.notes, 1000) };
}
