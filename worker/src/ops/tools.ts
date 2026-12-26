// What the company already uses (2026-12-15, Rylee: the setup "needs to ask about Gmail and ask about hooking up ...
// connect to any existing thing and either transfer over or integrate"). The setup assistant asks, writes each tool down
// here, and the owner picks per tool: connect it and keep it in sync, bring its lists over once, or leave it as it is.
//
// The ways come from this file, never from the model: each one works today, or says plainly that it doesn't and lets the
// owner build the closest thing that works. When a live connection ships, add it here and the assistant offers it. Telling
// Service Road only adds to its list of what to connect next: nothing waits on it and nobody has to approve it.
//
// Stored in the company's own `connectors` table as provider 'tool:<id>' (name, use, choice and what was done in config).
// No sign-in, key or password is ever kept here: mailbox tokens stay sealed in mail_accounts.
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Env, User } from '../env';
import { need, type Tenant } from './tenant';
import { isGuest } from '../guest';
import { oneLine } from '../asktext';
import { isSandbox } from '../sandbox-scope';
import { mailReady } from '../connectors/mailbox';
import { sendRequest } from './custom';
import { logEvent } from './timeline';
import { publicOrigin } from './calendar';
import { KNOWN_OUTSIDE, linkedTools } from './outside';
import { AGENT, PRODUCT, SIGN_IN_NAME } from '../brand.ts';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const tools = new Hono<Ctx>();

export const TOOL_KINDS = { email: 'Email', accounting: 'Accounting and invoicing', payments: 'Taking payments', spreadsheet: 'Spreadsheets', calendar: 'Calendar', crm: 'Customer list or CRM', field: 'Scheduling and field software', gps: 'Vehicle tracking', cards: 'Fuel and company cards', payroll: 'Payroll', website: 'Website and hosting', listing: 'Google listing and reviews', other: 'Something else' } as const;
export type ToolKind = keyof typeof TOOL_KINDS;
type WayKey = 'link' | 'find' | 'build' | 'connect' | 'forward' | 'import' | 'feed' | 'open' | 'ask' | 'keep';
export interface Way { key: WayKey; label: string; text: string; provider?: 'google' | 'm365' | 'forward'; lists?: string[]; to?: string; off?: string; pages?: PublicPage[]; /** What pressing it asks Ask to do. */ say?: string; /** Link only: it takes a key or an app of their own, typed in the card, instead of a sign-in page. */ needs?: 'key' | 'app' }
export interface PublicPage { name: string; address: string }
interface Config { name: string; kind: ToolKind; use: string; plan: WayKey | ''; done: Partial<Record<WayKey, { note: string; at: string }>> }

