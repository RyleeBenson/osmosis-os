// What building websites and tools cost us, company by company, looked at once a day (Rylee, 2026-12-26: a free trial running up a bill
// is fine, "we'll monitor it"). It only tells Service Road: nothing is stopped, and no customer is ever written to. Money a company
// paid on its own AI key is not ours and is left out (spend.ts settle keeps it at 0 Canadian).
import type { Env } from '../../env';
import { companyDb } from '../../db/companies';
import { esc, sendEmail, shell } from '../../email';
import { DAY_CAD, jumped } from './jump';

const DAY = 86_400_000, DAYS = 8;
export interface Spent { id: string; name: string; /** Canadian dollars for each of the last 8 days, the newest first. */ days: number[]; sites: number; tools: number; usual: number; jump: boolean }
const money = (n: number) => `CA$${n.toFixed(2)}`;

export async function buildingCosts(env: Env, now = Date.now()): Promise<{ all: Spent[]; missed: string[] }> {
  const all: Spent[] = [], missed: string[] = [], from = new Date(now - DAYS * DAY).toISOString(), seen = new Set<string>();
  for (const co of (await env.DB.prepare('SELECT id, name, db_binding FROM companies ORDER BY name').all<{ id: string; name: string; db_binding: string }>()).results) try {
    if (seen.has(co.db_binding)) continue; seen.add(co.db_binding);
    const db = companyDb(env, co.db_binding); if (!db) { missed.push(co.id); continue; }
    const rows = (await db.prepare(`SELECT c.created_at, c.cad, CASE WHEN b.plan LIKE '%"site":true%' THEN 1 ELSE 0 END AS site
      FROM builder_costs c LEFT JOIN builder_builds b ON b.id=c.build_id WHERE c.created_at>=? AND c.cad>0`).bind(from).all<any>()).results;
    if (!rows.length) continue;
    const days = Array<number>(DAYS).fill(0); let sites = 0, tools = 0;
    for (const r of rows) {
      const cad = Number(r.cad) / 1e6, i = Math.min(DAYS - 1, Math.max(0, Math.floor((now - Date.parse(r.created_at)) / DAY)));
      days[i] += cad; if (i === 0) { if (Number(r.site)) sites += cad; else tools += cad; }
    }
    all.push({ id: co.id, name: co.name, days, sites, tools, ...jumped(days) });
  } catch (e) { missed.push(co.id); console.error(JSON.stringify({ level: 'ERROR', message: 'building costs could not be read', company: co.id, error: String((e as Error)?.message ?? e).slice(0, 200) })); }
  return { all: all.sort((a, b) => b.days[0] - a.days[0]), missed };
}

/** Once a day. The totals always go to the log. An email goes to Service Road only when a company, or everybody together, jumped, or a
 *  company could not be read, because a check that quietly misses one is worse than none. */
export async function watchBuilding(env: Env, now = Date.now()) {
  const { all, missed } = await buildingCosts(env, now), total = Array.from({ length: DAYS }, (_, i) => all.reduce((a, x) => a + x.days[i], 0));
  const whole = jumped(total, DAY_CAD * 2), up = all.filter(x => x.jump), two = (n: number) => Number(n.toFixed(2)), jumps = up.length + Number(whole.jump);
  console.log(`BUILD_COSTS ${JSON.stringify({ day: two(total[0]), usual: two(whole.usual), jump: whole.jump, companies: all.map(x => ({ id: x.id, day: two(x.days[0]), sites: two(x.sites), tools: two(x.tools), usual: two(x.usual), week: two(x.days.slice(0, 7).reduce((a, b) => a + b, 0)), jump: x.jump })), missed })}`);
  if (!jumps && !missed.length) return { total: total[0], jumps, missed: 0, sent: false };
  const line = (x: Spent) => `${x.name}: ${money(x.days[0])} in the last day (websites ${money(x.sites)}, tools ${money(x.tools)}). A usual day is ${money(x.usual)}.`;
  const lines = [
    ...up.map(line),
    ...(whole.jump ? [`Every company together: ${money(total[0])} in the last day. A usual day is ${money(whole.usual)}.`, ...all.filter(x => !x.jump && x.days[0] > 0).slice(0, 5).map(line)] : []),
    ...(missed.length ? [`Not read this time, so not counted: ${missed.join(', ')}.`] : []),
  ];
  const to = String(env.ADMIN_CONTACT ?? '').replace(/^mailto:/, '');
  if (!to || !String(env.APP_URL ?? '').startsWith('https://')) return { total: total[0], jumps, missed: missed.length, sent: false, lines };
  const about = 'Nothing was stopped, and no customer was told. This is what building websites and tools cost Service Road.';
  await sendEmail(env, [to], jumps ? `Building costs jumped: ${money(total[0])} in the last day` : 'Building costs: a company could not be read',
    shell('Building costs', `<ul>${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul><p>${about}</p>`), `${lines.join('\n')}\n\n${about}`);
  return { total: total[0], jumps, missed: missed.length, sent: true, lines };
}
