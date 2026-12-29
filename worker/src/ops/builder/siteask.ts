// A question sent from a company's website (Rylee, 2026-12-23: people come in or call, nobody buys online). A stranger writes from a
// page we made but don't host, so nothing they send is trusted: it becomes one follow-up, in their own words, on the list of the
// person the owner picked, with the thing it is about attached. Nobody is answered by itself, and nothing about them goes anywhere else.
import { Hono } from 'hono';
import type { Env } from '../../env';
import { tenantFor } from '../../brief';
import { allow } from '../../guest';
import { pushToUser } from '../../push';
import { company, hashOf, readRaw, slow } from '../pages';
import { localToday } from '../sample';
import { members } from '../space';
import { permissions, type Tenant } from '../tenant';
import { nameOf } from './doubts';
import type { SiteInfo } from './site';
import { sitesOn } from './siteson';
import { siteFiles, siteOf } from './sitehost';

const fail = (m: string, status = 400) => Object.assign(new Error(m), { status, ours: true });
const line = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim().slice(0, n);
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
/** More than any real site gets in a day, so a flood never buries somebody's list. */
const DAY_MOST = 200, LONG = 3000;

/** Where a published site sends its questions. */
export function formAt(env: any, t: Tenant, tool: string): string {
  const base = String(env.PUBLIC_URL || env.APP_URL || '').replace(/\/+$/, ''); if (!/^https?:\/\//.test(base)) throw fail('The question form has no address to send to here.', 503);
  return `${base}/api/site-form/${encodeURIComponent(t.company.id)}~${encodeURIComponent(tool)}`;
}
/** Who can be given the questions: people whose role has the follow-ups list. */
export async function askable(env: Env, t: Tenant): Promise<{ id: string; name: string; role: string }[]> { return (await members(env, t)).filter((m: any) => permissions(m.role, t.settings).includes('tasks')); }
/** The person meant by an id, or by the name their papers give ("Ray"). Nobody when it could be two people. */
export function personFor(people: { id: string; name: string; role: string }[], said: unknown) {
  const s = line(said, 80).toLowerCase(); if (!s) return null; const hit = people.find(p => p.id.toLowerCase() === s) ?? people.find(p => p.name.toLowerCase() === s); if (hit) return hit;
  const first = people.filter(p => p.name.toLowerCase().split(' ')[0] === s.split(' ')[0]); return first.length === 1 && !s.includes(' ') ? first[0] : null;
}
/** The first that is still here and still has the list. An owner when none is, so a question is never lost. */
export const goesTo = (people: { id: string; name: string; role: string }[], ...picks: unknown[]) => { for (const p of picks) { const x = personFor(people, p); if (x) return x; } return people.find(p => p.role === 'owner') ?? null; };

export const siteForm = new Hono<{ Bindings: Env }>();
const wantsJson = (c: any) => /application\/json/.test(c.req.header('accept') ?? '');
/** For the page's own script, or a plain page for a browser that runs none. Any site may read the answer: it says nothing private. */
function answer(c: any, status: number, x: { said?: string; error?: string }, back = '') {
  const h = { 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'x-robots-tag': 'noindex' }; if (wantsJson(c)) return c.json(x.said ? { ok: true, ...x } : x, status, h);
  return c.html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${x.said ? 'Sent' : 'Not sent'}</title></head><body style="font:18px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 20px"><h1 style="font-size:1.6rem">${x.said ? 'Sent' : 'Not sent'}</h1><p>${esc(x.said ?? x.error ?? '')}</p>${back ? `<p><a href="${esc(back)}">Back to the website</a></p>` : '<p>Press Back to return to the website.</p>'}</body></html>`, status, h);
}
siteForm.onError((e, c) => { const s = (e as any).status ?? 500, own = s < 500 || (e as any).ours; if (!own) console.error('site question', e); return answer(c, s, { error: own ? e.message : 'That did not send. Try again in a minute, or call.' }); });
siteForm.post('/:key', async c => {
  await slow(c, 'site-ask', 20); const gone = () => fail('This form is not taking questions any more. Call instead.', 404), key = c.req.param('key') ?? '', [coId = '', tool = ''] = key.split('~'); if (!/^[\w-]{1,80}$/.test(coId) || !/^[\w-]{1,80}$/.test(tool)) throw gone();
  if (!/^application\/x-www-form-urlencoded\b/i.test(c.req.header('content-type') ?? '')) throw fail('That did not come through. Try again.', 415);
  const b = new URLSearchParams((await readRaw(c, 40_000)).toString('utf8')), x = await company(c.env, 'id', coId); if (!x || !sitesOn(c.env, x.co.id)) throw gone();
  const t = await tenantFor(c.env, { company_id: x.co.id, name: x.co.name, timezone: x.co.timezone, db_binding: x.co.db_binding, settings: x.co.settings, role: 'owner' } as any, 'Website'); if (!t) throw gone();
  const site = await t.db.prepare('SELECT url, version_id, status, asks_to FROM web_sites WHERE tool_id=?').bind(tool).first<any>(); if (site?.status === 'down') throw gone();
  // The version that is online; for one the owner downloaded and hosts elsewhere, the newest.
  const v = site ? await t.db.prepare('SELECT * FROM builder_versions WHERE id=? AND tool_id=?').bind(site.version_id, tool).first<any>() : await t.db.prepare('SELECT * FROM builder_versions WHERE tool_id=? ORDER BY n DESC LIMIT 1').bind(tool).first<any>();
  const info: SiteInfo | null = v && siteOf(v); if (!info?.asks) throw gone();
  const about = line(b.get('about'), 300), back = site?.url ? `${site.url}${/^\/(?!\/)[\w\-/.]*$/.test(about) ? about : ''}` : '', thanks = `Sent. ${x.co.name} has your question.`;
  if (line(b.get('website'), 10)) return answer(c, 200, { said: thanks }, back);   // a robot filled in the box nobody sees: say yes, keep nothing
  const who = line(b.get('name'), 80), contact = line(b.get('contact'), 120), raw = String(b.get('message') ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim();
  if (!raw) throw fail('Write your question first.'); if (raw.length > LONG) throw fail(`That is a long one. Keep it under ${LONG.toLocaleString('en-CA')} characters.`);
  if (!/^\S+@\S+\.\S+$/.test(contact) && contact.replace(/\D/g, '').length < 7) throw fail('Add a phone number or an email, so they can answer you.');
  // One press is one question, however many times a weak signal sends it. Without the script the same words on the same day are one.
  const once = line(b.get('once'), 80), today = localToday(t.company.timezone), id = `tk-q${(await hashOf(`${tool}~${/^[\w-]{12,80}$/.test(once) ? once : `${today}~${contact}~${about}~${raw}`}`)).slice(0, 24)}`, now = new Date().toISOString();
  if (await t.db.prepare('SELECT 1 x FROM tasks WHERE id=?').bind(id).first()) return answer(c, 200, { said: thanks }, back);
  const had = Number((await t.db.prepare("SELECT COUNT(*) n FROM tasks WHERE source='website' AND created_at>?").bind(new Date(Date.now() - 86400_000).toISOString()).first<any>())?.n ?? 0); if (had >= DAY_MOST || !allow(`site-ask:${tool}`, 60, 600_000)) throw fail('Too many questions came in just now. Call instead, or try later.', 429);
  // What it is about is read from the site itself, never from what was sent: an address that is no record's page is only a page.
  const row = about ? (await siteFiles(t, v)).pages.find(p => p.path === about)?.of : undefined, thing = row ? line(nameOf(row.row), 100) : '', list = row && info.shows.find(s => s.as === row.list)?.list, cat = list?.startsWith('cat:') ? await t.db.prepare('SELECT slug FROM custom_categories WHERE id=?').bind(list.slice(4)).first<any>() : null;
  const people = await askable(c.env, t), to = goesTo(people, site?.asks_to, info.asks_to), title = `Website question${thing ? ` about ${thing}` : ''}${who ? `, from ${who}` : ''}`.slice(0, 200);
  const notes = [raw, '', `Answer them at: ${contact}`, ...(back ? [`Asked on: ${back}`] : []), ...(cat && row ? [`The record: ${String(c.env.APP_URL || c.env.PUBLIC_URL || '').replace(/\/+$/, '')}/custom/${cat.slug}?record=${encodeURIComponent(String(row.row.__id))}`] : [])].join('\n');
  const made = await t.db.prepare("INSERT INTO tasks (id,title,notes,due_date,due_time,repeat_every,owner_user_id,source,done_at,done_by,reminded_at,created_by,sample,created_at) VALUES (?,?,?,?,'','',?,'website','','','','Website',0,?) ON CONFLICT (id) DO NOTHING RETURNING id").bind(id, title, notes, today, to?.id ?? null, now).first();
  if (made && to) { const pushed = await pushToUser(c.env, to.id, { title, body: raw.slice(0, 120), url: '/tasks' }).catch(() => 0); await t.db.prepare("INSERT INTO alert_runs (id,alert_id,user_id,item,title,body,url,pushed,created_at) VALUES (?,'website',?,?,?,?,'/tasks',?,?) ON CONFLICT DO NOTHING").bind(`ar-${crypto.randomUUID()}`, to.id, id, title, `${raw.slice(0, 220)}\n${contact}`, pushed, now).run().catch(e => console.error('site question alert', e)); }
  return answer(c, 200, { said: thanks }, back);
});