/** Tools we know by name. Anything else is taken by its kind, so every tool gets an honest answer. */
const KNOWN: [string, string, ToolKind, RegExp][] = [
  ['gmail', 'Gmail', 'email', /\bg-?mail\b|google workspace|\bg ?suite\b/i], ['outlook', 'Outlook', 'email', /outlook(?!.*calendar)|microsoft 365|office 365|\bm365\b|\bo365\b|hotmail|(microsoft|ms) exchange|exchange (online|server|e-?mail|mail(box)?)\b|^exchange$/i],
  ['google-business', 'Google Business Profile', 'listing', /google (my )?business|google (listing|reviews?|maps? (listing|profile))|^gbp$|^gmb$/i],
  ['wordpress', 'WordPress', 'website', /word ?press/i], ['squarespace', 'Squarespace', 'website', /square ?space/i], ['wix', 'Wix', 'website', /^wix\b/i], ['godaddy', 'GoDaddy', 'website', /go ?daddy/i], ['shopify', 'Shopify', 'website', /shopify/i],
  ['google-calendar', 'Google Calendar', 'calendar', /google cal/i], ['outlook-calendar', 'Outlook calendar', 'calendar', /outlook cal/i], ['apple-calendar', 'Apple Calendar', 'calendar', /apple cal|icloud cal|iphone cal|^ical$/i],
  ['google-sheets', 'Google Sheets', 'spreadsheet', /google (spread)?sheets?/i], ['excel', 'Excel', 'spreadsheet', /\bexcel\b|^spreadsheets?$/i],
  ['quickbooks', 'QuickBooks', 'accounting', /quick ?books|^qbo?$/i], ['intacct', 'Sage Intacct', 'accounting', /intacct/i], ['sage', 'Sage', 'accounting', /\bsage\b|simply accounting/i], ['xero', 'Xero', 'accounting', /\bxero\b/i], ['freshbooks', 'FreshBooks', 'accounting', /fresh ?books/i], ['wave', 'Wave', 'accounting', /^wave( accounting| apps)?$/i],
  ['stripe', 'Stripe', 'payments', /\bstripe\b/i], ['square', 'Square', 'payments', /^square( ?up| pos| payments)?$/i], ['moneris', 'Moneris', 'payments', /moneris/i],
  ['hubspot', 'HubSpot', 'crm', /hub ?spot/i], ['salesforce', 'Salesforce', 'crm', /sales ?force/i], ['pipedrive', 'Pipedrive', 'crm', /pipe ?drive/i], ['zoho', 'Zoho', 'crm', /\bzoho\b/i],
  ['fieldcap', 'FieldCap', 'field', /field ?cap/i], ['jobber', 'Jobber', 'field', /\bjobber\b/i], ['housecall-pro', 'Housecall Pro', 'field', /house ?call/i], ['servicetitan', 'ServiceTitan', 'field', /service ?titan/i],
  ['samsara', 'Samsara', 'gps', /samsara/i], ['geotab', 'Geotab', 'gps', /geo ?tab/i], ['motive', 'Motive', 'gps', /\bmotive\b|keep ?truckin/i],
  ['notion', 'Notion', 'other', /^notion\b/i], ['linear', 'Linear', 'other', /^linear( app)?$/i], ['monday', 'monday.com', 'other', /^monday(\.com)?$/i], ['atlassian', 'Jira and Confluence', 'other', /\bjira\b|confluence|atlassian/i], ['intercom', 'Intercom', 'crm', /\bintercom\b/i], ['paypal', 'PayPal', 'payments', /pay ?pal/i], ['airtable', 'Airtable', 'spreadsheet', /air ?table/i], ['clickup', 'ClickUp', 'other', /click ?up/i], ['canva', 'Canva', 'other', /\bcanva\b/i], ['dropbox', 'Dropbox', 'other', /drop ?box/i], ['calendly', 'Calendly', 'other', /calendly/i], ['webflow', 'Webflow', 'website', /web ?flow/i], ['zapier', 'Zapier', 'other', /zapier/i], ['asana', 'Asana', 'other', /\basana\b/i], ['slack', 'Slack', 'other', /\bslack\b/i], ['box', 'Box', 'other', /^box(\.com)?$/i], ['github', 'GitHub', 'other', /\bgit ?hub\b/i],
  ['wex', 'WEX', 'cards', /\bwex\b/i], ['petro-pass', 'Petro-Pass', 'cards', /petro-? ?pass|super ?pass/i], ['shell-fleet', 'Shell Fleet', 'cards', /shell (fleet|card|fuel)/i], ['corpay', 'Corpay', 'cards', /corpay|fleetcor|comdata|fuelman/i],
];
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const str = oneLine;
const fail = (msg: string, status = 400) => Object.assign(new Error(msg), { status });
const nowIso = () => new Date().toISOString();
const MAX_TOOLS = 300;

export function matchTool(name: string, kind?: string) {
  // "Outlook calendar" is a calendar even though it says Outlook; a name that only mentions a known tool in passing is left alone.
  const k = KNOWN.find(x => x[3].test(name));
  if (k) return { id: k[0], name: k[1], kind: k[2] };
  return { id: slug(name) || 'tool', name, kind: (kind && kind in TOOL_KINDS ? kind : 'other') as ToolKind };
}

