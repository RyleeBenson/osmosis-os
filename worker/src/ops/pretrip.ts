// Who needs a pre-trip today, what is on it, and what Ops already knows about it (Rylee, 2026-12-16).
// The vehicle's type decides, one unit can go against its type, and a person in their own vehicle has none to do.
// Ops fills in everything on record: driver, vehicle, plate, job, last odometer, what the last check found. The person
// still marks each check, because a pre-trip that passes itself would be a false safety record.
import { isOilfield } from './words';
import { ENERGY_PRETRIP } from '../energy/safety';
import type { Tenant } from './tenant';
import { utcToLocal, localToUtc } from './safety';
import { localToday } from './sample';

export const PRETRIP = ['Engine start and gauges', 'Lights and signals', 'Brakes and air system', 'Tires and wheels', 'Steering', 'Fluid leaks', 'Fire extinguisher', 'First aid kit', 'Registration, insurance, inspection decal'];
const PUMPED = /vac|pressure|flush|pump|steam|combo|tank|coil|acid|frac|water|fuel/i;
const parse = (s: unknown): string[] => { try { const a = JSON.parse(String(s || '[]')); return Array.isArray(a) ? a.map(x => String(x).trim()).filter(Boolean) : []; } catch { return []; } };
/** A checklist someone typed: one check per line, 80 letters each, 30 at most, no repeats. */
export const cleanItems = (v: unknown) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split('\n')).map(x => String(x).trim().slice(0, 300)).filter(Boolean))].slice(0, 300);

/** The checks for a unit: its type's own list when there is one, else the standard list, with what the company's trade adds. */
export function itemsFor(t: Tenant, u: { type?: string; type_label?: string; pretrip_items?: string } | null) {
  const own = parse(u?.pretrip_items); if (own.length) return own;
  if (!isOilfield(t.settings)) return PRETRIP;
  const at = PRETRIP.indexOf('Fire extinguisher'), pump = !u || PUMPED.test(`${u.type ?? ''} ${u.type_label ?? ''}`);
  return [...PRETRIP.slice(0, at), ...(pump ? [ENERGY_PRETRIP.pump] : []), ENERGY_PRETRIP.monitor, ...PRETRIP.slice(at)];
}
export const needsPretrip = (u: { pretrip?: string; type_pretrip?: number | null }) => u.pretrip === 'yes' || (u.pretrip !== 'no' && Number(u.type_pretrip ?? 1) !== 0);

export const unitRow = (t: Tenant, idOrNo: string) => t.db.prepare(`SELECT u.*, ut.label type_label, ut.pretrip type_pretrip, ut.pretrip_items FROM units u LEFT JOIN unit_types ut ON ut.code=u.type WHERE u.id=? OR UPPER(REPLACE(u.unit_no,' ',''))=UPPER(REPLACE(?,' ','')) LIMIT 1`).bind(idOrNo, idOrNo).first<any>();

/** The units checked today (a pre-trip on record since midnight, location time), with how each one went. */
export async function checkedToday(t: Tenant, date = localToday(t.company.timezone)) {
  const from = localToUtc(`${date}T00:00`, t.company.timezone);
  const rows = (await t.db.prepare(`SELECT unit_id, passed, at, author FROM inspections WHERE kind='pretrip' AND at >= ? AND at <= ? ORDER BY at`).bind(from, new Date().toISOString()).all<any>()).results;
  return new Map(rows.map(r => [r.unit_id as string, { passed: !!r.passed, at: utcToLocal(r.at, t.company.timezone).slice(11, 16), by: r.author as string }]));
}

/** Everything already known for this unit's pre-trip, so the person only has to do the check itself. */
export async function prefill(t: Tenant, u: any, stop?: { number?: string; customer?: string } | null) {
  const last = await t.db.prepare(`SELECT at, author, passed, items, odometer_km FROM inspections WHERE unit_id=? AND kind IN ('pretrip','posttrip') ORDER BY at DESC LIMIT 1`).bind(u.id).first<any>();
  let failed: string[] = []; try { failed = (JSON.parse(last?.items || '[]') as any[]).filter(x => x && !x.ok).map(x => `${x.item}${x.note ? ` (${x.note})` : ''}`); } catch { /* none */ }
  return {
    driver: t.actor, unit_no: u.unit_no, plate: u.plate || '', type: u.type_label || u.type, when: utcToLocal(new Date().toISOString(), t.company.timezone).slice(0, 16),
    job: stop?.number ? [stop.number, stop.customer].filter(Boolean).join(' · ') : '', last_km: u.odometer_km ?? null,
    last_check: last ? { date: utcToLocal(last.at, t.company.timezone).slice(0, 10), by: last.author, passed: !!last.passed, failed } : null,
  };
}
