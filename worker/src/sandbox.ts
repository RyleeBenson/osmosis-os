// "Try the setup assistant" on the demo (2026-12-08): a visitor gets a throwaway company of their own, owned by a
// throwaway guest owner, and the setup assistant opens in it. Unlike the read-only demo, the visitor can add
// records here, so the guard below keeps everything inside the workspace:
// - nothing leaves it: no email, no texts, no mailbox or card connections, no teammates added by email;
// - each run has a small AI budget (wizard.ts checkBudget), and the other AI features share the demo's per-network cap;
// - starts are capped per network and across the whole app per day;
// - the company, its schema, its files and the guest owner are removed a day after it was made (wipeSandboxes, run by
//   the 15-minute job).
import { ZONE_DEFAULT, zoneOf } from './zones';
import type { Context } from 'hono';
import { setCookie } from 'hono/cookie';
import type { Env, User } from './env';
import { sha256, currentUser } from './auth';
import { ipOf, isClientHost, DEMO_TRY_URL } from './guest';
import { hasRoom } from './limits';
import { removeCompanyNow } from './ops/leave';
import { sandboxScope, SANDBOX_NO_SEND, isSandbox, SANDBOX_USD, SANDBOX_TURNS } from './sandbox-scope';
export { SANDBOX_NO_SEND, isSandbox, SANDBOX_USD, SANDBOX_TURNS };

type Ctx = Context<{ Bindings: Env; Variables: any }>;

export const SANDBOX_HOURS = 24;
const PER_NETWORK_DAY = 5;
const dailyCap = (env: Env) => Number((env as any).SANDBOX_DAILY ?? 50) || 50; // 30 until 2026-12-14, raised to 50


export const isSandboxUser = (u?: Pick<User, 'id'> | null) => !!u && u.id.startsWith('sbx-');


// Routes that reach outside the workspace: connections, adding people by email, texting, phone lines, anything whose
// purpose is to send. Reads (GET) stay open so every screen (Settings lists connections and members) still works.
const BLOCK_WRITE = [
  /^\/api\/ops\/connect(\/|$)/, /^\/api\/ops\/(outside|computers)(\/|$)/, /^\/api\/ops\/payments\/(connect|invoices\/[^/]+\/link)$/, /^\/api\/ops\/(members|test-accounts)(\/|$)/, /^\/api\/signup(\/|$)/,
  /^\/api\/ops\/(sms|phone|calls)(\/|$)/, /^\/api\/ops\/quotes\/[^/]+\/send$/, /^\/api\/ops\/tickets\/[^/]+\/submit$/,
  /^\/api\/ops\/crm\/report\/email$/, /^\/api\/ops\/loadout\/booking\/[^/]+\/(offer|accept)$/, /^\/api\/ops\/reports\/(schedules|runs)(\/|$)/,
  /^\/api\/notify(\/|$)/, /^\/api\/ops\/custom\/(requests|views\/[^/]+\/support)$/, /^\/api\/ops\/tools\/[^/]+\/ask$/, /^\/api\/dispatch$/, /^\/api\/reports\/[^/]+\/send$/, /^\/api\/brief\/email/,
];
const AI = [/^\/api\/ask$/, /^\/api\/ops\/suggest$/, /^\/api\/ops\/home\/brief$/, /^\/api\/ops\/custom\/(ask|draft\/category|draft\/view)$/, /^\/api\/ops\/ads\/draft$/];

/** Middleware, after the user is known. */
export async function sandboxGuard(c: Ctx, next: () => Promise<void>) {
  const u = c.get('user') as User | undefined;
  if (!isSandboxUser(u)) return next();
  const path = c.req.path, write = !['GET', 'HEAD'].includes(c.req.method);
  if (write && BLOCK_WRITE.some(re => re.test(path))) return c.json({ error: SANDBOX_NO_SEND, sandbox: true }, 403);
  if (AI.some(re => re.test(path)) && !await hasRoom(c.env, `ai:${ipOf(c)}`, 20, 3600_000))
    return c.json({ error: 'The demo has answered a lot of questions from your network this hour. Try again later, or book a walkthrough and ask us directly.' }, 429);
  return sandboxScope.run({ sandbox: true }, next);
}

const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map(x => x.toString(16).padStart(2, '0')).join('');