const LISTS: Record<string, string> = { customers: 'customers', people: 'people', units: 'vehicles' };
const moveOver = (name: string, lists: string[]): Way => ({ key: 'import', label: 'Bring the lists over once', lists, text: `Export ${lists.map(l => LISTS[l]).join(', ').replace(/, ([^,]*)$/, ' or $1')} from ${name} as Excel or CSV and pick the file. You check every column before anything is added. ${name} is not changed.` });
const ask = (name: string, why = `There is no one-press connection to ${name} yet, so ${AGENT} finds the way in with you.`): Way => ({ key: 'ask', label: 'Ask for a one-press connection', text: `${why} This only puts the one-press version on our list. Nothing you do here waits on it.` });
/** Most services have an API an owner can use with a key of their own (ops/find-service.ts), so Ask goes and looks. */
const find = (name: string): Way => ({ key: 'find', label: 'Find a way to connect it', text: `${AGENT} looks up whether ${name} gives out a key from your own account, what that costs and how to get it. With a key, ${PRODUCT} can show what is in ${name} and keep it fresh.`, say: `Connect ${name}. Find out whether I can use its API with a key from my own account, and show me the price and the steps.` });
/** The closest thing that works today, made by Ask with the owner, so a missing connection is never the end of it. */
const instead = (name: string, use: string): Way => ({ key: 'build', label: 'Build what works now', text: `${AGENT} sets up the closest thing to ${name} inside ${PRODUCT} today: your records in one place, filled in from screenshots or a file, with current facts from the web where that helps.`,
  say: `We use ${name}${use ? ` for this: ${use}` : ''}. ${PRODUCT} has no live connection to it, so set up the closest thing that works in ${PRODUCT} today and tell me what to send you.` });

const FORWARD = `${PRODUCT} gives you an address. Mail you forward to it is sorted in the Inbox. ${PRODUCT} has no access to the mailbox itself.`;
// What the owner meets on the provider's own page (checked 2026-12-15). Drop the Google line once its review is passed, and
// the Microsoft one once the publisher is verified.
const SIGNIN: Record<string, string> = {
  google: `Google has not finished reviewing ${SIGN_IN_NAME}, so it shows a warning page during sign-in.`,
  m365: 'If your Microsoft account is run by an IT person or provider, they may have to approve it first.',
};

