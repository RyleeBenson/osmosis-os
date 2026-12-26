// /api/ops/*: fleet, people, customers, jobs, the board, availability, import, day sheets.
import { localTime, zoneOf } from '../zones';
import { once } from '../limits';
import { vocab, cap as capWord, type Vocab } from './words';
import { readSite } from '../web';
import { currencyName, currencyOf, sym } from './currency';
import { currencyForZone, currencyState, pickCurrency } from './companycurrency';
import { moneyIs } from './currency-scope';
import { seats, seatSettings, seatForRole, pinSeat, readSeat, tierRow, lowerFrom } from './seats';
import { billing, syncSeats, planBar, lockedCompanies } from './billing';
import { readInvite, INVITE_ROLES } from './invites';
import { realEmail, payments } from './payments';
import { agents } from './agents';
import { leaveRoutes } from './workspace';
import { ads } from './ads';
import { Hono, type Context } from 'hono';
import type { Env, User } from '../env';
import { settleMenu } from './menu';
import { INDUSTRY_SCREENS, MENU_FIXED, areaScreens, menuAdd, menuRemove, screenOf, shortMenu, type MenuPrefs } from './screens';
import { tenantMiddleware, need, demoMembers, can, permissions, DEFAULT_SETTINGS, PROFILE_FIELDS, BRAND_FIELDS, DETAIL_FIELDS, AREAS, INDUSTRIES, type Tenant, isCrew } from './tenant';
import { setup, findPlaces } from './setup';
import { countryName, countryOf, placeOf } from '../country';
import { wizard, setupVocab } from './wizard';
import { projects } from './projects';
import { roster } from './roster';
import { master } from './master';
import { divisions } from './divisions';
import { custom } from './custom';
import { listButtons } from './listbuttons';
import { estimates } from './estimates';
import { purchasing } from './purchasing';
import { controls } from './controls';
import { accounting } from './accounting';
import { paychecks } from './paychecks';
import { dispatch, ticketStates } from './dispatch';
import { audit, auditWrites } from './audit';
import { records, seedSampleRecords } from './records';
import { expiries } from './expiries';
import { renewals } from './renewals';
import { auditor } from './auditor';
import { returns } from './returns';
import { parts } from './parts';
import { vault } from './vault';
import { docs, photos, seedSampleDocs } from './docs';
import { attach, attachmentFile, checkAttachments, saveAttachments } from './attach';
import { putFile } from '../files';
import { sitemap } from './sitemap';
import { teamView } from '../dash';
import { smsRoutes } from './sms';
import { callRoutes } from './calls';
import { phoneRoutes } from './phone';
import { loadout, seedSampleLoadout, clearSampleLoadout } from './loadout';
import { checkBooking, licenceClasses, serviceState, unitStop, qualify, hoursOnDay, addDays, dateOf, type BookingIn, type Cert, type Person, type UnitType } from './rules';
import { logEvent, logEvents, timeline, type Entity, type EventIn } from './timeline';
import { suggest } from './suggest';
import { arrivalsFor } from './arrival';
import { propose } from './propose';
import { checkNeeds, companyTypes, startType } from './unitneeds';
import { remove } from './remove';
import { keepVersion, insertRow } from './versions';
import { loadSample, clearSample, hasSample, ensureUnitTypes, swapStarterTypes, localToday } from './sample';
import { parseCsv, fetchSheet, autoMap, customerRows, headerAt, isKind, type CustomerRow, FIELDS, KNOWN_TICKETS, typeFromText, parseDate, yes, slug } from './importer';
import { readXlsx, toCsv, XLSX_MAX } from '../xlsx';
import { tools, markTool } from './tools';
import { pushToUser } from '../push';
import { crm, mondaySalesReport, seedSampleCrm } from './crm';
import { home } from './home';
import { connect } from '../connectors/routes';
import { mailboxRoutes } from '../connectors/mailbox';
import { outside } from './outside';
import { looks } from './looker';
import { browser } from './livebrowser';
import { ownAi } from './own-ai';
import { aiState, forCompany, isKeyTrouble } from '../company-ai';
import { aiKey } from './ai-key';
import { FREE, roomForPerson } from './free';
import { endGrants } from '../own-ai-end';
import { tests } from './testaccounts';
import { peek } from './peek';
import { tickets, prices, invoices, portalTickets, seedSampleTickets, clearSampleTickets } from './tickets';
import { capture, seedSampleCosts } from './capture';
import { rollDemo } from './demo';
import { alerts } from './alerts';
import { pages } from './pages';
import { calendar } from './calendar';
import { space, comments, seedSampleSpace, clearSampleSpace } from './space';
import { safety, journeys, portalSafety, seedSampleSafety, clearSampleSafety } from './safety';
import { timesheets, seedSampleTime, clearSampleTime } from './timesheets';
import { finance } from './finance';
import { accounts, seedSampleAccounts, clearSampleAccounts, localNow as localNowTz } from './accounts';
import { tidyOnSign } from './quotesign';
import { quotes, portalQuotes, seedSampleQuotes, clearSampleQuotes } from './quotes';
import { live, KEEP_CHOICES } from './live';
import { fieldcap } from './fieldcap';
import { reports, seedSampleReports, clearSampleReports } from './reports';
import { seedSampleFinance, clearSampleFinance } from './finance-sample';
import { itemsFor, needsPretrip, prefill, unitRow, cleanItems, checkedToday } from './pretrip';
import { checkin, fieldStatus, tellDispatch } from './checkin';
import { field, todaysStops, portalReports, seedSampleField, clearSampleField, seedSamplePretrip } from './field';
import { joblog, seedSampleJobLog, clearSampleJobLog } from './joblog';
import { catchup } from './catchup';
import { calc } from './calc';
import { clearSampleLoadChecks } from './loadcheck';   // also adds the load check and suggest routes to /loadout
import { companyDb } from '../db/companies';
import { exportArchive } from './leave';
import { isGuest } from '../guest';
import { builder, builderOn } from './builder/routes';
import { computers } from './computers';
import { crewScope, personFor, timelineFor } from './scope';
import { platformAudit, emailKey } from '../platform-audit';
import { clientIp } from '../clientip';
import { DOWN_STATUS, UNIT_STATUSES, STATUS_WORDS, REPAIR_ROUTES, ROUTE_WORDS, moveUnit, decideRepair, openRepair, clearingInspection, downSince, unitHistory, type RepairRoute } from './units';
import { sendEmail, shell, esc } from '../email';
import { rentals, portalRentals, rentalsOnDay, seedSampleRentals, clearSampleRentals } from './rentals';
import { typed, words } from '../asktext';
import { listen } from './listen';
import { uploads } from './uploads';
import { readTax, sameTax, taxLabel, type CompanyTax } from './tax';
import { companyTax, fillDrafts } from './companytax';
import { AGENT, PRODUCT } from '../brand.ts';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const ops = new Hono<Ctx>();
ops.use('*', tenantMiddleware as any);
// Every change is written to the audit log after it runs, including the ones refused below.
ops.use('*', auditWrites as any);
// Customers (or an owner viewing as one) only ever reach the portal and the company meta.
ops.use('*', async (c, next) => {
  const t = c.get('tenant');
  const path = c.req.path.replace(/^\/api\/ops/, '');
  if (t.role === 'customer' && !(path === '/meta' || path === '/ai-policy/me' || path.startsWith('/portal'))) return c.json({ error: 'Not available in the customer portal.' }, 403);
  // The job list is open to staff for reading: the route gives them the jobs they are booked on and no others.
  if (isCrew(t.role) && !(path === '/jobs' && c.req.method === 'GET') && /^\/(customers|import|admin|members|people$|jobs$|crm|connect|home|test-accounts|finance|fieldcap|reports|accounts|quotes)/.test(path)) return c.json({ error: 'Not available for field staff.' }, 403);
  if (path.startsWith('/portal') && t.role !== 'customer') return c.json({ error: 'The portal is for customers. Owners can preview it with View as → Customer.' }, 403);
  await next();
});
// Teams read only their own jobs, reports, photos and timelines (scope.ts).
ops.use('*', crewScope as any);
ops.route('/setup', setup);
ops.route('/wizard', wizard);
ops.route('/tools', tools);
ops.route('/outside', outside);
ops.route('/looks', looks);
ops.route('/browser', browser);
ops.route('/own-ai', ownAi);
ops.route('/ai-key', aiKey);
ops.route('/', remove);
ops.route('/audit', audit);
ops.route('/records', records);
ops.route('/expiries', expiries);
ops.route('/renewals', renewals);
ops.route('/auditor', auditor);
ops.route('/returns', returns);
ops.route('/parts', parts);
ops.route('/ads', ads);
// A recording for Ask follows the same switch as Ask itself (Settings, AI access).
ops.use('/listen', async (c, next) => { if (!(await effectivePolicy(T(c), (c.get('user') as User).id)).enabled) return c.json({ error: `Your administrator has turned ${AGENT} off for your account. Ask them if you need it.` }, 403); await next(); });
ops.route('/listen', listen);
ops.route('/uploads', uploads);
ops.route('/seats', seats);
ops.route('/agents', agents);
ops.route('/custom', custom);
ops.route('/list-buttons', listButtons);
ops.route('/docs', docs);
ops.route('/files', vault);
ops.route('/photos', photos);
ops.route('/attach', attach);
ops.route('/sitemap', sitemap);
ops.route('/team-view', teamView);
ops.route('/crm', crm);
ops.route('/home', home);
ops.route('/connect/mailboxes', mailboxRoutes);
ops.route('/connect', connect);
ops.route('/test-accounts', tests);
ops.route('/peek', peek);
ops.route('/tickets', tickets);
ops.route('/projects', projects);
ops.route('/roster', roster);
ops.route('/master', master);
ops.route('/divisions', divisions);
ops.route('/estimates', estimates);
ops.route('/purchasing', purchasing);
ops.route('/controls', controls);
ops.route('/accounting', accounting);
ops.route('/paychecks', paychecks);
ops.route('/dispatch', dispatch);
ops.route('/prices', prices);
ops.route('/invoices', invoices);
ops.route('/payments', payments);
ops.route('/billing', billing);
ops.route('/leave', leaveRoutes);
ops.route('/portal/tickets', portalTickets);
ops.route('/capture', capture);
ops.route('/calendar', calendar);
ops.route('/portal/calendar', calendar);
ops.route('/space', space);
ops.route('/comments', comments);
ops.route('/portal/comments', comments);
ops.route('/safety', safety);
ops.route('/journeys', journeys);
ops.route('/portal/safety', portalSafety);
ops.route('/timesheets', timesheets);
ops.route('/finance', finance);
ops.route('/accounts', accounts);
ops.route('/quotes', quotes);
ops.route('/portal/quotes', portalQuotes);
ops.route('/fieldcap', fieldcap);
ops.route('/reports', reports);
ops.route('/alerts', alerts);
ops.route('/pages', pages);
ops.route('/field/checkin', checkin);
ops.route('/field', field);
ops.route('/joblog', joblog);
ops.route('/catchup', catchup);
ops.route('/calculators', calc);
ops.route('/live', live);
ops.route('/sms', smsRoutes);
ops.route('/calls', callRoutes);
ops.route('/phone', phoneRoutes);
ops.route('/builder', builder);
ops.route('/computers', computers);
ops.route('/rentals', rentals);
ops.route('/portal/rentals', portalRentals);
ops.route('/loadout', loadout);
ops.route('/portal/reports', portalReports);
ops.onError((e, c) => {
  const status = (e as any).status ?? 400;
  // Database failures are the server's problem, not the person's: a 5xx (so a retry key is freed), the details in the
  // log, and a plain sentence on screen instead of SQL.
  if ((e as any).db || (status >= 500 && !isKeyTrouble(e))) {   // a full or failing AI account is said as it is (company-ai.ts)
    console.error(`ops ${c.req.method} ${c.req.path} failed (${status}): ${e.message}`);
    if ((e as any).db) return c.json({ error: status === 503 ? 'Lost the connection to the database partway. Refresh and check before trying again.' : 'Something went wrong saving that. Refresh and check before trying again.' }, status);
  }
  return c.json({ error: e.message, ...((e as any).building ? { building: true } : {}) }, status as any);   // building: the free days' custom building is used (builder/overage.ts)
});

const T = (c: Context<Ctx>) => c.get('tenant');
const id = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
const nowIso = () => new Date().toISOString();
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A vehicle drives itself; a light tower or trailer is equipment. The company's own unit types decide. */
const kindOf = (types: any[], type: string) => Number(types.find(x => x.code === type)?.powered ?? 1) ? 'truck' : 'equipment';
const str = typed;
const numOrNull = (v: unknown) => v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v);
const hm = (iso: string) => iso.slice(11, 16);

// ---------------- meta ----------------
/** Settings as the browser sees them: no logo bytes (served from /setup/logo), no customer nicknames for customers. */
function publicSettings(t: Tenant, user: User) {
  const { logo, aiSeats, ...s } = t.settings as any;
  // Screens only need to know AI seats are on; the limits and who set them come from /seats.
  const out = { ...s, hasLogo: !!logo, ...(seatSettings({ aiSeats }).on && t.role !== 'customer' && !isGuest(user) ? { aiSeats: true } : {}) };
  if (t.role === 'customer' && s.profile) out.profile = { ...s.profile, customers: '' };
  if (t.role === 'customer') delete out.brand;
  return out;
}
ops.get('/meta', async c => {
  const t = T(c);
  // The standard unit types are a starting point, given once. After that the list is the company's own, so a type an
  // owner removes stays removed.
  if (!(t.settings as any).typesSeeded) {
    // A company that hasn't said what it does yet gets the general set (pickup, van, car, trailer).
    await ensureUnitTypes(t.db, (t.settings as any).industry ?? 'general', licenceClasses(t.settings, t.company.timezone));
    const row = await c.env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first<any>();
    let cur: any = {}; try { cur = JSON.parse(row?.settings || '{}'); } catch { /* start fresh */ }
    await c.env.DB.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify({ ...cur, typesSeeded: true }), t.company.id).run();
  }
  const [yards, types, sample, counts] = await Promise.all([
    t.db.prepare('SELECT * FROM yards ORDER BY name').all<any>().then(r => r.results),
    t.db.prepare('SELECT * FROM unit_types ORDER BY sort, label').all<any>().then(r => r.results),
    hasSample(t.db),
    t.db.prepare(`SELECT (SELECT COUNT(*) FROM units WHERE status<>'retired') units, (SELECT COUNT(*) FROM people WHERE status<>'inactive') people, (SELECT COUNT(*) FROM customers) customers, (SELECT COUNT(*) FROM jobs) jobs`).first<any>(),
  ]);
  if (t.role !== 'customer' && !isGuest(c.get('user'))) await settleMenu(c.env, t, sample);
  // Another company added this person, who already has a workspace: ask before joining (signup.ts, /join).
  const me = c.get('user') as User, invites = isGuest(me) ? [] : (await c.env.DB.prepare(`SELECT i.company_id id, co.name, i.role, i.invited_by FROM company_invites i JOIN companies co ON co.id=i.company_id WHERE i.email=? AND i.company_id<>?`).bind(me.email.toLowerCase(), t.company.id).all<any>()).results;
  return c.json({ ...(invites.length ? { invites } : {}), ...(t.role === 'owner' && !t.viewing && !isGuest(me) ? { plan: await planBar(c.env, t.company.id) } : {}), ...(t.role === 'owner' && !t.viewing && !isGuest(c.get('user')) && builderOn(c.env, t) ? { builder: true } : {}), ...(t.role !== 'customer' ? { ai: await aiState(c.env, t.company.id).then(a => ({ mode: a.mode, problem: a.problem, ...(a.free ? { free: FREE } : {}) })) } : {}), workspaces: (c as any).get('workspaces') ?? [], viewing: t.viewing, personId: t.personId, customerId: t.customerId, company: { ...t.company, ...placeOf(t.company.timezone) }, role: t.role, permissions: permissions(t.role, t.settings), settings: publicSettings(t, c.get('user')), tax: await companyTax(t), currency: currencyOf(t.settings), today: localToday(t.company.timezone), yards, types, sample, counts });
});

// ---------------- the board (one day) ----------------
const JOB_DONE = ['complete', 'ticketed', 'invoiced', 'cancelled'];
/** Unfinished job bookings on a unit from today through the next week: what a vehicle going down puts at risk. */
export async function bookingsAtRisk(db: D1Database, unitId: string, today: string) {
  return (await db.prepare(`SELECT b.id, b.start_at, b.end_at, j.id job_id, j.number, c.name customer FROM bookings b JOIN jobs j ON j.id=b.job_id LEFT JOIN customers c ON c.id=j.customer_id
    WHERE b.unit_id=? AND b.kind='job' AND b.end_at > ? AND b.start_at < ? AND j.status NOT IN ('complete','ticketed','invoiced','cancelled') ORDER BY b.start_at`).bind(unitId, today + 'T00:00', addDays(today, 7) + 'T00:00').all<any>()).results;
}
const riskWhen = (iso: string, today: string) => `${dateOf(iso) === today ? 'today' : dateOf(iso) === addDays(today, 1) ? 'tomorrow' : dateOf(iso).slice(5)} ${hm(iso)}`;
const riskLine = (rows: any[], today: string) => rows.length ? `Needs a replacement vehicle: ${rows.slice(0, 4).map(r => `${r.number} (${r.customer}) ${riskWhen(r.start_at, today)}`).join('; ')}${rows.length > 4 ? `; and ${rows.length - 4} more` : ''}.` : '';
/** Short form, today's jobs by number first: "J-24202 needs a vehicle today, 7 more this week". */
const riskTitle = (rows: any[], today: string) => {
  const now = rows.filter(r => dateOf(r.start_at) <= today), later = rows.length - now.length;
  if (!now.length) return rows.length === 1 ? `${rows[0].number} needs a vehicle ${riskWhen(rows[0].start_at, today).split(' ')[0]}` : `${rows.length} jobs this week need a vehicle`;
  return `${now.map(r => r.number).join(', ')} ${now.length === 1 ? 'needs' : 'need'} a vehicle today${later ? `, ${later} more this week` : ''}`;
};

