import { PRODUCT } from '../brand.ts';
// A linked tool that is a plain web API, used with the key from the owner's own account (Rylee, 2026-12-17). Each request it
// may make is written down as a named part with a fixed method and path, so nothing that uses it can make up an address:
// values only ever fill the blanks. ops/outside.ts keeps the key, the roles, the log and the Confirm.
const fail = (m: string) => Object.assign(new Error(m), { status: 400, ours: true });

/** A part that takes several requests in a row, carried out by ops/posting.ts. */
export type Via = 'youtube' | 'tiktok' | 'instagram' | 'instagram_publish' | 'page_text' | 'page_reel' | 'page_video' | 'page_status';
export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export interface ApiPart { method: Method; path: string; /** Where each value goes. */ put: Record<string, 'path' | 'query' | 'body'>; /** One address that answers any GraphQL question: only questions go through it, never a change. */ reads?: true; /** Another host of the same company, like sheets.googleapis.com beside www.googleapis.com. */ host?: string; /** Path values that hold slashes of their own (a file's place): each step is written out, and never goes up. */ deep?: string[]; via?: Via; /** Sent as one tool on the service's own MCP server at this host and path, not as a plain request (google-tools.ts). */ tool?: string }
/** Where the key goes: a Bearer header, a header of its own, or a value in the address. */
export interface ApiHow { base: string; key: 'bearer' | 'header' | 'query' | 'none'; as: string }
/** A service that gives no key to copy, only an ID and a secret that Ops swaps for a key every hour or day (Shopify, Zoom,
 *  PayPal, checked 2026-12-17). extra: what else it wants in that request, like an account ID. */
export interface Renew { url: string; grant: 'client_credentials' | 'account_credentials'; send: 'body' | 'basic'; extra: Record<string, string> }
/** A service people sign in to (OAuth 2.0 authorization code), with an app made in the owner's own account there: YouTube's
 *  private analytics, Meta, and any other API that gives no key (Rylee, 2026-12-22: anything with an API can be linked). The
 *  owner pastes their app's client ID and secret and signs in on the service's own page; Ops keeps what it hands back.
 *  RFC 6749 4.1 and 6, RFC 7636 (PKCE S256). exchange: Meta gives no refresh token, only a token that lasts about 60 days in
 *  return for the first one (developers.facebook.com, Access Tokens, read 2026-12-22). */