/** What can be done with a tool today. `off` says why a way can't be used right here. */
export function waysFor(env: Env, t: Tenant, id: string, kind: ToolKind, name: string, pages: PublicPage[] = [], use = ''): Way[] {
  const sand = isSandbox(t.settings) ? 'Off in this practice workspace. It works in your own workspace.' : '';
  const out: Way[] = [];
  if (kind === 'email') {
    const provider = id === 'gmail' ? 'google' : id === 'outlook' ? 'm365' : 'forward'; const ready = mailReady(env) as Record<string, boolean>;
    const p = ready[provider] ? provider : 'forward';
    out.push({ key: 'connect', provider: p, label: p === 'forward' ? `Forward mail to ${PRODUCT}` : 'Connect and keep in sync', off: sand || (ready[p] ? '' : 'Not set up on this server yet.'),
      text: p === 'forward' ? FORWARD : `New ${name} mail is sorted in the ${PRODUCT} Inbox: work requests, supplier bills, complaints. ${PRODUCT} only reads. You see what it reads and agree first. ${SIGNIN[p]}` });
    if (p !== 'forward' && ready.forward) out.push({ key: 'forward', provider: 'forward', label: 'Forward mail instead', off: sand, text: FORWARD });
  } else if (kind === 'calendar') out.push({ key: 'feed', label: `Show the ${PRODUCT} schedule in it`, text: `Jobs booked in ${PRODUCT} show up in ${name} and update on their own. One way: events you add in ${name} don't come into ${PRODUCT}.` });
  // Pages made in Ops are already hosted, so a website or a Google listing only needs the address. Nothing is posted for the
  // owner. Google lets an owner add booking links to a verified business (support.google.com/business/answer/6218037, read
  // 2026-12-16); reading reviews needs Google to approve Service Road's project first (developers.google.com/my-business).
  else if (kind === 'website') out.push({ key: 'open', to: '/pages', label: pages.length ? 'See your pages' : 'Make a page', pages, text: `${PRODUCT} hosts the pages you make here, like a quote request or a booking form. ${pages.length ? `Put the address on your ${name === 'Website' ? 'website' : `${name} site`} as a button or a menu link.` : 'Publish one, then put its address on your website as a button or a menu link.'} Answers land in ${PRODUCT}.` },
    ask(name, `${PRODUCT} can't change your website, or use your own web address for its pages, yet.`));
  else if (kind === 'listing') out.push({ key: 'open', to: '/pages', label: pages.length ? 'See your pages' : 'Make a page', pages, text: `${pages.length ? 'Add one of these' : 'Publish a quote or booking page, then add its address'} to your Google profile yourself, under Edit profile, as your website or booking link. Google needs your business verified first, and may review the change.` },
    ask(name, `${PRODUCT} can't read or answer your Google reviews yet.`));
  else if (id === 'intacct') out.push({ key: 'open', to: '/accounting', label: 'Export to Intacct', text: `${PRODUCT} makes the invoice and labour files in Intacct\'s layout. Your office imports them; nothing is sent on its own.` }, moveOver(name, ['customers']), ask(name));
  else if (kind === 'accounting') out.push(moveOver(name, ['customers']), ask(name));
  // Two separate things, both true today: signing in lets Ask look things up in Stripe (the link way below), and card payments
  // on Ops invoices go to the company's own Stripe account once it is set up in Settings. Never "not ready" (Rylee, 2026-12-18).
  else if (id === 'stripe') out.push({ key: 'open', to: '/settings#payments', label: 'Take card payments on invoices', off: sand, text: `Customers pay an ${PRODUCT} invoice by card and the money goes to your own Stripe account. Set it up once in Settings, under Online payments.` });
  else if (kind === 'payments') out.push(ask(name));
  else if (kind === 'spreadsheet') out.push({ ...moveOver(name, ['customers', 'people', 'units']), text: `Pick ${id === 'google-sheets' ? 'the sheet by its link, or download it as Excel,' : 'the file'} and bring over customers, people or vehicles. You check every column before anything is added. Your spreadsheet is not changed.` });
  else if (kind === 'crm') out.push(moveOver(name, ['customers']), ask(name));
  else if (id === 'fieldcap') out.push({ key: 'open', to: '/finance/fieldcap', label: 'Upload the work order export', text: 'FieldCap work orders come in from its CSV export, under Finance.' }, moveOver(name, ['customers', 'people', 'units']), ask(name));
  else if (kind === 'field') out.push(moveOver(name, ['customers', 'people', 'units']), ask(name));
  else if (kind === 'gps') out.push(moveOver(name, ['units']), ask(name));
  else if (kind === 'cards') out.push({ key: 'open', to: '/connections', off: sand, label: 'Upload a statement', text: `Download the statement as CSV and upload it under Connections. Charges are matched to people, vehicles and jobs, so do this once those are in ${PRODUCT}.` }, ask(name));
  else if (kind === 'payroll') out.push({ key: 'open', to: '/timesheets', label: 'Export approved hours', text: 'Approved hours download as a file for your payroll. Nothing is sent on its own.' }, moveOver(name, ['people']), ask(name));
  else out.push(moveOver(name, ['customers', 'people', 'units']), ask(name));
  // Ask can work in it with the owner's own sign-in there (ops/outside.ts). It looks things up and prepares changes; it copies nothing.
  const k = KNOWN_OUTSIDE[id];
  if (k) { const i = out.findIndex(w => w.key === 'ask'); if (i >= 0) out.splice(i, 1);
    out.splice(id === 'stripe' ? 0 : out.reduce((at, w, i) => ['connect', 'open'].includes(w.key) ? i + 1 : at, 0), 0, { key: 'link', ...(k.key ? { needs: 'key' as const } : k.app ? { needs: 'app' as const } : {}), label: k.key ? `Link it to ${AGENT}` : `Sign in to ${name}`, off: sand || (t.role !== 'owner' ? 'An owner has to do this.' : env.MAIL_TOKEN_KEY ? '' : 'Not set up on this server yet.'), text: `${k.key ? 'Link' : 'Sign in to'} ${name} and ${AGENT} can look things up there, and prepare changes you confirm. You pick what it may use and who can use it. Nothing is copied into ${PRODUCT} on its own.${k.app ? ` ${name} also needs an app ID from your own account there.` : k.key ? ` ${name} wants the ${k.key} from your own account there.` : ''}` }); }
  if (out.some(w => w.key === 'ask') && kind !== 'website' && kind !== 'listing' && id !== 'stripe') out.splice(kind === 'other' ? 0 : out.length - 1, 0, instead(name, use));   // for something Ops has no place for, a customer list is not the point
  // An owner is never left with a wish list (Rylee, 2026-12-17): Ask finds the way in, and the list is for what has none.
  if (t.role === 'owner' && !sand && env.MAIL_TOKEN_KEY && kind !== 'listing' && !['website', 'stripe'].includes(id)) { const i = out.findIndex(w => w.key === 'ask'); if (i >= 0) out.splice(i, 0, find(name)); }
  return out.map(w => w.key === 'ask' && sand ? { ...w, off: sand } : w);
}