ops.get('/board', async c => {
  const t = T(c); const db = t.db;
  const date = c.req.query('date') || localToday(t.company.timezone);
  if (!DAY.test(date)) throw new Error('Bad date');
  const next = addDays(date, 1);
  const [units, types, yards, people, certs, off, bookings, crew, jobs, rentalsToday] = await Promise.all([
    db.prepare(`SELECT u.*, y.name yard FROM units u LEFT JOIN yards y ON y.id=u.yard_id WHERE u.status<>'retired'`).all<any>().then(r => r.results),
    db.prepare('SELECT * FROM unit_types ORDER BY sort').all<UnitType & { sort: number }>().then(r => r.results),
    db.prepare('SELECT * FROM yards ORDER BY name').all<any>().then(r => r.results),
    db.prepare(`SELECT p.*, y.name yard FROM people p LEFT JOIN yards y ON y.id=p.yard_id WHERE p.status<>'inactive' ORDER BY p.name`).all<Person & any>().then(r => r.results),
    db.prepare('SELECT person_id,name,expires FROM certifications').all<Cert>().then(r => r.results),
    db.prepare('SELECT * FROM time_off WHERE start_date<=? AND end_date>=?').bind(date, date).all<any>().then(r => r.results),
    db.prepare(`SELECT b.*, j.number, j.title, j.status job_status, j.priority, c.name customer, s.lsd, s.name site_name, s.lat, s.lon, CASE WHEN j.site_id IS NULL AND s.id IS NOT NULL THEN 1 ELSE 0 END site_from_customer FROM bookings b LEFT JOIN jobs j ON j.id=b.job_id LEFT JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=COALESCE(j.site_id, (SELECT MIN(x.id) FROM sites x WHERE x.customer_id=j.customer_id AND x.lat IS NOT NULL HAVING COUNT(*)=1)) WHERE b.start_at < ? AND b.end_at > ? ORDER BY b.start_at`).bind(next + 'T00:00', date + 'T00:00').all<any>().then(r => r.results),
    db.prepare(`SELECT cr.*, p.name FROM crew cr JOIN people p ON p.id=cr.person_id JOIN bookings b ON b.id=cr.booking_id WHERE b.start_at < ? AND b.end_at > ?`).bind(next + 'T00:00', date + 'T00:00').all<any>().then(r => r.results),
    db.prepare(`SELECT j.*, c.name customer, s.lsd, s.name site_name, s.lat, s.lon, CASE WHEN j.site_id IS NULL AND s.id IS NOT NULL THEN 1 ELSE 0 END site_from_customer FROM jobs j JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=COALESCE(j.site_id, (SELECT MIN(x.id) FROM sites x WHERE x.customer_id=j.customer_id AND x.lat IS NOT NULL HAVING COUNT(*)=1))
      WHERE (j.req_date=? OR j.id IN (SELECT job_id FROM bookings WHERE start_at < ? AND end_at > ? AND job_id IS NOT NULL)) AND j.status<>'cancelled' ORDER BY j.priority='urgent' DESC, j.req_start`).bind(date, next + 'T00:00', date + 'T00:00').all<any>().then(r => r.results),
    can(t.role, 'rentals') ? rentalsOnDay(db, date) : Promise.resolve([]),
  ]);
  const unitType = new Map(units.map(u => [u.id, u.type]));
  const typeSort = new Map(types.map(x => [x.code, x.sort]));
  // A job booked on a vehicle that has since gone down (failed pre-trip, out of service, into the shop) needs a replacement.
  const downUnit = new Map(units.filter(u => DOWN_STATUS.includes(u.status)).map(u => [u.id, u]));
  const needsUnit = (b: any) => { const u = b.kind === 'job' && !JOB_DONE.includes(b.job_status ?? '') ? downUnit.get(b.unit_id) : null; return u ? { unit_no: u.unit_no as string, status: u.status as string, reason: (u.status_note || '') as string } : null; };
  const outBookings = bookings.map(b => ({ ...b, needs_unit: needsUnit(b), crew: crew.filter(x => x.booking_id === b.id).map(x => ({ person_id: x.person_id, name: x.name, role: x.role })) }));
  const outJobs = jobs.map(j => {
    const needs: { type: string; qty: number }[] = JSON.parse(j.needs || '[]');
    const mine = bookings.filter(b => b.job_id === j.id);
    const fill = needs.map(n => ({ ...n, booked: mine.filter(b => unitType.get(b.unit_id) === n.type).length }));
    const missingCrew = mine.filter(b => { const ty = types.find(x => x.code === unitType.get(b.unit_id)); return ty?.powered && !crew.some(x => x.booking_id === b.id && x.role === 'operator'); }).length;
    const down = mine.map(b => ({ b, u: needsUnit({ ...b, job_status: j.status }) })).filter(x => x.u).map(x => ({ booking_id: x.b.id as string, start_at: x.b.start_at as string, end_at: x.b.end_at as string, ...x.u! }));
    return { ...j, needs: fill, open: fill.reduce((n, f) => n + Math.max(0, f.qty - f.booked), 0), missingCrew, down };
  });
  const outUnits = units.map(u => {
    const blocks: string[] = [];
    if (u.status === 'in_shop') blocks.push('In shop');
    if (u.status === 'out_of_service') blocks.push('Out of service');
    const sv = serviceState(u, date);
    if (sv.blocked) blocks.push(`Service: ${sv.blocked}`);
    if (u.cvip_expiry && u.cvip_expiry < date) blocks.push('inspection expired');
    if (u.reg_expiry && u.reg_expiry < date) blocks.push('Registration expired');
    const warns: string[] = [];
    if (sv.warn) warns.push(`Service: ${sv.warn}`);
    if (u.cvip_expiry && u.cvip_expiry >= date && u.cvip_expiry <= addDays(date, t.settings.expiryWarnDays)) warns.push(`inspection ${u.cvip_expiry}`);
    return { id: u.id, unit_no: u.unit_no, type: u.type, unit_kind: kindOf(types, u.type), yard_id: u.yard_id, yard: u.yard, make: u.make, model: u.model, status: u.status, status_note: u.status_note, sample: u.sample, blocks, warns, hours: bookings.filter(b => b.unit_id === u.id && b.kind === 'job').reduce((n, b) => n + hoursOnDay(b.start_at, b.end_at, date), 0) };
  }).sort((a, b) => (typeSort.get(a.type) ?? 99) - (typeSort.get(b.type) ?? 99) || a.unit_no.localeCompare(b.unit_no, 'en', { numeric: true }));
  // A helper rides on any unit, so they need the certificates every powered unit type asks for (the company's own rules,
  // not a fixed oilfield list).
  const ticketLists = types.filter(x => x.powered).map(x => { try { return JSON.parse(x.tickets || '[]') as string[]; } catch { return []; } });
  const swamperTickets = JSON.stringify(ticketLists.length ? ticketLists.reduce((a, l) => a.filter(x => l.includes(x))) : []);
  const outPeople = people.map(p => {
    const mine = crew.filter(x => x.person_id === p.id).map(x => bookings.find(b => b.id === x.booking_id)!).filter(Boolean);
    const quals: Record<string, { ok: boolean; blocks: string[]; warns: string[] }> = {};
    for (const ty of types) if (ty.powered) quals[ty.code] = qualify(p, certs, ty, 'operator', date, t.settings.expiryWarnDays);
    const anyType = types.find(x => x.powered && x.code === 'pickup') ?? types[0];
    const swamper = anyType ? qualify(p, certs, { ...anyType, tickets: swamperTickets }, 'swamper', date, t.settings.expiryWarnDays) : { ok: true, blocks: [], warns: [] };
    return { id: p.id, name: p.name, position: p.position, yard_id: p.yard_id, yard: p.yard, phone: p.phone, licence_class: p.licence_class, air_brake: p.air_brake, status: p.status, sample: p.sample,
      off: off.find(o => o.person_id === p.id) ?? null, hours: mine.reduce((n, b) => n + hoursOnDay(b.start_at, b.end_at, date), 0), bookings: mine.map(b => b.id), quals, swamper };
  });
  const tstate = await ticketStates(t, outJobs.map(j => j.id), localNowTz(t.company.timezone));
  const jobsOut = outJobs.map(j => ({ ...j, ticket_state: tstate.get(j.id) ?? null }));
  if (isCrew(t.role)) {
    // Teams see the vehicles and who's working, but only their own bookings and jobs, and no one else's phone or licence
    // (scope.ts).
    const myB = new Set(crew.filter(x => x.person_id === t.personId).map(x => x.booking_id));
    const myJ = new Set(bookings.filter(b => myB.has(b.id)).map(b => b.job_id).filter(Boolean));
    // Hours count only the bookings shown, so no vehicle or crewmate shows hours with no bar behind them.
    const shownHours = (ids: (b: any) => boolean) => bookings.filter(b => myB.has(b.id) && b.kind === 'job' && ids(b)).reduce((n, b) => n + hoursOnDay(b.start_at, b.end_at, date), 0);
    return c.json({ date, today: localToday(t.company.timezone), settings: t.settings, yards, types, units: outUnits.map(u => ({ ...u, hours: shownHours(b => b.unit_id === u.id) })), crewView: true,
      people: outPeople.map(p => p.id === t.personId ? p : { ...personFor(t, p), off: p.off ? { start_date: p.off.start_date, end_date: p.off.end_date } : null, bookings: p.bookings.filter((b: string) => myB.has(b)), hours: shownHours(b => crew.some(x => x.booking_id === b.id && x.person_id === p.id)) }),
      bookings: outBookings.filter(b => myB.has(b.id)), jobs: jobsOut.filter(j => myJ.has(j.id)), rentals: rentalsToday });
  }
  return c.json({ date, today: localToday(t.company.timezone), settings: t.settings, yards, types, units: outUnits, people: outPeople, bookings: outBookings, jobs: jobsOut, rentals: rentalsToday });
});

// ---------------- availability (a week at a glance) ----------------
ops.get('/availability', async c => {
  const t = T(c); const db = t.db;
  const from = c.req.query('from') || localToday(t.company.timezone);
  const days = Math.min(62, Math.max(1, Number(c.req.query('days') ?? 7)));
  if (!DAY.test(from)) throw new Error('Bad date');
  const to = addDays(from, days);
  const dates = Array.from({ length: days }, (_, i) => addDays(from, i));
  const [units, types, bookings, jobs, off, people] = await Promise.all([
    db.prepare(`SELECT u.*, y.name yard FROM units u LEFT JOIN yards y ON y.id=u.yard_id WHERE u.status<>'retired'`).all<any>().then(r => r.results),
    db.prepare('SELECT * FROM unit_types ORDER BY sort').all<any>().then(r => r.results),
    db.prepare(`SELECT b.id,b.unit_id,b.kind,b.start_at,b.end_at,b.note,j.number,j.title,c.name customer FROM bookings b LEFT JOIN jobs j ON j.id=b.job_id LEFT JOIN customers c ON c.id=j.customer_id WHERE b.start_at < ? AND b.end_at > ?`).bind(to + 'T00:00', from + 'T00:00').all<any>().then(r => r.results),
    db.prepare(`SELECT id,req_date,needs,status FROM jobs WHERE req_date>=? AND req_date<? AND status NOT IN ('cancelled')`).bind(from, to).all<any>().then(r => r.results),
    db.prepare('SELECT * FROM time_off WHERE start_date<? AND end_date>=?').bind(to, from).all<any>().then(r => r.results),
    db.prepare(`SELECT COUNT(*) n FROM people WHERE status='active'`).first<{ n: number }>(),
  ]);
  const ws = t.settings.dayStart, we = t.settings.dayEnd, workday = we - ws;
  const typeSort = new Map(types.map((x: any) => [x.code, x.sort]));
  const unitsOut = units.map(u => ({
    id: u.id, unit_no: u.unit_no, type: u.type, unit_kind: kindOf(types, u.type), yard: u.yard, yard_id: u.yard_id, make: u.make, model: u.model, status: u.status, status_note: u.status_note, sample: u.sample, service_due_date: u.service_due_date, cvip_expiry: u.cvip_expiry,
    days: dates.map(d => {
      const mine = bookings.filter(b => b.unit_id === u.id && b.start_at < addDays(d, 1) + 'T00:00' && b.end_at > d + 'T00:00');
      const segs = mine.map(b => {
        const s = Math.max(0, (Date.parse(b.start_at + ':00Z') - Date.parse(d + 'T00:00:00Z')) / 3600_000);
        const e = Math.min(24, (Date.parse(b.end_at + ':00Z') - Date.parse(d + 'T00:00:00Z')) / 3600_000);
        return { id: b.id, kind: b.kind, s, e, label: b.kind === 'job' ? `${b.number} · ${b.customer}` : b.note || b.kind, job: b.number ?? null };
      });
      const inWork = segs.reduce((n, g) => n + Math.max(0, Math.min(g.e, we) - Math.max(g.s, ws)), 0);
      let state: string = inWork === 0 ? 'free' : inWork >= Math.min(8, workday * 0.6) ? 'full' : 'partial';
      let reason = '';
      if (segs.some(g => g.kind === 'maintenance')) { state = 'shop'; reason = segs.find(g => g.kind === 'maintenance')!.label; }
      const sv = serviceState(u, d);
      if (sv.blocked && state !== 'shop') { state = 'service'; reason = `Service: ${sv.blocked}`; }
      if (u.cvip_expiry && u.cvip_expiry < d) { state = 'blocked'; reason = 'inspection expired'; }
      if (u.reg_expiry && u.reg_expiry < d) { state = 'blocked'; reason = 'Registration expired'; }
      if (u.status === 'in_shop' && state !== 'shop') { state = 'shop'; reason = u.status_note || 'In shop'; }
      if (u.status === 'out_of_service') { state = 'oos'; reason = u.status_note || 'Out of service'; }
      return { date: d, state, reason, booked: +inWork.toFixed(1), segs };
    }),
  })).sort((a, b) => (typeSort.get(a.type) ?? 99) - (typeSort.get(b.type) ?? 99) || a.unit_no.localeCompare(b.unit_no, 'en', { numeric: true }));
  const powered = new Set(types.filter((x: any) => x.powered).map((x: any) => x.code));
  const summary = dates.map((d, i) => {
    const us = unitsOut.filter(u => powered.has(u.type));
    const needed = jobs.filter(j => j.req_date === d).reduce((n, j) => n + JSON.parse(j.needs || '[]').reduce((m: number, x: any) => m + x.qty, 0), 0);
    const bookedUnits = new Set(bookings.filter(b => b.kind === 'job' && b.start_at < addDays(d, 1) + 'T00:00' && b.end_at > d + 'T00:00').map(b => b.unit_id));
    return { date: d, free: us.filter(u => u.days[i].state === 'free').length, partial: us.filter(u => u.days[i].state === 'partial').length, full: us.filter(u => u.days[i].state === 'full').length,
      down: us.filter(u => ['shop', 'service', 'oos', 'blocked'].includes(u.days[i].state)).length, total: us.length, jobs: jobs.filter(j => j.req_date === d).length, unitsNeeded: needed, unitsBooked: bookedUnits.size,
      peopleOff: off.filter(o => o.start_date <= d && o.end_date >= d).length, people: people?.n ?? 0 };
  });
  return c.json({ from, days, dates, workday: { start: ws, end: we }, types, units: unitsOut, summary });
});

// ---------------- booking ----------------
ops.post('/check', async c => {
  const t = T(c);
  const b = await c.req.json<BookingIn>();
  return c.json({ conflicts: await checkBooking(t.db, t.settings, b) });
});

