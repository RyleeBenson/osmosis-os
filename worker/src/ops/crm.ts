// Sales: the pipeline, every sales touch,
// and the weekly sales report. Numbers come from records; the AI only writes the summary of those numbers.
import { withoutStrays } from './sums.ts';
import { Hono, type Context } from 'hono';
import { keepVersion } from './versions';
import { companyContext, demoMembers, need, type Tenant } from './tenant';
import type { Env, User } from '../env';
import { logEvent } from './timeline';
import { localToday } from './sample';
import { addDays } from './rules';
import { claude, newMeter } from '../ai';
import { isKeyTrouble } from '../company-ai';
import { sendEmail, shell, esc } from '../email';
import { typed, words } from '../asktext';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const crm = new Hono<Ctx>();
const STAGES = ['prospect', 'contacted', 'meeting', 'quoted', 'won', 'lost'] as const;
const KINDS = ['call', 'email', 'meeting', 'visit', 'quote', 'note'];
const str = typed;
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
const now = () => new Date().toISOString();

crm.get('/', async c => {
  const t = need(c, 'crm'); const db = t.db; const today = localToday(t.company.timezone);
  await (await import('./accounts')).seedSampleMail(t).catch(e => console.error('sample mail', e));
  const [opps, acts] = await Promise.all([
    db.prepare(`SELECT o.*, c.name customer, (SELECT COUNT(*) FROM sales_activities a WHERE a.opportunity_id=o.id) touches, (SELECT MAX(at) FROM sales_activities a WHERE a.opportunity_id=o.id) last_touch FROM opportunities o LEFT JOIN customers c ON c.id=o.customer_id ORDER BY o.updated_at DESC`).all<any>().then(r => r.results),
    db.prepare(`SELECT a.*, COALESCE(o.name, cu.name) opp FROM sales_activities a LEFT JOIN opportunities o ON o.id=a.opportunity_id LEFT JOIN customers cu ON cu.id=a.customer_id WHERE a.at >= ? ORDER BY a.at DESC LIMIT 60`).bind(addDays(today, -30)).all<any>().then(r => r.results),
  ]);
  const open = opps.filter(o => !['won', 'lost'].includes(o.stage));
  const monthStart = today.slice(0, 8) + '01';
  return c.json({
    today, stages: STAGES, opportunities: opps, activities: acts,
    stats: {
      openValue: open.reduce((n, o) => n + (o.value ?? 0), 0), open: open.length,
      wonMonth: opps.filter(o => o.stage === 'won' && (o.closed_at ?? '') >= monthStart).length,
      wonValueMonth: opps.filter(o => o.stage === 'won' && (o.closed_at ?? '') >= monthStart).reduce((n, o) => n + (o.value ?? 0), 0),
      overdue: open.filter(o => o.next_date && o.next_date < today).length,
      touchesWeek: acts.filter(a => a.at >= addDays(today, -7)).length,
    },
  });
});

