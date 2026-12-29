// A website put online on the company's own web host. The owner presses the button once; after that the site follows their
// records by itself (a car marked sold leaves it), until they turn that off or take the site down.
//
//  - Only an owner, and only the version they are looking at. A newer version waits for their next press.
//  - Following the records never shows more than the owner agreed to: the columns and the rule are part of the version.
//  - When a list that had records suddenly shows none, the site is left as it is and the owner is asked: more likely a renamed
//    status than a sold-out location.
import type { Env } from '../../env';
import { tenantFor } from '../../brief';
import type { Tenant } from '../tenant';
import { hostOf } from '../outside';
import { sharedApp } from '../shared-apps';
import { accounts, assetsOf, homeOf, nameFor, openTo, putSite, takeDown, wouldBe, type Account } from './cloudflare';
import { connecting, domainSays, domOf, keepUp, named, restDomain } from './domain';
import { logEvent } from '../timeline';
import { askable, formAt, goesTo } from './siteask';
import { sitesOn, SITES_OFF } from './siteson';
import { dataFor, siteBytes, siteFiles, siteOf, stampOf, waiter } from './sitehost';

const nowIso = () => new Date().toISOString();
const oops = (m: string, status = 409, more = {}) => Object.assign(new Error(m), { status, ours: true, ...more });
/** The sites on the internet now. One that was taken down keeps the day it first went up, so that day alone says nothing. */
export const ONLINE = "SELECT tool_id, url FROM web_sites WHERE published_at<>'' AND status<>'down'";
interface Row { tool_id: string; link_id: string; account: string; account_name: string; name: string; url: string; version_id: string; stamp: string; counts: string; auto: number; status: string; why: string; step: string; published_at: string; published_by: string; updated_at: string; asks_to: string; domain: string }
const SLOW = 10 * 60_000, get = (t: Tenant, tool: string) => t.db.prepare('SELECT * FROM web_sites WHERE tool_id=?').bind(tool).first<Row>();
const set = (t: Tenant, tool: string, x: Partial<Row>) => { const k = Object.keys(x) as (keyof Row)[]; return t.db.prepare(`UPDATE web_sites SET ${k.map(n => `${n}=?`).join(', ')}, updated_at=? WHERE tool_id=?`).bind(...k.map(n => x[n] as any), nowIso(), tool).run(); };
const stuck = (r: Row) => r.status === 'sending' && Date.now() - Date.parse(r.updated_at) > SLOW;   // the server was restarted part way

/** What the owner sees beside the site: whether a host is connected, where the site is and whether it is up to date. */
export async function onlineOf(env: Env, t: Tenant, tool: string, look = false) {
  if (look) await connecting(env, t, tool);
  const h = await hostOf(env, t.company.id), r = await get(t, tool), on = r?.published_at ? siteOf(await t.db.prepare('SELECT touches FROM builder_versions WHERE id=?').bind(r.version_id).first<any>() ?? {}) : null, people = on?.asks ? await askable(env, t) : [];
  return { ...(on?.asks ? { asks: { to: goesTo(people, r!.asks_to, on.asks_to)?.id ?? '', people: people.map(p => ({ id: p.id, name: p.name })) } } : {}), host: h.state, can: sitesOn(env, t.company.id) ? h.state !== 'none' || !!sharedApp(env, 'cloudflare', t.company.id) : !!r?.published_at && r.status !== 'down', ...(r ? { online: { url: r.url, account: r.account_name, version: r.version_id, auto: !!r.auto, status: stuck(r) ? 'failed' : r.status, why: stuck(r) ? 'It stopped part way. The site is as it was before. Press Put it online again.' : r.why, step: r.step, at: r.published_at, by: r.published_by, domain: domainSays(env, t, r) } } : {}) };
}
const countsOf = async (t: Tenant, v: any) => { const s = siteOf(v)!, d = await dataFor(t, s.shows, s.details, waiter(v)); return Object.fromEntries(s.shows.map(x => [x.as, d.lists[x.as]?.length ?? 0])); };

/** What the owner reads before a site goes on the web: the exact address, whose account, and what will be on it. */
export interface GoesUp { url: string; fresh: boolean; account: string; on: { label: string; n: number }[]; auto: boolean; changes: boolean }
/** Checks everything that can be checked first. Nothing is sent until the address it would go to comes back as `allow`; only
 *  bringing a site that is already up level with the records skips that. Then it sends in the background: the owner watches the steps. */