async function bookingSummary(db: D1Database, bookingId: string) {
  return db.prepare(`SELECT b.*, u.unit_no, j.number, j.title, j.customer_id, c.name customer FROM bookings b JOIN units u ON u.id=b.unit_id LEFT JOIN jobs j ON j.id=b.job_id LEFT JOIN customers c ON c.id=j.customer_id WHERE b.id=?`).bind(bookingId).first<any>();
}
async function names(db: D1Database, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const r = (await db.prepare(`SELECT id,name FROM people WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<any>()).results;
  return new Map(r.map(x => [x.id, x.name]));
}
// Put back a removed booking or an older version of one, staff included (owner, office). Booking rules are checked
// again: a restore that would double-book a vehicle or a person is refused. The booking as it is now is kept first.
export async function restoreBookingVersion(t: Tenant, v: any) {
  const d = v.data; const crew = (Array.isArray(v.extra?.crew) ? v.extra.crew : []).map((x: any) => ({ person_id: x.person_id, role: x.role || 'operator' }));
  const cur = await bookingSummary(t.db, v.row_id);
  if (v.action === 'remove' ? !!cur : !cur) throw Object.assign(new Error(v.action === 'remove' ? 'That booking is already back.' : 'That booking was removed since. Restore it from Removed records in Settings first.'), { status: 400 });
  if (cur?.kind === 'rental' || d.kind === 'rental') throw Object.assign(new Error('Rental holds change on the Rentals page.'), { status: 400 });
  const next = { booking_id: v.row_id, unit_id: d.unit_id, job_id: d.job_id, kind: d.kind, start_at: d.start_at, end_at: d.end_at, crew };
  const conflicts = await checkBooking(t.db, t.settings, next);
  const block = conflicts.filter(x => x.level === 'block');
  if (block.length) throw Object.assign(new Error(`Can’t put it back: ${block.map(x => x.msg).join(' ')}`), { status: 409 });
  if (v.action === 'remove') await insertRow(t.db, 'bookings', d);
  else {
    const oldCrew = (await t.db.prepare('SELECT person_id, role FROM crew WHERE booking_id=?').bind(v.row_id).all<any>()).results;
    await keepVersion(t.db, 'bookings', v.row_id, 'edit', t.actor, 'Before restoring an older version', { crew: oldCrew });
    await t.db.prepare('UPDATE bookings SET unit_id=?, start_at=?, end_at=?, note=? WHERE id=?').bind(d.unit_id, d.start_at, d.end_at, d.note ?? '', v.row_id).run();
  }
  await t.db.batch([t.db.prepare('DELETE FROM crew WHERE booking_id=?').bind(v.row_id), ...crew.map((x: any) => t.db.prepare('INSERT INTO crew (booking_id,person_id,role) VALUES (?,?,?)').bind(v.row_id, x.person_id, x.role))]);
  await refreshJobStatus(t.db, d.job_id);
  const s = await bookingSummary(t.db, v.row_id);
  return { name: `${s?.unit_no ?? 'Vehicle'}${s?.number ? ` on ${s.number}` : ''}`, warnings: conflicts.filter(x => x.level !== 'block').map(x => x.msg) };
}

async function refreshJobStatus(db: D1Database, jobId: string | null | undefined) {
  if (!jobId) return;
  const j = await db.prepare('SELECT status FROM jobs WHERE id=?').bind(jobId).first<any>();
  if (!j) return;
  const n = (await db.prepare('SELECT COUNT(*) n FROM bookings WHERE job_id=?').bind(jobId).first<{ n: number }>())!.n;
  if (n > 0 && j.status === 'requested') await db.prepare(`UPDATE jobs SET status='scheduled', updated_at=? WHERE id=?`).bind(nowIso(), jobId).run();
  if (n === 0 && j.status === 'scheduled') await db.prepare(`UPDATE jobs SET status='requested', updated_at=? WHERE id=?`).bind(nowIso(), jobId).run();
}

ops.post('/bookings', async c => {
  const t = need(c, 'book');
  const b = await c.req.json<BookingIn & { note?: string }>();
  const kind = ['job', 'maintenance', 'reserved'].includes(b.kind ?? 'job') ? (b.kind ?? 'job') : 'job';
  const crew = (b.crew ?? []).filter((x, i, a) => x.person_id && a.findIndex(y => y.person_id === x.person_id) === i).map(x => ({ person_id: x.person_id, role: ['operator', 'swamper', 'supervisor'].includes(x.role) ? x.role : 'swamper' }));
  const conflicts = await checkBooking(t.db, t.settings, { ...b, kind, crew });
  if (conflicts.some(x => x.level === 'block')) return c.json({ error: 'Conflicts', conflicts }, 409);
  const bid = id('bk');
  await t.db.batch([
    t.db.prepare('INSERT INTO bookings (id,unit_id,job_id,kind,start_at,end_at,note,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(bid, b.unit_id, kind === 'job' ? b.job_id ?? null : null, kind, b.start_at, b.end_at, words(b.note), t.actor, nowIso()),
    ...crew.map(x => t.db.prepare('INSERT INTO crew (booking_id,person_id,role) VALUES (?,?,?)').bind(bid, x.person_id, x.role)),
  ]);
  await refreshJobStatus(t.db, b.job_id);
  const s = await bookingSummary(t.db, bid);
  const nm = await names(t.db, crew.map(x => x.person_id));
  const who = crew.map(x => `${nm.get(x.person_id)}${x.role !== 'operator' ? ` (${x.role})` : ''}`).join(', ');
  await logEvent(t.db, {
    kind: kind === 'job' ? 'booked' : 'maintenance', actor: t.actor,
    title: kind === 'job' ? `${s.unit_no} booked on ${s.number ?? 'a job'}${who ? ` with ${who}` : ''}` : `${s.unit_no} ${kind === 'maintenance' ? 'booked into the shop' : 'reserved'}${b.note ? `: ${b.note}` : ''}`,
    body: `${b.start_at.replace('T', ' ')} → ${dateOf(b.end_at) === dateOf(b.start_at) ? hm(b.end_at) : b.end_at.replace('T', ' ')}${s.customer ? ` · ${s.customer}` : ''}${conflicts.length ? `\nWarnings accepted: ${conflicts.map(x => x.msg).join(' ')}` : ''}`,
    links: [['unit', b.unit_id], ['job', s.job_id], ['customer', s.customer_id], ...crew.map(x => ['person', x.person_id] as [Entity, string])],
  });
  return c.json({ id: bid, conflicts });
});

ops.patch('/bookings/:id', async c => {
  const t = need(c, 'book');
  const cur = await bookingSummary(t.db, c.req.param('id'));
  if (!cur) throw new Error('Booking not found');
  if (cur.kind === 'rental') throw Object.assign(new Error('This unit is held by a confirmed rental. Change or cancel it on the Rentals page.'), { status: 400 });
  const b = await c.req.json<Partial<BookingIn> & { note?: string }>();
  const oldCrew = (await t.db.prepare('SELECT person_id, role FROM crew WHERE booking_id=?').bind(cur.id).all<any>()).results;
  const next = { booking_id: cur.id, unit_id: b.unit_id ?? cur.unit_id, job_id: cur.job_id, kind: cur.kind, start_at: b.start_at ?? cur.start_at, end_at: b.end_at ?? cur.end_at, crew: b.crew ?? oldCrew };
  const conflicts = await checkBooking(t.db, t.settings, next);
  if (conflicts.some(x => x.level === 'block')) return c.json({ error: 'Conflicts', conflicts }, 409);
  await keepVersion(t.db, 'bookings', cur.id, 'edit', t.actor, '', { crew: oldCrew });
  await t.db.batch([
    t.db.prepare('UPDATE bookings SET unit_id=?, start_at=?, end_at=?, note=? WHERE id=?').bind(next.unit_id, next.start_at, next.end_at, b.note != null ? words(b.note) : cur.note, cur.id),
    t.db.prepare('DELETE FROM crew WHERE booking_id=?').bind(cur.id),
    ...next.crew.map(x => t.db.prepare('INSERT INTO crew (booking_id,person_id,role) VALUES (?,?,?)').bind(cur.id, x.person_id, x.role)),
  ]);
  const s = await bookingSummary(t.db, cur.id);
  const nm = await names(t.db, [...new Set([...oldCrew, ...next.crew].map(x => x.person_id))]);
  const changes: string[] = [];
  if (next.unit_id !== cur.unit_id) changes.push(`moved to ${s.unit_no}`);
  if (next.start_at !== cur.start_at || next.end_at !== cur.end_at) changes.push(`now ${next.start_at.replace('T', ' ')}–${hm(next.end_at)}`);
  const added = next.crew.filter(x => !oldCrew.some(o => o.person_id === x.person_id)).map(x => nm.get(x.person_id));
  const removed = oldCrew.filter(o => !next.crew.some(x => x.person_id === o.person_id)).map(x => nm.get(x.person_id));
  if (added.length) changes.push(`added ${added.join(', ')}`);
  if (removed.length) changes.push(`removed ${removed.join(', ')}`);
  const moved = next.unit_id !== cur.unit_id;
  if (changes.length) await logEvent(t.db, { kind: 'booked', actor: t.actor, title: moved ? `${s.number ?? 'Booking'} moved from ${cur.unit_no} to ${s.unit_no}${changes.length > 1 ? `; ${changes.slice(1).join('; ')}` : ''}` : `${s.number ?? 'Booking'} on ${s.unit_no}: ${changes.join('; ')}`, body: s.customer ?? '',
    links: [['unit', cur.unit_id], ['unit', next.unit_id], ['job', cur.job_id], ['customer', cur.customer_id], ...[...oldCrew, ...next.crew].map(x => ['person', x.person_id] as [Entity, string])] });
  // A different vehicle for the same job: tell the team on it, so the change reaches the phone that needs it.
  if (next.unit_id !== cur.unit_id && cur.kind === 'job' && next.crew.length && !t.viewing) {
    const linked = (await c.env.DB.prepare(`SELECT user_id FROM memberships WHERE company_id=? AND person_id IN (${next.crew.map(() => '?').join(',')})`).bind(t.company.id, ...next.crew.map(x => x.person_id)).all<any>().catch(() => ({ results: [] as any[] }))).results;
    for (const l of linked) await pushToUser(c.env, l.user_id, { title: `${s.number ?? 'Your job'}: you are now on ${s.unit_no}`, body: `${cur.unit_no} is off this job. ${next.start_at.replace('T', ' ')}${s.customer ? ` · ${s.customer}` : ''}`, url: `/sheets/${dateOf(next.start_at)}` }).catch(() => 0);
  }
  return c.json({ ok: true, conflicts });
});

ops.delete('/bookings/:id', async c => {
  const t = need(c, 'book');
  const cur = await bookingSummary(t.db, c.req.param('id'));
  if (!cur) throw new Error('Booking not found');
  if (cur.kind === 'rental') throw Object.assign(new Error('This unit is held by a confirmed rental. Change or cancel it on the Rentals page.'), { status: 400 });
  const crew = (await t.db.prepare('SELECT * FROM crew WHERE booking_id=?').bind(cur.id).all<any>()).results;
  await keepVersion(t.db, 'bookings', cur.id, 'remove', t.actor, cur.kind === 'job' ? `Taken off ${cur.number}` : 'Block removed', { crew });   // edits keep history: restore from Settings
  await t.db.batch([t.db.prepare('DELETE FROM crew WHERE booking_id=?').bind(cur.id), t.db.prepare('DELETE FROM bookings WHERE id=?').bind(cur.id)]);
  await refreshJobStatus(t.db, cur.job_id);
  await logEvent(t.db, { kind: 'unbooked', actor: t.actor, title: cur.kind === 'job' ? `${cur.unit_no} taken off ${cur.number}` : `${cur.unit_no} ${cur.kind} block removed`, body: `${cur.start_at.replace('T', ' ')}–${hm(cur.end_at)}`,
    links: [['unit', cur.unit_id], ['job', cur.job_id], ['customer', cur.customer_id], ...crew.map(x => ['person', x.person_id] as [Entity, string])] });
  return c.json({ ok: true });
});

// Propose-and-confirm scheduling: what Ask proposes. Reads only; the booking is a person's press on POST /bookings.
ops.get('/propose', async c => {
  const t = need(c, 'book');
  return c.json(await propose(c.env, t, c.req.query()));
});

ops.post('/suggest', async c => {
  const t = T(c);
  const { job_id, replace_booking } = await c.req.json<{ job_id: string; replace_booking?: string }>();
  return c.json(await suggest(c.env, t, job_id, replace_booking ? String(replace_booking) : undefined));
});

// ---------------- fleet ----------------
ops.get('/units', async c => {
  const t = T(c);
  // Home location place (for a map) and whether it is on a job today / how many jobs in the next 7 days (idle units), 2026-12-15.
  const today = localToday(t.company.timezone), d0 = today + 'T00:00', d1 = addDays(today, 1) + 'T00:00', d7 = addDays(today, 7) + 'T00:00';
  const rows = (await t.db.prepare(`SELECT u.*, y.name yard, y.lat yard_lat, y.lon yard_lon, ut.label type_label, COALESCE(ut.powered, 1) powered,
      CASE WHEN EXISTS (SELECT 1 FROM bookings b WHERE b.unit_id=u.id AND b.start_at < ? AND b.end_at > ?) THEN 1 ELSE 0 END booked_today,
      CASE WHEN EXISTS (SELECT 1 FROM bookings b JOIN jobs j ON j.id=b.job_id WHERE b.unit_id=u.id AND b.kind='job' AND b.start_at < ? AND b.end_at > ? AND j.status <> 'cancelled') THEN 1 ELSE 0 END on_job_today,
      (SELECT COUNT(DISTINCT b.job_id) FROM bookings b JOIN jobs j ON j.id=b.job_id WHERE b.unit_id=u.id AND b.kind='job' AND b.start_at < ? AND b.end_at > ? AND j.status <> 'cancelled') jobs_next_7_days
    FROM units u LEFT JOIN yards y ON y.id=u.yard_id LEFT JOIN unit_types ut ON ut.code=u.type ORDER BY ut.sort, u.unit_no`).bind(d1, d0, d1, d0, d7, d0).all<any>()).results;
  // Free today: nothing booked on it (a job, the shop or a rental) and nothing that stops it going out, such as an expired inspection.
  for (const r of rows) { const stop = unitStop(r, today); r.unit_kind = Number(r.powered) ? 'truck' : 'equipment'; r.not_free_why = stop ?? (Number(r.booked_today) ? 'booked today' : ''); r.free_today = r.not_free_why ? 0 : 1; delete r.powered; delete r.booked_today; }
  // What a vehicle costs to own is owner/office information; everyone else gets the list without it.
  if (!can(t.role, 'finance')) for (const r of rows) delete r.daily_cost;
  return c.json({ units: rows });
});
ops.get('/units/:id', async c => {
  const t = T(c); const today = localToday(t.company.timezone);
  const u = await t.db.prepare(`SELECT u.*, y.name yard, ut.label type_label, ut.licence_class, ut.air_brake need_air, ut.tickets need_tickets, ut.powered FROM units u LEFT JOIN yards y ON y.id=u.yard_id LEFT JOIN unit_types ut ON ut.code=u.type WHERE u.id=? OR u.unit_no=?`).bind(c.req.param('id'), c.req.param('id')).first<any>();
  if (!u) throw Object.assign(new Error('Unit not found'), { status: 404 });
  if (!can(t.role, 'finance')) delete u.daily_cost;
  const [upcoming, events, stats] = await Promise.all([
    t.db.prepare(`SELECT b.*, j.number, j.title, j.status job_status, c.name customer, (SELECT GROUP_CONCAT(p.name, ', ') FROM crew cr JOIN people p ON p.id=cr.person_id WHERE cr.booking_id=b.id) crew FROM bookings b LEFT JOIN jobs j ON j.id=b.job_id LEFT JOIN customers c ON c.id=j.customer_id WHERE b.unit_id=? AND b.end_at >= ? ORDER BY b.start_at LIMIT 40`).bind(u.id, addDays(today, -1) + 'T00:00').all<any>().then(r => r.results),
    timeline(t.db, 'unit', u.id).then(x => timelineFor(t, x)),
    t.db.prepare(`SELECT COUNT(*) jobs, COALESCE(SUM((julianday(end_at)-julianday(start_at))*24),0) hours FROM bookings WHERE unit_id=? AND kind='job' AND start_at >= ? AND start_at < ?`).bind(u.id, addDays(today, -30) + 'T00:00', today + 'T00:00').first<any>(),
  ]);
  const [history, repair, wentDown] = await Promise.all([unitHistory(t, u.id), openRepair(t, u.id), downSince(t, u.id)]);
  const since = DOWN_STATUS.includes(u.status) || repair ? [repair?.opened_at, wentDown].filter(Boolean).sort()[0] ?? '' : '';
  const cleared = since ? await clearingInspection(t, u.id, since) : null;
  return c.json({ unit: u, upcoming, history, repair, cleared, timeline: events, stats: { ...stats, utilization: Math.round((stats.hours / (30 * (t.settings.dayEnd - t.settings.dayStart))) * 100) } });
});

const UNIT_FIELDS = ['unit_no', 'type', 'make', 'model', 'year', 'vin', 'plate', 'yard_id', 'status', 'status_note', 'reg_expiry', 'cvip_expiry', 'odometer_km', 'engine_hours', 'service_interval_days', 'service_interval_km', 'last_service_date', 'last_service_km', 'service_due_date', 'capacity', 'day_rate', 'notes', 'service_interval_hours', 'last_service_hours', 'gvw_kg', 'pretrip'];
const NUM_FIELDS = new Set(['gvw_kg', 'service_interval_hours', 'last_service_hours', 'year', 'odometer_km', 'engine_hours', 'service_interval_days', 'service_interval_km', 'last_service_km', 'day_rate', 'licence_class', 'air_brake', 'hours', 'crew_size']);
const clean = (k: string, v: unknown) => NUM_FIELDS.has(k) ? numOrNull(v) : (v === '' || v == null) && /date|expiry/.test(k) ? null : str(v, k === 'notes' || k === 'scope' ? 4000 : 200);

ops.post('/units', async c => {
  const t = need(c, 'fleet.write');
  const b = await c.req.json<any>();
  if (!str(b.unit_no)) throw new Error('A unit number is required.');
  if (!str(b.type)) throw new Error('Pick a unit type.');
  if (b.pretrip && !['yes', 'no'].includes(b.pretrip)) throw Object.assign(new Error('A pre-trip is the same as its type, always, or never.'), { status: 400 });
  if (await t.db.prepare('SELECT 1 FROM units WHERE unit_no=?').bind(str(b.unit_no)).first()) throw new Error(`Unit ${b.unit_no} already exists.`);
  const uid = id('u'); const now = nowIso();
  const vals = UNIT_FIELDS.map(k => clean(k, b[k] ?? (k === 'status' ? 'active' : null)));
  await t.db.prepare(`INSERT INTO units (id,${UNIT_FIELDS.join(',')},created_at,updated_at) VALUES (?,${UNIT_FIELDS.map(() => '?').join(',')},?,?)`).bind(uid, ...vals.map(v => v ?? (typeof v === 'string' ? '' : null)), now, now).run();
  await t.db.prepare(`UPDATE units SET status=COALESCE(NULLIF(status,''),'active'), status_note=COALESCE(status_note,''), make=COALESCE(make,''), model=COALESCE(model,''), vin=COALESCE(vin,''), plate=COALESCE(plate,''), capacity=COALESCE(capacity,''), notes=COALESCE(notes,''), pretrip=COALESCE(pretrip,'') WHERE id=?`).bind(uid).run();
  await logEvent(t.db, { kind: 'created', actor: t.actor, title: `${b.unit_no} added to the fleet`, body: [b.make, b.model, b.year].filter(Boolean).join(' '), links: [['unit', uid]] });
  return c.json({ id: uid });
});

ops.patch('/units/:id', async c => {
  const t = need(c, 'fleet.write');
  const cur = await t.db.prepare('SELECT * FROM units WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!cur) throw new Error('Unit not found');
  const b = await c.req.json<any>();
  if (b.pretrip && !['yes', 'no'].includes(b.pretrip)) throw Object.assign(new Error('A pre-trip is the same as its type, always, or never.'), { status: 400 });
  if ('status' in b && !(UNIT_STATUSES as readonly string[]).includes(b.status)) throw Object.assign(new Error('Unknown status'), { status: 400 });
  if (b.status === 'active' && cur.status !== 'active' && await openRepair(t, cur.id)) throw Object.assign(new Error(`${cur.unit_no} has an open repair: use Back in service on its page (it needs a passed pre-trip).`), { status: 409 });
  const keys = UNIT_FIELDS.filter(k => k in b && k !== 'unit_no' || (k === 'unit_no' && b.unit_no && b.unit_no !== cur.unit_no));
  if (!keys.length) return c.json({ ok: true });
  const vals = keys.map(k => clean(k, b[k]));
  await keepVersion(t.db, 'units', cur.id, 'edit', t.actor);
  await t.db.prepare(`UPDATE units SET ${keys.map(k => `${k}=?`).join(',')}, updated_at=? WHERE id=?`).bind(...vals.map((v, i) => v ?? (NUM_FIELDS.has(keys[i]) || /date|expiry/.test(keys[i]) ? null : '')), nowIso(), cur.id).run();
  const diffs = keys.filter((k, i) => String(cur[k] ?? '') !== String(vals[i] ?? '')).map((k, i) => `${k.replace(/_/g, ' ')}: ${cur[k] ?? '—'} → ${clean(k, b[k]) ?? '—'}`);
  if (diffs.length) {
    const statusChange = keys.includes('status') && cur.status !== b.status;
    // Going down with work booked: say which jobs need a replacement, in the log and to the office.
    const today = localToday(t.company.timezone);
    const risk = statusChange && cur.status === 'active' && DOWN_STATUS.includes(b.status) ? await bookingsAtRisk(t.db, cur.id, today) : [];
    const what = STATUS_WORDS[b.status] ?? b.status;
    if (statusChange) await t.db.prepare('INSERT INTO unit_status_history (id,unit_id,at,from_status,to_status,reason,source,repair_id,actor,person_id) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(`us-${crypto.randomUUID().slice(0, 8)}`, cur.id, nowIso(), cur.status, b.status, words(b.status_note), 'fleet', null, t.actor, t.personId).run();
    await logEvent(t.db, { kind: statusChange ? 'status' : 'edit', actor: t.actor, title: statusChange ? `${cur.unit_no} ${what}${risk.length ? ` · ${riskTitle(risk, today)}` : ''}` : `${cur.unit_no} details updated`, body: [riskLine(risk, today), ...diffs].filter(Boolean).join('\n'),
      links: [['unit', cur.id], ...risk.map(r => ['job', r.job_id] as [Entity, string])] });
    if (risk.length) await tellDispatch(c.env, t, `${cur.unit_no} ${what}: ${riskTitle(risk, today)}`, `${riskLine(risk, today)}${b.status_note ? ` ${words(b.status_note)}` : ''}`.slice(0, 220), `/board?d=${dateOf(risk[0].start_at)}`);
    return c.json({ ok: true, affected: risk, needs: risk.length ? riskTitle(risk, today) : '' });
  }
  return c.json({ ok: true, affected: [] });
});

ops.post('/units/:id/serviced', async c => {
  const t = need(c, 'fleet.write');
  const u = await t.db.prepare('SELECT * FROM units WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!u) throw new Error('Unit not found');
  const b = await c.req.json<{ date?: string; km?: number; hours?: number; note?: string }>().catch(() => ({} as any));
  const date = b.date && DAY.test(b.date) ? b.date : localToday(T(c).company.timezone);
  const due = u.service_interval_days ? addDays(date, u.service_interval_days) : null;
  await t.db.prepare(`UPDATE units SET last_service_date=?, last_service_km=COALESCE(?, odometer_km), odometer_km=COALESCE(?, odometer_km), service_due_date=?, last_service_hours=COALESCE(?, engine_hours), engine_hours=COALESCE(?, engine_hours), status=CASE WHEN status='in_shop' THEN 'active' ELSE status END, updated_at=? WHERE id=?`)
    .bind(date, numOrNull(b.km), numOrNull(b.km), due, numOrNull(b.hours), numOrNull(b.hours), nowIso(), u.id).run();
  await logEvent(t.db, { kind: 'maintenance', actor: t.actor, title: `${u.unit_no} serviced`, body: `${b.note ? b.note + '\n' : ''}${b.km ? `${Number(b.km).toLocaleString('en-CA')} km · ` : ''}next due ${due ?? 'not scheduled'}`, links: [['unit', u.id]] });
  return c.json({ ok: true, service_due_date: due });
});

// ---------------- field: status from the vehicle, pre-trip inspections ----------------
ops.post('/jobs/:id/field-status', async c => {
  const t = T(c); const { status, note } = await c.req.json<{ status: string; note?: string }>();
  await fieldStatus(c.env, t, c.get('user') as User, c.req.param('id'), status, note);
  return c.json({ ok: true });
});

// Pre-trip photos: the owner decides when the four sides must be photographed (Settings > Rules).
const SIDES = ['front', 'back', 'left', 'right'] as const;
const photoRule = (t: Tenant) => { const s = t.settings as any; const mode = ['all', 'weight'].includes(s.pretripPhotos) ? s.pretripPhotos as 'all' | 'weight' : 'off'; return { mode, kg: Number(s.pretripPhotoKg) > 0 ? Number(s.pretripPhotoKg) : 4500 }; };
const photosRequired = (t: Tenant, u: any) => { const r = photoRule(t); return r.mode === 'all' || (r.mode === 'weight' && Number(u?.gvw_kg) > r.kg); };
ops.get('/pretrip-items', async c => {
  const t = T(c); const id = c.req.query('unit'), type = c.req.query('type');
  if (type) { const ty = await t.db.prepare('SELECT code type, label type_label, pretrip_items FROM unit_types WHERE code=?').bind(type).first<any>(); return c.json({ items: itemsFor(t, ty), photos: { required: false, sides: SIDES } }); }
  const u = id ? await unitRow(t, id) : null;
  const stop = u && t.personId ? (await todaysStops(t, t.personId, localToday(t.company.timezone))).find(x => x.unit_id === u.id) : null;
  return c.json({ items: itemsFor(t, u), photos: { required: !!u && photosRequired(t, u), sides: SIDES }, ...(u ? { needed: needsPretrip(u), prefill: await prefill(t, u, stop) } : {}) });
});
ops.post('/units/:id/inspection', async c => {
  const t = T(c);
  if (!['owner', 'dispatcher', 'field', 'supervisor'].includes(t.role)) throw Object.assign(new Error('Your role cannot submit inspections.'), { status: 403 });
  const u = await t.db.prepare('SELECT * FROM units WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!u) throw new Error('Unit not found');
  const b = await c.req.json<{ kind?: string; items: { item: string; ok: boolean; note?: string }[]; odometer_km?: number; notes?: string; photo?: string; sides?: Record<string, string> }>();
  const sides = SIDES.filter(sd => typeof b.sides?.[sd] === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(b.sides[sd]));
  if (b.kind !== 'posttrip' && photosRequired(t, u) && sides.length < SIDES.length) throw Object.assign(new Error(`${u.unit_no} needs four pre-trip photos: front, back, left and right. Missing: ${SIDES.filter(sd => !sides.includes(sd)).join(', ')}.`), { status: 400 });
  const items = (b.items ?? []).slice(0, 30).map(x => ({ item: str(x.item, 80), ok: !!x.ok, note: words(x.note) }));
  if (!items.length) throw new Error('Check the items first.');
  const failed = items.filter(x => !x.ok);
  const photo = typeof b.photo === 'string' && b.photo.startsWith('data:image/') && b.photo.length < 900_000 ? b.photo : null;
  const id = `in-${crypto.randomUUID().slice(0, 8)}`;
  const km = numOrNull(b.odometer_km);
  await t.db.prepare('INSERT INTO inspections (id,unit_id,person_id,kind,at,passed,items,odometer_km,notes,photo,author) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, u.id, t.personId, b.kind === 'posttrip' ? 'posttrip' : 'pretrip', nowIso(), failed.length ? 0 : 1, JSON.stringify(items), km, words(b.notes), photo, t.actor).run();
  try { for (const sd of sides) { const fileId = await putFile(c.env, t.db, b.sides![sd], false, t.company.id); await t.db.prepare('INSERT INTO attachments (id,owner,owner_id,kind,file_id,name,detail,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(`at-${crypto.randomUUID().slice(0, 12)}`, 'inspection', id, 'photo', fileId, sd, u.unit_no, nowIso()).run(); } }
  catch (e) { await t.db.prepare(`DELETE FROM attachments WHERE owner='inspection' AND owner_id=?`).bind(id).run(); await t.db.prepare('DELETE FROM inspections WHERE id=?').bind(id).run(); throw Object.assign(new Error((e as Error).message), { status: 400 }); }
  if (km != null && (u.odometer_km == null || km >= u.odometer_km)) {
    await t.db.prepare('UPDATE units SET odometer_km=? WHERE id=?').bind(km, u.id).run();
    await t.db.prepare('INSERT INTO meter_readings (unit_id,at,odometer_km,engine_hours,source,"by") VALUES (?,?,?,NULL,?,?)').bind(u.id, nowIso(), km, 'pretrip', t.actor).run();
  }
  if (failed.length && DOWN_STATUS.includes(u.status)) {
    // Already down: the failed check is on record; the status and the repair stay as they are.
    await logEvent(t.db, { kind: 'maintenance', actor: t.actor, title: `${u.unit_no} ${b.kind === 'posttrip' ? 'post' : 'pre'}-trip failed again (still ${STATUS_WORDS[u.status] ?? u.status})`, body: failed.map(f => f.item + (f.note ? ` (${f.note})` : '')).join('; '), links: [['unit', u.id], ['person', t.personId]] });
    return c.json({ id, passed: false, affected: [], needs: '' });
  }
  if (failed.length) {
    const why = `Failed ${b.kind === 'posttrip' ? 'post' : 'pre'}-trip: ${failed.map(f => f.item + (f.note ? ` (${f.note})` : '')).join('; ')}`.slice(0, 300);
    const { risk, needs } = await takeOutOfService(c.env, t, u, why, 'failed inspection', `failed ${b.kind === 'posttrip' ? 'post' : 'pre'}-trip`);
    return c.json({ id, passed: false, affected: risk, needs });
  } else await logEvent(t.db, { kind: 'maintenance', actor: t.actor, title: `${u.unit_no} ${b.kind === 'posttrip' ? 'post' : 'pre'}-trip passed`, body: km ? `${km.toLocaleString('en-CA')} km` : '', links: [['unit', u.id], ['person', t.personId]] });
  return c.json({ id, passed: true, affected: [] });
});
/**
 * The one path that takes a vehicle out of service from the field: a failed inspection or a breakdown report.
 * Sets the status, finds the jobs it strands (today and the next week), logs it and tells the office, so the
 * board's truck-down hand-off (replacement Suggest) works the same either way.
 */
async function takeOutOfService(env: Env, t: Tenant, u: any, why: string, logLabel: string, pushLabel: string, to = 'out_of_service', source = 'inspection') {
  await moveUnit(t, u, to, { note: why, source });
  const today = localToday(t.company.timezone);
  const risk = DOWN_STATUS.includes(u.status) ? [] : await bookingsAtRisk(t.db, u.id, today);
  await logEvent(t.db, { kind: 'status', actor: t.actor, title: `${u.unit_no} ${to === 'pending' ? 'reported broken' : 'out of service'}: ${logLabel}${risk.length ? ` · ${riskTitle(risk, today)}` : ''}`, body: [why, riskLine(risk, today)].filter(Boolean).join('\n'),
    links: [['unit', u.id], ['person', t.personId], ...risk.map(r => ['job', r.job_id] as [Entity, string])] });
  await tellDispatch(env, t, risk.length ? `${u.unit_no} ${pushLabel}: ${riskTitle(risk, today)}` : `${u.unit_no} ${pushLabel}`, `${riskLine(risk, today)} ${why}`.trim().slice(0, 220), risk.length ? `/board?d=${dateOf(risk[0].start_at)}` : `/fleet/${u.id}`);
  return { risk, needs: risk.length ? riskTitle(risk, today) : '' };
}

/** "Broke down at <site>" from where the vehicle was last placed; never stacks a previous down label. */
function breakdownPlace(prev: unknown) {
  const where = String(prev ?? '').replace(/^(Broke down|Reported broken|Out of service|Repair on site)( at )?/, '').trim();
  return where && !/^(to|back to) /.test(where) ? `Broke down at ${where}` : 'Broke down';
}

/**
 * A vehicle that breaks down mid-shift (on a lease, on the road): the team on it today, schedulers or the owner report it.
 * Same consequences as a failed pre-trip. Saved in the vehicle's inspection history as a "breakdown" entry with the photo,
 * and the map keeps the vehicle where it stopped, shown as down.
 */
ops.post('/units/:id/breakdown', async c => {
  const t = T(c);
  if (!['owner', 'dispatcher', 'field', 'supervisor'].includes(t.role)) throw Object.assign(new Error('Your role cannot report a breakdown.'), { status: 403 });
  if (t.viewing) throw Object.assign(new Error('Previewing another role: switch back to report a breakdown.'), { status: 403 });
  const u = await t.db.prepare('SELECT * FROM units WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!u) throw Object.assign(new Error('Unit not found'), { status: 404 });
  const today = localToday(t.company.timezone);
  if (isCrew(t.role)) {
    const mine = t.personId && await t.db.prepare(`SELECT 1 FROM bookings b JOIN crew cr ON cr.booking_id=b.id WHERE b.unit_id=? AND cr.person_id=? AND b.start_at < ? AND b.end_at > ?`).bind(u.id, t.personId, `${today}T23:59`, `${today}T00:00`).first();
    if (!mine) throw Object.assign(new Error('You can only report a breakdown on a vehicle you are crewing today.'), { status: 403 });
  }
  if (DOWN_STATUS.includes(u.status)) throw Object.assign(new Error(`${u.unit_no} is already ${u.status === 'in_shop' ? 'in the shop' : 'out of service'}.`), { status: 409 });
  const b = await c.req.json<{ note?: string; photo?: string; lat?: number; lon?: number }>().catch(() => ({} as any));
  const note = words(b.note);
  if (!note) throw new Error('Say what happened, in a few words.');
  const photo = typeof b.photo === 'string' && b.photo.startsWith('data:image/') && b.photo.length < 900_000 ? b.photo : null;
  const lat = numOrNull(b.lat), lon = numOrNull(b.lon);
  const id = `in-${crypto.randomUUID().slice(0, 8)}`;
  await t.db.prepare('INSERT INTO inspections (id,unit_id,person_id,kind,at,passed,items,odometer_km,notes,photo,author) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, u.id, t.personId, 'breakdown', nowIso(), 0, JSON.stringify([{ item: 'Broke down', ok: false, note }]), null, note, photo, t.actor).run();
  // Where it stopped: the phone's location when given, else wherever the vehicle was last placed.
  const prev = await t.db.prepare('SELECT lat, lon, place FROM unit_positions WHERE unit_id=?').bind(u.id).first<any>().catch(() => null);
  const at = lat != null && lon != null ? { lat, lon } : prev ? { lat: prev.lat, lon: prev.lon } : null;
  if (at) await t.db.prepare('INSERT OR REPLACE INTO unit_positions (unit_id,at,lat,lon,speed_kmh,heading,status,place,source) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(u.id, new Date().toISOString(), at.lat, at.lon, 0, 0, 'down', breakdownPlace(prev?.place), lat != null ? 'phone' : 'demo').run();
  const { risk, needs } = await takeOutOfService(c.env, t, u, `Broke down: ${note}`, 'broke down', 'broke down, decide what happens to it', 'pending', 'breakdown');
  return c.json({ id, affected: risk, needs });
});
/** A person decides what happens to a broken vehicle: repair on site, our shop, an outside shop, park it, or keep working. */
ops.post('/units/:id/decision', async c => {
  const t = need(c, 'fleet.write');
  if (t.viewing) throw Object.assign(new Error('Previewing another role: switch back to decide.'), { status: 403 });
  const u = await t.db.prepare('SELECT * FROM units WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!u) throw Object.assign(new Error('Unit not found'), { status: 404 });
  if (u.status === 'retired') throw Object.assign(new Error(`${u.unit_no} is retired.`), { status: 409 });
  if (u.status === 'active' && !(await openRepair(t, u.id))) throw Object.assign(new Error(`${u.unit_no} is in service. Report a breakdown or take it out of service first.`), { status: 409 });
  const b = await c.req.json<any>().catch(() => ({}));
  const route = String(b.route ?? '') as RepairRoute;
  if (!(REPAIR_ROUTES as readonly string[]).includes(route)) throw new Error('Pick what happens to the vehicle.');
  const note = words(b.note);
  if (route === 'keep_working' && !note) throw new Error('Say what the restriction is (for example: no highway driving, finish today only).');
  if (route === 'outside_shop' && !str(b.shop_name, 120)) throw new Error('Which shop is it going to?');
  const expected = /^\d{4}-\d{2}-\d{2}$/.test(String(b.expected_back ?? '')) ? b.expected_back : '';
  const { repairId, status } = await decideRepair(t, u, { route, note, shop_name: str(b.shop_name, 120), po: str(b.po, 60), expected_back: expected });
  const today = localToday(t.company.timezone);
  const risk = DOWN_STATUS.includes(status) ? await bookingsAtRisk(t.db, u.id, today) : [];
  await logEvent(t.db, { kind: 'status', actor: t.actor, title: `${u.unit_no}: ${ROUTE_WORDS[route]}${route === 'outside_shop' ? ` (${str(b.shop_name, 120)})` : ''}${risk.length ? ` · ${riskTitle(risk, today)}` : ''}`,
    body: [note, expected ? `Expected back ${expected}.` : '', riskLine(risk, today)].filter(Boolean).join('\n'), links: [['unit', u.id], ...risk.map(r => ['job', r.job_id] as [Entity, string])] });
  return c.json({ ok: true, status, repair_id: repairId, affected: risk, needs: risk.length ? riskTitle(risk, today) : '' });
});

/** Back in service: closes the repair with what was done and what it cost. Needs a passed inspection after it went down. */
ops.post('/units/:id/return', async c => {
  const t = need(c, 'fleet.write');
  if (t.viewing) throw Object.assign(new Error('Previewing another role: switch back to return a vehicle to service.'), { status: 403 });
  const u = await t.db.prepare('SELECT * FROM units WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!u) throw Object.assign(new Error('Unit not found'), { status: 404 });
  const repair = await openRepair(t, u.id);
  if (!DOWN_STATUS.includes(u.status) && !repair) throw Object.assign(new Error(`${u.unit_no} is already in service.`), { status: 409 });
  const since = [repair?.opened_at, await downSince(t, u.id)].filter(Boolean).sort()[0] ?? '';
  const cleared = await clearingInspection(t, u.id, since);
  if (!cleared) throw Object.assign(new Error(`${u.unit_no} needs a passed pre-trip after the repair before it goes back in service.`), { status: 409 });
  const b = await c.req.json<any>().catch(() => ({}));
  const done = words(b.work_done);
  if (!done) throw new Error('Say what was done to fix it.');
  if (repair) await t.db.prepare(`UPDATE repairs SET status='closed', work_done=?, parts_cost=?, labour_cost=?, closed_at=?, closed_by=?, inspection_id=? WHERE id=?`)
    .bind(done, numOrNull(b.parts_cost), numOrNull(b.labour_cost), nowIso(), t.actor, cleared.id, repair.id).run();
  await moveUnit(t, u, 'active', { note: '', reason: `Back in service: ${done}`, source: 'return', repairId: repair?.id ?? null });
  const cost = (numOrNull(b.parts_cost) ?? 0) + (numOrNull(b.labour_cost) ?? 0);
  await logEvent(t.db, { kind: 'status', actor: t.actor, title: `${u.unit_no} back in service`, body: [done, cost ? `Repair cost ${sym()}${cost.toLocaleString('en-CA')}.` : '', `Cleared by ${cleared.author}'s passed inspection.`].filter(Boolean).join('\n'), links: [['unit', u.id]] });
  await tellDispatch(c.env, t, `${u.unit_no} back in service`, done.slice(0, 160), `/fleet/${u.id}`);
  return c.json({ ok: true });
});

ops.get('/units/:id/inspections', async c => {
  const t = T(c);
  if (t.settings.presentation) await seedSamplePretrip(t, c.env).catch(e => console.error('sample pre-trip', (e as Error).message));
  const rows = (await t.db.prepare('SELECT id,kind,at,passed,items,odometer_km,notes,author,(photo IS NOT NULL) has_photo FROM inspections WHERE unit_id=? ORDER BY at DESC LIMIT 20').bind(c.req.param('id')).all<any>()).results;
  const ph = rows.length ? (await t.db.prepare(`SELECT id, owner_id, name FROM attachments WHERE owner='inspection' AND owner_id IN (${rows.map(() => '?').join(',')})`).bind(...rows.map(r => r.id)).all<any>()).results : [];
  return c.json({ inspections: rows.map(r => ({ ...r, items: JSON.parse(r.items || '[]'), sides: SIDES.map(sd => ph.find(p => p.owner_id === r.id && p.name === sd)).filter(Boolean).map(p => ({ side: p.name, url: `/api/ops/inspections/side/${p.id}` })) })) });
});
ops.get('/inspections/side/:aid', async c => {
  const t = T(c); const a = await t.db.prepare(`SELECT file_id, name FROM attachments WHERE id=? AND owner='inspection'`).bind(c.req.param('aid')).first<any>();
  return attachmentFile(c.env, t, a, c.req.raw);
});
ops.get('/inspections/:id/photo', async c => {
  const t = T(c);
  const r = await t.db.prepare('SELECT photo FROM inspections WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!r?.photo) return c.text('Not found', 404);
  const [meta, b64] = String(r.photo).split(',');
  return new Response(Uint8Array.from(atob(b64), ch => ch.charCodeAt(0)), { headers: { 'content-type': meta.slice(5).split(';')[0], 'cache-control': 'private, max-age=86400' } });
});

// Odometer / engine-hour reading (shop, driver at pre-trip, or later telematics). Service due by km/hours follows from it.
ops.post('/units/:id/meter', async c => {
  const t = T(c);
  if (!['owner', 'dispatcher', 'field', 'supervisor'].includes(t.role)) throw Object.assign(new Error('Your role cannot enter meter readings.'), { status: 403 });
  const u = await t.db.prepare('SELECT * FROM units WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!u) throw new Error('Unit not found');
  const b = await c.req.json<{ odometer_km?: number; engine_hours?: number; source?: string }>();
  const km = numOrNull(b.odometer_km), hrs = numOrNull(b.engine_hours);
  if (km == null && hrs == null) throw new Error('Enter the odometer or engine hours.');
  if (km != null && u.odometer_km != null && km < u.odometer_km) throw new Error(`Odometer can't go backwards (last ${u.odometer_km.toLocaleString('en-CA')} km).`);
  if (hrs != null && u.engine_hours != null && hrs < u.engine_hours) throw new Error(`Engine hours can't go backwards (last ${u.engine_hours}).`);
  await t.db.batch([
    t.db.prepare('INSERT INTO meter_readings (unit_id,at,odometer_km,engine_hours,source,"by") VALUES (?,?,?,?,?,?)').bind(u.id, nowIso(), km, hrs, ['pretrip', 'telematics'].includes(b.source ?? '') ? b.source : 'manual', t.actor),
    t.db.prepare('UPDATE units SET odometer_km=COALESCE(?,odometer_km), engine_hours=COALESCE(?,engine_hours), updated_at=? WHERE id=?').bind(km, hrs, nowIso(), u.id),
  ]);
  const after = { ...u, odometer_km: km ?? u.odometer_km, engine_hours: hrs ?? u.engine_hours };
  const sv = serviceState(after, localToday(t.company.timezone));
  await logEvent(t.db, { kind: sv.blocked ? 'status' : 'edit', actor: t.actor, title: `${u.unit_no} meter: ${[km != null && `${km.toLocaleString('en-CA')} km`, hrs != null && `${hrs} h`].filter(Boolean).join(', ')}${sv.blocked ? ` · now ${sv.blocked}` : ''}`, body: sv.warn ?? '', links: [['unit', u.id]] });
  return c.json({ ok: true, service: sv });
});

// ---------------- people ----------------
/** When each person last worked (finished a booked shift) and their last activity of any kind. */
export async function lastActivity(t: Tenant) {
  const nowIso = new Intl.DateTimeFormat('sv-SE', { timeZone: t.company.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date()).replace(' ', 'T');
  const [worked, onNow, insp, cards] = await Promise.all([
    t.db.prepare(`SELECT cr.person_id, b.start_at, b.end_at, u.unit_no FROM crew cr JOIN bookings b ON b.id=cr.booking_id JOIN units u ON u.id=b.unit_id WHERE b.kind='job' AND b.end_at <= ? ORDER BY b.end_at DESC`).bind(nowIso).all<any>().then(r => r.results),
    t.db.prepare(`SELECT cr.person_id, u.unit_no, b.end_at FROM crew cr JOIN bookings b ON b.id=cr.booking_id JOIN units u ON u.id=b.unit_id WHERE b.kind='job' AND b.start_at <= ? AND b.end_at > ?`).bind(nowIso, nowIso).all<any>().then(r => r.results),
    t.db.prepare(`SELECT person_id, MAX(at) at FROM inspections WHERE person_id IS NOT NULL GROUP BY person_id`).all<any>().then(r => r.results).catch(() => [] as any[]),
    t.db.prepare(`SELECT person_id, MAX(posted_at) at FROM card_transactions WHERE person_id IS NOT NULL GROUP BY person_id`).all<any>().then(r => r.results).catch(() => [] as any[]),
  ]);
  const m = new Map<string, any>();
  for (const w of worked) if (!m.has(w.person_id)) m.set(w.person_id, { last_worked: { start: w.start_at, end: w.end_at, unit: w.unit_no } });
  for (const o of onNow) m.set(o.person_id, { ...(m.get(o.person_id) ?? {}), working_now: { unit: o.unit_no, until: o.end_at } });
  const acts = [...insp.map(x => ({ id: x.person_id, at: String(x.at).slice(0, 16), what: 'pre-trip' })), ...cards.map(x => ({ id: x.person_id, at: x.at, what: 'card purchase' }))];
  for (const a of acts) { const cur = m.get(a.id) ?? {}; if (!cur.last_activity || a.at > cur.last_activity.at) m.set(a.id, { ...cur, last_activity: a }); }
  return m;
}

ops.get('/people', async c => {
  const t = T(c); const today = localToday(t.company.timezone);
  const [people, certs, off] = await Promise.all([
    t.db.prepare('SELECT p.*, y.name yard FROM people p LEFT JOIN yards y ON y.id=p.yard_id ORDER BY p.status<>\'active\', p.name').all<any>().then(r => r.results),
    t.db.prepare('SELECT * FROM certifications ORDER BY name').all<any>().then(r => r.results),
    t.db.prepare('SELECT * FROM time_off WHERE end_date>=? ORDER BY start_date').bind(today).all<any>().then(r => r.results),
  ]);
  const act = await lastActivity(t);
  return c.json({ today, people: people.map(p => ({ ...p, certs: certs.filter(x => x.person_id === p.id), off: off.filter(x => x.person_id === p.id), ...act.get(p.id) })) });
});
ops.get('/people/:id', async c => {
  const t = T(c); const today = localToday(t.company.timezone);
  const p = await t.db.prepare('SELECT p.*, y.name yard FROM people p LEFT JOIN yards y ON y.id=p.yard_id WHERE p.id=?').bind(c.req.param('id')).first<any>();
  if (!p) throw Object.assign(new Error('Person not found'), { status: 404 });
  // Staff opening a crewmate: the name, position and location only (scope.ts). Their own record in full.
  if (isCrew(t.role) && p.id !== t.personId) return c.json({ person: personFor(t, p), certs: [], off: [], upcoming: [], timeline: [], qualifies: [], hours7: 0, limited: true });
  const [certs, off, upcoming, events, types, hours] = await Promise.all([
    t.db.prepare('SELECT * FROM certifications WHERE person_id=? ORDER BY expires').bind(p.id).all<any>().then(r => r.results),
    t.db.prepare('SELECT * FROM time_off WHERE person_id=? AND end_date>=? ORDER BY start_date').bind(p.id, addDays(today, -30)).all<any>().then(r => r.results),
    t.db.prepare(`SELECT b.*, cr.role, u.unit_no, j.number, j.title, c.name customer, s.lsd FROM crew cr JOIN bookings b ON b.id=cr.booking_id JOIN units u ON u.id=b.unit_id LEFT JOIN jobs j ON j.id=b.job_id LEFT JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=j.site_id WHERE cr.person_id=? AND b.end_at>=? ORDER BY b.start_at LIMIT 40`).bind(p.id, today + 'T00:00').all<any>().then(r => r.results),
    timeline(t.db, 'person', p.id).then(x => timelineFor(t, x)),
    t.db.prepare('SELECT * FROM unit_types WHERE powered=1 ORDER BY sort').all<UnitType>().then(r => r.results),
    t.db.prepare(`SELECT COALESCE(SUM((julianday(b.end_at)-julianday(b.start_at))*24),0) h FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE cr.person_id=? AND b.start_at>=? AND b.start_at<?`).bind(p.id, addDays(today, -7) + 'T00:00', today + 'T00:00').first<{ h: number }>(),
  ]);
  const can = types.map(ty => ({ type: ty.code, label: ty.label, ...qualify(p, certs, ty, 'operator', today, t.settings.expiryWarnDays) }));
  return c.json({ person: p, certs, off, upcoming, timeline: events, qualifies: can, hours7: +(hours?.h ?? 0).toFixed(1) });
});
const PERSON_FIELDS = ['name', 'position', 'yard_id', 'phone', 'email', 'licence_class', 'air_brake', 'licence_expiry', 'status', 'on_call', 'notes'];
ops.post('/people', async c => {
  const t = need(c, 'people.write');
  const b = await c.req.json<any>();
  if (!str(b.name)) throw new Error('A name is required.');
  const pid = id('p'); const now = nowIso();
  await t.db.prepare(`INSERT INTO people (id,name,position,yard_id,phone,email,licence_class,air_brake,licence_expiry,status,on_call,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(pid, str(b.name, 80), str(b.position, 80), b.yard_id || null, str(b.phone, 30), str(b.email, 120), numOrNull(b.licence_class), b.air_brake ? 1 : 0, b.licence_expiry || null, 'active', '', words(b.notes), now, now).run();
  await logEvent(t.db, { kind: 'created', actor: t.actor, title: `${b.name} added${b.position ? ` as ${b.position}` : ''}`, links: [['person', pid]] });
  return c.json({ id: pid });
});
ops.patch('/people/:id', async c => {
  const t = need(c, 'people.write');
  const cur = await t.db.prepare('SELECT * FROM people WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!cur) throw new Error('Person not found');
  const b = await c.req.json<any>();
  // Who this person reports to decides who sees their private categories and views (custom.ts), so only an owner
  // sets it. It must be someone else in the company, and the chain can't loop back.
  if ('reports_to' in b) {
    if (t.role !== 'owner') throw Object.assign(new Error('Only an owner can change who someone reports to.'), { status: 403 });
    const to = b.reports_to ? String(b.reports_to) : null;
    if (to) {
      if (to === cur.id) throw new Error('A person can\'t report to themselves.');
      if (!(await t.db.prepare('SELECT 1 x FROM people WHERE id=?').bind(to).first())) throw new Error('That person was not found.');
      for (let at: string | null = to, i = 0; at && i < 25; i++) { if (at === cur.id) throw new Error('That would make a loop: they already report up to this person.'); at = (await t.db.prepare('SELECT reports_to FROM people WHERE id=?').bind(at).first<any>())?.reports_to ?? null; }
    }
    if ((cur.reports_to ?? null) !== to) {
      await keepVersion(t.db, 'people', cur.id, 'edit', t.actor);
      await t.db.prepare('UPDATE people SET reports_to=?, updated_at=? WHERE id=?').bind(to, nowIso(), cur.id).run();
      const boss = to ? (await t.db.prepare('SELECT name FROM people WHERE id=?').bind(to).first<any>())?.name : null;
      await logEvent(t.db, { kind: 'edit', actor: t.actor, title: boss ? `${cur.name} now reports to ${boss}` : `${cur.name} no longer reports to anyone`, links: [['person', cur.id]] });
      cur.reports_to = to;
    }
  }
  const keys = PERSON_FIELDS.filter(k => k in b);
  if (!keys.length) return c.json({ ok: true });
  const vals = keys.map(k => k === 'air_brake' ? (b[k] ? 1 : 0) : k === 'yard_id' ? (b[k] || null) : clean(k, b[k]));
  await keepVersion(t.db, 'people', cur.id, 'edit', t.actor);
  await t.db.prepare(`UPDATE people SET ${keys.map(k => `${k}=?`).join(',')}, updated_at=? WHERE id=?`).bind(...vals.map((v, i) => v ?? (NUM_FIELDS.has(keys[i]) || /date|expiry|yard/.test(keys[i]) ? null : '')), nowIso(), cur.id).run();
  const diffs = keys.filter((k, i) => String(cur[k] ?? '') !== String(vals[i] ?? '')).map((k, i) => `${k.replace(/_/g, ' ')}: ${cur[k] ?? '—'} → ${vals[keys.indexOf(k)] ?? '—'}`);
  if (diffs.length) await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${cur.name}'s record updated`, body: diffs.join('\n'), links: [['person', cur.id]] });
  return c.json({ ok: true });
});
ops.post('/people/:id/certs', async c => {
  const t = need(c, 'people.write');
  const b = await c.req.json<{ name: string; issued?: string; expires?: string }>();
  const p = await t.db.prepare('SELECT * FROM people WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!p || !str(b.name)) throw new Error('Name the work order.');
  const cid = id('c');
  await t.db.prepare('INSERT INTO certifications (id,person_id,name,issued,expires) VALUES (?,?,?,?,?)').bind(cid, p.id, str(b.name, 80), b.issued || null, b.expires || null).run();
  await logEvent(t.db, { kind: 'cert', actor: t.actor, title: `${b.name} added for ${p.name}`, body: b.expires ? `Expires ${b.expires}` : 'No expiry', links: [['person', p.id]] });
  return c.json({ id: cid });
});
ops.delete('/certs/:id', async c => {
  const t = need(c, 'people.write');
  const x = await t.db.prepare('SELECT cr.*, p.name pname FROM certifications cr JOIN people p ON p.id=cr.person_id WHERE cr.id=?').bind(c.req.param('id')).first<any>();
  if (!x) throw new Error('Not found');
  await keepVersion(t.db, 'certifications', x.id, 'remove', t.actor, `Removed for ${x.pname}`);
  await t.db.prepare('DELETE FROM certifications WHERE id=?').bind(x.id).run();
  await logEvent(t.db, { kind: 'cert', actor: t.actor, title: `${x.name} removed for ${x.pname}`, links: [['person', x.person_id]] });
  return c.json({ ok: true });
});
ops.post('/people/:id/time-off', async c => {
  const t = need(c, 'people.write');
  const b = await c.req.json<{ start_date: string; end_date?: string; reason?: string }>();
  const p = await t.db.prepare('SELECT * FROM people WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!p || !DAY.test(b.start_date ?? '')) throw new Error('Pick the first day off.');
  const end = b.end_date && DAY.test(b.end_date) && b.end_date >= b.start_date ? b.end_date : b.start_date;
  const clash = (await t.db.prepare(`SELECT j.number, u.unit_no, b.start_at FROM crew cr JOIN bookings b ON b.id=cr.booking_id JOIN units u ON u.id=b.unit_id LEFT JOIN jobs j ON j.id=b.job_id WHERE cr.person_id=? AND b.start_at < ? AND b.end_at > ?`).bind(p.id, addDays(end, 1) + 'T00:00', b.start_date + 'T00:00').all<any>()).results;
  const oid = id('off');
  await t.db.prepare('INSERT INTO time_off (id,person_id,start_date,end_date,reason) VALUES (?,?,?,?,?)').bind(oid, p.id, b.start_date, end, words(b.reason)).run();
  await logEvent(t.db, { kind: 'time-off', actor: t.actor, title: `${p.name} off ${b.start_date === end ? b.start_date : `${b.start_date} to ${end}`}`, body: [b.reason, clash.length ? `Still booked on: ${clash.map(x => `${x.number ?? ''} ${x.unit_no} ${x.start_at.replace('T', ' ')}`).join(', ')}. Reassign these.` : ''].filter(Boolean).join('\n'), links: [['person', p.id]] });
  return c.json({ id: oid, stillBooked: clash });
});
ops.delete('/time-off/:id', async c => {
  const t = need(c, 'people.write');
  await keepVersion(t.db, 'time_off', c.req.param('id'), 'remove', t.actor, 'Removed');
  await t.db.prepare('DELETE FROM time_off WHERE id=?').bind(c.req.param('id')).run();
  return c.json({ ok: true });
});

// ---------------- customers ----------------
ops.get('/customers', async c => {
  const t = T(c); const today = localToday(t.company.timezone);
  const rows = (await t.db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM sites s WHERE s.customer_id=c.id) sites, (SELECT COUNT(*) FROM jobs j WHERE j.customer_id=c.id) jobs,
    (SELECT COUNT(*) FROM jobs j WHERE j.customer_id=c.id AND j.req_date>=? AND j.status NOT IN ('cancelled','complete','ticketed','invoiced')) open_jobs, (SELECT MAX(req_date) FROM jobs j WHERE j.customer_id=c.id AND j.req_date<=?) last_job FROM customers c ORDER BY c.name`).bind(today, today).all<any>()).results;
  return c.json({ customers: rows });
});
ops.get('/customers/:id', async c => {
  const t = T(c);
  const cu = await t.db.prepare('SELECT * FROM customers WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!cu) throw Object.assign(new Error('Customer not found'), { status: 404 });
  const [sites, contacts, jobs, events, tickets] = await Promise.all([
    t.db.prepare('SELECT * FROM sites WHERE customer_id=? ORDER BY name').bind(cu.id).all<any>().then(r => r.results),
    t.db.prepare('SELECT * FROM contacts WHERE customer_id=? ORDER BY name').bind(cu.id).all<any>().then(r => r.results),
    t.db.prepare(`SELECT j.*, s.lsd, (SELECT GROUP_CONCAT(u.unit_no, ', ') FROM bookings b JOIN units u ON u.id=b.unit_id WHERE b.job_id=j.id) units FROM jobs j LEFT JOIN sites s ON s.id=j.site_id WHERE j.customer_id=? ORDER BY j.req_date DESC, j.req_start DESC LIMIT 100`).bind(cu.id).all<any>().then(r => r.results),
    timeline(t.db, 'customer', cu.id).then(x => timelineFor(t, x)),
    // Work orders imported against this customer's name join the same timeline.
    t.db.prepare(`SELECT * FROM tickets WHERE customer_id=? OR (customer_id IS NULL AND UPPER(customer) LIKE ?) ORDER BY work_date DESC LIMIT 50`).bind(cu.id, '%' + cu.name.toUpperCase().split(' ')[0] + '%').all<any>().then(r => r.results).catch(() => []),
  ]);
  const merged = [...events, ...tickets.map((x: any) => ({ id: `t-${x.id}`, at: x.work_date + 'T12:00:00Z', kind: 'ticket', title: `Imported work order ${x.ticket_no || x.id}${x.amount ? ` · ${sym()}${Number(x.amount).toLocaleString('en-CA')}` : ''}${x.dup_of ? ' (also in the app; counted once)' : ''}`, body: [x.unit_no, x.location, x.description].filter(Boolean).join(' · '), actor: 'Import', links: [] }))].sort((a, b) => b.at.localeCompare(a.at));
  // The list above stops at 100 jobs; the header counts come from the whole table so they match the Customers list.
  const counts = await t.db.prepare(`SELECT COUNT(*) total, SUM(CASE WHEN status NOT IN ('complete','ticketed','invoiced','cancelled') THEN 1 ELSE 0 END) open FROM jobs WHERE customer_id=?`).bind(cu.id).first<any>();
  return c.json({ customer: cu, sites, contacts, jobs, job_count: Number(counts?.total ?? jobs.length), open_count: Number(counts?.open ?? 0), timeline: merged });
});
ops.post('/customers', async c => {
  const t = need(c, 'customers.write');
  const b = await c.req.json<any>();
  if (!str(b.name)) throw new Error('A name is required.');
  const cid = 'cu-' + slug(b.name) + '-' + crypto.randomUUID().slice(0, 4);
  await t.db.prepare('INSERT INTO customers (id,name,operator_key,msa_status,rate_note,billing_email,notes,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(cid, str(b.name, 120), str(b.operator_key, 120).toUpperCase(), ['signed', 'pending', 'none'].includes(b.msa_status) ? b.msa_status : 'none', words(b.rate_note), str(b.billing_email, 120), words(b.notes), nowIso()).run();
  await logEvent(t.db, { kind: 'created', actor: t.actor, title: `${b.name} added as a customer`, links: [['customer', cid]] });
  return c.json({ id: cid });
});
ops.patch('/customers/:id', async c => {
  const t = need(c, 'customers.write');
  const b = await c.req.json<any>();
  const keys = ['name', 'operator_key', 'msa_status', 'rate_note', 'billing_email', 'notes'].filter(k => k in b);
  if (keys.length) await keepVersion(t.db, 'customers', c.req.param('id'), 'edit', t.actor);
  if (keys.length) await t.db.prepare(`UPDATE customers SET ${keys.map(k => `${k}=?`).join(',')} WHERE id=?`).bind(...keys.map(k => str(b[k], 2000)), c.req.param('id')).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Customer details updated`, body: keys.join(', '), links: [['customer', c.req.param('id')]] });
  return c.json({ ok: true });
});
ops.post('/customers/:id/sites', async c => {
  const t = need(c, 'customers.write');
  const b = await c.req.json<any>();
  let name = str(b.name, 120);
  let lat = numOrNull(b.lat), lon = numOrNull(b.lon); const lsd = str(b.lsd, 160);
  // An address with no GPS: look it up, so directions and the site map work from the start.
  if (lsd && (lat == null || lon == null)) { const [p] = await findPlaces(c.env, lsd, countryOf(t.company.timezone)); if (p) { lat = p.lat; lon = p.lon; } }
  if (!name && lsd) name = `Site ${lsd}`;
  if (!name) throw new Error('Name the site.');
  const sid = id('s');
  await t.db.prepare(`INSERT INTO sites (id,customer_id,name,lsd,facility_id,lat,lon,access_notes) VALUES (?,?,?,?,'',?,?,?)`).bind(sid, c.req.param('id'), name, lsd, lat, lon, words(b.access_notes)).run();
  await logEvent(t.db, { kind: 'created', actor: t.actor, title: `Site added: ${name}`, body: lsd, links: [['customer', c.req.param('id')], ['site', sid]] });
  return c.json({ id: sid });
});
ops.post('/customers/:id/contacts', async c => {
  const t = need(c, 'customers.write');
  const b = await c.req.json<any>();
  if (!str(b.name)) throw new Error('A name is required.');
  const xid = id('ct');
  await t.db.prepare('INSERT INTO contacts (id,customer_id,name,role,phone,email) VALUES (?,?,?,?,?,?)').bind(xid, c.req.param('id'), str(b.name, 80), str(b.role, 80), str(b.phone, 30), str(b.email, 120)).run();
  return c.json({ id: xid });
});

// ---------------- jobs ----------------
const JOB_STATUSES = ['requested', 'scheduled', 'dispatched', 'on_site', 'complete', 'ticketed', 'invoiced', 'cancelled'];
ops.get('/jobs', async c => {
  const t = T(c); const today = localToday(t.company.timezone);
  const from = c.req.query('from') || addDays(today, -7), to = c.req.query('to') || addDays(today, 14);   // sent but blank is the same as not sent
  // Staff: only jobs they are booked on, the same rule as opening one (onJob in scope.ts). No person linked: none.
  const own = isCrew(t.role) ? ' AND j.id IN (SELECT b.job_id FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE cr.person_id=?)' : '';
  // open=1 adds jobs from before the window that nobody finished, so an overdue count never misses the oldest ones.
  const older = c.req.query('open') === '1' ? ` OR (j.req_date<? AND j.status IN ('requested','scheduled','dispatched','on_site','in_progress'))` : '';
  // s.lat/s.lon put a job on a view's map (2026-12-15); lsd and site_name stay the job's own site as before.
  const rows = (await t.db.prepare(`SELECT j.*, c.name customer, s.lsd, s.name site_name, COALESCE(s.lat, cs.lat) lat, COALESCE(s.lon, cs.lon) lon, (SELECT GROUP_CONCAT(u.unit_no, ', ') FROM bookings b JOIN units u ON u.id=b.unit_id WHERE b.job_id=j.id) units FROM jobs j JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=j.site_id
    LEFT JOIN sites cs ON j.site_id IS NULL AND cs.id=(SELECT MIN(x.id) FROM sites x WHERE x.customer_id=j.customer_id AND x.lat IS NOT NULL HAVING COUNT(*)=1) WHERE ((j.req_date>=? AND j.req_date<=?)${older})${own} ORDER BY j.req_date, j.req_start`).bind(from, to, ...(older ? [from] : []), ...(own ? [t.personId ?? ''] : [])).all<any>()).results;
  // The server counts, over every date: Ask is handed a list that can be cut short, and counting that would be a guess (2026-12-23).
  const open = older ? (await t.db.prepare(`SELECT j.status, COUNT(*) n FROM jobs j WHERE j.status IN ('requested','scheduled','dispatched','on_site','in_progress')${own} GROUP BY j.status`).bind(...(own ? [t.personId ?? ''] : [])).all<any>()).results : null;
  const [tstate, when] = await Promise.all([ticketStates(t, rows.map((j: any) => j.id), localNowTz(t.company.timezone)), arrivalsFor(t.db, t.company.timezone, rows)]);
  return c.json({ from, to, today, ...(open ? { open_now: open.reduce((n, x) => n + Number(x.n), 0), open_by_status: Object.fromEntries(open.map(x => [x.status, Number(x.n)])) } : {}), jobs: rows.map((j: any) => { const a = when.get(j.id); return { ...j, ticket_state: tstate.get(j.id) ?? null, arrival: a?.text ?? '', on_the_way: !!a?.on_the_way, running_late: !!a?.running_late }; }) });
});
ops.get('/jobs/:id', async c => {
  const t = T(c);
  const j = await t.db.prepare(`SELECT j.*, c.name customer, s.name site_name, s.lsd, s.facility_id, s.lat, s.lon, s.access_notes, ct.name contact_name, ct.phone contact_phone, pr.number project_number, pr.name project_name FROM jobs j JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=j.site_id LEFT JOIN contacts ct ON ct.id=j.contact_id LEFT JOIN projects pr ON pr.id=j.project_id WHERE j.id=? OR j.number=?`).bind(c.req.param('id'), c.req.param('id')).first<any>();
  if (!j) throw Object.assign(new Error('Job not found'), { status: 404 });
  const [bookings, crew, events, sites, contacts] = await Promise.all([
    t.db.prepare('SELECT b.*, u.unit_no, u.type FROM bookings b JOIN units u ON u.id=b.unit_id WHERE b.job_id=? ORDER BY b.start_at').bind(j.id).all<any>().then(r => r.results),
    t.db.prepare('SELECT cr.*, p.name, p.phone FROM crew cr JOIN people p ON p.id=cr.person_id WHERE cr.booking_id IN (SELECT id FROM bookings WHERE job_id=?)').bind(j.id).all<any>().then(r => r.results),
    timeline(t.db, 'job', j.id).then(x => timelineFor(t, x)),
    t.db.prepare('SELECT id,name,lsd FROM sites WHERE customer_id=? ORDER BY name').bind(j.customer_id).all<any>().then(r => r.results),
    t.db.prepare('SELECT id,name,role,phone FROM contacts WHERE customer_id=? ORDER BY name').bind(j.customer_id).all<any>().then(r => r.results),
  ]);
  const arrival = (await arrivalsFor(t.db, t.company.timezone, [j])).get(j.id) ?? null;
  return c.json({ job: { ...j, needs: JSON.parse(j.needs || '[]'), arrival }, bookings: bookings.map(b => ({ ...b, crew: crew.filter(x => x.booking_id === b.id) })), timeline: events, sites, contacts });
});
async function nextJobNumber(db: D1Database) {
  const r = await db.prepare(`SELECT MAX(CAST(SUBSTR(number,3) AS INTEGER)) n FROM jobs WHERE number LIKE 'J-%'`).first<{ n: number }>();
  return `J-${(r?.n ?? 24000) + 1}`;
}
ops.post('/jobs', async c => {
  const t = need(c, 'jobs.write');
  const b = await c.req.json<any>();
  const cu = await t.db.prepare('SELECT * FROM customers WHERE id=?').bind(b.customer_id).first<any>();
  if (!cu) throw new Error('Pick a customer.');
  if (!str(b.title)) throw new Error('Say what the job is.');
  if (!DAY.test(b.req_date ?? '')) throw new Error('Pick a day.');
  const needs = await checkNeeds(t.db, b.needs);
  // A company with no unit types yet can still put a job in.
  if (!needs.length && (await companyTypes(t.db)).length) throw new Error('Add at least one unit the job needs.');
  const jid = id('j'); const number = await nextJobNumber(t.db); const now = nowIso();
  await t.db.prepare(`INSERT INTO jobs (id,number,customer_id,site_id,title,scope,status,priority,req_date,req_start,hours,needs,crew_size,contact_id,po,notes,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(jid, number, cu.id, b.site_id || null, str(b.title, 160), words(b.scope), 'requested', b.priority === 'urgent' ? 'urgent' : 'normal', b.req_date, /^\d{2}:\d{2}$/.test(b.req_start) ? b.req_start : '07:00', Math.min(720, Math.max(0.5, Number(b.hours) || 8)), JSON.stringify(needs), Math.min(60, Math.max(1, Number(b.crew_size) || 1)), b.contact_id || null, str(b.po, 60), words(b.notes), t.actor, now, now).run();
  await logEvent(t.db, { kind: 'created', actor: t.actor, title: `${number} requested: ${b.title}`, body: `${cu.name} · ${b.req_date} ${b.req_start ?? '07:00'}`, links: [['job', jid], ['customer', cu.id], ['site', b.site_id]] });
  return c.json({ id: jid, number });
});
ops.patch('/jobs/:id', async c => {
  const t = need(c, 'jobs.write');
  const cur = await t.db.prepare('SELECT * FROM jobs WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!cur) throw new Error('Job not found');
  const b = await c.req.json<any>();
  const keys = ['title', 'scope', 'status', 'priority', 'req_date', 'req_start', 'hours', 'needs', 'crew_size', 'site_id', 'contact_id', 'po', 'notes'].filter(k => k in b);
  if ('status' in b && !JOB_STATUSES.includes(b.status)) throw new Error('Unknown status');
  const needs = 'needs' in b ? await checkNeeds(t.db, b.needs, 10, JSON.parse(cur.needs || '[]')) : [];
  const vals = keys.map(k => k === 'needs' ? JSON.stringify(needs) : k === 'site_id' || k === 'contact_id' ? (b[k] || null) : clean(k, b[k]));
  if (keys.length) await keepVersion(t.db, 'jobs', cur.id, 'edit', t.actor, keys.join(', '));
  if (keys.length) await t.db.prepare(`UPDATE jobs SET ${keys.map(k => `${k}=?`).join(',')}, updated_at=? WHERE id=?`).bind(...vals, nowIso(), cur.id).run();
  if (b.status === 'cancelled') {
    const bk = (await t.db.prepare('SELECT id FROM bookings WHERE job_id=?').bind(cur.id).all<any>()).results;
    if (bk.length) await t.db.batch([t.db.prepare(`DELETE FROM crew WHERE booking_id IN (SELECT id FROM bookings WHERE job_id=?)`).bind(cur.id), t.db.prepare('DELETE FROM bookings WHERE job_id=?').bind(cur.id)]);
  }
  const statusChange = 'status' in b && b.status !== cur.status;
  await logEvent(t.db, { kind: statusChange ? 'status' : 'edit', actor: t.actor, title: statusChange ? `${cur.number} ${b.status.replace('_', ' ')}` : `${cur.number} updated`, body: statusChange ? `${cur.status} → ${b.status}${b.status === 'cancelled' ? '. Units and staff released.' : ''}` : keys.join(', '), links: [['job', cur.id], ['customer', cur.customer_id]] });
  return c.json({ ok: true });
});
ops.post('/notes', async c => {
  const t = T(c);
  const b = await c.req.json<{ entity: Entity; id: string; text: string; attachments?: unknown }>();
  const files = checkAttachments(b.attachments);
  if (!words(b.text) && !files.length) throw new Error('Write something or attach something first.');
  const text = words(b.text) || `Attached ${files.length === 1 ? 'a file' : `${files.length} files`}`;
  const eid = await logEvent(t.db, { kind: 'note', actor: t.actor, title: text.slice(0, 300), body: text.length > 300 ? text : '', links: [[b.entity, b.id]] });
  try { await saveAttachments(c.env, t, c.get('user').id, 'note', String(eid), files); }
  catch (e) { await t.db.prepare(`DELETE FROM attachments WHERE owner='note' AND owner_id=?`).bind(String(eid)).run(); await t.db.prepare('DELETE FROM event_links WHERE event_id=?').bind(eid).run(); await t.db.prepare('DELETE FROM events WHERE id=?').bind(eid).run(); throw e; }
  return c.json({ ok: true });
});
ops.get('/notes/file/:aid', async c => {
  const t = need(c, 'ops.read'); const a = await t.db.prepare(`SELECT file_id, name FROM attachments WHERE id=? AND owner='note'`).bind(c.req.param('aid')).first<any>();
  return attachmentFile(c.env, t, a, c.req.raw);
});
ops.get('/timeline/:entity/:id', async c => { const t = T(c); return c.json({ timeline: timelineFor(t, await timeline(t.db, c.req.param('entity') as Entity, c.req.param('id'))) }); });

// ---------------- day sheets ----------------
async function sheets(t: Tenant, date: string, control: D1Database) {
  const db = t.db; const next = addDays(date, 1);
  const rows = (await db.prepare(`SELECT cr.person_id, cr.role, p.name, p.phone, b.id bid, b.job_id, j.status job_status, u.id unit_id, u.status unit_status, u.status_note unit_status_note, b.start_at, b.end_at, b.note, u.unit_no, u.type, j.number, j.title, j.scope, j.notes jnotes, j.po, c.name customer, s.name site_name, s.lsd, s.facility_id, s.lat, s.lon, s.access_notes, ct.name contact_name, ct.phone contact_phone, y.name yard
    FROM crew cr JOIN people p ON p.id=cr.person_id JOIN bookings b ON b.id=cr.booking_id JOIN units u ON u.id=b.unit_id LEFT JOIN yards y ON y.id=u.yard_id LEFT JOIN jobs j ON j.id=b.job_id LEFT JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=j.site_id LEFT JOIN contacts ct ON ct.id=j.contact_id
    WHERE b.start_at < ? AND b.end_at > ? ORDER BY p.name, b.start_at`).bind(next + 'T00:00', date + 'T00:00').all<any>()).results;
  const mates = (await db.prepare(`SELECT cr.booking_id, cr.role, p.name, p.phone FROM crew cr JOIN people p ON p.id=cr.person_id JOIN bookings b ON b.id=cr.booking_id WHERE b.start_at < ? AND b.end_at > ?`).bind(next + 'T00:00', date + 'T00:00').all<any>()).results;
  const flha = new Map((await db.prepare(`SELECT booking_id, id FROM safety_forms WHERE kind='flha' AND form_date=? AND booking_id IS NOT NULL`).bind(date).all<any>().catch(() => ({ results: [] as any[] }))).results.map(f => [f.booking_id, f.id]));
  const by = new Map<string, any>();
  for (const r of rows) {
    const s = by.get(r.person_id) ?? { person_id: r.person_id, name: r.name, phone: r.phone, stops: [] as any[] };
    s.stops.push({ ...r, crew: mates.filter(m => m.booking_id === r.bid && m.name !== r.name), flha: flha.get(r.bid) ?? null });
    by.set(r.person_id, s);
  }
  const linked = (await control.prepare(`SELECT person_id, user_id FROM memberships WHERE company_id=? AND person_id IS NOT NULL`).bind(t.company.id).all<any>().catch(() => ({ results: [] as any[] }))).results;
  return [...by.values()].map(s => ({ ...s, user_id: linked.find(l => l.person_id === s.person_id)?.user_id ?? null }));
}
ops.get('/sheets', async c => {
  const t = T(c);
  const date = c.req.query('date') || addDays(localToday(t.company.timezone), 1);
  if (!DAY.test(date)) throw new Error('Bad date');
  let list = await sheets(t, date, c.env.DB);
  if (isCrew(t.role)) list = list.filter(s => s.person_id === t.personId);
  // Which of these vehicles still need their pre-trip today, by the company's own rules (pretrip.ts).
  if (date === localToday(t.company.timezone) && list.length) {
    const done = await checkedToday(t, date), rule = new Map((await t.db.prepare('SELECT u.id, u.pretrip, ut.pretrip type_pretrip FROM units u LEFT JOIN unit_types ut ON ut.code=u.type').all<any>()).results.map(u => [u.id, needsPretrip(u)]));
    for (const s of list) for (const x of s.stops) { x.pretrip_needed = rule.get(x.unit_id) ?? true; x.pretrip_done = done.get(x.unit_id) ?? null; }
  }
  return c.json({ date, sheets: list });
});
/** Build and send a day's day sheets. Used by the "Send to teams" button and the evening cron. */
export async function sendSheets(env: Env, t: Tenant, date: string) {
  const list = await sheets(t, date, env.DB);
  let pushed = 0; const notLinked: string[] = [];
  const evs: EventIn[] = [];
  for (const s of list) {
    const first = s.stops[0];
    if (s.user_id) {
      pushed += await pushToUser(env, s.user_id, { title: `Your day ${date}: ${s.stops.length} job${s.stops.length > 1 ? 's' : ''}`, body: `${first.start_at.slice(11)} ${first.unit_no} · ${first.customer ?? ''} ${first.lsd ?? ''}`.trim(), url: `/sheets/${date}?p=${s.person_id}` });
    } else notLinked.push(s.name);
    evs.push({ kind: 'sheet', actor: t.actor, title: `Day sheet for ${date} ${s.user_id ? 'sent to' : 'ready for'} ${s.name}`, body: s.stops.map((x: any) => `${x.start_at.slice(11)} ${x.unit_no} ${x.number ?? ''} ${x.customer ?? ''}`).join('\n'), links: [['person', s.person_id]] });
  }
  await logEvents(t.db, evs);
  return { sheets: list.length, pushed, notLinked };
}
ops.post('/sheets/send', async c => {
  const t = need(c, 'book');
  const { date } = await c.req.json<{ date: string }>();
  if (!DAY.test(date ?? '')) throw new Error('Bad date');
  return c.json(await sendSheets(c.env, t, date));
});

/** Monday from 7 where the company is: the weekly sales report, for companies that turned it on. */
export async function mondayReports(env: Env) {
  const cos = (await env.DB.prepare('SELECT * FROM companies').all<any>()).results, locked = await lockedCompanies(env);
  for (const co of cos) {
    if (locked.has(co.id)) continue;
    let settings = DEFAULT_SETTINGS; try { settings = { ...DEFAULT_SETTINGS, ...JSON.parse(co.settings || '{}') }; } catch { /* defaults */ } moneyIs(settings);
    const db = companyDb(env, co.db_binding);
    if (!settings.weeklySales || !db) continue;
    const now = localTime(co.timezone);
    if (now.weekday !== 'Mon' || now.time < '07:00' || now.time >= '12:00' || !await once(env, `monday:${co.id}:${now.day}`)) continue;
    await forCompany(co.id, () => mondaySalesReport(env, { company: { id: co.id, name: co.name, timezone: co.timezone }, role: 'owner', personId: null, customerId: null, viewing: null, db, settings, actor: 'Automatic (Monday)' }));
  }
}

/** Evening, from 7 where the company is: tomorrow's day sheets, for every company with automatic day sheets on. */
export async function eveningSheets(env: Env) {
  const cos = (await env.DB.prepare('SELECT * FROM companies').all<any>()).results, locked = await lockedCompanies(env);
  for (const co of cos) {
    if (locked.has(co.id)) continue;
    let settings = DEFAULT_SETTINGS; try { settings = { ...DEFAULT_SETTINGS, ...JSON.parse(co.settings || '{}') }; } catch { /* defaults */ } moneyIs(settings);
    if (!settings.autoSheets) continue;
    const db = companyDb(env, co.db_binding); if (!db) continue;
    const now = localTime(co.timezone);
    if (now.time < '19:00' || now.time >= '23:00' || !await once(env, `sheets:${co.id}:${now.day}`)) continue;
    const t: Tenant = { company: { id: co.id, name: co.name, timezone: co.timezone }, role: 'owner', personId: null, customerId: null, viewing: null, db, settings, actor: 'Automatic (evening)' };
    await sendSheets(env, t, addDays(localToday(co.timezone), 1));
  }
}

// ---------------- company settings + live pulse ----------------
/** Owner: everything the company keeps in Ops as one .zip (privacy promise: a copy within 30 days of asking; this is instant). */
ops.get('/settings/export', async c => {
  const t = need(c, 'admin'); const u = c.get('user') as User;
  if (t.role !== 'owner' || t.viewing) throw Object.assign(new Error('Only an owner, signed in as themselves, can export the company’s data.'), { status: 403 });
  if (isGuest(u) || t.settings.presentation) throw Object.assign(new Error('The demo company can’t be exported. Export works in your own company.'), { status: 403 });
  const { parts, filename, summary } = await exportArchive(c.env, t.company.id, u.name || u.email);
  console.info('company export', t.company.id, JSON.stringify({ ...summary, tables: Object.keys(summary.tables).length }));
  return new Response(new Blob(parts as unknown as BlobPart[]), { headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${filename}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
});
/** For the card in Settings: the company's currency, what its country suggests, and why it can't change when it can't. */
ops.get('/currency', async c => c.json(await currencyState(need(c, 'admin'))));
ops.patch('/settings', async c => {
  const t = need(c, 'admin');
  const b = await c.req.json<Partial<typeof DEFAULT_SETTINGS>>();
  const next = { ...t.settings };
  if (typeof b.autoSheets === 'boolean') next.autoSheets = b.autoSheets;
  if (typeof b.weeklySales === 'boolean') next.weeklySales = b.weeklySales;
  if (b.quoteSign && typeof b.quoteSign === 'object') next.quoteSign = tidyOnSign(b.quoteSign);
  let newTax: CompanyTax | null = null, askedTax = false;
  if ((b as any).tax !== undefined) {
    // Which tax the company charges (tax.ts). What was already sent keeps the tax it was made with.
    if (t.settings.presentation) throw new Error('The demo company stays on GST 5%.');
    const was = await companyTax(t); newTax = readTax((b as any).tax); askedTax = was.rate == null;
    (next as any).tax = newTax;
    if (!sameTax(was, newTax) || was.claim !== newTax.claim) await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Tax you charge: ${taxLabel(newTax) || 'none'}`, body: was.rate == null ? '' : `It was ${taxLabel(was) || 'none'}. Anything already sent keeps the tax it was made with.`, links: [] });
  }
  if ((b as any).currency !== undefined) {
    // The currency the company works in (companycurrency.ts): only while nothing has gone out in the old one.
    const was = currencyOf(t.settings), picked = await pickCurrency(t, (b as any).currency); Object.assign(next, picked);
    if (picked.currency !== was) { moneyIs(next); await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Currency: ${currencyName()} (${picked.currency})`, body: `It was ${currencyName(was)}. Nothing had gone out in it. Prices kept their numbers.`, links: [] }); }
  }
  if (typeof b.setupHidden === 'boolean') next.setupHidden = b.setupHidden;
  if ((b as any).webSearch && typeof (b as any).webSearch === 'object') {
    // Where Ask and the company's tools may search the web (web.ts webScope): open, listed sites only, ask first, or off. Owner only.
    if (t.role !== 'owner') throw new Error(`Only an owner picks where ${AGENT} searches.`);
    const w = (b as any).webSearch, mode = String(w.mode ?? ''), sites = [...new Set((Array.isArray(w.sites) ? w.sites : []).map(readSite))];
    if (!['open', 'sites', 'ask', 'off'].includes(mode)) throw new Error('Pick the whole web, listed sites, ask first, or off.');
    if (sites.includes('')) throw new Error('A site is a web address like supplier.com or supplier.com/catalog.');
    if (mode === 'sites' && !sites.length) throw new Error('Add at least one site, or pick another choice.');
    if (sites.length > 50) throw new Error('Up to 50 sites.');
    (next as any).webSearch = { mode, sites };
  }
  if ((b as any).liveKeepDays != null) {
    if (!KEEP_CHOICES.includes(Number((b as any).liveKeepDays))) throw new Error(`Keep live location for ${KEEP_CHOICES.join(', ')} days.`);
    next.liveKeepDays = Number((b as any).liveKeepDays);
  }
  if (b.details && typeof b.details === 'object') {
    const d: Record<string, string> = { ...(next.details ?? {}) };
    for (const k of DETAIL_FIELDS) if (typeof (b.details as any)[k] === 'string') d[k] = String((b.details as any)[k]).trim().slice(0, k === 'address' || k === 'terms' ? 400 : 120);
    next.details = d;
  }
  if ((b as any).menu && typeof (b as any).menu === 'object') {
    // The owner's menu: which screens are off the menu and the order inside each group. Menu only, never access.
    if (t.settings.presentation) throw new Error('The demo company keeps the standard menu.');
    const ok = (v: unknown) => Array.isArray(v) ? [...new Set(v.filter(x => typeof x === 'string' && /^\/[a-z][a-z/-]{0,30}$/.test(x)))].slice(0, 80) as string[] : [];
    const was: MenuPrefs = (next as any).menu, hidden = ok((b as any).menu.hidden).filter(x => !MENU_FIXED.includes(x));
    // A page loaded before the short menu sends only these two lists: what it shows again goes on the short menu too.
    (next as any).menu = menuAdd({ ...was, hidden, order: ok((b as any).menu.order) }, (was?.hidden ?? []).filter(x => !hidden.includes(x)));
  }
  if (Array.isArray(b.areasOff)) {
    if (t.settings.presentation) throw new Error('The demo company keeps every area on.');
    const was = next.areasOff ?? [];
    next.areasOff = AREAS.map(a => a[0]).filter(k => (b.areasOff as unknown[]).includes(k));
    // An area someone turns back on is an area they want to see.
    const back = was.filter(k => !next.areasOff!.includes(k));
    if (back.length) (next as any).menu = menuAdd((next as any).menu, back.flatMap(areaScreens));
  }
  if ((b as any).menuAdd != null || (b as any).menuRemove != null) {
    // Add and Take off (pages/Add.tsx, the Menu card, the setup assistant): one screen or a list, against the menu as saved.
    if (t.settings.presentation) throw new Error('The demo company keeps the standard menu.');
    const add = [(b as any).menuAdd ?? []].flat().filter((x: unknown) => typeof x === 'string' && screenOf(x)) as string[];
    if ((b as any).menuAdd != null && !add.length && !Array.isArray((b as any).menuAdd)) throw new Error('Pick a screen from the list.');
    (next as any).menu = menuAdd(menuRemove((next as any).menu, (b as any).menuRemove ?? []), add);
    // Adding a screen turns its area on, or it would sit on the menu and refuse to open.
    const areas = add.map(x => screenOf(x)!.area);
    if (next.areasOff?.length) next.areasOff = next.areasOff.filter(k => !areas.includes(k));
  }
  if ((b as any).menuNote === 'ok' || (b as any).menuNote === 'back') {
    // The owner's answer to "your menu is shorter" on Home: fine, or put everything back.
    const { moved = [], ...m } = ((next as any).menu ?? {}) as NonNullable<MenuPrefs>;
    (next as any).menu = (b as any).menuNote === 'back' ? menuAdd(m, moved) : m;
  }
  if (typeof (b as any).industry === 'string' && (b as any).industry !== (next as any).industry) {
    const ind = (b as any).industry;
    if (!INDUSTRIES.some(([k]) => k === ind)) throw new Error('Pick the kind of work from the list.');
    if (t.settings.presentation) throw new Error('The demo company stays as it is.');
    (next as any).industry = ind;
    // The short menu gets the tools that go with this kind of work.
    if (shortMenu((next as any).menu)) (next as any).menu = menuAdd((next as any).menu as NonNullable<MenuPrefs>, INDUSTRY_SCREENS[ind] ?? []);
    // Its starter unit types are added. Before any unit exists, the general starter types it doesn't list are taken off;
    // after that nothing is removed (the owner removes types on Fleet).
    // The setup assistant sends starterTypes:false: it adds the types the owner named, and tidies unused starters at Finish.
    const off = (b as any).starterTypes === false ? [] : await swapStarterTypes(t.db, ind, licenceClasses({ ...t.settings, ...b }, t.company.timezone));
    await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Kind of work: ${INDUSTRIES.find(i => i[0] === ind)![1]}`, body: off.length ? `Starter unit types taken off: ${off.join(', ')}` : '', links: [] });
  }
  if (typeof (b as any).timezone === 'string') {
    const tz = (b as any).timezone;
    if (!zoneOf(tz)) throw new Error('Pick a time zone from the list.');
    const to = (b as any).currency === undefined ? await currencyForZone(t, tz) : null;
    if (to) { (next as any).currency = to; moneyIs(next); await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Currency: ${currencyName()} (${to})`, body: 'It follows the country of the new time zone, because nothing had gone out yet. An owner can pick another under Settings.', links: [] }); }
    await c.env.DB.prepare('UPDATE companies SET timezone=? WHERE id=?').bind(tz, t.company.id).run();
  }
  if (b.profile && typeof b.profile === 'object') {
    const prof: Record<string, string> = { ...(next.profile ?? {}) };
    for (const k of PROFILE_FIELDS) if (typeof (b.profile as any)[k] === 'string') prof[k] = String((b.profile as any)[k]).slice(0, 1500);
    next.profile = prof;
  }
  if ((b as any).brand && typeof (b as any).brand === 'object') {
    const br: Record<string, string> = { ...(next.brand ?? {}) };
    for (const k of BRAND_FIELDS) if (typeof (b as any).brand[k] === 'string') br[k] = String((b as any).brand[k]).trim().slice(0, 1500);
    next.brand = br;
  }
  for (const k of ['dayStart', 'dayEnd', 'warnHours', 'maxHours', 'expiryWarnDays'] as const) if (b[k] != null && Number.isFinite(Number(b[k]))) next[k] = Number(b[k]);
  const bx = b as any;
  if (bx.pretripPhotos != null) { if (!['off', 'all', 'weight'].includes(String(bx.pretripPhotos))) throw new Error('Pre-trip photos are off, on every vehicle, or on vehicles over a weight.'); (next as any).pretripPhotos = bx.pretripPhotos; }
  if (bx.pretripPhotoKg != null) { const kg = Math.round(Number(bx.pretripPhotoKg)); if (!(kg >= 500 && kg <= 80000)) throw new Error('Enter the weight in kilograms, between 500 and 80,000.'); (next as any).pretripPhotoKg = kg; }
  if (next.dayEnd <= next.dayStart || next.maxHours < next.warnHours) throw new Error('Those hours do not make sense together.');
  await c.env.DB.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify(next), t.company.id).run();
  if (newTax && askedTax) await fillDrafts(t, newTax);   // drafts started before anyone had said
  return c.json({ settings: next });
});
// The board polls this every few seconds: when the last event changes, someone else changed something.
ops.get('/pulse', async c => {
  const t = T(c);
  const e = await t.db.prepare('SELECT id, title, actor, at FROM events ORDER BY id DESC LIMIT 1').first<any>();
  return c.json({ v: e?.id ?? 0, title: e?.title ?? '', actor: e?.actor ?? '', at: e?.at ?? '' });
});

// ---------------- import ----------------
async function readSource(b: { csv?: string; url?: string }) {
  const text = b.url ? await fetchSheet(b.url) : String(b.csv ?? '');
  if (text.length > 30_000_000) throw new Error('That file is too big (30 MB max). Split it in two and import both.');
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('No rows found. The first row should be the column names.');
  const h = headerAt(rows);
  const body = rows.slice(h + 1).filter(r => r.some(Boolean));
  if (body.length > 10_000) throw new Error('That list has more than 10,000 rows. Split it and import each part.');
  return { headers: rows[h], body, first: h + 2 };
}

/** Customers from another system's export: new ones are added whole; one already here only gets what it is missing. */
async function buildCustomers(t: Tenant, b: { csv?: string; url?: string; map?: Record<string, number> }) {
  const { headers, body, first } = await readSource(b);
  const map = b.map ?? autoMap('customers', headers).map;
  const rows = customerRows(headers, body, map, first);
  const have = new Set((await t.db.prepare('SELECT LOWER(name) n FROM customers').all<any>()).results.map(x => x.n));
  for (const r of rows) r.exists = have.has(r.rec.name.toLowerCase());
  return { headers, map, rows };
}
/** The preview sends the first rows and every problem row, not a thousand-row table. */
const SHOW = 200;
function customerPreview(p: { headers: string[]; map: Record<string, number>; rows: CustomerRow[] }) {
  const ok = p.rows.filter(r => !r.errors.length);
  return { headers: p.headers, map: p.map, tickets: {}, fields: FIELDS.customers, newTypes: [], newYards: [],
    rows: [...p.rows.filter(r => r.errors.length).slice(0, 50), ...ok.slice(0, SHOW)],
    totals: { ready: ok.length, errors: p.rows.length - ok.length, exists: ok.filter(r => r.exists).length, contacts: ok.reduce((n, r) => n + r.rec.contacts.length, 0), sites: ok.reduce((n, r) => n + r.rec.sites.length, 0), shown: Math.min(ok.length, SHOW) } };
}
async function commitCustomers(t: Tenant, rows: CustomerRow[]) {
  const now = nowIso(), st: D1PreparedStatement[] = [], evs: EventIn[] = [];
  const all = (q: string) => t.db.prepare(q).all<any>().then(r => r.results);
  const [cus, cts, sts] = await Promise.all([all('SELECT id, name, billing_email, notes FROM customers'), all('SELECT customer_id, name, email FROM contacts'), all('SELECT customer_id, name, lsd FROM sites')]);
  const cur = new Map(cus.map(x => [String(x.name).toLowerCase(), x])); const low = (s: unknown) => String(s ?? '').trim().toLowerCase();
  const group = (list: any[]) => { const m = new Map<string, any[]>(); for (const x of list) (m.get(x.customer_id) ?? m.set(x.customer_id, []).get(x.customer_id)!).push(x); return m; };
  const contactsOf = group(cts), sitesOf = group(sts);
  let created = 0, updated = 0, contacts = 0, sites = 0, unchanged = 0;
  for (const { rec } of rows) {
    const ex = cur.get(low(rec.name)); const cid = ex?.id ?? `cu-${slug(rec.name) || 'customer'}-${crypto.randomUUID().slice(0, 8)}`;
    const newContacts = rec.contacts.filter(x => !(contactsOf.get(cid) ?? []).some(y => low(y.name) === low(x.name) || (x.email && low(y.email) === low(x.email))));
    const newSites = rec.sites.filter(x => !(sitesOf.get(cid) ?? []).some(y => (x.lsd && low(y.lsd) === low(x.lsd)) || low(y.name) === low(x.name)));
    if (!ex) {
      st.push(t.db.prepare(`INSERT INTO customers (id,name,operator_key,msa_status,rate_note,billing_email,notes,created_at) VALUES (?,?,'','none','',?,?,?)`).bind(cid, rec.name, rec.billing_email, rec.notes, now));
      evs.push({ kind: 'import', actor: t.actor, title: `${rec.name} imported`, body: [newContacts.length && `${newContacts.length} contact${newContacts.length === 1 ? '' : 's'}`, newSites.length && `${newSites.length} site${newSites.length === 1 ? '' : 's'}`].filter(Boolean).join(', '), links: [['customer', cid]] });
      created++;
    } else {
      // What a person typed here stays. Only blanks are filled, and the version before is kept.
      const set = Object.entries({ billing_email: rec.billing_email, notes: rec.notes }).filter(([k, v]) => v && !low(ex[k]));
      if (!set.length && !newContacts.length && !newSites.length) { unchanged++; continue; }
      if (set.length) { await keepVersion(t.db, 'customers', cid, 'edit', t.actor, 'Import'); st.push(t.db.prepare(`UPDATE customers SET ${set.map(([k]) => `${k}=?`).join(',')} WHERE id=?`).bind(...set.map(x => x[1]), cid)); }
      evs.push({ kind: 'import', actor: t.actor, title: `${rec.name} filled in from import`, body: [...set.map(x => x[0].replace('_', ' ')), newContacts.length && `${newContacts.length} new contacts`, newSites.length && `${newSites.length} new sites`].filter(Boolean).join(', '), links: [['customer', cid]] });
      updated++;
    }
    for (const x of newContacts) { st.push(t.db.prepare('INSERT INTO contacts (id,customer_id,name,role,phone,email) VALUES (?,?,?,?,?,?)').bind(id('ct'), cid, x.name, x.role, x.phone, x.email)); contacts++; }
    for (const x of newSites) { st.push(t.db.prepare(`INSERT INTO sites (id,customer_id,name,lsd,facility_id,lat,lon,access_notes) VALUES (?,?,?,?,'',NULL,NULL,?)`).bind(id('s'), cid, x.name, x.lsd, x.access)); sites++; }
  }
  for (let i = 0; i < st.length; i += 100) await t.db.batch(st.slice(i, i + 100));
  await logEvents(t.db, evs);
  return { created, updated, unchanged, contacts, sites };
}

/** An Excel file as CSV, one per visible sheet. Read in memory and dropped. */
ops.post('/import/read', async c => {
  need(c, 'import');
  const b = await c.req.json<{ data?: string }>();
  const m = /^data:[^;,]*;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data ?? ''));
  if (!m) throw new Error('Pick an Excel file to read.');
  if (m[1].length > XLSX_MAX * 1.4) throw new Error('That workbook is over 25 MB. Keep the one sheet you need and save it as its own file.');
  return c.json({ sheets: readXlsx(new Uint8Array(Buffer.from(m[1], 'base64'))).map(s => ({ name: s.name, rows: Math.max(0, s.rows.length - 1), csv: toCsv(s.rows) })) });
});

async function buildImport(t: Tenant, kind: 'units' | 'people', b: { csv?: string; url?: string; map?: Record<string, number>; tickets?: Record<string, number> }, words?: Vocab) {
  const { headers, body, first } = await readSource(b);
  const auto = autoMap(kind, headers);
  const map = b.map ?? auto.map, tix = b.tickets ?? auto.tickets;
  const types = (await t.db.prepare('SELECT code,label FROM unit_types').all<any>()).results;
  const yards = (await t.db.prepare('SELECT id,name FROM yards').all<any>()).results;
  const get = (r: string[], k: string) => map[k] != null && map[k] >= 0 ? (r[map[k]] ?? '').trim() : '';
  const yardFor = (s: string) => { if (!s) return { id: null, isNew: false }; const y = yards.find(y => y.name.toLowerCase().startsWith(s.toLowerCase()) || s.toLowerCase().startsWith(y.name.toLowerCase().replace(/ yard$/, '')) || y.id === s.toLowerCase()); return y ? { id: y.id, isNew: false } : { id: slug(s), isNew: true, name: /yard/i.test(s) ? s : `${s} yard` }; };
  const newTypes = new Map<string, string>(), newYards = new Map<string, string>();
  const rows = body.map((r, i) => {
    const errors: string[] = [], warns: string[] = [];
    if (kind === 'units') {
      const rawType = get(r, 'type');
      let type = typeFromText(rawType, types);
      if (!type && rawType) { type = slug(rawType); newTypes.set(type, rawType); warns.push(`New type "${rawType}": set its licence and certificates after import`); }
      const y = yardFor(get(r, 'yard')); if (y.isNew) newYards.set(y.id!, (y as any).name);
      const statusRaw = get(r, 'status').toLowerCase();
      const status = /shop|repair|down/.test(statusRaw) ? 'in_shop' : /out|oos|parked/.test(statusRaw) ? 'out_of_service' : /sold|retir|scrap/.test(statusRaw) ? 'retired' : 'active';
      const rec: any = { unit_no: get(r, 'unit_no'), type, make: get(r, 'make'), model: get(r, 'model'), year: numOrNull(get(r, 'year').replace(/\D/g, '')), vin: get(r, 'vin').toUpperCase(), plate: get(r, 'plate').toUpperCase(), yard_id: y.id, status,
        reg_expiry: parseDate(get(r, 'reg_expiry')), cvip_expiry: parseDate(get(r, 'cvip_expiry')), odometer_km: numOrNull(get(r, 'odometer_km').replace(/[^\d.]/g, '')), engine_hours: numOrNull(get(r, 'engine_hours').replace(/[^\d.]/g, '')),
        service_due_date: parseDate(get(r, 'service_due_date')), capacity: get(r, 'capacity'), notes: get(r, 'notes') };
      if (!rec.unit_no) errors.push('No unit number');
      if (!rec.type) errors.push('No type');
      if (get(r, 'cvip_expiry') && !rec.cvip_expiry) warns.push(`inspection date "${get(r, 'cvip_expiry')}" not understood`);
      const today = localToday(t.company.timezone);
      if (rec.cvip_expiry && rec.cvip_expiry < today) warns.push(`inspection expired ${rec.cvip_expiry}: it can't be booked until renewed`);
      if (rec.reg_expiry && rec.reg_expiry < today) warns.push(`Registration expired ${rec.reg_expiry}`);
      if (rec.vin && rec.vin.length !== 17) warns.push('VIN is not 17 characters');
      return { line: i + first, rec, errors, warns };
    }
    const name = get(r, 'name') || [get(r, 'first'), get(r, 'last')].filter(Boolean).join(' ');
    const lic = get(r, 'licence');
    const cls = numOrNull(lic.match(/[1-7]/)?.[0] ?? '');
    const air = /q|air/i.test(lic.replace(/class/i, '')) || yes(get(r, 'air_brake'));
    const y = yardFor(get(r, 'yard')); if (y.isNew) newYards.set(y.id!, (y as any).name);
    const certs: { name: string; expires: string | null }[] = [];
    for (const [tname, col] of Object.entries(tix)) {
      const v = (r[col] ?? '').trim(); if (!v || /^(n|no|none|-|n\/a)$/i.test(v)) continue;
      const d = parseDate(v);
      if (d || yes(v)) certs.push({ name: tname, expires: d }); else warns.push(`${tname}: "${v}" not understood`);
    }
    for (const part of get(r, 'tickets').split(/[;,|\n]+/).map(s => s.trim()).filter(Boolean)) {
      const k = KNOWN_TICKETS.find(([, re]) => re.test(part));
      const d = parseDate(part.match(/\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}/)?.[0] ?? '');
      const nm = k?.[0] ?? part.replace(/\(.*\)|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}/g, '').trim();
      if (nm && !certs.some(c => c.name === nm)) certs.push({ name: nm, expires: d });
    }
    const rec: any = { name, position: get(r, 'position'), yard_id: y.id, phone: get(r, 'phone'), email: get(r, 'email').toLowerCase(), licence_class: cls, air_brake: air ? 1 : 0, licence_expiry: parseDate(get(r, 'licence_expiry')), certs };
    if (!name) errors.push('No name');
    if (lic && !cls) warns.push(`Licence "${lic}" not understood`);
    if (!lic) warns.push((words ?? vocab(t.settings)).oil ? 'No licence class: they can only be booked as a helper' : "No driver's licence class: they can only go out as a helper");
    const today = localToday(t.company.timezone);
    for (const c of certs.filter(c => c.expires && c.expires < today)) warns.push(`${c.name} expired ${c.expires}`);
    return { line: i + first, rec, errors, warns };
  });
  const existing = kind === 'units'
    ? new Set((await t.db.prepare('SELECT unit_no FROM units').all<any>()).results.map(x => x.unit_no))
    : new Set((await t.db.prepare('SELECT LOWER(name) n FROM people').all<any>()).results.map(x => x.n));
  for (const r of rows) (r as any).exists = kind === 'units' ? existing.has(r.rec.unit_no) : existing.has(String(r.rec.name).toLowerCase());
  const v = words ?? vocab(t.settings);
  // Column names in the company's words: a heating company's staff list has a shop, a driver's licence and certificates.
  const fields = v.oil ? FIELDS[kind] : FIELDS[kind].map((f: any) => ({ ...f, label: f.key === 'yard' ? capWord(v.yard) : f.key === 'licence' ? v.licence : f.key === 'cvip_expiry' ? 'Inspection expiry' : f.key === 'tickets' ? 'Certificates (list)' : f.label }));
  return { headers, map, tickets: tix, fields, rows, newTypes: [...newTypes].map(([code, label]) => ({ code, label })), newYards: [...newYards].map(([id, name]) => ({ id, name })), sampleRows: body.slice(0, 3) };
}

