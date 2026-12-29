// Real company mailboxes feeding the inbox. Three ways in, all read-only. Answering an email from
// Ops is a separate permission with its own token, off unless the owner turns it on (replies.ts):
//  - Microsoft 365 / Outlook: the owner signs in with Microsoft (Graph Mail.Read, delegated, offline access).
//  - Google / Gmail: the owner signs in with Google (gmail.readonly). The Google app is In production but unverified
//    (since 2026-12-07): until Google's restricted-scope review and yearly security assessment are done, people see a
//    warning page and at most 100 new users can ever connect.
//  - Forwarding: any email system forwards info@ or office@ to a private address on MAIL_INBOUND_DOMAIN. Cloudflare
//    Email Routing hands each message to the ops-mail-in Worker, which posts it here with MAIL_INBOUND_KEY.
// New mail lands in the company's messages table, is sorted by the AI (sortInbox) and filed (routeInbox). The AI only
// sorts and summarises; a person answers. Tokens are encrypted with MAIL_TOKEN_KEY before they are stored.
import { lockedCompanies } from '../ops/billing';
import { Hono } from 'hono';
import type { Env } from '../env';
import { finishSignin, OUTSIDE_VERSION } from '../ops/outside';
import { SIGNIN } from '../ops/signin-links';
import { need } from '../ops/tenant';
import { currentUser } from '../auth';
import { tenantFor } from '../brief';
import { ingestMessages, sortInbox, routeInbox, draftWorkOrders, type InMessage } from './mail';
import { forCompany } from '../company-ai';
import { b64u, unb64u, seal, open } from '../seal';
export { b64u, unb64u, seal, open };
import { PRODUCT } from '../brand.ts';

const nowIso = () => new Date().toISOString();
/** The wording a person agrees to before Ops reads a mailbox (web/src/pages/Connect.tsx MAILCOPY). Change the words there,
 *  change this and MAILCOPY.version together, and every mailbox waits until someone agrees to the new words. */
export const CONSENT_VERSION = 'mail-2026-12-15-v2';
const agreed = async (c: { req: { json: <T>() => Promise<T> } }) => {
  const b = await c.req.json<{ agree?: string; skipOld?: boolean }>().catch(() => ({} as { agree?: string; skipOld?: boolean }));
  if (b?.agree !== CONSENT_VERSION) throw fail(`Read what ${PRODUCT} does with email and agree to it first. If you don’t see it, reload the page.`);
  return b;
};
const enc = new TextEncoder(), dec = new TextDecoder();
const base = (env: Env) => (env.PUBLIC_URL || env.APP_URL).replace(/\/$/, '');
export const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });

