// Which company a request is about, and who the person is in it. What each role may do is CAN in ops/tenant.ts.
import type { Env, User } from './env';
import { isGuest } from './guest';

export interface Access {
  user: User;
  companyId: string | null;    // the company this request is for (x-company, or the first one they can work in)
  role: string | null;         // their role in it
  lost: boolean;               // it named a company this person can't open: nothing of another one is used instead
}

/** Which of a person's companies to open when none is asked for. Same rule as the Ops app (tenantMiddleware): a
 *  company where they can work beats an unlinked customer sign-in, and the public demo is the last resort. Without
 *  this, someone whose oldest membership is a stray demo customer sign-in lands in the demo instead of their company. */
export function pickMembership<T extends { id: string; role: string; customer_id?: string | null; settings?: string | null }>(rows: T[], want?: string): T | undefined {
  if (want) return rows.find(r => r.id === want);   // asked for by name: that one or none, never another (2026-12-23)
  const usable = (r: T) => r.role !== 'customer' || !!r.customer_id;
  const demoCo = (r: T) => { try { return !!JSON.parse(r.settings || '{}').presentation; } catch { return false; } };
  const stray = (r: T) => r.role === 'customer' && !r.customer_id && demoCo(r);
  return rows.find(r => usable(r) && !demoCo(r)) ?? rows.find(usable) ?? rows.find(r => !stray(r));
}

/** What someone sees when the company a request names is not theirs, or not theirs any more. */
export const LOST = { error: 'You no longer have access to this company.', lostCompany: true };

export async function access(env: Env, user: User, company = ''): Promise<Access> {
  const guest = isGuest(user);
  const mems = (await env.DB.prepare(`SELECT m.role, m.customer_id, co.id, co.settings FROM memberships m JOIN companies co ON co.id=m.company_id WHERE m.user_id=? ORDER BY m.created_at`).bind(user.id).all<any>()).results
    .filter((r: any) => { try { return !JSON.parse(r.settings || '{}').closed; } catch { return true; } });   // deleted by its owner (tenant.ts isClosed)
  // A demo guest has one company, and may carry the choice of whoever used this browser before.
  const m = pickMembership(mems, guest ? '' : company) ?? null;
  return { user, companyId: m?.id ?? null, role: m?.role ?? null, lost: !guest && !!company && !m && mems.length > 0 };
}

/** Service Road's own account (users.role='owner'). Never a guest, a public account or a test login; a test login
 *  counts only on a local copy, so QA can reach the staff screens there (audit 2026-12-11, section 2). */
export function isPlatformOwner(user: { role?: string; kind?: string; is_test?: number | boolean; id?: string } | null | undefined, env: { APP_URL?: string }) {
  if (!user || user.role !== 'owner' || user.kind === 'public' || String(user.id ?? '').startsWith('guest-')) return false;
  return !user.is_test || String(env.APP_URL ?? '').startsWith('http://localhost');
}