// ---------------------------------------------------------------- the list
const parse = (r: any): { id: string; updated_at: string } & Config => { let x: any = {}; try { x = JSON.parse(r.config || '{}'); } catch { /* shown as unnamed */ } return { id: String(r.provider).slice(5), updated_at: r.updated_at, name: x.name || String(r.provider).slice(5), kind: x.kind in TOOL_KINDS ? x.kind : 'other', use: x.use ?? '', plan: x.plan ?? '', done: x.done ?? {} }; };
const rowsOf = async (t: Tenant) => (await t.db.prepare(`SELECT * FROM connectors WHERE company_id=? AND provider LIKE 'tool:%' ORDER BY updated_at, provider`).bind(t.company.id).all<any>()).results.map(parse);
async function put(t: Tenant, id: string, c: Config, at = nowIso()) {
  const cfg = JSON.stringify({ name: c.name, kind: c.kind, use: c.use, plan: c.plan, done: c.done });
  await t.db.prepare(`INSERT INTO connectors (company_id,provider,status,config,last_sync,note,updated_at) VALUES (?,?,'off',?,NULL,'',?) ON CONFLICT (company_id, provider) DO UPDATE SET config=excluded.config`).bind(t.company.id, `tool:${id}`, cfg, at).run();
}
const one = async (t: Tenant, id: string) => (await rowsOf(t)).find(x => x.id === id);

