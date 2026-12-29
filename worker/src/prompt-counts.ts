// How the prompt pages at serviceroad.ca/prompts/ do inside the product: totals by day and by page, never a person or a company
// (Rylee, 2026-12-26). prompt_from remembers which page a workspace came from, so its first run and first build count once.
// A count that can't be written is logged and forgotten: it never stops what the person was doing.
import type { Env } from './env';

export type PromptEvent = 'signup_from_prompt' | 'first_prompt_run' | 'first_tool_or_site_built' | 'prompt_saved_or_shared';
/** The page's name in its address, or '' for anything else a link might carry. */
export const slugOf = (v: unknown) => { const s = String(v ?? '').trim(); return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s) && s.length <= 80 ? s : ''; };
const quiet = async (what: string, f: () => Promise<unknown>) => { try { await f(); } catch (e) { console.error('prompt count', what, (e as Error)?.message); } };

const add = (env: Env, event: PromptEvent, slug: string, detail = '') => env.DB.prepare('INSERT INTO prompt_counts (day,event,slug,detail,n) VALUES (?,?,?,?,1) ON CONFLICT (day,event,slug,detail) DO UPDATE SET n=prompt_counts.n+1').bind(new Date().toISOString().slice(0, 10), event, slug, detail).run();
export const countPrompt = (env: Env, event: PromptEvent, slug = '', detail = '') => quiet(event, () => add(env, event, slug, detail));

/** A sign-up that started on a prompt page: kept under the request until its workspace is made. Ones never finished go after 60 days. */
export const signupCameFrom = (env: Env, request: string, slug: unknown) => { const s = slugOf(slug); return s ? quiet('sign-up', async () => {
  const at = new Date();
  await env.DB.prepare('INSERT INTO prompt_from (company_id,slug,created_at) VALUES (?,?,?) ON CONFLICT (company_id) DO UPDATE SET slug=excluded.slug').bind(request, s, at.toISOString()).run();
  await env.DB.prepare('DELETE FROM prompt_from WHERE created_at < ? AND NOT EXISTS (SELECT 1 FROM companies c WHERE c.id=prompt_from.company_id)').bind(new Date(at.getTime() - 60 * 86_400_000).toISOString()).run();
}) : Promise.resolve(); };
/** Its workspace is made. */
export const signedUpFrom = (env: Env, request: string, company: string) => quiet('sign-up', async () => {
  const r = await env.DB.prepare('UPDATE prompt_from SET company_id=? WHERE company_id=? RETURNING slug').bind(company, request).first<{ slug: string }>(); if (r) await add(env, 'signup_from_prompt', r.slug);
});
/** A prompt from a page was sent and answered. The first one a workspace runs counts, whether it signed up from a page or not. */
export const ranPrompt = (env: Env, company: string, slug: unknown) => { const s = slugOf(slug); return s ? quiet('run', async () => {
  const r = await env.DB.prepare('INSERT INTO prompt_from (company_id,slug,ran,created_at) VALUES (?,?,1,?) ON CONFLICT (company_id) DO UPDATE SET ran=1 WHERE prompt_from.ran=0 RETURNING company_id').bind(company, s, new Date().toISOString()).first();
  if (r) await add(env, 'first_prompt_run', s);
}) : Promise.resolve(); };
/** A tool or a website is ready to try. Counts the first one, for a workspace that came from a page or ran one. */
export const builtFirst = (env: Env, company: string) => quiet('build', async () => {
  const r = await env.DB.prepare('UPDATE prompt_from SET built=1 WHERE company_id=? AND built=0 RETURNING slug').bind(company).first<{ slug: string }>(); if (r) await add(env, 'first_tool_or_site_built', r.slug);
});
/** For our own admin screen. */
export async function promptTotals(env: Env, days = 30) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  return { days, rows: (await env.DB.prepare('SELECT event, slug, detail, SUM(n) AS n FROM prompt_counts WHERE day >= ? GROUP BY event, slug, detail ORDER BY event, n DESC, slug').bind(since).all<any>()).results.map(r => ({ ...r, n: Number(r.n) })) };
}