// ---------- providers ----------
export type Prov = 'm365' | 'google';
const PROVIDERS: Record<Prov, { auth: string; token: string; scope: string; id: (e: Env) => string | undefined; secret: (e: Env) => string | undefined; extra: Record<string, string> }> = {
  m365: { auth: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', scope: 'offline_access openid email User.Read Mail.Read', id: e => e.MS_CLIENT_ID, secret: e => e.MS_CLIENT_SECRET, extra: { prompt: 'select_account' } },
  google: { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', scope: 'openid email https://www.googleapis.com/auth/gmail.readonly', id: e => e.GOOGLE_CLIENT_ID, secret: e => e.GOOGLE_CLIENT_SECRET, extra: { access_type: 'offline', prompt: 'consent' } },
};
export const mailReady = (env: Env) => ({ m365: !!(env.MS_CLIENT_ID && env.MS_CLIENT_SECRET && env.MAIL_TOKEN_KEY), google: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.MAIL_TOKEN_KEY), forward: !!(env.MAIL_INBOUND_KEY && env.MAIL_INBOUND_DOMAIN) });
/** The wording an owner agrees to before replies go on (Connect.tsx SENDCOPY). Same rule as CONSENT_VERSION: new words,
 *  new version, and replies wait until the owner agrees again. Reading carries on meanwhile. */
export const SEND_VERSION = 'replies-2026-12-15';
/** Send only: neither of these can read, move or delete anything. The email address comes back to check it is the same mailbox. */
const SEND_SCOPE: Record<Prov, string> = { google: 'openid email https://www.googleapis.com/auth/gmail.send', m365: 'offline_access openid email User.Read Mail.Send' };
const canSend = (p: Prov, granted = '') => p === 'google' ? granted.split(' ').includes('https://www.googleapis.com/auth/gmail.send') : /(^|[\s/])Mail\.Send(\s|$)/i.test(granted);
/** Replies show nowhere until the provider is named in MAIL_SEND (e.g. "google,m365"): not before the public wording says
 *  Ops can send, and for Gmail not before Google has approved the permission. */
export const repliesReady = (env: Env) => { const on = (env.MAIL_SEND ?? '').split(',').map(s => s.trim()), r = mailReady(env); return { m365: r.m365 && on.includes('m365'), google: r.google && on.includes('google') }; };
const redirectUri = (env: Env, p: Prov) => `${base(env)}/api/mail/oauth/${p}`;

// ---------- encryption and signed state ----------
async function hmac(env: Env, data: string) { const k = await crypto.subtle.importKey('raw', unb64u(env.MAIL_TOKEN_KEY!), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return b64u(await crypto.subtle.sign('HMAC', k, enc.encode(data))); }
async function signState(env: Env, s: { c: string; u: string; p: Prov; r?: 'setup'; v: string; send?: string; skip?: boolean; k?: 'link'; a?: string; g?: string }) { const body = b64u(enc.encode(JSON.stringify({ ...s, x: Date.now() + 15 * 60_000, n: crypto.randomUUID() }))); return `${body}.${await hmac(env, body)}`; }
async function readState(env: Env, raw: string) { const [body, sig] = raw.split('.'); if (!body || !sig || sig !== await hmac(env, body)) return null; const s = JSON.parse(dec.decode(unb64u(body))); return s.x > Date.now() ? s as { c: string; u: string; p: Prov; r?: 'setup'; v?: string; send?: string; skip?: boolean; k?: 'link'; a?: string; g?: string } : null; }
/** Tests only: a stand-in for the providers' token address, never on a real address. */
const testToken = (env: Env, p: Prov) => /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(base(env)) && (env as any).OUTSIDE_TEST_ORIGIN ? `${(env as any).OUTSIDE_TEST_ORIGIN}/token/${p}` : '';
/** Sign in to Google or Microsoft for a linked tool (ops/outside.ts), with the same apps and the same way back as mail. */
export async function linkSignInUrl(env: Env, p: Prov, who: { c: string; u: string }, scope: string, version: string, level = '') {
  const g = linkApp(env, p), q = new URLSearchParams({ client_id: g, response_type: 'code', redirect_uri: redirectUri(env, p), scope, state: await signState(env, { c: who.c, u: who.u, p, v: version, k: 'link', g, ...(level ? { a: level } : {}) }), ...PROVIDERS[p].extra, ...(p === 'google' ? { include_granted_scopes: 'false' } : {}) });
  return `${PROVIDERS[p].auth}?${q}`;
}

/** Which of Service Road's own apps a sign-in was made with. Google and Microsoft only renew a key for the app that made it, so a
 *  link remembers this. Links from before 2026-12-22 have none: they were all made with the one app there was, which is still this one. */
export const signInApp = (env: Env, p: Prov) => PROVIDERS[p].id(env) ?? '';
/** Google's client marked as an AI agent, once it is set up. Linked tools only: mail keeps the first one. */
const agentApp = (env: Env, p: Prov) => p === 'google' && env.GOOGLE_AGENT_ID && env.GOOGLE_AGENT_SECRET ? { id: env.GOOGLE_AGENT_ID, secret: env.GOOGLE_AGENT_SECRET } : null;
/** The app a new sign-in to a linked tool is made with, and whether one was made with the agent client. */
export const linkApp = (env: Env, p: Prov) => agentApp(env, p)?.id ?? signInApp(env, p);
export const madeByAgent = (env: Env, made?: string) => !!made && made === agentApp(env, 'google')?.id;
export async function tokenCall(env: Env, p: Prov, form: Record<string, string>, made = '') {
  const agent = p === 'google' && madeByAgent(env, made) ? agentApp(env, p) : null;
  if (made && !agent && made !== signInApp(env, p)) throw fail('invalid_grant: this sign-in was made with an app that is no longer set up here.', 400);
  const P = PROVIDERS[p];
  const r = await fetch(testToken(env, p) || P.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: agent?.id ?? P.id(env)!, client_secret: agent?.secret ?? P.secret(env)!, ...form }) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw fail(String(j.error_description ?? j.error ?? `Sign-in refused (${r.status})`).slice(0, 300), 400);
  return j as { access_token: string; refresh_token?: string; id_token?: string; scope?: string };
}
async function revokeGoogle(env: Env, sealed: string) {
  const r = await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: await open(env, sealed) }), signal: AbortSignal.timeout(8000) });
  if (!r.ok && r.status !== 400) throw new Error(`Google refused (${r.status})`); // 400: the permission was already gone
}
const emailFromIdToken = (idt?: string) => { try { return String(JSON.parse(dec.decode(unb64u(String(idt).split('.')[1]))).email ?? JSON.parse(dec.decode(unb64u(String(idt).split('.')[1]))).preferred_username ?? ''); } catch { return ''; } };

