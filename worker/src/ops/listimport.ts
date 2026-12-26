// A spreadsheet into one of the company's own lists (2026-12-16). A calibration company keeps every customer's instruments
// in Excel; typing them in one at a time is not a move anyone makes. Columns are matched by name, the person decides where
// each one goes, every row is checked before anything is saved, and the same sheet again updates instead of doubling.
import { headerAt, parseCsv, parseDate, yes } from './importer';
import { bare } from './currency';
import type { Field } from './viewspec';

/** What a list holds and shows, and so the most a file may bring it to. */
export const LIST_MAX = 20_000;
export const NEW = '+new';
const MAX_FIELDS = 100, MAX_OPTIONS = 200;
const clean = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
const words = (s: string) => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const FILLER = new Set(['the', 'of', 'a', 'on', 'date', 'name', 'number', 'no', 'num', 'is', 'and', 'or']);
const core = (s: string) => words(s).split(' ').filter(w => w && !FILLER.has(w));
/** Personal columns are never brought in unless someone picks a place for them. */
const PRIVATE = /\bsin\b|\bssn\b|social ins|social sec|bank|birth|\bdob\b|health|medical|password|\bpin\b/i;
const ID_LIKE = /serial|\bid\b|\btag\b|\bsku\b|\bcode\b|\bvin\b|number|\bno\b|#/i;

export interface Column { i: number; name: string; to: string; type: Field['type']; examples: string[]; blank: number }
export interface PlanRow { line: number; data: Record<string, string>; errors: string[]; does: 'add' | 'update' | 'same' | 'skip'; id?: string }
export interface Plan { columns: Column[]; match: string; matchable: { key: string; label: string }[]; rows: PlanRow[]; fields: Field[]; newOptions: { label: string; options: string[] }[]; fieldsChanged: boolean }

/** Which field a column is: the same name, or every telling word of one inside the other. One column per field. */
export function matchColumns(headers: string[], fields: Field[]): string[] {
  const to = headers.map(() => ''), used = new Set<string>();
  const give = (i: number, f?: Field) => { if (f && !to[i]) { to[i] = f.key; used.add(f.key); } };
  headers.forEach((h, i) => give(i, fields.find(f => !used.has(f.key) && words(f.label) === words(h) && words(h))));
  headers.forEach((h, i) => {
    if (to[i]) return; const a = core(h); if (!a.length) return;
    const near = fields.filter(f => { if (used.has(f.key)) return false; const b = core(f.label); return b.length > 0 && (a.every(w => b.includes(w)) || b.every(w => a.includes(w))); });
    if (near.length === 1) give(i, near[0]);
  });
  return to;
}

/** A new field's type, from what the column holds. Anything mixed stays text, so nothing is lost. */
const NUMBER = /^-?\d+(\.\d+)?$/;
function typeOf(values: string[]): Field['type'] {
  const v = values.filter(Boolean); if (!v.length) return 'text';
  if (v.every(x => /^\d{4}-\d{1,2}-\d{1,2}|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$|^[a-z]{3,9}\.? \d{1,2},? \d{4}$/i.test(x) && parseDate(x))) return 'date';
  if (v.every(x => /[^\d\s.,-]/.test(x) && NUMBER.test(bare(x)))) return 'money';
  return v.some(x => x.length > 1000) ? 'longtext' : 'text';
}

export function readList(csv: string) {
  const rows = parseCsv(csv).map(r => r.map(x => x)), h = headerAt(rows), headers = rows[h] ?? [], body = rows.slice(h + 1);
  return { headers, body, first: h + 2 };
}