ops.post('/import/preview', async c => {
  const t = need(c, 'import');
  const b = await c.req.json<any>();
  if (!isKind(b.kind)) throw new Error('Import a fleet, staff or customer list.');
  if (b.kind === 'customers') need(c, 'customers.write');
  if (b.kind === 'customers') return c.json(customerPreview(await buildCustomers(t, b)));
  return c.json(await buildImport(t, b.kind, b, await setupVocab(c.env, t)));
});
ops.post('/import/commit', async c => {
  const t = need(c, 'import');
  const b = await c.req.json<any>();
  if (!isKind(b.kind)) throw new Error('Import a fleet, staff or customer list.');
  if (b.kind === 'customers') {
    need(c, 'customers.write');
    const all = await buildCustomers(t, b), ready = all.rows.filter(r => !r.errors.length);
    const r = await commitCustomers(t, ready);
    await markTool(t, b.tool, 'import', `${ready.length} customer${ready.length === 1 ? '' : 's'}`);
    return c.json({ ...r, skipped: all.rows.length - ready.length });
  }
  const kind = b.kind;
  const p = await buildImport(t, kind, b, await setupVocab(c.env, t));
  const good = p.rows.filter(r => !r.errors.length);
  const now = nowIso(); const st: D1PreparedStatement[] = [];
  for (const y of p.newYards) st.push(t.db.prepare('INSERT OR IGNORE INTO yards (id,name,address,lat,lon,sample) VALUES (?,?,?,NULL,NULL,0)').bind(y.id, y.name, ''));
  for (const ty of p.newTypes) st.push(t.db.prepare('INSERT OR IGNORE INTO unit_types (code,label,licence_class,air_brake,tickets,crew_size,powered,sort) VALUES (?,?,?,0,?,1,1,70)').bind(ty.code, ty.label, licenceClasses(t.settings, t.company.timezone) ? 5 : 0, '[]'));
  const evs: EventIn[] = [];
  let created = 0, updated = 0;
  if (kind === 'units') {
    const cur = new Map((await t.db.prepare('SELECT id,unit_no FROM units').all<any>()).results.map(x => [x.unit_no, x.id]));
    for (const { rec } of good) {
      const ex = cur.get(rec.unit_no);
      if (ex) {
        const keys = Object.keys(rec).filter(k => k !== 'unit_no' && rec[k] != null && rec[k] !== '');
        await keepVersion(t.db, 'units', ex, 'edit', t.actor, 'Import');
        st.push(t.db.prepare(`UPDATE units SET ${keys.map(k => `${k}=?`).join(',')}, sample=0, updated_at=? WHERE id=?`).bind(...keys.map(k => rec[k]), now, ex));
        evs.push({ kind: 'import', actor: t.actor, title: `${rec.unit_no} updated from import`, body: keys.join(', '), links: [['unit', ex]] }); updated++;
      } else {
        const uid = id('u'); cur.set(rec.unit_no, uid);
        st.push(t.db.prepare(`INSERT INTO units (id,unit_no,type,make,model,year,vin,plate,yard_id,status,status_note,reg_expiry,cvip_expiry,odometer_km,engine_hours,service_interval_days,service_due_date,capacity,notes,last_service_km,last_service_hours,sample,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,'',?,?,?,?,90,?,?,?,?,?,0,?,?)`)
          .bind(uid, rec.unit_no, rec.type, rec.make, rec.model, rec.year, rec.vin, rec.plate, rec.yard_id, rec.status, rec.reg_expiry, rec.cvip_expiry, rec.odometer_km, rec.engine_hours, rec.service_due_date, rec.capacity, rec.notes, rec.odometer_km, rec.engine_hours, now, now));
        evs.push({ kind: 'import', actor: t.actor, title: `${rec.unit_no} imported`, body: [rec.make, rec.model, rec.year].filter(Boolean).join(' '), links: [['unit', uid]] }); created++;
      }
    }
  } else {
    const cur = new Map((await t.db.prepare('SELECT id,LOWER(name) n FROM people').all<any>()).results.map(x => [x.n, x.id])), existed = new Set(cur.values());
    for (const { rec } of good) {
      const k = rec.name.toLowerCase();
      let pid = cur.get(k);
      const { certs, ...fields } = rec;
      if (pid) {
        const keys = Object.keys(fields).filter(f => fields[f] != null && fields[f] !== '');
        if (existed.has(pid)) await keepVersion(t.db, 'people', pid, 'edit', t.actor, 'Import');
        st.push(t.db.prepare(`UPDATE people SET ${keys.map(f => `${f}=?`).join(',')}, sample=0, updated_at=? WHERE id=?`).bind(...keys.map(f => fields[f]), now, pid)); updated++;
        evs.push({ kind: 'import', actor: t.actor, title: `${rec.name} updated from import`, body: keys.join(', '), links: [['person', pid]] });
      } else {
        pid = id('p'); cur.set(k, pid); created++;
        st.push(t.db.prepare(`INSERT INTO people (id,name,position,yard_id,phone,email,licence_class,air_brake,licence_expiry,status,on_call,notes,sample,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,'active','','',0,?,?)`)
          .bind(pid, rec.name, rec.position, rec.yard_id, rec.phone, rec.email, rec.licence_class, rec.air_brake, rec.licence_expiry, now, now));
        evs.push({ kind: 'import', actor: t.actor, title: `${rec.name} imported`, body: `${rec.position || 'No position'} · ${rec.licence_class ? `Class ${rec.licence_class}${rec.air_brake ? ' + air brake' : ''}` : 'no licence class'} · ${certs.length} ticket${certs.length === 1 ? '' : 's'}`, links: [['person', pid]] });
      }
      for (const cr of certs) {
        st.push(t.db.prepare('DELETE FROM certifications WHERE person_id=? AND LOWER(name)=LOWER(?)').bind(pid, cr.name));
        st.push(t.db.prepare('INSERT INTO certifications (id,person_id,name,issued,expires) VALUES (?,?,?,NULL,?)').bind(id('c'), pid, cr.name, cr.expires));
      }
    }
  }
  for (let i = 0; i < st.length; i += 100) await t.db.batch(st.slice(i, i + 100));
  await logEvents(t.db, evs);
  await markTool(t, b.tool, 'import', kind === 'units' ? `${good.length} vehicle${good.length === 1 ? '' : 's'}` : good.length === 1 ? '1 person' : `${good.length} people`);
  return c.json({ created, updated, skipped: p.rows.length - good.length, newTypes: p.newTypes, newYards: p.newYards });
});