export async function putOnline(env: Env, t: Tenant, v: any, o: { account?: string; allow?: string; who: string }): Promise<{ pick?: Account[]; ask?: GoesUp }> {
  if (!siteOf(v)) throw oops('That is not a website.', 404); if (!sitesOn(env, t.company.id)) throw oops(SITES_OFF, 403); const h = await hostOf(env, t.company.id);
  if (h.state !== 'ready') throw oops(h.state === 'none' ? 'Connect Cloudflare first.' : h.state === 'again' ? 'Sign in to Cloudflare again first.' : 'Cloudflare is connected at Look only. Change it to Look and change under Connections to put a website there.', 409, { host: h.state });
  const was = await get(t, v.tool_id); if (was?.status === 'sending' && !stuck(was)) throw oops('It is already going online.');
  const all = await accounts(h.ask); if (!all.length) throw oops('Cloudflare shows no account for this sign-in. Finish making your account there, then sign in again.', 409, { host: 'again' });
  const acc = all.find(a => a.id === (o.account || was?.account)) ?? (all.length === 1 ? all[0] : null); if (!acc) return { pick: all };
  const now = nowIso(), same = was && was.account === acc.id ? was : null;
  if (!(same?.published_at && same.version_id === v.id && ['live', 'held'].includes(same.status))) {
    const d = domOf(same), free = await wouldBe(h.ask, acc.id, t.company.name, same?.name ?? ''), to = d && d.state !== 'broken' ? { ...free, url: `https://${d.hosts[0]}` } : free;
    if (o.allow !== to.url) { const n = await countsOf(t, v), up = same && ['live', 'held'].includes(same.status); return { ask: { ...to, account: acc.name, on: siteOf(v)!.shows.map(x => ({ label: x.label, n: n[x.as] ?? 0 })), auto: was ? !!was.auto : true, changes: !!up } }; }
  }
  // Taken before anything goes out, so two presses never make two sites.
  const got = await t.db.prepare("INSERT INTO web_sites (tool_id,link_id,account,account_name,name,url,version_id,status,step,updated_at) VALUES (?,?,?,?,?,?,?,'sending','Getting the pages ready',?) ON CONFLICT (tool_id) DO UPDATE SET link_id=excluded.link_id, account=excluded.account, account_name=excluded.account_name, name=excluded.name, url=excluded.url, status='sending', why='', step=excluded.step, updated_at=excluded.updated_at, domain=CASE WHEN web_sites.account=excluded.account THEN web_sites.domain ELSE '' END WHERE web_sites.status<>'sending' OR web_sites.updated_at<? RETURNING tool_id")
    .bind(v.tool_id, h.id, acc.id, acc.name, same?.name ?? '', same?.url ?? '', same?.version_id ?? v.id, now, new Date(Date.now() - SLOW).toISOString()).first(); if (!got) throw oops('It is already going online.');
  const left = was && !same ? domOf(was) : null; if (left) await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${left.hosts.join(' and ')} stays with the website on the other Cloudflare account`, body: `The website moved to ${acc.name}. To use the domain there, take it off on the other account first.${left.was.length ? `\nWhat it pointed at before: ${left.was.map(w => `${w.name} ${w.type} ${w.content}`).join(', ')}` : ''}`, links: [] });
  void send(env, t, v, o.who).catch(e => console.error(JSON.stringify({ level: 'ERROR', message: 'website not put online', error: e?.ours ? e.message : String(e?.name ?? 'error') }))); return {};
}
async function send(env: Env, t: Tenant, v: any, who: string) {
  const id = v.tool_id as string, tell = (step: string) => set(t, id, { step });
  try {
    const h = await hostOf(env, t.company.id), r = (await get(t, id))!, to = siteOf(v)!.asks ? formAt(env, t, id) : '#', live = await siteFiles(t, v, to), stamp = stampOf(live.files), counts = await countsOf(t, v), { files } = await siteBytes(env, t, v, to), d = domOf(r), assets = assetsOf(named(files, d));
    await tell('Finding its place on your account'); const home = await homeOf(h.ask, r.account, t.company.name), name = await nameFor(h.ask, r.account, t.company.name, r.name); if (!r.name) await set(t, id, { name });
    await putSite(h.ask, r.account, name, assets, line => void tell(line)); await tell('Opening its address'); const free = await openTo(h.ask, r.account, name, home.sub);
    await set(t, id, { url: d?.state === 'live' ? r.url : free, version_id: v.id, stamp, counts: JSON.stringify(counts), published_at: nowIso(), published_by: who, ...(d ? { step: 'Checking your domain' } : {}) });
    // The site is up whatever happens to its domain here.
    const why = d ? await keepUp(env, t, id).catch(e => e?.ours ? e.message as string : 'Your own domain could not be checked just now. The website is up.') : '';
    await set(t, id, { status: 'live', why, step: '' });
  } catch (e: any) {
    const before = await get(t, id); await set(t, id, { status: before?.published_at ? 'held' : 'failed', step: '', why: e?.ours ? e.message : 'Something went wrong on our side. Your site hasn’t changed. Try again in a few minutes.' }); throw e;
  }
}
/** Sends what changed in the records since last time. Answers what it did, for the log. */
export async function follow(env: Env, t: Tenant, r: Row): Promise<'same' | 'sent' | 'held' | 'waits'> {
  const v = await t.db.prepare('SELECT * FROM builder_versions WHERE id=? AND tool_id=?').bind(r.version_id, r.tool_id).first<any>(); if (!v || !siteOf(v)) return 'waits';
  const stamp = stampOf((await siteFiles(t, v, siteOf(v)!.asks ? formAt(env, t, r.tool_id) : '#')).files); if (stamp === r.stamp) { if (r.status === 'held') await set(t, r.tool_id, { status: 'live', why: '' }); return 'same'; }
  const had = JSON.parse(r.counts || '{}') as Record<string, number>, now = await countsOf(t, v), gone = Object.keys(now).find(k => had[k] > 0 && !now[k]);
  if (gone) { const s = siteOf(v)!.shows.find(x => x.as === gone)!; await set(t, r.tool_id, { status: 'held', why: `Nothing in ${s.label} fits the website any more${s.where ? ` (it shows only where ${s.where})` : ''}, and there were ${had[gone]} on it. The site was left as it is. If that’s right, press Update it now.` }); return 'held'; }
  if ((await hostOf(env, t.company.id)).state !== 'ready') { await set(t, r.tool_id, { status: 'held', why: 'Your records changed, but the sign-in to Cloudflare needs you. Sign in again and it catches up by itself.' }); return 'held'; }
  const got = await t.db.prepare("UPDATE web_sites SET status='sending', step='Updating from your records', updated_at=? WHERE tool_id=? AND status IN ('live','held') RETURNING tool_id").bind(nowIso(), r.tool_id).first(); if (!got) return 'waits';
  await send(env, t, v, r.published_by); return 'sent';
}
/** Every 15 minutes: each company's sites that follow their records. One company's trouble never stops the next. */
export async function followAll(env: Env): Promise<number> {
  const cos = (await env.DB.prepare("SELECT DISTINCT c.id company_id, c.name, c.timezone, c.db_binding, c.settings FROM companies c JOIN outside_tools o ON o.company_id=c.id AND o.known='cloudflare'").all<any>()).results; let sent = 0;
  for (const co of cos) { if (!sitesOn(env, co.company_id)) continue; try { const t = await tenantFor(env, { ...co, role: 'owner' }, 'Website'); if (t) for (const r of (await t.db.prepare("SELECT tool_id FROM web_sites WHERE domain LIKE '%\"state\":\"connecting\"%'").all<any>()).results) await connecting(env, t, r.tool_id).catch(() => null); if (t) for (const r of (await t.db.prepare("SELECT * FROM web_sites WHERE auto=1 AND status IN ('live','held')").all<Row>()).results) if (await follow(env, t, r).catch(() => 'held') === 'sent') sent++; } catch (e: any) { console.error(JSON.stringify({ level: 'ERROR', message: 'websites not checked', company: co.company_id, error: String(e?.name ?? 'error') })); } }
  return sent;
}
export async function setAuto(t: Tenant, tool: string, on: boolean) { await set(t, tool, { auto: on ? 1 : 0 }); }
/** Who gets the questions from here on. */
export async function setAsker(env: Env, t: Tenant, tool: string, id: string) { if (!(await askable(env, t)).some(p => p.id === id)) throw oops('That person can’t be given questions. Pick somebody whose role has Follow-ups.', 400); await set(t, tool, { asks_to: id }); }
/** Off the web. The website stays here, and can go back up at the same address. */
export async function goOffline(env: Env, t: Tenant, tool: string) {
  const r = await get(t, tool); if (!r?.name || r.status === 'down') throw oops('It is not online.', 404); if (r.status === 'sending' && !stuck(r)) throw oops('It is going online right now. Wait until that is done.');
  const h = await hostOf(env, t.company.id); if (h.state !== 'ready') throw oops('Sign in to Cloudflare again first, or take the site down on your Cloudflare account.', 409, { host: h.state });
  await restDomain(env, t, tool); await takeDown(h.ask, r.account, r.name); await set(t, tool, { status: 'down', why: '', step: '', stamp: '' });
}
