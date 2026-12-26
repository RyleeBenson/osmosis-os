// OSS edition self-hosted workspace signup (no Stripe Checkout, no hosted caps).
import { Hono } from 'hono';
import type { Env, User } from './env';
import { currentUser } from './auth';

export const TIMEZONES: [string, string][] = [
  ['America/Edmonton', 'Mountain (Alberta)'], ['America/Vancouver', 'Pacific (BC)'],
  ['America/Regina', 'Saskatchewan'], ['America/Winnipeg', 'Central (Manitoba)'],
  ['America/Toronto', 'Eastern (Ontario, Quebec)'], ['America/Halifax', 'Atlantic'],
  ['America/St_Johns', 'Newfoundland'], ['America/Whitehorse', 'Yukon'],
  ['America/Yellowknife', 'Northwest Territories'], ['UTC', 'UTC'],
];

const isZone = (z: unknown): z is string => { try { return typeof z === 'string' && !!new Intl.DateTimeFormat('en', { timeZone: z }); } catch { return false; } };
const nowIso = () => new Date().toISOString();
const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'workspace';

export async function latestRequest(env: Env, userId: string) {
  return env.DB.prepare("SELECT id, company, timezone, status, created_at, answered_at, checkout_id FROM plan_requests WHERE user_id=? AND plan='team' ORDER BY created_at DESC LIMIT 1").bind(userId).first<any>().catch(() => null);
}

export async function finishPaidSignups(_env: Env) { return 0; }

export async function approveCompanyRequest(env: Env, requestId: string, _by: string, _paid?: any, _free = true) {
  const req = await env.DB.prepare('SELECT * FROM plan_requests WHERE id=?').bind(requestId).first<any>();
  if (!req) throw Object.assign(new Error('Request not found.'), { status: 404 });
  const id = `${slugOf(req.company)}-${crypto.randomUUID().slice(0, 6)}`, schema = `co_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  if (env.provisionSchema) await env.provisionSchema(schema);
  const at = nowIso();
  await env.DB.prepare('INSERT INTO companies (id,name,slug,timezone,db_binding,settings,created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(id, req.company, id, req.timezone || 'UTC', `schema:${schema}`, JSON.stringify({}), at).run();
  await env.DB.prepare('INSERT INTO memberships (user_id,company_id,role,created_at) VALUES (?,?,?,?)').bind(req.user_id, id, 'owner', at).run();
  await env.DB.prepare("INSERT INTO company_ai (company_id,needs_key,provider,key_sealed,key_end,sizes,problem,added_by,added_at,checked_at) VALUES (?,1,'','','','','','',?,?)").bind(id, at, at).run().catch(() => null);
  await env.DB.prepare("UPDATE plan_requests SET status='granted', answered_at=? WHERE id=?").bind(at, requestId).run();
  return { company: { id, name: req.company } };
}

export const signup = new Hono<{ Bindings: Env; Variables: any }>();
signup.post('/request', async c => {
  const u = await currentUser(c) as User | null;
  if (!u) return c.json({ error: 'Sign in first.' }, 401);
  const b = await c.req.json<any>().catch(() => ({}));
  const company = String(b.company ?? '').trim().slice(0, 80);
  if (company.length < 2) return c.json({ error: 'Enter your company name.' }, 400);
  const timezone = isZone(b.timezone) ? b.timezone : 'UTC';
  const id = crypto.randomUUID(), at = nowIso();
  await c.env.DB.prepare('INSERT INTO plan_requests (id,user_id,plan,name,company,phone,message,timezone,terms,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(id, u.id, 'team', String(u.name || ''), company, '', '', timezone, `oss ${at}`, at).run();
  const out = await approveCompanyRequest(c.env, id, 'self-host', undefined, true);
  return c.json({ ok: true, company: out.company });
});