/** Whose mailbox was signed in to. Some Microsoft work accounts leave the address out of the sign-in, so Graph is asked. */
export async function addressOf(p: Prov, tok: { access_token: string; id_token?: string }): Promise<string> {
  const a = emailFromIdToken(tok.id_token); if (a || p !== 'm365') return a;
  const me: any = await fetch('https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName', { headers: { authorization: `Bearer ${tok.access_token}` } }).then(r => r.json()).catch(() => ({}));
  return me.mail ?? me.userPrincipalName ?? '';
}

// ---------- fetching new mail ----------
const strip = (html: string) => html.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
/** Where reading starts: 14 days back, or the moment of connecting for someone who skipped the old mail. That moment is
 *  kept in front of the cursor ("from=<ms>;"), because a sync that has to start over must not go back past it. */
const startAt = (cursor: string) => Number(cursor.match(/^from=(\d+);/)?.[1] ?? 0);
const bare = (cursor: string) => cursor.replace(/^from=\d+;/, '');
const keep = (cursor: string) => startAt(cursor) ? `from=${startAt(cursor)};` : '';
const since = (from = 0) => new Date(Math.max(from, Date.now() - 14 * 86400_000)).toISOString();

async function pullGraph(access: string, cursor: string, mailbox: string, from = 0): Promise<{ list: InMessage[]; cursor: string }> {
  let url = cursor || `https://graph.microsoft.com/v1.0/me/mailFolders('inbox')/messages/delta?$select=subject,from,receivedDateTime,body,bodyPreview,internetMessageId,replyTo&$filter=receivedDateTime+ge+${since(from)}`;
  const list: InMessage[] = []; let next = '';
  for (let page = 0; page < 20 && url; page++) {
    const r = await fetch(url, { headers: { authorization: `Bearer ${access}`, prefer: 'outlook.body-content-type="text", odata.maxpagesize=50' } });
    if (r.status === 410) return pullGraph(access, '', mailbox, from); // the delta token expired: start again from 14 days, or from connecting
    const j: any = await r.json().catch(() => ({})); if (!r.ok) throw fail(String(j.error?.message ?? `Microsoft refused (${r.status})`), r.status);
    for (const m of j.value ?? []) if (!m['@removed'] && m.receivedDateTime && Date.parse(m.receivedDateTime) >= from) list.push({ id: `ms-m365-${String(m.id).slice(-40)}`, provider: 'm365', received_at: m.receivedDateTime, mailbox, from_name: m.from?.emailAddress?.name ?? '', from_addr: m.from?.emailAddress?.address ?? '', subject: m.subject || '(no subject)', body: (m.body?.contentType === 'html' ? strip(m.body.content) : String(m.body?.content ?? m.bodyPreview ?? '')).slice(0, 8000),
      ext_id: String(m.id), internet_id: String(m.internetMessageId ?? ''), reply_to: (m.replyTo ?? []).map((r: any) => r.emailAddress?.address ?? '').filter(Boolean).join(', ') });
    url = j['@odata.nextLink'] ?? ''; next = j['@odata.deltaLink'] ?? next;
  }
  return { list, cursor: next || cursor };
}