/** POST /api/try/sandbox { company? }: make a practice company with a guest owner, sign the visitor in, open /setup. */
export async function startSandbox(c: Ctx) {
  const env = c.env;
  if (isClientHost(c)) return c.json({ error: `The demo is at ${DEMO_TRY_URL}` }, 404);
  if (!env.provisionSchema) return c.json({ error: 'The practice workspace isn’t available here.' }, 404);
  const b = await c.req.json<{ company?: string; zone?: string }>().catch(() => ({} as { company?: string; zone?: string }));
  const name = String(b.company ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'My company';
  // Service Road's own test runs start signed in as a test login (is_test, made only by Service Road). Their practice
  // workspaces are named sandbox-qa-* and count against neither cap, so a QA run never takes a visitor's place.
  const tester = await currentUser(c).catch(() => null);
  const qa = !!tester && Number(tester.is_test) === 1 && !isSandboxUser(tester);
  const since = new Date(Date.now() - 86400_000).toISOString();
  const made = qa ? 0 : Number((await env.DB.prepare(`SELECT COUNT(*) AS n FROM companies WHERE id LIKE 'sandbox-%' AND id NOT LIKE 'sandbox-qa-%' AND created_at > ?`).bind(since).first<any>())?.n ?? 0);
  if (made >= dailyCap(env)) return c.json({ error: 'Every practice workspace for today is taken. Look around the demo, or book a walkthrough and we’ll set it up with you.' }, 429);
  // Per network last, so a refused start above doesn't use up one of the visitor's three.
  if (!qa && !await hasRoom(c.env, `sandbox:${ipOf(c)}`, PER_NETWORK_DAY, 86400_000)) return c.json({ error: 'You’ve started five practice workspaces from this network today. Try again tomorrow, or book a walkthrough.' }, 429);

  const key = hex(5), userId = `sbx-${key}`, companyId = `sandbox-${qa ? 'qa-' : ''}${key}`, schema = `co_${hex(6)}`, at = new Date().toISOString();
  const until = new Date(Date.now() + SANDBOX_HOURS * 3600_000).toISOString();
  const settings = JSON.stringify({ teamLock: true, menu: { on: [], hidden: [], order: [] }, wizard: 'new', sandbox: true, sandboxUntil: until });
  await env.provisionSchema(schema);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (id,email,name,company,phone,role,created_at,is_test) VALUES (?,?,?,?,?,?,?,0)')
      .bind(userId, `${userId}@sandbox.serviceroad.invalid`, 'Guest owner', name, '', 'sales', at),
    env.DB.prepare('INSERT INTO companies (id,name,db_binding,timezone,settings,created_at,slug) VALUES (?,?,?,?,?,?,?)')
      .bind(companyId, name, `schema:${schema}`, zoneOf(b.zone) || ZONE_DEFAULT, settings, at, companyId),
    env.DB.prepare('INSERT INTO memberships (user_id,company_id,role,created_at) VALUES (?,?,?,?)').bind(userId, companyId, 'owner', at),
  ]);
  const token = hex(32);
  await env.DB.prepare('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)').bind(await sha256(token), userId, Date.parse(until)).run();
  setCookie(c, 'sh_session', token, { httpOnly: true, secure: (env as any).APP_URL?.startsWith('https') ?? true, sameSite: 'Lax', path: '/', maxAge: SANDBOX_HOURS * 3600 });
  console.info('sandbox started', companyId, qa ? `(QA run by ${tester!.id})` : '');
  return c.json({ ok: true, until });
}

/** The 15-minute job: remove practice workspaces past their day, with their guest owner, files and schema. */
export async function wipeSandboxes(env: Env, now = Date.now()) {
  const rows = (await env.DB.prepare(`SELECT id, settings FROM companies WHERE id LIKE 'sandbox-%'`).all<any>()).results;
  const removed: string[] = [], failed: string[] = [];
  for (const r of rows) {
    let s: any = {}; try { s = JSON.parse(r.settings || '{}'); } catch { /* treat as expired below */ }
    if (s.sandbox !== true || !String(r.id).startsWith('sandbox-')) continue;
    const until = Date.parse(s.sandboxUntil ?? '');
    if (Number.isFinite(until) && until > now) continue;
    try { await removeCompanyNow(env, r.id, 'practice workspace expired', { receipt: false }); removed.push(r.id); }
    catch (e) { failed.push(`${r.id}: ${(e as Error).message}`); }
  }
  // Guest owners whose company is gone (a removal that stopped part way, or an older run).
  const orphans = (await env.DB.prepare(`SELECT u.id FROM users u WHERE u.id LIKE 'sbx-%' AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id=u.id)`).all<any>()).results;
  for (const o of orphans) {
    await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(o.id).run();
    await env.DB.prepare('DELETE FROM users WHERE id=?').bind(o.id).run();
  }
  if (removed.length || orphans.length) console.info('sandboxes wiped', JSON.stringify({ removed, orphans: orphans.length }));
  if (failed.length) throw new Error(`sandbox wipe: ${failed.join('; ')}`);
  return { removed, orphans: orphans.length };
}
