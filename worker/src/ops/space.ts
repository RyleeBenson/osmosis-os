// The shared space: team channels (each visible to the roles that need it, with threads, photos and @mentions)
// and comment threads on every record (job, ticket, truck, customer, invoice, person). Each comment says which
// roles can read it; "customer" means the customer the record belongs to, through their portal.
import { keepVersion } from './versions';
import { mayTouchTicket } from './tickets';
import { Hono, type Context } from 'hono';
import type { Env, User } from '../env';
import { need, can, demoMembers, type Tenant, type Role, isCrew } from './tenant';
import { pushToUser } from '../push';
import { claude, newMeter } from '../ai';
import { ownTalk } from './custom';
import { checkAttachments, saveAttachments, attachmentsFor, attachmentFile, filesOf, dropFiles } from './attach';
import { typed, words } from '../asktext';
import { sampleKind } from './sample-service';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
const T = (c: Context<Ctx>) => c.get('tenant');
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
const nowIso = () => new Date().toISOString();
const str = typed;
export const ROLES = ['owner', 'dispatcher', 'office', 'field', 'supervisor', 'sales', 'manager'];
const ENTITIES = ['job', 'ticket', 'unit', 'customer', 'invoice', 'person', 'facility', 'site', 'pad', 'well', 'lsd', 'yard', 'record', 'view'];
const okPhoto = (p: unknown) => typeof p === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(p) && p.length < 900_000;

