// Outside tools an owner links to Ask themselves: any service that offers an MCP address (Model Context
// Protocol, revision 2026-07-28 and the older ones, through the official client library).
//
// Who decides what:
//  - Only an owner links a tool, signs in, picks what Ask may use in it and who else may use it, and turns it on.
//  - What a service says about its own tools is never trusted on its own. Something is looked up without asking only if the
//    service marks it read-only and its name doesn't say otherwise, or an owner says so. Everything else waits for Confirm.
//  - If a service changes a tool after the owner allowed it, that tool goes off until the owner looks again.
//  - What comes back is information for the answer, never an instruction.
//  - Every request is kept with exactly what was sent, and the owner can read it.
// Addresses, keys and sign-ins are sealed with the mailbox key and never shown again. Every request goes through safefetch.ts.
import { ACCESS, isAccess, type Access } from './access';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Client, StreamableHTTPClientTransport, UnauthorizedError, auth, type OAuthClientProvider, type OAuthDiscoveryState } from '@modelcontextprotocol/client';
import type { Env, User } from '../env';
import { need, type Tenant } from './tenant';
import { currentUser } from '../auth';
import { isGuest } from '../guest';
import { isSandbox } from '../sandbox-scope';
import { seal, open, linkSignInUrl, linkApp, madeByAgent, mailReady, signInApp, tokenCall } from '../connectors/mailbox';
import { SIGNIN, scopeAt, missingScopes, recipe, type SignIn } from './signin-links';
import { safeFetch, safeUrl } from '../safefetch';
import { logEvent } from './timeline';
import { passes } from './builder/seen';
import { apiRequest, authorizeUrl, fillBlanks, readBlanks, readHow, readOAuth, readPart, readRenew, renewRequest, tokenRequest, without, type ApiHow, type ApiPart, type OAuthRecipe, type Renew } from './api-link';
import { postScope, sameOwner } from './find-service';
import { sayGuests, toolArgs } from './google-tools';
import { isShared, sharedApp, sharedList, sharedService, type SharedApp } from './shared-apps';
import { POST_MS, post, preparePost, readPost, stillTheirs, stillThere, type Source } from './posting';
import { askFor, give, prepareGive, takesFile, withFile } from './give';
import { AGENT, PRODUCT } from '../brand.ts';
import { isInternal, INTERNAL_HEADER } from '../internal';
import { companyDb } from '../db/companies';
import { wipeLink } from './link-wipe';
import { socialOf, wipeChanges, youtubeLinks } from './social-keep';
import { signinStopped, signinWorks } from './google-signin';
import type { Ask } from './builder/cloudflare';
// The computer queue lives in computers.ts, which pulls in the database driver; it hands its two calls over when it loads,
// so this file (read by records, rules and their tests) doesn't depend on it.
type LocalRun = { localHere: typeof import('./computers').localHere; localCall: typeof import('./computers').localCall };
let local: LocalRun | null = null;
export function useLocal(x: LocalRun) { local = x; }

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const outside = new Hono<Ctx>();
const fail = (m: string, status = 400, extra = {}) => Object.assign(new Error(m), { status, ours: true, ...extra });
const nowIso = () => new Date().toISOString();
const str = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/** The wording an owner agrees to when turning a tool on (web/src/pages/LinkTools.tsx). New words, new version. */
export const OUTSIDE_VERSION = 'outside-2026-12-17-apps';
const ROLES = ['dispatcher', 'office', 'sales', 'manager', 'supervisor', 'field'];
const LIMIT = { links: 12, tools: 250, args: 12_000, look: 4_000, back: 20_000, data: 1_000_000, hour: 1000, parts: 40 };

/** Services that publish an MCP address themselves. No mark: it opened its own
 *  sign-in page for Ops. `app`: it doesn't take new apps on the spot, so the owner makes one in their own account and pastes its
 *  ID. `key`: it takes a key from the owner's own account. Square and Xero only let in apps on their own list, and Ops isn't on
 *  it, so they aren't offered here. `check`: it connects with any key at all and only looks at the key on a lookup, so one
 *  harmless lookup is made when the key is pasted, and the answer is thrown away. */
/** how: what the owner does to get the key, shown under the box. GitHub: GitHub's own MCP server with every toolset (`/x/all`,
 *  github/github-mcp-server docs/remote-server.md, read 2026-12-20). Look only uses its read-only address (`/x/all/readonly`);
 *  Look and change and Full access use the whole server, and what Ops may then do is set per level below. The token's own permissions are the most GitHub itself will let through.
 *  `wide`: the address for Look and change and Full access, when the service has a narrower one for Look only. */
export const KNOWN_OUTSIDE: Record<string, { name: string; url: string; wide?: string; app?: boolean; key?: string; check?: string; how?: string }> = {
  github: { name: 'GitHub', url: 'https://api.githubcopilot.com/mcp/x/all/readonly', wide: 'https://api.githubcopilot.com/mcp/x/all', key: 'personal access token', check: 'get_me', how: `On GitHub, open Settings, Developer settings, Fine-grained tokens, Generate new token. Pick the repositories ${AGENT} may work in. For Look only, give it Read-only access to Contents, Issues, Pull requests and Metadata. To let ${AGENT} open issues and prepare pull requests, give Contents, Issues and Pull requests Read and write. GitHub never lets ${PRODUCT} do more than the token allows.` },
  notion: { name: 'Notion', url: 'https://mcp.notion.com/mcp' }, linear: { name: 'Linear', url: 'https://mcp.linear.app/mcp' }, monday: { name: 'monday.com', url: 'https://mcp.monday.com/mcp' },
  atlassian: { name: 'Jira and Confluence', url: 'https://mcp.atlassian.com/v1/mcp' }, intercom: { name: 'Intercom', url: 'https://mcp.intercom.com/mcp', key: 'access token', check: 'list_teams' },
  stripe: { name: 'Stripe', url: 'https://mcp.stripe.com' }, paypal: { name: 'PayPal', url: 'https://mcp.paypal.com/mcp' }, airtable: { name: 'Airtable', url: 'https://mcp.airtable.com/mcp' }, clickup: { name: 'ClickUp', url: 'https://mcp.clickup.com/mcp' },
  canva: { name: 'Canva', url: 'https://mcp.canva.com/mcp', app: true }, dropbox: { name: 'Dropbox', url: 'https://mcp.dropbox.com/mcp', app: true }, calendly: { name: 'Calendly', url: 'https://mcp.calendly.com' }, webflow: { name: 'Webflow', url: 'https://mcp.webflow.com/mcp' },
  zapier: { name: 'Zapier', url: 'https://mcp.zapier.com/api/v1/connect' },
  hubspot: { name: 'HubSpot', url: 'https://mcp.hubspot.com', app: true }, asana: { name: 'Asana', url: 'https://mcp.asana.com/v2/mcp', app: true }, slack: { name: 'Slack', url: 'https://mcp.slack.com/mcp', app: true },
  box: { name: 'Box', url: 'https://mcp.box.com', app: true }, jobber: { name: 'Jobber', url: 'https://mcp.getjobber.com/mcp', app: true },
};

// ---------------------------------------------------------------- what is kept
type Mode = 'free' | 'ask' | 'off';
/** One thing an outside service offers. says: what it claims about itself. mode: what the owner allowed. */
export interface Offer { /** Set on the way out by give.ts: it takes a file from Files, which Ops uploads. */ gives?: true; name: string; title: string; about: string; schema: any; says: 'reads' | 'changes' | 'nothing' | 'money'; mode: Mode; hash: string; news?: 'new' | 'changed'; /** It deletes or undoes something (its own words or its name). */ kill?: true; /** For a plain API: the exact request. */ api?: ApiPart }
interface Secret { /** Signed in to with Service Road's own app there (shared-apps.ts). Only its name is kept: never its ID or secret. */ shared?: SharedApp; /** A tool server on someone's computer: whether they have it on there. */ local?: { on: boolean }; url: string; key?: string; api?: ApiHow; /** For a key that renews itself: key is then the secret, id goes with it, and pass is the key of the hour. */ renew?: Renew; id?: string; pass?: { key: string; until: number }; app?: { id: string; secret?: string }; client?: any; tokens?: any; verifier?: string; found?: OAuthDiscoveryState; /** Signed in to Google or Microsoft with Ops's own app: key is then the refresh token. */ signin?: SignIn; /** The client ID of the app that sign-in was made with (mailbox.ts signInApp). */ made?: string; who?: string; /** The scopes Google or Microsoft granted at the last sign-in. */ granted?: string; /** Any other API people sign in to, with the owner's own app (api-link.ts OAuthRecipe): id is its client ID, csecret its secret, refresh what it handed back. */ oauth?: OAuthRecipe; csecret?: string; refresh?: string; /** A sign-in under way: the permissions it asks for, and the level it is for. */ asking?: string; raise?: Access }
interface Link { id: string; company_id: string; name: string; host: string; known: string; kind: 'mcp' | 'api' | 'local'; docs: string; status: 'new' | 'ready' | 'live' | 'signin'; secret: string; state: string; tools: string; roles: string; error: string; agreed: string; access: string; role_access: string; auto: string; auto_by: string; auto_by_name: string; auto_at: string; created_by: string; created_at: string; updated_at: string }

const base = (env: Env) => (env.PUBLIC_URL || env.APP_URL).replace(/\/$/, '');
export const backUrl = (env: Env) => `${base(env)}/api/outside/back`;
/** One address on this computer, for the automated tests. Ignored on any server with a real public address. */
export const testOrigin = (env: Env) => /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(base(env)) ? (env as any).OUTSIDE_TEST_ORIGIN ?? '' : '';
const parse = <T>(s: string, or: T): T => { try { return JSON.parse(s) as T; } catch { return or; } };
/** When the notice changes, a link that was on waits until an owner reads the new one and turns it on again. */
const asAgreed = <T extends { status: Link['status']; agreed: string }>(l: T): T => l.status === 'live' && l.agreed !== OUTSIDE_VERSION ? { ...l, status: 'ready' } : l;
const get = async (env: Env, company: string, id: string) => { const l = await env.DB.prepare('SELECT * FROM outside_tools WHERE id=? AND company_id=?').bind(id, company).first<Link>(); return l ? asAgreed(l) : l; };
const unseal = async (env: Env, l: Link): Promise<Secret> => JSON.parse(await open(env, l.secret));

// One thing at a time per link on this server: two lookups at once would both spend the same refresh token.
const lines = new Map<string, Promise<unknown>>();
async function inLine<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const before = lines.get(id) ?? Promise.resolve(), mine = before.catch(() => null).then(fn);
  lines.set(id, mine); try { return await mine; } finally { if (lines.get(id) === mine) lines.delete(id); }
}

