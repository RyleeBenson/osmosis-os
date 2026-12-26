// Experimental views (Layer 3): the fixed catalog and the checker, shared by the server and the screen.
// A view is a flat spec, { root, elements: { id: { type, props, children } } } (the same shape json-render uses, so we
// can move to that library later). Every type must be in CATALOG and every prop is checked here, on the server before a
// view is stored and again on the screen before it is drawn. Nothing in a spec is ever run as code: the screen maps each
// type to one of our own components (web/src/viewrender.tsx). Data comes only from the viewer's own API calls, so a view
// can never show a viewer more than their role already can. The one write action (DataTable rowAction) calls the regular
// record endpoint after the person confirms on screen.

import { asShown, checkCircles, readFormula, readShows, withWorkedOut, CALC_HELP, type Shows } from './workedout.ts';
import { PRODUCT } from '../brand.ts';

export type FieldType = 'text' | 'longtext' | 'number' | 'money' | 'date' | 'yesno' | 'choice' | 'email' | 'phone' | 'link' | 'calc';
export const FIELD_TYPES: [FieldType, string][] = [
  ['text', 'Short text'], ['longtext', 'Long text'], ['number', 'Number'], ['money', 'Money ($)'], ['date', 'Date'],
  ['yesno', 'Yes or no'], ['choice', 'Pick from a list'], ['email', 'Email'], ['phone', 'Phone'], ['link', 'Web link'], ['calc', 'Worked out from other fields'],
];
export interface Field { key: string; label: string; type: FieldType; options?: string[]; required?: boolean; /** A date something runs out on: shown in red once it has passed. */ expires?: boolean; /** Only an energy company hears of it (energy/lookups.ts). */ energy?: boolean;
  /** A worked-out field (workedout.ts): its formula over the other fields' keys, and how the answer reads. */ formula?: string; shows?: Shows; unit?: string }