/** Pages open to anyone, with the address to paste elsewhere. */
async function openPages(env: Env, t: Tenant, origin: string): Promise<PublicPage[]> {
  const rows = (await t.db.prepare(`SELECT name, slug, live FROM outside_pages WHERE company_id=? AND status='live' ORDER BY name`).bind(t.company.id).all<any>().catch(() => ({ results: [] as any[] }))).results;
  const open = rows.filter(r => { try { return JSON.parse(r.live).access === 'public'; } catch { return false; } });
  if (!open.length) return [];
  const co = await env.DB.prepare('SELECT COALESCE(slug, id) s FROM companies WHERE id=?').bind(t.company.id).first<any>();
  return open.map(r => ({ name: r.name, address: `${origin}/p/${encodeURIComponent(co?.s ?? t.company.id)}/${r.slug}` }));
}
type Row = Awaited<ReturnType<typeof rowsOf>>[number];
/** `rows`: tools to look at that may not be on the list yet (Ask). `origin`: where this company's pages open from. */
export async function toolsView(env: Env, t: Tenant, origin = '', rows_?: Row[]) {
  const rows = rows_ ?? await rowsOf(t);
  const pages = origin && rows.some(r => r.kind === 'website' || r.kind === 'listing') ? await openPages(env, t, origin) : [];
  const boxes = rows.some(r => r.kind === 'email') ? (await env.DB.prepare(`SELECT provider, address FROM mail_accounts WHERE company_id=? AND status='live'`).bind(t.company.id).all<any>().catch(() => ({ results: [] as any[] }))).results : [];
  const linked = new Map((await linkedTools(env, t.company.id)).map(l => [l.known, l.status]));
  return rows.map(r => {
    const ways = waysFor(env, t, r.id, r.kind, r.name, pages, r.use); const c = ways.find(w => w.key === 'connect');
    const on = c ? boxes.filter(b => b.provider === c.provider || (c.provider !== 'forward' && b.provider === 'forward')) : [];
    const ln = linked.get(r.id), lw = ways.find(w => w.key === 'link');
    if (ln && lw) Object.assign(lw, { label: ln === 'signin' ? 'Sign in again' : ln === 'live' ? `See what ${AGENT} may use` : 'Choose and turn it on', to: `/connections?outside=${r.id}`, text: ln === 'live' ? `${AGENT} can look things up in ${r.name}, and prepares changes a person confirms.` : ln === 'signin' ? `${r.name} ended its sign-in, so ${AGENT} can't reach it.` : `Signed in to ${r.name}. Pick what ${AGENT} may use, then turn it on.` });
    const [state, tone] = ln ? ln === 'live' ? [`Linked to ${AGENT}`, 'green'] : ln === 'signin' ? ['Sign in again', 'amber'] : ['Linked, not turned on', 'amber'] : on.length ? [on.map(b => b.provider === 'forward' ? 'Mail forwarded' : `Connected: ${b.address}`).join(', '), 'green']
      : r.done.import ? [`${r.done.import.note} brought over`, 'green'] : r.done.feed ? ['Schedule link made', 'green'] : r.done.ask && !lw ? ['On our list to connect', 'blue'] : r.plan === 'keep' ? ['Leaving it as is', ''] : lw ? ['Not connected', 'amber'] : ['Not decided', 'amber'];
    return { id: r.id, name: r.name, kind: r.kind, kindLabel: TOOL_KINDS[r.kind], use: r.use, plan: r.plan, done: r.done, state, tone, ways };
  });
}
export type ToolView = Awaited<ReturnType<typeof toolsView>>[number];

/** What the setup assistant heard. Names are matched to the catalog; the owner's choices on a tool are never touched here. */
export async function recordTools(t: Tenant, list: unknown) {
  const items = (Array.isArray(list) ? list : []).slice(0, MAX_TOOLS); let fresh = 0;
  const have = new Map((await rowsOf(t)).map(r => [r.id, r]));
  for (const x of items) {
    const name = str((x as any)?.name, 60); if (!name) continue;
    const m = matchTool(name, str((x as any).kind, 20)), cur = have.get(m.id), use = str((x as any).use, 1000);
    if ((x as any).gone === true) { if (cur && !cur.plan && !Object.keys(cur.done).length) { await t.db.prepare('DELETE FROM connectors WHERE company_id=? AND provider=?').bind(t.company.id, `tool:${m.id}`).run(); have.delete(m.id); } continue; }
    if (!cur && have.size >= MAX_TOOLS) break;
    if (cur && (!use || use === cur.use)) continue;
    const next = { ...(cur ?? { plan: '' as const, done: {} }), name: cur?.name ?? m.name, kind: cur?.kind ?? m.kind, use: use || cur?.use || '' };
    await put(t, m.id, next); have.set(m.id, { id: m.id, updated_at: '', ...next }); if (!cur) fresh++;
  }
  return fresh;
}
/** Something was done with a tool (a list brought over, a schedule link made). Unknown ids are ignored. */
export async function markTool(t: Tenant, id: unknown, way: WayKey, note: string) {
  if (typeof id !== 'string' || !id) return;
  const r = await one(t, id); if (!r) return;
  await put(t, id, { ...r, plan: way, done: { ...r.done, [way]: { note, at: nowIso() } } });
}

