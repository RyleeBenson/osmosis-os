// The platform's own audit trail: sign-in codes, sign-ins and sign-outs, membership and
// company changes. It lives in the control-plane database next to users and sessions, chained and append-only by
// migration 0056 (platform_audit_chain, platform_audit_guard). Email addresses are kept as a short hash, never in clear.
import type { Env } from './env';
import { sha256 } from './auth';

export type PlatformEvent =
  | 'code.requested' | 'code.refused' | 'code.wrong' | 'code.locked'
  | 'password.set' | 'password.refused' | 'password.wrong' | 'password.paused'
  | 'signin' | 'signout' | 'signout.everywhere'
  | 'invite.sent' | 'invite.cancelled' | 'invite.joined' | 'membership.added' | 'membership.changed' | 'membership.removed'
  | 'ai_seats.changed' | 'billing.status' | 'billing.changed' | 'builder.agreed' | 'builder.billed' | 'phone.connected' | 'phone.disconnected'
  | 'ai_key.added' | 'ai_key.replaced' | 'ai_key.removed'
  | 'own_ai.connected' | 'own_ai.changed' | 'own_ai.ended' | 'own_ai.replayed'
  | 'company.created' | 'company.left' | 'company.leaving' | 'company.leaving.cleared';

export const emailKey = async (email: string) => 'email:' + (await sha256(email.trim().toLowerCase())).slice(0, 16);

/** Never throws: a failed audit write must not undo the sign-in it describes. It is retried once, then logged loudly. */
export async function platformAudit(env: Env, event: PlatformEvent, p: { actor?: string; subject?: string; detail?: string; ip?: string } = {}) {
  const row = [new Date().toISOString(), event, p.actor ?? '', p.subject ?? '', (p.detail ?? '').slice(0, 500), p.ip ?? ''];
  for (let i = 0; i < 2; i++) {
    try { await env.DB.prepare('INSERT INTO platform_audit (at, event, actor_id, subject, detail, ip) VALUES (?,?,?,?,?,?)').bind(...row).run(); return; }
    catch (e) { if (i === 1) console.error('PLATFORM_AUDIT_WRITE_FAILED', JSON.stringify({ row, error: String((e as Error)?.message ?? e) })); }
  }
}
