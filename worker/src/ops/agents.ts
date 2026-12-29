// Team agents.
// One agent per team, answering each person on their own AI tier. The team's lead writes its instructions; anyone on the team asks
// it. It looks things up with the asker's own sign-in inside the team's fixed list of areas, so it never shows a person
// more than their role does. Only a lead gets changes from it, and only as something to confirm (agent-changes.ts).
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { isInternal, INTERNAL_HEADER } from '../internal';
import type { Tenant } from './tenant';
import { logEvent } from './timeline';
import { keepVersion, versionsOf } from './versions';
import { changeTool, changeTools, otherTool, levelOf, prepare, stillAsBefore, opensAt, type Way } from './agent-changes';
import { mayStillConfirm } from './own-ai';
import { listsOf } from './listbuttons';
import { seatOf, teamLabel, TEAMS, resetsOn, type SeatInfo } from './seats';
import { AGENT } from '../brand.ts';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const agents = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nowIso = () => new Date().toISOString();
agents.onError((e: any, c) => { if (!e.status) throw e; return c.json({ error: e.message }, e.status); });

// What each team's agent may look at (the assistant's areas, routes.ts AI_AREAS). A lead can narrow it, never widen it.
export const TEAM_AREAS: Record<string, string[]> = {
  dispatch: ['fleet', 'people', 'customers', 'safety', 'time', 'field'],
  sales: ['sales', 'customers', 'fleet', 'field', 'custom'],
  hr: ['people', 'time', 'safety', 'field', 'custom'],
  operations: ['fleet', 'people', 'customers', 'business', 'safety', 'time', 'field', 'custom'],
  marketing: ['customers', 'sales', 'fleet', 'field', 'custom'],
};
const AREA_WORDS: Record<string, string> = { fleet: 'Board and vehicles', people: 'People and certificates', customers: 'Customers and jobs', business: 'Owner numbers', safety: 'Safety', time: 'Timesheets', field: 'Photos, files and stock', sales: 'Pipeline and follow-ups', market: 'Market activity', custom: 'Your own categories' };
const TEAM_JOB: Record<string, string> = {
  dispatch: 'who and what goes where and when: open work, who and what is free, what is out of service, and what needs filling next',
  sales: 'the pipeline, follow-ups, quotes, accounts that need a call, and what to say on it',
  hr: 'people records, licences and certificates coming due, time off and hours. Hiring, discipline, pay and medical questions are for a person: say so and stop there',
  operations: 'how the work is running: jobs and projects, people, equipment and vehicles when they have them, safety and what is slipping',
  marketing: 'ideas and words for ads, posts and the website, built only from what the records show the company really does. Never name a customer, and never write a result, number or claim the records do not back',
};
export const MAX_WORDS = 60_000;
const areasOf = (team: string, row: any) => { let a: string[] = []; try { a = JSON.parse(row.areas || '[]'); } catch { /* the team's list */ } const ok = TEAM_AREAS[team].filter(x => a.includes(x)); return ok.length ? ok : TEAM_AREAS[team]; };
const view = (r: any) => ({ name: r.name as string, instructions: r.instructions as string, areas: areasOf(r.team, r), enabled: !!Number(r.enabled), updated_by: (r.updated_by || r.created_by) as string, updated_at: r.updated_at as string });

