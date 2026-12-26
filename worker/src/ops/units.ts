// Unit status: the one place a vehicle's status changes. Every move writes a history row (who, when, why, from and to),
// so the timeline can be replayed and nothing is deleted. Repairs are records that stay after they close.
// Vehicle down, end to end (docs/history/TRUCK-DOWN-PLAN.md):
//   breakdown report -> pending (being looked at) -> a person decides: repair on site | our shop | outside shop |
//   park it out of service | keep working with a restriction -> return to service after a passed inspection.
import type { Tenant } from './tenant';

export const UNIT_STATUSES = ['active', 'pending', 'repair_on_site', 'in_shop', 'out_of_service', 'retired'] as const;
/** Statuses that take a vehicle out of the bookable pool and flag the jobs booked on it. */
export const DOWN_STATUS = ['pending', 'repair_on_site', 'in_shop', 'out_of_service'];
export const STATUS_WORDS: Record<string, string> = {
  active: 'back in service', pending: 'reported broken, being looked at', repair_on_site: 'being repaired on site',
  in_shop: 'into the shop', out_of_service: 'out of service', retired: 'retired',
};
export const REPAIR_ROUTES = ['on_site', 'our_shop', 'outside_shop', 'parked', 'keep_working'] as const;
export type RepairRoute = typeof REPAIR_ROUTES[number];
const ROUTE_STATUS: Record<RepairRoute, string> = { on_site: 'repair_on_site', our_shop: 'in_shop', outside_shop: 'in_shop', parked: 'out_of_service', keep_working: 'active' };
export const ROUTE_WORDS: Record<RepairRoute, string> = { on_site: 'repair on site', our_shop: 'our shop', outside_shop: 'outside shop', parked: 'parked out of service', keep_working: 'keep working with a restriction' };

const nowIso = () => new Date().toISOString();
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;

/**
 * Move a unit to a status and record it. Returns the status it came from. Moving to the status it already has with
 * the same note is a no-op (safe to retry).
 */
export async function moveUnit(t: Tenant, u: { id: string; status: string; status_note?: string | null }, to: string, o: { note?: string; reason?: string; source: string; repairId?: string | null }) {
  if (!(UNIT_STATUSES as readonly string[]).includes(to)) throw Object.assign(new Error(`Unknown status: ${to}`), { status: 400 });
  const note = o.note ?? '';
  if (u.status === to && (u.status_note ?? '') === note) return u.status;
  const at = nowIso();
  await t.db.batch([
    t.db.prepare('UPDATE units SET status=?, status_note=?, updated_at=? WHERE id=?').bind(to, note, at, u.id),
    t.db.prepare('INSERT INTO unit_status_history (id,unit_id,at,from_status,to_status,reason,source,repair_id,actor,person_id) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(nid('us'), u.id, at, u.status, to, (o.reason ?? note).slice(0, 500), o.source, o.repairId ?? null, t.actor, t.personId),
  ]);
  return u.status;
}

export async function openRepair(t: Tenant, unitId: string) {
  return t.db.prepare(`SELECT * FROM repairs WHERE unit_id=? AND status='open' ORDER BY opened_at DESC LIMIT 1`).bind(unitId).first<any>();
}

/**
 * A person decides what happens to a broken vehicle. Opens a repair record (or re-routes the open one: an on-site fix
 * that fails goes to the shop on the same record) and moves the status. Returns the repair id and new status.
 */
export async function decideRepair(t: Tenant, u: any, b: { route: RepairRoute; note: string; shop_name?: string; po?: string; expected_back?: string }) {
  const to = ROUTE_STATUS[b.route];
  const cur = await openRepair(t, u.id);
  let repairId: string;
  if (cur) {
    repairId = cur.id;
    await t.db.prepare('UPDATE repairs SET route=?, reason=?, shop_name=?, po=?, expected_back=? WHERE id=?')
      .bind(b.route, b.note || cur.reason, b.shop_name ?? '', b.po ?? '', b.expected_back || null, cur.id).run();
  } else {
    repairId = nid('rp');
    await t.db.prepare('INSERT INTO repairs (id,unit_id,route,reason,shop_name,po,expected_back,status,opened_at,opened_by) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(repairId, u.id, b.route, b.note || (u.status_note ?? ''), b.shop_name ?? '', b.po ?? '', b.expected_back || null, 'open', nowIso(), t.actor).run();
  }
  const where = b.route === 'outside_shop' && b.shop_name ? ` (${b.shop_name})` : '';
  const note = b.route === 'keep_working' ? `Restriction: ${b.note}` : `${ROUTE_WORDS[b.route][0].toUpperCase()}${ROUTE_WORDS[b.route].slice(1)}${where}${b.note ? `: ${b.note}` : ''}`;
  await moveUnit(t, u, to, { note: note.slice(0, 300), reason: `Decision: ${ROUTE_WORDS[b.route]}${where}. ${b.note}`.trim(), source: 'decision', repairId });
  return { repairId, status: to };
}

/** The passed inspection that clears a vehicle to go back in service: one done after the vehicle went down. */
export async function clearingInspection(t: Tenant, unitId: string, since: string) {
  return t.db.prepare(`SELECT id, at, author FROM inspections WHERE unit_id=? AND passed=1 AND kind IN ('pretrip','posttrip') AND at>=? ORDER BY at DESC LIMIT 1`).bind(unitId, since).first<any>();
}

/** When the vehicle last left active service (start of the current down spell). */
export async function downSince(t: Tenant, unitId: string) {
  const r = await t.db.prepare(`SELECT at FROM unit_status_history WHERE unit_id=? AND from_status='active' ORDER BY at DESC LIMIT 1`).bind(unitId).first<any>();
  return r?.at ?? '';
}

export async function unitHistory(t: Tenant, unitId: string) {
  return (await t.db.prepare('SELECT id, at, from_status, to_status, reason, source, actor FROM unit_status_history WHERE unit_id=? ORDER BY at DESC LIMIT 40').bind(unitId).all<any>()).results;
}
