// Saved prompts (Rylee, 2026-12-26; 01-website/docs/prompt-library-save-share-spec.md): something worth asking again, kept for yourself
// or shared with roles. What this file keeps to:
// - A prompt is words and nothing else. Whoever sends it asks as themselves: their role, their connections, their Allow. Sharing one gives nobody anything.
// - One kept private is that person's alone. An owner doesn't see it, or that there is one: not in the list, the history, the audit or the company export.
// - Owners share, and the roles an owner says may (settings.promptSharers). Taking your own back, or removing it, is always allowed.
// - Every edit keeps the earlier words, and a removed one can be put back, by whoever may change it.
import { Hono, type Context } from 'hono';
import type { Env, User } from '../env';
import { need, type Tenant } from './tenant';
import { isGuest } from '../guest';
import { isSandbox } from '../sandbox-scope';
import { AGENT } from '../brand';
import { oneLine, words } from '../asktext';
import { keepVersion, versionsOf } from './versions';
import { countPrompt, ranPrompt, slugOf } from '../prompt-counts';
import { blanksIn } from './promptblanks';

type Ctx = { Bindings: Env; Variables: any };
export const savedPrompts = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const now = () => new Date().toISOString();
/** Everyone who works in the company; never a customer. */
export const PROMPT_ROLES = ['owner', 'manager', 'dispatcher', 'office', 'sales', 'supervisor', 'field'];
/** The list is sent whole, so it can be searched as you type. */
const MOST = 2000;
type See = 'private' | 'roles' | 'everyone';
interface Row { id: string; created_by: string; by_name: string; title: string; category: string; template: string; source_slug: string; visibility: See; allowed_roles: string; sample: number; created_at: string; updated_at: string; removed_at: string; removed_by: string }

const rolesOf = (p: Pick<Row, 'allowed_roles'>): string[] => { try { const l = JSON.parse(p.allowed_roles || '[]'); return Array.isArray(l) ? l.map(String) : []; } catch { return []; } };
const sharersOf = (t: Tenant): string[] => { const l = (t.settings as any).promptSharers; return Array.isArray(l) ? l.filter(r => PROMPT_ROLES.includes(r) && r !== 'owner') : []; };
const mayShare = (t: Tenant) => t.role === 'owner' || sharersOf(t).includes(t.role);
/** An owner looking at the app as someone else sees what that role is given, and nobody's own. */
const mineIs = (t: Tenant, u: User, p: Row) => !t.viewing && p.created_by === u.id;
const sees = (t: Tenant, u: User, p: Row) => mineIs(t, u, p) || (p.visibility !== 'private' && (t.role === 'owner' || p.visibility === 'everyone' || rolesOf(p).includes(t.role)));
const mayChange = (t: Tenant, u: User, p: Row) => !t.viewing && !p.sample && (p.visibility === 'private' ? mineIs(t, u, p) : mayShare(t) && sees(t, u, p));
const mayRemove = (t: Tenant, u: User, p: Row) => mayChange(t, u, p) || (mineIs(t, u, p) && !p.sample);

/** The demo and practice workspaces would only blur the counts. */
const counted = (t: Tenant) => !(t.settings as any).presentation && !isSandbox(t.settings);

function who(c: Context<any>) { return { t: need(c, 'prompts'), u: c.get('user') as User }; }
function doing(c: Context<any>) { const x = who(c); if (isGuest(x.u)) throw fail('The demo can’t be changed.', 403); if (x.t.viewing) throw fail('You are looking at this as someone else. Go back to yourself first.', 403); return x; }
const hush = (c: Context<any>, p: Pick<Row, 'visibility'>) => { if (p.visibility === 'private') c.set('auditQuiet', true); };
async function one(c: Context<any>, gone = false) {
  const { t, u } = doing(c), p = await t.db.prepare('SELECT * FROM workspace_prompts WHERE id=? AND company_id=?').bind(c.req.param('id'), t.company.id).first<Row>();
  if (p) hush(c, p); if (!p || !sees(t, u, p) || !!p.removed_at !== gone) throw fail('That prompt isn’t there any more.', 404);
  return { t, u, p };
}
const changing = async (c: Context<any>) => { const x = await one(c); if (!mayChange(x.t, x.u, x.p)) throw fail('You can use this one, not change it. Save your own copy, or ask an owner.', 403); return x; };