export const DEFAULT_CHANNELS: [string, string, string[]][] = [
  ['dispatch', 'Today’s work, changes, who’s where', ['owner', 'dispatcher', 'office', 'field']],
  ['shop', 'Trucks, repairs, parts, pre-trip defects', ['owner', 'dispatcher', 'field']],
  ['safety', 'Near misses, hazards, site alerts. Everyone sees this.', ['owner', 'dispatcher', 'office', 'field', 'supervisor', 'sales']],
  ['office', 'Billing, payroll, customers, paperwork', ['owner', 'office', 'dispatcher']],
  ['sales', 'Leads, quotes, customer visits', ['owner', 'sales', 'office']],
  ['announcements', 'Company news from the owner and office', ['owner', 'dispatcher', 'office', 'field', 'supervisor', 'sales']],
];
export async function ensureChannels(db: D1Database, sample = false) {
  if (((await db.prepare('SELECT COUNT(*) n FROM channels').first<{ n: number }>())?.n ?? 0) > 0) return;
  const now = nowIso();
  await db.batch(DEFAULT_CHANNELS.map(([name, d, roles], i) => db.prepare('INSERT INTO channels (id,name,description,roles,sort,sample,created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(`ch-${name}`, name, d, JSON.stringify(roles), i, sample ? 1 : 0, now)));
}

/** Company members who can be @mentioned, with their role. */
export async function members(env: Env, t: Tenant) {
  return (await env.DB.prepare(`SELECT u.id, u.name, m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=?${demoMembers(t)} AND m.role<>'customer' AND u.name<>'' ORDER BY u.name`).bind(t.company.id).all<any>()).results;
}
/** Find @First Last / @First mentions; notify those people if they can see the place it was posted. */
async function mentions(env: Env, t: Tenant, body: string, canSee: (role: string, id: string) => boolean | Promise<boolean>, title: string, url: string, fromUser: string, item: string, missed?: string[]) {
  if (!body.includes('@') || t.viewing) return [];
  const list = await members(env, t); const hit = new Set<string>();
  const low = body.toLowerCase();
  for (const m of list) {
    const full = m.name.toLowerCase(), first = full.split(' ')[0];
    if (low.includes('@' + full) || (new RegExp(`@${first.replace(/[^a-z]/g, '')}\\b`).test(low) && list.filter(x => x.name.toLowerCase().split(' ')[0] === first).length === 1)) hit.add(m.id);
  }
  if (low.includes('@everyone') && ['owner', 'office'].includes(t.role)) for (const m of list) hit.add(m.id);
  const out: string[] = [];
  for (const id of hit) { const m = list.find(x => x.id === id)!; if (id === fromUser) continue; if (!await canSee(m.role, id)) { missed?.push(m.name); continue; } 
    // Kept on their Alerts screen too, so it lands even when their phone's notifications are off.
    const pushed = await pushToUser(env, id, { title, body: body.slice(0, 120), url }).catch(() => 0);
    await t.db.prepare(`INSERT INTO alert_runs (id,alert_id,user_id,item,title,body,url,pushed,created_at) VALUES (?,'mention',?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).bind(nid('ar'), id, item, title.slice(0, 200), body.slice(0, 300), url, pushed, nowIso()).run();
    out.push(m.name);
  }
  return out;
}

/** A message taken back leaves the Alerts screen of the people it named. */
const unsay = (t: Tenant, item: string) => t.db.prepare(`DELETE FROM alert_runs WHERE alert_id='mention' AND item=?`).bind(item).run();

export const space = new Hono<Ctx>();
space.use('*', async (c, next) => { const t = T(c); if (t.role === 'customer') return c.json({ error: 'Not available in the customer portal.' }, 403); await next(); });

// `others` are people on the crew list with no sign-in: they cannot be messaged, and the picker says so by name
// instead of finding nobody (desktop-app finding, 2026-12-06).
space.get('/members', async c => {
  const t = T(c); const list = await members(c.env, t);
  const linked = new Set((await c.env.DB.prepare('SELECT person_id FROM memberships WHERE company_id=? AND person_id IS NOT NULL').bind(t.company.id).all<any>()).results.map(r => r.person_id));
  const names = new Set(list.map(m => String(m.name).toLowerCase()));
  const others = (await t.db.prepare(`SELECT id, name, position FROM people WHERE status='active' ORDER BY name LIMIT 300`).all<any>().catch(() => ({ results: [] as any[] }))).results.filter(p => !linked.has(p.id) && !names.has(String(p.name).toLowerCase())).map(p => ({ id: p.id, name: p.name, position: p.position ?? '' }));
  return c.json({ members: list.map(m => ({ id: m.id, name: m.name, role: m.role })), others, me: c.get('user').id, canInvite: can(t.role, 'people.write') });
});
// A conversation between named people is private to them: the owner does not see it unless they are in it.
export const memberIds = (ch: any): string[] => { try { const v = JSON.parse(ch.members || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
export const isDirect = (ch: any) => ch.kind === 'dm' || ch.kind === 'group';
export const sees = (t: Tenant, userId: string, ch: any) => isDirect(ch) ? memberIds(ch).includes(userId) : t.role === 'owner' || JSON.parse(ch.roles).includes(t.role);

space.get('/channels', async c => {
  const t = T(c); const db = t.db; const u = c.get('user'); await ensureChannels(db);
  const rows = (await db.prepare('SELECT * FROM channels ORDER BY sort, name').all<any>()).results.filter(ch => sees(t, u.id, ch));
  const names = new Map((await members(c.env, t)).map(m => [m.id, m.name]));
  const reads = new Map((await db.prepare('SELECT channel_id, last_at FROM space_reads WHERE user_id=?').bind(u.id).all<any>()).results.map(r => [r.channel_id, r.last_at]));
  const out = await Promise.all(rows.map(async ch => {
    const last = await db.prepare('SELECT author, body, created_at FROM posts WHERE channel_id=? ORDER BY created_at DESC LIMIT 1').bind(ch.id).first<any>();
    const unread = (await db.prepare('SELECT COUNT(*) n FROM posts WHERE channel_id=? AND created_at > ? AND user_id<>?').bind(ch.id, reads.get(ch.id) ?? '1970', u.id).first<{ n: number }>())?.n ?? 0;
    const ids = memberIds(ch); const others = ids.filter(i => i !== u.id).map(i => names.get(i) ?? 'Someone');
    return { ...ch, kind: ch.kind ?? 'channel', members: ids, people: ids.map(i => names.get(i) ?? 'Someone'), title: ch.kind === 'dm' ? others[0] ?? 'Just you' : ch.kind === 'group' ? ch.name || others.join(', ') : ch.name, roles: JSON.parse(ch.roles), last, unread };
  }));
  return c.json({ channels: out, can_manage: ['owner', 'office'].includes(t.role), roles: ROLES });
});
space.get('/unread', async c => {
  const t = T(c); const db = t.db; const u = c.get('user'); await ensureChannels(db);
  const chs = (await db.prepare('SELECT * FROM channels').all<any>()).results.filter(ch => sees(t, u.id, ch)).map(x => x.id);
  if (!chs.length) return c.json({ unread: 0 });
  const r = await db.prepare(`SELECT COUNT(*) n FROM posts p LEFT JOIN space_reads r ON r.channel_id=p.channel_id AND r.user_id=? WHERE p.channel_id IN (${chs.map(() => '?').join(',')}) AND p.user_id<>? AND p.created_at > COALESCE(r.last_at, '1970')`).bind(u.id, ...chs, u.id).first<{ n: number }>();
  return c.json({ unread: r?.n ?? 0 });
});
space.post('/channels', async c => {
  const t = T(c); if (!['owner', 'office'].includes(t.role)) throw Object.assign(new Error('Only owners and office can add channels.'), { status: 403 });
  const b = await c.req.json<any>(); const name = str(b.name, 30).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
  if (!name) throw new Error('Name the channel.');
  const roles = (b.roles ?? []).filter((r: string) => ROLES.includes(r)); if (!roles.includes('owner')) roles.unshift('owner');
  const id = b.id ?? `ch-${name}-${crypto.randomUUID().slice(0, 4)}`;
  if (b.id) await t.db.prepare(`UPDATE channels SET name=?, description=?, roles=? WHERE id=? AND kind='channel'`).bind(name, words(b.description), JSON.stringify(roles), b.id).run();
  else await t.db.prepare('INSERT INTO channels (id,name,description,roles,sort,created_at) VALUES (?,?,?,?,99,?)').bind(id, name, words(b.description), JSON.stringify(roles), nowIso()).run();
  return c.json({ id });
});
// Start (or reopen) a conversation with one person or a group. The same set of people always gets the same one.
space.post('/direct', async c => {
  const t = T(c); const u = c.get('user'); const b = await c.req.json<{ user_ids?: string[]; name?: string }>();
  if (t.viewing) throw Object.assign(new Error('Stop viewing as someone else to start a conversation.'), { status: 403 });
  const all = await members(c.env, t); if (!all.some(m => m.id === u.id)) throw Object.assign(new Error('Only people in this company can start a conversation.'), { status: 403 });
  const ids = [...new Set([u.id, ...(Array.isArray(b.user_ids) ? b.user_ids.map(String) : [])])].sort();
  if (ids.length < 2) throw new Error('Pick who to message.'); if (ids.length > 200) throw new Error('A group holds up to 200 people. Use a channel for more.');
  if (!ids.every(i => all.some(m => m.id === i))) throw Object.assign(new Error('Pick people from this company.'), { status: 400 });
  const key = JSON.stringify(ids); const kind = ids.length === 2 ? 'dm' : 'group';
  const ex = await t.db.prepare(`SELECT id FROM channels WHERE kind IN ('dm','group') AND members=?`).bind(key).first<any>(); if (ex) return c.json({ id: ex.id, existed: true });
  const id = `dm-${crypto.randomUUID().slice(0, 10)}`;
  await t.db.prepare('INSERT INTO channels (id,name,description,roles,sort,created_at,kind,members) VALUES (?,?,?,?,?,?,?,?)').bind(id, kind === 'group' ? str(b.name, 40) : '', '', '[]', 200, nowIso(), kind, key).run();
  return c.json({ id, existed: false });
});
async function channelFor(t: Tenant, id: string, userId: string) {
  const ch = await t.db.prepare('SELECT * FROM channels WHERE id=?').bind(id).first<any>();
  if (!ch || !sees(t, userId, ch)) throw Object.assign(new Error('Channel not found'), { status: 404 });
  return { ...ch, roles: JSON.parse(ch.roles) as string[] };
}
const postOut = (p: any) => ({ ...p, photo: p.photo ? `/api/ops/space/posts/${p.id}/photo` : '' });
space.get('/channels/:id/posts', async c => {
  const t = T(c); const ch = await channelFor(t, c.req.param('id'), c.get('user').id); const before = c.req.query('before') ?? '9999';
  const rows = (await t.db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM posts r WHERE r.parent_id=p.id) replies, (SELECT MAX(created_at) FROM posts r WHERE r.parent_id=p.id) last_reply FROM posts p WHERE p.channel_id=? AND p.parent_id IS NULL AND p.created_at < ? ORDER BY p.created_at DESC LIMIT 60`).bind(ch.id, before).all<any>()).results;
  await t.db.prepare('INSERT OR REPLACE INTO space_reads (user_id,channel_id,last_at) VALUES (?,?,?)').bind(c.get('user').id, ch.id, nowIso()).run();
  const att = await attachmentsFor(t, 'post', rows.map(r => r.id), '/api/ops/space/files');
  return c.json({ channel: ch, posts: rows.reverse().map(p => ({ ...postOut(p), attachments: att[p.id] ?? [] })), me: c.get('user').id });
});
space.get('/posts/:id/thread', async c => {
  const t = T(c); const p = await t.db.prepare('SELECT * FROM posts WHERE id=?').bind(c.req.param('id')).first<any>(); if (!p) throw new Error('Not found');
  await channelFor(t, p.channel_id, c.get('user').id);
  const replies = (await t.db.prepare('SELECT * FROM posts WHERE parent_id=? ORDER BY created_at').bind(p.id).all<any>()).results;
  const att = await attachmentsFor(t, 'post', [p.id, ...replies.map(r => r.id)], '/api/ops/space/files'); const out = (x: any) => ({ ...postOut(x), attachments: att[x.id] ?? [] });
  return c.json({ post: out(p), replies: replies.map(out) });
});
space.post('/channels/:id/posts', async c => {
  const t = T(c); const u = c.get('user'); const ch = await channelFor(t, c.req.param('id'), c.get('user').id);
  const b = await c.req.json<{ body?: string; parent_id?: string; photo?: string; link?: string; attachments?: unknown }>();
  const files = checkAttachments(b.attachments);
  const body = words(b.body); if (!body && !okPhoto(b.photo) && !files.length) throw new Error('Write something or attach something.');
  if (ch.name === 'announcements' && !b.parent_id && !['owner', 'office'].includes(t.role)) throw Object.assign(new Error('Only the owner and office post announcements. Reply in the thread instead.'), { status: 403 });
  if (b.parent_id && !(await t.db.prepare('SELECT 1 FROM posts WHERE id=? AND channel_id=?').bind(b.parent_id, ch.id).first())) throw new Error('Thread not found');
  const id = nid('po');
  await t.db.prepare('INSERT INTO posts (id,channel_id,parent_id,user_id,author,author_role,body,photo,link,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(id, ch.id, b.parent_id || null, u.id, t.actor, t.role, body, okPhoto(b.photo) ? b.photo : '', str(b.link, 60), nowIso()).run();
  try { await saveAttachments(c.env, t, u.id, 'post', id, files); } catch (e) { await t.db.prepare('DELETE FROM attachments WHERE owner=? AND owner_id=?').bind('post', id).run(); await t.db.prepare('DELETE FROM posts WHERE id=?').bind(id).run(); throw e; }
  await t.db.prepare('INSERT OR REPLACE INTO space_reads (user_id,channel_id,last_at) VALUES (?,?,?)').bind(u.id, ch.id, nowIso()).run();
  const direct = isDirect(ch); const inIt = memberIds(ch);
  const told = direct ? [] : await mentions(c.env, t, body, r => r === 'owner' || ch.roles.includes(r), `${t.actor} in #${ch.name}`, `/team/${ch.id}${b.parent_id ? `?thread=${b.parent_id}` : ''}`, u.id, id);
  // A message between people reaches the others in the conversation straight away.
  if (direct && !t.viewing) for (const m of inIt) if (m !== u.id) await pushToUser(c.env, m, { title: t.actor, body: body.slice(0, 120) || 'Sent an attachment', url: `/team/${ch.id}` }).catch(() => 0);
  // Safety posts and announcements reach everyone in the channel straight away.
  if (!t.viewing && !b.parent_id && ['safety', 'announcements'].includes(ch.name)) {
    const all = (await c.env.DB.prepare(`SELECT user_id, role FROM memberships WHERE company_id=? AND role<>'customer'`).bind(t.company.id).all<any>()).results;
    for (const m of all) if (m.user_id !== u.id && ch.roles.includes(m.role)) await pushToUser(c.env, m.user_id, { title: `#${ch.name}: ${t.actor}`, body: body.slice(0, 120) || 'Photo', url: `/team/${ch.id}` }).catch(() => 0);
  }
  return c.json({ id, told });
});
// "Catch me up": a short rundown of the last messages in one channel, conversation or thread. The server reads the
// messages itself, so the model only ever sees what this person can read. Nothing is posted or saved.
space.post('/channels/:id/rundown', async c => {
  const t = T(c); const ch = await channelFor(t, c.req.param('id'), c.get('user').id); const b = await c.req.json<{ thread?: string }>().catch(() => ({} as { thread?: string }));
  const rows = b.thread
    ? (await t.db.prepare('SELECT id, author, body, created_at FROM posts WHERE channel_id=? AND (id=? OR parent_id=?) ORDER BY created_at').bind(ch.id, b.thread, b.thread).all<any>()).results
    : (await t.db.prepare('SELECT id, author, body, created_at FROM posts WHERE channel_id=? ORDER BY created_at DESC LIMIT 80').bind(ch.id).all<any>()).results.reverse();
  if (rows.length < 2) return c.json({ answer: 'There is not enough here to sum up yet.', messages: rows.length });
  const att = await attachmentsFor(t, 'post', rows.map(r => r.id), '');
  const text = rows.map(r => `[${String(r.created_at).slice(0, 16).replace('T', ' ')}] ${r.author}: ${r.body || '(no words)'}${att[r.id]?.length ? ` [attached: ${att[r.id].map(a => `${a.kind} "${a.name}"`).join(', ')}]` : ''}`).join('\n').slice(-12000);
  // Asked for as a list of lines through a tool, so it cannot stop mid-sentence or come back with list dashes and
  // stars for the screen to show raw (desktop-app finding, 2026-12-06).
  const r = await claude(c.env, newMeter(), 'sr-haiku', { max_tokens: 900,
    system: 'You catch a busy teammate up on a team conversation. Use ONLY the messages given; never add a fact, name, time or number that is not in them. Plain words, no emoji, no headings, no markdown, no list dashes or stars. Up to 6 short, complete lines: what was decided, what is still open, who owes what, and any files or records that were attached (by name). If nothing was decided, say so. Never guess whether someone is a man or a woman: use the person\'s name, or "they". Never write he, she, him, her, his or hers unless a message itself uses that word for the person.',
    tools: [{ name: 'rundown', description: 'The catch-up, one complete sentence per line', input_schema: { type: 'object', properties: { lines: { type: 'array', items: { type: 'string' } } }, required: ['lines'] } }],
    tool_choice: { type: 'tool', name: 'rundown' },
    messages: [{ role: 'user', content: text }] });
  const x = r.content.find((p: any) => p.type === 'tool_use')?.input;
  const lines = (Array.isArray(x?.lines) ? x.lines : []).map((l: any) => String(l).replace(/^\s*(?:[-*•–—]+|\d+[.)])\s*/, '').replace(/\*\*|__|`/g, '').trim().slice(0, 500)).filter(Boolean).slice(0, 8);
  if (!lines.length) throw Object.assign(new Error('The rundown came back empty. Try again.'), { status: 400 });
  return c.json({ answer: lines.join('\n'), lines, messages: rows.length });
});
space.delete('/posts/:id', async c => {
  const t = T(c); const p = await t.db.prepare('SELECT * FROM posts WHERE id=?').bind(c.req.param('id')).first<any>(); if (!p) throw new Error('Not found');
  await channelFor(t, p.channel_id, c.get('user').id);
  if (p.user_id !== c.get('user').id && t.role !== 'owner') throw Object.assign(new Error('You can only remove your own posts.'), { status: 403 });
  for (const x of (await t.db.prepare('SELECT id FROM posts WHERE id=? OR parent_id=?').bind(p.id, p.id).all<any>()).results) await unsay(t, x.id);
  // Edits keep history (Rylee, 2026-12-07): a post in a shared channel is copied with its replies and attachment rows,
  // and its files stay. Direct and group messages are private to the people in them, so removing one removes it.
  const ch = await t.db.prepare('SELECT kind FROM channels WHERE id=?').bind(p.channel_id).first<any>();
  if ((ch?.kind ?? 'channel') === 'channel') {
    const replies = (await t.db.prepare('SELECT * FROM posts WHERE parent_id=?').bind(p.id).all<any>()).results;
    const atts = (await t.db.prepare(`SELECT * FROM attachments WHERE owner='post' AND owner_id IN (SELECT id FROM posts WHERE id=? OR parent_id=?)`).bind(p.id, p.id).all<any>()).results;
    await keepVersion(t.db, 'posts', p.id, 'remove', t.actor, 'Removed from the team channel', { posts: replies, attachments: atts });
    await t.db.batch([t.db.prepare(`DELETE FROM attachments WHERE owner='post' AND owner_id IN (SELECT id FROM posts WHERE id=? OR parent_id=?)`).bind(p.id, p.id), t.db.prepare('DELETE FROM posts WHERE id=? OR parent_id=?').bind(p.id, p.id)]);
    return c.json({ ok: true });
  }
  const pf = await filesOf(t.db, 'post', (await t.db.prepare('SELECT id FROM posts WHERE id=? OR parent_id=?').bind(p.id, p.id).all<any>()).results.map(r => r.id));
  await t.db.batch([t.db.prepare(`DELETE FROM attachments WHERE owner='post' AND owner_id IN (SELECT id FROM posts WHERE id=? OR parent_id=?)`).bind(p.id, p.id), t.db.prepare('DELETE FROM posts WHERE id=? OR parent_id=?').bind(p.id, p.id)]); await dropFiles(c.env, t.db, pf); return c.json({ ok: true });
});
// "Find a file": files and photos sent in chat and on record comments, by name or by the words sent with them.
// Only what this person can already open: their channels and conversations, and comments their role can read.
const RECORD_LINK: Record<string, string> = { job: '/jobs/', ticket: '/tickets/', unit: '/fleet/', customer: '/customers/', invoice: '/invoices/', person: '/people/' };
space.get('/find-files', async c => {
  const t = T(c); const u = c.get('user'); if (t.role === 'customer') throw Object.assign(new Error('Not found'), { status: 404 });
  const q = String(c.req.query('q') ?? '').trim().toLowerCase().slice(0, 60); const from = String(c.req.query('from') ?? '').trim().toLowerCase().slice(0, 40);
  const words = q.split(/\s+/).filter(w => w.length > 1).slice(0, 5);
  const hit = (...text: unknown[]) => { const hay = text.map(x => String(x ?? '')).join(' ').toLowerCase(); return words.every(w => hay.includes(w)); };
  const by = (author: unknown) => !from || String(author ?? '').toLowerCase().includes(from);
  const out: any[] = [];
  const chans = new Map((await t.db.prepare('SELECT * FROM channels').all<any>()).results.filter(ch => sees(t, u.id, ch)).map(ch => [ch.id, ch]));
  const names = new Map((await members(c.env, t)).map(m => [m.id, m.name]));
  const posts = (await t.db.prepare(`SELECT a.id, a.kind, a.name, a.detail, a.created_at, p.id post_id, p.parent_id, p.channel_id, p.author, p.body FROM attachments a JOIN posts p ON p.id=a.owner_id WHERE a.owner='post' AND a.file_id IS NOT NULL ORDER BY a.created_at DESC LIMIT 400`).all<any>()).results;
  for (const r of posts) {
    const ch = chans.get(r.channel_id); if (!ch || !by(r.author) || !hit(r.name, r.body, r.author, r.kind === 'photo' ? 'photo picture' : 'file pdf')) continue;
    const where = isDirect(ch) ? (ch.name || `Messages with ${memberIds(ch).filter(i => i !== u.id).map(i => names.get(i) ?? 'someone').join(', ')}`) : `#${ch.name}`;
    out.push({ name: r.name, kind: r.kind, detail: r.detail, sent_by: r.author, sent_at: r.created_at, where, with_words: String(r.body ?? '').slice(0, 140), open: `/api/ops/space/files/${r.id}`, link: `/team/${ch.id}?thread=${r.parent_id ?? r.post_id}` });
  }
  const notes = (await t.db.prepare(`SELECT a.id, a.kind, a.name, a.detail, a.created_at, x.entity, x.entity_id, x.author, x.body, x.visibility FROM attachments a JOIN comments x ON x.id=a.owner_id AND x.deleted=0 WHERE a.owner='comment' AND a.file_id IS NOT NULL ORDER BY a.created_at DESC LIMIT 400`).all<any>()).results;
  const open = new Map<string, boolean>();
  for (const r of notes) {
    if (!(t.role === 'owner' || JSON.parse(r.visibility).includes(t.role)) || !by(r.author) || !hit(r.name, r.body, r.author, r.entity, r.kind === 'photo' ? 'photo picture' : 'file pdf')) continue;
    const key = `${r.entity}:${r.entity_id}`; if (!open.has(key)) open.set(key, await mayOpen(c, r.entity, r.entity_id)); if (!open.get(key)) continue;
    out.push({ name: r.name, kind: r.kind, detail: r.detail, sent_by: r.author, sent_at: r.created_at, where: `Comment on a ${r.entity === 'unit' ? 'truck' : r.entity}`, with_words: String(r.body ?? '').slice(0, 140), open: `/api/ops/comments/file/${r.id}`, link: r.entity === 'record' || r.entity === 'view' ? (await ownTalk(c, r.entity, r.entity_id))?.link ?? '' : RECORD_LINK[r.entity] ? `${RECORD_LINK[r.entity]}${r.entity_id}` : '' });
  }
  out.sort((a, b) => String(b.sent_at).localeCompare(String(a.sent_at)));
  return c.json({ q, from, count: out.length, files: out.slice(0, 20), searched: 'Files and photos sent in team chat, messages and record comments that you can open.' });
});
space.get('/files/:aid', async c => {
  const t = T(c); const a = await t.db.prepare(`SELECT a.file_id, a.name, p.channel_id FROM attachments a JOIN posts p ON p.id=a.owner_id WHERE a.id=? AND a.owner='post'`).bind(c.req.param('aid')).first<any>(); if (!a) return c.text('Not found', 404);
  await channelFor(t, a.channel_id, c.get('user').id); return attachmentFile(c.env, t, a, c.req.raw);
});
space.get('/posts/:id/photo', async c => {
  const t = T(c); const p = await t.db.prepare('SELECT channel_id, photo FROM posts WHERE id=?').bind(c.req.param('id')).first<any>(); if (!p?.photo) return c.text('Not found', 404);
  await channelFor(t, p.channel_id, c.get('user').id); return img(p.photo);
});

// ---------- comments on records ----------
/** Can this person open the record at all? (Field: jobs/tickets they're crewed on, any truck. Sales: customers, jobs.) */
export async function mayOpen(c: Context<Ctx>, entity: string, id: string) {
  const t = T(c); if (entity === 'record' || entity === 'view') return !!(await ownTalk(c, entity, id));   // first: a private list stays private from dispatch and office too
  // A manager opens what office opens (0000126 added the role; comments had been left out, so job comments said Not found).
  if (['owner', 'dispatcher', 'office', 'manager'].includes(t.role)) return true;
  // Crew notes on a facility or site (gate codes, road, hazards) are for everyone who drives there.
  if (['facility', 'site', 'pad', 'well', 'lsd', 'yard'].includes(entity)) return isCrew(t.role) || t.role === 'sales';
  const db = t.db;
  if (t.role === 'customer') {
    if (entity === 'job') return !!(await db.prepare('SELECT 1 FROM jobs WHERE id=? AND customer_id=?').bind(id, t.customerId).first());
    if (entity === 'ticket') return !!(await db.prepare(`SELECT 1 FROM field_tickets WHERE id=? AND customer_id=? AND status NOT IN ('draft','void')`).bind(id, t.customerId).first());
    if (entity === 'invoice') return !!(await db.prepare(`SELECT 1 FROM invoices WHERE id=? AND customer_id=? AND status IN ('sent','paid')`).bind(id, t.customerId).first());
    return false;
  }
  if (isCrew(t.role)) {
    if (entity === 'unit') return true;
    if (entity === 'person') return id === t.personId;
    const jobId = entity === 'job' ? id : entity === 'ticket' ? (await db.prepare('SELECT job_id, crew FROM field_tickets WHERE id=?').bind(id).first<any>())?.job_id : null;
    if (entity === 'ticket') return mayTouchTicket(t, id);   // same rule as the ticket list (by person id, never by name)
    return !!(jobId && await db.prepare('SELECT 1 FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE b.job_id=? AND cr.person_id=?').bind(jobId, t.personId).first());
  }
  if (t.role === 'sales') return ['customer', 'job', 'unit'].includes(entity);
  return false;
}
export const comments = new Hono<Ctx>();
const commentOut = (x: any, me: string) => ({ id: x.id, author: x.author, author_role: x.author_role, body: x.body, photo: x.photo ? `/api/ops/comments/photo/${x.id}` : '', visibility: JSON.parse(x.visibility), created_at: x.created_at, mine: x.user_id === me });
comments.get('/file/:aid', async c => {
  const t = T(c); const a = await t.db.prepare(`SELECT a.file_id, a.name, x.entity, x.entity_id, x.visibility FROM attachments a JOIN comments x ON x.id=a.owner_id AND x.deleted=0 WHERE a.id=? AND a.owner='comment'`).bind(c.req.param('aid')).first<any>();
  if (!a || !(await mayOpen(c, a.entity, a.entity_id)) || !(t.role === 'owner' || JSON.parse(a.visibility).includes(t.role))) return c.text('Not found', 404);
  return attachmentFile(c.env, t, a, c.req.raw);
});
comments.get('/photo/:id', async c => {
  const t = T(c); const x = await t.db.prepare('SELECT * FROM comments WHERE id=? AND deleted=0').bind(c.req.param('id')).first<any>();
  if (!x?.photo || !(await mayOpen(c, x.entity, x.entity_id)) || !(t.role === 'owner' || JSON.parse(x.visibility).includes(t.role))) return c.text('Not found', 404);
  return img(x.photo);
});
comments.get('/:entity/:id', async c => {
  const t = T(c); const { entity, id } = c.req.param();
  if (!ENTITIES.includes(entity) || !(await mayOpen(c, entity, id))) throw Object.assign(new Error('Not found'), { status: 404 });
  const rows = (await t.db.prepare('SELECT * FROM comments WHERE entity=? AND entity_id=? AND deleted=0 ORDER BY created_at').bind(entity, id).all<any>()).results;
  const visible = rows.filter(x => t.role === 'owner' || JSON.parse(x.visibility).includes(t.role));
  const att = await attachmentsFor(t, 'comment', visible.map(x => x.id), t.role === 'customer' ? '/api/ops/portal/comments/file' : '/api/ops/comments/file');
  // A customer never gets a link into the staff side: record links are for the team.
  const forMe = (id: string) => (att[id] ?? []).filter(a => t.role !== 'customer' || a.kind === 'photo' || a.kind === 'file');
  return c.json({ comments: visible.map(x => ({ ...commentOut(x, c.get('user').id), attachments: forMe(x.id) })), role: t.role, customerCan: ['job', 'ticket', 'invoice'].includes(entity), listOnly: entity === 'record' || entity === 'view' });
});
comments.post('/:entity/:id', async c => {
  const t = T(c); const u = c.get('user'); const { entity, id } = c.req.param();
  if (!ENTITIES.includes(entity) || !(await mayOpen(c, entity, id))) throw Object.assign(new Error('Not found'), { status: 404 });
  const b = await c.req.json<{ body?: string; photo?: string; visibility?: string[]; attachments?: unknown }>();
  const files = checkAttachments(b.attachments);
  const body = words(b.body); if (!body && !okPhoto(b.photo) && !files.length) throw new Error('Write something or attach something.');
  const own = entity === 'record' || entity === 'view' ? await ownTalk(c, entity, id) : null;
  let vis: string[];
  if (own) vis = [...ROLES];   // the list's own sharing decides, checked every time it is read
  else if (t.role === 'customer') vis = ['owner', 'dispatcher', 'office', 'field', 'supervisor', 'customer'];
  else {
    vis = (b.visibility ?? ['owner', 'dispatcher', 'office', 'field', 'supervisor', 'sales']).filter(r => [...ROLES, 'customer'].includes(r));
    if (!vis.includes('owner')) vis.unshift('owner'); if (!vis.includes(t.role)) vis.push(t.role);
    if (vis.includes('customer') && !['job', 'ticket', 'invoice'].includes(entity)) vis = vis.filter(r => r !== 'customer');
  }
  const cid = nid('cm');
  await t.db.prepare('INSERT INTO comments (id,entity,entity_id,user_id,author,author_role,body,photo,visibility,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(cid, entity, id, u.id, t.actor, t.role, body, okPhoto(b.photo) ? b.photo : '', JSON.stringify(vis), nowIso()).run();
  try { await saveAttachments(c.env, t, u.id, 'comment', cid, files); } catch (e) { await t.db.prepare('DELETE FROM attachments WHERE owner=? AND owner_id=?').bind('comment', cid).run(); await t.db.prepare('DELETE FROM comments WHERE id=?').bind(cid).run(); throw e; }
  const url = own ? own.link : ['pad', 'well', 'lsd', 'yard'].includes(entity) ? `/sitemap?kind=${entity}&id=${encodeURIComponent(id)}` : entity === 'facility' ? `/sitemap?kind=fac&id=${encodeURIComponent(id)}` : entity === 'site' ? `/sitemap?kind=site&id=${encodeURIComponent(id)}` : entity === 'job' ? `/jobs/${id}` : entity === 'ticket' ? `/tickets/${id}` : entity === 'unit' ? `/fleet/${id}` : entity === 'customer' ? `/customers/${id}` : entity === 'invoice' ? `/invoices/${id}` : `/people/${id}`;
  const missed: string[] = [];
  const told = await mentions(c.env, t, body, (r, who) => own ? can(r as Role, 'custom') && own.sees({ id: who, role: r as Role }) : vis.includes(r), own ? `${t.actor} mentioned you on ${own.name}`.slice(0, 110) : `${t.actor} mentioned you`, url, u.id, cid, missed);
  // A customer's comment always reaches dispatch and the office.
  if (t.role === 'customer' && !t.viewing) {
    const staff = (await c.env.DB.prepare(`SELECT user_id FROM memberships WHERE company_id=? AND role IN ('owner','dispatcher','office')`).bind(t.company.id).all<any>()).results;
    for (const s of staff) await pushToUser(c.env, s.user_id, { title: `${t.actor} commented`, body: body.slice(0, 120), url }).catch(() => 0);
  }
  return c.json({ id: cid, told, missed: own && !body.toLowerCase().includes('@everyone') ? missed : [] });
});
comments.delete('/:id', async c => {
  const t = T(c); const x = await t.db.prepare('SELECT * FROM comments WHERE id=?').bind(c.req.param('id')).first<any>(); if (!x) throw new Error('Not found');
  if (x.user_id !== c.get('user').id && t.role !== 'owner') throw Object.assign(new Error('You can only remove your own comments.'), { status: 403 });
  await t.db.prepare('UPDATE comments SET deleted=1 WHERE id=?').bind(x.id).run(); await unsay(t, x.id); return c.json({ ok: true });
});

function img(data: string) {
  const m = /^data:([^;]+);base64,(.*)$/.exec(data)!;
  return new Response(Uint8Array.from(atob(m[2]), ch => ch.charCodeAt(0)), { headers: { 'content-type': m[1], 'cache-control': 'private, max-age=86400' } });
}

/** Sample conversation for the demo company. */
export async function seedSampleSpace(t: Tenant, env: Env) {
  const db = t.db; await ensureChannels(db, true);
  if (((await db.prepare('SELECT COUNT(*) n FROM posts').first<{ n: number }>())?.n ?? 0) > 0) return;
  const people = (await db.prepare(`SELECT name FROM people WHERE status<>'inactive' ORDER BY name LIMIT 6`).all<any>()).results.map(p => p.name);
  const [a, b2, c2, d] = [people[0] ?? 'Dale', people[1] ?? 'Jordan', people[2] ?? 'Garrett', people[3] ?? 'Ryan'];
  const job = await db.prepare(`SELECT id, number FROM jobs WHERE status IN ('scheduled','dispatched','on_site') ORDER BY req_date LIMIT 1`).first<any>();
  const unit = await db.prepare(`SELECT id, unit_no FROM units WHERE status='out_of_service' LIMIT 1`).first<any>() ?? await db.prepare('SELECT id, unit_no FROM units LIMIT 1').first<any>();
  const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const svc = sampleKind(t.settings) === 'service';
  const P = (ch: string, author: string, role: string, body: string, h: number, parent: string | null = null, link = '') => { const id = nid('po'); return { id, st: db.prepare('INSERT INTO posts (id,channel_id,parent_id,user_id,author,author_role,body,photo,link,sample,created_at) VALUES (?,?,?,?,?,?,?,?,?,1,?)').bind(id, `ch-${ch}`, parent, 'sample', author, role, body, '', link, ago(h)) }; };
  const s1 = P('dispatch', 'Dispatch', 'dispatcher', `Morning all. ${job ? `${job.number} moved up to 06:30, ` : ''}${svc ? 'the scale house at Ridgeview wants us at the east gate, not the main office.' : 'lease road on the 10-09 battery is soft past the cattle guard, chain up before you go in.'}`, 20);
  const s2 = P('dispatch', a, 'field', svc ? 'Copy. At the east gate now.' : 'Copy. Chains on, at the gate now.', 19.5, s1.id);
  const s3 = P('dispatch', b2, 'field', svc ? 'First scale done, the plant wants the second one checked after lunch. Can we stretch the booking 2 h?' : 'Second load hauled, foreman wants one more after lunch. Can we stretch the booking 2 h?', 6, null, job ? `job:${job.id}` : '');
  const s4 = P('dispatch', 'Dispatch', 'dispatcher', 'Done, extended to 16:30 on the board. Put the extra hours on the ticket.', 5.6, s3.id);
  const s5 = P('shop', c2, 'field', `${unit?.unit_no ?? 'PU-903'} windshield crack is across the driver side now. Failed pre-trip, parked at the ${svc ? 'shop' : 'yard'}.`, 26, null, unit ? `unit:${unit.id}` : '');
  const s6 = P('shop', 'Shop', 'dispatcher', 'Glass booked for Monday 8am. It stays out of service until then.', 25, s5.id);
  const s7 = P('safety', d, 'field', svc ? 'Near miss: a loader backed toward the test weights while we were setting them on the scale deck. Spotter waved him off. Asked the site for a cone line.' : 'Near miss: pickup came around the blind corner on the lease road at Magpie 03-22 doing about 60. Asked the foreman for a sign.', 30);
  const s8 = P('safety', 'Owner', 'owner', svc ? 'Thanks for reporting it. Everyone: cones and a spotter around the weights on every truck scale job, no exceptions. Logged with the customer.' : 'Thanks for reporting it. Everyone: 30 km/h on lease roads, no exceptions. Logged with the customer.', 29, s7.id);
  const s9 = P('office', 'Office', 'office', 'Month end Friday. Any tickets still in draft, please get them signed today.', 8);
  const s10 = P('announcements', 'Owner', 'owner', 'Welcome to the team space. Use #dispatch for the day’s work, #shop for trucks, #safety for anything that could hurt someone. @mention people to ping their phone.', 72);
  await db.batch([s1, s2, s3, s4, s5, s6, s7, s8, s9, s10].map(x => x.st));
  // A few comments on records, one visible to the customer.
  if (job) await db.batch([
    db.prepare('INSERT INTO comments (id,entity,entity_id,user_id,author,author_role,body,photo,visibility,sample,created_at) VALUES (?,?,?,?,?,?,?,?,?,1,?)').bind(nid('cm'), 'job', job.id, 'sample', 'Dispatch', 'dispatcher', svc ? 'Sign in at the front desk. Ask for Grant, extension 3.' : 'Gate code 4417. Foreman is Rick, radio channel 3.', '', JSON.stringify(['owner', 'dispatcher', 'office', 'field']), ago(22)),
    db.prepare('INSERT INTO comments (id,entity,entity_id,user_id,author,author_role,body,photo,visibility,sample,created_at) VALUES (?,?,?,?,?,?,?,?,?,1,?)').bind(nid('cm'), 'job', job.id, 'sample', 'Dispatch', 'dispatcher', svc ? 'Technician is on the way, ETA 06:45. We’ll call when we’re at the door.' : 'Crew is on the way, ETA 06:45. We’ll call when we’re at the gate.', '', JSON.stringify(['owner', 'dispatcher', 'office', 'field', 'customer']), ago(21)),
  ]);
  void env;
}
export async function clearSampleSpace(db: D1Database) {
  await db.batch([db.prepare('DELETE FROM posts WHERE sample=1'), db.prepare('DELETE FROM comments WHERE sample=1')]);
}

/** Demo: crew notes on the facilities our customers' sites sit on, so a facility page shows what drivers know. */
export async function seedSampleSiteNotes(t: Tenant) {
  const db = t.db;
  if (((await db.prepare(`SELECT COUNT(*) n FROM comments WHERE entity='facility' AND sample=1`).first<{ n: number }>())?.n ?? 0) > 0) return;
  const sites = (await db.prepare(`SELECT facility_id FROM sites WHERE facility_id IS NOT NULL AND facility_id<>'' ORDER BY name LIMIT 8`).all<any>()).results;
  if (!sites.length) return;
  const people = (await db.prepare(`SELECT name FROM people WHERE status<>'inactive' ORDER BY name LIMIT 6`).all<any>()).results.map(p => p.name);
  const who = (i: number) => people[i % Math.max(people.length, 1)] ?? 'Crew';
  const notes: [string, string, number][] = [
    ['Access: gate code 4417. Chain on the second gate, combo is on the job card.', 'field', 30],
    ['Road: soft past the cattle guard after rain. Chain up or wait for the grader.', 'field', 52],
    ['Hazard: H2S monitor by the tank farm alarms on a south wind. Muster at the lease entrance, wind sock is on the flare stack.', 'field', 75],
    ['Tip: call the operator field office before entering. They want plate and unit number.', 'dispatcher', 120],
    ['Turnaround is tight for a tandem. Back in from the east side, the west approach has a culvert.', 'field', 200],
  ];
  const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const vis = JSON.stringify(['owner', 'dispatcher', 'office', 'field', 'supervisor', 'sales']);
  const st: D1PreparedStatement[] = [];
  sites.slice(0, 4).forEach((s: any, i: number) => {
    notes.slice(0, 3 + (i % 3)).forEach(([body, role, h], j) => {
      st.push(db.prepare('INSERT INTO comments (id,entity,entity_id,user_id,author,author_role,body,photo,visibility,sample,created_at) VALUES (?,?,?,?,?,?,?,?,?,1,?)')
        .bind(nid('cm'), 'facility', s.facility_id, 'sample', role === 'dispatcher' ? 'Dispatch' : who(i + j), role, body, '', vis, ago(h + i * 7)));
    });
  });
  if (st.length) await db.batch(st);
}
