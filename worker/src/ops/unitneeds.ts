// What vehicles a job, quote or request asks for: only ever the company's own unit types. A company built by setup may have
// no "vac" at all, and a job saved with one could never be filled (studio, 2026-12-15).
import { TYPES_BY_INDUSTRY } from './sample';

export type UnitNeed = { type: string; qty: number };
type TypeRow = { code: string; label: string; powered?: number };
const low = (s: unknown) => String(s ?? '').trim().toLowerCase();

export const companyTypes = async (db: D1Database) => (await db.prepare('SELECT code, label, powered FROM unit_types ORDER BY sort, label').all<TypeRow>()).results;
/** The type a new job starts on: the first vehicle on the company's list that isn't a pickup. The screens use the same rule (web/src/ops.ts). */
export const startType = (types: TypeRow[]) => (types.find(t => t.powered && t.code !== 'pickup') ?? types[0])?.code ?? '';
export const typeNamed = (types: TypeRow[], said: unknown) => types.find(t => low(t.code) === low(said)) ?? types.find(t => low(t.label) === low(said));
/** "2× Vac truck, 1× Pickup" for people to read. */
export const needsText = (types: TypeRow[], needs: UnitNeed[]) => needs.map(n => `${n.qty}× ${typeNamed(types, n.type)?.label ?? n.type}`).join(', ');

/** Checks what was asked for against the company's list. `had` is what the record already holds, so an older record with a
 *  type that has since gone can still be edited. Nothing asked for gives an empty list: the caller decides if that's fine. */
export async function checkNeeds(db: D1Database, raw: unknown, max = 10, had: UnitNeed[] = []): Promise<UnitNeed[]> {
  const asked = (Array.isArray(raw) ? raw : []).filter((n: any) => n && low(n.type) && Number(n.qty ?? 1) > 0);
  if (!asked.length) return [];
  const types = await companyTypes(db);
  return asked.map((n: any) => {
    const code = typeNamed(types, n.type)?.code ?? had.find(h => h.type === n.type)?.type;
    if (!code) throw new Error(types.length ? `"${String(n.type).slice(0, 30)}" isn't one of your unit types. Pick one of: ${types.map(t => t.label).join(', ')}.` : 'There are no unit types yet. Add one in Settings, or save this without one.');
    return { type: code, qty: Math.min(max, Math.max(1, Math.floor(Number(n.qty ?? 1)) || 1)) };
  });
}

// Made on first use: sample.ts and this file reach each other through other modules, so at load time the list may not exist yet.
let standard: Map<string, string> | undefined;
const standardTypes = () => standard ??= new Map(Object.values(TYPES_BY_INDUSTRY).flat().map(t => [low(t.label), t.code]));
/** The standard code for a type the owner named the standard way ("Vac truck" is vac), so the price list lines up with it. */
export const standardCode = (label: string) => standardTypes().get(low(label));

/** Which oilfield vehicle a type code means for the safety form, however the company's list spells it (vac-truck, hydrovac-truck). */
export const truckKind = (code: unknown) => {
  const c = low(code);
  return /hydro-?vac/.test(c) ? 'hydrovac' : /(^|-)vac(uum)?(-|$)/.test(c) ? 'vac' : /^flush-?by/.test(c) ? 'flushby' : /^pressure(-truck|-pumper)?$/.test(c) ? 'pressure' : /^picker/.test(c) ? 'picker' : c;
};