/** How a date that runs out stands today. Shared by the server, the screens and Ask so they all say the same. */
export const DUE_OPTIONS = ['expired', 'within 30 days', 'later', 'no date'];
export const daysUntilDate = (today: string, d: string) => Math.round((Date.parse(`${d}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400_000);
export function dueOf(v: unknown, today: string) {
  const d = String(v ?? '').slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return 'no date';
  const left = daysUntilDate(today, d); return left < 0 ? 'expired' : left <= 30 ? 'within 30 days' : 'later';
}
/** Is this own-list field a date that runs out (insurance expires, next calibration due)? "Due back" and "Payment due" are not. */
export const isExpiryField = (f: Field) => f.type === 'date' && (f.expires === true || /expir|\bexp\b|renewal|renew by|valid (until|to|thru|through)|good until|next (due|calibration|inspection|service|test)|(calibration|inspection|certificat\w*|recert\w*|service|test) due/i.test(`${f.label} ${f.key.replace(/_/g, ' ')}`));
/** An own list's fields as views and Ask read them: each expiry date also has its standing, worked out today by the server. */
export const withDueFields = (fields: Field[]): Field[] => fields.map(asShown).flatMap(f => isExpiryField(f) ? [{ ...f, expires: true }, { key: `${f.key}__due`, label: `${f.label}: status`, type: 'choice' as const, options: DUE_OPTIONS }] : [f]);
export const withDueValues = (fields: Field[], r: Record<string, any>, today: string) => { const row = withWorkedOut(fields, r, today); for (const f of fields.map(asShown)) if (isExpiryField(f)) row[`${f.key}__due`] = dueOf(row[f.key], today); return row; };

/** Core records a view may show, read with the viewer's own sign-in (the endpoint's own role rules apply). */
// Each core source is read through the same list endpoint as its own screen, so the server's role rules apply as they are:
// teams get only their own work orders, never people or invoices; invoices are owner and office only. `need` only keeps
// the AI from offering a source the asker can't open ('billing': can(role, 'billing'); 'staff': not staff).
/** Certificates come inside each person on the People list: one row per certificate, with where it stands today. */
function certRows(j: any): Record<string, any>[] {
  const today = String(j?.today ?? '').slice(0, 10), day = (d: string) => Date.parse(`${d}T12:00:00Z`);
  return (Array.isArray(j?.people) ? j.people : []).flatMap((p: any) => (Array.isArray(p.certs) ? p.certs : []).map((x: any) => {
    const exp = String(x.expires ?? '').slice(0, 10), left = /^\d{4}-\d{2}-\d{2}$/.test(exp) && today ? Math.round((day(exp) - day(today)) / 86400_000) : null;
    return { id: x.id, person_id: p.id, person: p.name, position: p.position, yard: p.yard, person_status: p.status, ticket: x.name, issued: x.issued, expires: x.expires,
      days_left: left, due: left === null ? 'no expiry' : left < 0 ? 'expired' : left <= 30 ? 'within 30 days' : 'later' };
  }));
}

/** Who may read a source: 'staff' is anyone but staff and customers, 'owner' only owners, anything else is a permission
 *  key (billing, inbox, live.view, roster). The source's own endpoint refuses the rest; this keeps it out of the drafts. */
export type SourceNeed = 'staff' | 'owner' | 'billing' | 'inbox' | 'live.view' | 'roster' | 'purchasing' | 'quotes' | 'payroll' | 'rentals';
export function sourceOpen(need: SourceNeed | undefined, role: string, can: (perm: string) => boolean) {
  if (!need) return true;
  if (need === 'staff') return !['field', 'supervisor', 'customer'].includes(role);
  if (need === 'owner') return role === 'owner';
  return can(need);
}
const yn = (v: unknown) => (v ? 'yes' : 'no');
/** The rotation from the roster grid: what each person is on today, how many days on in a row, and their next day off. */
function rotationRows(j: any) {
  const keys: { label: string }[] = j.keys ?? [], days: string[] = j.days ?? [];
  const on = (cell: string) => !!cell && cell !== 'O' && !/^O$/.test(cell.trim());
  const what = (cell: string) => [...new Set(String(cell ?? '').split(' ').filter(x => /^\d+[DN]/.test(x)).map(x => { const m = /^(\d+)([DN])/.exec(x)!; return `${keys[Number(m[1])]?.label ?? 'Work'}${m[2] === 'N' ? ' (nights)' : ''}`; }))].join(', ');
  return (j.people ?? []).map((p: any) => {
    const cells: string[] = p.cells ?? []; let run = 0; while (run < cells.length && on(cells[run])) run++;
    const off = cells.findIndex(c => !on(c));
    return { id: p.id, name: p.name, position: p.position, today: on(cells[0]) ? what(cells[0]) : (cells[0] === 'O' ? 'Booked off' : 'Free'), working_today: yn(on(cells[0])), available_today: yn(!cells[0]?.trim()),
      days_on_in_a_row: run, next_day_off: off >= 0 ? days[off] : null, longest_run: p.longest ?? null };
  });
}

export const CORE_SOURCES: Record<string, { label: string; path: string; rows: string; link: string; need?: SourceNeed; hint?: string; fields: Field[]; rowsOf?: (json: any) => Record<string, any>[]; place?: { lat: string; lon: string; what: string } }> = {
  jobs: { label: 'Jobs (last 30 days to the next 30, and any older one still open)', hint: 'for status and arrival-time asks: status dispatched is on the way; arrival says when the people are expected, when they arrived or when it is booked, in words. under_way is yes from dispatched until the work is complete: use it for active jobs or jobs right now. still_open is yes until the work is complete or cancelled: overdue jobs are still_open is yes with req_date within past', path: '/api/ops/jobs?from={-30}&to={+30}&open=1', rows: 'jobs',
    rowsOf: j => (j.jobs ?? []).map((x: any) => ({ ...x, under_way: yn(['dispatched', 'on_site', 'in_progress'].includes(x.status)), still_open: yn(['requested', 'scheduled', 'dispatched', 'on_site', 'in_progress'].includes(x.status)) })), link: '/jobs/{id}', place: { lat: 'lat', lon: 'lon', what: 'the job site' }, fields: [
    { key: 'number', label: 'Job', type: 'text' }, { key: 'title', label: 'Work', type: 'text' }, { key: 'customer', label: 'Customer', type: 'text' },
    { key: 'status', label: 'Status', type: 'choice', options: ['requested', 'scheduled', 'dispatched', 'on_site', 'in_progress', 'complete', 'ticketed', 'invoiced', 'cancelled'] },
    { key: 'req_date', label: 'Date', type: 'date' }, { key: 'lsd', label: 'LSD', type: 'text', energy: true }, { key: 'site_name', label: 'Site', type: 'text' }, { key: 'units', label: 'Units', type: 'text' },
    { key: 'arrival', label: 'Arrival', type: 'text' }, { key: 'on_the_way', label: 'On the way', type: 'yesno' }, { key: 'running_late', label: 'Running late', type: 'yesno' }, { key: 'under_way', label: 'Under way', type: 'yesno' }, { key: 'still_open', label: 'Still open', type: 'yesno' }] },
  units: { label: 'Vehicles and equipment', hint: "on_job_today is yes when the unit is booked on a job today; jobs_next_7_days counts the jobs it is booked on from today; for vehicles that are idle or free use free_today is yes with unit_kind is truck (every vehicle is stored as truck), never on_job_today is no: free_today is no when the unit is booked, in the shop, past its service or its inspection or registration has expired, and not_free_why says which; unit_kind equipment is towed or placed gear such as trailers and generators", path: '/api/ops/units', rows: 'units', link: '/fleet/{id}', place: { lat: 'yard_lat', lon: 'yard_lon', what: 'its home yard' }, fields: [
    { key: 'unit_no', label: 'Unit', type: 'text' }, { key: 'type_label', label: 'Type', type: 'text' }, { key: 'status', label: 'Status', type: 'choice', options: ['active', 'in_shop', 'out_of_service', 'retired'] },
    { key: 'yard', label: 'Based at', type: 'text' }, { key: 'on_job_today', label: 'On a job today', type: 'yesno' }, { key: 'jobs_next_7_days', label: 'Jobs in the next 7 days', type: 'number' }, { key: 'make', label: 'Make', type: 'text' }, { key: 'model', label: 'Model', type: 'text' }, { key: 'year', label: 'Year', type: 'number' },
    { key: 'unit_kind', label: 'Vehicle or equipment', type: 'choice', options: ['truck', 'equipment'] }, { key: 'free_today', label: 'Free today', type: 'yesno' }, { key: 'not_free_why', label: 'Why not free', type: 'text' },
    { key: 'cvip_expiry', label: 'Inspection expires', type: 'date', expires: true }, { key: 'reg_expiry', label: 'Registration expires', type: 'date', expires: true }, { key: 'service_due_date', label: 'Service due', type: 'date', expires: true }, { key: 'last_service_date', label: 'Last service', type: 'date' },
    { key: 'odometer_km', label: 'Odometer (km)', type: 'number' }, { key: 'day_rate', label: 'Day rate', type: 'money' }, { key: 'daily_cost', label: 'Daily cost (owner and office)', type: 'money' }] },
  expiries: { label: 'Everything that expires: licences, certificates, inspections, registrations, services, documents and own lists', need: 'staff', link: '{link}', path: '/api/ops/expiries', rows: 'expiries',
    hint: "one row per date that runs out; due says expired, within 30 days or later. Use this for any compliance, renewal or expiry view, and always show the expired ones", fields: [
    { key: 'name', label: 'Who or what', type: 'text' }, { key: 'kind', label: 'Kind', type: 'text' }, { key: 'what', label: 'What expires', type: 'text' }, { key: 'date', label: 'Expires', type: 'date', expires: true },
    { key: 'days_left', label: 'Days left', type: 'number' }, { key: 'due', label: 'Status', type: 'choice', options: ['expired', 'within 30 days', 'later'] }, { key: 'note', label: 'Note', type: 'text' }] },
  empty_returns: { label: 'Vehicles coming back empty, and waiting work near where they finish (next 7 days)', need: 'staff', link: '{link}', path: '/api/ops/returns', rows: 'returns',
    place: { lat: 'lat', lon: 'lon', what: 'where the vehicle finishes' },
    hint: "for backhaul, deadhead and return-load asks. One row per vehicle and waiting job it could take on the way home, nearest first; best is yes where a vehicle and a job are paired off, each used once, so count and total with best is yes. km_away is from where the vehicle finishes to the waiting job: for within 50 km filter km_away with max 50. extra_margin is what the job pays less the extra pay and fuel, and math writes that out: whenever the view shows extra_margin include math in the same table. Put unit, km_away, extra_margin first. Money fields are blank for people who can't see costs", fields: [
    { key: 'unit', label: 'Vehicle', type: 'text' }, { key: 'finishes', label: 'Finishes', type: 'text' }, { key: 'finish_place', label: 'Finishes at', type: 'text' }, { key: 'done', label: 'Done', type: 'date' }, { key: 'free_at', label: 'Free at', type: 'text' }, { key: 'yard', label: 'Based at', type: 'text' }, { key: 'empty_km', label: 'Empty km home', type: 'number' },
    { key: 'waiting_job', label: 'Waiting job', type: 'text' }, { key: 'waiting_work', label: 'Work', type: 'text' }, { key: 'customer', label: 'Customer', type: 'text' }, { key: 'pickup_place', label: 'Pickup at', type: 'text' }, { key: 'wanted', label: 'Wanted', type: 'date' }, { key: 'could_start', label: 'Could start', type: 'text' },
    { key: 'km_away', label: 'Km away', type: 'number' }, { key: 'minutes_away', label: 'Minutes away', type: 'number' }, { key: 'extra_km', label: 'Extra km', type: 'number' }, { key: 'measured', label: 'Distance', type: 'text' }, { key: 'pays', label: 'Pays', type: 'money' }, { key: 'extra_cost', label: 'Extra cost', type: 'money' }, { key: 'extra_margin', label: 'Extra margin', type: 'money' }, { key: 'math', label: 'How it adds up', type: 'text' }, { key: 'best', label: 'Best match', type: 'yesno' }] },
  stock: { label: 'Parts and supplies on the shelf', need: 'staff', link: '/stock', path: '/api/ops/field/items', rows: 'items',
    hint: 'one row per stocked item; low is yes when on_hand is at or under its minimum; short_by is how many it takes to get back over the minimum, or the usual reorder quantity when that is more',
    rowsOf: j => (j.items ?? []).map((i: any) => ({ id: i.id, name: i.name, code: i.sku, on_hand: i.total, uom: i.uom, min_qty: i.min_qty, reorder_qty: i.reorder_qty, low: yn(i.low), short_by: i.low ? Math.max(Number(i.reorder_qty) || 0, Number(i.min_qty) - Number(i.total) + 1) : 0, unit_cost: i.unit_cost, value: Math.round(Number(i.total) * Number(i.unit_cost) * 100) / 100, supplier: i.supplier, where: (i.stock ?? []).map((s: any) => `${s.place} (${s.qty})`).join(', ') })),
    fields: [{ key: 'name', label: 'Part', type: 'text' }, { key: 'code', label: 'Code', type: 'text' }, { key: 'on_hand', label: 'On hand', type: 'number' }, { key: 'uom', label: 'Unit', type: 'text' }, { key: 'min_qty', label: 'Minimum', type: 'number' }, { key: 'reorder_qty', label: 'Usual reorder', type: 'number' },
      { key: 'low', label: 'Low', type: 'yesno' }, { key: 'short_by', label: 'Order', type: 'number' }, { key: 'unit_cost', label: 'Unit cost', type: 'money' }, { key: 'value', label: 'Value on hand', type: 'money' }, { key: 'supplier', label: 'Usual supplier', type: 'text' }, { key: 'where', label: 'Where', type: 'text' }] },
  part_needs: { label: 'Parts that will run short for next week’s booked jobs', need: 'purchasing', link: '/purchasing?tab=parts', path: '/api/ops/parts/needs', rows: 'short',
    hint: 'one row per part that is short, worked out from booked jobs, load lists, usual parts and minimums; supplier is the cheapest with enough in stock and why says how it was picked. For any shortage, reorder or parts monitor use this with price_sheets beside it',
    rowsOf: j => (j.short ?? []).map((r: any) => ({ id: r.id, name: r.name, code: r.sku, on_hand: r.on_hand, needed: r.needed + r.before, left: r.left, min_qty: r.min_qty, runs_out: r.runs_out, on_order: r.on_order, order: r.order, supplier: r.pick?.supplier ?? '', price: r.pick?.price ?? null, cost: r.pick ? Math.round(r.order * r.pick.price * 100) / 100 : null, supplier_has: r.pick?.in_stock ?? null, lead_days: r.pick?.lead_days ?? null, why: r.why, jobs: r.jobs.map((x: any) => `${x.job} (${x.qty})`).join(', ') })),
    fields: [{ key: 'name', label: 'Part', type: 'text' }, { key: 'code', label: 'Code', type: 'text' }, { key: 'on_hand', label: 'On hand', type: 'number' }, { key: 'needed', label: 'Booked jobs use', type: 'number' }, { key: 'left', label: 'Left after', type: 'number' }, { key: 'min_qty', label: 'Minimum', type: 'number' }, { key: 'runs_out', label: 'Runs out', type: 'date' }, { key: 'on_order', label: 'On order', type: 'number' }, { key: 'order', label: 'Order', type: 'number' },
      { key: 'supplier', label: 'Cheapest with enough', type: 'text' }, { key: 'price', label: 'Price', type: 'money' }, { key: 'cost', label: 'Order cost', type: 'money' }, { key: 'supplier_has', label: 'Supplier has', type: 'number' }, { key: 'lead_days', label: 'Lead days', type: 'number' }, { key: 'why', label: 'Why', type: 'text' }, { key: 'jobs', label: 'Jobs', type: 'text' }] },
  price_sheets: { label: 'Supplier price sheets, one row per item per sheet', need: 'staff', link: '/records', path: '/api/ops/records/price-sheets', rows: 'rows',
    hint: 'read from the price lists saved in Records; cheapest_in_stock is yes on the lowest price for that code among sheets that show stock', fields: [
    { key: 'code', label: 'Code', type: 'text' }, { key: 'name', label: 'Item', type: 'text' }, { key: 'supplier', label: 'Supplier', type: 'text' }, { key: 'price', label: 'Price', type: 'money' }, { key: 'in_stock', label: 'In stock', type: 'number' },
    { key: 'lead_days', label: 'Lead days', type: 'number' }, { key: 'cheapest_in_stock', label: 'Cheapest with stock', type: 'yesno' }, { key: 'sheet', label: 'Price sheet', type: 'text' }, { key: 'saved', label: 'Saved', type: 'date' }] },
  suppliers: { label: 'Suppliers and subcontractors', need: 'purchasing', link: '/purchasing', path: '/api/ops/purchasing/suppliers', rows: 'suppliers', fields: [
    { key: 'name', label: 'Supplier', type: 'text' }, { key: 'kind', label: 'Kind', type: 'choice', options: ['rental', 'subcontractor', 'supplier', 'lodging', 'other'] }, { key: 'contact', label: 'Contact', type: 'text' },
    { key: 'phone', label: 'Phone', type: 'phone' }, { key: 'email', label: 'Email', type: 'email' }, { key: 'pos', label: 'Purchase orders', type: 'number' }, { key: 'active', label: 'Active', type: 'yesno' }] },
  purchase_orders: { label: 'Purchase orders', need: 'purchasing', link: '/purchasing/{id}', path: '/api/ops/purchasing', rows: 'purchase_orders', hint: 'total is the planned cost, actual what has been received or used so far', fields: [
    { key: 'number', label: 'PO', type: 'text' }, { key: 'supplier', label: 'Supplier', type: 'text' }, { key: 'status', label: 'Status', type: 'choice', options: ['draft', 'approved', 'issued', 'closed', 'void'] }, { key: 'project_number', label: 'Project', type: 'text' },
    { key: 'needed_by', label: 'Needed by', type: 'date' }, { key: 'total', label: 'Total', type: 'money' }, { key: 'actual', label: 'Actual so far', type: 'money' }, { key: 'committed', label: 'Still committed', type: 'money' }, { key: 'issued_at', label: 'Issued', type: 'date' }, { key: 'created_by', label: 'Made by', type: 'text' }] },
  price_book: { label: 'Price book: what the company charges', need: 'staff', link: '/prices', path: '/api/ops/prices', rows: 'items', hint: "customer is Standard for the company's own rates, or the customer a special rate belongs to",
    rowsOf: j => (j.items ?? []).map((i: any) => ({ id: i.id, code: i.code, label: i.label, kind: i.kind, uom: i.uom, rate: i.rate, customer: i.customer || 'Standard', unit_type: i.unit_type })), fields: [
    { key: 'label', label: 'Item', type: 'text' }, { key: 'code', label: 'Code', type: 'text' }, { key: 'rate', label: 'Rate', type: 'money' }, { key: 'uom', label: 'Per', type: 'text' }, { key: 'customer', label: 'Customer', type: 'text' }, { key: 'kind', label: 'Kind', type: 'text' }] },
  quotes: { label: 'Quotes', need: 'quotes', link: '/quotes/{id}', path: '/api/ops/quotes', rows: 'quotes', fields: [
    { key: 'number', label: 'Quote', type: 'text' }, { key: 'title', label: 'Work', type: 'text' }, { key: 'customer', label: 'Customer', type: 'text' }, { key: 'status', label: 'Status', type: 'choice', options: ['draft', 'sent', 'accepted', 'declined', 'expired'] },
    { key: 'total', label: 'Total', type: 'money' }, { key: 'created_at', label: 'Made', type: 'date' }, { key: 'sent_at', label: 'Sent', type: 'date' }, { key: 'accepted_at', label: 'Accepted', type: 'date' }, { key: 'valid_until', label: 'Valid until', type: 'date' }, { key: 'job_number', label: 'Job', type: 'text' },
    { key: 'opened_times', label: 'Times opened by the customer', type: 'number' }, { key: 'last_opened', label: 'Last opened', type: 'date' }, { key: 'on_screen_now', label: 'On their screen now', type: 'yesno' }, { key: 'looking_at', label: 'Option last on their screen', type: 'text' }, { key: 'option_names', label: 'Options offered', type: 'text' }, { key: 'signed_option', label: 'Option signed', type: 'text' }, { key: 'deposit_invoice', label: 'Deposit invoice', type: 'text' }] },
  rentals: { label: 'Rentals: what is booked, asked for, out and back, one row per rental', need: 'rentals', link: '/rentals?open={number}', path: '/api/ops/rentals', rows: 'rentals',
    hint: 'for anything the company rents out: which item goes where and when, who has it, what is due back, booking requests. These are never in jobs. promised is yes when a person confirmed it or it is out; a requested one is not promised, so show its status or keep it apart. place is where it is delivered and is empty when the customer picks it up',
    rowsOf: j => (j.rentals ?? []).map((r: any) => ({ ...r, kind: r.kind === 'buy' ? 'sale' : 'rental', promised: yn(['confirmed', 'out'].includes(r.status)), overdue: yn(r.overdue) })), fields: [
    { key: 'number', label: 'Rental', type: 'text' }, { key: 'item', label: 'Item', type: 'text' }, { key: 'who', label: 'Customer', type: 'text' }, { key: 'start_date', label: 'Out', type: 'date' }, { key: 'end_date', label: 'Back', type: 'date' },
    { key: 'status', label: 'Status', type: 'choice', options: ['requested', 'confirmed', 'out', 'returned', 'sold', 'declined', 'cancelled'] }, { key: 'promised', label: 'Promised', type: 'yesno' }, { key: 'handoff', label: 'Handover', type: 'choice', options: ['pickup', 'delivery'] }, { key: 'place', label: 'Delivered to', type: 'text' },
    { key: 'qty', label: 'How many', type: 'number' }, { key: 'category', label: 'Category', type: 'text' }, { key: 'overdue', label: 'Overdue', type: 'yesno' }, { key: 'kind', label: 'Rental or sale', type: 'choice', options: ['rental', 'sale'] }, { key: 'estimate', label: 'Estimate', type: 'money' }] },
  rental_items: { label: 'Things the company rents out or sells, with prices', need: 'rentals', link: '/rentals', path: '/api/ops/rentals', rows: 'items',
    hint: 'one row per item; free_today is yes when at least one is free today and not_free_why says why not. For who has an item on other days use core:rentals',
    rowsOf: j => (j.items ?? []).filter((i: any) => i.active).map((i: any) => ({ ...i, free_today: i.today ? yn(i.today.ok) : null, not_free_why: i.today?.ok ? '' : (i.today?.reasons ?? []).join(' '), for_rent: yn(i.rent), for_sale: yn(i.sell), on_booking_page: yn(i.listed) })), fields: [
    { key: 'name', label: 'Item', type: 'text' }, { key: 'category', label: 'Category', type: 'text' }, { key: 'free_today', label: 'Free today', type: 'yesno' }, { key: 'not_free_why', label: 'Why not free', type: 'text' }, { key: 'out', label: 'Out now', type: 'number' }, { key: 'qty', label: 'How many we have', type: 'number' },
    { key: 'price_day', label: 'Day', type: 'money' }, { key: 'price_week', label: 'Week', type: 'money' }, { key: 'price_month', label: 'Month', type: 'money' }, { key: 'price_once', label: 'Flat price', type: 'money' }, { key: 'sale_price', label: 'Sale price', type: 'money' },
    { key: 'for_rent', label: 'For rent', type: 'yesno' }, { key: 'for_sale', label: 'For sale', type: 'yesno' }, { key: 'on_booking_page', label: 'On the booking page', type: 'yesno' }] },
  pay_rates: { label: 'Pay rates by person (owner and office)', need: 'payroll', link: '/people/{person_id}', path: '/api/ops/timesheets/rates', rows: 'rates', hint: 'rate is per hour for hourly, per year for salary, per day for day, per job for job',
    rowsOf: j => (j.rates ?? []).map((r: any) => ({ ...r, id: r.person_id })), fields: [
    { key: 'name', label: 'Name', type: 'text' }, { key: 'position', label: 'Position', type: 'text' }, { key: 'rate', label: 'Pay rate', type: 'money' }, { key: 'pay_type', label: 'Paid by', type: 'choice', options: ['hourly', 'salary', 'day', 'job'] }] },
  customers: { label: 'Customers', path: '/api/ops/customers', rows: 'customers', link: '/customers/{id}', fields: [
    { key: 'name', label: 'Customer', type: 'text' }, { key: 'jobs', label: 'Jobs', type: 'number' }, { key: 'open_jobs', label: 'Open jobs', type: 'number' },
    { key: 'sites', label: 'Sites', type: 'number' }, { key: 'last_job', label: 'Last job', type: 'date' }] },
  tickets: { label: 'Work orders: the record of finished work', hint: "the newest 400; based at (yard) is where the unit on it is based", path: '/api/ops/tickets', rows: 'tickets', link: '/tickets/{id}', fields: [
    { key: 'number', label: 'Number', type: 'text' }, { key: 'customer', label: 'Customer', type: 'text' }, { key: 'job_number', label: 'Job', type: 'text' },
    { key: 'unit_no', label: 'Unit', type: 'text' }, { key: 'yard', label: 'Based at', type: 'text' }, { key: 'work_date', label: 'Work date', type: 'date' },
    { key: 'status', label: 'Status', type: 'choice', options: ['draft', 'submitted', 'signed', 'approved', 'disputed', 'invoiced'] },
    { key: 'total', label: 'Total', type: 'money' }, { key: 'po', label: 'PO', type: 'text' }, { key: 'afe', label: 'Reference', type: 'text' }, { key: 'signed_name', label: 'Signed by', type: 'text' }] },
  people: { label: 'People', path: '/api/ops/people', rows: 'people', link: '/people/{id}', need: 'staff', fields: [
    { key: 'name', label: 'Name', type: 'text' }, { key: 'position', label: 'Position', type: 'text' }, { key: 'yard', label: 'Based at', type: 'text' },
    { key: 'status', label: 'Status', type: 'choice', options: ['active', 'leave', 'inactive'] }, { key: 'on_call', label: 'On call', type: 'yesno' },
    { key: 'working_now', label: 'Working now', type: 'yesno' }, { key: 'last_worked', label: 'Last worked', type: 'date' }, { key: 'licence_class', label: 'Licence class', type: 'text' },
    { key: 'licence_expiry', label: 'Licence expiry', type: 'date', expires: true }] },
  certs: { label: 'Certificates and licences people hold', hint: "one row per certificate a person holds, with its expiry; due says expired, within 30 days, later or no expiry", path: '/api/ops/people', rows: 'people', rowsOf: certRows, link: '/people/{person_id}', need: 'staff', fields: [
    { key: 'person', label: 'Person', type: 'text' }, { key: 'position', label: 'Position', type: 'text' }, { key: 'yard', label: 'Based at', type: 'text' },
    { key: 'ticket', label: 'Certificate', type: 'text' }, { key: 'expires', label: 'Expires', type: 'date', expires: true }, { key: 'issued', label: 'Issued', type: 'date' },
    { key: 'days_left', label: 'Days left', type: 'number' }, { key: 'due', label: 'Due', type: 'choice', options: ['expired', 'within 30 days', 'later', 'no expiry'] },
    { key: 'person_status', label: 'Person status', type: 'choice', options: ['active', 'leave', 'inactive'] }] },
  invoices: { label: 'Invoices', path: '/api/ops/invoices', rows: 'invoices', link: '/invoices/{id}', need: 'billing', fields: [
    { key: 'number', label: 'Invoice', type: 'text' }, { key: 'customer', label: 'Customer', type: 'text' },
    { key: 'status', label: 'Status', type: 'choice', options: ['draft', 'sent', 'paid', 'void'] }, { key: 'issue_date', label: 'Issued', type: 'date' },
    { key: 'due_date', label: 'Due', type: 'date' }, { key: 'paid_at', label: 'Paid', type: 'date' }, { key: 'overdue', label: 'Overdue', type: 'yesno' },
    { key: 'subtotal', label: 'Subtotal', type: 'money' }, { key: 'gst', label: 'GST', type: 'money' }, { key: 'total', label: 'Total', type: 'money' }, { key: 'po', label: 'PO', type: 'text' }] },
  crew_now: { label: 'People on shift today and location sharing', need: 'live.view', link: '/live',
    hint: "one row per person who started their day or sent a position today; on_shift says they started and haven't ended their day; location_on says their phone is sharing location now (no means location is off)",
    path: '/api/ops/live', rows: 'people',
    rowsOf: j => (j.people ?? []).map((p: any) => ({ id: p.person_id, name: p.name, on_shift: yn(p.onShift), location_on: yn(p.sharing), last_seen: p.local ?? '', minutes_since: p.minutes ?? null, unit: p.unit?.unit_no ?? '', job: p.job?.number ?? '' })),
    fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'on_shift', label: 'On shift', type: 'yesno' }, { key: 'location_on', label: 'Location on', type: 'yesno' },
      { key: 'last_seen', label: 'Last seen', type: 'text' }, { key: 'minutes_since', label: 'Minutes since', type: 'number' }, { key: 'unit', label: 'Unit', type: 'text' }, { key: 'job', label: 'Job', type: 'text' }] },
  emails: { label: 'Emails in the company inbox', need: 'inbox', link: '/inbox',
    hint: `each email ${PRODUCT} read, with what it is about; matters says it is urgent or needs a reply and isn't done; received is the day it came in`,
    path: '/api/ops/connect/inbox', rows: 'messages',
    rowsOf: j => (j.messages ?? []).map((m: any) => ({ id: m.id, received: String(m.received_local ?? m.received_at ?? '').slice(0, 10), time: String(m.received_local ?? m.received_at ?? '').slice(11, 16), from: m.from_name || m.from_addr, subject: m.subject, about: m.summary,
      category: m.category, urgency: m.urgency, needs_reply: yn(m.needs_reply), matters: yn(m.state !== 'done' && (m.urgency === 'urgent' || !!m.needs_reply)), done: yn(m.state === 'done'), customer: m.customer ?? '', job: m.job_number ?? '' })),
    fields: [{ key: 'received', label: 'Received', type: 'date' }, { key: 'time', label: 'Time', type: 'text' }, { key: 'from', label: 'From', type: 'text' }, { key: 'subject', label: 'Subject', type: 'text' },
      { key: 'about', label: 'About', type: 'text' }, { key: 'category', label: 'Kind', type: 'choice', options: ['request', 'complaint', 'invoice', 'quote', 'ticket', 'schedule', 'safety', 'other'] },
      { key: 'urgency', label: 'Urgency', type: 'choice', options: ['urgent', 'normal', 'low'] }, { key: 'needs_reply', label: 'Needs a reply', type: 'yesno' }, { key: 'matters', label: 'Matters', type: 'yesno' },
      { key: 'done', label: 'Done', type: 'yesno' }, { key: 'customer', label: 'Customer', type: 'text' }, { key: 'job', label: 'Job', type: 'text' }] },
  pay_month: { label: "Hours and pay by person, this month and last month, next to everyone's average (owners only)", need: 'owner', link: '/timesheets',
    hint: "one row per person per month they worked; period is 'last month' or 'this month' (filter on it); crew_avg_hours and crew_avg_pay are the average of everyone else who worked that month, with no names (blank when fewer than 3 others worked, so no one can be picked out); pay is before deductions, from timesheets and pay rates",
    path: '/api/ops/timesheets/month-pay', rows: 'people',
    fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'position', label: 'Position', type: 'text' }, { key: 'period', label: 'Period', type: 'choice', options: ['last month', 'this month'] }, { key: 'month', label: 'Month', type: 'text' },
      { key: 'hours', label: 'Hours', type: 'number' }, { key: 'overtime', label: 'Overtime hours', type: 'number' }, { key: 'days_worked', label: 'Days worked', type: 'number' }, { key: 'pay', label: 'Pay', type: 'money' },
      { key: 'crew_avg_hours', label: 'Everyone\'s average hours', type: 'number' }, { key: 'crew_avg_pay', label: 'Everyone\'s average pay', type: 'money' }, { key: 'crew_count', label: 'Others in the average', type: 'number' }] },
  rotation: { label: 'Rotation: who is on today and their run of days', need: 'roster', link: '/roster',
    hint: "one row per active person; today is what they are on today (or Free, or Booked off); available_today is yes when they are free, and no when they are on a job or booked off: use it for people available and unavailable; days_on_in_a_row counts from today; next_day_off is their next day with nothing on",
    path: '/api/ops/roster?everyone=1&weeks=4', rows: 'people', rowsOf: rotationRows,
    fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'position', label: 'Position', type: 'text' }, { key: 'today', label: 'Today', type: 'text' },
      { key: 'working_today', label: 'Working today', type: 'yesno' }, { key: 'available_today', label: 'Available today', type: 'yesno' }, { key: 'days_on_in_a_row', label: 'Days on in a row', type: 'number' }, { key: 'next_day_off', label: 'Next day off', type: 'date' },
      { key: 'longest_run', label: 'Longest run', type: 'number' }] },
};

