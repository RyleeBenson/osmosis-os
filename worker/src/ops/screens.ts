import { PRODUCT } from '../brand.ts';
// The screens a company can have on its menu (Rylee, 2026-12-16: a new company starts with a short menu, everything else
// waits under Add, and oilfield tools are for oilfield companies). Pure data and pure functions: the web app (web/src/menu.ts,
// pages/Add.tsx) and the server (menu.ts, routes.ts, wizard.ts) both read this file, so they can't disagree.
//
// settings.menu = { on, hidden, order, moved }
//   on      what was added beyond MENU_CORE. A company without it has the older full menu (the demo, large-project companies).
//   hidden  what an owner took off. It stays off until someone adds it again.
//   order   the owner's order inside each group.
//   moved   screens the one-off tidy took off an existing company's menu (menu.ts tidyMenus), until the owner answers the note.
// This is the menu only. Who may open a screen is decided by roles and by "Areas you use", on the server.

export type MenuPrefs = { on?: string[]; hidden?: string[]; order?: string[]; moved?: string[] } | undefined;
export type Screen = { to: string; label: string; d: string; perm?: string; area?: string };

/** On every new company's menu. */
export const MENU_CORE = ['/home', '/board', '/jobs', '/fleet', '/people', '/customers', '/calendar', '/team', '/files', '/tickets', '/invoices', '/dash'];
/** Never off the menu. */
export const MENU_FIXED = ['/board', '/jobs', '/help', '/settings', '/more', '/add'];

/** The Add page: sections in menu order. Oilfield comes last, so nobody else has to read past it. */
export const SCREENS: [string, Screen[]][] = [
  ['Every day', [
    { to: '/home', label: 'Home', d: 'The business on one page, with your brief', perm: 'home' },
    { to: '/board', label: 'Board', d: 'Who and what is on which job, hour by hour' },
    { to: '/jobs', label: 'Jobs', d: 'Every job: customer, site, date, staff and notes' },
    { to: '/fleet', label: 'Fleet', d: 'Vehicles and machines: status, service dates and inspections' },
    { to: '/people', label: 'People', d: 'Staff, licences, certificates and time off' },
    { to: '/customers', label: 'Customers', d: 'Customers, their sites and contacts' },
    { to: '/calendar', label: 'Calendar', d: 'Jobs, shop days, time off and expiries' },
    { to: '/team', label: 'Team', d: 'Channels and private messages for the whole company' },
    { to: '/files', label: 'Files', d: 'Every file in the company in one place: chats, jobs, records, papers and your own folders', perm: 'files' },
    { to: '/alerts', label: 'Alerts', d: 'Get told when something happens, or at a time you pick', perm: 'alerts' },
    { to: '/pages', label: 'Pages', d: 'Quote requests, bookings and private links for people outside the company', perm: 'pages' },
    { to: '/sitemap', label: 'Site map', d: 'Your sites, locations and vehicles on a satellite map, with gate codes and notes', perm: 'sitemap' },
  ]],
  ['On the job', [
    { to: '/capture', label: 'Capture', d: 'Photograph a work order, receipt or whiteboard; the AI reads it and you check it' },
    { to: '/records', label: 'Records', d: 'Documents, notes and photos of paperwork, searchable' },
    { to: '/safety', label: 'Safety', d: 'Safety checks, trips and check-ins, near misses and incidents', perm: 'safety.write', area: 'safety' },
    { to: '/scan', label: 'Scan parts', d: 'Scan a part as it leaves the shelf and pick the unit or job it went to', perm: 'tickets.write' },
    { to: '/stock', label: 'Equipment and stock', d: 'Tools, trailers and parts with labels you can scan, and what is running low' },
    { to: '/calculators', label: 'Calculators', d: `Describe the math you do by hand and ${PRODUCT} drafts a calculator for it` },
    { to: '/agents', label: 'Team agents', d: 'An AI agent for each team, set up the way the team works' },
    { to: '/rentals', label: 'Rentals', d: 'What is out and due back, prices, and a booking page for customers', perm: 'rentals', area: 'rentals' },
  ]],
  ['Office', [
    { to: '/tickets', label: 'Work orders', d: 'Review, approve and fix work orders from the field', perm: 'tickets.approve' },
    { to: '/sheets', label: 'Day sheets', d: 'Each person’s day: jobs, sites, staff and directions' },
    { to: '/timesheets', label: 'Timesheets', d: 'Approve hours and overtime, then export to payroll', perm: 'time.approve', area: 'time' },
    { to: '/renewals', label: 'Renewals', d: 'Certificates, licences and inspections running out: send the reminder, check the new card', perm: 'renewals' },
    { to: '/live', label: 'Live location', d: 'Where people on shift are, if they turned sharing on', perm: 'live.view', area: 'live' },
    { to: '/calls', label: 'Calls and voicemail', d: 'Missed calls and voicemails, written out, to call back', perm: 'sms', area: 'calls' },
    { to: '/inbox', label: 'Inbox', d: 'Company email sorted by the AI', perm: 'inbox', area: 'inbox' },
    { to: '/invoices', label: 'Invoices', d: 'Approved work orders into invoices, and the price book', perm: 'billing' },
    { to: '/finance', label: 'Finance', d: 'Revenue, profit by vehicle and job, who owes you, the next 90 days', perm: 'finance', area: 'finance' },
    { to: '/spend', label: 'Spend', d: 'Fuel and card charges, supplier invoices and receipts', perm: 'spend', area: 'inbox' },
    { to: '/scheduled', label: 'Scheduled reports', d: 'Daily, weekly and customer reports, written and sent on a schedule', perm: 'reports', area: 'reports' },
    { to: '/dash', label: 'Dashboard', d: 'Your numbers and lists, arranged the way you want them' },
    { to: '/connections', label: 'Connections', d: 'Email, fuel cards, accounting and the other tools you use', perm: 'connect' },
  ]],
  ['Sales', [
    { to: '/tasks', label: 'Follow-ups', d: 'Calls and emails to return, with reminders on your phone', perm: 'tasks', area: 'crm' },
    { to: '/quotes', label: 'Quotes', d: 'Price the work; the customer signs from a link; one press makes the job', perm: 'quotes', area: 'quotes' },
    { to: '/sales/pipeline', label: 'Pipeline', d: 'Who to call, open deals and a weekly report', perm: 'crm', area: 'crm' },
    { to: '/ads', label: 'Ad drafts', d: 'The AI drafts an ad from facts you approved; you publish it', perm: 'ads' },
  ]],
  ['Oilfield', [
    { to: '/roads', label: 'Roads and addresses', d: 'Find an address, and road conditions on today’s routes' },
    { to: '/sales', label: 'Market', d: 'New well licences and spuds, operators and facilities', perm: 'ops.read' },
  ]],
];
const ALL = new Map(SCREENS.flatMap(s => s[1]).map(x => [x.to, x]));
export const screenOf = (to: string) => ALL.get(to);
/** What turning on an area of Ops puts on the menu. */
export const areaScreens = (area: string) => [...ALL.values()].filter(x => x.area === area).map(x => x.to);
/** What a kind of work starts with beyond the core. Oilfield tools go to oilfield companies and nobody else. */
export const INDUSTRY_SCREENS: Record<string, string[]> = { oilfield: ['/roads', '/sitemap', '/calculators'], rentals: ['/rentals', '/stock'], shop: ['/stock'] };

