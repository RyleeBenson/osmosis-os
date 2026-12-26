// Project controls across the company (private SSI demo 2026-12-08): every project's contract, budget as awarded and
// now, spent, committed, forecast at completion, margin, earned and billed, by division. The numbers are projects.ts
// money() for each project, so the portfolio and the project page always agree. Owner, office and managers
// (a manager sees their own division).
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need, divisionScope, type Tenant } from './tenant';
import { localToday } from './sample';
import { money } from './projects';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const controls = new Hono<Ctx>();
const r0 = (n: number) => Math.round(n);

export async function portfolio(t: Tenant, opts: { division?: string; status?: string } = {}) {
  const today = localToday(t.company.timezone); const scope = await divisionScope(t);
  const division = scope ?? (opts.division || null);
  const where: string[] = []; const args: unknown[] = [];
  if (division) { where.push('p.division_id=?'); args.push(division); }
  if (opts.status === 'open') where.push("p.status<>'closed'");
  const rows = (await t.db.prepare(`SELECT p.*, c.name customer, d.code division_code, d.name division_name FROM projects p JOIN customers c ON c.id=p.customer_id LEFT JOIN divisions d ON d.id=p.division_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, p.start_date`).bind(...args).all<any>()).results;
  const out: any[] = [];
  for (const p of rows) {
    const m = await money(t, p, today);
    const flags: string[] = [];
    if (m.margin_forecast != null && m.margin_baseline != null && m.margin_forecast < m.margin_baseline - 2) flags.push(`Margin heading for ${m.margin_forecast}% against ${m.margin_baseline}% at award`);
    const overCats = m.categories.filter(c => c.over > 1000 && c.current > 0);
    if (overCats.length) flags.push(`Over budget: ${overCats.map(c => `${c.category} $${r0(c.over).toLocaleString('en-CA')}`).join(', ')}`);
    if (m.changes.pending) flags.push(`${m.changes.pending} change order${m.changes.pending === 1 ? '' : 's'} waiting`);
    if (m.purchasing.unbilled > 0.5) flags.push(`$${r0(m.purchasing.unbilled).toLocaleString('en-CA')} billable purchases not on a master work order`);
    if (m.earned - m.billed > 25000) flags.push(`$${r0(m.earned - m.billed).toLocaleString('en-CA')} earned and not billed yet`);
    for (const f of m.purchasing.flags.filter(f => /off-rent/.test(f.text))) flags.push(`${f.po} ${f.text}`);
    out.push({
      id: p.id, number: p.number, name: p.name, customer: p.customer, status: p.status, kind: p.kind, start_date: p.start_date, end_date: p.end_date,
      division_id: p.division_id, division: p.division_code ?? '', contract: m.contract_value, baseline: r0(m.total.baseline), current: r0(m.total.current),
      spent: r0(m.total.spent), committed: r0(m.total.committed), forecast: r0(m.total.forecast), margin_baseline: m.margin_baseline, margin_forecast: m.margin_forecast,
      earned: m.earned, billed: m.billed, progress: m.progress, days: m.days, changes: m.changes, flags,
    });
  }
  const sum = (k: string) => r0(out.reduce((n, x) => n + (Number(x[k]) || 0), 0));
  const contract = sum('contract'), forecast = sum('forecast');
  const divisions = (await t.db.prepare('SELECT id, code, name, cost_centre FROM divisions WHERE active=1 ORDER BY code').all<any>()).results;
  return {
    today, division, scoped: !!scope, divisions: scope ? divisions.filter((d: any) => d.id === scope) : divisions, projects: out,
    totals: { contract, baseline: sum('baseline'), current: sum('current'), spent: sum('spent'), committed: sum('committed'), forecast, earned: sum('earned'), billed: sum('billed'), margin_forecast: contract > 0 ? Math.round((contract - forecast) / contract * 1000) / 10 : null },
    method: 'Per project: spent from work orders, timesheets, vehicle and supplier costs and purchase orders; committed is approved purchase orders not spent; forecast at completion is spent plus the larger of committed and the current budget share for the days left. Margin is contract value less forecast cost.',
  };
}

controls.get('/', async c => {
  const t = need(c, 'controls');
  const r = await portfolio(t, { division: c.req.query('division') || undefined, status: c.req.query('status') || undefined });
  if (c.req.query('format') === 'csv') {
    const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const head = ['Project', 'Name', 'Customer', 'Division', 'Status', 'Start', 'End', 'Contract', 'Budget as awarded', 'Budget now', 'Spent', 'Committed', 'Forecast at completion', 'Margin at award %', 'Margin forecast %', 'Earned', 'Billed', 'Progress %', 'Flags'];
    const rows = r.projects.map(p => [p.number, p.name, p.customer, p.division, p.status, p.start_date, p.end_date, p.contract, p.baseline, p.current, p.spent, p.committed, p.forecast, p.margin_baseline ?? '', p.margin_forecast ?? '', p.earned, p.billed, p.progress, p.flags.join('; ')]);
    return new Response([head, ...rows].map(x => x.map(esc).join(',')).join('\n') + '\n', { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="project-controls-${r.today}.csv"` } });
  }
  return c.json(r);
});