type PropCheck = (v: any, ctx: Ctx) => any;   // returns the cleaned value or throws
interface Ctx { fieldsOf: (source: string) => Field[] | null; categorySources: string[] }
export interface CatalogEntry { description: string; container?: boolean; props: Record<string, { check: PropCheck; optional?: boolean; describe: string }> }

const bad = (m: string) => { throw new Error(m); };
/** Date ranges a view can filter by, counted from the company's today. */
export const DATE_RANGES = ['today', 'tomorrow', 'today_and_tomorrow', 'this_week', 'last_week', 'this_month', 'last_month', 'this_year', 'last_7_days', 'last_30_days', 'last_90_days', 'next_7_days', 'next_30_days', 'past'] as const;
export type DateRange = typeof DATE_RANGES[number];
export type FilterItem = { field: string; is?: string; has?: string; within?: DateRange; from?: string; to?: string; min?: number; max?: number };
const addDaysYmd = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
/** First and last day (inclusive) of a named range, from today (YYYY-MM-DD in the company's time zone). */
export function dateWindow(within: DateRange, today: string): { from: string; to: string } {
  const dow = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7, monday = addDaysYmd(today, -dow);
  const [y, m] = today.split('-').map(Number), first = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, '0')}-01`;
  const lastOf = (yy: number, mm: number) => addDaysYmd(mm === 12 ? first(yy + 1, 1) : first(yy, mm + 1), -1);
  switch (within) {
    case 'today': return { from: today, to: today };
    case 'tomorrow': return { from: addDaysYmd(today, 1), to: addDaysYmd(today, 1) };
    case 'today_and_tomorrow': return { from: today, to: addDaysYmd(today, 1) };
    case 'this_week': return { from: monday, to: addDaysYmd(monday, 6) };
    case 'last_week': return { from: addDaysYmd(monday, -7), to: addDaysYmd(monday, -1) };
    case 'this_month': return { from: first(y, m), to: lastOf(y, m) };
    case 'last_month': { const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1]; return { from: first(py, pm), to: lastOf(py, pm) }; }
    case 'this_year': return { from: `${y}-01-01`, to: `${y}-12-31` };
    case 'last_7_days': return { from: addDaysYmd(today, -6), to: today };
    case 'last_30_days': return { from: addDaysYmd(today, -29), to: today };
    case 'last_90_days': return { from: addDaysYmd(today, -89), to: today };
    case 'next_7_days': return { from: today, to: addDaysYmd(today, 6) };
    case 'next_30_days': return { from: today, to: addDaysYmd(today, 29) };
    case 'past': return { from: '0000-01-01', to: addDaysYmd(today, -1) };
  }
}
export const RANGE_LABEL: Record<DateRange, string> = { today: 'Today', tomorrow: 'Tomorrow', today_and_tomorrow: 'Today and tomorrow', this_week: 'This week', last_week: 'Last week', this_month: 'This month', last_month: 'Last month', this_year: 'This year', last_7_days: 'Last 7 days', last_30_days: 'Last 30 days', last_90_days: 'Last 90 days', next_7_days: 'Next 7 days', next_30_days: 'Next 30 days', past: 'Before today' };
/** Does a row pass one filter item. A date range never matches a row with no date. */
export function passes(row: Record<string, any>, f: FilterItem, today: string) {
  if (f.within || f.from || f.to) {
    const d = String(row[f.field] ?? '').slice(0, 10); if (!YMD_RE.test(d)) return false;
    const w = f.within ? dateWindow(f.within, today) : { from: f.from ?? '0000-01-01', to: f.to ?? '9999-12-31' };
    return d >= w.from && d <= w.to;
  }
  if (f.min !== undefined || f.max !== undefined) { const v = row[f.field], n = Number(v); return v !== '' && v !== null && v !== undefined && Number.isFinite(n) && (f.min === undefined || n >= f.min) && (f.max === undefined || n <= f.max); }
  if (f.has !== undefined) return String(row[f.field] ?? '').toLowerCase().includes(String(f.has).toLowerCase());
  return String(row[f.field] ?? '').toLowerCase() === String(f.is ?? '').toLowerCase();
}
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const YES = ['yes', 'y', 'true', '1', 'done', 'checked', 'complete', 'completed', 'on'], NO = ['no', 'n', 'false', '0', 'not done', 'unchecked', 'off'];
/** A filter or button value as the record stores it: 'yes'/'no' for a yes/no field, the exact option for a pick list. */
function asStored(v: unknown, f?: Field) {
  const raw = String(v ?? '').trim(), low = raw.toLowerCase(), tail = low.replace(/^[^=:]*[=:]\s*/, '');
  if (f?.type === 'yesno') return YES.includes(low) ? 'yes' : NO.includes(low) ? 'no' : YES.includes(tail) ? 'yes' : NO.includes(tail) ? 'no' : raw;
  if (f?.type === 'choice') { const o = f.options ?? [], flat = (x: string) => x.toLowerCase().replace(/[\s_-]+/g, '');
    return o.find(x => x.toLowerCase() === low) ?? o.find(x => flat(x) === flat(raw)) ?? o.find(x => flat(x) === flat(tail)) ?? raw; }
  return raw;
}
const text = (max: number) => (v: any) => { const s = String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim(); if (!s) bad('empty text'); return s.slice(0, max); };
const oneOf = <T extends string>(list: readonly T[]) => (v: any) => list.includes(v) ? v as T : bad(`must be one of ${list.join(', ')}`);
const int = (lo: number, hi: number) => (v: any) => { const n = Math.round(Number(v)); if (!Number.isFinite(n)) bad('not a number'); return Math.min(hi, Math.max(lo, n)); };
const source: PropCheck = (v, ctx) => { const s = String(v ?? ''); if (!ctx.fieldsOf(s)) bad(`unknown source ${s}`); return s; };
/** A field of the element's own source. Checked after the source. */
const fieldOf = (v: any) => String(v ?? '');
/** A source that has a place to pin on a map (only some core sources do). */
/** A core source's list path for a given today: {-30} and {+30} are days from today (the company's today on the server). */
export function corePath(key: string, today: string) {
  const c = CORE_SOURCES[key]; return c ? c.path.replace(/\{([+-]\d+)\}/g, (_, n) => addDaysYmd(today, Number(n))) : '';
}
/** A core list response as the blocks read it. Core records carry yes/no as true/false or 1/0; the blocks read 'yes' and
 * 'no', as category records store them. Some carry an object for "yes, and here is when" (working_now: { unit, until });
 * a date can be { start, end }. Shared by the screen and the server so both count the same rows. */
export function coreRows(key: string, got: any): Record<string, any>[] {
  const c = CORE_SOURCES[key]; if (!c) return [];
  const yn = c.fields.filter(f => f.type === 'yesno').map(f => f.key), dt = c.fields.filter(f => f.type === 'date').map(f => f.key);
  return (c.rowsOf ? c.rowsOf(got) : got?.[c.rows] ?? []).map((x: any) => {
    const o = { ...x };
    for (const k of yn) o[k] = o[k] === true || o[k] === 1 || o[k] === '1' || o[k] === 'yes' || (o[k] != null && typeof o[k] === 'object') ? 'yes' : 'no';
    for (const k of dt) if (o[k] && typeof o[k] === 'object') o[k] = String(o[k].end ?? o[k].start ?? '').slice(0, 10) || null;
    return o;
  });
}
/** Where a core row sits on a map, or null when it has no place (no site location, no location set). */
export function placeOf(key: string, r: Record<string, any>): [number, number] | null {
  const pl = CORE_SOURCES[key]?.place; if (!pl || r[pl.lat] == null || r[pl.lon] == null) return null;
  const x = Number(r[pl.lon]), y = Number(r[pl.lat]);
  return Number.isFinite(x) && Number.isFinite(y) && (x !== 0 || y !== 0) ? [x, y] : null;
}
/** A map drawn by the AI on the site map (2026-12-15): the same checked MapBlock props a view uses, as a one-block spec. */
export function checkMapLayer(raw: any): ViewSpec {
  const props = raw && typeof raw === 'object' && raw.type === 'MapBlock' ? raw.props : raw;
  return checkSpec({ root: 'map', elements: { map: { type: 'MapBlock', props } } }, { fieldsOf: s => s.startsWith('core:') ? CORE_SOURCES[s.slice(5)]?.fields ?? null : null, categorySources: [] });
}
const placeSource: PropCheck = (v, ctx) => { const s = source(v, ctx); if (!CORE_SOURCES[s.replace(/^core:/, '')]?.place || !s.startsWith('core:')) bad(`${s} has no place to put on a map`); return s; };
const MEASURE = { describe: '{ op: "count" | "sum" | "avg", field?: a number or money field (not for count) }', check: (v: any) => { const op = oneOf(['count', 'sum', 'avg'] as const)(v?.op ?? 'count'); return op === 'count' ? { op } : { op, field: String(v?.field ?? '') }; } };
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const FILTER = { optional: true, describe: `[{ field, is: a value } or { field: a text field, has: words it contains (a first name, part of a subject) } or { field: a number or money field, min?: number, max?: number } (both included) or { field: a date field, within: ${DATE_RANGES.join(' | ')} } or { field: a date field, from?: YYYY-MM-DD, to?: YYYY-MM-DD }] up to 12, all must match. Ranges count from today in the company's time zone; weeks start Monday`,
  check: (v: any) => (Array.isArray(v) ? v : []).slice(0, 12).map((f: any): FilterItem => {
    const field = String(f?.field ?? '');
    if (f?.within !== undefined) return { field, within: oneOf(DATE_RANGES)(String(f.within).trim().toLowerCase().replace(/[\s-]+/g, '_')) };
    if (f?.from !== undefined || f?.to !== undefined) {
      const from = f.from ? String(f.from).slice(0, 10) : undefined, to = f.to ? String(f.to).slice(0, 10) : undefined;
      if ((from && !YMD.test(from)) || (to && !YMD.test(to))) bad('a date range is written YYYY-MM-DD');
      if (from && to && from > to) bad('a date range ends before it starts');
      return { field, ...(from ? { from } : {}), ...(to ? { to } : {}) };
    }
    if (f?.min !== undefined || f?.max !== undefined) {
      const n = (v: unknown) => { if (v === undefined || v === null || v === '') return undefined; const x = Number(v); if (!Number.isFinite(x)) bad('min and max are numbers'); return x; }, min = n(f.min), max = n(f.max);
      if (min !== undefined && max !== undefined && min > max) bad('min is above max');
      return { field, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
    }
    if (f?.has !== undefined) { const has = String(f.has).trim().slice(0, 300); if (!has) bad('a contains filter needs words'); return { field, has }; }
    // Without a value to match, a filter would quietly count nothing: a false 0 on someone's dashboard (2026-12-16).
    const is = f?.is ?? f?.value ?? f?.equals; if (is === undefined || is === null) bad(`the filter on ${field} does not say what to match`);
    return { field, is: String(is).slice(0, 300) };
  }) };