const gHeader = (m: any, name: string) => String((m.payload?.headers ?? []).find((h: any) => h.name.toLowerCase() === name)?.value ?? '');
function gBody(part: any): { text: string; html: string } {
  let text = '', html = '';
  const walk = (p: any) => { if (!p) return; const data = p.body?.data ? dec.decode(unb64u(p.body.data)) : ''; if (p.mimeType === 'text/plain' && !text) text = data; else if (p.mimeType === 'text/html' && !html) html = data; (p.parts ?? []).forEach(walk); };
  walk(part); return { text, html };
}
/** Every address in a header, names dropped. */
export const addresses = (v: string) => [...new Set((v.match(/[^\s<>",;:()]+@[^\s<>",;:()]+\.[^\s<>",;:()]+/g) ?? []).map(s => s.toLowerCase()))];
const parseFrom = (v: string) => { const m = v.match(/^\s*"?([^"<]*)"?\s*<([^>]+)>/); return m ? { name: m[1].trim(), addr: m[2].trim() } : { name: '', addr: v.trim() }; };

async function pullGmail(access: string, cursor: string, mailbox: string, from = 0): Promise<{ list: InMessage[]; cursor: string }> {
  const g = (path: string) => fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, { headers: { authorization: `Bearer ${access}` } }).then(async r => { const j: any = await r.json().catch(() => ({})); if (!r.ok) throw fail(String(j.error?.message ?? `Google refused (${r.status})`), r.status); return j; });
  const profile = await g('profile'); let ids: string[] = [];
  if (cursor) {
    try { const h = await g(`history?startHistoryId=${cursor}&historyTypes=messageAdded&labelId=INBOX&maxResults=200`); ids = (h.history ?? []).flatMap((x: any) => (x.messagesAdded ?? []).map((a: any) => a.message.id)); }
    catch (e: any) { if (e.status !== 404) throw e; cursor = ''; } // history too old: fall back to the last 14 days
  }
  if (!cursor) { const l = await g(`messages?q=${encodeURIComponent(`in:inbox after:${Math.floor(Date.parse(since(from)) / 1000)}`)}&maxResults=100`); ids = (l.messages ?? []).map((m: any) => m.id); }
  const list: InMessage[] = [];
  for (const id of [...new Set(ids)].slice(0, 100)) {
    const m = await g(`messages/${id}?format=full`); if (Number(m.internalDate) < from) continue; const b = gBody(m.payload); const f = parseFrom(gHeader(m, 'from'));
    list.push({ id: `ms-google-${id}`, provider: 'google', received_at: new Date(Number(m.internalDate)).toISOString(), mailbox, from_name: f.name, from_addr: f.addr, subject: gHeader(m, 'subject') || '(no subject)', body: (b.text || strip(b.html) || m.snippet || '').slice(0, 8000),
      ext_id: String(id), thread_id: String(m.threadId ?? ''), internet_id: gHeader(m, 'message-id').trim(), refs: gHeader(m, 'references').replace(/\s+/g, ' ').trim().slice(0, 4000), reply_to: addresses(gHeader(m, 'reply-to')).join(', ') });
  }
  return { list, cursor: String(profile.historyId ?? cursor) };
}

/** Bring new mail in for one company and sort it. */
const afterIngest = (env: Env, companyId: string, list: InMessage[]) => forCompany(companyId, () => takeIn(env, companyId, list));
async function takeIn(env: Env, companyId: string, list: InMessage[]) {
  const co = await env.DB.prepare('SELECT id company_id, name, timezone, db_binding, settings FROM companies WHERE id=?').bind(companyId).first<any>();
  const t = co && await tenantFor(env, { ...co, role: 'owner' }, 'Inbox'); if (!t) return 0;
  if (list.length) await ingestMessages(t, list);
  await sortInbox(env, t).catch(e => console.error(JSON.stringify({ level: 'ERROR', message: 'inbox sort failed', company: companyId, error: String(e?.message ?? e) })));
  await routeInbox(env, t).catch(() => null);
  await draftWorkOrders(env, t).catch(e => console.error(JSON.stringify({ level: 'ERROR', message: 'email drafts failed', company: companyId, error: String(e?.message ?? e) })));
  const { logInboxActivities } = await import('../ops/accounts'); await logInboxActivities(t).catch(() => null);
  return list.length;
}

/** Every 5 minutes: each connected Microsoft and Google mailbox someone has agreed to have read. One failure marks that mailbox, not the run. */
export async function syncMailboxes(env: Env, onlyId?: string) {
  const rows = (await env.DB.prepare(`SELECT * FROM mail_accounts WHERE provider IN ('m365','google') AND status<>'off' AND consent_version=?${onlyId ? ' AND id=?' : ''}`).bind(CONSENT_VERSION, ...(onlyId ? [onlyId] : [])).all<any>().catch(() => ({ results: [] as any[] }))).results;
  let added = 0; const locked = await lockedCompanies(env);
  for (const a of rows) {
    if (locked.has(a.company_id)) continue;   // unpaid: mail waits where it is and is read once they are back
    try {
      const p = a.provider as Prov; const ready = mailReady(env); if (!ready[p]) continue;
      const tok = await tokenCall(env, p, { grant_type: 'refresh_token', refresh_token: await open(env, a.token) });
      const got = p === 'm365' ? await pullGraph(tok.access_token, bare(a.cursor), a.address, startAt(a.cursor)) : await pullGmail(tok.access_token, bare(a.cursor), a.address, startAt(a.cursor));
      added += await afterIngest(env, a.company_id, got.list);
      await env.DB.prepare(`UPDATE mail_accounts SET cursor=CASE WHEN cursor=? THEN ? ELSE cursor END, token=?, status='live', error='', last_sync=?, updated_at=? WHERE id=? AND status<>'off'`).bind(a.cursor, keep(a.cursor) + got.cursor, tok.refresh_token ? await seal(env, tok.refresh_token) : a.token, nowIso(), nowIso(), a.id).run();
    } catch (e: any) {
      const msg = /invalid_grant|expired|revoked/i.test(String(e?.message)) ? 'The sign-in expired. Reconnect this mailbox.' : String(e?.message ?? e).slice(0, 300);
      await env.DB.prepare(`UPDATE mail_accounts SET status='error', error=?, updated_at=? WHERE id=? AND status<>'off'`).bind(msg, nowIso(), a.id).run();
    }
  }
  return { mailboxes: rows.length, added };
}

import { signinStopped } from '../ops/google-signin';
import { wipeDue } from './mail-wipe';
/** Whether Google still takes this Gmail sign-in. Only the ones read through Google's server for AI agents: those are what its terms cover. */
export async function askMailbox(env: Env, id: string): Promise<{ state: 'works' | 'refused' | 'unsure' | 'gone'; seal: string }> {
  const a = await env.DB.prepare(`SELECT * FROM mail_accounts WHERE id=? AND provider='google' AND status<>'off'`).bind(id).first<any>(); if (!a || !a.app) return { state: 'gone', seal: '' };
  try { await tokenCall(env, 'google', { grant_type: 'refresh_token', refresh_token: await open(env, a.token) }, a.app); }
  catch (e: any) {
    if (!e?.refused) return { state: 'unsure', seal: a.token };
    await env.DB.prepare(`UPDATE mail_accounts SET status='error', error='The sign-in expired. Reconnect this mailbox.', updated_at=? WHERE id=? AND token=? AND status<>'off'`).bind(nowIso(), id, a.token).run();
    await signinStopped(env, { ref: id, company_id: a.company_id, kind: 'mail', name: a.address }); return { state: 'refused', seal: a.token };
  }
  return { state: 'works', seal: a.token };
}
/** The same as pressing Disconnect, once the days are over. Not when someone signed in again in the meantime. */
export async function endMailbox(env: Env, id: string, seal: string) {
  if (!await env.DB.prepare(`UPDATE mail_accounts SET status='off', token='', send_token='', send_version='', send_by='', send_at='', wipe='due', updated_at=? WHERE id=? AND token=? AND status<>'off' RETURNING id`).bind(nowIso(), id, seal).first()) return false;
  await wipeDue(env, id); return true;
}

// ---------- routes inside a company (/api/ops/connect/mailboxes) ----------
type Ctx = { Bindings: Env; Variables: any };
export const mailboxRoutes = new Hono<Ctx>();
mailboxRoutes.get('/', async c => {
  const t = need(c, 'connect');
  const rows = (await c.env.DB.prepare('SELECT id, provider, address, status, error, last_sync, connected_by, consent_version, consent_by, consent_at, created_at, send_token, send_version, send_by, send_at, cursor FROM mail_accounts WHERE company_id=? AND status<>\'off\' ORDER BY created_at').bind(t.company.id).all<any>()).results;
  return c.json({ ready: mailReady(c.env), replies: repliesReady(c.env), mailboxes: rows.map(({ consent_version, send_token, send_version, cursor, ...m }) => ({ ...m, since: startAt(cursor) ? new Date(startAt(cursor)).toISOString() : '', agreed: consent_version === CONSENT_VERSION, replies: !!send_token && send_version === SEND_VERSION })) });
});
/** Start Microsoft or Google sign-in. Returns the URL the browser goes to. */
mailboxRoutes.post('/:provider/start', async c => {
  const t = need(c, 'connect'); const p = c.req.param('provider') as Prov;
  if (t.viewing) throw fail('Previewing another role: switch back to connect a mailbox.', 403);
  if (!PROVIDERS[p]) throw fail('Unknown mail provider.', 404);
  if (!mailReady(c.env)[p]) throw fail(p === 'm365' ? 'Microsoft sign-in is not set up on this server yet.' : 'Google sign-in is not set up on this server yet.', 503);
  const skip = (await agreed(c)).skipOld === true;
  const user = c.get('user');
  const q = new URLSearchParams({ client_id: PROVIDERS[p].id(c.env)!, response_type: 'code', redirect_uri: redirectUri(c.env, p), scope: PROVIDERS[p].scope, state: await signState(c.env, { c: t.company.id, u: user.id, p, v: CONSENT_VERSION, skip, ...(c.req.query('from') === 'setup' ? { r: 'setup' as const } : {}) }), ...PROVIDERS[p].extra });
  return c.json({ url: `${PROVIDERS[p].auth}?${q}` });
});
/** Let people answer email from this mailbox: the owner reads what it does, agrees, and signs in once more for a permission
 *  that only sends. Ops keeps it apart from the reading one, so turning replies off leaves reading alone. */
mailboxRoutes.post('/:id/replies/start', async c => {
  const t = need(c, 'connect'); const user = c.get('user');
  if (t.viewing) throw fail('Previewing another role: switch back to change replies.', 403);
  if (t.role !== 'owner') throw fail('Only an owner can turn on replies.', 403);
  const a = await c.env.DB.prepare(`SELECT id, provider, address, consent_version FROM mail_accounts WHERE id=? AND company_id=? AND status<>'off'`).bind(c.req.param('id'), t.company.id).first<any>();
  if (!a) throw fail('That mailbox is not connected.', 404);
  const p = a.provider as Prov;
  if (!PROVIDERS[p]) throw fail(`Forwarded mail can’t be answered from ${PRODUCT}. Answer it from the mailbox it came from.`);
  if (!repliesReady(c.env)[p]) throw fail('Replies are not available for this mailbox yet.', 503);
  if (a.consent_version !== CONSENT_VERSION) throw fail(`Agree to how ${PRODUCT} reads this mailbox first.`, 409);
  const b = await c.req.json<{ agree?: string }>().catch(() => ({} as { agree?: string }));
  if (b?.agree !== SEND_VERSION) throw fail('Read what turning on replies does and agree to it first. If you don’t see it, reload the page.');
  const q = new URLSearchParams({ client_id: PROVIDERS[p].id(c.env)!, response_type: 'code', redirect_uri: redirectUri(c.env, p), scope: SEND_SCOPE[p], state: await signState(c.env, { c: t.company.id, u: user.id, p, v: SEND_VERSION, send: a.id }), login_hint: a.address, ...PROVIDERS[p].extra, ...(p === 'm365' ? { prompt: 'consent' } : {}) });
  return c.json({ url: `${PROVIDERS[p].auth}?${q}` });
});
/** Replies off: the send permission Ops held is deleted. Google's own permission isn't handed back here, because that
 *  would end reading too; Disconnect does both. */
mailboxRoutes.post('/:id/replies/off', async c => {
  const t = need(c, 'connect');
  if (t.viewing) throw fail('Previewing another role: switch back to change replies.', 403);
  if (t.role !== 'owner') throw fail('Only an owner can turn off replies.', 403);
  const r = await c.env.DB.prepare(`UPDATE mail_accounts SET send_token='', send_version='', send_by='', send_at='', updated_at=? WHERE id=? AND company_id=? RETURNING id`).bind(nowIso(), c.req.param('id'), t.company.id).first();
  if (!r) throw fail('That mailbox is not connected.', 404);
  return c.json({ ok: true });
});
/** A private forwarding address for this company (made once, then reused). */
mailboxRoutes.post('/forward', async c => {
  const t = need(c, 'connect');
  if (t.viewing) throw fail('Previewing another role: switch back to make a forwarding address.', 403);
  if (!mailReady(c.env).forward) throw fail('Forwarding is not set up on this server yet.', 503);
  const old = await c.env.DB.prepare(`SELECT address FROM mail_accounts WHERE company_id=? AND provider='forward' AND status<>'off'`).bind(t.company.id).first<any>();
  if (old) return c.json({ address: old.address });
  await agreed(c);
  const token = `in-${b64u(crypto.getRandomValues(new Uint8Array(9))).toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  const address = `${token}@${c.env.MAIL_INBOUND_DOMAIN}`;
  await c.env.DB.prepare('INSERT INTO mail_accounts (id,company_id,provider,address,token,connected_by,consent_version,consent_by,consent_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(`mb-${crypto.randomUUID()}`, t.company.id, 'forward', address, token, t.actor, CONSENT_VERSION, t.actor, nowIso(), nowIso(), nowIso()).run();
  return c.json({ address });
});
/** A mailbox connected before the current wording: someone reads it and agrees, and only then does Ops read the mailbox. */
mailboxRoutes.post('/:id/agree', async c => {
  const t = need(c, 'connect');
  if (t.viewing) throw fail('Previewing another role: switch back to change mailboxes.', 403);
  await agreed(c);
  const a = await c.env.DB.prepare(`SELECT id, provider FROM mail_accounts WHERE id=? AND company_id=? AND status<>'off'`).bind(c.req.param('id'), t.company.id).first<any>();
  if (!a) throw fail('That mailbox is not connected.', 404);
  await c.env.DB.prepare('UPDATE mail_accounts SET consent_version=?, consent_by=?, consent_at=?, updated_at=? WHERE id=?').bind(CONSENT_VERSION, t.actor, nowIso(), nowIso(), a.id).run();
  if (a.provider !== 'forward') { const first = syncMailboxes(c.env, a.id).catch(() => null); try { c.executionCtx.waitUntil(first); } catch { /* Node server: the promise runs on its own */ } }
  return c.json({ ok: true });
});
mailboxRoutes.post('/:id/disconnect', async c => {
  const t = need(c, 'connect');
  if (t.viewing) throw fail('Previewing another role: switch back to change mailboxes.', 403);
  // Drop the refresh token. A forwarding token must stay unique (index mail_accounts_forward), so it becomes off-<id>,
  // which no address can reach: the address stops working the moment it is disconnected.
  const a = await c.env.DB.prepare(`SELECT id, provider, address, token FROM mail_accounts WHERE id=? AND company_id=? AND status<>'off'`).bind(c.req.param('id'), t.company.id).first<any>();
  await c.env.DB.prepare(`UPDATE mail_accounts SET status='off', token=CASE WHEN provider='forward' THEN 'off-' || id ELSE '' END, send_token='', send_version='', send_by='', send_at='', updated_at=? WHERE id=? AND company_id=?`).bind(nowIso(), c.req.param('id'), t.company.id).run();
  // Hand Google's permission back too, so Ops leaves the person's Google account. Google keeps one permission per person
  // for the whole app, so this waits until no other company here uses the same Gmail. Ops has already stopped either way.
  if (a?.provider === 'google' && a.token) {
    const shared = await c.env.DB.prepare(`SELECT 1 x FROM mail_accounts WHERE provider='google' AND LOWER(address)=LOWER(?) AND status<>'off' AND id<>? LIMIT 1`).bind(a.address, a.id).first();
    if (!shared) await revokeGoogle(c.env, a.token).catch(e => console.error(JSON.stringify({ level: 'ERROR', message: 'google revoke failed', mailbox: a.id, error: String(e?.message ?? e).slice(0, 200) })));
  }
  return c.json({ ok: true });
});

// ---------- public routes (/api/mail) ----------
export const mailHooks = new Hono<{ Bindings: Env }>();
/** Microsoft or Google sends the browser back here with a code. */
mailHooks.get('/oauth/:provider', async c => {
  const p = c.req.param('provider') as Prov;
  // The setup assistant starts sign-in with ?from=setup, and the owner comes back to it instead of Connections.
  const st = await readState(c.env, c.req.query('state') ?? '').catch(() => null);
  const back = (q: string) => c.redirect(`${st?.r === 'setup' ? '/setup' : '/connections'}?${q}`);
  if (st?.k === 'link') {
    // A linked tool (ops/outside.ts): only an owner, and it goes back to Linked tools.
    const out = (q: string) => c.redirect(`/connections?${q}`), user = await currentUser(c as any);
    if (!PROVIDERS[p] || !mailReady(c.env)[p]) return out('outside=failed');
    if (!user || user.id !== st.u || st.p !== p || st.v !== OUTSIDE_VERSION) return out('outside=expired');
    if (c.req.query('error')) return out(`outside=declined&name=${encodeURIComponent(SIGNIN[p === 'm365' ? 'microsoft' : 'google'].name)}`);
    const own = await c.env.DB.prepare('SELECT role FROM memberships WHERE user_id=? AND company_id=?').bind(user.id, st.c).first<any>();
    if (own?.role !== 'owner') return out('outside=forbidden');
    try {
      const made = st.g || signInApp(c.env, p), tok = await tokenCall(c.env, p, { grant_type: 'authorization_code', code: c.req.query('code') ?? '', redirect_uri: redirectUri(c.env, p) }, made);
      if (!tok.refresh_token) return out('outside=failed');
      const id = await finishSignin(c.env, st.c, user, p === 'm365' ? 'microsoft' : 'google', tok.refresh_token, await addressOf(p, tok).catch(() => ''), tok.scope ?? '', String(st.a ?? ''), made);
      return out(`outside=linked&id=${id}`);
    } catch (e: any) { console.error(JSON.stringify({ level: 'ERROR', message: 'link sign-in failed', provider: p, error: String(e?.message ?? e) })); return out('outside=failed'); }
  }
  if (!PROVIDERS[p] || !mailReady(c.env)[p]) return back('mail=unavailable');
  if (c.req.query('error')) return back(`mail=declined&provider=${p}`);
  const user = await currentUser(c as any);
  if (!st || st.p !== p || !user || user.id !== st.u || st.v !== (st.send ? SEND_VERSION : CONSENT_VERSION)) return back('mail=expired');
  const mem = await c.env.DB.prepare('SELECT role FROM memberships WHERE user_id=? AND company_id=?').bind(user.id, st.c).first<any>();
  if (!mem || !['owner', 'office'].includes(mem.role)) return back('mail=forbidden'); // same roles as CAN.connect
  if (st.send) {
    // The second sign-in, for replies. Only the owner, only for the same mailbox, and only if sending was really allowed.
    if (mem.role !== 'owner') return back('mail=replies-owner');
    if (!repliesReady(c.env)[p]) return back('mail=unavailable');
    try {
      const a = await c.env.DB.prepare(`SELECT id, address, cursor FROM mail_accounts WHERE id=? AND company_id=? AND provider=? AND status<>'off' AND consent_version=?`).bind(st.send, st.c, p, CONSENT_VERSION).first<any>();
      if (!a) return back('mail=expired');
      const tok = await tokenCall(c.env, p, { grant_type: 'authorization_code', code: c.req.query('code') ?? '', redirect_uri: redirectUri(c.env, p) });
      if (!tok.refresh_token || !canSend(p, tok.scope)) return back('mail=replies-refused');
      if ((await addressOf(p, tok)).toLowerCase() !== String(a.address).toLowerCase()) return back('mail=replies-other');
      // An empty cursor reads the last 14 days again (never past the moment of connecting, if old mail was skipped), so mail already in the inbox gains what a reply needs.
      await c.env.DB.prepare(`UPDATE mail_accounts SET send_token=?, send_version=?, send_by=?, send_at=?, cursor=?, updated_at=? WHERE id=? AND status<>'off'`).bind(await seal(c.env, tok.refresh_token), SEND_VERSION, user.name || user.email, nowIso(), keep(a.cursor), nowIso(), a.id).run();
      const first = syncMailboxes(c.env, a.id).catch(() => null); try { c.executionCtx.waitUntil(first); } catch { /* Node server: the promise runs on its own */ }
      return back('mail=replies-on');
    } catch (e: any) { console.error(JSON.stringify({ level: 'ERROR', message: 'mail replies oauth failed', provider: p, error: String(e?.message ?? e) })); return back('mail=replies-failed'); }
  }
  try {
    const tok = await tokenCall(c.env, p, { grant_type: 'authorization_code', code: c.req.query('code') ?? '', redirect_uri: redirectUri(c.env, p) });
    if (!tok.refresh_token) return back(`mail=norefresh&provider=${p}`);
    const address = await addressOf(p, tok);
    const old = await c.env.DB.prepare(`SELECT id, cursor FROM mail_accounts WHERE company_id=? AND provider=? AND lower(address)=lower(?)`).bind(st.c, p, address).first<any>();
    const sealed = await seal(c.env, tok.refresh_token); const id = old?.id ?? `mb-${crypto.randomUUID()}`;
    // Skipping old mail starts from this moment. Not skipping it on a mailbox that once did reads the 14 days after all.
    const cursor = st.skip ? `from=${Date.now()};` : startAt(old?.cursor ?? '') ? '' : old?.cursor ?? '';
    if (old) await c.env.DB.prepare(`UPDATE mail_accounts SET token=?, cursor=?, status='live', error='', connected_by=?, consent_version=?, consent_by=?, consent_at=?, updated_at=? WHERE id=?`).bind(sealed, cursor, user.name || user.email, CONSENT_VERSION, user.name || user.email, nowIso(), nowIso(), id).run();
    else await c.env.DB.prepare('INSERT INTO mail_accounts (id,company_id,provider,address,token,cursor,connected_by,consent_version,consent_by,consent_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(id, st.c, p, address, sealed, cursor, user.name || user.email, CONSENT_VERSION, user.name || user.email, nowIso(), nowIso(), nowIso()).run();
    // First pull right away (this mailbox only), so the inbox fills while they watch.
    const first = syncMailboxes(c.env, id).catch(() => null); try { c.executionCtx.waitUntil(first); } catch { /* Node server: the promise runs on its own */ }
    return back(`mail=connected&provider=${p}`);
  } catch (e: any) { console.error(JSON.stringify({ level: 'ERROR', message: 'mail oauth failed', provider: p, error: String(e?.message ?? e) })); return back(`mail=failed&provider=${p}`); }
});
/** The ops-mail-in Worker posts each forwarded email here. */
mailHooks.post('/inbound', async c => {
  const key = c.req.header('x-inbound-key') ?? '';
  if (!c.env.MAIL_INBOUND_KEY || key.length !== c.env.MAIL_INBOUND_KEY.length || key !== c.env.MAIL_INBOUND_KEY) return c.text('Forbidden', 403);
  const m = await c.req.json<{ to: string; from: string; from_name?: string; subject?: string; text?: string; html?: string; date?: string; message_id?: string }>().catch(() => null);
  if (!m?.to) return c.json({ error: 'No recipient.' }, 400);
  const token = String(m.to).toLowerCase().split('@')[0].replace(/\+.*$/, '');
  const a = await c.env.DB.prepare(`SELECT id, company_id, address, consent_version FROM mail_accounts WHERE provider='forward' AND token=? AND status<>'off'`).bind(token).first<any>();
  if (!a) return c.json({ error: 'Unknown address.' }, 404);
  // Not read or stored until someone agrees. 409, not 404: the mail Worker hands it back to Cloudflare to try again later.
  if (a.consent_version !== CONSENT_VERSION) return c.json({ error: `Waiting for someone to agree to how ${PRODUCT} handles email.` }, 409);
  const id = `ms-fwd-${b64u(await crypto.subtle.digest('SHA-256', enc.encode(m.message_id || `${m.from}|${m.subject}|${m.date}`))).slice(0, 24)}`;
  const n = await afterIngest(c.env, a.company_id, [{ id, provider: 'forward', received_at: m.date && !isNaN(Date.parse(m.date)) ? new Date(m.date).toISOString() : nowIso(), mailbox: a.address, from_name: m.from_name ?? '', from_addr: m.from ?? '', subject: m.subject || '(no subject)', body: (m.text || strip(m.html ?? '')).slice(0, 8000) }]);
  await c.env.DB.prepare('UPDATE mail_accounts SET last_sync=?, updated_at=? WHERE id=?').bind(nowIso(), nowIso(), a.id).run();
  return c.json({ ok: true, stored: n });
});