/** Does this company have the short menu? */
export const shortMenu = (m: MenuPrefs) => Array.isArray(m?.on);
export function menuHides(m: MenuPrefs, to: string) {
  if (MENU_FIXED.includes(to)) return false;
  if (m?.hidden?.includes(to)) return true;
  // Only the screens listed above wait under Add. Others (a large-project company's Projects and Roster) have their own switch.
  return shortMenu(m) && ALL.has(to) && !MENU_CORE.includes(to) && !m!.on!.includes(to);
}

const known = (v: unknown) => [...new Set((Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string' && ALL.has(x)))];
/** Put screens on the menu. An older full menu only needs them un-hidden. */
export function menuAdd(m: MenuPrefs, add: unknown): NonNullable<MenuPrefs> {
  const to = known(add), hidden = (m?.hidden ?? []).filter(x => !to.includes(x));
  return { ...m, hidden, order: m?.order ?? [], ...(shortMenu(m) ? { on: [...new Set([...m!.on!, ...to.filter(x => !MENU_CORE.includes(x))])] } : {}) };
}
/** Take screens off. They are remembered as taken off, so a new record there doesn't bring them back. */
export function menuRemove(m: MenuPrefs, off: unknown): NonNullable<MenuPrefs> {
  const to = known(off).filter(x => !MENU_FIXED.includes(x));
  return { ...m, order: m?.order ?? [], hidden: [...new Set([...(m?.hidden ?? []), ...to])], ...(shortMenu(m) ? { on: m!.on!.filter(x => !to.includes(x)) } : {}) };
}