export const CATALOG: Record<string, CatalogEntry> = {
  Stack: { container: true, description: 'Lays its children out top to bottom. Use as the root.', props: {} },
  Grid: { container: true, description: 'Lays its children side by side (they wrap on a phone).', props: { columns: { check: int(1, 4), describe: '1 to 4' } } },
  Heading: { description: 'A section heading.', props: { text: { check: text(80), describe: 'up to 80 characters' } } },
  Note: { description: 'A short plain sentence that explains what the view shows.', props: { text: { check: text(300), describe: 'up to 300 characters' } } },
  KpiCard: { description: 'One number: a count or a total. Pressing it opens the list of records behind the number.', props: { label: { check: text(40), describe: 'up to 40 characters' }, source: { check: source, describe: 'a source id' }, measure: MEASURE, filter: FILTER,
    tone: { optional: true, check: oneOf(['good', 'watch', 'bad'] as const), describe: '"good" (green), "watch" (yellow) or "bad" (red), only when the ask wants status colours: what a number above zero means here. A watch or bad number at zero shows green' } } },
  DataTable: { description: 'A table of records. Rows open the record.', props: {
    title: { check: text(60), optional: true, describe: 'optional' }, source: { check: source, describe: 'a source id' },
    columns: { describe: 'field keys, 4 to 8 read best, up to 20 when they ask for more', check: (v: any) => { const a = (Array.isArray(v) ? v : []).map(String).slice(0, 20); if (!a.length) bad('no columns'); return a; } },
    filter: FILTER,
    sort: { optional: true, describe: '{ field, dir: "asc" | "desc" }', check: (v: any) => ({ field: String(v?.field ?? ''), dir: v?.dir === 'desc' ? 'desc' : 'asc' }) },
    limit: { optional: true, check: int(1, 2000), describe: '1 to 2000, default 50' },
    rowAction: { optional: true, describe: 'only for a category source: { label, field: a choice or yesno field, value } sets that field on the row after the person confirms', check: (v: any) => ({ label: text(30)(v?.label), field: String(v?.field ?? ''), value: String(v?.value ?? '').slice(0, 300) }) },
  } },
  BarChart: { description: 'Bars: records grouped by one field.', props: { title: { check: text(60), describe: 'up to 60 characters' }, source: { check: source, describe: 'a source id' }, groupBy: { check: fieldOf, describe: 'a field key' }, measure: MEASURE, filter: FILTER } },
  LineChart: { description: 'A line over time.', props: { title: { check: text(60), describe: 'up to 60 characters' }, source: { check: source, describe: 'a source id' }, dateField: { check: fieldOf, describe: 'a date field key' }, bucket: { check: oneOf(['day', 'week', 'month'] as const), describe: 'day | week | month' }, measure: MEASURE, filter: FILTER } },
  KanbanList: { description: 'Columns of cards, one column per value of a choice field.', props: { title: { check: text(60), optional: true, describe: 'optional' }, source: { check: source, describe: 'a source id' }, groupBy: { check: fieldOf, describe: 'a choice field key' }, cardTitle: { check: fieldOf, describe: 'a field key' }, cardFields: { optional: true, describe: 'up to 3 field keys', check: (v: any) => (Array.isArray(v) ? v : []).map(String).slice(0, 3) }, filter: FILTER } },
  StatusBadges: { description: 'A row of badges: how many records have each value of a choice field.', props: { source: { check: source, describe: 'a source id' }, field: { check: fieldOf, describe: 'a choice or yes/no field key' } } },
  FilterBar: { description: 'Search and pick filters that narrow every block of the view that uses the same source.', props: { source: { check: source, describe: 'a source id' }, fields: { describe: 'up to 3 choice or yes/no field keys to filter by', check: (v: any) => (Array.isArray(v) ? v : []).map(String).slice(0, 3) }, dateField: { optional: true, check: fieldOf, describe: 'optional date field key: adds a date picker (this week, this month, last 30 days, a custom range)' }, dateRange: { optional: true, check: oneOf(DATE_RANGES), describe: `optional starting range for the date picker: ${DATE_RANGES.join(' | ')}` } } },
  MapBlock: { description: `A satellite map with a pin for each record that has a place: ${Object.entries(CORE_SOURCES).filter(([, v]) => v.place).map(([k, v]) => `core:${k} at ${v.place!.what}`).join(', ')}. Pins open the record. An optional second layer (also) puts another of those sources on the same map in a second colour, for asks like "this week's jobs and idle units on the map". Records with no place are counted under the map.`, props: {
    title: { check: text(60), optional: true, describe: 'optional' }, source: { check: (v: any, ctx: Ctx) => placeSource(v, ctx), describe: 'a source id that has a place' },
    label: { check: fieldOf, optional: true, describe: 'optional field key: the pin name' }, filter: FILTER,
    also: { optional: true, describe: '{ source: another source with a place, label?: field key, filter?: as filter }', check: (v: any, ctx: Ctx) => ({ source: placeSource(v?.source, ctx), ...(v?.label ? { label: String(v.label) } : {}), filter: FILTER.check(v?.filter) }) },
    base: { check: oneOf(['satellite', 'hybrid', 'road'] as const), optional: true, describe: '"satellite" (default), "hybrid" (with road names) or "road"' },
  } },
  ActionButton: { description: `A button that opens a regular ${PRODUCT} screen: the add form of a category, or a core screen. It never changes anything by itself.`, props: { label: { check: text(30), describe: 'up to 30 characters' }, action: { check: oneOf(['add_record', 'open'] as const), describe: '"add_record" (a category source) or "open"' }, target: { check: (v: any) => String(v ?? ''), describe: 'for add_record: a category source id; for open: one of ' + '/jobs, /board, /fleet, /customers, /people, /calendar' } } },
};
export const OPEN_TARGETS = ['/jobs', '/board', '/fleet', '/customers', '/people', '/calendar'];
const FIELD_PROPS: Record<string, string[]> = { DataTable: [], BarChart: ['groupBy'], LineChart: ['dateField'], KanbanList: ['groupBy', 'cardTitle'], StatusBadges: ['field'], MapBlock: ['label'] };