/** For the setup assistant's prompt: what is true today, so it never promises a connection that doesn't exist. */
export const TOOL_FACTS = `- Email: Gmail and Outlook connect and stay in sync, read-only, after the owner agrees. Google shows a warning page first because its review of ${PRODUCT} isn't finished; a company-run Microsoft account may need its admin's approval. Any email can forward mail to ${PRODUCT} instead.
- Spreadsheets (Excel, CSV, Google Sheets): customer, staff and vehicle lists come over once.
- Accounting (QuickBooks, Xero, Sage and others): the customer list comes over once from an export. There is no one-press live connection yet, so offer to find a way in through the service's own API with the owner's account (Find a way to connect it). Sage Intacct also gets export files of invoices and labour that the office imports.
- CRMs and scheduling or field software (HubSpot, Jobber and others): customer, staff and vehicle lists come over once from an export. For live data, offer to find a way in through the service's own API (Find a way to connect it). Past jobs and invoices do not come over.
- Calendars: the ${PRODUCT} schedule can show in Google, Apple or Outlook calendar. One way.
- Fuel and company cards: statements are uploaded as CSV. Vehicle tracking (GPS) and card terminals: no live connection yet.
- Payroll: approved hours download as a file.
- Website and hosting (WordPress, Squarespace, Wix, GoDaddy): ${PRODUCT} hosts pages the owner makes here (quote request, booking, reviews), and the owner puts the address on their site. ${PRODUCT} can't change their website or use their own web address yet.
- Google Business Profile: the owner adds an ${PRODUCT} page address to it as a website or booking link. ${PRODUCT} can't read or answer Google reviews yet.
- Card payments: through the owner's own Stripe account, once that is open to them; the card says.
- Linked to ${AGENT}: an owner can sign in to ${Object.values(KNOWN_OUTSIDE).filter(k => !k.app && !k.key).map(k => k.name).join(', ')}, or any other service that gives out an MCP address, and ${AGENT} looks things up there and prepares changes a person confirms. ${Object.values(KNOWN_OUTSIDE).filter(k => k.app).map(k => k.name).join(', ')} work too, but the owner first makes an app ID in their account there. Intercom works with the access token from their account there, and GitHub with a token from their account (read only: ${AGENT} reads code, issues and pull requests and can change nothing there). It is not a sync: nothing is copied into ${PRODUCT} on its own.
- Anything else, or a live sync that doesn't exist yet: never leave it at "can't". Say the closest thing that works: ${AGENT}, the agent on every screen, can make a list, screen or tool for it, filled in from screenshots or a file. The card has a button that starts it.`;

const guestNo = (c: Context<Ctx>) => { if (isGuest(c.get('user'))) throw fail('This is a read-only demo of a made-up company, so nothing is saved.', 403); };
const asSelf = (c: Context<Ctx>) => { const t = need(c, 'connect') as Tenant; guestNo(c); if (t.viewing) throw fail('Previewing another role: switch back to change this.', 403); return t; };
const list = async (c: Context<Ctx>, t: Tenant) => c.json({ tools: await toolsView(c.env, t, publicOrigin(c.req.url)), kinds: TOOL_KINDS });

