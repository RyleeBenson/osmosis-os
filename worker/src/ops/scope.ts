// Staff read scope (audit 2026-12-11, section 2). Field staff and supervisors work as one person: they open their own
// jobs, their own record, the vehicles and the map. They don't read other teams' jobs, other people's phone numbers,
// the price book or money. Enforced here on the server, before the route runs, for every path that names a job.
import { moneyWords } from './currency';
import type { Context, Next } from 'hono';
import { can, isCrew, type Tenant } from './tenant';

const deny = (c: Context, msg = 'Only jobs you are on.') => c.json({ error: msg }, 403);

/** Is this team member on a booking for the job (by id or number)? */
export async function onJob(t: Tenant, job: string) {
  if (!t.personId) return false;
  return !!(await t.db.prepare('SELECT 1 FROM crew cr JOIN bookings b ON b.id=cr.booking_id JOIN jobs j ON j.id=b.job_id WHERE cr.person_id=? AND (j.id=? OR j.number=?) LIMIT 1').bind(t.personId, job, job).first());
}

/** Middleware on /api/ops: refuse a team read of a job, report, photo set or timeline that isn't theirs. */
export async function crewScope(c: Context<any>, next: Next) {
  const t = c.get('tenant') as Tenant | undefined;
  if (!t || !isCrew(t.role)) return next();
  const path = c.req.path.replace(/^\/api\/ops/, '');
  let m: RegExpMatchArray | null;
  if ((m = path.match(/^\/jobs\/([^/]+)(\/|$)/)) && !(await onJob(t, decodeURIComponent(m[1])))) return deny(c);
  if ((m = path.match(/^\/field\/jobs\/([^/]+)(\/|$)/)) && !(await onJob(t, decodeURIComponent(m[1])))) return deny(c);
  if (path === '/field/photos' && c.req.method === 'GET' && !(await onJob(t, c.req.query('job_id') ?? ''))) return deny(c);
  if ((m = path.match(/^\/field\/reports\/([^/]+)(\/|$)/))) {
    const r = await t.db.prepare('SELECT job_id FROM job_reports WHERE id=?').bind(decodeURIComponent(m[1])).first<{ job_id: string }>();
    if (r && !(await onJob(t, r.job_id))) return deny(c);
  }
  if ((m = path.match(/^\/timeline\/([^/]+)\/([^/]+)$/))) {
    const [entity, id] = [m[1], decodeURIComponent(m[2])];
    const ok = entity === 'job' ? await onJob(t, id) : entity === 'person' ? id === t.personId : entity === 'unit';
    if (!ok) return deny(c, 'Not available for field staff.');
  }
  if (/^\/prices(\/|$)/.test(path)) return deny(c, 'The price book is for the office.');
  return next();
}

// ---- trimming what a route returns ----

/** A person as another team member may see them: who and where, not how to reach them or their records. */
const CONTACT = ['phone', 'email', 'notes', 'licence_class', 'licence_expiry', 'air_brake', 'pay_type', 'pay_rate', 'rate', 'wage'];
export function personFor(t: Tenant, p: any) {
  if (!isCrew(t.role) || !p || p.id === t.personId) return p;
  const out = { ...p }; for (const k of CONTACT) if (k in out) out[k] = null; return out;
}

/** Timeline money: invoice, quote, payroll and cost lines go, and dollar figures elsewhere read "(amount hidden)",
 *  for every role without billing (schedulers, sales, teams). Owners and office see them as before. */
const MONEY_KINDS = new Set(['invoice', 'quote', 'payroll', 'cost', 'billing', 'spend']);
export const hideMoney = (text: string) => String(text ?? '').replace(moneyWords(), '(amount hidden)');
export function timelineFor<T extends { kind?: string; title?: string; body?: string }>(t: Tenant, rows: T[]): T[] {
  if (can(t.role, 'billing')) return rows;
  return rows.filter(r => !MONEY_KINDS.has(String(r.kind))).map(r => ({ ...r, title: String(r.title ?? '').replace(moneyWords(), '(amount hidden)'), body: r.body == null ? r.body : String(r.body).replace(moneyWords(), '(amount hidden)') }));
}