export interface ViewElement { type: string; props: Record<string, any>; children: string[] }
/** A column a view works out for itself from its source's fields. */
export interface ViewCalc { source: string; key: string; label: string; formula: string; shows: Shows }
export interface ViewSpec { root: string; elements: Record<string, ViewElement>; calculated?: ViewCalc[] }
const MAX_CALCS = 40;
/** A source's fields with the view's own worked-out columns added. */
export const withCalcs = (src: string, fields: Field[], calcs?: ViewCalc[]): Field[] => [...fields, ...(calcs ?? []).filter(x => x.source === src).map(x => asShown({ key: x.key, label: x.label, type: 'calc', formula: x.formula, shows: x.shows }))];
function readCalcs(raw: any, ctx: Ctx): ViewCalc[] {
  const list = Array.isArray(raw) ? raw : []; if (list.length > MAX_CALCS) bad(`A view can work out up to ${MAX_CALCS} columns.`);
  const out: ViewCalc[] = [];
  for (const x of list) {
    const source = String(x?.source ?? ''), base = ctx.fieldsOf(source) ?? bad(`unknown source ${source}`), label = String(x?.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 40), key = String(x?.key ?? '').toLowerCase();
    const have = withCalcs(source, base as Field[], out); if (!label) bad('A worked-out column needs a label.');
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(key) || have.some(f => f.key === key)) bad(`"${String(x?.key ?? '').slice(0, 40)}" is not a usable new key for ${label}.`);
    out.push({ source, key, label, formula: readFormula(x?.formula, have, { key, label, shows: readShows(x?.shows) }), shows: readShows(x?.shows) });
    checkCircles(withCalcs(source, base as Field[], out));
  }
  return out;
}
export const MAX_ELEMENTS = 80;