ops.get('/import/template/:kind', async c => {
  const kind = c.req.param('kind'), t0 = T(c), v = t0 ? await setupVocab(c.env, t0) : vocab(undefined);
  // Outside the oilfield the example rows are a service van and a tech, with the certificates most trades keep.
  const csv = !v.oil && kind === 'people'
    ? `Name,Position,${capWord(v.yard)},Phone,Email,Driver's licence class,Licence expiry,First Aid expiry,WHMIS expiry,Working at Heights expiry\nJane Doe,Service technician,Main ${v.yard},902-555-0100,,5,2029-04-30,2027-02-15,2028-01-10,2027-09-01\n`
    : !v.oil && kind !== 'customers'
    ? `Unit #,Type,Make,Model,Year,VIN,Plate,${capWord(v.yard)},Status,Registration expiry,Inspection expiry,Odometer km,Next service,Notes\nV-12,Service ${v.vehicle},Ford,Transit 250,2023,,,Main ${v.yard},Active,2027-03-31,2027-05-15,64000,2027-01-20,\n`
    : kind === 'customers'
    ? !t0 || countryOf(t0.company.timezone) === 'CA' ? 'Customer name,Contact name,Job title,Phone,Email,Billing email,Site name,Address,City,Province,Postal code,Notes\nBirchwood Condos,Jane Doe,Property manager,902-555-0100,jane@birchwood.example,ap@birchwood.example,Building A,1200 Example Street,Halifax,NS,B3H 0A0,Gate code at the office\n'
      : countryOf(t0.company.timezone) === 'US' ? 'Customer name,Contact name,Job title,Phone,Email,Billing email,Site name,Address,City,State,ZIP code,Notes\nBirchwood Condos,Jane Doe,Property manager,415-555-0100,jane@birchwood.example,ap@birchwood.example,Building A,1200 Example Street,Springfield,IL,62701,Gate code at the office\n'
      : `Customer name,Contact name,Job title,Phone,Email,Billing email,Site name,Address,City,Region,Postal code,Country,Notes\nBirchwood Flats,Jane Doe,Property manager,,jane@birchwood.example,ap@birchwood.example,Building A,1 Example Street,Example Town,,,${countryName(countryOf(t0.company.timezone)).replace(/,/g, '')},Gate code at the office\n`
    : kind === 'people'
    ? 'Name,Position,Location,Phone,Email,Licence class,Air brake,Licence expiry,H2S Alive expiry,First Aid expiry,TDG expiry,WHMIS expiry,Ground Disturbance 201 expiry\nJane Doe,Vac operator,Drayton Valley,902-555-0100,,3,Y,2029-04-30,2027-06-01,2027-02-15,2028-01-10,2026-12-31,\n'
    : 'Unit #,Type,Make,Model,Year,VIN,Plate,Location,Status,Registration expiry,inspection expiry,Odometer km,Engine hours,Next service,Capacity,Notes\nV-110,Vac truck,Kenworth,T880,2023,,,Drayton Valley,Active,2027-03-31,2027-05-15,182000,6100,2027-01-20,16 m³,\n';
  return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${kind === 'customers' ? 'customer' : kind === 'people' ? 'crew' : 'fleet'}-template.csv"` } });
});

