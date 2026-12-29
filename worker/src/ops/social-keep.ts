// What YouTube and TikTok let Ops keep (read 2026-12-26: developers.google.com/youtube/terms/developer-policies, III.D.2 and III.E.4;
// developers.tiktok.com/doc/oauth-user-access-token-management).
//  - YouTube, disconnected here: end the sign-in at Google right away, and delete what came from it within 7 days. Ops does both at once.
//  - YouTube, access removed on Google's side: found by trying each sign-in daily (google-stops.ts), deleted within 30 days. Ops waits 7.
//  - YouTube, kept answers: 30 days at most, then got again or deleted. Numbers may stay longer; Ops doesn't use that, so one rule fits all.
//  - YouTube, saved in records: no exception for what a person saved. Built tools read it live (builder/linked.ts), and Unlink offers to delete the
//    records of tools that used it. Ops can't tell which records hold any, so it never deletes one without the owner's tick.
//  - Google Drive, Sheets and Calendar (audit 2026-12-28): same 29-day limit as YouTube on kept tool answers, request payloads and
//    prepared change wording, plus the wipe on unlink in link-wipe.ts.
//  - TikTok sets no number of days. It has a call that ends the sign-in, so Ops makes it.
import type { Env } from '../env';
import { companyDb } from '../db/companies';
import { sigOf, type Feed } from './builder/linked';
import { sharedService } from './shared-apps';

