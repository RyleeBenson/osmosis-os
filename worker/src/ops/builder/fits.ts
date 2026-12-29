// How a company's own lists fit together, worked out here so the builder never needs a record. One list says "Whole house" with the
// street beside it, the next says "18 Larch Close, whole house": a tool that joins them on the wrong field shows a repair with no
// tenant (the key cupboard, 2026-12-24). Only field names and counts leave this file, never a value.
import type { Field } from '../viewspec';

export interface Sheet { id: string; name: string; fields: Field[]; rows: Record<string, any>[] }
const plain = (v: unknown) => String(v ?? '').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const words = (s: string) => new Set(plain(s).split(' ').filter(w => w.length > 2));
const NOT = new Set(['date', 'yesno', 'money', 'longtext', 'calc']);
/** Values that belong to exactly one row. */
const single = (xs: string[]) => { const n = new Map<string, number>(); for (const x of xs) if (x) n.set(x, (n.get(x) ?? 0) + 1); return new Set([...n].filter(([, c]) => c === 1).map(([x]) => x)); };

export function howListsFit(all: Sheet[], most = 14): string[] {
  const at = all.slice(0, 14).map(s => { const rows = s.rows.slice(0, 500);
    const cols = s.fields.filter(f => !f.formula && !NOT.has(f.type)).slice(0, 12).map(f => { const v = rows.map(r => plain(r[f.key])); return { key: f.key, label: f.label, number: f.type === 'number', v, one: single(v), full: v.filter(Boolean).length }; }).filter(c => c.full);
    return { ...s, n: rows.length, cols, text: cols.filter(c => !c.number) }; });
  const pairs = new Map<string, { a: string; b: string; one: Set<string> }[]>(), joined = new Set<string>(), out: string[] = [];
  for (const s of at) {
    const both = s.text.flatMap(a => s.text.filter(b => b !== a).map(b => ({ a: a.key, b: b.key, one: single(a.v.map((x, i) => x && b.v[i] ? `${x} ${b.v[i]}` : '')) })));
    pairs.set(s.id, both);
  }
  for (const x of at) for (const y of at) { if (x === y) continue;
    for (const f of x.cols) {
      const vals = f.v.filter(Boolean), hit = (one: Set<string>) => vals.filter(v => one.has(v)).length;
      const ways = [...y.cols.filter(c => c.one.size >= c.full * .9 && c.number === f.number && (!f.number || [...words(c.label)].some(w => words(f.label).has(w)))).map(c => ({ says: `the same as ${c.key}`, n: hit(c.one) })),
        ...(f.number ? [] : pairs.get(y.id)!.filter(p => p.one.size >= y.n * .9).map(p => ({ says: `${p.a} and ${p.b} together, in that order`, n: hit(p.one) })))].sort((a, b) => b.n - a.n);
      const w = ways[0]; if (!w || w.n < 2 || w.n * 2 < vals.length || joined.has(`${y.id} ${x.id}`) && w.says.startsWith('the same')) continue;
      joined.add(`${x.id} ${f.key}`).add(`${x.id} ${y.id}`); out.push(`${x.id} field ${f.key} names one row of ${y.id}: it is ${w.says}${f.number ? '' : ', once capitals, commas and spaces are evened out'} (${w.n} of ${vals.length} filled rows${w.n < vals.length ? '; the others match nothing and are shown as they are written' : ''}).`);
    } }
  // A list whose own first name repeats (three homes called "Whole house"). One that points at another list repeats by nature.
  for (const s of at) {
    const name = s.text[0]; if (!name || s.n < 3 || joined.has(`${s.id} ${name.key}`) || name.one.size === name.full) continue;
    const with2 = pairs.get(s.id)!.filter(p => p.a === name.key).sort((x, y) => y.one.size - x.one.size)[0];
    out.unshift(`${s.id}: ${name.full - name.one.size} of ${s.n} rows share their ${name.key} with another row, so ${name.key} alone never says which one is meant.${with2 && with2.one.size > name.one.size ? ` ${name.key} with ${with2.b} does: show and say both wherever one is named.` : ' Show something else of the row beside it wherever one is named.'}`);
  }
  return out.slice(0, most);
}