export async function agentsList(t: Tenant, i: SeatInfo) {
  const rows = (await t.db.prepare('SELECT * FROM team_agents').all<any>()).results;
  return TEAMS.map(([team, label]) => { const r = rows.find(x => x.team === team); return { team, label, member: i.teams.includes(team), lead: i.leads.includes(team), agent: r ? view(r) : null }; });
}
/** The agent a person is asking, or a plain refusal. Called before anything is counted. */
export async function agentFor(t: Tenant, i: SeatInfo, team: string) {
  const label = teamLabel(team);
  if (!TEAM_AREAS[team] || !i.teams.includes(team)) throw fail(`You're not on the ${TEAM_AREAS[team] ? label : 'that'} team, so its agent isn't yours to ask. An owner sets teams in Settings, Team.`, 403);
  const r = await t.db.prepare('SELECT * FROM team_agents WHERE team=?').bind(team).first<any>();
  if (!r || !Number(r.enabled)) throw fail(`${label} has no agent right now. The team's lead can set one up in Team agents.`, 404);
  const a = view(r), lead = i.leads.includes(team);
  return { team, label, name: a.name, instructions: a.instructions, areas: a.areas, lead, job: TEAM_JOB[team], change: lead ? changeTool(t, team) : null };
}
async function mine(c: any) {
  const t = c.get('tenant') as Tenant, user = c.get('user') as User, i = await seatOf(t, user);
  if (!i) throw fail('Team agents are not turned on for this sign-in.', 403);
  return { t, user, i };
}
async function asLead(c: any) {
  const x = await mine(c), team = String(c.req.param('team')); if (!TEAM_AREAS[team]) throw fail('No team called that.', 404);
  if (!x.i.leads.includes(team)) throw fail(`Only the ${teamLabel(team)} lead can change its agent.`, 403);
  return { ...x, team, id: `ta-${team}` };
}

agents.get('/', async c => {
  const t = c.get('tenant'), i = await seatOf(t, c.get('user'));
  if (!i) return c.json({ on: false });
  const use = (await t.db.prepare("SELECT who, n FROM ai_seat_usage WHERE kind='agent' AND month=?").bind(i.month).all<any>()).results;
  const list = (await agentsList(t, i)).filter(a => a.member).map(a => ({ ...a, agent: a.agent && (a.lead || a.agent.enabled) ? a.agent : null, used: Number(use.find(u => u.who === `team:${a.team}`)?.n ?? 0), choices: TEAM_AREAS[a.team].map(k => ({ id: k, label: AREA_WORDS[k] ?? k })) }));
  return c.json({ on: true, seat: i.seat, resets: resetsOn(i.month), max: MAX_WORDS, teams: list });
});

function read(b: any, team: string) {
  const name = String(b.name ?? '').replace(/\s+/g, ' ').trim(), instructions = String(b.instructions ?? '').trim();
  if (name.length < 2 || name.length > 40) throw fail('Give the agent a name of 2 to 40 characters.');
  if (instructions.length > MAX_WORDS) throw fail(`Keep the instructions under ${MAX_WORDS.toLocaleString('en-CA')} characters. This is ${instructions.length.toLocaleString('en-CA')}.`);
  const areas = TEAM_AREAS[team].filter(x => (Array.isArray(b.areas) ? b.areas : TEAM_AREAS[team]).includes(x));
  if (!areas.length) throw fail('Pick at least one thing the agent may look at.');
  return { name, instructions, areas: JSON.stringify(areas), enabled: b.enabled === false ? 0 : 1 };
}
/** Set up the team's agent, or save a change to it. The earlier version is kept. */
agents.put('/:team', async c => {
  const { t, team, id } = await asLead(c), v = read(await c.req.json<any>(), team), now = nowIso();
  const cur = await t.db.prepare('SELECT * FROM team_agents WHERE id=?').bind(id).first<any>();
  if (cur) await keepVersion(t.db, 'team_agents', id, 'edit', t.actor);
  await t.db.prepare(`INSERT INTO team_agents (id,team,name,instructions,areas,enabled,created_by,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (id) DO UPDATE SET name=excluded.name, instructions=excluded.instructions, areas=excluded.areas, enabled=excluded.enabled, updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
    .bind(id, team, v.name, v.instructions, v.areas, v.enabled, t.actor, t.actor, now, now).run();
  await logEvent(t.db, { kind: cur ? 'edit' : 'created', actor: t.actor, title: `${teamLabel(team)} agent ${cur ? (Number(cur.enabled) !== v.enabled ? (v.enabled ? 'turned on' : 'turned off') : 'updated') : 'set up'}: ${v.name}`, links: [] });
  return c.json({ ok: true, agent: view(await t.db.prepare('SELECT * FROM team_agents WHERE id=?').bind(id).first<any>()) });
});
agents.delete('/:team', async c => {
  const { t, team, id } = await asLead(c);
  const cur = await t.db.prepare('SELECT * FROM team_agents WHERE id=?').bind(id).first<any>(); if (!cur) throw fail('That team has no agent.', 404);
  await keepVersion(t.db, 'team_agents', id, 'remove', t.actor, 'Removed');
  await t.db.prepare('DELETE FROM team_agents WHERE id=?').bind(id).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${teamLabel(team)} agent removed: ${cur.name}`, body: 'Its instructions are kept in its history.', links: [] });
  return c.json({ ok: true });
});
/** For the lead: earlier versions of the instructions, and what the agent prepared for confirmation. */
agents.get('/:team/history', async c => {
  const { t, team, id } = await asLead(c);
  const versions = (await versionsOf(t.db, 'team_agents', id)).slice(0, 20).map((v: any) => ({ id: v.id, at: v.at, by: v.actor, action: v.action, name: v.data.name, instructions: v.data.instructions ?? '', areas: areasOf(team, v.data) }));
  const changes = (await t.db.prepare('SELECT id, actor, title, status, result, created_at FROM agent_changes WHERE team=? ORDER BY created_at DESC LIMIT 25').bind(team).all<any>()).results;
  return c.json({ versions, changes });
});