/** Check a spec against the catalog and the sources the viewer has. Returns a cleaned copy or throws a plain reason. */
export function checkSpec(raw: any, given: Ctx): ViewSpec {
  if (!raw || typeof raw !== 'object' || typeof raw.elements !== 'object') bad('The view has no elements.');
  const calcs = readCalcs(raw.calculated, given), ctx: Ctx = { ...given, fieldsOf: s => { const f = given.fieldsOf(s); return f && withCalcs(s, f, calcs); } };
  const ids = Object.keys(raw.elements).filter(k => /^[A-Za-z0-9_-]{1,40}$/.test(k));
  if (ids.length > MAX_ELEMENTS) bad(`A view can have up to ${MAX_ELEMENTS} blocks.`);
  if (!ids.includes(raw.root)) bad('The view has no starting block.');
  const out: ViewSpec = { root: raw.root, elements: {}, ...(calcs.length ? { calculated: calcs } : {}) };
  for (const id of ids) {
    const e = raw.elements[id], def = CATALOG[e?.type];
    if (!def) bad(`"${String(e?.type).slice(0, 30)}" is not one of the blocks ${PRODUCT} can draw.`);
    const props: Record<string, any> = {};
    for (const [k, p] of Object.entries(def.props)) {
      const v = e.props?.[k];
      if (v === undefined || v === null || v === '') { if (p.optional) continue; if (k === 'filter') continue; bad(`${e.type} needs ${k}.`); }
      try { props[k] = p.check(v, ctx); } catch (er) { bad(`${e.type} ${k}: ${(er as Error).message}`); }
    }
    // Every field a block names must be a field of its source.
    if (props.source) {
      const fields = ctx.fieldsOf(props.source)!, has = (f: string) => fields.some(x => x.key === f), typeOf = (f: string) => fields.find(x => x.key === f)?.type;
      const named = [...(FIELD_PROPS[e.type] ?? []).map(k => props[k]), ...(props.columns ?? []), ...(props.cardFields ?? []), ...(props.fields ?? []), ...(props.filter ?? []).map((f: any) => f.field), props.dateField, props.sort?.field, props.measure?.field, props.rowAction?.field].filter(x => x !== undefined && x !== '');
      for (const f of named) if (!has(f)) bad(`${e.type} names "${String(f).slice(0, 30)}", which is not a field of that source.`);
      if (props.measure?.op && props.measure.op !== 'count' && !['number', 'money'].includes(typeOf(props.measure.field) ?? '')) bad(`${e.type} can only add up a number or money field.`);
      if (e.type === 'LineChart' && typeOf(props.dateField) !== 'date') bad('A line chart needs a date field.');
      if (props.measure?.op === 'sum' && fields.find(x => x.key === props.measure.field)?.unit === '%') bad(`${e.type} adds up percents. Use avg for a percent.`);
      for (const f of (props.filter ?? []) as FilterItem[]) if ((f.within || f.from || f.to) && typeOf(f.field) !== 'date') bad(`${e.type} filters ${f.field} by date, but it is not a date field.`);
      for (const f of (props.filter ?? []) as FilterItem[]) if ((f.min !== undefined || f.max !== undefined) && !['number', 'money'].includes(typeOf(f.field) ?? '')) bad(`${e.type} filters ${f.field} by size, but it is not a number or money field.`);
      if (e.type === 'FilterBar' && props.dateField && typeOf(props.dateField) !== 'date') bad('A filter bar\'s date picker needs a date field.');
      // A filter's value is compared with what is stored ('yes'/'no' for yes/no, the option for a pick list). Models write
      // true, "Yes", "Done", "Not done" or "Done = Yes", and every one of those matched nothing (ad shoot, 2026-12-14).
      for (const f of (props.filter ?? []) as FilterItem[]) if (f.is !== undefined) f.is = asStored(f.is, fields.find(x => x.key === f.field));
      if (props.also) {
        const af = ctx.fieldsOf(props.also.source)!, ahas = (f: string) => af.some(x => x.key === f);
        for (const f of [props.also.label, ...(props.also.filter as FilterItem[]).map(x => x.field)].filter(Boolean)) if (!ahas(f)) bad(`MapBlock also names "${String(f).slice(0, 30)}", which is not a field of ${props.also.source}.`);
        for (const f of props.also.filter as FilterItem[]) {
          if ((f.within || f.from || f.to) && af.find(x => x.key === f.field)?.type !== 'date') bad(`MapBlock also filters ${f.field} by date, but it is not a date field.`);
          if ((f.min !== undefined || f.max !== undefined) && !['number', 'money'].includes(af.find(x => x.key === f.field)?.type ?? '')) bad(`MapBlock also filters ${f.field} by size, but it is not a number or money field.`);
          if (f.is !== undefined) f.is = asStored(f.is, af.find(x => x.key === f.field));
        }
        if (!props.also.filter.length) delete props.also.filter;
      }
      if (props.rowAction) {
        if (!ctx.categorySources.includes(props.source)) bad('A row button only works on your own category records.');
        const ft = typeOf(props.rowAction.field), opts = fields.find(x => x.key === props.rowAction.field)?.options ?? [];
        // Models write a yes/no value as true, "Yes" or "done", and a pick-list value in another case: read those as meant.
        const v = String(props.rowAction.value).trim(), low = v.toLowerCase();
        if (ft === 'yesno') props.rowAction.value = YES.includes(low) ? 'yes' : NO.includes(low) ? 'no' : v;
        if (ft === 'choice') props.rowAction.value = opts.find(o => o.toLowerCase() === low) ?? opts.find(o => o.toLowerCase().replace(/[\s_-]+/g, '') === low.replace(/[\s_-]+/g, '')) ?? v;
        if (ft === 'choice' ? !opts.includes(props.rowAction.value) : ft === 'yesno' ? !['yes', 'no'].includes(props.rowAction.value) : true)
          bad(ft === 'choice' || ft === 'yesno' ? `A row button sets ${props.rowAction.field} to one of: ${ft === 'yesno' ? 'yes, no' : opts.join(', ')}.` : `A row button can only set a pick-list or yes/no field; ${props.rowAction.field} is ${ft ?? 'not a field'}.`);
      }
    }
    if (e.type === 'ActionButton') {
      if (props.action === 'add_record' && !ctx.categorySources.includes(props.target)) bad('An add button must name one of your categories.');
      if (props.action === 'open' && !OPEN_TARGETS.includes(props.target)) bad(`An open button can go to ${OPEN_TARGETS.join(', ')}.`);
    }
    const kids = def.container ? (Array.isArray(e.children) ? e.children.map(String).filter((k: string) => ids.includes(k) && k !== id) : []) : [];
    out.elements[id] = { type: e.type, props, children: kids };
  }
  // Every block reachable from the root once (no loops, nothing shown twice).
  const seen = new Set<string>(); const walk = (id: string, depth: number) => { if (seen.has(id) || depth > 6) bad('The view loops back on itself.'); seen.add(id); for (const k of out.elements[id].children) walk(k, depth + 1); };
  walk(out.root, 0);
  for (const id of Object.keys(out.elements)) if (!seen.has(id)) delete out.elements[id];
  // A filter bar's date picker narrows every block on its source, so a block's own range on that same date field would
  // fight it (the picker would seem to do nothing). The picker wins: the block's range goes, and starts the picker if unset.
  for (const bar of Object.values(out.elements)) {
    if (bar.type !== 'FilterBar' || !bar.props.dateField) continue;
    for (const e of Object.values(out.elements)) {
      if (e === bar || e.props.source !== bar.props.source || !Array.isArray(e.props.filter)) continue;
      const own = (e.props.filter as FilterItem[]).filter(f => f.field === bar.props.dateField && (f.within || f.from || f.to));
      if (!own.length) continue;
      if (!bar.props.dateRange && own[0].within) bar.props.dateRange = own[0].within;
      e.props.filter = (e.props.filter as FilterItem[]).filter(f => !own.includes(f));
      if (!e.props.filter.length) delete e.props.filter;
    }
  }
  return out;
}