tools.get('/', async c => list(c, need(c, 'connect') as Tenant));
/** Ask shows what can be done with the tools someone named, right in the conversation. Looks only: a tool joins the list
 *  when the person presses something on it. */
tools.get('/look', async c => {
  const t = need(c, 'connect') as Tenant; const mine = await rowsOf(t), seen = new Map<string, Row & { listed: boolean }>();
  const names = c.req.queries('name') ?? [], kinds = c.req.queries('kind') ?? [];
  names.slice(0, 30).forEach((n, i) => {
    const name = str(n, 60); if (!name) return;
    const m = matchTool(name, kinds[i]), cur = mine.find(x => x.id === m.id);
    if (!seen.has(m.id)) seen.set(m.id, cur ? { ...cur, listed: true } : { ...m, updated_at: '', use: '', plan: '', done: {}, listed: false });
  });
  if (!seen.size) throw fail('Say which account or program to connect, like Gmail or QuickBooks.');
  const view = await toolsView(c.env, t, publicOrigin(c.req.url), [...seen.values()]);
  return c.json({ tools: view.map(v => ({ ...v, state: v.state === 'Not decided' ? 'Not connected' : v.state, listed: seen.get(v.id)!.listed })) });
});
tools.post('/', async c => {
  const t = asSelf(c); const b = await c.req.json<any>();
  const name = str(b.name, 60); if (!name) throw fail('Type the name of what you use, like QuickBooks or Excel.');
  const m = matchTool(name, b.kind);
  if (await one(t, m.id)) throw fail(`${m.name} is already on the list.`);
  if ((await rowsOf(t)).length >= MAX_TOOLS) throw fail('That list is full. Remove one you no longer use first.');
  await put(t, m.id, { name: m.name, kind: m.kind, use: str(b.use, 1000), plan: '', done: {} });
  return list(c, t);
});
tools.patch('/:id', async c => {
  const t = asSelf(c); const r = await one(t, c.req.param('id')); if (!r) throw fail('That is no longer on the list.', 404);
  const b = await c.req.json<any>();
  if (!['keep', ''].includes(b.plan)) throw fail('Pick one of the choices.');
  await put(t, r.id, { ...r, plan: b.plan });
  return list(c, t);
});
/** The schedule link itself is made by /calendar/feeds; this only notes it was done. */
tools.post('/:id/feed', async c => { const t = asSelf(c); await markTool(t, c.req.param('id'), 'feed', ''); return list(c, t); });
/** Ask Service Road for a live connection. One open ask per tool. Blocked in a practice workspace (sandbox.ts). */
tools.post('/:id/ask', async c => {
  const t = asSelf(c); const r = await one(t, c.req.param('id')); if (!r) throw fail('That is no longer on the list.', 404);
  if (!waysFor(c.env, t, r.id, r.kind, r.name).some(w => w.key === 'ask')) throw fail(`${r.name} already works with ${PRODUCT}. Pick one of the choices on it.`);
  if (!r.done.ask) {
    await sendRequest(c, 'connection', `Connect ${r.name}`, { asked: `Keep ${r.name} (${TOOL_KINDS[r.kind].toLowerCase()}) in sync with ${PRODUCT}`, problem: r.use });
    await markTool(t, r.id, 'ask', '');
    await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Told Service Road a live ${r.name} connection is wanted`, body: '', links: [] });
  }
  return list(c, t);
});
tools.delete('/:id', async c => {
  const t = asSelf(c); const r = await one(t, c.req.param('id')); if (!r) throw fail('That is no longer on the list.', 404);
  await t.db.prepare('DELETE FROM connectors WHERE company_id=? AND provider=?').bind(t.company.id, `tool:${r.id}`).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${r.name} taken off the list of what you use`, body: `Anything it brought into ${PRODUCT} stays.`, links: [] });
  return list(c, t);
});