// ---------------- changes an agent prepared (server to server, from /api/ask) ----------------
const KEEP_MS = 24 * 3600_000;
const inside = (c: any) => isInternal(c.req.header(INTERNAL_HEADER));
// Team 'ask' is plain Ask: anyone, for what their own role may do on its screens, whatever their AI tier.
const asker = (c: any) => { const t = c.get('tenant') as Tenant; if (t.viewing) throw fail('You are looking at this as someone else, so nothing can be changed.', 403); return { t, user: c.get('user') as User, i: { leads: ['ask'] } }; };
/** Prepare a change and keep it waiting for the person it was prepared for. Nothing is saved to the record yet. */
export async function keepChange(c: any, t: Tenant, user: User, team: string, input: any, level?: 'change' | 'full', batchId = '') {
  const p = await prepare(t, team, user.id, input, listsOf(c), level), id = `ch-${crypto.randomUUID()}`;
  await t.db.prepare(`INSERT INTO agent_changes (id,team,user_id,actor,kind,title,lines,method,path,body,tbl,row_id,before,status,result,created_at,batch_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'waiting','',?,?)`)
    .bind(id, team, user.id, t.actor, p.kind, p.title, JSON.stringify(p.lines), p.method, p.path, JSON.stringify(p.body), p.tbl, p.row_id, JSON.stringify(p.before), nowIso(), batchId).run();
  return { id, team, title: p.title, lines: p.lines, kind: p.kind, method: p.method, path: p.path, body: p.body, ...(batchId ? { batch_id: batchId } : {}), ...(level ? { needs: levelOf(p.kind, p.body) } : {}) };
}
const levelIn = (x: unknown) => x === undefined ? undefined : x === 'full' ? 'full' as const : 'change' as const;   // sent only for someone's own AI (mcp.ts)
agents.post('/changes/tool', async c => { if (!inside(c)) return c.json({ error: 'Not found' }, 404); const { level } = await c.req.json<{ level?: string }>().catch(() => ({} as { level?: string })); const t = asker(c).t, l = levelIn(level); return c.json(l ? { tools: changeTools(t, l) } : { tool: changeTool(t, 'ask') }); });
agents.post('/changes', async c => {
  if (!inside(c)) return c.json({ error: 'Not found' }, 404);
  const b = await c.req.json<{ team: string; input: any; level?: string; way?: Way; batch_id?: string }>(), { t, user, i } = b.team === 'ask' ? asker(c) : await mine(c);
  if (!i.leads.includes(b.team)) throw fail(`Only the ${teamLabel(b.team)} lead can have the agent prepare changes.`, 403);
  const level = levelIn(b.level), other = level && b.way ? otherTool(t, b.way, String(b.input?.change ?? ''), level) : ''; if (other) return c.json({ other });
  return c.json(await keepChange(c, t, user, b.team, b.input, level, typeof b.batch_id === 'string' ? b.batch_id.slice(0, 80) : ''));
});
/** The lead pressed Confirm or Not now. Taken once, by the person it was prepared for, while they still lead the team. */
agents.post('/changes/:id/claim', async c => {
  if (!inside(c)) return c.json({ error: 'Not found' }, 404);
  const t = c.get('tenant') as Tenant, user = c.get('user') as User, { go } = await c.req.json<{ go: boolean }>(), id = c.req.param('id');
  const ch = await t.db.prepare('SELECT * FROM agent_changes WHERE id=? AND user_id=?').bind(id, user.id).first<any>();
  if (!ch) throw fail('That change was not prepared for you.', 404);
  const { i } = ch.team === 'ask' ? asker(c) : await mine(c);
  if (ch.status !== 'waiting') throw fail(ch.status === 'done' ? 'That is already saved.' : ch.status === 'saving' ? 'That is still being saved. Open the record and check before trying again.' : 'That one is closed. Ask the agent again.', 409);
  const close = async (status: string, why: string) => { await t.db.prepare("UPDATE agent_changes SET status=?, result=?, decided_at=? WHERE id=? AND status='waiting'").bind(status, why, nowIso(), id).run(); };
  if (!go) { await close('dropped', 'Not now'); return c.json({ ok: true }); }
  if (!i.leads.includes(ch.team)) throw fail(`Only the ${teamLabel(ch.team)} lead can confirm that.`, 403);
  if (ch.team !== 'ask' && !await t.db.prepare('SELECT 1 x FROM team_agents WHERE team=? AND enabled=1').bind(ch.team).first()) { await close('refused', 'The agent was turned off or removed'); throw fail(`The ${teamLabel(ch.team)} agent that prepared this was turned off or removed, so nothing was saved.`, 409); }
  if (Date.now() - Date.parse(ch.created_at) > KEEP_MS) { await close('refused', 'Too old'); throw fail('That was prepared more than a day ago. Ask the agent again so it works from today’s records.', 409); }
  const own = ch.team === 'ask' ? await mayStillConfirm(c.env, t, id) : { by: '', why: '' };
  if (own.why) { await close('refused', 'No longer allowed for their own AI'); throw fail(own.why, 403); }
  if (!await stillAsBefore(t, { ...ch, before: JSON.parse(ch.before || '{}'), body: JSON.parse(ch.body || '{}') })) { await close('refused', 'The record changed first'); throw fail('The record changed after this was prepared, so nothing was saved. Ask the agent again.', 409); }
  const r = await t.db.prepare("UPDATE agent_changes SET status='saving', decided_at=? WHERE id=? AND status='waiting' RETURNING id").bind(nowIso(), id).first<any>();
  if (!r) throw fail('That is already being saved.', 409);
  (c as any).set('auditNote', ch.team === 'ask' ? `confirmed from ${own.by ? `their own AI (${own.by})` : AGENT}: ${ch.title}` : `confirmed for the ${teamLabel(ch.team)} agent: ${ch.title}`);
  return c.json({ company: t.company.id, method: ch.method, path: ch.path, body: JSON.parse(ch.body || '{}'), title: ch.title });
});
agents.post('/changes/:id/finish', async c => {
  if (!inside(c)) return c.json({ error: 'Not found' }, 404);
  const t = c.get('tenant') as Tenant, user = c.get('user') as User, b = await c.req.json<{ ok: boolean; result?: string; saved?: any }>(), k = await t.db.prepare('SELECT kind FROM agent_changes WHERE id=? AND user_id=?').bind(c.req.param('id'), user.id).first<any>();
  await t.db.prepare("UPDATE agent_changes SET status=?, result=? WHERE id=? AND user_id=? AND status='saving'").bind(b.ok ? 'done' : 'refused', String(b.result ?? '').slice(0, 400), c.req.param('id'), user.id).run();
  return c.json({ ok: true, opens: b.ok && k ? opensAt(k.kind, b.saved) : '' });
});