crm.post('/opportunities', async c => {
  const t = need(c, 'crm'); const b = await c.req.json<any>();
  const name = str(b.name, 120);
  if (!name) throw new Error('Name the opportunity.');
  const cust = b.customer_id || (b.operator_key ? (await t.db.prepare('SELECT id FROM customers WHERE UPPER(operator_key)=?').bind(str(b.operator_key, 120).toUpperCase()).first<any>())?.id : null) || null;
  const id = nid('op');
  await t.db.prepare('INSERT INTO opportunities (id,name,customer_id,operator_key,stage,value,owner,next_step,next_date,source,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, name, cust, str(b.operator_key, 120).toUpperCase(), STAGES.includes(b.stage) ? b.stage : 'prospect', Number(b.value) || null, str(b.owner, 80) || t.actor, words(b.next_step), b.next_date || null, ['aer', 'portal', 'referral'].includes(b.source) ? b.source : 'manual', words(b.notes), now(), now()).run();
  if (cust) await logEvent(t.db, { kind: 'sales', actor: t.actor, title: `Sales opportunity opened: ${name}`, body: b.notes ? words(b.notes) : '', links: [['customer', cust]] });
  return c.json({ id });
});

crm.patch('/opportunities/:id', async c => {
  const t = need(c, 'crm'); const b = await c.req.json<any>();
  const cur = await t.db.prepare('SELECT * FROM opportunities WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!cur) throw new Error('Not found');
  if (b.stage && !STAGES.includes(b.stage)) throw new Error('Unknown stage');
  const keys = ['name', 'stage', 'value', 'owner', 'next_step', 'next_date', 'lost_reason', 'notes'].filter(k => k in b);
  const closing = b.stage && ['won', 'lost'].includes(b.stage) && !['won', 'lost'].includes(cur.stage);
  await keepVersion(t.db, 'opportunities', c.req.param('id'), 'edit', t.actor);
  if (keys.length) await t.db.prepare(`UPDATE opportunities SET ${keys.map(k => `${k}=?`).join(',')}, updated_at=?${closing ? ', closed_at=?' : ''} WHERE id=?`)
    .bind(...keys.map(k => k === 'value' ? (Number(b[k]) || null) : k === 'next_date' ? (b[k] || null) : str(b[k], 4000)), now(), ...(closing ? [now()] : []), cur.id).run();
  let customerId = cur.customer_id;
  // Won and not yet a customer: create the customer so jobs can be booked for them right away.
  if (b.stage === 'won' && !customerId) {
    customerId = 'cu-' + cur.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24) + '-' + crypto.randomUUID().slice(0, 4);
    await t.db.prepare('INSERT INTO customers (id,name,operator_key,msa_status,rate_note,billing_email,notes,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(customerId, cur.name, cur.operator_key, 'pending', '', '', `Won through the sales pipeline (${cur.owner}).`, now()).run();
    await t.db.prepare('UPDATE opportunities SET customer_id=? WHERE id=?').bind(customerId, cur.id).run();
  }
  if (b.stage && b.stage !== cur.stage) {
    await t.db.prepare('INSERT INTO sales_activities (id,opportunity_id,customer_id,kind,at,summary,outcome,"by") VALUES (?,?,?,?,?,?,?,?)').bind(nid('sa'), cur.id, customerId, 'note', now(), `Stage: ${cur.stage} → ${b.stage}`, b.lost_reason ? words(b.lost_reason) : '', t.actor).run();
    if (customerId) await logEvent(t.db, { kind: 'sales', actor: t.actor, title: `${cur.name}: ${b.stage === 'won' ? 'won' : b.stage === 'lost' ? 'lost' : `moved to ${b.stage}`}`, body: b.lost_reason ?? '', links: [['customer', customerId]] });
  }
  return c.json({ ok: true, customer_id: customerId });
});

crm.post('/activities', async c => {
  const t = need(c, 'crm'); const b = await c.req.json<any>();
  if (!words(b.summary)) throw new Error('What happened?');
  const opp = b.opportunity_id ? await t.db.prepare('SELECT * FROM opportunities WHERE id=?').bind(b.opportunity_id).first<any>() : null;
  const cust = opp?.customer_id ?? b.customer_id ?? null;
  await t.db.prepare('INSERT INTO sales_activities (id,opportunity_id,customer_id,kind,at,summary,outcome,"by") VALUES (?,?,?,?,?,?,?,?)')
    .bind(nid('sa'), opp?.id ?? null, cust, KINDS.includes(b.kind) ? b.kind : 'note', b.at || now(), words(b.summary), words(b.outcome), t.actor).run();
  if (opp) await t.db.prepare('UPDATE opportunities SET updated_at=?, next_step=COALESCE(NULLIF(?,\'\'),next_step), next_date=COALESCE(?,next_date), stage=CASE WHEN stage=\'prospect\' THEN \'contacted\' ELSE stage END WHERE id=?').bind(now(), words(b.next_step), b.next_date || null, opp.id).run();
  if (cust) await logEvent(t.db, { kind: 'sales', actor: t.actor, title: `${b.kind ?? 'Note'}: ${words(b.summary)}`, body: b.outcome ? `Outcome: ${words(b.outcome)}` : '', links: [['customer', cust]] });
  return c.json({ ok: true });
});

// ---------------- weekly sales report ----------------
export async function weeklyNumbers(t: Tenant, end?: string) {
  const db = t.db; const to = end ?? localToday(t.company.timezone); const from = addDays(to, -7);
  const [acts, moved, created, won, lost, open] = await Promise.all([
    db.prepare(`SELECT "by", kind, COUNT(*) n FROM sales_activities WHERE at>=? AND at<? AND summary NOT LIKE 'Stage:%' GROUP BY 1,2`).bind(from, addDays(to, 1)).all<any>().then(r => r.results),
    db.prepare(`SELECT a.summary, o.name FROM sales_activities a JOIN opportunities o ON o.id=a.opportunity_id WHERE a.at>=? AND a.summary LIKE 'Stage:%'`).bind(from).all<any>().then(r => r.results),
    db.prepare(`SELECT name, source, value FROM opportunities WHERE created_at>=?`).bind(from).all<any>().then(r => r.results),
    db.prepare(`SELECT name, value FROM opportunities WHERE stage='won' AND closed_at>=?`).bind(from).all<any>().then(r => r.results),
    db.prepare(`SELECT name, lost_reason FROM opportunities WHERE stage='lost' AND closed_at>=?`).bind(from).all<any>().then(r => r.results),
    db.prepare(`SELECT stage, COUNT(*) n, COALESCE(SUM(value),0) v FROM opportunities WHERE stage NOT IN ('won','lost') GROUP BY 1`).all<any>().then(r => r.results),
  ]);
  const jobs = await db.prepare(`SELECT COUNT(*) n, COUNT(DISTINCT customer_id) customers FROM jobs WHERE req_date>=? AND req_date<? AND status<>'cancelled'`).bind(from, to).first<any>();
  // Who to call next: the open deals whose next step is due this week or already late, the oldest first.
  const due = (await db.prepare(`SELECT name, next_step, next_date, owner FROM opportunities WHERE stage NOT IN ('won','lost') AND next_date IS NOT NULL AND next_date<=? ORDER BY next_date LIMIT 10`).bind(addDays(to, 7)).all<any>()).results;
  return { from, to, activitiesByRep: acts, stageMoves: moved, newOpportunities: created, won, lost, openPipeline: open, openPipelineTotal: { n: open.reduce((s: number, x: any) => s + Number(x.n), 0), v: open.reduce((s: number, x: any) => s + Number(x.v), 0) }, jobsDone: jobs, dueToCall: due };
}
async function writeReport(env: Env, t: Tenant) {
  const n = await weeklyNumbers(t);
  const meter = newMeter();
  let text = '';
  try {
    const r = await claude(env, meter, 'sr-haiku', { max_tokens: 4000, system: `You write the weekly sales report for ${companyContext(t.company.name, t.settings)}. Use ONLY the JSON numbers given; never invent a name, figure or event, and never add figures up: the totals are there. Sections: Headline (one sentence), Pipeline, Activity by person, Won / lost, Who to call next (from dueToCall: the next step and its date). Short bullets, plain words, no preamble. If a section has no data say so in one line.`, messages: [{ role: 'user', content: JSON.stringify(n) }] });
    text = withoutStrays(r.content.filter((x: any) => x.type === 'text').map((x: any) => x.text).join('').trim(), n).text;
  } catch (e) { text = `The AI summary is unavailable right now (${(e as Error).message.slice(0, isKeyTrouble(e) ? 300 : 80)}). The numbers below are complete.`; }
  return { numbers: n, text, cost: meter.usd };
}
crm.get('/report', async c => { need(c, 'crm'); return c.json(await weeklyNumbers(c.get('tenant'))); });
crm.post('/report/write', async c => { need(c, 'crm'); return c.json(await writeReport(c.env, c.get('tenant'))); });
crm.post('/report/email', async c => {
  const t = need(c, 'crm'); const u = c.get('user');
  const r = await writeReport(c.env, t);
  await sendEmail(c.env, [u.email], `Weekly sales report · ${r.numbers.from} to ${r.numbers.to}`, shell('Weekly sales report', `<p style="white-space:pre-wrap;margin:0">${esc(r.text)}</p><p style="font-size:12px;color:#5D6589">Written by AI (GPT-6 Luna, Claude Haiku if busy) from your own records only.</p>`), r.text);
  return c.json({ sent: u.email });
});

/** Monday morning: owners and sales get the report by email + push, when the company turns it on. */
export async function mondaySalesReport(env: Env, t: Tenant) {
  const r = await writeReport(env, t);
  const people = (await env.DB.prepare(`SELECT u.id, u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=?${demoMembers(t)} AND m.role IN ('owner','sales')`).bind(t.company.id).all<any>()).results;
  const { pushToUser } = await import('../push');
  for (const p of people) await Promise.allSettled([
    sendEmail(env, [p.email], `Weekly sales report · ${r.numbers.from} to ${r.numbers.to}`, shell('Weekly sales report', `<p style="white-space:pre-wrap;margin:0">${esc(r.text)}</p>`), r.text),
    pushToUser(env, p.id, { title: 'Weekly sales report', body: r.text.split('\n').find(l => l.trim())?.slice(0, 140) ?? '', url: '/sales/pipeline' }),
  ]);
}
export type { Context };

/** SAMPLE pipeline: invented companies, stages, values and calls, all flagged sample. */
export async function seedSampleCrm(t: Tenant) {
  const db = t.db;
  await db.batch([db.prepare('DELETE FROM sales_activities WHERE sample=1'), db.prepare('DELETE FROM opportunities WHERE sample=1')]);
  const reps = ['Sam Patel', t.actor];   // sample deals are made up in every company, never a real operator
  const plan: [string, number, string, string][] = [['quoted', 48000, 'Send the revised calibration program price', 'Quote for yearly scale and gauge calibration'], ['meeting', 26000, 'Walk the plant with the maintenance lead', 'Asked about same-day certificates'], ['contacted', 18000, 'Follow up after their audit', 'Left voicemail with the quality office'], ['won', 39000, '', 'Signed the service agreement, first visit next week'], ['contacted', 12000, 'Email the capabilities sheet', 'Spoke to the plant manager at the trade show'], ['prospect', 22000, 'First call', ''], ['lost', 15000, '', 'Went with the incumbent on price'], ['prospect', 9000, 'Find the right contact', '']];
  const st: D1PreparedStatement[] = [];
  const today = localToday(t.company.timezone);
  const FICT = ['Bramblewood Foods', 'Redwillow Bakery', 'Harrow Hill Seeds', 'Juniper Flats Feed Mill', 'Owlhead Pharmacy Labs', 'Sweetgrass Meats', 'Thistledown Cannery', 'Crocus Ridge Recycling'];
  const picks = FICT.slice(0, plan.length).map(n => ({ operator: n.toUpperCase(), why: 'scales and instruments due for calibration' } as any));
  picks.forEach((x, i) => {
    const [stage, value, next, note] = plan[i]; const id = `op-s${i}`; const created = addDays(today, -(30 - i * 3));
    st.push(db.prepare('INSERT INTO opportunities (id,name,customer_id,operator_key,stage,value,owner,next_step,next_date,source,lost_reason,notes,sample,created_at,updated_at,closed_at) VALUES (?,?,NULL,?,?,?,?,?,?,?,?,?,1,?,?,?)')
      .bind(id, FICT[i], '', stage, value, reps[i % 2], next, next ? addDays(today, (i % 4) - 1) : null, 'referral', stage === 'lost' ? 'Price' : '', '', created + 'T15:00:00Z', addDays(today, -i) + 'T16:00:00Z', ['won', 'lost'].includes(stage) ? addDays(today, -2) + 'T16:00:00Z' : null));
    if (note) st.push(db.prepare('INSERT INTO sales_activities (id,opportunity_id,customer_id,kind,at,summary,outcome,"by",sample) VALUES (?,?,NULL,?,?,?,?,?,1)').bind(`sa-s${i}`, id, ['call', 'meeting', 'call', 'meeting', 'visit'][i % 5], addDays(today, -(i % 6)) + 'T17:30:00Z', note, '', reps[i % 2]));
  });
  if (st.length) await db.batch(st);
}
