// Where people stop on the way in: daily totals, split by where they came from, never a person or a company (Rylee, 2026-12-27).
//   email      a code was sent to an address with no account yet (once a day for an address, however often it is asked again)
//   code       that person typed the right code
//   workspace  their workspace was made
//   first      they added the first thing of their own to it
//   prompt     they asked OSMO their first question and got an answer
//   tool       their first tool or website was ready to try
// Which prompt page somebody came from is counted beside this one, page by page (prompt-counts.ts).
// Off until SIGNUP_COUNTS=on: the privacy page says so first. A count that can't be written never stops what they were doing.
import type { Context, Next } from 'hono';
import type { Env } from './env';

export const STEPS = ['email', 'code', 'workspace', 'first', 'prompt', 'tool'] as const;
export const SOURCES = ['prompts', 'demo', 'other'] as const;
type Step = typeof STEPS[number];
type Source = typeof SOURCES[number];
const from = (v: unknown): Source => v === 'prompts' || v === 'demo' ? v : 'other';
const on = (env: Env) => env.SIGNUP_COUNTS === 'on';
const quiet = async (env: Env, f: () => Promise<unknown>) => { if (on(env)) try { await f(); } catch (e) { console.error('sign-up count', (e as Error)?.message); } };
const add = (env: Env, step: Step, src: Source) => env.DB.prepare('INSERT INTO signup_counts (day,step,src,n) VALUES (?,?,?,1) ON CONFLICT (day,step,src) DO UPDATE SET n=signup_counts.n+1').bind(new Date().toISOString().slice(0, 10), step, src).run();

/** A code went out. Somebody who already has an account is signing in, not up. */
export const countEmail = (env: Env, email: string, askedToday: number, src: unknown) => quiet(env, async () => {
  if (!askedToday && !await env.DB.prepare('SELECT 1 x FROM users WHERE email=?').bind(email).first()) await add(env, 'email', from(src));
});
export const countCode = (env: Env, src: unknown) => quiet(env, () => add(env, 'code', from(src)));
/** They asked for a workspace: where they came from waits under the request, since a card page may come in between. */
export const countAsked = (env: Env, request: string, src: unknown) => quiet(env, () => env.DB.prepare('INSERT INTO signup_waiting (company_id,src,created_at) VALUES (?,?,?) ON CONFLICT (company_id) DO UPDATE SET src=excluded.src').bind(request, from(src), new Date().toISOString()).run());
export const countWorkspace = (env: Env, request: string, company: string) => quiet(env, async () => {
  const r = await env.DB.prepare('UPDATE signup_waiting SET company_id=? WHERE company_id=? RETURNING src').bind(company, request).first<{ src: string }>();
  if (r) await add(env, 'workspace', from(r.src));   // one made by our own staff was never asked for here
  await env.DB.prepare('DELETE FROM signup_waiting WHERE created_at < ?').bind(new Date(Date.now() - 60 * 86_400_000).toISOString()).run();
});
/** Something a new workspace did, the first time it does it. */
export const countOnce = (env: Env, company: string, step: 'first' | 'prompt' | 'tool') => quiet(env, async () => {
  const r = await env.DB.prepare(`UPDATE signup_waiting SET ${step}=1 WHERE company_id=? AND ${step}=0 RETURNING src`).bind(company).first<{ src: string }>(); if (!r) return;
  await add(env, step, from(r.src));
  await env.DB.prepare('DELETE FROM signup_waiting WHERE company_id=? AND first=1 AND prompt=1 AND tool=1').bind(company).run();
});
/** Adding something of theirs, as opposed to a setting or a card on the first page. */
const THEIRS = /^\/api\/ops\/(customers|jobs|quotes|tickets|people|units|invoices\/new|files\/folders|uploads|import\/commit|crm|rentals|records|builder)(\/|$)/;
export async function countFirst(c: Context<any>, next: Next) {
  await next();
  const company = c.get('tenant')?.company?.id;
  if (company && c.req.method === 'POST' && c.res.status < 300 && THEIRS.test(c.req.path)) await countOnce(c.env, company, 'first');
}

/** For our own admin screen: the whole time by source, then day by day. */
export async function signupTotals(env: Env, days = 30) {
  if (!on(env)) return null;
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const rows = (await env.DB.prepare('SELECT day, step, src, n FROM signup_counts WHERE day >= ? ORDER BY day DESC').bind(since).all<{ day: string; step: Step; src: Source; n: number }>()).results;
  const line = (keep: (r: typeof rows[number]) => boolean) => STEPS.map(s => rows.reduce((k, r) => k + (r.step === s && keep(r) ? Number(r.n) : 0), 0));
  return { days, all: line(() => true), sources: SOURCES.map(src => ({ src, n: line(r => r.src === src) })), rows: [...new Set(rows.map(r => r.day))].map(day => ({ day, n: line(r => r.day === day) })) };
}