// ---------------- AI access: what the assistant may use, per role and per person ----------------
export const AI_AREAS: [string, string][] = [['fleet', 'Board, vehicles and day sheets'], ['people', 'People, certificates and hours'], ['customers', 'Customers and jobs'], ['business', 'Owner numbers (revenue, utilization)'], ['inbox', 'Company email'], ['spend', 'Fuel and card spend'], ['billing', 'Work orders and invoices'], ['safety', 'Safety forms, incidents and trips'], ['time', 'Timesheets and hours'], ['sales', 'Sales pipeline'], ['field', 'Field record: clock taps, photos, equipment and stock'], ['portal', 'Customer portal (their own jobs)'], ['custom', 'Your own categories (only the ones each person can see)'], ['web', 'Looking things up on the web (only the question goes out, never your records)']];
const AI_DEFAULT: Record<string, string[]> = {
  owner: ['fleet', 'people', 'customers', 'business', 'inbox', 'spend', 'billing', 'safety', 'time', 'sales', 'field', 'custom'], dispatcher: ['fleet', 'people', 'customers', 'business', 'inbox', 'billing', 'safety', 'time', 'field', 'custom'],
  office: ['fleet', 'people', 'customers', 'business', 'inbox', 'spend', 'billing', 'safety', 'time', 'sales', 'field', 'custom'], sales: ['fleet', 'customers', 'sales', 'time', 'field', 'custom'], field: ['fleet', 'billing', 'safety', 'time', 'field', 'custom'], supervisor: ['fleet', 'billing', 'safety', 'time', 'field', 'custom'], manager: ['fleet', 'people', 'customers', 'business', 'spend', 'billing', 'safety', 'time', 'field', 'custom'], customer: ['portal'],
};
const AREA_ADDED = { custom: '2026-12-11T18:00:00Z', web: '2026-12-17T12:00:00Z' };
for (const r of Object.keys(AI_DEFAULT)) if (r !== 'customer') AI_DEFAULT[r].push('web');
async function effectivePolicy(t: Tenant, userId: string) {
  const rows = (await t.db.prepare(`SELECT * FROM ai_policy WHERE (scope='user' AND key=?) OR (scope='role' AND key=?)`).bind(userId, t.role).all<any>().catch(() => ({ results: [] as any[] }))).results;
  const u = rows.find(r => r.scope === 'user'), r = rows.find(x => x.scope === 'role');
  const pick = u ?? r;
  // Areas added after an owner saved a list were never theirs to choose: they follow the default until the list is saved again.
  const areas = pick ? JSON.parse(pick.areas || '[]') as string[] : AI_DEFAULT[t.role] ?? [];
  for (const [k, at] of Object.entries(AREA_ADDED)) if (pick && String(pick.updated_at ?? '') < at && (AI_DEFAULT[t.role] ?? []).includes(k) && !areas.includes(k)) areas.push(k);
  return { enabled: pick ? !!pick.enabled : true, areas, from: u ? 'person' : r ? 'role' : 'default' };
}
ops.get('/ai-policy/me', async c => { const t = T(c); return c.json(await effectivePolicy(t, (c.get('user') as User).id)); });
ops.get('/ai-policy', async c => {
  const t = need(c, 'admin');
  const rows = (await t.db.prepare('SELECT * FROM ai_policy').all<any>()).results;
  const members = (await c.env.DB.prepare(`SELECT u.id, u.name, m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=?${demoMembers(t)} AND u.id NOT LIKE 'guest-%' ORDER BY m.role, u.name`).bind(t.company.id).all<any>()).results;
  const roles = Object.keys(AI_DEFAULT).map(role => { const r = rows.find(x => x.scope === 'role' && x.key === role); return { role, enabled: r ? !!r.enabled : true, areas: r ? JSON.parse(r.areas) : AI_DEFAULT[role], custom: !!r }; });
  const users = members.map(m => { const r = rows.find(x => x.scope === 'user' && x.key === m.id); return { ...m, override: r ? { enabled: !!r.enabled, areas: JSON.parse(r.areas) } : null }; });
  return c.json({ areas: AI_AREAS, roles, users });
});
ops.put('/ai-policy', async c => {
  const t = need(c, 'admin');
  const b = await c.req.json<{ scope: string; key: string; enabled?: boolean; areas?: string[]; clear?: boolean }>();
  if (!['role', 'user'].includes(b.scope) || !b.key) throw new Error('Bad policy');
  if (b.clear) { await t.db.prepare('DELETE FROM ai_policy WHERE scope=? AND key=?').bind(b.scope, b.key).run(); return c.json({ ok: true }); }
  const areas = (b.areas ?? []).filter(a => AI_AREAS.some(([k]) => k === a));
  await t.db.prepare('INSERT OR REPLACE INTO ai_policy (scope,key,enabled,areas,updated_at) VALUES (?,?,?,?,?)').bind(b.scope, b.key, b.enabled === false ? 0 : 1, JSON.stringify(areas), nowIso()).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `AI access changed for ${b.scope === 'role' ? `role ${b.key}` : 'a team member'}`, body: b.enabled === false ? 'Assistant turned off' : `Can use: ${areas.join(', ') || 'nothing'}`, links: [] });
  return c.json({ ok: true });
});