const out = (t: Tenant, u: User, p: Row, edited?: Set<string>) => ({ id: p.id, title: p.title, category: p.category, template: p.template, blanks: blanksIn(p.template), visibility: p.visibility, roles: rolesOf(p), source_slug: p.source_slug, by: p.by_name, mine: mineIs(t, u, p), can_change: mayChange(t, u, p), can_remove: mayRemove(t, u, p), can_take_back: mineIs(t, u, p) && p.visibility !== 'private' && !p.sample, sample: !!Number(p.sample), edited: !!edited?.has(p.id) && mayChange(t, u, p), updated_at: p.updated_at });

/** What was typed, checked. Nothing is cut: too long is refused whole. */
function read(b: any, was?: Row) {
  const template = b.template === undefined && was ? was.template : words(b.template); if (!template) throw fail('Write what to ask first.');
  const first = template.split('\n').find(x => x.trim())!.trim().replace(/\s+/g, ' '), title = (b.title === undefined && was ? was.title : oneLine(b.title)) || (first.length > 80 ? `${first.slice(0, 77).trimEnd()}…` : first);
  return { title, template, category: b.category === undefined && was ? was.category : oneLine(b.category, 80) };
}
function seenBy(t: Tenant, b: any, was?: Row): { visibility: See; roles: string[] } {
  if (b.visibility === undefined) return was ? { visibility: was.visibility, roles: rolesOf(was) } : { visibility: 'private', roles: [] };
  if (!['private', 'roles', 'everyone'].includes(b.visibility)) throw fail('Pick who can use it.');
  if (b.visibility === 'private') return { visibility: 'private', roles: [] };
  if (!mayShare(t)) throw fail('Only an owner, or a role an owner picks, can share a prompt with the team. You can keep it for yourself.', 403);
  if (b.visibility === 'everyone') return { visibility: 'everyone', roles: [] };
  const roles = [...new Set((Array.isArray(b.roles) ? b.roles : []).map(String))].filter(r => PROMPT_ROLES.includes(r as string) && r !== 'owner') as string[];
  if (!roles.length) throw fail('Pick at least one role to share it with.');
  return { visibility: 'roles', roles };
}

savedPrompts.get('/', async c => {
  const { t, u } = who(c), rows = (await t.db.prepare('SELECT * FROM workspace_prompts WHERE company_id=? ORDER BY LOWER(title), created_at').bind(t.company.id).all<Row>()).results.filter(p => sees(t, u, p));
  const edited = new Set((await t.db.prepare(`SELECT DISTINCT row_id FROM record_versions WHERE tbl='workspace_prompts' AND action='edit'`).all<any>()).results.map(r => r.row_id as string));
  return c.json({ prompts: rows.filter(p => !p.removed_at).map(p => out(t, u, p, edited)), removed: rows.filter(p => p.removed_at && mayRemove(t, u, p)).map(p => ({ id: p.id, title: p.title, at: p.removed_at, by: p.removed_by })),
    may_save: !t.viewing && !isGuest(u), may_share: !t.viewing && !isGuest(u) && mayShare(t), roles: PROMPT_ROLES.filter(r => r !== 'owner'), ...(t.role === 'owner' && !t.viewing && !isGuest(u) ? { sharers: sharersOf(t) } : {}) });
});