export interface OAuthRecipe { authorize: string; token: string; scope: string; send: 'body' | 'basic'; pkce: boolean; /** What else the sign-in page wants, like access_type=offline. */ params: Record<string, string>; exchange?: 'fb_exchange_token'; /** The token address takes its values in the address (Meta's documents show GET). */ get?: true; /** TikTok calls the client ID client_key and puts commas between permissions (developers.tiktok.com, Login Kit for Web, read 2026-12-22). */ id_as?: 'client_key'; commas?: true }
const PARAM = /^[a-z][a-z0-9_]{0,40}$/, NOT_PARAMS = new Set(['client_id', 'client_key', 'client_secret', 'redirect_uri', 'state', 'response_type', 'scope', 'code_challenge', 'code_challenge_method', 'code', 'grant_type']);
export function readOAuth(x: any): OAuthRecipe | undefined {
  if (!x || typeof x !== 'object' || !x.authorize || !x.token) return undefined;
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(x.params ?? {}).slice(0, 6)) { const t = String(v ?? '').trim(); if (!PARAM.test(k) || NOT_PARAMS.has(k) || !t || t.length > 200 || /[\s\u0000-\u001f]/.test(t)) throw fail('That sign-in asks for something Ops can’t send.'); params[k] = t; }
  const scope = String(x.scope ?? '').replace(/[\s,]+/g, ' ').trim(); if (scope.length > 2000 || /[\u0000-\u001f"<>]/.test(scope)) throw fail('Those permissions can’t be asked for.');
  return { authorize: String(x.authorize).trim(), token: String(x.token).trim(), scope, send: x.send === 'basic' ? 'basic' : 'body', pkce: x.pkce !== false, params, ...(x.exchange === 'fb_exchange_token' ? { exchange: 'fb_exchange_token' as const } : {}), ...(x.get === true ? { get: true as const } : {}), ...(x.id_as === 'client_key' ? { id_as: 'client_key' as const } : {}), ...(x.commas === true ? { commas: true as const } : {}) };
}
/** The address of the service's own sign-in page. */
export function authorizeUrl(o: OAuthRecipe, clientId: string, back: string, state: string, challenge: string): string {
  const u = new URL(o.authorize); u.searchParams.set('response_type', 'code'); u.searchParams.set(o.id_as ?? 'client_id', clientId); u.searchParams.set('redirect_uri', back); u.searchParams.set('state', state);
  if (o.scope) u.searchParams.set('scope', o.commas ? o.scope.replace(/ /g, ',') : o.scope); if (o.pkce && challenge) { u.searchParams.set('code_challenge', challenge); u.searchParams.set('code_challenge_method', 'S256'); }
  for (const [k, v] of Object.entries(o.params)) u.searchParams.set(k, v);
  if (u.hostname === 'www.tiktok.com') u.searchParams.set('disable_auto_auth', '1');   // always show what is being allowed (developers.tiktok.com/doc/login-kit-web, read 2026-12-22)
  return u.href;
}
/** The request that swaps a code, or a refresh token, for a key. */
export function tokenRequest(o: OAuthRecipe, clientId: string, secret: string, form: Record<string, string>): { url: string; init: RequestInit } {
  const body = new URLSearchParams({ ...form, [o.id_as ?? 'client_id']: clientId, ...(o.send === 'body' ? { client_secret: secret } : {}) });
  if (o.get) { const u = new URL(o.token); body.forEach((v, k) => u.searchParams.set(k, v)); return { url: u.href, init: { method: 'GET', headers: { accept: 'application/json' } } }; }
  return { url: o.token, init: { method: 'POST', body, headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded', ...(o.send === 'basic' ? { authorization: `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(secret)}`).toString('base64')}` } : {}) } } };
}
/** Something the owner types once that is part of the address: the name of their own store. */
export interface Blank { name: string; label: string; about?: string }
export interface RawPart { name: string; title?: string; about?: string; method?: string; graphql?: boolean; host?: string; path: string; /** Written by Service Road: a POST that changes something, or one that deletes, shares or can't be taken back. */ change?: boolean; kill?: boolean; /** Written by Service Road only: a lookup the service takes as a POST (TikTok's video list). */ look?: true; /** Written by Service Road only: posting to the company's own accounts (ops/posting.ts). */ via?: Via; /** Written by Service Road only: the tool on the service's MCP server that does it (google-tools.ts). */ tool?: string; takes?: { name: string; in?: string; type?: string; about?: string; needed?: boolean; /** A path value with slashes in it. */ deep?: boolean }[] }

const NAME = /^[A-Za-z0-9_.\-[\]]{1,60}$/, TYPES = ['string', 'number', 'integer', 'boolean', 'array', 'object'];
const NOT_HEADERS = /^(host|content-length|content-type|connection|transfer-encoding|cookie|upgrade|te|trailer|expect|proxy-.*|sec-.*)$/i;

export function readHow(x: any, base: string): ApiHow {
  const key = ['bearer', 'header', 'query', 'none'].includes(x?.key) ? x.key : 'bearer', as = String(x?.as ?? '').trim();
  if ((key === 'header' || key === 'query') && !/^[A-Za-z0-9_\-]{1,60}$/.test(as)) throw fail('Say what the service calls its key, for example X-Api-Key.');
  if (key === 'header' && NOT_HEADERS.test(as)) throw fail('That can’t be the name of a key.');
  return { base, key, as: key === 'bearer' || key === 'none' ? '' : as };
}
/** The web address with the owner's own words filled in. In the host a blank is only ever the first word of it, so whatever is
 *  typed the request still goes to that company. People paste the whole address of their store, so that is taken apart first. */
export function fillBlanks(address: string, blanks: Blank[], typed: Record<string, unknown>): string {
  const cut = /^(https?:\/\/)([^/]*)(.*)$/i.exec(address.trim()); if (!cut) throw fail('The address has to start with https.');
  let [, start, host, rest] = cut; const said = (b: Blank) => String(typed?.[b.name] ?? '').trim();
  const first = /^\{([a-z0-9_]{1,40})\}((?:\.[a-z0-9-]+){2,}(?::\d+)?)$/i.exec(host);
  if (/[{}]/.test(host)) {
    const b = first && blanks.find(x => x.name === first[1]); if (!b) throw fail('That address can’t be filled in.');
    let v = said(b).toLowerCase().replace(/^https?:\/\//, ''); const admin = /^admin\.shopify\.com\/store\/([a-z0-9-]+)/.exec(v); v = admin && first[2] === '.myshopify.com' ? admin[1] : v.replace(/[/?#].*$/, ''); if (v.endsWith(first[2].toLowerCase())) v = v.slice(0, -first[2].length);
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(v)) throw fail(v ? `${b.label}: ${PRODUCT} needs the part before ${first[2]}, with only letters, numbers and dashes.` : `Fill in: ${b.label}.`); host = v + first[2];
  }
  rest = rest.replace(/\{([a-z0-9_]{1,40})\}/gi, (_m, n) => { const b = blanks.find(x => x.name === n), v = b ? said(b) : ''; if (!b) throw fail('That address can’t be filled in.'); if (!v) throw fail(`Fill in: ${b.label}.`); if (!/^[A-Za-z0-9_.@:-]{1,120}$/.test(v) || /^\.+$/.test(v)) throw fail(`${b.label} has something in it that can’t be part of an address.`); return encodeURIComponent(v); });
  if (/[{}]/.test(rest)) throw fail('That address can’t be filled in.'); return start + host + rest;
}
export const readBlanks = (x: unknown): Blank[] => (Array.isArray(x) ? x : []).slice(0, 4).map((b: any) => ({ name: String(b?.name ?? ''), label: String(b?.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 80), about: String(b?.about ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) })).filter(b => /^[a-z0-9_]{1,40}$/.test(b.name) && b.label);
/** How its key is renewed, as it was described. Values in extra may be blanks the owner fills in. */
export function readRenew(x: any): Renew | undefined {
  if (!x || typeof x !== 'object' || !x.url) return undefined;
  if (!['client_credentials', 'account_credentials'].includes(x.grant)) throw fail(`${PRODUCT} can’t renew a key that way.`);
  const extra: Record<string, string> = {}; for (const [k, v] of Object.entries(x.extra ?? {}).slice(0, 4)) { if (!/^[a-z][a-z0-9_]{0,40}$/.test(k) || ['grant_type', 'client_id', 'client_secret'].includes(k)) throw fail(`${PRODUCT} can’t renew a key that way.`); extra[k] = String(v).slice(0, 300); }
  return { url: String(x.url).trim(), grant: x.grant, send: x.send === 'basic' ? 'basic' : 'body', extra };
}
/** The request that swaps an ID and a secret for a key. */
export function renewRequest(r: Renew, id: string, secret: string): { url: string; init: RequestInit } {
  const body = new URLSearchParams({ grant_type: r.grant, ...(r.send === 'body' ? { client_id: id, client_secret: secret } : {}), ...r.extra });
  return { url: r.url, init: { method: 'POST', body, headers: { accept: 'application/json', ...(r.send === 'basic' ? { authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` } : {}) } } };
}

/** The one question in a GraphQL text: its kind and the values it takes. Anything but exactly one operation is refused, so a
 *  change can't ride along behind a question. Text and comments are taken out first: a word in them means nothing. */
export function readGraphql(text: string): { kind: 'query' | 'mutation' | 'subscription'; takes: Record<string, { type: string; needed: boolean }> } {
  if (text.length > 12_000) throw fail('That GraphQL question is too long.');
  const t = text.replace(/"""[\s\S]*?"""|"(?:\\.|[^"\\\n\r])*"|#[^\n\r]*/g, m => m[0] === '#' ? ' ' : '""'); if (/"""|"[^"]*$/.test(t.replace(/""/g, ''))) throw fail('That GraphQL question has text that isn’t closed.');
  const ops: { kind: string; vars: string }[] = []; let deep = 0, head = '', vars = '', inVars = false;
  for (const ch of t) {
    if (!deep) {
      if (ch === '{') { const w = /^\s*([A-Za-z_]+)?/.exec(head)![1] ?? ''; if (w && !['query', 'mutation', 'subscription', 'fragment'].includes(w)) throw fail('That isn’t a GraphQL question.'); if (w !== 'fragment') ops.push({ kind: w || 'query', vars }); head = ''; vars = ''; deep = 1; continue; }
      if (ch === '(' || ch === '[') { deep = 1; inVars = ch === '(' && !vars; continue; }
      if ('})]'.includes(ch)) throw fail('That GraphQL question has a bracket too many.');
      head += ch; continue;
    }
    if ('{(['.includes(ch)) deep++; else if ('})]'.includes(ch)) deep--;
    if (inVars) { if (deep) vars += ch; else inVars = false; }
  }
  if (deep || head.trim()) throw fail('That GraphQL question isn’t finished.'); if (ops.length !== 1) throw fail('Ask one GraphQL question at a time.');
  const takes: Record<string, { type: string; needed: boolean }> = {};
  for (const one of ops[0].vars.split('$').slice(1)) {
    const m = /^([A-Za-z_]\w*)\s*:\s*(\[)?\s*([A-Za-z_]\w*)\s*(!)?\s*(\])?\s*(!)?\s*(=)?/.exec(one); if (!m) throw fail('That GraphQL question’s values can’t be read.');
    takes[m[1]] = { type: m[2] ? 'array' : m[3] === 'Int' ? 'integer' : m[3] === 'Float' ? 'number' : m[3] === 'Boolean' ? 'boolean' : /Input$/.test(m[3]) ? 'object' : 'string', needed: !m[7] && !!(m[2] ? m[6] : m[4]) };
  }
  return { kind: ops[0].kind as any, takes };
}

/** One request as it was described, checked, in the shape a linked tool lists its parts in. */
export function readPart(x: RawPart): { name: string; title: string; description: string; inputSchema: any; annotations: any; api: ApiPart } {
  const name = String(x?.name ?? '').trim(), method = String(x?.method ?? 'GET').toUpperCase() as Method, path = String(x?.path ?? '').trim();
  if (!/^[a-z][a-z0-9_]{1,60}$/.test(name)) throw fail(`A request's name is small letters, numbers and _, not "${name.slice(0, 60)}".`);
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) throw fail(`${name}: ${method.slice(0, 10)} isn't a kind of request ${PRODUCT} makes.`);
  if (!/^\/[A-Za-z0-9\-._~!$&'()*+,;=:@%/{}]*$/.test(path) || path.length > 300 || /(^|\/)\.{1,2}(\/|$)|\/\/|%2e|%2f|%5c/i.test(path)) throw fail(`${name}: its path has to start with / and hold no web address, question mark or dots.`);
  if (x.graphql) return { name, title: String(x.title ?? '').trim().slice(0, 80) || name.replace(/_/g, ' '), description: `${String(x.about ?? '').slice(0, 900)} Write the GraphQL question yourself: one query, never a mutation. Ask for few fields, and at most 100 rows at a time.`.trim(),
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'One GraphQL query.' }, variables: { type: 'object', description: 'Its variables, when it has any.' } }, required: ['query'] }, annotations: { readOnlyHint: true }, api: { method: 'POST', path, put: { query: 'body', variables: 'body' }, reads: true } };
  const host = x.host ? String(x.host).trim().toLowerCase() : ''; if (host && !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?){2,}$/.test(host)) throw fail(`${name}: its host isn't a plain web address.`);
  const holes = [...path.matchAll(/\{([^{}]*)\}/g)].map(m => m[1]); if (path.replace(/\{[A-Za-z0-9_]{1,60}\}/g, '').match(/[{}]/)) throw fail(`${name}: a blank in its path looks like {id}.`);
  const deep: string[] = [], put: ApiPart['put'] = {}, properties: Record<string, any> = {}, required: string[] = [];
  for (const t of (Array.isArray(x.takes) ? x.takes : []).slice(0, 40)) {
    const n = String(t?.name ?? ''); if (!NAME.test(n) || ['__proto__', 'constructor', 'prototype'].includes(n)) throw fail(`${name}: "${n.slice(0, 40)}" can't be the name of a value.`);
    if (t.deep === true && holes.includes(n)) deep.push(n); put[n] = holes.includes(n) ? 'path' : t.in === 'body' && method !== 'GET' ? 'body' : 'query';
    properties[n] = { type: TYPES.includes(String(t.type)) ? t.type : 'string', ...(t.about ? { description: String(t.about).slice(0, 300) } : {}) }; if (t.needed || holes.includes(n)) required.push(n);
  }
  for (const h of holes) if (!put[h]) { put[h] = 'path'; properties[h] = { type: 'string' }; required.push(h); }
  // A GET is a lookup. A POST may be a search, so the owner can allow it, unless one address takes every kind of order.
  const change = ['PUT', 'PATCH', 'DELETE'].includes(method) || (method !== 'GET' && /graphql|rpc/i.test(path));
  return { name, title: String(x.title ?? '').trim().slice(0, 80) || name.replace(/_/g, ' '), description: String(x.about ?? '').slice(0, 600), inputSchema: { type: 'object', properties, ...(required.length ? { required } : {}) },
    annotations: method === 'GET' || (x.look === true && method === 'POST') ? { readOnlyHint: true } : method === 'DELETE' || x.kill ? { readOnlyHint: false, destructiveHint: true } : change || x.change ? { readOnlyHint: false } : {}, api: { method, path, put, ...(host ? { host } : {}), ...(deep.length ? { deep } : {}), ...(x.via ? { via: x.via } : {}), ...(x.tool ? { tool: x.tool } : {}) } };
}
const flat = (v: unknown) => typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v);
/** The exact request. The address always stays on the service's own host and under its own path. */
export function apiRequest(how: ApiHow, key: string, p: ApiPart, args: Record<string, unknown>): { url: URL; init: RequestInit } {
  const root = new URL(how.base), stem = root.pathname.replace(/\/+$/, ''), body: Record<string, unknown> = {};
  for (const k of Object.keys(args)) if (!Object.prototype.hasOwnProperty.call(p.put, k)) throw fail(`It doesn't take "${k.slice(0, 60)}".`);
  if (p.reads) { const g = readGraphql(String(args.query ?? '')); if (g.kind !== 'query') throw fail(`${PRODUCT} only reads here. That would change something, so nothing was sent.`); }
  const path = p.path.replace(/\{([A-Za-z0-9_]+)\}/g, (_m, n) => { const v = flat(args[n] ?? '').trim(); if (!v || v === '.' || v === '..' || v.length > 400) throw fail(`It needs a value for ${n}.`); if (!p.deep?.includes(n)) return encodeURIComponent(v);
    const steps = v.split('/'); if (steps.some(x => !x || /^\.+$/.test(x))) throw fail(`That isn’t a ${n} it can use.`); return steps.map(encodeURIComponent).join('/'); });
  // A part on another host of the same company (checked when it was linked) starts at that host's root.
  const origin = p.host ? `https://${p.host}` : root.origin, under = p.host ? '' : stem, url = new URL(origin + under + path);
  if (url.origin !== origin || !(url.pathname + '/').startsWith(under + '/')) throw fail('That would leave the service’s own address.');
  for (const [k, v] of Object.entries(args)) { if (v === undefined || v === null || v === '') continue; if (p.put[k] === 'query') { if (how.key === 'query' && k.toLowerCase() === how.as.toLowerCase()) throw fail(`The key is added by ${PRODUCT}.`); for (const one of Array.isArray(v) ? v : [v]) url.searchParams.append(k, flat(one)); } else if (p.put[k] === 'body') body[k] = v; }
  const headers: Record<string, string> = { accept: 'application/json' };
  if (how.key === 'bearer') headers.authorization = `Bearer ${key}`; else if (how.key === 'header') headers[how.as] = key; else if (how.key === 'query') url.searchParams.set(how.as, key);
  const sends = p.method !== 'GET' && Object.values(p.put).includes('body'); if (sends) headers['content-type'] = 'application/json';
  return { url, init: { method: p.method, headers, ...(sends ? { body: JSON.stringify(body) } : {}) } };
}
/** Takes the key out of anything a service echoes back, plain or written for an address. */
export const without = (key: string | string[], text: string): string => Array.isArray(key) ? key.reduce((t, k) => without(k, t), text) : key.length < 6 ? text : [key, encodeURIComponent(key), JSON.stringify(key).slice(1, -1)].reduce((t, k) => t.split(k).join('[key]'), text);

/** What an answer looks like, with everything in it taken out: names of fields and the kind of value. For the builder, which
 *  never sees a company's information. */
export function shapeOf(v: unknown, deep = 0): unknown {
  if (v === null || v === undefined) return 'empty'; if (typeof v === 'number') return Number.isInteger(v) ? 'whole number' : 'number'; if (typeof v === 'boolean') return 'true or false';
  if (typeof v === 'string') return !v ? 'empty text' : /^\d{4}-\d{2}-\d{2}T/.test(v) ? 'date and time, like 2026-01-31T15:00:00Z' : /^\d{4}-\d{2}-\d{2}$/.test(v) ? 'date, like 2026-01-31' : /^-?\d+(\.\d+)?$/.test(v) ? 'number kept as text' : /^https?:/.test(v) ? 'web address' : v.length > 200 ? 'long text' : 'text';
  if (deep > 7) return 'more inside';
  if (Array.isArray(v)) { if (!v.length) return ['empty list']; const all = v.slice(0, 30).map(x => shapeOf(x, deep + 1)); return [all.reduce(blend)]; }
  // A service that files things under ids or names (a map) would put those names in front of the builder: say so instead.
  const e = Object.entries(v as object), odd = e.length > 60 || e.filter(([k]) => !/^[@$A-Za-z_][\w$.\-:]{0,50}$/.test(k) || /\d{4,}|[0-9a-f]{8}-/.test(k)).length > 0;
  if (odd) return { '(each one filed under its own name or id)': e.slice(0, 20).map(([, x]) => shapeOf(x, deep + 1)).reduce(blend, 'empty') };
  return Object.fromEntries(e.map(([k, x]) => [k, shapeOf(x, deep + 1)]));
}
function blend(a: any, b: any): any {
  if (JSON.stringify(a) === JSON.stringify(b)) return a; if (a === 'empty') return either(b); if (b === 'empty') return either(a);
  if (Array.isArray(a) && Array.isArray(b)) return a[0] === 'empty list' ? b : b[0] === 'empty list' ? a : [blend(a[0], b[0])];
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) { const out: any = {}; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) out[k] = k in a && k in b ? blend(a[k], b[k]) : either(k in a ? a[k] : b[k]); return out; }
  const s = new Set([a, b].flatMap(x => typeof x === 'string' ? x.split(', or ') : ['something with parts'])); return [...s].join(', or ');
}
const either = (x: any) => typeof x === 'string' && !/(^|, or )empty$/.test(x) ? `${x}, or empty` : x;