export type Social = 'youtube' | 'tiktok';
/** Which of the two a link is, whether it uses Service Road's app or the owner's own. By where it sends, so a renamed link counts too. */
export function socialOf(l: { known: string; name: string; host: string; kind: string; tools?: string }): Social | '' {
  if (l.kind !== 'api') return '';
  if (l.known === 'youtube' || l.name === sharedService('youtube') || /(^|\.)youtube(analytics|reporting)?\.googleapis\.com$/.test(l.host) || (/(^|\.)googleapis\.com$/.test(l.host) && /youtube(analytics|reporting)?\.googleapis\.com|\/youtube\/v3\//.test(l.tools ?? ''))) return 'youtube';
  return l.known === 'tiktok' || l.name === sharedService('tiktok') || /(^|\.)tiktokapis\.com$/.test(l.host) ? 'tiktok' : '';
}
/** Every YouTube link, in every company. */
export const youtubeLinks = async (env: Env) => (await env.DB.prepare("SELECT id, company_id, name, known, host, kind, tools FROM outside_tools WHERE status<>'new' AND kind='api' AND (known='youtube' OR name=? OR host LIKE '%googleapis.com')").bind(sharedService('youtube')).all<any>()).results.filter(l => socialOf(l) === 'youtube') as { id: string; company_id: string; name: string }[];
/** Whether a link is Google Drive, Sheets or Calendar, even if renamed. */
export const isGoogleWorkspaceLink = (l: { known: string; name: string; host: string; kind?: string; tools?: string }) =>
  l.known === 'google' || l.name === sharedService('gcal') || /(^|\.)(calendar|sheets|drive)mcp\.googleapis\.com$/.test(l.host) || (/(^|\.)googleapis\.com$/.test(l.host) && /(calendar|sheets|drive)mcp\.googleapis\.com/.test(l.tools ?? ''));
/** Every Google link covered by the 29-day limit (YouTube, Drive, Sheets and Calendar), in every company. */
export const googleKeepLinks = async (env: Env) => {
  const gcal = sharedService('gcal');
  const ws = (await env.DB.prepare("SELECT id, company_id, name, known, host, kind, tools FROM outside_tools WHERE status<>'new' AND (known='google' OR name=? OR host LIKE '%googleapis.com')").bind(gcal).all<any>()).results.filter(isGoogleWorkspaceLink) as { id: string; company_id: string; name: string }[];
  const byId = new Map<string, { id: string; company_id: string; name: string }>();
  for (const x of [...ws, ...await youtubeLinks(env)]) byId.set(x.id, x);
  return [...byId.values()];
};

/** Built tools that used this link, in any version, and still hold records: how many now, and how many older or removed copies. */
export async function toolsUsing(db: D1Database, l: { id: string; name: string }) {
  const used = new Set((await db.prepare('SELECT tool_id, touches FROM builder_versions WHERE POSITION(? IN touches)>0 OR POSITION(? IN touches)>0').bind(l.id, JSON.stringify(l.name)).all<{ tool_id: string; touches: string }>()).results
    .filter(v => { const x = JSON.parse(v.touches); return [...(x.feeds ?? []), ...(x.looks ?? []), ...(x.sends ?? [])].some((d: any) => d.link === l.id || d.from === l.name); }).map(v => v.tool_id)), out: { id: string; name: string; records: number; older: number }[] = [];
  for (const id of used) {
    const one = async (q: string, v: string) => Number((await db.prepare(q).bind(v).first<{ n: number }>())?.n ?? 0), records = await one('SELECT COUNT(*) n FROM builder_records WHERE tool_id=?', id), older = await one(`SELECT COUNT(*) n FROM record_versions WHERE tbl='builder_records' AND POSITION(? IN data)>0`, `"tool_id":${JSON.stringify(id)}`);
    if (records + older) out.push({ id, name: (await db.prepare('SELECT name FROM builder_tools WHERE id=?').bind(id).first<{ name: string }>())?.name || 'A tool that was deleted', records, older });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
/** Only what the owner ticked: a tool's records and every older or removed copy of them. The tool itself stays. */
export const wipeRecords = (db: D1Database, tools: string[]) => tools.length ? db.batch(tools.flatMap(id => [db.prepare(`DELETE FROM record_versions WHERE tbl='builder_records' AND POSITION(? IN data)>0`).bind(`"tool_id":${JSON.stringify(id)}`), db.prepare('DELETE FROM builder_records WHERE tool_id=?').bind(id)])) : Promise.resolve([]);

/** The words of changes OSMO prepared for someone who had asked a Google link (YouTube, Drive, Sheets or Calendar) something before. Nothing says where a change's words came from, so all of
 *  that person's from then on. Who prepared it, when, and whether it was used stays. */
export async function wipeChanges(env: Env, db: D1Database, company: string, links: string[], before: string, names: string[] = [sharedService('youtube')]): Promise<number> {
  const asked = (await env.DB.prepare(`SELECT user_id, MIN(created_at) since FROM outside_calls WHERE company_id=? AND (link_name IN (${names.map(() => '?').join(',')})${links.length ? ` OR link_id IN (${links.map(() => '?').join(',')})` : ''}) GROUP BY user_id`).bind(company, ...names, ...links).all<{ user_id: string; since: string }>()).results; let n = 0;
  for (const a of asked) n += (await db.prepare(`UPDATE agent_changes SET title='A change whose wording was deleted', lines='[]', body='{}', before='{}', result=CASE WHEN status='waiting' THEN 'Not used' ELSE '' END, status=CASE WHEN status='waiting' THEN 'dropped' ELSE status END
    WHERE user_id=? AND created_at>=? AND created_at<=? AND status<>'saving' AND (lines<>'[]' OR body<>'{}' OR before<>'{}') RETURNING id`).bind(a.user_id, a.since, before).all()).results.length;
  return n;
}

/** A day short of YouTube's 30, so a run that is late still makes it. */
export const KEEP_DAYS = 29;
/** Every 15 minutes: a Google answer (YouTube, Drive, Sheets or Calendar) a built tool hasn't got again in time goes, and so does what the request list says was sent and came back.
 *  Who asked, for what and when stays. The words of changes OSMO prepared for someone who had asked those links go too. One company's trouble never stops the next. */
export async function oldYouTube(env: Env): Promise<number> {
  const cut = new Date(Date.now() - KEEP_DAYS * 86400_000).toISOString(), links = await googleKeepLinks(env), ids = new Set(links.map(l => l.id)), namesList = [sharedService('youtube'), sharedService('gcal')], names = new Set(namesList); let n = 0;
  // By name as well: the list keeps rows of a link that was taken off before unlinking cleared them.
  n += (await env.DB.prepare(`UPDATE outside_calls SET args='', result='' WHERE created_at<? AND (args<>'' OR result<>'') AND (link_name IN (${namesList.map(() => '?').join(',')})${ids.size ? ` OR link_id IN (${[...ids].map(() => '?').join(',')})` : ''}) RETURNING id`).bind(cut, ...namesList, ...ids).all()).results.length;
  // Also clear connected-tool args logged by /mcp (own_ai_calls) on the same 29-day window.
  if (ids.size) {
    n += (await env.DB.prepare(`UPDATE own_ai_calls SET args='{}' WHERE created_at<? AND args<>'{}' AND link_id IN (${[...ids].map(() => '?').join(',')}) RETURNING id`).bind(cut, ...ids).all()).results.length;
  }
  for (const co of (await env.DB.prepare('SELECT id, db_binding FROM companies').all<{ id: string; db_binding: string }>()).results) try {
    const db = companyDb(env, co.db_binding); if (!db) continue;
    n += await wipeChanges(env, db, co.id, links.filter(l => l.company_id === co.id).map(l => l.id), cut, namesList);
    const old = new Set((await db.prepare("SELECT tool_id, sig FROM builder_feeds WHERE got_at<>'' AND got_at<?").bind(cut).all<{ tool_id: string; sig: string }>()).results.map(r => `${r.tool_id}|${r.sig}`)); if (!old.size) continue;
    const from = (await db.prepare("SELECT tool_id, touches FROM builder_versions WHERE touches LIKE '%\"feeds\":[{%'").all<{ tool_id: string; touches: string }>()).results
      .flatMap(v => ((JSON.parse(v.touches).feeds ?? []) as Feed[]).filter(f => ids.has(f.link) || names.has(f.from)).map(f => `${v.tool_id}|${sigOf(f)}`));
    for (const k of new Set(from)) if (old.has(k)) { const [tool, sig] = k.split('|'); await db.prepare('DELETE FROM builder_feeds WHERE tool_id=? AND sig=? AND got_at<?').bind(tool, sig, cut).run(); n++; }
  } catch (e) { console.error(JSON.stringify({ level: 'ERROR', message: 'old Google answers were not cleared', company: co.id, error: String((e as Error)?.message ?? e).slice(0, 200) })); }
  return n;
}