savedPrompts.post('/', async c => {
  const { t, u } = doing(c), b = await c.req.json<any>().catch(() => ({})); if (b.visibility === undefined || b.visibility === 'private') c.set('auditQuiet', true);
  const x = read(b), s = seenBy(t, b), id = `wp-${crypto.randomUUID()}`, at = now(), slug = slugOf(b.source_slug);
  if (Number((await t.db.prepare(`SELECT COUNT(*) n FROM workspace_prompts WHERE company_id=? AND removed_at=''`).bind(t.company.id).first<any>())?.n ?? 0) >= MOST) throw fail(`Your company has ${MOST.toLocaleString('en-CA')} saved prompts, the most it can hold. Remove some first.`);
  const p: Row = { id, created_by: u.id, by_name: t.actor, ...x, source_slug: slug, visibility: s.visibility, allowed_roles: JSON.stringify(s.roles), sample: 0, created_at: at, updated_at: at, removed_at: '', removed_by: '' };
  await t.db.prepare('INSERT INTO workspace_prompts (id,company_id,created_by,by_name,title,category,template,source_slug,visibility,allowed_roles,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(id, t.company.id, u.id, t.actor, x.title, x.category, x.template, slug, s.visibility, p.allowed_roles, at, at).run();
  if (counted(t)) await countPrompt(c.env, 'prompt_saved_or_shared', slug, s.visibility);
  return c.json({ ok: true, id, prompt: out(t, u, p) });
});

// Who besides owners may share. An owner's choice, kept in the company's settings.
savedPrompts.put('/sharers', async c => {
  const { t } = doing(c); if (t.role !== 'owner') throw fail('Only an owner picks who can share prompts.', 403);
  const b = await c.req.json<any>().catch(() => ({})), roles = PROMPT_ROLES.filter(r => r !== 'owner' && (Array.isArray(b.roles) ? b.roles : []).includes(r));
  for (let i = 0; i < 5; i++) {   // somebody else may be saving another setting
    const row = await c.env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first<any>(), cur = JSON.parse(row?.settings || '{}');
    if ((await c.env.DB.prepare('UPDATE companies SET settings=? WHERE id=? AND settings=?').bind(JSON.stringify({ ...cur, promptSharers: roles }), t.company.id, row?.settings).run()).meta.changes) return c.json({ ok: true, sharers: roles });
  }
  throw fail('Somebody else is changing settings right now. Try again.', 409);
});

/** One from a page at serviceroad.ca was sent and answered. Counts a workspace's first, and says nothing else. */
savedPrompts.post('/ran', async c => { c.set('auditQuiet', true); const { t } = doing(c), b = await c.req.json<any>().catch(() => ({})); if (counted(t)) await ranPrompt(c.env, t.company.id, b.slug); return c.json({ ok: true }); });

savedPrompts.patch('/:id', async c => {
  const b = await c.req.json<any>().catch(() => ({})), first = await one(c), { t, u, p } = first;
  // Taking your own back is always allowed, even for a role that can't share any more. Anything else needs the right to change it.
  const back = p.visibility !== 'private' && b.visibility === 'private';
  if (back && !mineIs(t, u, p)) throw fail(`Only ${p.by_name || 'whoever saved it'} can take it back for themselves. You can pick other roles, or remove it.`, 403);
  if (!mayChange(t, u, p) && !(back && ['title', 'category', 'template'].every(k => b[k] === undefined || b[k] === (p as any)[k]))) throw fail('You can use this one, not change it. Save your own copy, or ask an owner.', 403);
  if (b.updated_at !== undefined && b.updated_at !== p.updated_at) throw fail('Somebody changed this one while you had it open. Close it and look at theirs first.', 409);
  const x = read(b, p), s = seenBy(t, b, p), roles = JSON.stringify(s.roles);
  if (x.title === p.title && x.category === p.category && x.template === p.template && s.visibility === p.visibility && roles === p.allowed_roles) return c.json({ ok: true, prompt: out(t, u, p) });
  await keepVersion(t.db, 'workspace_prompts', p.id, 'edit', t.actor);
  const at = now(), next = { ...p, ...x, visibility: s.visibility, allowed_roles: roles, updated_at: at };
  if (!(await t.db.prepare('UPDATE workspace_prompts SET title=?, category=?, template=?, visibility=?, allowed_roles=?, updated_at=? WHERE id=? AND updated_at=?').bind(x.title, x.category, x.template, s.visibility, roles, at, p.id, p.updated_at).run()).meta.changes) throw fail('Somebody changed this one a moment ago. Look at theirs first.', 409);
  if (counted(t) && s.visibility !== p.visibility && s.visibility !== 'private') await countPrompt(c.env, 'prompt_saved_or_shared', p.source_slug, s.visibility);
  return c.json({ ok: true, prompt: out(t, u, next) });
});

savedPrompts.delete('/:id', async c => {
  const { t, u, p } = await one(c); if (!mayRemove(t, u, p)) throw fail('You can use this one, not remove it. Ask an owner.', 403);
  await t.db.prepare('UPDATE workspace_prompts SET removed_at=?, removed_by=? WHERE id=?').bind(now(), t.actor, p.id).run();
  return c.json({ ok: true });
});
savedPrompts.post('/:id/back', async c => {
  const { t, u, p } = await one(c, true); if (!mayRemove(t, u, p)) throw fail('Ask an owner to put this one back.', 403);
  // Shared by a role that can't share any more: it comes back to them alone.
  const own = p.visibility !== 'private' && !mayShare(t);
  await t.db.prepare(`UPDATE workspace_prompts SET removed_at='', removed_by='', updated_at=?${own ? `, visibility='private', allowed_roles='[]'` : ''} WHERE id=?`).bind(now(), p.id).run();
  return c.json({ ok: true, private: own });
});

// The earlier words. From when it was private, only the person who saved it is shown them.
const versions = async (t: Tenant, u: User, p: Row) => (await versionsOf(t.db, 'workspace_prompts', p.id) as any[]).filter(v => v.action === 'edit' && (v.data.visibility !== 'private' || mineIs(t, u, p)));
savedPrompts.get('/:id/versions', async c => { const { t, u, p } = await changing(c); return c.json({ versions: (await versions(t, u, p)).map(v => ({ id: v.id, at: v.at, actor: v.actor, title: v.data.title, category: v.data.category, template: v.data.template })) }); });
savedPrompts.post('/:id/versions/:vid', async c => {
  const { t, u, p } = await changing(c), v = (await versions(t, u, p)).find(x => x.id === c.req.param('vid')); if (!v) throw fail('That version isn’t there.', 404);
  await keepVersion(t.db, 'workspace_prompts', p.id, 'edit', t.actor, 'Before putting back earlier words');   // the words come back; who can use it stays as it is now
  await t.db.prepare('UPDATE workspace_prompts SET title=?, category=?, template=?, updated_at=? WHERE id=?').bind(v.data.title, v.data.category ?? '', v.data.template, now(), p.id).run();
  return c.json({ ok: true });
});

/** Made-up ones for the public demo: anyone looking around sees what sharing looks like. */
export async function ensureSamplePrompts(db: D1Database, companyId: string) {
  const at = now(), P: [string, string, string, string, See, string[]][] = [
    ['wp-sample-1', 'Quote follow-up', 'Sales', 'Write a short, friendly follow-up to [customer name] about the quote we sent on [date]. Mention what the quote covers, ask if anything is holding it up, and offer a call this week.', 'roles', ['sales', 'office']],
    ['wp-sample-2', 'Monday look-ahead', 'Planning', 'List this week’s jobs by day with the customer, the place and who is on each. Then list anything that could hold one up: no one booked, a certificate that runs out, or a part we are short of.', 'everyone', []],
    ['wp-sample-3', 'Explain a delay to a customer', 'Customers', 'Write a message to [customer name] explaining that [job or order] is delayed because of [reason]. Say the new date is [new date], own it plainly, and don’t promise anything else.', 'everyone', []],
  ];
  for (const [id, title, category, template, see, roles] of P) await db.prepare(`INSERT INTO workspace_prompts (id,company_id,created_by,by_name,title,category,template,visibility,allowed_roles,sample,created_at,updated_at) VALUES (?,?,'sample',?,?,?,?,?,?,1,?,?) ON CONFLICT (id) DO UPDATE SET title=excluded.title, category=excluded.category, template=excluded.template, visibility=excluded.visibility, allowed_roles=excluded.allowed_roles`).bind(id, companyId, `${AGENT} example`, title, category, template, see, JSON.stringify(roles), at, at).run();
}
