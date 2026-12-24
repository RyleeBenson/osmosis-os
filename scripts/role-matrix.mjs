// Signs in as every role (owner + the five test accounts) and tries every function, then compares what
// happened with what each role is supposed to be able to do. Writes docs/ACCESS.md.
//   BASE=http://localhost:8792 OWNER_SESSION=<cookie> node scripts/role-matrix.mjs
import fs from 'node:fs';
const BASE = process.env.BASE ?? 'http://localhost:8792';
const OWNER = process.env.OWNER_SESSION; if (!OWNER) throw new Error('OWNER_SESSION');
// The market rows assume market mode (Team mode refuses them on purpose; scripts/tier-matrix.mjs checks that).
await fetch(BASE + '/api/explore/mode', { method: 'POST', headers: { cookie: `sh_session=${OWNER}`, 'content-type': 'application/json' }, body: '{"mode":"market"}' });
const call = async (cookie, method, path, body) => { const r = await fetch(BASE + path, { method, redirect: 'manual', headers: { cookie: `sh_session=${cookie}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return r.status; };
const j = async (cookie, method, path, body) => (await fetch(BASE + path, { method, headers: { cookie: `sh_session=${cookie}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();

await j(OWNER, 'POST', '/api/ops/test-accounts', {});
const { accounts } = await j(OWNER, 'GET', '/api/ops/test-accounts');
const sessions = { owner: OWNER };
for (const a of accounts) {
  const { url } = await j(OWNER, 'POST', `/api/ops/test-accounts/${a.id}/link`);
  const r = await fetch(url.replace(/^https?:\/\/[^/]+/, BASE), { redirect: 'manual' });
  const ck = (r.headers.get('set-cookie') ?? '').match(/sh_session=([^;]+)/)?.[1];
  if (!ck) throw new Error(`sign-in link failed for ${a.role} (${r.status})`);
  sessions[a.role] = ck;
}
// The field test account's own booking (crews see only their own jobs and trucks since 0000137/0000145), and a truck
// and job it is not on, so the crew-scope rows test both sides.
const mine = (await j(sessions.field, 'GET', '/api/ops/loadout/mine')).bookings ?? [];
const MY = mine.find(x => x.booking?.job_id && x.booking?.unit_id)?.booking;
if (!MY) throw new Error('the field test account has no booking with a truck: load the sample first');
const myUnits = new Set(mine.map(x => x.booking?.unit_id));
const units = (await j(OWNER, 'GET', '/api/ops/units')).units ?? (await j(OWNER, 'GET', '/api/ops/units'));
const OTHER_UNIT = (Array.isArray(units) ? units : []).map(u => u.id).find(id => id && !myUnits.has(id)) ?? 'u-not-mine';
const ROLES = ['owner', 'dispatcher', 'office', 'field', 'sales', 'customer'];
const ALL_STAFF = ['owner', 'dispatcher', 'office', 'field', 'sales'];
const OFFICE = ['owner', 'dispatcher', 'office', 'sales'];
// [label, method, path, body, roles that should be allowed, skip for owner (destructive)]
const CHECKS = [
  ['Owner home + brief', 'GET', '/api/ops/home', null, ['owner', 'dispatcher', 'office']],
  ['Audit log', 'GET', '/api/ops/audit', null, ['owner']],
  ['Computers: my own, and how far I may go', 'GET', '/api/ops/computers', null, ALL_STAFF],
  ['Computers: set how far each person may go', 'PUT', '/api/ops/computers/rules', { kind: 'role', who: 'nobody', level: 'look' }, ['owner']],
  ['Search company records', 'GET', '/api/ops/records?q=rate', null, ALL_STAFF],
  ['Facility map (in view)', 'GET', '/api/ops/sites?bbox=-115.2,53.1,-114.8,53.4', null, ['owner', 'dispatcher', 'office', 'sales']],
  ['Facility page', 'GET', '/api/ops/sites?q=battery', null, ['owner', 'dispatcher', 'office', 'sales']],
  ['My site-visit route', 'GET', '/api/ops/sites/route', null, ['owner', 'dispatcher', 'office', 'sales']],
  ['Team view: every truck and person', 'GET', '/api/ops/team-view', null, ['owner', 'dispatcher', 'office', 'field', 'sales']],
  ['Pages for outsiders: list', 'GET', '/api/ops/pages', null, ['owner', 'dispatcher', 'office', 'sales']],
  ['Pages for outsiders: publish one', 'POST', '/api/ops/pages/x/publish', {}, ['owner']],
  ['Put a button on an own list', 'POST', '/api/ops/list-buttons/list/x', {}, ['owner', 'dispatcher', 'office', 'sales']],
  ['Text message log', 'GET', '/api/ops/sms', null, ['owner', 'dispatcher', 'office']],
  ['Load list: what can be added', 'GET', '/api/ops/loadout/options', null, ['owner', 'dispatcher']],
  ['Load list: my upcoming jobs', 'GET', '/api/ops/loadout/mine', null, ALL_STAFF],
  ['Crew notes on a facility', 'GET', '/api/ops/comments/facility/ABBT0076177', null, ALL_STAFF],
  ['Audit log export', 'GET', '/api/ops/audit/csv', null, ['owner']],
  ['Dispatch board', 'GET', '/api/ops/board', null, ALL_STAFF],
  ['Fleet availability week', 'GET', '/api/ops/availability', null, ALL_STAFF],
  ['Fleet list', 'GET', '/api/ops/units', null, ALL_STAFF],
  ['Trucks coming home empty, with waiting work nearby', 'GET', '/api/ops/returns', null, ['owner', 'dispatcher', 'office', 'sales']],
  ['Dates that run out, everywhere', 'GET', '/api/ops/expiries', null, ['owner', 'dispatcher', 'office', 'sales']],
  ['Truck page', 'GET', '/api/ops/units/u-v-101', null, ALL_STAFF],
  ['People list', 'GET', '/api/ops/people', null, OFFICE],
  ['Person page', 'GET', '/api/ops/people/p-dale-kowalchuk', null, ALL_STAFF],
  ['Customers list', 'GET', '/api/ops/customers', null, OFFICE],
  ['Customer page', 'GET', '/api/ops/customers/cu-whitecap-resources', null, OFFICE],
  ['Jobs list (crew: only jobs they are on)', 'GET', '/api/ops/jobs', null, ALL_STAFF],
  ['Crew sheets (field: own only)', 'GET', '/api/ops/sheets', null, ALL_STAFF],
  ['Sales pipeline', 'GET', '/api/ops/crm', null, ['owner', 'office', 'sales']],
  ['Who to call (AER prospects)', 'GET', '/api/ops/crm/prospects', null, ['owner', 'office', 'sales']],
  ['Connections', 'GET', '/api/ops/connect', null, ['owner', 'office']],
  ['Look at what a tool can connect', 'GET', '/api/ops/tools/look?name=Gmail&kind=email', null, ['owner', 'office']],
  ['Mailboxes (connect email)', 'GET', '/api/ops/connect/mailboxes', null, ['owner', 'office']],
  ['Mailboxes: agree to how Ops handles email', 'POST', '/api/ops/connect/mailboxes/x/agree', {}, ['owner', 'office']],
  ['Inbox (company email)', 'GET', '/api/ops/connect/inbox', null, ['owner', 'office', 'dispatcher']],
  ['Spend (fuel & cards)', 'GET', '/api/ops/connect/spend', null, ['owner', 'office']],
  ['Team list (emails)', 'GET', '/api/ops/members', null, ['owner', 'dispatcher', 'office']],
  ['Test accounts', 'GET', '/api/ops/test-accounts', null, ['owner']],
  ['Customer portal', 'GET', '/api/ops/portal', null, ['customer']],
  ['Market activity (AER)', 'GET', '/api/overview', null, OFFICE],
  ['Operators ranking', 'GET', '/api/operators', null, OFFICE],
  ['AI dispatch reports', 'GET', '/api/reports', null, OFFICE],
  ['Peek: person', 'GET', '/api/ops/peek/person/p-dale-kowalchuk', null, OFFICE],
  ['Peek: truck', 'GET', '/api/ops/peek/unit/u-v-101', null, ALL_STAFF],
  ['Peek: customer', 'GET', '/api/ops/peek/customer/cu-whitecap-resources', null, OFFICE],
  ['Book a truck', 'POST', '/api/ops/bookings', {}, ['owner', 'dispatcher']],
  ['Add a truck', 'POST', '/api/ops/units', {}, ['owner', 'dispatcher']],
  ['Add a person', 'POST', '/api/ops/people', {}, ['owner', 'dispatcher', 'office']],
  ['Create a job', 'POST', '/api/ops/jobs', {}, ['owner', 'dispatcher', 'office']],
  ['Add a sales deal', 'POST', '/api/ops/crm/opportunities', {}, ['owner', 'office', 'sales']],
  ['Customer work request', 'POST', '/api/ops/portal/request', {}, ['customer']],
  ['Pre-trip inspection', 'POST', '/api/ops/units/u-v-101/inspection', {}, ['owner', 'dispatcher', 'field']],
  // Field only on a truck they crew today (PU-901 is the test driver's truck in the local scene); an empty note writes nothing.
  ['Report a breakdown', 'POST', `/api/ops/units/${MY.unit_id}/breakdown`, {}, ['owner', 'dispatcher', 'field']],
  ['Report a breakdown on a truck you are not on', 'POST', `/api/ops/units/${OTHER_UNIT}/breakdown`, {}, ['owner', 'dispatcher']],
  ['Decide what happens to a broken truck', 'POST', '/api/ops/units/u-v-101/decision', {}, ['owner', 'dispatcher']],
  ['Return a truck to service', 'POST', '/api/ops/units/u-v-101/return', {}, ['owner', 'dispatcher']],
  ['Safety forms (field: own only)', 'GET', '/api/ops/safety', null, ALL_STAFF],
  ['Safety overview', 'GET', '/api/ops/safety/facts', null, ['owner', 'dispatcher', 'office']],
  ['Journeys board', 'GET', '/api/ops/journeys', null, ['owner', 'dispatcher', 'office']],
  ['Move a trip’s arrival time (own trip, or dispatch)', 'POST', '/api/ops/journeys/none/eta', { minutes: 5 }, ALL_STAFF],
  ['Report a near miss / FLHA', 'POST', '/api/ops/safety', {}, ALL_STAFF],
  ['Safety on the customer’s sites', 'GET', '/api/ops/portal/safety', null, ['customer']],
  ['Timesheets (field/sales: own only)', 'GET', '/api/ops/timesheets/period', null, ALL_STAFF],
  ['Pay rates', 'GET', '/api/ops/timesheets/rates', null, ['owner', 'office']],
  ['Payroll export', 'GET', '/api/ops/timesheets/export.csv', null, ['owner', 'office']],
  ['Approve timesheets', 'POST', '/api/ops/timesheets/approve', {}, ['owner', 'dispatcher', 'office']],
  ['Labour cost per job', 'GET', '/api/ops/timesheets/job-costs', null, ['owner', 'office']],
  ['Finance summary (revenue, AR, DSO)', 'GET', '/api/ops/finance/summary', null, ['owner', 'office']],
  ['Profit by truck/job/customer', 'GET', '/api/ops/finance/profit?by=job', null, ['owner', 'office']],
  ['Profit drill-down', 'GET', '/api/ops/finance/profit/unit/u-v-101', null, ['owner', 'office']],
  ['Forecast', 'GET', '/api/ops/finance/forecast', null, ['owner', 'office']],
  ['Truck daily costs (read)', 'GET', '/api/ops/finance/daily-costs', null, ['owner', 'office']],
  ['Set truck daily cost', 'PUT', '/api/ops/finance/daily-costs/x', {}, ['owner']],
  ['FieldCap imports', 'GET', '/api/ops/fieldcap', null, ['owner', 'dispatcher', 'office']],
  ['FieldCap CSV import', 'POST', '/api/ops/fieldcap/import', {}, ['owner', 'dispatcher', 'office']],
  ['FieldCap email address (create)', 'POST', '/api/ops/fieldcap/inbound', null, ['owner'], true],
  ['Scheduled reports', 'GET', '/api/ops/reports', null, ['owner', 'dispatcher', 'office']],
  ['Schedule a report', 'POST', '/api/ops/reports/schedules', {}, ['owner', 'dispatcher', 'office']],
  ['Approve a customer report', 'POST', '/api/ops/reports/runs/x/approve', {}, ['owner']],
  ['Run due reports now', 'POST', '/api/ops/reports/run-due', null, ['owner'], true],
  ['Account health (all)', 'GET', '/api/ops/accounts/health', null, ['owner', 'office', 'sales']],
  ['Account health (one) + activity', 'GET', '/api/ops/accounts/health/x', null, ['owner', 'office', 'sales']],
  ['Contacts list', 'GET', '/api/ops/accounts/contacts', null, ['owner', 'office', 'sales']],
  ['Add a contact', 'POST', '/api/ops/accounts/contacts', {}, ['owner', 'dispatcher', 'office', 'sales']],
  ['Follow-ups (own)', 'GET', '/api/ops/accounts/tasks', null, ['owner', 'dispatcher', 'office', 'sales']],
  ['Find a file sent in chat or on a comment', 'GET', '/api/ops/space/find-files?q=zz', null, ['owner', 'dispatcher', 'office', 'field', 'sales']],
  ['Calculators: use the ones in use', 'GET', '/api/ops/calculators', null, ['owner', 'dispatcher', 'office', 'field', 'sales']],
  ['Calculators: add one', 'POST', '/api/ops/calculators', {}, ['owner']],
  ['The company’s own AI key: whose AI answers', 'GET', '/api/ops/ai-key', null, ['owner', 'dispatcher', 'office', 'field', 'sales']],
  ['The company’s own AI key: check it', 'POST', '/api/ops/ai-key/check', {}, ['owner']],
  ['Ad drafts: read drafts and claims', 'GET', '/api/ops/ads', null, ['owner', 'office', 'sales']],
  ['Ad drafts: add an approved claim', 'POST', '/api/ops/ads/claims', {}, ['owner']],
  ['Scheduling: propose a booking (reads only)', 'GET', '/api/ops/propose?job=none', null, ['owner', 'dispatcher']],
  ['Add a follow-up', 'POST', '/api/ops/accounts/tasks', {}, ['owner', 'dispatcher', 'office', 'sales']],
  ['File inbox emails to accounts', 'POST', '/api/ops/accounts/inbox-log', null, ['owner', 'office', 'sales']],
  ['Phone clock (read)', 'GET', '/api/ops/field/clock', null, ALL_STAFF],
  ['Phone clock tap', 'POST', '/api/ops/field/clock', {}, ALL_STAFF],
  ['Add a job photo', 'POST', '/api/ops/field/photos', {}, ['owner', 'dispatcher', 'office', 'field']],
  ['Photo file', 'GET', '/api/ops/field/files/x', null, ALL_STAFF],
  ['Job story', 'GET', `/api/ops/field/jobs/${MY.job_id}/story`, null, ALL_STAFF],
  ['Job story of a job you are not on', 'GET', '/api/ops/field/jobs/x/story', null, OFFICE],
  ['AI job summary (job you are not on)', 'POST', '/api/ops/field/jobs/x/summary', null, OFFICE],
  ['Draft a day report', 'POST', `/api/ops/field/jobs/${MY.job_id}/report`, { date: '2001-01-01' }, ['owner', 'dispatcher', 'office', 'field']],
  ['Draft a day report on a job you are not on', 'POST', '/api/ops/field/jobs/x/report', {}, ['owner', 'dispatcher', 'office']],
  ['Job log: read', 'GET', '/api/ops/joblog/jobs/x', null, ALL_STAFF],
  ['Job log: add an entry', 'POST', '/api/ops/joblog/jobs/x', { kind: 'arrived' }, ['owner', 'dispatcher', 'office', 'field']],
  ['Job handoff', 'GET', '/api/ops/joblog/jobs/x/handoff', null, ALL_STAFF],
  ['Job: ask the AI for help on site', 'POST', '/api/ops/joblog/jobs/x/help', { q: 'what is the gate code' }, ['owner', 'dispatcher', 'office', 'field']],
  ['Catch me up (own work; company for owner, office, dispatch)', 'GET', '/api/ops/catchup', null, ['owner', 'dispatcher', 'office', 'field']],
  ['Load list: tick a line on the truck (crew on the booking too)', 'POST', '/api/ops/loadout/items/x/check', { on: true }, ['owner', 'dispatcher', 'field']],
  ['Load list: confirm the load (crew on the booking too)', 'POST', '/api/ops/loadout/booking/x/confirm', {}, ['owner', 'dispatcher']],
  ['Load list: take back a confirmation', 'DELETE', '/api/ops/loadout/checks/x', null, ['owner', 'dispatcher']],
  ['Load list: suggestions from past loads', 'GET', '/api/ops/loadout/booking/x/suggest', null, ['owner', 'dispatcher']],
  ['Load list: AI reads the scope', 'POST', '/api/ops/loadout/booking/x/suggest-ai', {}, ['owner', 'dispatcher']],
  ['Check (approve) a day report', 'POST', '/api/ops/field/reports/x/approve', null, ['owner', 'dispatcher', 'office', 'field']],
  ['Share a day report with the customer', 'POST', '/api/ops/field/reports/x/share', null, ['owner', 'dispatcher', 'office']],
  ['Portal: shared day reports', 'GET', '/api/ops/portal/reports', null, ['customer']],
  ['Field signals today', 'GET', '/api/ops/field/facts', null, ['owner', 'dispatcher', 'office']],
  ['Equipment list', 'GET', '/api/ops/field/assets', null, ALL_STAFF],
  ['Add equipment', 'POST', '/api/ops/field/assets', {}, ['owner', 'dispatcher']],
  ['Scan a tag', 'GET', '/api/ops/field/t/x', null, ALL_STAFF],
  ['Take / return tagged equipment', 'POST', '/api/ops/field/t/x', {}, ['owner', 'dispatcher', 'office', 'field']],
  ['Stock list', 'GET', '/api/ops/field/items', null, ALL_STAFF],
  ['Add a stock item', 'POST', '/api/ops/field/items', {}, ['owner', 'dispatcher', 'office']],
  ['Move or use stock', 'POST', '/api/ops/field/items/x/move', {}, ['owner', 'dispatcher', 'office', 'field']],
  ['Renewals: list', 'GET', '/api/ops/renewals', null, ['owner', 'dispatcher', 'office']],
  ['Renewals: send a reminder', 'POST', '/api/ops/renewals/send', {}, ['owner', 'dispatcher', 'office']],
  ['Renewals: confirm a new date', 'POST', '/api/ops/renewals/nope/confirm', {}, ['owner', 'dispatcher', 'office']],
  ['Auditor links: list', 'GET', '/api/ops/auditor', null, ['owner']],
  ['Auditor links: make one', 'POST', '/api/ops/auditor', {}, ['owner']],
  ['Look up a scanned part', 'GET', '/api/ops/parts/find?code=NOPE', null, ALL_STAFF],
  ['Scan a part out', 'POST', '/api/ops/parts/out', {}, ['owner', 'dispatcher', 'office', 'field']],
  ['Make part labels', 'POST', '/api/ops/parts/labels', {}, ['owner', 'dispatcher', 'office']],
  ['Set usual parts for a type of unit', 'PUT', '/api/ops/parts/usual', {}, ['owner', 'dispatcher', 'office']],
  ['Parts to order', 'GET', '/api/ops/parts/needs', null, ['owner', 'dispatcher', 'office']],
  ['Draft orders for short parts', 'POST', '/api/ops/parts/orders', { from: '2026-01-01', to: '2027-01-01' }, ['owner', 'dispatcher', 'office']],
  ['Quotes list', 'GET', '/api/ops/quotes', null, ['owner', 'office', 'sales']],
  ['Start a quote', 'POST', '/api/ops/quotes', {}, ['owner', 'office', 'sales']],
  ['Make the job from a quote', 'POST', '/api/ops/quotes/x/job', {}, ['owner', 'dispatcher', 'office']],
  ['Crew and unit costs behind a quote', 'GET', '/api/ops/quotes/costs/basis', null, ['owner', 'office']],
  ['What the customer has on screen', 'GET', '/api/ops/quotes/x/looks', null, ['owner', 'office', 'sales']],
  ['Hold units for a signed quote', 'POST', '/api/ops/quotes/x/hold', {}, ['owner', 'dispatcher']],
  ['Draft the deposit for a signed quote', 'POST', '/api/ops/quotes/x/deposit', {}, ['owner', 'office']],
  ['Portal: own quotes', 'GET', '/api/ops/portal/quotes', null, ['customer']],
  ['Live location: the map of people on shift', 'GET', '/api/ops/live', null, ['owner', 'dispatcher']],
  ['Live location: my own sharing switch', 'GET', '/api/ops/live/me', null, ALL_STAFF],
  ['Site map: pads and facilities in view', 'GET', '/api/ops/sitemap/features?bbox=-115.95,53.5,-115.75,53.62&z=13', null, ALL_STAFF],
  ['Site map: LSD panel', 'GET', '/api/ops/sitemap/place?kind=lsd&id=10-09-053-13W5', null, ALL_STAFF],
  ['Site map: search', 'GET', '/api/ops/sitemap/search?q=10-09-053-13W5', null, ALL_STAFF],
  ['Rentals: requests, out, due back, items', 'GET', '/api/ops/rentals', null, ALL_STAFF],
  ['Rentals: due back list', 'GET', '/api/ops/rentals/due', null, ALL_STAFF],
  ['Rentals: is it free, and the estimate', 'GET', '/api/ops/rentals/items/x/check?start=2026-12-10&end=2026-12-12', null, ALL_STAFF],
  ['Rentals: what can be listed', 'GET', '/api/ops/rentals/options', null, ['owner', 'dispatcher', 'office']],
  ['Rentals: list an item and its prices', 'POST', '/api/ops/rentals/items', {}, ['owner', 'dispatcher', 'office']],
  ['Rentals: change an item or its prices', 'PATCH', '/api/ops/rentals/items/x', {}, ['owner', 'dispatcher', 'office']],
  ['Rentals: take a request by phone', 'POST', '/api/ops/rentals', {}, ['owner', 'dispatcher', 'office']],
  ['Rentals: confirm a booking request', 'POST', '/api/ops/rentals/x/confirm', {}, ['owner', 'dispatcher', 'office']],
  ['Rentals: decline a booking request', 'POST', '/api/ops/rentals/x/decline', {}, ['owner', 'dispatcher', 'office']],
  ['Rentals: mark out, returned, cancelled', 'POST', '/api/ops/rentals/x/return', {}, ['owner', 'dispatcher', 'office']],
  ['Booking page: address and on/off', 'GET', '/api/ops/rentals/page', null, ['owner']],
  ['Booking page: change address or turn off', 'PUT', '/api/ops/rentals/page', {}, ['owner']],
  ['Portal: own rentals', 'GET', '/api/ops/portal/rentals', null, ['customer']],
  ['Ask the AI', 'POST', '/api/ask', {}, [...ALL_STAFF, 'customer']],
  ['Load / remove sample data', 'POST', '/api/ops/admin/sample', null, ['owner'], true],
  ['Change roles', 'PATCH', '/api/ops/members/x', {}, ['owner'], true],
  ['Add someone by email', 'POST', '/api/ops/members/invite', { email: 'role-matrix@qa.invalid', role: 'sales' }, ['owner'], true],
  ['Remove someone added by email', 'DELETE', '/api/ops/members/invite/role-matrix%40qa.invalid', null, ['owner'], true],
  // Your own categories and experimental views (worker/src/ops/custom.ts). Empty bodies: allowed roles get a 400.
  ['Your own categories: list', 'GET', '/api/ops/custom', null, ALL_STAFF],
  ['Your own categories: search (Ask)', 'GET', '/api/ops/custom/search?q=pump', null, ALL_STAFF],
  ['Make a category', 'POST', '/api/ops/custom/categories', {}, OFFICE],
  ['Turn experimental views on or off', 'POST', '/api/ops/custom/experimental', {}, ['owner']],
  ['Requests sent to Service Road', 'GET', '/api/ops/custom/requests', null, OFFICE],
  // Self-setup (worker/src/ops/setup.ts). Empty bodies: allowed roles get a 400 and nothing is saved.
  ['Set-up checklist', 'GET', '/api/ops/setup/checklist', null, ['owner']],
  ['Look up a yard address', 'GET', '/api/ops/setup/places?q=ab', null, ['owner', 'dispatcher']],
  ['Add a yard', 'POST', '/api/ops/setup/yards', {}, ['owner', 'dispatcher']],
  ['Add a unit type', 'POST', '/api/ops/setup/types', {}, ['owner', 'dispatcher']],
  ['Remove a unit type', 'DELETE', '/api/ops/setup/types/no-such-type', null, ['owner', 'dispatcher']],
  ['Remove a truck added by mistake', 'DELETE', '/api/ops/units/no-such-unit', null, ['owner']],
  ['Remove a person added by mistake', 'DELETE', '/api/ops/people/no-such-person', null, ['owner']],
  ['Remove a customer added by mistake', 'DELETE', '/api/ops/customers/no-such-customer', null, ['owner']],
  ['Remove a job added by mistake', 'DELETE', '/api/ops/jobs/no-such-job', null, ['owner']],
  ['Remove a site added by mistake', 'DELETE', '/api/ops/sites/no-such-site', null, ['owner']],
  ['Remove a draft quote added by mistake', 'DELETE', '/api/ops/quotes/no-such-quote', null, ['owner']],
  // Setup reads the company website (worker/src/ops/wizard.ts /site). Empty body: the owner gets a 400 or 409, nothing is read.
  ['Read the company website in setup', 'POST', '/api/ops/wizard/site', {}, ['owner']],
  ['Change the company logo', 'PUT', '/api/ops/setup/logo', { data: 'none' }, ['owner']],
  // Card payments through the company's own Stripe account (worker/src/ops/payments.ts). Connect is owner only and
  // creates a real Stripe test account, so the owner cell is not run.
  ['Payments: Stripe account status', 'GET', '/api/ops/payments', null, ['owner', 'office']],
  ['Payments: connect a Stripe account', 'POST', '/api/ops/payments/connect', {}, ['owner'], true],
  ['Payments: check the Stripe account again', 'POST', '/api/ops/payments/refresh', {}, ['owner', 'office']],
  ['Payments on an invoice', 'GET', '/api/ops/payments/invoices/no-such-invoice', null, ['owner', 'office']],
  ['Make a pay link for an invoice', 'POST', '/api/ops/payments/invoices/no-such-invoice/link', {}, ['owner', 'office']],
  ['Approve a company sign-up (Service Road only)', 'POST', '/api/explore/admin/approve/none', null, [], true],
];
const rows = []; let bad = 0;
for (const [label, method, path, body, allowed, skipOwner] of CHECKS) {
  const cells = [];
  for (const role of ROLES) {
    if (skipOwner && role === 'owner') { cells.push({ role, ok: true, note: 'owner (not run: changes data)' }); continue; }
    const s = await call(sessions[role], method, path, body);
    const got = s !== 401 && s !== 403; const want = allowed.includes(role);
    if (got !== want) bad++;
    cells.push({ role, ok: got === want, got, s });
  }
  rows.push({ label, method, path, cells, allowed });
}
const mark = c => c.note ? '✓·' : c.ok ? (c.got ? '✓' : '—') : `**✗ ${c.got ? 'allowed' : 'blocked'} (${c.s})**`;
let md = `# Who can do what\n\nGenerated by \`scripts/role-matrix.mjs\` on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by signing in as each role (owner plus the five test accounts) and trying every function against the server.\n\n✓ = allowed, — = blocked, as intended. Any **✗** is a mismatch.\n\n| Function | ${ROLES.map(r => r[0].toUpperCase() + r.slice(1)).join(' | ')} |\n|---|${ROLES.map(() => ':-:').join('|')}|\n`;
for (const r of rows) md += `| ${r.label} | ${r.cells.map(mark).join(' | ')} |\n`;
md += `\n${bad ? `**${bad} mismatches.**` : 'All checks match the intended access.'}\n\nNotes: field staff see only their own crew sheet and jobs they're on; customers see only their own company's jobs, sites and tickets; "view as" previews run through the same server checks.\n`;
fs.writeFileSync(new URL('../docs/ACCESS.md', import.meta.url), md);
console.log(md);
process.exit(bad ? 1 : 0);
