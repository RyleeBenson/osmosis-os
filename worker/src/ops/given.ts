// What one person was given, on top of what their role opens (Rylee, 2026-12-28: "there was never any choice on my behalf to decide the
// level of access"). An owner picks it when inviting somebody, or later, or by pressing Share on the thing itself.
//
//   memberships.access = { things: { 'tool:x': 'change', 'list:y': 'look' }, all: true, later: true, about: 'Runs the bench' }
//   look      opens it, saves nothing in it
//   change    works in it: types into the tool, adds to the list
//   inside    { 'tool:x': ['list:y', 'core:price_book', 'saved'] }: what that one tool may show them that they can't open by themselves.
//             It is read through the tool, never on its own, and stops with the tool. 'saved' is what the team typed into it
//   all       every tool, list, view, dashboard and skill an owner has on the page, the ones made later too. For another owner it is the
//             dashboards: the rest is open to every owner already, and a dashboard stays its maker's until they say otherwise
//   partner   role owner, except what `ownersOnly` lists: billing, who is on the team and what they may do, the company's AI key, deleting
//             the workspace
//   later     the owner hasn't decided yet: they can sign in and open nothing
//
// It is read with the membership on every request and checked on the server where the thing is opened, never only hidden.
//
// Somebody outside the company has role 'customer' and no customer. Everything closed to customers is closed to them, they have no
// plan and no charge, and `outsiderMay` below lists the only addresses that answer: the ones for what they were given.
export type Level = 'look' | 'change';
export interface Given { /** Role owner, without billing, people's access and deleting the workspace: a business partner. */ partner?: true; things?: Record<string, Level>; inside?: Record<string, string[]>; all?: true; later?: true; about?: string }
export const GIVE = /^(tool|list|view|dash|skill):[\w.-]{1,80}$/;
/** What somebody outside can be given. A view, a dashboard and a skill read the company's own records as staff. */
export const GIVE_OUT = /^(tool|list):[\w.-]{1,80}$/;
/** The company's own records a shared tool may show somebody whose role doesn't open them, when an owner says so. Pay, staff, where people
 *  are and the inbox are other people's business: those follow the role and nothing else. */
const LEND = ['price_book', 'rental_items', 'stock', 'jobs', 'units', 'part_needs', 'price_sheets', 'suppliers', 'purchase_orders', 'quotes', 'rentals', 'customers', 'tickets', 'invoices'];
/** Of those, the only ones with nobody else's business in them. A customer is never lent another customer's quote, job or invoice. */
const LEND_OUT = ['price_book', 'rental_items'];
export const lendable = (ref: string, out = false) => ref.startsWith('core:') && (out ? LEND_OUT : LEND).includes(ref.slice(5));
/** What the team typed into a tool, shown to somebody outside. Without it they see only what they typed themselves. */
export const SAVED = 'saved';
/** What a company shows its customers anyway, so it is ticked when the tool is shared. The rest waits for the owner to tick it. */
export const plainLend = (ref: string) => ref === 'core:price_book' || ref === 'core:rental_items';
/** Set on the env of one read inside the server (builder/routes.ts) and holds the company it is for. A symbol, so no request can carry it. */
export const LENT: unique symbol = Symbol('lent');
const LEVELS: Level[] = ['look', 'change'], MOST = 400, HOLDS = /^(tool|view):[\w.-]{1,80}$/;

export function readGiven(raw: unknown, role = ''): Given {
  let x: any = raw; if (typeof raw === 'string') { try { x = JSON.parse(raw || '{}'); } catch { x = {}; } }
  // Somebody outside never has everything, whatever was saved while they were on the team.
  const out = role === 'customer', ok = out ? GIVE_OUT : GIVE;
  const things = Object.fromEntries(Object.entries(x?.things && typeof x.things === 'object' ? x.things : {}).filter(([k, v]) => ok.test(k) && LEVELS.includes(v as Level)).slice(0, MOST)) as Record<string, Level>;
  const inside = Object.fromEntries(Object.entries(x?.inside && typeof x.inside === 'object' ? x.inside : {}).filter(([k, v]) => HOLDS.test(k) && Array.isArray(v) && (!out || k in things)).slice(0, MOST)
    .map(([k, v]) => [k, [...new Set((v as unknown[]).map(String))].filter(r => /^list:[\w.-]{1,80}$/.test(r) || lendable(r, out) || out && r === SAVED && k.startsWith('tool:')).slice(0, 60)] as const).filter(([, v]) => v.length)) as Record<string, string[]>;
  const about = String(x?.about ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  return { ...(Object.keys(things).length ? { things } : {}), ...(Object.keys(inside).length ? { inside } : {}), ...(x?.all === true && !out ? { all: true as const } : {}), ...(x?.partner === true && role === 'owner' ? { partner: true as const } : {}), ...(x?.later === true ? { later: true as const } : {}), ...(about ? { about } : {}) };
}
export const givenText = (g: Given) => Object.keys(g).length ? JSON.stringify(g) : '';
/** How far this person was let into one thing, by name or with everything. Nothing when only their role decides. */
export const levelOf = (g: Given | undefined, ref: string): Level | undefined => g?.all ? 'change' : g?.things?.[ref];
export const isShown = (g: Given | undefined, ref: string) => !!levelOf(g, ref);
/** Called this where somebody who isn't an owner would otherwise read the address a person signs in with. */
export const NO_NAME = 'No name yet', NO_NAME_INVITED = 'Invited, no name yet';
/** Another owner opens this one. Everything but a dashboard; that only when it was chosen for them, all of them or this one. */
export const ownerOpens = (g: Given | undefined, ref: string) => !ref.startsWith('dash:') || !!g?.partner || isShown(g, ref);
/** May this one tool or view show them this, though they can't open it by themselves? */
export const showsInside = (g: Given | undefined, holder: string, ref: string) => !!g?.inside?.[holder]?.includes(ref);
/** Somebody outside who was given something: without this they are waiting for an owner. */
export const hasThings = (raw: unknown) => Object.keys(readGiven(raw, 'customer').things ?? {}).length > 0;

/** The only addresses under /api/ops that answer somebody outside the company, and each checks what they were given again. */
export const outsiderMay = (method: string, path: string) => path === '/meta' || path === '/shared' && method === 'GET'
  || method === 'GET' && /^\/builder\/tools\/[^/]+(\/(read|feed|records))?$/.test(path)
  || method === 'POST' && /^\/builder\/tools\/[^/]+\/(picture|records|records\/remove)$/.test(path)
  || method === 'GET' && /^\/custom\/given\/[^/]+$/.test(path)
  || method === 'POST' && /^\/custom\/categories\/[^/]+\/records$/.test(path)
  || (method === 'PATCH' || method === 'DELETE') && /^\/custom\/records\/[^/]+$/.test(path);

/** What a partner (an owner without the last word) can't do. Reading is not changing: they see the team and the plan. What they can still do
 *  is run the business: make a tool or a list and say which roles open it, connect a service, change the settings. */
export const ownersOnly = (method: string, path: string) => !['GET', 'HEAD'].includes(method) && /^\/(members|billing|leave|test-accounts|seats\/(?!(?:use|settle|models)$)[^/]+|share|access|ai-key|ai-policy|auditor)(\/|$)/.test(path)
  || method === 'PUT' && /^\/own-ai\/?$/.test(path)
  || /^\/(billing\/(portal|invoices)|leave)(\/|$)/.test(path);