/** A view that looks only ahead on an expiry date hides the ones that have already run out (a hauler whose insurance
 *  ended 19 days ago was in no tile). When a drafted view does that and nothing in it counts the expired ones, add the
 *  tile that does. Works on a checked spec; only drafts go through here, so a saved view stays as its owner made it. */
export function withExpired(spec: ViewSpec, fieldsOf: Ctx['fieldsOf']): ViewSpec {
  const els = spec.elements, all = Object.values(els);
  const ahead = (f: FilterItem) => f.within === 'next_7_days' || f.within === 'next_30_days';
  for (const id of Object.keys(els)) {
    const e = els[id], src = e.props.source as string | undefined; if (!src || !Array.isArray(e.props.filter)) continue;
    const fields = fieldsOf(src) ?? [], dueKeys = ['due', ...fields.map(f => f.key).filter(k => k.endsWith('__due'))];
    for (const f of e.props.filter as FilterItem[]) {
      const field = fields.find(x => x.key === f.field); if (!ahead(f) || !field || !isExpiryField(field)) continue;
      const own = [`${f.field}__due`, ...(fields.some(x => x.key === `${f.field}__due`) ? [] : dueKeys)];
      const shown = all.some(x => x.props.source === src && ((x.props.filter ?? []) as FilterItem[]).some(y => (y.field === f.field && (y.within === 'past' || (!!y.to && !y.from))) || (own.includes(y.field) && y.is === 'expired')))
        || all.some(x => x.props.source === src && ((x.type === 'StatusBadges' && own.includes(x.props.field)) || (['BarChart', 'KanbanList'].includes(x.type) && own.includes(x.props.groupBy))));
      if (shown || Object.keys(els).length >= MAX_ELEMENTS) continue;
      const parent = Object.values(els).find(x => x.children.includes(id)); if (!parent) continue;
      let nid = `expired_${f.field}`.slice(0, 36); while (els[nid]) nid += 'x';
      const rest = (e.props.filter as FilterItem[]).filter(y => y !== f);
      els[nid] = { type: 'KpiCard', props: { label: `${field.label.slice(0, 26)}: ran out`, source: src, measure: { op: 'count' }, filter: [...rest, { field: f.field, within: 'past' }] }, children: [] };
      parent.children.splice(parent.children.indexOf(id), 0, nid); all.push(els[nid]);
    }
  }
  return spec;
}