// A job with no site of its own is placed at its customer's site when the customer has exactly one site with a location
// (labelled "customer's site" on the Board map). With several sites there is no honest guess, so it stays unpinned.
// ---------------- vehicle GPS ----------------
ops.get('/gps', async c => {
  const t = T(c);
  const { telematicsSource, refreshDemoPositions } = await import('../connectors/gps');
  const src = await telematicsSource(t);
  if (!src) return c.json({ source: { provider: 'board', status: 'board' }, units: await boardPositions(t) });
  const clock = src.status === 'demo' ? await refreshDemoPositions(t) : null;
  const rows = (await t.db.prepare(`SELECT p.*, u.unit_no, u.type FROM unit_positions p JOIN units u ON u.id=p.unit_id WHERE u.status<>'retired'`).all<any>()).results;
  // Vehicles the GPS account doesn't report (no device yet) still show where the board puts them, marked as such.
  const have = new Set(rows.map((r: any) => r.unit_id));
  const rest = (await boardPositions(t)).filter(p => !have.has(p.unit_id)).map(p => ({ ...p, from_board: true }));
  return c.json({ source: { provider: src.provider, status: src.status }, clock, units: [...rows, ...rest] });
});

/** With no GPS account connected, each vehicle is where the board puts it: on its job site while a booking runs,
 *  otherwise at its location. Shown as "from the board", never as live GPS (finding 4: the map was empty without Samsara). */