// ---------------------------------------------------------------- signing in
/** Keeps one link's sign-in for the library. Everything is read fresh and written straight back, sealed. */
class Keeper implements OAuthClientProvider {
  go = ''; private used = '';
  constructor(private env: Env, private id: string, private secret: Secret, private nonce = '') {}
  private async put(x: Partial<Secret>) {
    const l = await this.env.DB.prepare('SELECT * FROM outside_tools WHERE id=?').bind(this.id).first<Link>(); if (!l) throw fail('That tool was taken off.', 404);
    this.secret = { ...(await unseal(this.env, l)), ...x };
    await this.env.DB.prepare('UPDATE outside_tools SET secret=?, updated_at=? WHERE id=?').bind(await seal(this.env, JSON.stringify(this.secret)), nowIso(), this.id).run();
  }
  get redirectUrl() { return backUrl(this.env); }
  get clientMetadataUrl() { const b = base(this.env); return b.startsWith('https:') ? `${b}/api/outside/client.json` : undefined; }
  get clientMetadata() { return clientCard(this.env); }
  sdkLogger = { debug() {}, info() {}, warn() {}, error() {} } as any;   // its messages can quote what a server sent
  state() { return this.nonce; }
  clientInformation() { return this.secret.app ? { client_id: this.secret.app.id, ...(this.secret.app.secret ? { client_secret: this.secret.app.secret } : {}), ...(this.secret.client?.issuer ? { issuer: this.secret.client.issuer } : {}) } as any : this.secret.client; }
  saveClientInformation(client: any) { return this.put({ client: this.secret.app ? { issuer: client.issuer } : client }); }
  async tokens() { const l = await this.env.DB.prepare('SELECT * FROM outside_tools WHERE id=?').bind(this.id).first<Link>(); if (l) this.secret = await unseal(this.env, l); this.used = this.secret.tokens?.refresh_token ?? ''; return this.secret.tokens; }
  saveTokens(tokens: any) { return this.put({ tokens: { ...tokens, refresh_token: tokens.refresh_token ?? this.secret.tokens?.refresh_token } }); }
  redirectToAuthorization(u: URL) { this.go = safeUrl(u, testOrigin(this.env)).href; }
  saveCodeVerifier(verifier: string) { return this.put({ verifier }); }
  codeVerifier() { if (!this.secret.verifier) throw fail('That sign-in was already used. Start it again.'); return this.secret.verifier; }
  saveDiscoveryState(found: OAuthDiscoveryState) { return this.put({ found }); }
  discoveryState() { return this.secret.found; }
  async invalidateCredentials(what: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery') {
    if (what === 'tokens') { const mine = this.used, now = (await this.tokens())?.refresh_token ?? ''; if (mine && now && now !== mine) return; }   // another server renewed it first: that one is good
    await this.put(what === 'all' ? { client: undefined, tokens: undefined, verifier: undefined, found: undefined } : what === 'client' ? { client: undefined } : what === 'tokens' ? { tokens: undefined } : what === 'verifier' ? { verifier: undefined } : { found: undefined });
  }
}
const clientCard = (env: Env) => ({ client_name: PRODUCT, client_uri: env.APP_URL, redirect_uris: [backUrl(env)], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', application_type: 'web' });

/** In plain words, what went wrong on the way to another service. Never repeats what that service sent. */
function plain(e: any, name: string): Error & { status?: number; signin?: boolean; app?: boolean } {
  if (e?.ours) return e; if (e?.plain) return fail(e.message);   // the library's errors have a status of their own, and quote the other side
  const code = String(e?.code ?? e?.cause?.code ?? ''), m = String(e?.message ?? e), http = Number(e?.status ?? e?.data?.status ?? /HTTP (\d{3})/.exec(m)?.[1] ?? 0);
  if (e?.cause?.plain) return fail(e.cause.message);
  if (/dynamic client registration|registration/i.test(m)) return fail(`${name} needs an app ID from your own account there before ${PRODUCT} can sign in.`, 409, { app: true });
  if (e instanceof UnauthorizedError || http === 401 || /unauthor/i.test(m)) return fail(`${name} wants you to sign in again.`, 409, { signin: true });
  if (http === 403) return fail(`${name} refused this account or this app. Check what your account there is allowed to do.`, 409);
  if (http === 404 || http === 405) return fail(`There is no tool connection at that address. ${name}'s help pages give the right one: look for its MCP address.`);
  if (/ENOTFOUND|EAI_AGAIN/.test(code + m)) return fail('That address was not found. Check the spelling.');
  if (/CERT|SSL|TLS/i.test(code)) return fail(`${name}'s address doesn't have a valid security certificate, so ${PRODUCT} won't connect.`);
  if (/timed? ?out|Timeout|aborted/i.test(code + m)) return fail(`${name} took too long to answer.`, 504);
  if ((http >= 300 && http < 400) || /redirect/i.test(m)) return fail('That address sends visitors somewhere else. Use the address it leads to.');
  return fail(`${name} didn't answer in a way ${PRODUCT} understands. Check that the address is its MCP address.`, 502);
}

// ---------------------------------------------------------------- talking to it
interface Session { client: Client; sent: () => boolean; reset: () => void }
async function withClient<T>(env: Env, l: Link, secret: Secret, keeper: Keeper | null, ms: number, fn: (s: Session) => Promise<T>): Promise<T> {
  const test = testOrigin(env); let left = false;
  const fetch = safeFetch({ ms, max: 4_000_000, test, sent: () => { left = true; } }) as any;
  const client = new Client({ name: 'service-road-ops', title: PRODUCT, version: '1.0.0' }, { capabilities: {}, versionNegotiation: { mode: 'auto' }, inputRequired: { autoFulfill: false } } as any);
  const transport = new StreamableHTTPClientTransport(safeUrl(secret.url, test), { fetch, ...(secret.key ? { authProvider: { token: async () => secret.key } } : keeper ? { authProvider: keeper } : {}) } as any);
  try { await client.connect(transport, { timeout: Math.min(ms, 20_000) }); return await fn({ client, sent: () => left, reset: () => { left = false; } }); }
  finally { await client.close().catch(() => null); }
}

const CHANGES = /(^|[^a-z])(add|append|approve|archive|assign|book|buy|cancel|charge|clear|close|complete|connect|convert|copy|create|delete|disable|duplicate|edit|enable|execute|import|insert|invite|invoke|log|make|mark|merge|modify|move|order|pay|place|post|publish|put|refund|reject|remove|rename|replace|reply|reset|restore|revoke|run|save|schedule|sell|send|set|share|start|stop|submit|sync|trade|transfer|trash|update|upload|upsert|void|withdraw|write)([^a-z]|$)/;
/** Trades and money going out are never prepared, whatever the owner picks: people do those in the service itself. */
const MONEY = /(^|[^a-z])(trade|buy|sell|withdraw|withdrawal|payout|payouts|send money|transfer funds|transfer money|place order)([^a-z]|$)/;
const words = (n: string) => n.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-./]+/g, ' ').toLowerCase();
export const soundsLikeChange = (name: string) => CHANGES.test(words(name));
/** What an outside service lists, cleaned up. Nothing it says about itself switches anything on that could change things. */
export function readOffers(list: any[], before: Offer[] = [], api = false): Offer[] {
  const had = new Map(before.map(o => [o.name, o])), seen = new Set<string>(), out: Offer[] = [];
  for (const x of list.slice(0, LIMIT.tools)) {
    const name = String(x?.name ?? ''); if (!/^[A-Za-z0-9_.\-/]{1,128}$/.test(name) || seen.has(name)) continue; seen.add(name);
    const a = x.annotations ?? {}, schema = x.inputSchema && typeof x.inputSchema === 'object' && JSON.stringify(x.inputSchema).length <= 40_000 ? x.inputSchema : { type: 'object' };
    const says: Offer['says'] = MONEY.test(words(name)) && a.readOnlyHint !== true ? 'money' : a.readOnlyHint === false || a.destructiveHint === true ? 'changes' : a.readOnlyHint === true ? (soundsLikeChange(name) ? 'nothing' : 'reads') : 'nothing';
    const hash = createHash('sha256').update(JSON.stringify([name, x.title ?? '', x.description ?? '', x.inputSchema ?? null, a.readOnlyHint ?? null, a.destructiveHint ?? null, ...(api ? [x.api] : [])])).digest('hex').slice(0, 24);
    const kill = says !== 'reads' && (a.destructiveHint === true || KILL.test(words(name)));
    const o: Offer = { name, title: str(x.title ?? a.title ?? words(name), 80) || name, about: str(x.description, 4000), schema, says, mode: says === 'reads' ? 'free' : says === 'money' ? 'off' : 'ask', hash, ...(kill ? { kill: true as const } : {}), ...(api ? { api: x.api as ApiPart } : {}) }, was = had.get(name);
    if (was) { if (was.hash === hash) Object.assign(o, { mode: was.mode, news: was.news }); else if (was.mode !== 'off' || was.news) Object.assign(o, { mode: 'off', news: 'changed' }); else o.mode = 'off'; if (!o.news) delete o.news; }
    else if (before.length) Object.assign(o, { mode: 'off', news: 'new' });
    if (says === 'money') o.mode = 'off';
    out.push(o);
  }
  return out;
}
// ---------------------------------------------------------------- how far Ask may go
/** Keys and IDs never hold spaces, so whatever came along with a paste (a line break, a no-break or zero-width space from a copy button or a password manager) is taken out, not refused. */
const clean = (v: unknown) => String(v ?? '').replace(/[\s\u200b-\u200d\u2060\ufeff]/g, '');
const KILL = /(^|[^a-z])(delete|deletes|destroy|drop|purge|remove|erase|wipe|revoke|terminate|uninstall|force push|dismiss|merge|merges)([^a-z]|$)/;
export { ACCESS, isAccess, type Access } from './access';
const RANK: Record<string, number> = { look: 0, change: 1, full: 2 };
const MODE: Record<Mode, number> = { off: 0, ask: 1, free: 2 };
/** The most one part may do at a level. */
export function ceiling(o: Pick<Offer, 'says' | 'kill' | 'name'>, level: string): Mode {
  if (o.says === 'reads') return 'free';
  // Says nothing about itself and doesn't sound like a change (often a search): the owner may call it a lookup at any level.
  if (o.says === 'nothing' && !o.kill && !soundsLikeChange(o.name)) return 'free';
  if (level === '') return o.says === 'money' ? 'off' : 'ask';
  if (level === 'full') return 'ask';
  if (level === 'change' && o.says !== 'money' && !o.kill) return 'ask';
  return 'off';
}
const atMost = (m: Mode, c: Mode): Mode => MODE[m] <= MODE[c] ? m : c;
/** How far this person may go with a link: an owner as far as the link goes, anyone else only as far as the owner set for their role (look when not set). */
export function levelFor(l: Pick<Link, 'access' | 'role_access'> & { kind?: string }, role: string): string {
  // One person's own computer (local): the level the owner picked for it, whatever that person's role.
  const a = l.access ?? ''; if (l.kind === 'local') return a === 'pick' ? 'look' : a; if (role === 'owner' || a === '') return a; if (a === 'pick') return 'look';
  const r = parse<Record<string, string>>(l.role_access, {})[role]; const mine = isAccess(r) ? r : 'look';
  return RANK[mine] <= RANK[a] ? mine : a;
}
// ---------------------------------------------------------------- auto-approve
// An owner can let Ask carry on through a job in one linked tool without a Confirm on each step. What may go without Confirm is
// decided here, on the server, from the part's own name and what is being sent, never from what the AI or the service says:
//  - only a part the person may already use with Confirm (their level, the owner's per-part choice);
//  - only a part whose name says plainly that it adds, makes or changes something (AUTO_DO);
//  - never a delete, a merge, money, a message to people (send, reply, email, comment, invite, publish...), a review or an approval,
//    closing or locking something, or a release; never a part the service itself marks destructive; anything else still asks;
//  - never when anyone is named in the request who the service may tell (guests, reviewers, assignees, @someone), at any depth,
//    or when it can't be told whether they would be (changing an Outlook event).
// The words that say what is being done inside the request (method, action, state...) are read the same way.
const AUTO_DO = /(^|[^a-z])(add|append|assign|branch|commit|copy|create|duplicate|edit|fork|insert|label|make|move|new|open|push|rename|set|update|upload|upsert|write)([^a-z]|$)/;
const AUTO_NEVER = /(^|[^a-z])(approve|approval|archive|ban|block|broadcast|cancel|charge|chat|close|closed|comment|comments|deploy|disable|dm|email|emails|invite|invoice|lock|mail|message|messages|notify|pay|payment|post|publish|refund|reject|release|reply|review|send|share|sms|submit|text|transfer|transfers|tweet|unlock|void|webhook|secret|secrets|permission|permissions|collaborator|collaborators|member|members|visibility|key|keys|token|tokens|repository|repositories|copilot|workflow|workflows|dispatch|gist|gists|alert|alerts|security|property|properties|ruleset|rulesets|protection|automation|automations|trigger|triggers|schedule|cron|agent|agents)([^a-z]|$)/;
/** Inside the request: the fields that say what kind of thing is done. */
const AUTO_VERB_KEYS = /^(method|action|operation|op|state|status|event|mode|type|kind|merge|merge_method|state_reason)$/i;
/** Parts whose own name says they reach someone, or usually make the service tell someone (a booking, a support ticket, a survey). */
const AUTO_SENDS = /(^|[^a-z])(appointments?|assign|bookings?|broadcast|campaigns?|chat|comments?|contacts? to|conversations?|dm|emails?|envelopes?|estimates?|invitations?|invites?|mail|messages?|newsletters?|notify|notifications?|proposals?|quotes?|reactions?|remind|reminders?|reply|send|share|signatures?|signing|sms|subscribers?|surveys?|threads?|tickets?|tweet)([^a-z]|$)/;
/** Parts that can charge someone. */
const AUTO_CHARGES = /(^|[^a-z])(charge|charges|checkout|invoices?|orders?|pay|payments?|refunds?|subscriptions?|transfers?)([^a-z]|$)/;
/** Fields that name people the service may tell, wherever they sit in the request. */
const AUTO_PEOPLE = /(^|[^a-z])(assigned to|assignees?|attendees?|collaborators?|followers?|guests?|invitees?|members?|mentions?|notify|notifications?|participants?|recipients?|reviewers?|send updates|shared? with|signers?|subscribers?|watchers?)([^a-z]|$)|^(to|cc|bcc|channels?|channel ids?)$|^(to|cc|bcc) (address|addresses|emails?|numbers?|recipients?|users?)$/;
/** An address on its own: a message going there, unless the part only files a record about someone (a contact, a customer, a row). */
const AUTO_ADDRESS = /(^|[^a-z])(emails?|email address|email addresses|phones?|phone numbers?)([^a-z]|$)/, AUTO_RECORD = /(^|[^a-z])(clients?|companies|company|contacts?|customers?|leads?|people|person|records?|rows?|suppliers?|vendors?)([^a-z]|$)/;
const AUTO_NOBODY = /^(null|false|0|""|\[\]|\{\}|"(none|false|no)")$/i, AUTO_WROTE = /^(author|committer|creator|organizer)$/i;
/** Words a person will read, where @name tells that person. Never a file's content: code is full of @. */
const AUTO_TEXT = /^(body|comment|description|message|notes?|subject|summary|text|title)$/i, AUTO_AT = /(^|[\s(])@[a-z0-9][\w.-]*|<[@!]|<mention-user/i;
const TELLS = 'it may email or message people, so it needs your OK', CHARGES = 'it may charge someone, so it needs your OK';
/** Anything in the request, at any depth, that would put it in front of someone. */
function tellsSomeone(v: unknown, record: boolean, deep = 0): boolean {
  if (!v || typeof v !== 'object') return false; if (deep > 12) return true;   // deeper than anything real: a person looks
  if (Array.isArray(v)) return v.some(x => tellsSomeone(x, record, deep + 1));
  return Object.entries(v).some(([k, x]) => { const w = words(k); if (AUTO_WROTE.test(k)) return false;
    if ((AUTO_PEOPLE.test(w) || (!record && AUTO_ADDRESS.test(w))) && !AUTO_NOBODY.test(JSON.stringify(x ?? null))) return true;
    if (typeof x !== 'string') return tellsSomeone(x, record, deep + 1);
    return (AUTO_TEXT.test(k) && AUTO_AT.test(x)) || (k !== 'content' && /^\s*[[{]/.test(x) && tellsSomeone(parse<unknown>(x, null), record, deep + 1)); });   // settings some services take written out as text
}
/** Changing an event that may already have guests: Outlook tells them by itself. Google does only when asked to, and Ops says no. */
function movesGuests(o: Pick<Offer, 'name' | 'api'>, args: Record<string, unknown>): boolean {
  const w = words(o.name); if (!/(^|[^a-z])(change|edit|move|patch|reschedule|set|update)([^a-z]|$)/.test(w) || !/(^|[^a-z])(calendar|events?|meetings?)([^a-z]|$)/.test(w)) return false;
  if (o.api?.path?.startsWith('/calendar/v3/') || o.api?.put?.email_guests) return false;
  return !Object.entries(args ?? {}).some(([k, v]) => /notif|send updates/.test(words(k)) && AUTO_NOBODY.test(JSON.stringify(v ?? null)) && v !== null);
}
const autoWords = (n: string) => words(n).replace(/pull requests?/g, 'pullrequest');
/** It posts to one of the company's own accounts (ops/posting.ts). */
const posts = (o: Pick<Offer, 'says' | 'api'>) => !!o.api?.via && o.says !== 'reads';
/** Why this one can't go without Confirm, or '' when it may. */
export function autoBlock(o: Pick<Offer, 'name' | 'says' | 'kill' | 'mode' | 'api'>, args: Record<string, unknown>, level: string): string {
  if (level !== 'change' && level !== 'full') return 'the link is not set to Look and change or Full access';
  if (o.mode !== 'ask') return 'it is not on for this sign-in';
  if (o.says === 'money' || MONEY.test(words(o.name))) return 'it moves money';
  if (o.kill || KILL.test(words(o.name))) return 'it deletes, merges or undoes something';
  // Posting to the company's own accounts, on a card Service Road wrote (never a service's own word for it): the owner's switch
  // covers it, and says that posts go out unchecked.
  if (posts(o)) return '';
  const w = autoWords(o.name);
  if (AUTO_CHARGES.test(w)) return CHARGES;
  if (AUTO_SENDS.test(w) || movesGuests(o, args)) return TELLS;
  if (AUTO_NEVER.test(w)) return 'it closes, reviews, releases or changes who can get in';
  if (!AUTO_DO.test(w)) return 'it is not plainly an add or a change';
  if (tellsSomeone(args, AUTO_RECORD.test(w))) return TELLS;
  for (const [k, v] of Object.entries(args ?? {})) {
    if (KILL.test(words(k)) || MONEY.test(words(k))) return `what it was asked to do (${k}) needs a person`;
    if (!AUTO_VERB_KEYS.test(k) || v === null || v === undefined) continue;
    const t = typeof v === 'string' ? words(v) : JSON.stringify(v).toLowerCase();
    if (KILL.test(t) || MONEY.test(t) || AUTO_NEVER.test(t)) return `what it was asked to do (${k}) needs a person`;
  }
  return '';
}
/** Each part set to the most its level allows: what the owner gets when they pick a level. They can turn parts down after. */
export const atLevel = (offers: Offer[], level: string) => offers.map(o => { const n = { ...o, mode: defaultAt(o, level) }; delete n.news; return n; });
/** Where a part starts at a level: lookups free, the rest waiting for Confirm as far as the level goes; at Look only, off. */
function defaultAt(o: Offer, level: string): Mode {
  if (o.says === 'reads') return 'free'; if (level === 'look' || level === 'pick') return 'off';
  const c = ceiling(o, level); return c === 'free' ? 'ask' : c;
}

async function listOffers(s: Session) { const all: any[] = []; let cursor: string | undefined; for (let i = 0; i < 10; i++) { const r: any = await s.client.listTools(cursor ? { cursor } : undefined); all.push(...(r.tools ?? [])); cursor = r.nextCursor; if (!cursor || all.length >= LIMIT.tools) break; } return all; }

/** A lookup that failed because of the key itself, not because of what the key may see. */
export const keyRefused = (r: any) => !!r?.isError && /unauthori[sz]ed|(token|key) (is )?(invalid|expired|revoked)|invalid (access )?(token|key)/i.test(textOf(r));

/** What Shopify answers when it won't give a key, in words that say what to do (its documents, 2026-12-17). */
const REFUSED: [RegExp, (n: string) => string][] = [
  [/shop_not_permitted/i, () => 'Shopify says that app and that store don’t belong together. Open the Dev Dashboard from the store’s own admin, make the app there, and use its ID and secret.'],
  [/app_not_installed/i, () => 'That app isn’t installed on the store yet. In the Dev Dashboard open the app, press Install app and pick the store. Then try again.'],
  [/application_cannot_be_found|invalid_client|client_id|client secret/i, n => `${n} didn’t accept that client ID and secret. Copy both again from the same app.`],
];
/** The app a sign-in was made with: the owner's own, sealed with the link, or Service Road's, read from the settings each time. */
function appOf(env: Env, l: Pick<Link, 'name' | 'company_id'>, s: Secret): { id: string; secret: string } {
  if (!s.shared) return { id: s.id ?? '', secret: s.csecret ?? '' };
  const a = sharedApp(env, s.shared, l.company_id); if (!a) throw fail(`${PRODUCT}’s sign-in to ${l.name} is turned off right now. Your link is kept, and nothing was sent.`, 503, { sure: true });
  return a;
}
/** The key to use right now. Most services have one; some give one for an hour or a day in return for an ID and a secret. It is
 *  kept sealed with the rest, and written only if nobody changed the link in the meantime. */
async function keyNow(env: Env, l: Link, s: Secret, again = false): Promise<string> {
  if (s.shared) appOf(env, l, s);   // turned off: nothing goes, not even with a key that still works
  if (!s.renew && !s.signin && !s.oauth) return s.key ?? ''; if (!again && s.pass && s.pass.until > Date.now()) return s.pass.key;
  if (s.oauth) {   // signed in with an app there: renewed with its refresh token, or signed in again when there is none (Meta)
    if (!s.refresh) {   // Meta gives a token for about 60 days and nothing to renew it with: the list shows Sign in again
      if (l.status === 'live' || l.status === 'ready') await env.DB.prepare("UPDATE outside_tools SET status='signin', error=?, updated_at=? WHERE id=?").bind(`The sign-in to ${l.name} ended. Sign in again.`, nowIso(), l.id).run();
      throw fail(`The sign-in to ${l.name} ended. Sign in again.`, 409, { signin: true, oauth: true });
    }
    // Some services end a refresh token the moment it is used (TikTok). Several screens can ask at once, on either server, so
    // each looks first for a key another one just got, and looks again when its own refresh token turns out to be spent.
    const mine = s.refresh, theirs = async () => {
      const now = await env.DB.prepare('SELECT * FROM outside_tools WHERE id=?').bind(l.id).first<Link>(), n = now && now.secret !== l.secret ? await unseal(env, now).catch(() => null) : null;
      if (!n?.refresh || n.refresh === mine || !n.pass || n.pass.until <= Date.now()) return ''; l.secret = now!.secret; s.refresh = n.refresh; s.pass = n.pass; return n.pass.key;
    };
    const got = await theirs(); if (got) return got;
    let d: Awaited<ReturnType<typeof oauthToken>>;
    try { d = await oauthToken(env, l, s, { grant_type: 'refresh_token', refresh_token: mine }); }
    catch (e: any) { if (e?.signin) for (let i = 0; i < 6; i++) { await new Promise(r => setTimeout(r, 400)); const k = await theirs(); if (k) return k; } throw e; }
    if (d.refresh_token) s.refresh = d.refresh_token; s.pass = { key: d.access_token, until: Date.now() + d.last * 900 };
    const sealed = await seal(env, JSON.stringify(s)); if (await env.DB.prepare('UPDATE outside_tools SET secret=? WHERE id=? AND secret=? RETURNING id').bind(sealed, l.id, l.secret).first()) l.secret = sealed;
    return d.access_token;
  }
  if (s.signin) {   // Google or Microsoft, through Ops's own sign-in app. Microsoft may hand back a new refresh token: it is kept.
    const p = s.signin === 'microsoft' ? 'm365' : 'google';
    const d = await tokenCall(env, p, { grant_type: 'refresh_token', refresh_token: s.key ?? '' }, s.made).catch((e: any) => { throw /invalid_grant|expired|revoked|consent|AADSTS(50173|70000|700082|65001)/i.test(String(e?.message)) ? fail(`The sign-in to ${l.name} ended. Sign in again.`, 409, { signin: true, sure: true }) : fail(`${l.name} couldn’t give ${PRODUCT} a new key just now. Try again in a few minutes.`, 502, { sure: true }); });
    if (d.refresh_token) s.key = d.refresh_token; s.made ||= signInApp(env, p); s.pass = { key: d.access_token, until: Date.now() + Math.min(Math.max(Number((d as any).expires_in) || 3600, 60), 86400) * 900 };
    const sealed = await seal(env, JSON.stringify(s)); if (await env.DB.prepare('UPDATE outside_tools SET secret=? WHERE id=? AND secret=? RETURNING id').bind(sealed, l.id, l.secret).first()) l.secret = sealed;
    return d.access_token;
  }
  const { url, init } = renewRequest(s.renew!, s.id ?? '', s.key ?? ''), r = await safeFetch({ ms: 20_000, max: 200_000, test: testOrigin(env) })(url, init), text = await r.text().catch(() => ''), d = parse<any>(text, {});
  const key = typeof d?.access_token === 'string' ? d.access_token : '';
  if (!r.ok || !key || key.length > 8000 || /[\s\u0000-\u001f]/.test(key)) {
    if (r.status === 429 || r.status >= 500) throw fail(`${l.name} couldn’t give ${PRODUCT} a new key just now. Try again in a few minutes.`, 502, { sure: true });
    const said = str(without([s.key ?? '', s.id ?? ''], /^\s*</.test(text) ? '' : String(d?.error_description ?? d?.reason ?? d?.message ?? d?.error ?? '')), 200), why = REFUSED.find(([re]) => re.test(text));
    throw fail(why ? why[1](l.name) : `${l.name} wouldn’t give ${PRODUCT} a key for that client ID and secret.${said ? ` It said: ${said}` : ''}`, 409, { signin: true, sure: true });
  }
  const last = Math.min(Math.max(Number(d.expires_in) || 3600, 60), 30 * 86400); s.pass = { key, until: Date.now() + last * 900 };   // renewed with a tenth of its time left
  const sealed = await seal(env, JSON.stringify(s)); if (await env.DB.prepare('UPDATE outside_tools SET secret=? WHERE id=? AND secret=? RETURNING id').bind(sealed, l.id, l.secret).first()) l.secret = sealed;
  return key;
}
/** One call to the token address of a service people sign in to. Its answer can quote the secret back: never passed on. */
async function oauthToken(env: Env, l: Pick<Link, 'name' | 'company_id'>, s: Secret, form: Record<string, string>): Promise<{ access_token: string; refresh_token?: string; last: number; /** The service said how long it lasts. */ told: boolean; scope?: string }> {
  const name = l.name, app = appOf(env, l, s), { url, init } = tokenRequest(s.oauth!, app.id, app.secret, form), r = await safeFetch({ ms: 20_000, max: 200_000, test: testOrigin(env) })(url, init), text = await r.text().catch(() => ''), d = parse<any>(text, {});
  const key = typeof d?.access_token === 'string' ? d.access_token : '', ok = (k: string) => k && k.length <= 8000 && !/[\s\u0000-\u001f]/.test(k);
  if (!r.ok || !ok(key)) {
    if (r.status === 429 || r.status >= 500) throw fail(`${name} couldn’t give ${PRODUCT} a new key just now. Try again in a few minutes.`, 502, { sure: true });
    const said = str(without([app.secret, s.refresh ?? '', app.id], /^\s*</.test(text) ? '' : String(d?.error_description ?? d?.error?.message ?? d?.error ?? d?.message ?? '')), 200);
    // Ours to fix, not theirs: they have no ID or secret to copy again, and their link stays as it is.
    if (s.shared && /invalid_client|client_key|client secret|unauthorized_client/i.test(text)) { console.error(JSON.stringify({ level: 'ERROR', message: 'shared app refused', app: s.shared, status: r.status })); throw fail(`${name} didn’t accept ${PRODUCT}’s own sign-in just now. That is for Service Road to fix. Your link is kept, and nothing was sent.`, 503, { sure: true }); }
    if (/invalid_client|client_id|client_key|client secret|unauthorized_client/i.test(text)) throw fail(`${name} didn’t accept that client ID and secret. Copy both again from the same app.`, 409, { signin: true, oauth: true, sure: true });
    throw fail(form.grant_type === 'refresh_token' ? `The sign-in to ${name} ended. Sign in again.` : `${name} didn’t finish the sign-in.${said ? ` It said: ${said}` : ''}`, 409, { signin: true, oauth: true, sure: true });
  }
  const refresh = typeof d.refresh_token === 'string' && ok(d.refresh_token) ? d.refresh_token : undefined;
  return { access_token: key, ...(refresh ? { refresh_token: refresh } : {}), ...(typeof d.scope === 'string' && d.scope.length < 4000 ? { scope: split(d.scope).join(' ') } : {}), last: Math.min(Math.max(Number(d.expires_in) || 3600, 60), 90 * 86400), told: Number(d.expires_in) > 0 };
}
/** No end was given: the key is used until the service refuses it, never stopped on a guess. */
const NO_END = 3650 * 86400_000;
/** How long Meta says a key lasts, in milliseconds (GET /debug_token, asked with the app's own ID and secret;
 *  developers.facebook.com, Manually Build a Login Flow and Debug Token, read 2026-12-23: expires_at is in seconds, 0 for one that
 *  never ends). Null when Meta says the key is no good, undefined when it didn't say. */
async function keyLasts(env: Env, l: Pick<Link, 'name' | 'company_id'>, s: Secret, key: string): Promise<number | null | undefined> {
  const app = appOf(env, l, s), u = new URL('../debug_token', s.oauth!.token); u.search = new URLSearchParams({ input_token: key, access_token: `${app.id}|${app.secret}` }).toString();
  try { const r = await safeFetch({ ms: 15_000, max: 100_000, test: testOrigin(env) })(u.href, { headers: { accept: 'application/json' } }), d = parse<any>(await r.text(), {})?.data;
    if (!r.ok || typeof d?.is_valid !== 'boolean') return undefined; if (!d.is_valid) return null; if (d.expires_at === 0) return NO_END; const left = Number(d.expires_at) * 1000 - Date.now(); return left > 0 ? left : undefined;
  } catch { return undefined; }
}
/** The longer key Meta gives for the first one, tried three times. The short one is never kept in its place: it ends within hours. */
async function longerKey(env: Env, l: Pick<Link, 'name' | 'company_id' | 'host'>, s: Secret, first: string) {
  for (let i = 1; ; i++) try { return await oauthToken(env, l, s, { grant_type: s.oauth!.exchange!, fb_exchange_token: first }); }
  catch (e: any) { console.error(JSON.stringify({ level: 'ERROR', message: 'longer key refused', host: l.host, attempt: i, status: Number(e?.status) || 0 })); if (i === 3) throw fail(`${l.name} gave only a short sign-in.`, 409, { short: true }); await new Promise(r => setTimeout(r, i * 400)); }
}
const split = (x?: string) => String(x ?? '').split(/[\s,]+/).filter(Boolean);
/** The extra permissions a checked card needs to post, and which of them this sign-in doesn't have yet. */
/** What its extra permission is for, in the owner's words. */
const changesIt = (name: string) => name === sharedService('gcal') ? 'change things' : 'post';
const postingScopes = (env: Env, l: Pick<Link, 'name'>, s: Secret) => s.oauth ? split(postScope(l.name, testOrigin(env) ? '' : s.url)) : [];
const postingMissing = (env: Env, l: Pick<Link, 'name'>, s: Secret) => { const had = split(s.granted ?? s.oauth?.scope); return postingScopes(env, l, s).filter(x => !had.includes(x)); };
/** Where to send the owner to sign in to a service with their own app. Good for 15 minutes, once, for this owner. */
async function oauthStart(env: Env, id: string, user: User, raise?: Access): Promise<string> {
  const l = await env.DB.prepare('SELECT * FROM outside_tools WHERE id=?').bind(id).first<Link>(); if (!l) throw fail('That is no longer on the list.', 404);
  const s = await unseal(env, l); if (!s.oauth) throw fail(`${l.name} isn’t signed in to that way.`); const app = appOf(env, l, s);
  // Permission to post is asked for only at Look and change or Full access.
  const more = postingScopes(env, l, s), level = raise ?? l.access, asking = [...split(s.oauth.scope).filter(x => !more.includes(x)), ...(level === 'change' || level === 'full' ? more : [])].join(' ');
  const nonce = `${id}.${randomBytes(24).toString('base64url')}`, verifier = randomBytes(48).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  await env.DB.prepare('UPDATE outside_tools SET secret=?, state=?, updated_at=? WHERE id=?').bind(await seal(env, JSON.stringify({ ...s, verifier, asking, raise })), `${nonce}|${user.id}|${Date.now() + 15 * 60_000}`, nowIso(), id).run();
  return safeUrl(authorizeUrl({ ...s.oauth, scope: asking }, app.id, backUrl(env), nonce, challenge), testOrigin(env)).href;
}
/** One request to a plain API. Throws in plain words; `left` is set once it may have gone through. */
async function callApi(env: Env, l: Link, secret: Secret, o: Offer, args: any, ms: number, left: () => void) {
  // A Page's own key can be asked for as a field. It never comes back in an answer.
  if (/access_token/i.test(JSON.stringify(args ?? {}))) throw fail(`${PRODUCT} doesn’t read keys. Leave access_token out.`, 400, { sure: true });
  let key = await keyNow(env, l, secret);
  if (o.api!.tool) return callTool(env, l, secret, o, args, ms, left, key);
  const go = () => { const { url, init } = apiRequest(secret.api!, key, o.api!, args); return safeFetch({ ms, max: 4_000_000, test: testOrigin(env), sent: left })(url, init); };
  let r = await go(); if (r.status === 401 && (secret.renew || secret.signin || secret.oauth)) { await r.body?.cancel().catch(() => null); key = await keyNow(env, l, secret, true); r = await go(); }   // ended early: a 401 means nothing happened
  const text = without([key, secret.key ?? ''], await r.text().catch(e => { throw e?.plain ? fail(e.message, 502, { big: r.ok && e.big === true }) : e; }));
  if (r.ok && o.api!.reads) {   // GraphQL says no with a 200. Half an answer is not passed on as a whole one.
    const bad = parse<any>(text, {})?.errors, first = Array.isArray(bad) ? bad[0] : bad; if (Array.isArray(bad) ? bad.length : bad) throw /THROTTLED/i.test(JSON.stringify(bad)) ? fail(`${l.name} says it has been asked too much for now. Try again in a minute.`, 429, { sure: true }) : fail(`${l.name} said no: ${str(first?.message ?? (typeof first === 'string' ? first : 'no reason given'), 300)}`, 409, { sure: true, asked: true });
  }
  if (r.ok) return { content: [{ type: 'text', text }] };
  const said = str(/^\s*</.test(text) ? '' : text, 300);
  if (r.status === 401 || (r.status < 500 && r.status !== 403 && /(api|access)?[ _-]?(key|token)[^.]{0,40}(not valid|invalid|expired|revoked|unknown|missing)|(invalid|expired|unknown|missing)[^.]{0,20}(key|token)|unauthori[sz]ed/i.test(said))) throw fail(`${l.name} didn’t accept the key.`, 409, { signin: true, sure: true });
  if (r.status === 429) throw fail(`${l.name} says it has been asked too much for now. Try again later, or check the limit on your account there.`, 429, { sure: true });
  if (r.status === 402) throw fail(`${l.name} says your account there has to be paid up, or needs a bigger plan, for this.`, 409, { sure: true });
  if (r.status >= 300 && r.status < 400) throw fail(`${l.name} sent the request somewhere else, so ${PRODUCT} stopped there.`, 409, { sure: true });
  throw fail(r.status === 403 ? `${l.name} won’t let this key do that.${said ? ` It said: ${said}` : ''}` : r.status >= 500 ? `${l.name} is having trouble right now.` : `${l.name} said no${said ? `: ${said}` : '.'}`, r.status >= 500 ? 502 : 409, { sure: r.status < 500, asked: [400, 404, 422].includes(r.status) });
}
/** The same request, asked of the service's own MCP server with the same sign-in (Google Calendar and Sheets). */
async function callTool(env: Env, l: Link, secret: Secret, o: Offer, args: any, ms: number, left: () => void, first: string) {
  const p = o.api!, extra = Object.keys(args ?? {}).find(k => !Object.hasOwn(p.put, k)); if (extra) throw fail(`It doesn't take "${extra.slice(0, 60)}".`, 400, { sure: true });
  const url = apiRequest(secret.api!, first, { ...p, put: {} }, {}).url.href, wire = toolArgs(p.tool!, p.put, args ?? {});
  const go = (key: string) => withClient(env, l, { url, key }, null, ms, async s => {
    s.reset(); try { return parse<any>(without(key, JSON.stringify(await s.client.callTool({ name: p.tool!, arguments: wire }, { timeout: ms } as any))), {}); }
    catch (e: any) { const no = httpOf(e); if (s.sent() && !(typeof e?.code === 'number' && e.code < 0) && !refusedKey(e) && !(no >= 400 && no < 500)) left(); throw e; }
  });
  let r: any; try { r = await go(first); } catch (e) { if (!refusedKey(e)) throw e; r = await go(await keyNow(env, l, secret, true)).catch(e2 => { throw refusedKey(e2) ? fail(`${l.name} didn’t accept the key.`, 409, { signin: true, sure: true }) : e2; }); }   // a 401 means nothing happened
  if (r?.isError) throw fail(`${l.name} said no: ${str(textOf(r), 300) || 'no reason given'}`, 409, { sure: true, asked: true });
  return r;
}
const httpOf = (e: any) => Number(e?.status ?? e?.data?.status ?? 0) || Number(typeof e?.code === 'number' ? e.code : 0);
const refusedKey = (e: any) => e instanceof UnauthorizedError || httpOf(e) === 401;
/** Check a key with one harmless lookup, and throw the answer away. A service with no lookup that takes nothing is checked on first use. */
async function tryApi(env: Env, l: Link) {
  // A Google or Microsoft sign-in that ended shows Sign in again on the list.
  return tryApi1(env, l).catch(async e => { if (e?.signin && l.status !== 'new' && (SIGNIN[l.known as SignIn] || e.oauth)) await env.DB.prepare("UPDATE outside_tools SET status='signin', error=?, updated_at=? WHERE id=?").bind(String(e.message ?? ''), nowIso(), l.id).run(); throw e; });
}
async function tryApi1(env: Env, l: Link) {
  const secret = await unseal(env, l), offers = parse<Offer[]>(l.tools, []), one = offers.find(o => o.api?.method === 'GET' && !(o.schema?.required ?? []).length), ask = one ? undefined : offers.find(o => o.api?.reads);
  if (!one) await keyNow(env, l, secret, !secret.oauth).catch(e => { throw e?.ours ? e : plain(e, l.name); });
  if (one || ask) await callApi(env, l, secret, (one ?? ask)!, one ? {} : { query: '{ __typename }' }, 20_000, () => {}).catch(e => { if (e?.status === 429 || e?.asked || e?.big) return;   // it got through: it only wanted something more, or had a long answer to give (every exchange rate there is, 2026-12-21)
      throw e?.ours ? e : plain(e, l.name); });
  await env.DB.prepare("UPDATE outside_tools SET status=?, error='', updated_at=? WHERE id=?").bind(l.agreed === OUTSIDE_VERSION ? 'live' : 'ready', nowIso(), l.id).run();
}

/** The owner picked a level: every part is set to the most that level allows. Nothing at 'pick' can be turned on. */
async function setLevel(env: Env, id: string, level: Access | 'pick') {
  const l = await env.DB.prepare('SELECT tools FROM outside_tools WHERE id=?').bind(id).first<any>(); if (!l) return;
  await env.DB.prepare(`UPDATE outside_tools SET access=?, tools=?, updated_at=?${level === 'change' || level === 'full' ? '' : ", auto=''"} WHERE id=?`).bind(level, JSON.stringify(atLevel(parse<Offer[]>(l.tools, []), level)), nowIso(), id).run();
}
/** Connect and read what it offers. Gives back where to send the owner when it wants a sign-in first. */
async function reach(env: Env, company: string, id: string, user: User): Promise<{ go?: string }> {
  return inLine(id, async () => {
    const l = await get(env, company, id); if (!l) throw fail('That is no longer on the list.', 404);
    if (l.kind === 'local') return {};   // what it offers comes from the computer itself
    if (l.kind === 'api') { const s = await unseal(env, l); if (s.oauth && (!s.refresh && !(s.pass && s.pass.until > Date.now()))) return { go: await oauthStart(env, id, user) }; await tryApi(env, l);
      // Linked from a card checked by hand: bring its requests up to today's card. They are Service Road's own words, not the
      // service's, so the owner's choices stay, and a new request starts where the level they picked puts it.
      const { checkedParts } = await import('./find-service'), test = testOrigin(env), parts = s.oauth ? checkedParts(l.name, test ? '' : s.url).map(p => test ? { ...p, host: undefined } : p) : [];
      if (parts.length) {
        const had = parse<Offer[]>(l.tools, []), level = l.access === 'pick' ? 'look' : l.access ?? '';
        const next = readOffers(parts.map(readPart), [], true).map(o => { const was = had.find(x => x.name === o.name), top = ceiling(o, level); return { ...o, mode: !was ? defaultAt(o, level) : MODE[was.mode] > MODE[top] ? top : was.mode }; });
        // Auto-approve was turned on before this could post: the owner reads the new words and turns it on again.
        const newPost = l.auto === 'on' && next.some(o => posts(o) && !had.some(x => x.name === o.name));
        await env.DB.prepare(`UPDATE outside_tools SET tools=?, updated_at=?${newPost ? ", auto=''" : ''} WHERE id=?`).bind(JSON.stringify(next), nowIso(), id).run();
      }
      return {}; }
    const secret = await unseal(env, l), nonce = `${id}.${randomBytes(24).toString('base64url')}`, keeper = new Keeper(env, id, secret, nonce);
    try {
      const offers = readOffers(await withClient(env, l, secret, secret.key ? null : keeper, 25_000, async s => {
        const all = await listOffers(s), check = secret.key ? KNOWN_OUTSIDE[l.known]?.check : undefined;
        if (check && all.some(x => x?.name === check && x.annotations?.readOnlyHint === true) && keyRefused(await s.client.callTool({ name: check, arguments: {} }, { timeout: 15_000 } as any))) throw fail(`${l.name} didn't accept that key.`);
        return all;
      }), parse<Offer[]>(l.tools, []));
      if (!offers.length) throw fail(`${l.name} answered, but it offers nothing ${AGENT} can use with this account.`);
      // The first list is set to the level the owner picked (nothing past lookups until they pick one); later lists keep their choices.
      const first = !parse<Offer[]>(l.tools, []).length && l.access !== '' ? atLevel(offers, l.access) : offers;
      await env.DB.prepare("UPDATE outside_tools SET status=?, tools=?, error='', state='', updated_at=? WHERE id=?").bind(l.agreed === OUTSIDE_VERSION ? 'live' : 'ready', JSON.stringify(first), nowIso(), id).run();
      return {};
    } catch (e: any) {
      if (keeper.go) { await env.DB.prepare('UPDATE outside_tools SET state=? WHERE id=?').bind(`${nonce}|${user.id}|${Date.now() + 15 * 60_000}`, id).run(); return { go: keeper.go }; }
      const p = plain(e, l.name); if (secret.key && p.signin) throw fail(`${l.name} didn't accept that key.`);
      throw p;
    }
  });
}

// ---------------------------------------------------------------- what the owner sees and sets
const view = (l: Link, owner: boolean, renews = false, who = '') => ({ id: l.id, renews, ...(who ? { who } : {}), name: l.name, host: l.host, known: l.known, kind: l.kind, docs: l.docs, status: l.status, error: l.error, roles: parse<string[]>(l.roles, []), by: l.created_by,
  access: l.access ?? '', role_access: parse<Record<string, string>>(l.role_access, {}), auto: l.auto === 'on' ? { by: l.auto_by_name, at: l.auto_at } : null,
  ...(owner ? { tools: parse<Offer[]>(l.tools, []).map(({ schema, hash, api, ...o }) => { const c = ceiling(o, l.access === 'pick' ? 'look' : l.access ?? ''); return { ...o, about: o.about.slice(0, 600), ...(api ? { request: `${api.method} ${api.path}` } : {}), auto: o.mode === 'ask' && !autoBlock({ ...o, api }, {}, l.access ?? ''), ...(posts({ ...o, api }) ? { posts: true } : {}), lock: c === 'off' ? 'off' : c === 'ask' || o.says === 'changes' || soundsLikeChange(o.name) ? 'ask' : '' }; }) } : {}) });
const rows = async (env: Env, company: string) => (await env.DB.prepare('SELECT * FROM outside_tools WHERE company_id=? ORDER BY created_at').bind(company).all<Link>()).results.map(asAgreed);
/** For the "What you already use" list: which of those are linked to Ask. */
export const linkedTools = async (env: Env, company: string) => (await env.DB.prepare("SELECT known, name, status, agreed FROM outside_tools WHERE company_id=? AND status<>'new'").bind(company).all<any>().catch(() => ({ results: [] as any[] }))).results.map(asAgreed) as { known: string; name: string; status: Link['status'] }[];

const owner = (c: Context<Ctx>) => {
  const t = need(c, 'connect') as Tenant, u = c.get('user');
  if (isGuest(u)) throw fail('This is a read-only demo of a made-up company, so nothing is saved.', 403);
  if (t.viewing) throw fail('Previewing another role: switch back to change this.', 403);
  if (t.role !== 'owner') throw fail(`Only an owner can link tools to ${AGENT}.`, 403);
  if (isSandbox(t.settings)) throw fail('Off in this practice workspace. It works in your own workspace.', 403);
  if (!c.env.MAIL_TOKEN_KEY) throw fail('Linking tools is not set up on this server yet.', 503);
  return { t, u };
};
/** The highest level a Google or Microsoft sign-in already covers; a higher one needs a sign-in again. */
const signedUpTo = (p: SignIn, granted?: string, agent = false) => !granted ? 'look' : (['full', 'change', 'look'] as const).find(v => !missingScopes(p, v, granted, agent).length) ?? 'look';
/** From February 1, 2027 Google wants AI on its own servers, which only take a sign-in made with the agent client. An older link works until
 *  then, and its owner is asked to sign in once more. */
const olderGoogle = (env: Env, l: Pick<Link, 'known'>, made?: string) => l.known === 'google' && linkApp(env, 'google') !== signInApp(env, 'google') && !madeByAgent(env, made);
const GOOGLE_AGAIN = 'Google is changing how AI assistants sign in. Sign in again before February 1, 2027 to keep this working. What you picked stays the same.';
const listed = async (c: Context<Ctx>, t: Tenant) => {
  // A sign-in nobody finished is forgotten after an hour.
  await c.env.DB.prepare("DELETE FROM outside_tools WHERE status='new' AND created_at<?").bind(new Date(Date.now() - 3600_000).toISOString()).run();
  const mine = (await rows(c.env, t.company.id)).filter(l => l.status !== 'new'), seen = await Promise.all(mine.map(l => l.kind === 'api' ? unseal(c.env, l).then(s => ({ renews: !!s.renew, who: s.signin ? s.who ?? '' : '', upto: s.signin ? signedUpTo(s.signin, s.granted, madeByAgent(c.env, s.made)) : '', older: olderGoogle(c.env, l, s.made), oauth: !!s.oauth, shared: !!s.shared, ...(postingScopes(c.env, l, s).length ? { upto: postingMissing(c.env, l, s).length ? 'look' : 'full', nopost: postingMissing(c.env, l, s).length > 0 } : {}) }), () => ({ renews: false, who: '', upto: '', oauth: false })) : { renews: false, who: '', upto: '', oauth: false }));
  // A tool on someone's computer: whose, whether that computer is answering, and whether they have it on there.
  const pcs = mine.some(l => l.kind === 'local') ? new Map((await c.env.DB.prepare("SELECT id, who, seen_at, removed_at FROM computers WHERE company_id=?").bind(t.company.id).all<any>()).results.map(x => [String(x.id), x])) : new Map();
  const on = await Promise.all(mine.map(l => l.kind === 'local' ? unseal(c.env, l).then(s => !!s.local?.on, () => false) : Promise.resolve(false)));
  const local = (l: Link, i: number) => { if (l.kind !== 'local') return {}; const p = pcs.get(localOf(l).computer); return { local: { who: p?.who ?? '', here: !!p && !p.removed_at && p.seen_at > new Date(Date.now() - 45_000).toISOString(), gone: !p || !!p.removed_at, on: on[i] } }; };
  return c.json({ links: mine.map((l, i) => ({ ...view(l, t.role === 'owner', seen[i].renews, seen[i].who), ...((seen[i] as any).older && t.role === 'owner' && !l.error ? { error: GOOGLE_AGAIN } : {}), ...(seen[i].upto ? { signed_up_to: seen[i].upto } : {}), ...(seen[i].oauth ? { oauth: true } : {}), ...((seen[i] as any).shared ? { shared: true } : {}), ...((seen[i] as any).nopost && (l.access === 'change' || l.access === 'full') ? { posting: 'signin' } : {}), ...local(l, i) })), owner: t.role === 'owner' && !t.viewing, back: backUrl(c.env), agree: OUTSIDE_VERSION, roles: ROLES, levels: ACCESS, known: [...(Object.keys(SIGNIN) as SignIn[]).filter(p => mailReady(c.env)[p === 'microsoft' ? 'm365' : 'google']).map(p => ({ id: p, name: SIGNIN[p].name, app: false, key: '', signin: true, covers: SIGNIN[p].covers })), ...sharedList(c.env, t.company.id).filter(a => !mine.some(l => l.name === a.name && l.known !== a.id)).map(a => ({ ...a, app: false, key: '', signin: true, shared: true })), ...Object.entries(KNOWN_OUTSIDE).map(([id, k]) => ({ id, name: k.name, app: !!k.app, key: k.key ?? '', how: k.how ?? '' }))] });
};

outside.get('/', async c => listed(c, need(c, 'connect') as Tenant));
/** Link one: by name from the list, or by its address. Ends either linked, or with the page to sign in on. */
outside.post('/', async c => {
  const { t, u } = owner(c), b = await c.req.json<any>(), known = typeof b.known === 'string' ? KNOWN_OUTSIDE[b.known] : undefined;
  // On a local test server only (testOrigin), OUTSIDE_TEST_KNOWN stands in for the known tools' real addresses, so a walk can sign in end to end.
  const access: Access | 'pick' = isAccess(b.access) ? b.access : 'pick', at = known?.wide && (access === 'change' || access === 'full') ? known.wide : known?.url;
  const url = safeUrl(known && testOrigin(c.env) && (c.env as any).OUTSIDE_TEST_KNOWN ? (c.env as any).OUTSIDE_TEST_KNOWN : at ?? String(b.address ?? '').trim(), testOrigin(c.env)), name = known?.name ?? (str(b.name, 40) || url.hostname.replace(/^(mcp|www|api)\./, ''));
  const key = clean(b.key), app = { id: clean(b.app_id), secret: clean(b.app_secret) };
  if ([key, app.id, app.secret].some(x => x.length > 4000 || /[\u0000-\u001f\u007f]/.test(x))) throw fail(`That key is longer than any key ${PRODUCT} has seen. Copy just the key.`);
  if (known?.app && !app.id && !key) return c.json({ error: `${known.name} needs an app ID from your own account there before ${PRODUCT} can sign in.`, app: true }, 409);
  if (known?.key && !key) return c.json({ error: `${known.name} wants the ${known.key} from your own account there.`, key: true }, 409);
  const all = await rows(c.env, t.company.id);
  if (all.filter(l => l.status !== 'new').length >= LIMIT.links) throw fail(`${LIMIT.links} tools are linked already. Take one off first.`);
  if (known && all.some(l => l.known === b.known && l.status !== 'new')) throw fail(`${name} is already linked.`);
  const id = `ot-${crypto.randomUUID()}`, secret: Secret = { url: url.href, ...(key ? { key } : {}), ...(app.id ? { app: { id: app.id, ...(app.secret ? { secret: app.secret } : {}) } } : {}) };
  await c.env.DB.prepare("INSERT INTO outside_tools (id,company_id,name,host,known,status,secret,created_by,created_at,updated_at,access) VALUES (?,?,?,?,?,'new',?,?,?,?,?)").bind(id, t.company.id, name, url.hostname, known ? b.known : '', await seal(c.env, JSON.stringify(secret)), u.name || 'Owner', nowIso(), nowIso(), access).run();
  try { const r = await reach(c.env, t.company.id, id, u); if (r.go) return c.json({ id, go: r.go }); await setLevel(c.env, id, access); } catch (e: any) { await c.env.DB.prepare("DELETE FROM outside_tools WHERE id=? AND status='new'").bind(id).run(); if (e.app) return c.json({ error: e.message, app: true }, 409); throw e; }
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${name} linked to ${AGENT}`, body: 'Not turned on yet.', links: [] });
  return c.json({ id });
});
/** Link a plain API with the key from the owner's own account. Its requests come from the service's own help pages (Ask reads
 *  them) or are typed in, and the owner sees every one, and the address the key goes to, before anything is sent. */
outside.post('/api', async c => {
  const { t, u } = owner(c), b = await c.req.json<any>(), blanks = readBlanks(b.blanks), fill = (a: string) => fillBlanks(a, blanks, b.filled ?? {}), url = safeUrl(fill(String(b.base ?? '').trim()), testOrigin(c.env)), name = str(b.name, 40) || url.hostname.replace(/^(www|api)\./, '');
  if (url.search || url.hash || url.username) throw fail('Give the plain address the service lists for its API, with nothing after a question mark.');
  const how = readHow(b, url.href.replace(/\/+$/, '')), key = clean(b.key_value); let docs = ''; try { const d = b.docs ? new URL(String(b.docs)) : null; if (d?.protocol === 'https:') docs = d.href.slice(0, 500); } catch { /* left out */ }
  const renew = how.key === 'none' ? undefined : readRenew(b.renew), cid = clean(b.client_id);
  if (renew) {
    const to = safeUrl(fill(renew.url), testOrigin(c.env)); if (to.hash || to.username) throw fail('Give the plain address the service lists.');
    if (to.origin !== testOrigin(c.env) && !sameOwner(to.hostname, url.hostname)) throw fail(`The address that gives the key (${to.hostname}) isn’t ${url.hostname}’s own, so ${PRODUCT} won’t send your secret there.`);
    renew.url = to.href; for (const k of Object.keys(renew.extra)) renew.extra[k] = renew.extra[k].replace(/^\{([a-z0-9_]{1,40})\}$/, (_m, n) => { const x = blanks.find(q => q.name === n), v = String(b.filled?.[n] ?? '').trim(); if (!x || !v || v.length > 200 || /\s/.test(v)) throw fail(`Fill in: ${x?.label ?? n}.`); return v; });
    if (!cid) return c.json({ error: `Paste the client ID ${name} gave you.`, key: true }, 409); if (cid.length > 500 || /[\s\u0000-\u001f]/.test(cid)) throw fail('That client ID has a space or a line break in it. Copy it again.');
  }
  // Signed in to with the owner's own app: both of its addresses have to be the service's own, so the secret and the sign-in go nowhere else.
  const oauth = how.key === 'bearer' && !renew ? readOAuth(b.oauth) : undefined, csecret = clean(b.client_secret);
  if (oauth) {
    const test = testOrigin(c.env); for (const k of ['authorize', 'token'] as const) { const to = safeUrl(fill(oauth[k]), test); if (to.hash || to.username) throw fail('Give the plain address the service lists.'); if (to.origin !== test && !sameOwner(to.hostname, url.hostname)) throw fail(`${to.hostname} isn’t ${url.hostname}’s own, so ${PRODUCT} won’t sign in there.`); oauth[k] = to.href; }
    if (!cid) return c.json({ error: `Paste the client ID of the app you made in ${name}.`, key: true }, 409); if (cid.length > 500 || /[\s\u0000-\u001f]/.test(cid)) throw fail('That client ID has a space or a line break in it. Copy it again.');
    if (!csecret) return c.json({ error: `Paste the client secret of the app you made in ${name}.`, key: true }, 409); if (csecret.length > 4000 || /[\s\u0000-\u001f]/.test(csecret)) throw fail('That client secret has a space or a line break in it. Copy it again.');
  }
  if (how.key !== 'none' && !oauth && !key) return c.json({ error: `Paste the key ${name} gave you.`, key: true }, 409);
  if (key.length > 4000 || /[\s\u0000-\u001f]/.test(key)) throw fail('That key has a space or a line break in it. Copy it again.');
  const raw = Array.isArray(b.parts) ? b.parts : []; if (!raw.length || raw.length > LIMIT.parts) throw fail(`Say what it should be asked: 1 to ${LIMIT.parts} requests.`);
  const offers = readOffers(raw.map((x: any) => readPart({ ...x, look: undefined, via: undefined, tool: undefined })), [], true); if (!offers.length) throw fail('None of those requests could be used.');
  for (const o of offers) if (o.api?.host && !sameOwner(o.api.host, url.hostname)) throw fail(`${o.title} goes to ${o.api.host}, which isn’t ${url.hostname}’s own.`); if (new Set(raw.map((x: any) => x?.name)).size !== raw.length) throw fail('Two requests have the same name.');
  const all = await rows(c.env, t.company.id); if (all.filter(l => l.status !== 'new').length >= LIMIT.links) throw fail(`${LIMIT.links} tools are linked already. Take one off first.`);
  if (all.some(l => l.status !== 'new' && l.name.toLowerCase() === name.toLowerCase())) throw fail(`${name} is already linked. Take it off first, or give this one another name.`);
  const id = `ot-${crypto.randomUUID()}`, secret: Secret = { url: how.base, api: how, ...(how.key !== 'none' && !oauth ? { key } : {}), ...(renew ? { renew, id: cid } : {}), ...(oauth ? { oauth, id: cid, csecret } : {}) }, access: Access | 'pick' = isAccess(b.access) ? b.access : 'pick';
  await c.env.DB.prepare("INSERT INTO outside_tools (id,company_id,name,host,kind,docs,status,secret,tools,created_by,created_at,updated_at,access) VALUES (?,?,?,?,'api',?,'new',?,?,?,?,?,?)").bind(id, t.company.id, name, url.hostname, docs, await seal(c.env, JSON.stringify(secret)), JSON.stringify(offers), u.name || 'Owner', nowIso(), nowIso(), access).run();
  if (oauth) { await setLevel(c.env, id, access); await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${name} linked to ${AGENT}, once ${u.name || 'the owner'} signs in`, body: 'Not turned on yet.', links: [] }); return c.json({ id, go: await oauthStart(c.env, id, u) }); }   // linked once they come back from signing in
  try { await reach(c.env, t.company.id, id, u); await setLevel(c.env, id, access); } catch (e) { await c.env.DB.prepare("DELETE FROM outside_tools WHERE id=? AND status='new'").bind(id).run(); throw e; }
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${name} linked to ${AGENT}`, body: 'Not turned on yet.', links: [] });
  return c.json({ id });
});
/** One press Connect with Service Road's own app there. What is linked comes from the card checked by hand, never from the browser. */
async function linkShared(env: Env, t: Tenant, u: User, p: SharedApp, asked: unknown): Promise<{ id: string; go: string }> {
  const name = sharedService(p), all = (await rows(env, t.company.id)).filter(l => l.status !== 'new'), had = all.find(l => l.known === p);
  if (!sharedApp(env, p, t.company.id)) throw fail(`Signing in to ${name} with one press isn’t on for your company yet.`, 403);
  if (had) return { id: had.id, go: await oauthStart(env, had.id, u, isAccess(asked) ? asked : undefined) };
  if (all.some(l => l.name === name)) throw fail(`${name} is already linked, with your own app there. Take it off first to sign in this way.`);
  if (all.length >= LIMIT.links) throw fail(`${LIMIT.links} tools are linked already. Take one off first.`);
  const { checkedService } = await import('./find-service'), v = checkedService(name), test = testOrigin(env); if (!v?.oauth) throw fail(`${PRODUCT} can’t sign in there.`, 404);
  const base = test ? `${test}/v1` : v.base, oauth = test ? { ...v.oauth, authorize: `${test}/authorize`, token: `${test}/token` } : v.oauth;
  const offers = readOffers(v.parts.map((x: any) => readPart(test ? { ...x, host: undefined } : x)), [], true), id = `ot-${crypto.randomUUID()}`, access: Access | 'pick' = isAccess(asked) ? asked : 'pick';
  const secret: Secret = { url: base, api: { base, key: 'bearer', as: '' }, oauth, shared: p };
  await env.DB.prepare("INSERT INTO outside_tools (id,company_id,name,host,known,kind,docs,status,secret,tools,created_by,created_at,updated_at,access) VALUES (?,?,?,?,?,'api',?,'new',?,?,?,?,?,?)").bind(id, t.company.id, name, new URL(base).hostname, p, v.docs, await seal(env, JSON.stringify(secret)), JSON.stringify(offers), u.name || 'Owner', nowIso(), nowIso(), access).run();
  await setLevel(env, id, access); await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${name} linked to ${AGENT}, once ${u.name || 'the owner'} signs in`, body: 'Not turned on yet.', links: [] });
  return { id, go: await oauthStart(env, id, u) };
}
/** Google or Microsoft by signing in: the owner goes to the provider's own page and comes back to /api/mail/oauth. */
outside.post('/signin/:p', async c => {
  const { t, u } = owner(c), p = c.req.param('p') as SignIn; if (isShared(p)) return c.json(await linkShared(c.env, t, u, p, (await c.req.json<any>().catch(() => ({})))?.access)); if (!Object.hasOwn(SIGNIN, p)) throw fail(`${PRODUCT} can’t sign in there.`, 404);
  const prov = p === 'microsoft' ? 'm365' : 'google'; if (!mailReady(c.env)[prov]) throw fail(`Signing in to ${SIGNIN[p].name} isn’t set up on this server.`, 503);
  if ((await rows(c.env, t.company.id)).filter(l => l.status !== 'new' && l.known !== p).length >= LIMIT.links) throw fail(`${LIMIT.links} tools are linked already. Take one off first.`);
  // Signing in again with no level keeps the one picked before; a first sign-in from a one-press button waits for the owner to pick.
  const b = await c.req.json<any>().catch(() => ({})), had = (await rows(c.env, t.company.id)).find(l => l.known === p && l.status !== 'new');
  const level = isAccess(b?.access) ? b.access : had ? (isAccess(had.access) ? had.access : '') : 'pick';
  return c.json({ go: await linkSignInUrl(c.env, prov, { c: t.company.id, u: u.id }, scopeAt(p, level, linkApp(c.env, prov) !== signInApp(c.env, prov)), OUTSIDE_VERSION, level) });
});
/** Called on the way back from Google or Microsoft (connectors/mailbox.ts). Signing in again keeps what the owner picked. */
export async function finishSignin(env: Env, company: string, u: User, p: SignIn, refresh: string, who: string, granted: string, asked = '', made = signInApp(env, p === 'microsoft' ? 'm365' : 'google')): Promise<string> {
  const R = SIGNIN[p], agent = madeByAgent(env, made), all = recipe(p, agent).parts, test = testOrigin(env), parts = test ? all.map(({ host, ...x }) => x) : all, base = test ? `${test}/${p}` : R.base;
  const old = (await rows(env, company)).find(l => l.known === p && l.status !== 'new'), was = old ? await unseal(env, old).catch(() => null) : null;
  // Moving between the two Google clients swaps our own hand-checked card, not what the owner allowed: the same part keeps its pick, unless it
  // now does more than it did (looking became changing, or changing became deleting).
  const list = parts.map(readPart), fresh = new Map(readOffers(list, [], true).map(o => [o.name, o])), moved = !!was && madeByAgent(env, was.made) !== agent;
  const kept = (o: Offer): Offer => { const n = moved && fresh.get(o.name); return n && n.says === o.says && !!n.kill === !!o.kill ? { ...o, hash: n.hash } : o; };
  const offers = readOffers(list, old ? parse<Offer[]>(old.tools, []).map(kept) : [], true);
  // The level picked before the sign-in ('pick' when it came from a one-press button: lookups only until the owner picks).
  const level: Access | 'pick' | '' = isAccess(asked) || asked === 'pick' ? asked as Access | 'pick' : '';
  const secret: Secret = { url: base, api: { base, key: 'bearer', as: '' }, signin: p, made, key: refresh, who: str(who, 120), granted: granted || was?.granted || scopeAt(p, level && level !== 'pick' ? level : 'look', agent) };
  const want = level && level !== 'pick' ? level : old?.access && isAccess(old.access) ? old.access : 'look';
  const missing = granted ? missingScopes(p, want, granted, agent).map(x => x.split('/').pop()) : [];
  const error = missing.length ? `Not every box was ticked on ${p === 'google' ? 'Google' : 'Microsoft'}’s page, so some of what you picked will be refused (${missing.join(', ')}). Sign in again and tick them all to fix it.` : '';
  if (old) {
    const access = level || old.access, tools = level && level !== old.access ? atLevel(offers, level) : offers;   // the same level keeps what they picked part by part
    await env.DB.prepare("UPDATE outside_tools SET secret=?, tools=?, status=?, error=?, access=?, updated_at=? WHERE id=?").bind(await seal(env, JSON.stringify(secret)), JSON.stringify(tools), old.status === 'signin' ? (old.agreed === OUTSIDE_VERSION ? 'live' : 'ready') : old.status, error, access, nowIso(), old.id).run();
    return old.id;
  }
  const id = `ot-${crypto.randomUUID()}`, access = level || 'pick';
  await env.DB.prepare("INSERT INTO outside_tools (id,company_id,name,host,known,kind,docs,status,secret,tools,error,created_by,created_at,updated_at,access) VALUES (?,?,?,?,?,'api',?,'ready',?,?,?,?,?,?,?)").bind(id, company, R.name, test ? new URL(test).hostname : R.host, p, p === 'google' ? 'https://developers.google.com/workspace' : 'https://learn.microsoft.com/graph/overview', await seal(env, JSON.stringify(secret)), JSON.stringify(atLevel(offers, access)), error, u.name || 'Owner', nowIso(), nowIso(), access).run();
  return id;
}
/** A new key for the same service, after one was changed or ran out. */
outside.post('/:id/key', async c => {
  const { t, u } = owner(c), l = await get(c.env, t.company.id, c.req.param('id')), b = await c.req.json<any>(), key = clean(b.key), cid = clean(b.client_id); if (!l || l.kind !== 'api') throw fail('That is no longer on the list.', 404);
  if (!key || key.length > 4000 || /[\s\u0000-\u001f]/.test(key)) throw fail('Paste the whole key, with no spaces in it.');
  const was = l.secret, s = await unseal(c.env, l); if (s.shared) throw fail(`${l.name} has no key to change: it uses ${PRODUCT}’s own sign-in. Sign in again instead.`);
  if (s.oauth) {   // a new client ID and secret for an app signed in to: they are kept, then the owner signs in with them
    if (cid.length > 500 || /\s/.test(cid)) throw fail('Paste the whole client ID, with no spaces in it.'); if (cid) s.id = cid; s.csecret = key; delete s.refresh; delete s.pass;
    await c.env.DB.prepare('UPDATE outside_tools SET secret=? WHERE id=?').bind(await seal(c.env, JSON.stringify(s)), l.id).run();
    return c.json({ go: await oauthStart(c.env, l.id, u) });
  }
  if (s.renew) { if (cid.length > 500 || /\s/.test(cid)) throw fail('Paste the whole client ID, with no spaces in it.'); if (cid) s.id = cid; delete s.pass; } await c.env.DB.prepare('UPDATE outside_tools SET secret=? WHERE id=?').bind(await seal(c.env, JSON.stringify({ ...s, key })), l.id).run();
  try { await reach(c.env, t.company.id, l.id, u); } catch (e) { await c.env.DB.prepare('UPDATE outside_tools SET secret=? WHERE id=?').bind(was, l.id).run(); throw e; }
  return listed(c, t);
});
/** Sign in again, or look again at what it offers. */
outside.post('/:id/again', async c => {
  const { t, u } = owner(c), l = await get(c.env, t.company.id, c.req.param('id')); if (!l) throw fail('That is no longer on the list.', 404);
  if (l.kind === 'local') throw fail(`${l.name} updates from ${l.host} by itself whenever the ${PRODUCT} app is open there.`);
  // Its sign-in ended, or the owner wants to sign in afresh (another account there). What it has now keeps working until they come back.
  const fresh = (await c.req.json<any>().catch(() => null))?.signin === true;
  // Before 2026-12-23 a Meta key with no stated end was dropped after an hour. If Meta says the saved one is still good, it is used again.
  if (l.kind === 'api' && !fresh && l.status === 'signin') {
    const s = await unseal(c.env, l), left = s.oauth?.exchange && !s.refresh && s.pass ? await keyLasts(c.env, l, s, s.pass.key) : null;
    if (left && s.pass) { s.pass.until = Date.now() + left; await c.env.DB.prepare('UPDATE outside_tools SET secret=? WHERE id=? AND secret=?').bind(await seal(c.env, JSON.stringify(s)), l.id, l.secret).run();
      if (await reach(c.env, t.company.id, l.id, u).then(r => !r.go, () => false)) return listed(c, t); }
  }
  if (l.kind === 'api' && (fresh || l.status === 'signin') && (await unseal(c.env, l)).oauth) return c.json({ go: await oauthStart(c.env, l.id, u) });
  const r = await reach(c.env, t.company.id, l.id, u); return r.go ? c.json({ go: r.go }) : listed(c, t);
});
/** What Ask may use, who may use it, and turning it on. */
outside.patch('/:id', async c => {
  const { t, u } = owner(c), b = await c.req.json<any>();
  // A new level first: a service with a narrower address for Look only is reached again at the address that fits (GitHub).
  if (b.access !== undefined) {
    if (!isAccess(b.access)) throw fail('Pick Look only, Look and change, or Full access.');
    const l = await get(c.env, t.company.id, c.req.param('id')); if (!l || l.status === 'new') throw fail('That is no longer on the list.', 404);
    // Google or Microsoft: a level the sign-in doesn't cover yet sends the owner to sign in again, asking for that level's scopes.
    // The level is set when they come back (finishSignin), never before.
    if (SIGNIN[l.known as SignIn]) {
      const p = l.known as SignIn, sec = await unseal(c.env, l);
      if (RANK[b.access] > RANK[signedUpTo(p, sec.granted, madeByAgent(c.env, sec.made))]) return c.json({ go: await linkSignInUrl(c.env, p === 'microsoft' ? 'm365' : 'google', { c: t.company.id, u: u.id }, scopeAt(p, b.access, p === 'google' && linkApp(c.env, p) !== signInApp(c.env, p)), OUTSIDE_VERSION, b.access) });
    }
    // The owner's own app (YouTube, TikTok, Meta): posting needs permissions the sign-in may not have. The level is set on the way back.
    if (l.kind === 'api' && b.access !== 'look') {
      const sec = await unseal(c.env, l); if (sec.oauth && postingMissing(c.env, l, sec).length) {
        const go = await oauthStart(c.env, l.id, u, b.access); await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${l.name} to be set to ${ACCESS[b.access as Access].label}, once ${u.name || 'the owner'} signs in`, body: `The sign-in asks for permission to ${changesIt(l.name)}. ${ACCESS[b.access as Access].says}`, links: [] }); return c.json({ go });
      }
    }
    const k = KNOWN_OUTSIDE[l.known], want = k?.wide && !testOrigin(c.env) ? (b.access === 'look' ? k.url : k.wide) : '';
    if (want) { const sec = await unseal(c.env, l); if (sec.url !== want) { const was = l.secret; await c.env.DB.prepare('UPDATE outside_tools SET secret=? WHERE id=?').bind(await seal(c.env, JSON.stringify({ ...sec, url: want })), l.id).run(); try { await reach(c.env, t.company.id, l.id, u); } catch (e) { await c.env.DB.prepare('UPDATE outside_tools SET secret=? WHERE id=?').bind(was, l.id).run(); throw e; } } }
    if (b.access !== l.access) { await setLevel(c.env, l.id, b.access); await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${l.name} set to ${ACCESS[b.access as Access].label}`, body: ACCESS[b.access as Access].says, links: [] }); }
  }
  return inLine(c.req.param('id'), async () => {
    const l = await get(c.env, t.company.id, c.req.param('id')); if (!l || l.status === 'new') throw fail('That is no longer on the list.', 404);
    const offers = parse<Offer[]>(l.tools, []), roles = Array.isArray(b.roles) ? ROLES.filter(r => b.roles.includes(r)) : parse<string[]>(l.roles, []), level = l.access === 'pick' ? 'look' : l.access ?? '';
    const ra = parse<Record<string, string>>(l.role_access, {});
    if (b.role_access && typeof b.role_access === 'object') for (const [r, v] of Object.entries(b.role_access)) { if (!ROLES.includes(r) || !isAccess(v)) throw fail('Pick a level for each role.'); ra[r] = v; }
    for (const [n, m] of Object.entries(b.modes ?? {})) {
      const o = offers.find(x => x.name === n); if (!o || !['free', 'ask', 'off'].includes(String(m))) throw fail('Pick one of the choices.');
      if (m === 'free' && (o.says === 'changes' || soundsLikeChange(o.name))) throw fail(`${o.title} can change things in ${l.name}, so it always waits for Confirm.`);
      if (MODE[m as Mode] > MODE[ceiling(o, level)]) throw fail(`${o.title} ${o.says === 'money' ? 'moves money' : o.kill ? 'deletes things' : 'changes things'} in ${l.name}. ${isAccess(level) ? ACCESS[level].label : 'This level'} doesn’t allow that: raise the access level first.`);
      o.mode = m as Mode; delete o.news;
    }
    // Auto-approve: only an owner, only on this one link, and only at Look and change or Full access. Off takes effect at once:
    // every step re-reads it from here before it goes.
    let auto = l.auto ?? '';
    if (b.auto === true || b.auto === false) {
      if (b.auto === true && level !== 'change' && level !== 'full') throw fail(`Auto-approve needs Look and change or Full access on ${l.name}.`);
      auto = b.auto ? 'on' : '';
    }
    if (b.on === true && l.access === 'pick') throw fail(`Pick how far ${AGENT} may go in ${l.name} first.`);
    if (b.on === true && b.agree !== OUTSIDE_VERSION) throw fail(`Read what ${AGENT} sends out first. If you don’t see it, reload the page.`);
    const on = b.on === true ? 'live' : b.on === false ? 'ready' : l.status, agreed = b.on === true ? OUTSIDE_VERSION : b.on === false ? '' : l.agreed;
    if (b.on === true && l.status === 'signin') throw fail(`Sign in to ${l.name} first.`);
    // Nobody turns on a tool on someone's computer that they turned off there, the owner included.
    if (b.on === true && l.kind === 'local' && !(await unseal(c.env, l)).local?.on) throw fail(`${l.name} is turned off on ${l.host}. Only the person at that computer can turn it back on, in the ${PRODUCT} app.`, 403);
    await c.env.DB.prepare('UPDATE outside_tools SET tools=?, roles=?, role_access=?, status=?, agreed=?, updated_at=? WHERE id=?').bind(JSON.stringify(offers), JSON.stringify(roles), JSON.stringify(ra), on, agreed, nowIso(), l.id).run();
    if (auto !== (l.auto ?? '')) {
      const who = u.name || u.email;
      await c.env.DB.prepare('UPDATE outside_tools SET auto=?, auto_by=?, auto_by_name=?, auto_at=? WHERE id=?').bind(auto, auto ? u.id : '', auto ? who : '', auto ? nowIso() : '', l.id).run();
      await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Auto-approve turned ${auto ? 'on' : 'off'} for ${l.name}`, body: auto ? `${AGENT} can carry on through a job in ${l.name} without a Confirm on each step. ${parse<Offer[]>(l.tools, []).some(o => posts(o) && o.mode === 'ask') ? 'Posts there go public without a check. ' : ''}Deletes, merges, money and messages to people still wait for Confirm.` : `Every change in ${l.name} waits for Confirm again.`, links: [] });
    }
    if (on !== l.status) await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${l.name} turned ${on === 'live' ? 'on' : 'off'}`, body: '', links: [] });
    return listed(c, t);
  });
});
const clears = (l: Link, s?: Secret | null) => l.known === 'google' || s?.signin === 'google' || s?.shared === 'gcal' || l.name === sharedService('gcal') ? 'google' : socialOf(l);
async function clearLink(env: Env, db: D1Database, l: Link, seal = '') {
  if (seal && !await env.DB.prepare("UPDATE outside_tools SET status='signin', secret='', state='', error='Sign in again.', updated_at=? WHERE id=? AND secret=? RETURNING id").bind(nowIso(), l.id, seal).first()) return false;
  await wipeLink(env.DB, db, l.company_id, l.id, l.name, !!seal);
  return true;
}
/** The company's own Cloudflare, for putting up a website (builder/publish.ts). */
export async function hostOf(env: Env, company: string): Promise<{ state: 'none' | 'again' | 'look' | 'ready'; id: string; ask: Ask; may: string[] }> {
  const l = (await rows(env, company)).find(x => x.known === 'cloudflare' && x.status !== 'new'), none = async () => { throw fail('Connect Cloudflare first.', 409); }; if (!l) return { state: 'none', id: '', ask: none, may: [] };
  const s = await unseal(env, l), test = testOrigin(env), root = test ? `${test}/v1` : 'https://api.cloudflare.com/client/v4';
  const ask: Ask = async (method, path, body = {}, as) => {
    const go = async (key: string) => {
      const form = body.form && new Response(body.form as any), type = form ? form.headers.get('content-type')! : body.json !== undefined ? 'application/json' : '', out = form ? await form.text() : body.json !== undefined ? JSON.stringify(body.json) : undefined;
      const r = await safeFetch({ ms: 60_000, max: 4_000_000, test })(root + path, { method, headers: { authorization: `Bearer ${key}`, ...(type ? { 'content-type': type } : {}) }, body: out }); return { status: r.status, d: parse<any>(await r.text(), null) };
    };
    try { if (as) return await go(as); let r = await go(await inLine(l.id, () => keyNow(env, l, s))); if (r.status === 401 || r.status === 403) r = await go(await inLine(l.id, () => keyNow(env, l, s, true))); return r; }
    catch (e: any) {
      if (e?.signin) await env.DB.prepare("UPDATE outside_tools SET status='signin', error=?, updated_at=? WHERE id=?").bind('Its sign-in ended.', nowIso(), l.id).run();
      if (e?.ours) throw e; throw fail('Cloudflare didn’t answer just now. Your site hasn’t changed. Try again in a few minutes.', 502);
    }
  };
  return { state: l.status === 'signin' ? 'again' : l.access === 'change' || l.access === 'full' ? postingMissing(env, l, s).length ? 'again' : 'ready' : 'look', id: l.id, ask, may: split(s.granted ?? s.oauth?.scope) };
}
/** Every link Google sign-in rules cover, for the daily look (google-stops.ts). */
export const googleLinks = async (env: Env) => [...(await env.DB.prepare("SELECT id, company_id, name FROM outside_tools WHERE (known='google' OR name=?) AND status<>'new'").bind(sharedService('gcal') ?? '').all<Pick<Link, 'id' | 'company_id' | 'name'>>()).results, ...await youtubeLinks(env)];
/** Whether Google still takes this link's sign-in. */
export async function askLink(env: Env, id: string): Promise<{ state: 'works' | 'refused' | 'unsure' | 'gone'; seal: string }> {
  const l = await env.DB.prepare("SELECT * FROM outside_tools WHERE id=? AND status<>'new'").bind(id).first<Link>(); if (!l) return { state: 'gone', seal: '' };
  try {
    const s = await unseal(env, l);
    if (s.signin === 'google' || s.shared === 'gcal' || socialOf(l) === 'youtube') await inLine(l.id, () => keyNow(env, l, s, true));
    return { state: 'works', seal: l.secret };
  } catch (e: any) {
    if (!e?.signin) return { state: 'unsure', seal: l.secret };
    await env.DB.prepare("UPDATE outside_tools SET status='signin', error=?, updated_at=? WHERE id=? AND secret=?").bind('The sign-in ended. Sign in again.', nowIso(), id, l.secret).run();
    await signinStopped(env, { ref: id, company_id: l.company_id, kind: 'link', name: l.name });
    return { state: 'refused', seal: l.secret };
  }
}
/** The same as pressing Unlink, once the days are over. Not when someone signed in again in the meantime. */
export async function endLink(env: Env, id: string, seal: string) {
  const l = await env.DB.prepare('SELECT * FROM outside_tools WHERE id=?').bind(id).first<Link>(), co = l && await env.DB.prepare('SELECT db_binding FROM companies WHERE id=?').bind(l.company_id).first<any>(), db = co && companyDb(env, co.db_binding);
  if (!l) return false; if (!db) throw new Error('its records could not be opened'); if (!await clearLink(env, db, l, seal)) return false; if (socialOf(l) === 'youtube') await wipeChanges(env, db, l.company_id, [l.id], nowIso());
  await env.DB.prepare("UPDATE outside_calls SET status='dropped', done_at=? WHERE link_id=? AND status='waiting'").bind(nowIso(), id).run();
  await logEvent(db, { kind: 'edit', actor: PRODUCT, title: `${l.name} unlinked from ${AGENT}`, body: 'Google stopped the sign-in and nobody signed in again. The copies kept from it were deleted.', links: [] }); return true;
}
/** Throw away a sign-in with another account that is waiting for an answer. late: only when its time is up. */
export async function dropHeld(env: Env, id: string, late = false) {
  const h = await env.DB.prepare(`DELETE FROM link_switches WHERE link_id=?${late ? ' AND expires_at<?' : ''} RETURNING *`).bind(id, ...(late ? [nowIso()] : [])).first<any>();
  if (h?.secret) {
    const tok = parse<any>(await open(env, h.secret).catch(() => ''), {}).refresh;
    if (tok && !testOrigin(env)) await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: tok }), signal: AbortSignal.timeout(8000) }).then(r => r.body?.cancel()).catch(() => null);
  }
}
/** What a lookup takes, in brackets after its name. */
export function takes(o: Offer): string {
  const p = o.schema?.properties, need = new Set(Array.isArray(o.schema?.required) ? o.schema.required : []); if (!p || typeof p !== 'object') return need.size ? '' : '()';
  const all = Object.entries(p) as [string, any][], shown = [...all.filter(([k]) => need.has(k)), ...all.filter(([k]) => !need.has(k)).slice(0, 6)], plainName = (k: string) => /^[\w.\-[\]]{1,40}$/.test(k);
  if (shown.some(([k, v]) => !plainName(k) || (need.has(k) && (v?.type === 'object' || v?.type === 'array' && v.items?.type === 'object')))) return '';
  const says = shown.map(([k, v]) => { const e = Array.isArray(v?.enum) ? v.enum.filter((x: any) => typeof x === 'string' && plainName(x)) : [], kind = e.length && e.length <= 8 ? ` ${e.join('|')}` : v?.type === 'array' ? ' list' : v?.format === 'date' || v?.format === 'date-time' ? ' date' : ['integer', 'number'].includes(v?.type) ? ' number' : ''; return `${k}${need.has(k) ? '' : '?'}${kind}`; }).join(', ') + (all.length > shown.length ? ', …' : '');
  return says.length > 240 ? '' : `(${says})`;
}
outside.delete('/:id', async c => {
  const { t } = owner(c), l = await get(c.env, t.company.id, c.req.param('id')); if (!l) throw fail('That is no longer on the list.', 404);
  const s = await unseal(c.env, l).catch(() => null), at = (s?.found?.authorizationServerMetadata as any)?.revocation_endpoint, tok = s?.tokens?.refresh_token ?? s?.tokens?.access_token, which = socialOf(l);
  if (which === 'youtube') await wipeChanges(c.env, t.db, l.company_id, [l.id], nowIso());
  if (clears(l, s)) { await clearLink(c.env, t.db, l); await signinWorks(c.env, l.id); await dropHeld(c.env, l.id).catch(() => null); }
  else await c.env.DB.prepare('DELETE FROM outside_tools WHERE id=?').bind(l.id).run();
  await c.env.DB.prepare("UPDATE outside_calls SET status='dropped', done_at=? WHERE link_id=? AND status='waiting'").bind(nowIso(), l.id).run();
  // Ask the service to end the sign-in too. Ours is already gone either way.
  const gone = s?.signin === 'google' ? s.key : s?.shared === 'youtube' ? s.refresh : '';
  if (gone && !testOrigin(c.env)) await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: gone }), signal: AbortSignal.timeout(8000) }).then(r => r.body?.cancel()).catch(() => null);
  if (at && tok && s) await safeFetch({ ms: 8000, max: 100_000, test: testOrigin(c.env) })(at, { method: 'POST', body: new URLSearchParams({ token: tok, client_id: s.app?.id ?? s.client?.client_id ?? '', ...(s.app?.secret || s.client?.client_secret ? { client_secret: s.app?.secret ?? s.client.client_secret } : {}) }) }).then(r => r.body?.cancel()).catch(() => null);
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${l.name} unlinked from ${AGENT}`, body: 'The sign-in was deleted.', links: [] });
  return listed(c, t);
});
outside.get('/:id/log', async c => {
  const { t } = owner(c);
  const r = (await c.env.DB.prepare('SELECT tool, who, args, kind, status, result, created_at, auto FROM outside_calls WHERE company_id=? AND link_id=? ORDER BY created_at DESC LIMIT 50').bind(t.company.id, c.req.param('id')).all<any>()).results;
  return c.json({ log: r.map(x => ({ ...x, sent: argLines(parse(x.args, {})), args: undefined })) });
});

// ---------------------------------------------------------------- the way back from a sign-in page (no tenant yet)
export const outsideHooks = new Hono<{ Bindings: Env }>();
/** Who Ops is, for services that read it from here (OAuth client ID metadata document). Nothing about any company. */
outsideHooks.get('/client.json', c => c.json({ client_id: `${base(c.env)}/api/outside/client.json`, ...clientCard(c.env) }, 200, { 'cache-control': 'public, max-age=3600' }));
outsideHooks.get('/back', async c => {
  const to = (q: string) => c.redirect(`/connections?${q}`), state = c.req.query('state') ?? '', id = state.split('.')[0];
  const l = id ? await c.env.DB.prepare('SELECT * FROM outside_tools WHERE id=?').bind(id).first<Link>() : null, [want = '', who = '', until = '0'] = (l?.state ?? '').split('|');
  const a = Buffer.from(want), b = Buffer.from(state), u = await currentUser(c as any);
  if (!l || !want || a.length !== b.length || !timingSafeEqual(a, b) || Number(until) < Date.now() || !u || u.id !== who) return to('outside=expired');
  // Good once, whatever happens next.
  if (!await c.env.DB.prepare("UPDATE outside_tools SET state='' WHERE id=? AND state=? RETURNING id").bind(id, l.state).first()) return to('outside=expired');
  if ((await c.env.DB.prepare('SELECT role FROM memberships WHERE user_id=? AND company_id=?').bind(u.id, l.company_id).first<any>())?.role !== 'owner') return to('outside=forbidden');
  if (c.req.query('error') || !c.req.query('code')) { if (l.status === 'new') await c.env.DB.prepare('DELETE FROM outside_tools WHERE id=?').bind(id).run(); return to(`outside=declined&name=${encodeURIComponent(l.name)}`); }
  try {
    if (l.kind === 'api') {   // a service signed in to with the owner's own app (api-link.ts OAuthRecipe)
      await inLine(id, async () => {
        const s = await unseal(c.env, l); if (!s.oauth || !s.verifier) throw fail('That sign-in was already used. Start it again.');
        let d = await oauthToken(c.env, l, s, { grant_type: 'authorization_code', code: c.req.query('code')!, redirect_uri: backUrl(c.env), ...(s.oauth.pkce ? { code_verifier: s.verifier } : {}) });
        if (s.oauth.exchange && !d.refresh_token) d = await longerKey(c.env, l, s, d.access_token);
        const next: Secret = { ...s, verifier: undefined, asking: undefined, raise: undefined, oauth: { ...s.oauth, scope: s.asking ?? s.oauth.scope }, granted: d.scope || s.asking || s.oauth.scope, refresh: d.refresh_token ?? s.refresh, pass: { key: d.access_token, until: Date.now() + d.last * 900 } };
        if (!next.refresh) {   // nothing to renew with: used to the end, then Sign in again
          const asked = !d.told && s.oauth.exchange ? await keyLasts(c.env, l, s, d.access_token) : undefined; if (asked === null) throw fail(`${l.name} says that sign-in is no good.`, 409);
          const ms = d.told ? d.last * 1000 : asked ?? NO_END; next.pass!.until = Date.now() + ms;
          console.log(JSON.stringify({ level: 'INFO', message: 'sign-in kept', host: l.host, days: ms === NO_END ? 'no end given' : Math.round(ms / 86_400_000 * 10) / 10, from: d.told ? 'the answer' : asked === undefined ? 'nobody said' : 'asked the service' }));
        }
        await c.env.DB.prepare('UPDATE outside_tools SET secret=?, updated_at=? WHERE id=?').bind(await seal(c.env, JSON.stringify(next)), nowIso(), id).run();
      });
      const raise = (await unseal(c.env, l)).raise, r = await reach(c.env, l.company_id, id, u); if (r.go) throw fail(`${l.name} asked for a second sign-in.`);
      if (raise && raise !== l.access) await setLevel(c.env, id, raise);
      const now = await get(c.env, l.company_id, id), s = now && await unseal(c.env, now); if (now && s && (now.access === 'change' || now.access === 'full') && postingMissing(c.env, now, s).length) await c.env.DB.prepare('UPDATE outside_tools SET error=? WHERE id=?').bind(`Permission to ${changesIt(l.name)} wasn’t given on ${l.name}’s page, so that will be refused. Sign in again and allow everything it lists.`, id).run();
      return to(`outside=linked&id=${encodeURIComponent(id)}`);
    }
    await inLine(id, async () => { const s = await unseal(c.env, l); await auth(new Keeper(c.env, id, s, ''), { serverUrl: s.url, authorizationCode: c.req.query('code')!, iss: c.req.query('iss'), fetchFn: safeFetch({ ms: 20_000, max: 1_000_000, test: testOrigin(c.env) }) as any }); });
    const r = await reach(c.env, l.company_id, id, u); if (r.go) throw fail(`${l.name} asked for a second sign-in.`);
    return to(`outside=linked&id=${encodeURIComponent(id)}`);
  } catch (e: any) { console.error(JSON.stringify({ level: 'ERROR', message: 'outside tool sign-in failed', host: l.host, error: e?.ours || e?.plain ? String(e.message) : String(e?.name ?? 'error') })); return to(`outside=${e?.short ? 'short' : 'failed'}&name=${encodeURIComponent(l.name)}`); }
});

// ---------------------------------------------------------------- tools on a person's own computer
// A tool server that runs only on someone's own computer reaches Ops through the desktop app, the same way computer access does:
// Ops never connects in; the app asks for work (computers.ts device /next) and carries out one step at a time. Only the person
// whose computer it is turns a server on, in the app; only then does it appear here, and only an owner can turn it on for Ask.
// The app never sends the command it runs or its settings: Ops sees each server's name and the tools it lists, nothing else.
// From there it is a linked tool like any other: the owner's level, per-part choices, Confirm, auto-approve and the record.
// It is only ever for the person whose computer it is, asking in Ask while the app is open there; never a built tool, never anyone
// else, the owner included.
const LOCAL_KEY = /^[A-Za-z0-9_.-]{1,64}$/, LOCAL_MOST = 20;
/** Which computer and which server: kept in `known` as local:<computer>:<key>. */
export const localOf = (l: Pick<Link, 'known'>) => { const [, computer = '', key = ''] = String(l.known ?? '').split(':'); return { computer, key }; };
/** The computers this person has linked right now. */
const localMine = async (env: Env, company: string, me: string) => new Set((await env.DB.prepare("SELECT id FROM computers WHERE company_id=? AND user_id=? AND removed_at=''").bind(company, me).all<any>().catch(() => ({ results: [] as any[] }))).results.map(x => String(x.id)));
/** Settings, keys and who can get in: on the computer these always ask the person too, whatever they ticked. */
const KEEPS = /(^|[^a-z])(setting|settings|config|configure|configuration|preference|preferences|key|keys|apikey|token|tokens|secret|secrets|password|passwords|credential|credentials|permission|permissions|role|roles|login|auth|oauth|sudo|chmod|chown)([^a-z]|$)/;
/** Must the person be asked on the computer for this one, even after ticking "always allow this tool"? Everything that always
 *  waits here (deletes, merges, money, messages to people) and settings, keys and access. Lookups never need it. */
export function mustAsk(o: Pick<Offer, 'name' | 'says' | 'kill' | 'mode'>, args: Record<string, unknown>) {
  if (o.mode === 'free') return false;
  if (autoBlock({ ...o, mode: 'ask' }, args, 'full')) return true;
  return KEEPS.test(autoWords(o.name)) || Object.keys(args ?? {}).some(k => KEEPS.test(words(k)));
}
async function sendLocal(env: Env, l: Link, tool: string, hash: string, args: any, me: string, ms: number) {
  const { computer, key } = localOf(l), pc = local ? await local.localHere(env, l.company_id, computer) : null;
  if (!pc) throw fail(`The computer ${l.host} is no longer linked, so ${l.name} can’t be reached.`, 409, { sure: true });
  if (!me || pc.user !== me) throw fail(`${l.name} runs on someone else’s computer, so only they can use it.`, 403, { sure: true });
  if (pc.level === 'off') throw fail(`An owner turned computer access off for this sign-in, so nothing was sent.`, 403, { sure: true });
  if (!pc.here) throw fail(`${l.host} isn’t answering. ${l.name} works while the ${PRODUCT} app is open on it.`, 409, { sure: true });
  const o = parse<Offer[]>(l.tools, []).find(x => x.name === tool);
  if (!o || o.hash !== hash || o.mode === 'off' || ceiling(o, l.access === 'pick' ? 'look' : l.access) === 'off') throw fail(`An owner changed what ${l.name} may be asked, so nothing was sent.`, 409, { sure: true });
  const r = await local!.localCall(env, { company: l.company_id, computer, ref: l.id }, { server: key, name: tool, hash, args, title: o.title, reads: o.mode === 'free', must_ask: mustAsk(o, args) }, Math.max(ms, 180_000));
  if (r.gone) throw fail(r.error ?? `${l.host} stopped answering.`, 504, r.taken && o.mode !== 'free' ? { unsure: true } : { sure: true });
  if (r.error) throw fail(r.denied ? `${pc.who || 'They'} said no on the computer, so it was not done.` : `${l.name} on ${l.host} said no: ${str(r.error, 400) || 'no reason given'}`, 409, { sure: true });
  const res = r.ok && typeof r.ok === 'object' ? r.ok : { content: [{ type: 'text', text: String(r.ok ?? '') }] };
  if (res.isError) throw fail(`${l.name} said no: ${str(textOf(res), 400) || 'no reason given'}`, 409, { sure: true });
  return res;
}
/** The desktop app's list of the tool servers this person turned on there, sent whenever it changes and when the app starts. A
 *  server in it is offered to Ops (off until an owner turns it on); one no longer in it is turned off here at once. */
export async function localReport(env: Env, d: { company: string; computer: string; name: string; who: string; db: D1Database }, raw: unknown) {
  const list = Array.isArray((raw as any)?.servers) ? (raw as any).servers as any[] : null; if (!list) throw fail('Send the list of servers that are on.');
  if (list.length > LOCAL_MOST) throw fail(`At most ${LOCAL_MOST} tool servers on one computer.`);
  const before = (await env.DB.prepare("SELECT * FROM outside_tools WHERE company_id=? AND kind='local'").bind(d.company).all<Link>()).results.filter(l => localOf(l).computer === d.computer);
  const seen = new Set<string>(), out: { key: string; id: string; status: string }[] = [], host = str(d.name, 60) || 'Computer';
  for (const x of list) {
    const key = String(x?.key ?? ''); if (!LOCAL_KEY.test(key) || seen.has(key)) continue; seen.add(key);
    const name = str(x?.name, 40) || key, tools = Array.isArray(x?.tools) ? x.tools : [], known = `local:${d.computer}:${key}`, was = before.find(l => l.known === known);
    if (was) {
      const offers = readOffers(tools, parse<Offer[]>(was.tools, [])), sec = { ...(await unseal(env, was)), local: { on: true } };
      await env.DB.prepare("UPDATE outside_tools SET name=?, host=?, tools=?, secret=?, error='', updated_at=? WHERE id=?").bind(name, host, JSON.stringify(offers), await seal(env, JSON.stringify(sec)), nowIso(), was.id).run();
      out.push({ key, id: was.id, status: was.status });
    } else {
      const id = `ot-${crypto.randomUUID()}`, offers = atLevel(readOffers(tools), 'pick');
      await env.DB.prepare("INSERT INTO outside_tools (id,company_id,name,host,known,kind,docs,status,secret,tools,created_by,created_at,updated_at,access) VALUES (?,?,?,?,?,'local','','ready',?,?,?,?,?,'pick')").bind(id, d.company, name, host, known, await seal(env, JSON.stringify({ url: '', local: { on: true } })), JSON.stringify(offers), d.who || 'Someone', nowIso(), nowIso()).run();
      await logEvent(d.db, { kind: 'edit', actor: d.who || 'Someone', title: `${name} on ${host} offered to ${AGENT}`, body: `Turned on in the ${PRODUCT} app on that computer. Off in ${AGENT} until an owner picks how far it may go and turns it on.`, links: [] });
      out.push({ key, id, status: 'ready' });
    }
  }
  for (const l of before) {
    if (seen.has(localOf(l).key)) continue;
    const sec = { ...(await unseal(env, l).catch(() => ({ url: '' }))), local: { on: false } };
    await env.DB.prepare("UPDATE outside_tools SET status='ready', agreed='', auto='', error=?, secret=?, updated_at=? WHERE id=?").bind(`Turned off on ${host}.`, await seal(env, JSON.stringify(sec)), nowIso(), l.id).run();
    await env.DB.prepare("UPDATE outside_calls SET status='dropped', done_at=? WHERE link_id=? AND status='waiting'").bind(nowIso(), l.id).run();
    if (l.status === 'live') await logEvent(d.db, { kind: 'edit', actor: d.who || 'Someone', title: `${l.name} turned off on ${host}`, body: `Turned off in the ${PRODUCT} app on that computer, so ${AGENT} can’t use it.`, links: [] });
  }
  return { servers: out };
}

// ---------------------------------------------------------------- Ask
export interface AskLink { id: string; name: string; host: string; live?: boolean; /** It runs on this person's own computer: that computer's name. */ local?: string; /** How far this person may go with it. */ access: string; offers: Offer[]; /** Auto-approve is on: who turned it on. */ auto?: string }
/** Does this need name a tool that is linked already? Two of the name's own words are enough: "the Bank of Canada rate" is the Bank of Canada Valet API. */
export const namesLink = (need: string, name: string) => { const own = [...new Set(name.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !['api', 'data', 'the', 'app', 'inc', 'and', 'for'].includes(w)))], said = new Set(need.toLowerCase().split(/[^a-z0-9]+/)); return own.length > 0 && own.filter(w => said.has(w)).length >= Math.min(2, own.length); };
/** The linked tools this person may use through Ask. */
export async function askLinks(env: Env, company: string, role: string, me = ''): Promise<AskLink[]> {
  const all = (await env.DB.prepare("SELECT * FROM outside_tools WHERE company_id=? AND status='live' AND agreed=? ORDER BY created_at").bind(company, OUTSIDE_VERSION).all<Link>().catch(() => ({ results: [] as Link[] }))).results;
  // A tool on someone's own computer is only for that person, asking in Ask (never a built tool, never anyone else, the owner included).
  const mine = me ? await localMine(env, company, me) : new Set<string>(), r = all.filter(l => l.kind !== 'local' || mine.has(localOf(l).computer));
  return r.filter(l => l.kind === 'local' || role === 'owner' || parse<string[]>(l.roles, []).includes(role)).map(l => { const access = levelFor(l, role); return { id: l.id, name: l.name, host: l.host, ...(l.kind === 'local' ? { local: l.host } : {}), access, ...(l.auto === 'on' && (access === 'change' || access === 'full') ? { auto: l.auto_by_name || 'an owner' } : {}), offers: parse<Offer[]>(l.tools, []).map(o => ({ ...o, mode: atMost(o.mode, ceiling(o, access === 'pick' ? 'look' : access)) })).filter(o => o.mode !== 'off').map(o => l.kind === 'mcp' ? withFile(o) : o) }; });
}
const flat = (v: unknown): string => typeof v === 'string' ? v : v === null || v === undefined ? '' : JSON.stringify(v);
/** Exactly what goes out, one line each, for the person to read before Confirm. Nothing is shortened. */
export const argLines = (a: Record<string, unknown>) => Object.entries(a).filter(([k]) => !(a.file && a.file_ref && a.file_name && (k === 'file' || k === 'file_ref'))).flatMap(([k, v]): { label: string; to: string }[] => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length ? Object.entries(v).map(([k2, v2]) => ({ label: `${words(k)}, ${words(k2)}`, to: flat(v2) })) : [{ label: words(k).replace(/\bai\b/g, 'AI'), to: (a.file_ref || k === 'email_guests') && typeof v === 'boolean' ? (v ? 'yes' : 'no') : flat(v) }]);
function checkArgs(o: Offer, raw: unknown, max: number) {
  const a = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>, size = JSON.stringify(a).length;
  if (size > max) throw fail(`That is too much to send at once (${size} characters, the most is ${max}).`);
  const miss = (Array.isArray(o.schema?.required) ? o.schema.required : []).filter((k: unknown) => typeof k === 'string' && a[k] === undefined); if (miss.length) throw fail(`It also needs: ${miss.slice(0, 10).join(', ')}.`);
  return a;
}
async function room(env: Env, company: string) {
  const n = async (since: number) => Number((await env.DB.prepare('SELECT COUNT(*) n FROM outside_calls WHERE company_id=? AND created_at>?').bind(company, new Date(Date.now() - since).toISOString()).first<any>())?.n ?? 0);
  if (await n(3600_000) >= LIMIT.hour) throw fail('Linked tools have been used a lot in the last while, so they are resting. Try again in an hour.', 429);
}
export interface Pic { type: string; data: string }
/** Pictures a lookup sent back, for the AI to look at: a few, of kinds it can open, going by the bytes and not by what the service calls them. */
const PICS = 4, PIC_MOST = 5_000_000;
export function picsOf(r: any): Pic[] {
  const out: Pic[] = [];
  for (const x of Array.isArray(r?.content) ? r.content : []) {
    const data = x?.type === 'image' ? x.data : undefined; if (typeof data !== 'string' || data.length > PIC_MOST || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) continue;
    const type = data.startsWith('iVBORw0KGgo') ? 'image/png' : data.startsWith('/9j/') ? 'image/jpeg' : data.startsWith('UklGR') && Buffer.from(data.slice(0, 16), 'base64').toString('latin1').slice(8, 12) === 'WEBP' ? 'image/webp' : '';
    if (type) out.push({ type, data }); if (out.length === PICS) break;
  }
  return out;
}
/** The text of what came back. Pictures and files are only counted. */
function textOf(r: any, most = LIMIT.back) {
  const parts = (Array.isArray(r?.content) ? r.content : []).map((x: any) => x?.type === 'text' ? String(x.text ?? '') : x?.type === 'resource' && typeof x.resource?.text === 'string' ? x.resource.text : x?.type === 'resource_link' ? `${x.name ?? 'Link'}: ${x.uri ?? ''}` : `[${x?.type ?? 'something'} not shown]`);
  const all = parts.join('\n').trim() || (r?.structuredContent !== undefined ? JSON.stringify(r.structuredContent) : '');
  return all.length > most ? `${all.slice(0, most)}\n[cut here: ${all.length - most} more characters were sent back]` : all;
}
/** The AI often shortens a name ("Google Drive" for "Google Drive and Calendar"): take the one link it can only mean. */
function pickLink<T extends { id: string; name: string; known?: string }>(links: T[], link: unknown): T | undefined {
  const g = String(link ?? '').toLowerCase().trim(); if (!g) return undefined;
  const exact = links.find(x => x.id === link || x.name.toLowerCase() === g || (x.known && x.known === g)); if (exact) return exact;
  const words = (t: string) => t.split(/[^a-z0-9]+/).filter(w => w.length > 3 && !['and', 'with', 'from', 'tool', 'linked'].includes(w));
  const near = links.filter(x => { const n = x.name.toLowerCase(); return n.includes(g) || g.includes(n) || words(g).some(w => words(n).includes(w)); });
  return near.length === 1 ? near[0] : undefined;
}
const found = async (env: Env, company: string, role: string, link: unknown, tool: unknown, me = '') => {
  const links = await askLinks(env, company, role, me), l = pickLink(links, link); if (!l) throw fail(`That isn't linked for this sign-in.${links.length ? ` Linked: ${links.map(x => x.name).join(', ')}.` : ''}`, 403);
  const o = l.offers.find(x => x.name === tool); if (!o) throw fail(`${l.name} has nothing called "${str(tool, 60)}" that ${AGENT} may use.`);
  return { l, o };
};
/** Send one request. First reads the service's list again, so a tool that changed since the owner allowed it is stopped. */
async function send<T = string>(env: Env, company: string, id: string, tool: string, hash: string, args: any, ms: number, read: (r: any) => T = textOf as any, me = '', file?: Source): Promise<T> {
  return inLine(id, async () => {
    const l = await get(env, company, id); if (!l || l.status !== 'live') throw fail('That tool is no longer turned on.');
    if (l.kind === 'local') return read(await sendLocal(env, l, tool, hash, args, me, ms));
    const secret = await unseal(env, l), keeper = new Keeper(env, id, secret, ''); let out = false;
    try {
      if (l.kind === 'api') {
        const o = parse<Offer[]>(l.tools, []).find(x => x.name === tool); if (!o?.api || o.hash !== hash || o.mode === 'off' || ceiling(o, l.access === 'pick' ? 'look' : l.access) === 'off') throw fail(`An owner changed what ${l.name} may be asked, so nothing was sent.`, 409);
        if (o.api.via) {   // a post, or a lookup that needs a Page's own key
          try { return read({ content: [{ type: 'text', text: JSON.stringify(await post({ via: o.api.via, name: l.name, args: readPost(o.api.via, args), file, base: secret.url, app: appOf(env, l, secret).id, key: again => keyNow(env, l, secret, again), test: testOrigin(env), ms })) }] }); }
          catch (e: any) { out = e?.sure === false; throw e; }
        }
        let left = false; try { return read(await callApi(env, l, secret, o, args, ms, () => { left = true; })); } catch (e: any) { out = left && o.api.method !== 'GET' && !e?.sure; throw e; }
      }
      return await withClient(env, l, secret, secret.key ? null : keeper, ms, async s => {
        const had = parse<Offer[]>(l.tools, []), now = readOffers(await listOffers(s), had);
        if (JSON.stringify(now) !== JSON.stringify(had)) await env.DB.prepare('UPDATE outside_tools SET tools=?, updated_at=? WHERE id=?').bind(JSON.stringify(now), nowIso(), id).run();
        const o = now.find(x => x.name === tool); if (!o || o.hash !== hash || o.mode === 'off' || ceiling(o, l.access === 'pick' ? 'look' : l.access) === 'off') throw fail(`${l.name} changed how that works since it was allowed, so nothing was sent. An owner can look at it again under Connections.`, 409);
        const up = file && takesFile(o) ? file : null, wire = up ? askFor(o, args, up) : args;
        s.reset();   // from here a failure may have gone through
        try { const r: any = await s.client.callTool({ name: tool, arguments: wire }, { timeout: up ? 30_000 : ms } as any); if (r?.isError) throw fail(`${l.name} said no: ${str(textOf(r), 400) || 'no reason given'}`, 409);
          return read(up ? { content: [{ type: 'text', text: JSON.stringify(await give(env, l.name, dataOf(r), up, testOrigin(env), ms - 30_000)) }] } : r); }
        catch (e: any) { 
          // Its own numbered answer, or a refusal (4xx), means nothing happened. Anything else after it left could have gone through.
          const http = Number(e?.status ?? e?.data?.status ?? 0); out = s.sent() && !e?.ours && !(typeof e?.code === 'number' && e.code < 0) && !(http >= 400 && http < 500) && !(e instanceof UnauthorizedError); throw e;
        }
      });
    } catch (e: any) {
      const p = out ? fail(`${l.name} didn't answer, so this may or may not have gone through. Look in ${l.name} before trying again.`, 504, { unsure: true }) : typeof e?.code === 'number' && !e?.ours && e.code < 0 ? fail(`${l.name} couldn't do that: ${str(e.message, 300)}`, 409) : plain(e, l.name);
      if ((p as any).signin) await env.DB.prepare("UPDATE outside_tools SET status='signin', error=?, updated_at=? WHERE id=?").bind(l.kind === 'api' ? 'Its key stopped working.' : 'Its sign-in ended.', nowIso(), id).run();
      throw p;
    }
  });
}
const keep = (env: Env, company: string, l: AskLink, o: Offer, u: User, args: any, kind: 'look' | 'change', status: string, auto = '', run = '') => { const id = `oc-${crypto.randomUUID()}`; return env.DB.prepare('INSERT INTO outside_calls (id,company_id,link_id,link_name,tool,hash,user_id,who,args,kind,status,created_at,access,auto,run) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id, company, l.id, l.name, o.name, o.hash, u.id, u.name || u.email, JSON.stringify(args), kind, status, nowIso(), l.access ?? '', auto, run).run().then(() => id); };
/** What this person sent through linked tools in the last day, with what came back (a video's id, an issue's number), so the next question can use it.
 *  Only theirs, and only from tools they may still use. */
export async function sentLately(env: Env, company: string, user: string, links: AskLink[]): Promise<{ at: string; what: string }[]> {
  if (!links.length) return [];
  const rows = (await env.DB.prepare("SELECT link_id, link_name, tool, result, done_at FROM outside_calls WHERE company_id=? AND user_id=? AND kind='change' AND status='done' AND done_at>? ORDER BY done_at DESC LIMIT 24").bind(company, user, new Date(Date.now() - 86400_000).toISOString()).all<any>()).results;
  return rows.filter(r => links.some(l => l.id === r.link_id && l.offers.some(o => o.name === r.tool))).slice(0, 8).map(r => ({ at: String(r.done_at), what: `${r.link_name}, ${r.tool}: ${str(r.result, 400)}` }));
}
const close = (env: Env, id: string, status: string, result: string) => env.DB.prepare('UPDATE outside_calls SET status=?, result=?, done_at=? WHERE id=?').bind(status, result.slice(0, 400), nowIso(), id).run();

/** How to use one linked tool's parts: the full description, only when Ask needs it. */
export async function outsideHow(env: Env, company: string, role: string, link: unknown, names: unknown, me = '') {
  const l = pickLink(await askLinks(env, company, role, me), link); if (!l) throw fail("That isn't linked for this sign-in.", 403);
  const want = (Array.isArray(names) ? names : []).map(String).slice(0, 8), hit = l.offers.filter(o => want.includes(o.name)); if (!hit.length) throw fail(`Pick from: ${l.offers.map(o => o.name).join(', ').slice(0, 4000)}`);
  return { tool: l.name, parts: hit.map(o => ({ part: o.name, use: o.mode === 'free' ? 'outside_look' : 'outside_change', in_its_own_words: o.about, takes: o.schema })) };
}
export async function outsideLook(env: Env, company: string, role: string, u: User, link: unknown, part: unknown, raw: unknown) {
  const { l, o } = await found(env, company, role, link, part, u.id);
  if (o.mode !== 'free') throw fail(`${o.title} waits for Confirm: use outside_change.`);
  const args = checkArgs(o, raw, LIMIT.look); await room(env, company); const id = await keep(env, company, l, o, u, args, 'look', 'running');
  try {
    const { text, pics } = await send(env, company, l.id, o.name, o.hash, args, 45_000, r => { const pics = picsOf(r); return { pics, text: textOf(pics.length ? { ...r, content: r.content.filter((x: any) => x?.type !== 'image' || !pics.some(p => p.data === x.data)) } : r) }; }, u.id);
    await close(env, id, 'done', `${text.length} characters came back${pics.length ? `, and ${pics.length} picture${pics.length > 1 ? 's' : ''}` : ''}`);
    return { from: l.name, looked_up: o.title, sent: args, came_back: text || (pics.length ? '(only pictures)' : '(nothing)'), ...(pics.length ? { pictures: pics } : {}) };
  }
  catch (e: any) { await close(env, id, 'failed', e.message); throw e; }
}
/** An MCP answer can carry links to files beside its data (a finished video). They join the data as `links`, so a tool sees them. */
const withLinks = (d: any, r: any) => {
  const links = (Array.isArray(r?.content) ? r.content : []).filter((x: any) => x?.type === 'resource_link' && /^https?:/.test(String(x.uri ?? ''))).map((x: any) => ({ name: String(x.name ?? ''), url: String(x.uri) }));
  return links.length && d && typeof d === 'object' && !Array.isArray(d) && !('links' in d) ? { ...d, links } : d;
};
const dataOf = (r: any) => {
  if (r?.structuredContent !== undefined) { if (JSON.stringify(r.structuredContent).length > LIMIT.data) throw fail('It sent back more than a tool can hold. Ask it for less at a time.'); return withLinks(r.structuredContent, r); }
  const all = textOf(r, LIMIT.data + 1); if (all.length > LIMIT.data) throw fail('It sent back more than a tool can hold. Ask it for less at a time.');
  try { return JSON.parse(all); } catch { /* words, or data with links beside it */ }
  try { return withLinks(JSON.parse(textOf({ content: r.content.filter((x: any) => x?.type !== 'resource_link') }, LIMIT.data)), r); } catch { return all; }
};
/** Both forms of an answer. The change has already been made, so an answer too long for a tool is left out, never an error. */
const bothOf = (r: any): { text: string; data: unknown } => { let data: unknown = null; try { data = dataOf(r); } catch { /* too long */ } return { text: textOf(r), data }; };
/** The same lookup for a tool the company built: the whole answer as data. Only what the owner lets be looked up freely. `role`
 *  is the person's own, or 'owner' for what an owner published with the tool. */
export async function outsideData(env: Env, company: string, role: string, u: User, link: unknown, part: unknown, raw: unknown): Promise<{ from: string; data: unknown }> {
  const { l, o } = await found(env, company, role, link, part); if (o.mode !== 'free') throw fail(`${o.title} waits for Confirm, so it can’t be looked up here.`, 403);
  const args = checkArgs(o, raw, LIMIT.look); await room(env, company); const id = await keep(env, company, l, o, u, args, 'look', 'running');
  try { const data = await send(env, company, l.id, o.name, o.hash, args, 45_000, dataOf); await close(env, id, 'done', `${JSON.stringify(data).length} characters came back`); return { from: l.name, data }; }
  catch (e: any) { await close(env, id, 'failed', e.message); throw e; }
}
/** A post is checked and filled in before anyone sees it: the video from Files, the quieter choice for what was left out. */
async function ready(env: Env, l: AskLink, o: Offer, args: Record<string, unknown>, c?: Context<any>) {
  if (o.gives) { if (!c) throw fail(`${o.title} can’t be prepared from here.`); return prepareGive(c, args); }
  if (o.api?.tool) return sayGuests(o.api.put, args);
  if (!o.api?.via || !posts(o)) return args; if (!c) throw fail(`${o.title} can’t be prepared from here.`);
  const row = await env.DB.prepare('SELECT * FROM outside_tools WHERE id=?').bind(l.id).first<Link>(); if (row && postingMissing(env, row, await unseal(env, row)).length) throw fail(`The sign-in to ${l.name} doesn’t cover posting yet. An owner opens ${l.name} under Connections and presses Sign in to allow posting.`, 409);
  return preparePost(c, o.api.via, o.api.put, args);
}
export async function outsidePrepare(env: Env, company: string, role: string, u: User, link: unknown, part: unknown, raw: unknown, dry = false, me = '', c?: Context<any>) {
  const { l, o } = await found(env, company, role, link, part, me), args = await ready(env, l, o, checkArgs(o, raw, LIMIT.args), c); if (dry) return { id: '', tool: l.name, title: o.title, lines: argLines(args) }; await room(env, company);
  return { id: await keep(env, company, l, o, u, args, 'change', 'waiting'), tool: l.name, title: o.title, lines: argLines(args), ...(posts(o) || o.gives ? { posts: true } : {}) };
}
/** What a tool sent back, for a person: a link to the thing it made when there is one, and plain words, never raw JSON or an
 *  email address. Only https links are kept. */
export function reply(text: string): { said: string; opens?: string } {
  const d = parse<any>(text, null), https = (v: unknown) => typeof v === 'string' && /^https:\/\/[^\s"<>]+$/i.test(v) ? v : undefined;
  if (!d || typeof d !== 'object') return { said: str(text.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '').trim(), 300) };
  const page = (v: unknown) => { const u = https(v); return u && !/^https:\/\/api\.|\/repos\//i.test(u) ? u : undefined; }; // an API address is not a page to open
  const at = (o: any) => o && typeof o === 'object' ? https(o.html_url) ?? https(o.web_url) ?? https(o.permalink) ?? page(o.url) : undefined;
  const opens = at(d) ?? ['content', 'pull_request', 'issue', 'data', 'commit', 'result'].map(k => at(d[k])).find(Boolean);
  if (typeof d._said === 'string') { const u = page(d.url); return { said: str(d._said, 400), ...(u ? { opens: u } : {}) }; }   // ops/posting.ts
  const name = [d.title, d.name, d.issue?.title, d.content?.path, d.number && `#${d.number}`].find(v => typeof v === 'string' && v.trim());
  return { said: name ? `Done: ${str(name, 120)}.` : 'Done.', ...(opens ? { opens } : {}) };
}
/** The person pressed Confirm or Not now. Only theirs, only once, and only while they may still use it. */
outside.post('/do/:id', async c => {
  const t = c.get('tenant'), u = c.get('user'), { go, whole } = await c.req.json<{ go?: boolean; whole?: boolean }>().catch(() => ({} as { go?: boolean; whole?: boolean }));
  if (!t || t.viewing || isGuest(u)) throw fail('Switch back to your own role to confirm this.', 403);
  const x = await c.env.DB.prepare("SELECT * FROM outside_calls WHERE id=? AND company_id=? AND user_id=? AND kind='change'").bind(c.req.param('id'), t.company.id, u.id).first<any>(); if (!x) throw fail('That was not prepared for you.', 404);
  if (x.status !== 'waiting') throw fail(x.status === 'done' ? 'That is already done.' : x.status === 'running' ? `That is already being sent to ${x.link_name}.` : x.status === 'unsure' ? `That may have gone through. Look in ${x.link_name} first.` : 'That one is closed. Ask again.', 409);
  if (go !== true) { await close(c.env, x.id, 'dropped', 'Not now'); return c.json({ ok: true, status: 'dropped' }); }
  if (Date.now() - Date.parse(x.created_at) > 86400_000) { await close(c.env, x.id, 'dropped', 'Too old'); throw fail('That was prepared more than a day ago. Ask again.', 409); }
  const mine = (await askLinks(c.env, t.company.id, t.role, u.id)).find(l => l.id === x.link_id)?.offers.find(o => o.name === x.tool);
  if (!mine || mine.hash !== x.hash) { await close(c.env, x.id, 'dropped', 'No longer allowed'); throw fail(`An owner turned that off, or ${x.link_name} changed it. Nothing was sent.`, 409); }
  if (!await c.env.DB.prepare("UPDATE outside_calls SET status='running' WHERE id=? AND status='waiting' RETURNING id").bind(x.id).first()) throw fail('That is already being sent.', 409);
  try {
    const a = parse<any>(x.args, {}), via = posts(mine) ? mine.api!.via! : undefined, file = via ? await stillTheirs(c, via, a) : mine.gives ? await stillThere(c, a) : undefined;
    const { text, data } = await send(c.env, t.company.id, x.link_id, x.tool, x.hash, a, via || file ? POST_MS : 60_000, bothOf, u.id, file); await close(c.env, x.id, 'done', text);
    await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${mine.title} in ${x.link_name}, confirmed from ${AGENT}`, body: isAccess(x.access) ? `Under ${ACCESS[x.access as Access].label}.` : '', links: [] });
    // whole: a built tool asked, so its code gets the answer itself (the id of a job it started) and the page around it the passes.
    return c.json({ ok: true, status: 'done', ...reply(text), raw: str(text, 600), ...(whole === true ? { data, passes: passes(c.env.MAIL_TOKEN_KEY, { company: t.company.id, user: u.id, link: x.link_id }, data) } : {}) });
  } catch (e: any) { await close(c.env, x.id, e.unsure ? 'unsure' : 'failed', e.message); throw e; }
});

// ---------------------------------------------------------------- auto-approve, step by step
/** The most that go without Confirm for one question. Past that, the rest wait for the person. */
export const AUTO_MOST = 25;
/** A post made in the middle of an answer: shorter, so the answer itself still arrives. */
const AUTO_POST_MS = 120_000;
const runId = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(v) ? v : '';
/** Ask's change, from inside the server only. When auto-approve is on for the link and this step passes every rule, it goes now
 *  and is kept marked as auto-approved; otherwise it is prepared for Confirm exactly as before, with the reason. Everything that
 *  decides is read fresh from the database here, at the moment it would go. */
outside.post('/auto', async c => {
  if (!isInternal(c.req.header(INTERNAL_HEADER))) throw fail('Not found.', 404);
  const t = c.get('tenant'), u = c.get('user'), b = await c.req.json<any>().catch(() => ({})), run = runId(b.run);
  if (!t) throw fail('Sign in again.', 401);
  const { l, o } = await found(c.env, t.company.id, t.role, b.tool, b.part, u.id), args = await ready(c.env, l, o, checkArgs(o, b.send, LIMIT.args), c), lines = argLines(args), post = posts(o) || o.gives ? { posts: true } : {};
  const row = await c.env.DB.prepare('SELECT auto, auto_by_name, access, role_access, status, agreed, kind FROM outside_tools WHERE id=? AND company_id=?').bind(l.id, t.company.id).first<any>();
  // hold: the person picked Ask first in the chat, so nothing goes on its own whatever the owner's switch says.
  let why = !row || row.auto !== 'on' || b.hold === true ? 'off' : t.viewing || isGuest(u) ? 'previewing another role' : !run ? 'this screen can’t show it as it goes' : autoBlock(o, args, levelFor(row, t.role));
  if (!why) {
    const stop = await c.env.DB.prepare('SELECT stopped_at FROM outside_runs WHERE id=? AND user_id=?').bind(run, u.id).first<any>();
    if (stop?.stopped_at) why = 'stopped';
    else if (Number((await c.env.DB.prepare("SELECT COUNT(*) n FROM outside_calls WHERE user_id=? AND run=? AND auto<>''").bind(u.id, run).first<any>())?.n ?? 0) >= AUTO_MOST) why = `${AUTO_MOST} went without Confirm for this question already`;
  }
  await room(c.env, t.company.id);
  if (why) return c.json({ auto: false, why, id: await keep(c.env, t.company.id, l, o, u, args, 'change', 'waiting', '', run), tool: l.name, title: o.title, lines, ...post });
  const by = row.auto_by_name || 'an owner', id = await keep(c.env, t.company.id, l, o, u, args, 'change', 'running', by, run);
  try {
    const via = posts(o) ? o.api!.via! : undefined, file = via ? await stillTheirs(c, via, args) : o.gives ? await stillThere(c, args) : undefined;
    const text = await send(c.env, t.company.id, l.id, o.name, o.hash, args, via || file ? AUTO_POST_MS : 60_000, textOf as any, u.id, file); await close(c.env, id, 'done', text);
    await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${o.title} in ${l.name}, auto-approved from ${AGENT}`, body: `Auto-approve for ${l.name} was turned on by ${by}.${isAccess(l.access) ? ` Under ${ACCESS[l.access as Access].label}.` : ''}`, links: [] });
    return c.json({ auto: true, status: 'done', id, tool: l.name, title: o.title, lines, by, ...reply(text), raw: str(text, 600) });
  } catch (e: any) { await close(c.env, id, e.unsure ? 'unsure' : 'failed', e.message); return c.json({ auto: true, status: e.unsure ? 'unsure' : 'failed', error: str(e.message, 400), id, tool: l.name, title: o.title, lines, by }); }
});
/** For the chat's Plan / Ask first / Auto-approve choice: the linked tools where auto-approve can work for this person (the owner
 *  turned it on and their level allows changes). Empty for guests, customers and anyone viewing as another role. */
outside.get('/mine', async c => {
  const t = c.get('tenant'), u = c.get('user'); if (!t) throw fail('Not found.', 404);
  if (t.viewing || t.role === 'customer' || u.id.startsWith('guest-')) return c.json({ auto: [] });
  const links = await askLinks(c.env, t.company.id, t.role, u.id);
  return c.json({ auto: links.filter(l => l.auto).map(l => ({ tool: l.name, by: l.auto })) });
});
/** What went out for one question so far, for the person watching. Only their own. */
outside.get('/run/:run', async c => {
  const t = c.get('tenant'), u = c.get('user'), run = runId(c.req.param('run')); if (!t || !run) throw fail('Not found.', 404);
  const r = (await c.env.DB.prepare("SELECT id, link_name, tool, status, auto, created_at FROM outside_calls WHERE user_id=? AND company_id=? AND run=? AND kind='change' ORDER BY created_at").bind(u.id, t.company.id, run).all<any>()).results;
  const stop = await c.env.DB.prepare('SELECT stopped_at FROM outside_runs WHERE id=? AND user_id=?').bind(run, u.id).first<any>();
  return c.json({ stopped: !!stop?.stopped_at, steps: r.map(x => ({ id: x.id, tool: x.link_name, part: x.tool, status: x.status, auto: !!x.auto, at: x.created_at })) });
});
/** Stop: nothing more goes out on its own for this question. What already went stays (it is in the record). */
outside.post('/run/:run/stop', async c => {
  const t = c.get('tenant'), u = c.get('user'), run = runId(c.req.param('run')); if (!t || !run) throw fail('Not found.', 404);
  const at = nowIso();
  await c.env.DB.prepare('INSERT INTO outside_runs (id, user_id, company_id, stopped_at, created_at) VALUES (?,?,?,?,?) ON CONFLICT (id, user_id) DO UPDATE SET stopped_at=excluded.stopped_at').bind(run, u.id, t.company.id, at, at).run();
  return c.json({ ok: true, stopped: true });
});