/** A copy of a raw spec with every row button taken off, for when the board itself is fine and only its button is not. */
export function withoutRowActions(raw: any) {
  const els = Object.fromEntries(Object.entries(raw?.elements ?? {}).map(([k, e]: [string, any]) => { const { rowAction, ...props } = e?.props ?? {}; return [k, { ...e, props }]; }));
  return { ...raw, elements: els };
}

/** Keep the blocks that hold up when the rest of a drafted view does not: each block is checked on its own, the ones that
 *  fail are left out with their reason, and what is left is checked again whole. Null when nothing worth showing is left. */
export function salvage(raw: any, ctx: Ctx): { spec: ViewSpec; left: string[] } | null {
  const els = raw?.elements; if (!els || typeof els !== 'object') return null;
  let calculated = raw.calculated; try { readCalcs(calculated, ctx); } catch { calculated = undefined; }
  const keep: Record<string, any> = {}, left: string[] = [];
  for (const [id, e] of Object.entries<any>(els)) {
    if (CATALOG[e?.type]?.container) { keep[id] = e; continue; }
    if (Object.keys(keep).length >= MAX_ELEMENTS - 1) { left.push(`${e?.props?.title ?? e?.props?.label ?? e?.type}: too many blocks for one view`); continue; }
    try { checkSpec({ root: 'one', elements: { one: { type: 'Stack', props: {}, children: ['x'] }, x: e }, calculated }, ctx); keep[id] = e; }
    catch (er) { left.push(`${String(e?.props?.title ?? e?.props?.label ?? e?.type ?? 'a block').slice(0, 60)}: ${(er as Error).message}`); }
  }
  const kids = new Set(Object.values(keep).flatMap(e => Array.isArray(e.children) ? e.children : []));
  // A view whose starting block is missing or wrong still has its blocks: stack the ones nothing else holds.
  const root = keep[raw.root] && CATALOG[keep[raw.root].type]?.container ? raw.root : 'all';
  if (root === 'all') keep.all = { type: 'Stack', props: {}, children: Object.keys(keep).filter(k => !kids.has(k)) };
  try { const spec = checkSpec({ root, elements: keep, calculated }, ctx); return Object.values(spec.elements).some(e => e.props.source) ? { spec, left } : null; } catch { return null; }
}

/** The catalog, written out for the model's prompt. */
export function catalogPrompt() {
  return Object.entries(CATALOG).map(([name, d]) => `- ${name}${d.container ? ' (container: has children)' : ''}: ${d.description}${Object.keys(d.props).length ? ` Props: ${Object.entries(d.props).map(([k, p]) => `${k}${p.optional ? '?' : ''} (${p.describe})`).join('; ')}.` : ''}`).join('\n') + `\nColumns a view works out itself: next to root and elements a spec may have calculated: [{ source, key: a new lower_case key, label, formula, shows }], up to ${MAX_CALCS}. Use the key like any other field of that source: in columns, filters, sort, groups and totals. ${CALC_HELP}. When a source already has the figure, use that field.\nEvery view keeps itself up to date while it is open and works on a phone and a computer, so never say it cannot.`;
}