async function boardPositions(t: Tenant) {
  const db = t.db; const day = localToday(t.company.timezone); const now = localNowTz(t.company.timezone);
  const [units, yards, bks] = await Promise.all([
    db.prepare(`SELECT id, unit_no, type, status, yard_id FROM units WHERE status<>'retired'`).all<any>().then(r => r.results),
    db.prepare('SELECT id, name, lat, lon FROM yards WHERE lat IS NOT NULL').all<any>().then(r => r.results),
    db.prepare(`SELECT b.unit_id, b.start_at, b.end_at, j.number, s.name site, s.lat, s.lon FROM bookings b JOIN jobs j ON j.id=b.job_id LEFT JOIN sites s ON s.id=COALESCE(j.site_id, (SELECT MIN(x.id) FROM sites x WHERE x.customer_id=j.customer_id AND x.lat IS NOT NULL HAVING COUNT(*)=1)) WHERE b.kind='job' AND b.unit_id IS NOT NULL AND b.start_at < ? AND b.end_at > ? ORDER BY b.start_at`).bind(`${day}T23:59`, `${day}T00:00`).all<any>().then(r => r.results),
  ]);
  const out: any[] = [];
  // A vehicle with no location set (common right after self-setup) belongs to the company's only or busiest location.
  const count = (id: string) => units.filter(u => u.yard_id === id).length;
  const home = yards.length ? yards.slice().sort((a, b) => count(b.id) - count(a.id))[0] : null;
  for (const u of units) {
    const y = yards.find(x => x.id === u.yard_id) ?? home;
    const on = bks.find(b => b.unit_id === u.id && b.start_at <= now && b.end_at > now);
    const down = ['pending', 'out_of_service', 'repair_on_site', 'in_shop'].includes(u.status);
    // On a booking with a site location: on the site. On a booking whose site has no location yet: at its location, still "booked".
    if (on && !down && on.lat != null) out.push({ unit_id: u.id, unit_no: u.unit_no, type: u.type, lat: Number(on.lat) + 0.0004, lon: Number(on.lon) + 0.0005, speed_kmh: 0, status: 'booked', place: `${on.number} · ${on.site}` });
    else if (y) out.push({ unit_id: u.id, unit_no: u.unit_no, type: u.type, lat: Number(y.lat), lon: Number(y.lon), speed_kmh: 0, status: down ? 'down' : on ? 'booked' : 'at location', place: on ? `${on.number} · site has no location, shown at ${y.name}` : y.name });
  }
  // Vehicles at the same location or site would sit on one pin: spread them on a small ring around it (about 150 m).
  const groups = new Map<string, any[]>();
  for (const p of out) { const k = `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`; groups.set(k, [...(groups.get(k) ?? []), p]); }
  for (const g of groups.values()) if (g.length > 1) g.forEach((p, i) => { const a = (2 * Math.PI * i) / g.length, r = 0.0012 + 0.0002 * g.length; p.lat += r * Math.sin(a); p.lon += (r * Math.cos(a)) / Math.cos(p.lat * Math.PI / 180); });
  return out;
}

// ---------------- unit types (what each type needs from its operator) ----------------
ops.patch('/types/:code', async c => {
  const t = need(c, 'fleet.write');
  const b = await c.req.json<any>();
  const cur = await t.db.prepare('SELECT * FROM unit_types WHERE code=?').bind(c.req.param('code')).first<any>();
  if (!cur) throw new Error('Unknown type');
  const tickets = Array.isArray(b.tickets) ? JSON.stringify(b.tickets.map((x: unknown) => str(x, 60)).filter(Boolean)) : cur.tickets;
  await t.db.prepare('UPDATE unit_types SET label=?, licence_class=?, air_brake=?, tickets=?, crew_size=?, powered=?, pretrip=?, pretrip_items=? WHERE code=?')
    .bind(str(b.label ?? cur.label, 60), Math.min(7, Math.max(0, Number(b.licence_class ?? cur.licence_class) || 0)), b.air_brake ?? cur.air_brake ? 1 : 0, tickets, Math.min(60, Math.max(0, Number(b.crew_size ?? cur.crew_size))), b.powered ?? cur.powered ? 1 : 0, b.pretrip ?? cur.pretrip ? 1 : 0, 'pretrip_items' in b ? JSON.stringify(cleanItems(b.pretrip_items)) : cur.pretrip_items, cur.code).run();
  return c.json({ ok: true });
});

// ---------------- customer portal ----------------
// Everything here is filtered to the signed-in customer. No staff phone numbers, rates or internal notes.
const CUSTOMER_KINDS = ['created', 'booked', 'status', 'ticket', 'request'];
ops.get('/portal', async c => {
  const t = need(c, 'portal'); const db = t.db; const cid = t.customerId!; const today = localToday(t.company.timezone);
  const cu = await db.prepare('SELECT id,name,msa_status FROM customers WHERE id=?').bind(cid).first<any>();
  if (!cu) throw new Error('Customer not found');
  const [sites, jobs, crew, events, tickets] = await Promise.all([
    db.prepare('SELECT id,name,lsd,facility_id,lat,lon FROM sites WHERE customer_id=? ORDER BY name').bind(cid).all<any>().then(r => r.results),
    db.prepare(`SELECT j.id,j.number,j.title,j.scope,j.status,j.priority,j.req_date,j.req_start,j.hours,j.po,j.needs,s.name site_name,s.lsd FROM jobs j LEFT JOIN sites s ON s.id=j.site_id WHERE j.customer_id=? ORDER BY j.req_date DESC, j.req_start DESC LIMIT 120`).bind(cid).all<any>().then(r => r.results),
    db.prepare(`SELECT b.job_id, b.start_at, b.end_at, u.unit_no, u.type, (SELECT GROUP_CONCAT(p.name, ', ') FROM crew cr JOIN people p ON p.id=cr.person_id WHERE cr.booking_id=b.id) crew FROM bookings b JOIN units u ON u.id=b.unit_id JOIN jobs j ON j.id=b.job_id WHERE j.customer_id=?`).bind(cid).all<any>().then(r => r.results),
    timeline(db, 'customer', cid, 80),
    db.prepare(`SELECT id, work_date, location, amount, status, description FROM tickets WHERE UPPER(customer) LIKE ? ORDER BY work_date DESC LIMIT 40`).bind('%' + cu.name.toUpperCase().split(' ')[0] + '%').all<any>().then(r => r.results).catch(() => []),
  ]);
  const first = (n: string) => n.split(', ').map(x => x.split(' ')[0]).join(', ');
  const out = jobs.map(j => ({ ...j, needs: JSON.parse(j.needs || '[]'), units: crew.filter(b => b.job_id === j.id).map(b => ({ unit_no: b.unit_no, type: b.type, start_at: b.start_at, end_at: b.end_at, crew: b.crew ? first(b.crew) : '' })) }));
  return c.json({
    customer: cu, today, sites,
    upcoming: out.filter(j => j.req_date >= today && !['cancelled', 'invoiced'].includes(j.status)).reverse(),
    past: out.filter(j => j.req_date < today).slice(0, 40),
    tickets,
    activity: events.filter(e => CUSTOMER_KINDS.includes(e.kind)).map(e => ({ id: e.id, at: e.at, kind: e.kind, title: e.title.replace(/ with [^·]+$/, ''), body: e.kind === 'booked' ? '' : e.body.split('\nWarnings')[0] })),
  });
});
ops.post('/portal/request', async c => {
  const t = need(c, 'portal'); const db = t.db;
  const b = await c.req.json<any>();
  if (!str(b.title)) throw new Error('Tell us what you need done.');
  if (!DAY.test(b.req_date ?? '')) throw new Error('Pick a day.');
  if (b.site_id && !(await db.prepare('SELECT 1 FROM sites WHERE id=? AND customer_id=?').bind(b.site_id, t.customerId).first())) throw new Error('Unknown site.');
  const needs = await checkNeeds(db, Array.isArray(b.needs) && b.needs.length ? b.needs : [{ type: startType(await companyTypes(db)), qty: 1 }], 6);
  const jid = id('j'); const number = await nextJobNumber(db); const now = nowIso();
  await db.prepare(`INSERT INTO jobs (id,number,customer_id,site_id,title,scope,status,priority,req_date,req_start,hours,needs,crew_size,contact_id,po,notes,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,'requested',?,?,?,?,?,1,NULL,?,?,?,?,?)`)
    .bind(jid, number, t.customerId, b.site_id || null, str(b.title, 160), words(b.scope), b.priority === 'urgent' ? 'urgent' : 'normal', b.req_date, /^\d{2}:\d{2}$/.test(b.req_start) ? b.req_start : '07:00', Math.min(720, Math.max(1, Number(b.hours) || 8)), JSON.stringify(needs), str(b.po, 60), `Requested through the customer portal by ${t.actor}.`, t.actor, now, now).run();
  await logEvent(db, { kind: 'request', actor: t.actor, title: `${number} requested by the customer: ${str(b.title, 160)}`, body: `${b.req_date} ${b.req_start ?? ''}${b.priority === 'urgent' ? ' · URGENT' : ''}`, links: [['job', jid], ['customer', t.customerId], ['site', b.site_id]] });
  // Tell the schedulers (in-app push). No email or text to anyone outside the company.
  const disp = (await c.env.DB.prepare(`SELECT user_id FROM memberships WHERE company_id=? AND role IN ('owner','dispatcher')`).bind(t.company.id).all<any>()).results;
  if (!t.viewing) for (const d of disp) await pushToUser(c.env, d.user_id, { title: `${b.priority === 'urgent' ? 'URGENT ' : ''}Request ${number}`, body: `${str(b.title, 80)} · ${b.req_date}`, url: `/jobs/${jid}` });
  return c.json({ id: jid, number });
});

// ---------------- admin ----------------
ops.post('/admin/sample', async c => c.json(await loadFullSample(need(c, 'admin'), c.env)));
/** Clear and load every feature's sample: one made-up instrument service company, the same for every kind of business
 *  (sample-service.ts). */
export async function loadFullSample(t: Tenant, env: Env) {
  const c = { env };
  await clearAllSample(t);
  const r = await loadSample(t.db, localToday(t.company.timezone), t.actor, !!t.settings.presentation);
  await seedSampleCrm(t);
  await seedSampleTickets(t);
  await seedSampleSpace(t, c.env);
  await seedSampleCosts(t);
  await seedSampleSafety(t, c.env);
  await seedSampleTime(t, c.env);
  await seedSampleFinance(t);
  await seedSampleReports(t, c.env);
  await seedSampleAccounts(t, c.env);
  await seedSampleQuotes(t);
  await seedSampleField(t, c.env);
  await seedSamplePretrip(t, c.env).catch(e => console.error('sample pre-trip', (e as Error).message));
  await seedSampleJobLog(t).catch(() => 0);
  await seedSampleRentals(t, c.env);
  await seedSampleRecords(t);
  await seedSampleDocs(t);
  await seedSampleLoadout(t);
  return r;
}
// Move a demo company's dates to today now (it also runs nightly).
ops.post('/admin/roll-demo', async c => { const t = need(c, 'admin'); if (!t.settings.presentation) throw new Error('Only demo companies move their dates.'); return c.json({ rolled: await rollDemo(c.env, t.company.id) }); });
// Add sample work orders and invoices to a company that already has the sample loaded.
ops.post('/admin/sample-tickets', async c => { const t = need(c, 'admin'); await seedSampleTickets(t); await seedSampleSpace(t, c.env); await seedSampleCosts(t); await seedSampleSafety(t, c.env); await seedSampleTime(t, c.env); await seedSampleFinance(t); await seedSampleReports(t, c.env); await seedSampleAccounts(t, c.env); await seedSampleQuotes(t); await seedSampleField(t, c.env); await seedSampleRentals(t, c.env); await seedSampleRecords(t); await seedSampleLoadout(t); return c.json({ ok: true }); });
/** Every sample row, from every feature. Reset runs this first: several seeders skip when their own sample rows are
 *  still there, so a reset that cleared only the core left their work orders, invoices and contacts pointing at deleted jobs
 *  and customers, and the year of sample history never came back. */
async function clearAllSample(t: Tenant) {
  await clearSampleRentals(t.db);
  await clearSampleReports(t.db);
  await clearSampleField(t.db);
  await clearSampleJobLog(t.db);
  await clearSampleAccounts(t.db);
  await clearSampleQuotes(t.db);
  await clearSampleFinance(t.db);
  await clearSampleTickets(t.db);
  await clearSampleSafety(t.db);
  await clearSampleTime(t.db);
  await clearSampleSpace(t.db);
  await clearSampleLoadout(t.db);
  await clearSampleLoadChecks(t.db).catch(() => 0);
  await t.db.prepare('DELETE FROM costs WHERE sample=1').run();
  await clearSample(t.db);
  await t.db.prepare('DELETE FROM route_stops WHERE sample=1').run();
  // Sample documents, the made-up standard rates and the starter team
  // channels stayed behind. Documents only ever hang on sample records, so they go. A standard rate the owner has edited
  // is theirs now and stays as a real rate; the untouched made-up ones go ("rates are never invented silently"). The
  // starter channels are the company's own Team channels, so they stay and stop counting as sample.
  await t.db.batch([
    t.db.prepare('DELETE FROM documents WHERE sample=1'),
    t.db.prepare(`UPDATE price_items SET sample=0 WHERE sample=1 AND id IN (SELECT row_id FROM record_versions WHERE tbl='price_items')`),
    t.db.prepare('DELETE FROM price_items WHERE sample=1'),
    t.db.prepare('UPDATE channels SET sample=0 WHERE sample=1'),
  ]);
  await t.db.batch([t.db.prepare('DELETE FROM sales_activities WHERE sample=1'), t.db.prepare('DELETE FROM opportunities WHERE sample=1'), t.db.prepare('DELETE FROM messages WHERE sample=1'), t.db.prepare('DELETE FROM card_transactions WHERE sample=1'), t.db.prepare('DELETE FROM card_assignments WHERE sample=1'), t.db.prepare(`DELETE FROM connectors WHERE status='demo'`)]);
}

ops.delete('/admin/sample', async c => {
  const t = need(c, 'admin');
  await clearAllSample(t);
  return c.json({ ok: true });
});
ops.get('/members', async c => {
  const t = need(c, 'people.write');
  const rows = (await c.env.DB.prepare(`SELECT u.id, u.name, u.email, m.role, m.person_id, m.customer_id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=?${demoMembers(t)} AND u.id NOT LIKE 'guest-%' ORDER BY u.created_at`).bind(t.company.id).all<any>()).results;
  const tiers = (await t.db.prepare('SELECT user_id, seat, next_seat, next_at FROM ai_seats').all<any>()).results;
  for (const r of rows) { const x = r.role === 'customer' ? null : tierRow(tiers.find(y => y.user_id === r.id)); r.seat = r.role === 'customer' ? '' : x?.seat || seatForRole(r.role) || ''; if (x?.next_seat) { r.next_seat = x.next_seat; r.next_at = x.next_at; } }
  const invites = (await c.env.DB.prepare('SELECT email, name, role, seat, person_id, invited_by, created_at, sent_at FROM company_invites WHERE company_id=? ORDER BY created_at, email').bind(t.company.id).all<any>()).results;
  for (const i of invites) i.seat = i.seat || seatForRole(i.role) || '';   // invites from before tiers were always written
  return c.json({ members: rows, invites, role: t.role, tiers: seatSettings(t.settings).on && !t.free });
});
// Add people by email, one or a whole list: they join with this role and seat the first time they sign in with that
// email (invites.ts). Adding the same email again changes the invite and sends the email again.
ops.post('/members/invite', async c => {
  const t = need(c, 'admin');
  const b = await c.req.json<any>(), many = Array.isArray(b.people);
  const rows: any[] = many ? b.people : [b];
  if (!rows.length) throw new Error('Add at least one person.');
  if (rows.length > 200) throw new Error('That is over 200 people in one go. Split the list in two, so every email goes out.');
  const added: string[] = [], problems: { email: string; why: string }[] = [], live = String(c.env.APP_URL ?? '').startsWith('https://');
  for (const r of rows) {
    try {
      const w = readInvite(r, many ? String(b.role ?? '') : '');
      // Only say so when they are already on this team: whether an email uses Service Road elsewhere is not this owner's business.
      const onTeam = await c.env.DB.prepare('SELECT 1 AS ok FROM users u JOIN memberships m ON m.user_id=u.id AND m.company_id=? WHERE u.email=?').bind(t.company.id, w.email).first<any>();
      if (onTeam) throw new Error('That person is already on your team. Change their role in the list.');
      if (w.person_id && !await t.db.prepare('SELECT 1 AS ok FROM people WHERE id=?').bind(w.person_id).first()) w.person_id = null;
      if (t.free && w.role !== 'customer') await roomForPerson(c.env, t.company.id, w.email);
      const at = new Date().toISOString();
      await c.env.DB.prepare(`INSERT INTO company_invites (company_id,email,role,invited_by,created_at,name,seat,person_id,sent_at) VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT (company_id,email) DO UPDATE SET role=excluded.role, invited_by=excluded.invited_by, name=excluded.name, seat=excluded.seat, person_id=excluded.person_id, sent_at=excluded.sent_at`)
        .bind(t.company.id, w.email, w.role, t.actor, at, w.name, w.seat, w.person_id, at).run();
      await platformAudit(c.env, 'invite.sent', { actor: (c.get('user') as any).id, subject: t.company.id, detail: `${await emailKey(w.email)} as ${w.role}`, ip: clientIp(c) ?? '' });
      if (live && realEmail(w.email)) {
        await sendEmail(c.env, [w.email], `${t.company.name} added you to ${PRODUCT}`,
          shell('You were added', `<p>${esc(t.actor)} added you to <b>${esc(t.company.name)}</b> on ${PRODUCT}.</p><p><a href="${esc(c.env.APP_URL)}">Open ${PRODUCT}</a> and sign in with ${esc(w.email)}. There is no password: we email you a 6-digit code.</p>`),
          `${t.actor} added you to ${t.company.name} on ${PRODUCT}. Open ${c.env.APP_URL} and sign in with ${w.email}.`);
      }
      added.push(w.email);
    } catch (e: any) { if (e?.db) throw e; problems.push({ email: String(r?.email ?? '').slice(0, 200), why: e?.message ?? 'Could not be added.' }); }
  }
  if (!many && problems.length) throw new Error(problems[0].why);
  return c.json({ ok: true, added, problems });
});
ops.delete('/members/invite/:email', async c => {
  const t = need(c, 'admin');
  const email = decodeURIComponent(c.req.param('email')).toLowerCase();
  await c.env.DB.prepare('DELETE FROM company_invites WHERE company_id=? AND email=?').bind(t.company.id, email).run();
  await platformAudit(c.env, 'invite.cancelled', { actor: (c.get('user') as any).id, subject: t.company.id, detail: await emailKey(email), ip: clientIp(c) ?? '' });
  return c.json({ ok: true });
});
// Someone left: they can't open the company from this moment, and their seat stops with the next bill: this month is paid for, so someone new can take it. What they did stays.
ops.delete('/members/:userId', async c => {
  const t = need(c, 'admin'), id = c.req.param('userId');
  const cur = await c.env.DB.prepare('SELECT m.role, u.name, u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.user_id=?').bind(t.company.id, id).first<any>();
  if (!cur) throw Object.assign(new Error('That person is not on your team.'), { status: 404 });
  if (cur.role === 'owner' && (await c.env.DB.prepare(`SELECT COUNT(*) n FROM memberships WHERE company_id=? AND role='owner'`).bind(t.company.id).first<{ n: number }>())!.n <= 1) throw new Error('Keep at least one owner.');
  await c.env.DB.prepare('DELETE FROM memberships WHERE company_id=? AND user_id=?').bind(t.company.id, id).run();
  await endGrants(c.env, { user: id, company: t.company.id }, 'No longer on the team');
  // Their seat and their calendar links go too: a calendar link works without signing in.
  await t.db.batch([t.db.prepare('DELETE FROM ai_seats WHERE user_id=?').bind(id), t.db.prepare('DELETE FROM ai_picks WHERE user_id=?').bind(id), t.db.prepare('DELETE FROM cal_feeds WHERE user_id=?').bind(id)]);
  await platformAudit(c.env, 'membership.removed', { actor: (c.get('user') as any).id, subject: `${t.company.id}/${id}`, detail: `was ${cur.role}`, ip: clientIp(c) ?? '' });
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `${cur.name || 'A team member'} taken off the team`, links: [] });
  await syncSeats(c.env, t.company.id);
  return c.json({ ok: true });
});
// Role, AI tier, staff record or customer. A new role never moves the tier: role is what they may do, the tier is what they cost and
// which AI answers them (seats.ts). Someone who was a customer had no tier, so they get the one picked, or the one their new role suggests.
ops.patch('/members/:userId', async c => {
  const t = need(c, 'admin'), id = c.req.param('userId');
  const b = await c.req.json<{ role?: string; seat?: string; person_id?: string | null; customer_id?: string | null }>();
  if (b.role && !INVITE_ROLES.includes(b.role)) throw new Error('Unknown role');
  const seat = readSeat(b.seat), owners = (await c.env.DB.prepare(`SELECT COUNT(*) n FROM memberships WHERE company_id=? AND role='owner'`).bind(t.company.id).first<{ n: number }>())!.n;
  const cur = await c.env.DB.prepare('SELECT role FROM memberships WHERE company_id=? AND user_id=?').bind(t.company.id, id).first<any>();
  if (!cur) throw Object.assign(new Error('That person is not on your team.'), { status: 404 });
  if (cur.role === 'owner' && b.role && b.role !== 'owner' && owners <= 1) throw new Error('Keep at least one owner.');
  const role = b.role || cur.role; if (seat && role === 'customer') throw new Error('A customer sign-in has no AI tier and no charge.');
  await pinSeat(t.db, id, cur.role, t.actor);   // the tier they are on now, before the role moves
  const had = cur.role === 'customer' ? '' : tierRow(await t.db.prepare('SELECT * FROM ai_seats WHERE user_id=?').bind(id).first<any>())?.seat, from = await lowerFrom(c.env, t, had as any, seat);
  if (b.role) await c.env.DB.prepare('UPDATE memberships SET role=? WHERE company_id=? AND user_id=?').bind(b.role, t.company.id, id).run();
  if (b.role === 'customer') await endGrants(c.env, { user: id, company: t.company.id }, 'Now a customer sign-in');
  await pinSeat(t.db, id, role, t.actor, seat, from);
  if ('customer_id' in b) await c.env.DB.prepare('UPDATE memberships SET customer_id=? WHERE company_id=? AND user_id=?').bind(b.customer_id || null, t.company.id, id).run();
  if ('person_id' in b) await c.env.DB.prepare('UPDATE memberships SET person_id=? WHERE company_id=? AND user_id=?').bind(b.person_id || null, t.company.id, id).run();
  const what = [role !== cur.role ? `role ${cur.role} -> ${role}` : '', seat ? `tier ${seat}${from ? ` from ${from.slice(0, 10)}` : ''}` : '', 'customer_id' in b ? `customer ${b.customer_id || 'none'}` : '', 'person_id' in b ? `person ${b.person_id || 'none'}` : ''].filter(Boolean).join(', ');
  const late = role !== cur.role || seat ? await syncSeats(c.env, t.company.id) : '';
  if (what) await platformAudit(c.env, 'membership.changed', { actor: (c.get('user') as any).id, subject: `${t.company.id}/${id}`, detail: what, ip: clientIp(c) ?? '' });
  return c.json({ ok: true, ...(from ? { next_seat: seat, next_at: from } : {}), ...(late ? { billing_late: true } : {}) });
});
