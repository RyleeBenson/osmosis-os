// The company's menu in the browser. What is on it comes from worker/src/ops/screens.ts (shared with the server): a new
// company starts short and adds from /add; the demo and large-project companies keep the full one. This is the menu only:
// access is still decided by roles and "Areas you use", and a screen off the menu still opens from a link.
import { MENU_FIXED, SCREENS, menuHides, shortMenu, type MenuPrefs } from '../../worker/src/ops/screens';
export { MENU_FIXED, menuHides, shortMenu, type MenuPrefs };
import { onTheRoad, say, vw } from './ops';
/** The side menu's groups, for the owner's order inside each one. */
export const MENU_GROUPS: [string, [string, string][]][] = [
  ['Every day', [['/home', 'Home'], ['/board', 'Board'], ['/jobs', 'Jobs'], ['/fleet', 'Fleet'], ['/people', 'People'], ['/customers', 'Customers'], ['/calendar', 'Calendar'], ['/team', 'Team'], ['/files', 'Files'], ['/alerts', 'Alerts'], ['/pages', 'Pages'], ['/sitemap', 'Site map']]],
  ['On the job', [['/capture', 'Capture'], ['/records', 'Records'], ['/safety', 'Safety'], ['/roads', 'Roads and addresses'], ['/scan', 'Scan parts'], ['/stock', 'Equipment and stock'], ['/calculators', 'Calculators'], ['/agents', 'Team agents'], ['/rentals', 'Rentals']]],
  ['Office', [['/tickets', 'Work orders'], ['/sheets', 'Day sheets'], ['/timesheets', 'Timesheets'], ['/renewals', 'Renewals'], ['/live', 'Live location'], ['/calls', 'Calls and voicemail'], ['/inbox', 'Inbox'], ['/invoices', 'Invoices'], ['/finance', 'Finance'], ['/spend', 'Spend'], ['/scheduled', 'Scheduled reports']]],
  ['Sales', [['/tasks', 'Follow-ups'], ['/quotes', 'Quotes'], ['/ads', 'Ad drafts'], ['/sales/pipeline', 'Pipeline'], ['/sales', 'Market']]],
  ['Bottom of the menu', [['/dash', 'Dashboard'], ['/connections', 'Connections']]],
];
const DEFAULT = MENU_GROUPS.flatMap(g => g[1].map(i => i[0]));
/** Where a screen sits: the owner's order first, then the standard order. */
export const menuRank = (m: MenuPrefs, to: string) => { const i = m?.order?.indexOf(to) ?? -1; if (i >= 0) return i; const d = DEFAULT.indexOf(to); return 1000 + (d < 0 ? 999 : d); };
/** Drop hidden entries and put the rest in the owner's order. Works on anything with a `to`. */
export function arrange<T>(m: MenuPrefs, items: T[], to: (x: T) => string): T[] {
  const uses = !!m?.order?.length;
  return items.filter(x => !menuHides(m, to(x))).map((x, i) => [x, i] as [T, number]).sort((a, b) => uses ? (menuRank(m, to(a[0])) - menuRank(m, to(b[0])) || a[1] - b[1]) : a[1] - b[1]).map(x => x[0]);
}

/** Whether vehicles are part of this company's day. */
export const rides = (settings: any) => !settings?.hub || onTheRoad() && !menuHides(settings.menu, '/fleet');
/** Live location is for work people drive to, or for an owner who put its screen on the menu. */
export const placesPeople = (settings: any) => rides(settings) || !menuHides(settings?.menu, '/live');
export const rulesName = (settings: any) => 'Scheduling rules';

/** The Add page's sections for this person: what their role may open, and for an owner also what a switched-off area holds. */
export function addable(meta: { permissions: string[]; settings: any }, admin: boolean) {
  const s = meta.settings, oil = vw().oil;   // picked oilfield only (2026-12-19)
  return SCREENS.filter(([name]) => name !== 'Oilfield' || oil).map(([name, list]) => [say(name), list.map(x => ({ ...x, label: say(x.label), d: say(x.d) })).filter(x =>
    (!x.perm || meta.permissions.includes(x.perm) || (admin && !!x.area && !!s.areasOff?.includes(x.area)))
    && !(x.to === '/agents' && !s.aiSeats) && !(x.to === '/sales' && (!oil || !admin)))] as const).filter(g => g[1].length);
}