/** Everything the file would do to the list, checked row by row. Nothing here saves. */
export function planList(csv: string, fields: Field[], existing: { id: string; data: Record<string, any> }[], pick: { to?: string[]; match?: string } = {}): Plan {
  const open = fields.filter(f => f.type !== 'calc'), { headers, body, first } = readList(csv), auto = matchColumns(headers, open);
  const room = MAX_FIELDS - fields.length; let added = 0; const taken = new Set<string>();
  const columns: Column[] = headers.map((name, i) => {
    const vals = body.map(r => clean(r[i])), filled = vals.filter(Boolean);
    let to = pick.to ? String(pick.to[i] ?? '') : auto[i] || (clean(name) && filled.length && !PRIVATE.test(name) ? NEW : '');
    if (to === NEW && (!clean(name) || added >= room)) to = '';
    if (to && to !== NEW && (!open.some(f => f.key === to) || taken.has(to))) to = '';
    if (to === NEW) added++; else if (to) taken.add(to);
    return { i, name: clean(name).slice(0, 60) || `Column ${i + 1}`, to, type: to && to !== NEW ? fields.find(f => f.key === to)!.type : typeOf(vals), examples: [...new Set(filled)].slice(0, 3).map(x => x.slice(0, 60)), blank: vals.length - filled.length };
  });
  const out: Field[] = fields.map(f => ({ ...f, ...(f.options ? { options: [...f.options] } : {}) })), keys = new Set(out.map(f => f.key)), at = new Map<number, Field>();
  for (const c of columns) {
    if (!c.to) continue;
    if (c.to !== NEW) { at.set(c.i, out.find(f => f.key === c.to)!); continue; }
    let key = c.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36) || 'field'; if (/^\d/.test(key)) key = `f_${key}`;
    for (let n = 2, base = key; keys.has(key); n++) key = `${base}_${n}`;
    const f: Field = { key, label: c.name, type: c.type }; keys.add(key); out.push(f); at.set(c.i, f);
  }
  const grown = new Map<string, string[]>();
  const rows: PlanRow[] = body.map((r, n) => {
    const data: Record<string, string> = {}, errors: string[] = [];
    for (const [i, f] of at) {
      const v = f.type === 'longtext' ? String(r[i] ?? '').trim() : clean(r[i]); if (!v) continue;
      if (f.type === 'date') { const d = parseDate(v); if (d) data[f.key] = d; else errors.push(`${f.label}: "${v.slice(0, 40)}" is not a date`); }
      else if (f.type === 'number' || f.type === 'money') { if (Number.isFinite(Number(bare(v)))) data[f.key] = v; else errors.push(`${f.label}: "${v.slice(0, 40)}" is not a number`); }
      else if (f.type === 'yesno') data[f.key] = yes(v) ? 'yes' : 'no';
      else if (f.type === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) errors.push(`${f.label}: "${v.slice(0, 40)}" is not an email address`);
      else if (f.type === 'link' && !/^https?:\/\/\S+$/i.test(v)) errors.push(`${f.label}: "${v.slice(0, 40)}" must start with https://`);
      else if (f.type === 'choice') {
        const had = f.options!.find(o => words(o) === words(v));
        if (had) data[f.key] = had;
        else if (v.length <= 300 && f.options!.length < MAX_OPTIONS) { f.options!.push(v); grown.set(f.label, [...(grown.get(f.label) ?? []), v]); data[f.key] = v; }
        else errors.push(`${f.label}: "${v.slice(0, 40)}" is not one of its choices, and the list of choices is full`);
      } else if (v.length > (f.type === 'email' || f.type === 'phone' ? 300 : 100_000)) errors.push(`${f.label} is too long`);
      else data[f.key] = v;
    }
    if (!Object.keys(data).length && !errors.length) errors.push('Nothing to bring in from this row');
    return { line: first + n, data, errors, does: 'add' as const };
  });
  // The column that says "this is the same one": a serial number or code, filled in and different on every row.
  const used = [...at.values()], canMatch = used.filter(f => f.type === 'text' || f.type === 'email' || f.type === 'number');
  const unique = (f: Field) => { const v = rows.map(r => words(r.data[f.key] ?? '')); return v.length > 0 && v.every(Boolean) && new Set(v).size === v.length; };
  const match = pick.match !== undefined ? (canMatch.some(f => f.key === pick.match) ? pick.match : '') : canMatch.find(f => ID_LIKE.test(f.label) && unique(f))?.key ?? '';
  const idOf = (v: unknown) => words(String(v ?? '')), by = new Map<string, { id: string; data: Record<string, any> }[]>(), seen = new Map<string, number>();
  if (match) for (const e of existing) { const k = idOf(e.data[match]); if (k) by.set(k, [...(by.get(k) ?? []), e]); }
  const label = out.find(f => f.key === match)?.label ?? '', whole = (d: Record<string, any>) => JSON.stringify([...at.values()].map(f => clean(d[f.key])));
  const had = new Set(match ? [] : existing.map(e => whole(e.data)));
  for (const r of rows) {
    if (!r.errors.length && match) {
      const k = idOf(r.data[match]);
      if (k && seen.has(k)) r.errors.push(`${label} ${r.data[match]} is also on row ${seen.get(k)}`);
      else if (k) {
        seen.set(k, r.line); const hits = by.get(k) ?? [];
        if (hits.length > 1) r.errors.push(`${label} ${r.data[match]} is on ${hits.length} records already`);
        else if (hits[0]) { r.id = hits[0].id; r.does = Object.entries(r.data).some(([f, v]) => clean(hits[0].data[f]) !== clean(v) && !(Number(bare(v)) === Number(hits[0].data[f] || NaN))) ? 'update' : 'same'; }
      }
    } else if (!r.errors.length && had.has(whole(r.data))) r.does = 'same';
    // A record that is already here keeps what a blank cell leaves out; a new one needs its required fields.
    if (!r.id) for (const f of out) if (f.required && !r.data[f.key] && !r.errors.some(e => e.startsWith(f.label))) r.errors.push(`${f.label} is missing`);
    if (r.errors.length) r.does = 'skip';
  }
  // A choice only a skipped row uses is not added.
  for (const [l, opts] of grown) {
    const f = out.find(x => x.label === l)!, keep = opts.filter(o => rows.some(r => r.does !== 'skip' && r.data[f.key] === o));
    f.options = f.options!.filter(o => !opts.includes(o) || keep.includes(o)); if (keep.length) grown.set(l, keep); else grown.delete(l);
  }
  return { columns, match, matchable: canMatch.map(f => ({ key: f.key, label: f.label })), rows, fields: out, newOptions: [...grown].map(([l, options]) => ({ label: l, options })), fieldsChanged: added > 0 || grown.size > 0 };
}
