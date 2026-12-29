// What a team's lead can ask their team agent to add, change or remove (2026-12-15), and what anyone can ask Ask for within
// their own role (team 'ask', 2026-12-16). The AI only prepares a change:
// it is checked here, kept on the server with what the record looked like, and shown to the lead with Confirm. The press
// saves it through the same route the screen uses, with the lead's own sign-in, so every rule and role check runs again
// and the earlier version is kept. A lead never gets more than their role allows: perm is the same permission the
// route asks for. Purchase orders and invoices are made as drafts: approving, issuing and sending them stay on their own
// screens. Not here on purpose: rates, pay, messages to anyone, sign-ins and settings.
import { bare, cash, roundTo } from './currency';
import { priceList, taxKey } from './tickets';
import { cleanOptions, costOf, totalsOf, hoursOf, daysOf, tidyOnSign, signDefault, checkOnSign } from './quotesign';
import { byName, CALC_HELP } from './workedout';
import { companyTypes, needsText } from './unitneeds';
import { permissions, type Tenant } from './tenant';
import type { Field as ListField } from './viewspec';
import { partNeeds, nextWeek } from './parts';
import { localToday } from './sample';
import { addDays } from './finance';
import { AGENT, PRODUCT } from '../brand.ts';
import { ACCESS } from './access';
import { relabel, vocab } from './words';
import { taxWords } from './tax';
import { companyTax } from './companytax';

const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const DAY = /^\d{4}-\d{2}-\d{2}$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/, STAMP = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
type V = Record<string, any>;
/** The company's own lists as the asker may see them (custom.ts, handed in by agents.ts). */
export interface Lists { /** Everyone who signs in here, and whether their role has the Follow-ups screen. */ people?: () => Promise<{ id: string; name: string; holds: boolean }[]>; all: () => Promise<{ id: string; name: string; slug: string; fields: ListField[] }[]>; read: (fields: ListField[], raw: V, partial: boolean) => V; may: (recordId: string) => Promise<boolean>; /** Check the fields of a list that is being made. */ make: (raw: unknown) => ListField[]; button: (listId: string, raw: V) => Promise<{ button: V; lines: Prepared['lines']; before: string }>;
  /** While a list button is being planned: what its earlier steps will have made by then. */ soon?: { suppliers: string[]; job: boolean } }
/** Stands for the job a button's earlier step makes. */
export const NEW_JOB = '{new_job}';
interface Field { d: string; req?: boolean; /** A list or a set of named values, read by build and shown by show. */ any?: boolean; num?: boolean; is?: RegExp; one?: string[]; needs?: boolean; col?: string }
interface Built { method: 'POST' | 'PATCH' | 'PUT' | 'DELETE'; path: string; body: V; title?: string; lines?: Prepared['lines']; before?: V }
interface Kind {
  teams: string[]; perm: string; verb: 'Add' | 'Change' | 'Remove' | 'Cancel' | 'Retire'; noun: string;
  says?: string;                       // what else the agent should know
  tbl?: string; by?: string;           // the record it works on, and what the lead calls it
  opens?: string;                      // the screen a new one opens on, before its id
  still?: (t: Tenant, body: V, before: V) => Promise<boolean>;   // for something new: are the facts it was built from unchanged?
  find?: (t: Tenant, name: string, f: V, user: string, lists?: Lists) => Promise<{ id: string; name: string; row: V }>;
  fields?: Record<string, Field>;
  build: (t: Tenant, f: V, rec: { id: string; name: string; row: V } | null, lists: Lists | undefined, user: string) => Promise<Built> | Built;
}

// ---- finding a record by what people call it ----
const esc = (s: string) => s.replace(/[\\%_]/g, m => `\\${m}`);
async function pick(t: Tenant, what: string, said: string, sql: string, label: (r: V) => string, args: unknown[] = []) {
  const s = said.trim(); if (!s) throw fail(`Say which ${what}.`);
  let rows = (await t.db.prepare(sql.replace('@@', '= LOWER(?)')).bind(s, ...args).all<any>()).results;
  if (!rows.length) rows = (await t.db.prepare(sql.replace('@@', "LIKE LOWER(?) ESCAPE '\\'")).bind(`%${esc(s)}%`, ...args).all<any>()).results;
  if (!rows.length) throw fail(`No ${what} called "${s}" was found.`, 404);
  if (rows.length > 1) throw fail(`More than one ${what} matches "${s}": ${rows.slice(0, 6).map(label).join('; ')}. Say which one.`, 409);
  return { id: String(rows[0].id), name: label(rows[0]), row: rows[0] };
}
const unit = (t: Tenant, n: string) => pick(t, 'vehicle or piece of equipment', n, 'SELECT * FROM units WHERE LOWER(unit_no) @@ ORDER BY unit_no LIMIT 12', r => r.unit_no);
const person = (t: Tenant, n: string) => pick(t, 'person', n, 'SELECT * FROM people WHERE LOWER(name) @@ ORDER BY name LIMIT 12', r => r.name);
const customer = (t: Tenant, n: string) => pick(t, 'customer', n, 'SELECT * FROM customers WHERE LOWER(name) @@ ORDER BY name LIMIT 12', r => r.name);
const job = (t: Tenant, n: string) => pick(t, 'job', n, 'SELECT * FROM jobs WHERE LOWER(number) @@ ORDER BY number LIMIT 12', r => `${r.number} ${r.title}`);
const deal = (t: Tenant, n: string) => pick(t, 'deal', n, 'SELECT * FROM opportunities WHERE LOWER(name) @@ ORDER BY name LIMIT 12', r => r.name);
const contact = (t: Tenant, n: string) => pick(t, 'contact', n, 'SELECT * FROM contacts WHERE LOWER(name) @@ ORDER BY name LIMIT 12', r => `${r.name}${r.role ? ` (${r.role})` : ''}`);
const ad = (t: Tenant, n: string) => pick(t, 'ad draft', n, "SELECT * FROM ad_drafts WHERE LOWER(title) @@ AND status<>'retired' ORDER BY created_at DESC LIMIT 12", r => r.title);
// Follow-ups: a lead who can't see everyone's works only on their own and the unassigned ones, as on the screen.
const task = (t: Tenant, n: string, _f: V, user: string) => permissions(t.role, t.settings).includes('tasks.all')
  ? pick(t, 'open follow-up', n, "SELECT * FROM tasks WHERE LOWER(title) @@ AND done_at='' ORDER BY due_date LIMIT 12", r => `${r.title} (due ${r.due_date})`)
  : pick(t, 'open follow-up', n, "SELECT * FROM tasks WHERE LOWER(title) @@ AND done_at='' AND (owner_user_id=? OR owner_user_id IS NULL) ORDER BY due_date LIMIT 12", r => `${r.title} (due ${r.due_date})`, [user]);
const ofPerson = (f: V, t: Tenant) => { if (!f.person) throw fail('Say whose it is: give person.'); return person(t, f.person); };
async function booking(t: Tenant, n: string, f: V) {
  const j = await job(t, n);
  const rows = (await t.db.prepare("SELECT b.*, u.unit_no FROM bookings b JOIN units u ON u.id=b.unit_id WHERE b.job_id=? AND (?='' OR LOWER(u.unit_no)=LOWER(?)) ORDER BY b.start_at LIMIT 12").bind(j.id, f.unit ?? '', f.unit ?? '').all<any>()).results;
  const label = (r: V) => `${r.unit_no} on ${j.row.number}, ${String(r.start_at).replace('T', ' ')}`;
  if (!rows.length) throw fail(`${j.row.number} has no booking${f.unit ? ` for ${f.unit}` : ''}.`, 404);
  if (rows.length > 1) throw fail(`${j.row.number} has more than one booking: ${rows.map(label).join('; ')}. Give unit.`, 409);
  return { id: rows[0].id, name: label(rows[0]), row: rows[0] };
}
async function unitType(t: Tenant, said: string) {
  const all = (await t.db.prepare('SELECT code, label FROM unit_types ORDER BY sort, label').all<any>()).results, s = said.trim().toLowerCase();
  const hit = all.find(x => x.code.toLowerCase() === s || x.label.toLowerCase() === s);
  if (!hit) throw fail(`"${said}" is not one of your unit types: ${all.map(x => x.label).join(', ')}.`);
  return hit as { code: string; label: string };
}
async function yard(t: Tenant, said: string) { return (await pick(t, 'yard', said, 'SELECT * FROM yards WHERE LOWER(name) @@ ORDER BY name LIMIT 12', r => r.name)).id; }
async function site(t: Tenant, customerId: string, said: string) { return (await pick(t, 'site for that customer', said, 'SELECT * FROM sites WHERE LOWER(name) @@ AND customer_id=? ORDER BY name LIMIT 12', r => r.name, [customerId])).id; }
/** "2 vans, 1 trailer" or [{type, qty}] into what the job form sends. */
async function needsOf(t: Tenant, v: unknown) {
  const items = Array.isArray(v) ? v.map((x: any) => [String(x?.type ?? ''), Number(x?.qty ?? 1)] as const)
    : String(v ?? '').split(',').map(x => x.trim()).filter(Boolean).map(x => { const m = /^(\d+)\s*x?\s+(.+)$/i.exec(x); return m ? [m[2], Number(m[1])] as const : [x, 1] as const; });
  const out: { type: string; qty: number }[] = [];
  for (const [type, qty] of items) { if (!(qty >= 1 && qty <= 200)) throw fail('A job needs 1 to 200 of each unit type.'); out.push({ type: (await unitType(t, type)).code, qty: Math.floor(qty) }); }
  return out;
}
const without = (f: V, ...keys: string[]) => Object.fromEntries(Object.entries(f).filter(([k]) => !keys.includes(k)));

// ---- purchase orders, invoices and the company's own lists (2026-12-16) ----
const cad = (n: number) => cash(roundTo(n));
const supplier = (t: Tenant, n: string) => pick(t, 'supplier', n, 'SELECT * FROM suppliers WHERE LOWER(name) @@ AND active=1 ORDER BY name LIMIT 12', r => r.name);
/** What would be ordered, as one string: the same parts, suppliers, counts and prices, or it has to be looked at again. */
const orderKey = (n: Awaited<ReturnType<typeof partNeeds>>) => n.short.filter(r => r.order && r.pick).map(r => `${r.id}:${r.order}:${r.pick!.supplier}:${r.pick!.price}`).sort().join('|');
const part = async (t: Tenant, n: string) => { const bySku = await t.db.prepare("SELECT * FROM items WHERE LOWER(sku)=LOWER(?) AND sku<>''").bind(n.trim()).first<any>(); return bySku ? { id: String(bySku.id), name: String(bySku.name), row: bySku } : pick(t, 'part', n, 'SELECT * FROM items WHERE LOWER(name) @@ ORDER BY name LIMIT 12', r => r.name); };
/** A line that names a part we stock is tied to it, so receiving it adds to the shelf. */
async function tied(t: Tenant, ls: V[]) {
  const items = (await t.db.prepare("SELECT id, sku, name FROM items").all<any>()).results;
  return ls.map(l => { if (l.category === 'rental') return l; const s = String(l.label).toLowerCase(), hit = items.filter(i => (i.sku && s.split(/[\s,()]+/).includes(String(i.sku).toLowerCase())) || String(i.name).toLowerCase() === s); return hit.length === 1 ? { ...l, item_id: hit[0].id } : l; });
}
const jobOr = (t: Tenant, n: string, lists?: Lists) => n === NEW_JOB && lists?.soon?.job ? Promise.resolve({ id: '', name: 'the new job' }) : job(t, n);
const CATS = ['rental', 'subcontract', 'consumables', 'materials', 'freight', 'accommodation', 'other'], UOMS = ['day', 'each', 'hr', 'L', 'm3', 'km', 'night', 'lot'];
function poLines(v: unknown) {
  const raw = Array.isArray(v) ? v : []; if (!raw.length) throw fail('A purchase order needs lines: what is bought, how many, and the price of one.');
  if (raw.length > 500) throw fail('Five hundred lines at most on one order.');
  return raw.map((x: any) => {
    const label = String(x?.what ?? '').trim().slice(0, 120); if (!label) throw fail('Each line needs what is being bought.');
    const qty = Number(x.qty ?? 1), price = Number(bare(x.unit_cost) || NaN);
    if (!(qty > 0 && qty <= 100000)) throw fail(`${label}: how many has to be more than zero.`);
    if (!Number.isFinite(price) || price < 0) throw fail(`${label} has no price. Look it up in the supplier's price sheet or ask the person. Never make one up.`);
    const category = CATS.includes(x.category) ? x.category : 'other', start = DAY.test(x.start_date ?? '') ? x.start_date : '', end = DAY.test(x.end_date ?? '') ? x.end_date : '';
    if (category === 'rental' && (!start || !end)) throw fail(`${label}: a rental line needs start_date and end_date.`);
    return { category, label, qty, uom: category === 'rental' ? 'day' : UOMS.includes(x.uom) ? x.uom : 'each', unit_cost: price, start_date: start, end_date: end };
  });
}
const lineCost = (l: V) => l.qty * l.unit_cost * (l.category === 'rental' ? Math.round((Date.parse(l.end_date) - Date.parse(l.start_date)) / 86400_000) + 1 : 1);
/** Approved, not on an invoice, and not a project's (those bill through its master work orders): what makeInvoices would take. */
const billable = async (t: Tenant, where: string, args: unknown[]) => (await t.db.prepare(`SELECT f.id, f.number, f.work_date, f.subtotal, f.po, f.afe FROM field_tickets f LEFT JOIN jobs j ON j.id=f.job_id WHERE f.status='approved' AND f.invoice_id IS NULL AND j.project_id IS NULL AND ${where} ORDER BY f.work_date, f.number LIMIT 101`).bind(...args).all<any>()).results;
// ---- a quote with options (2026-12-16): prices come from the price book, or from the person, and the card says which ----
async function quoteLines(t: Tenant, v: unknown, needs: { type: string; qty: number }[], hours: number, days: number, book: V[], notes: string[]) {
  const raw = Array.isArray(v) ? v : [];
  if (!raw.length) return needs.map(n => {
    const p = book.find(x => x.kind === 'equipment' && x.unit_type === n.type && ['hr', 'day'].includes(x.uom)); if (!p) throw fail(`There is no hourly or day rate for ${n.type} in the price book. Add one under Price book, or ask the person what to charge and give it as a line.`);
    return line(p, n.qty * days * (p.uom === 'hr' ? hours : 1), p.rate);
  });
  if (raw.length > 500) throw fail('Five hundred lines at most on one option.');
  return raw.map((x: any) => {
    const said = String(x?.item ?? x?.what ?? '').trim(); if (!said) throw fail('Each line needs item: what is being charged for.');
    const s = said.toLowerCase(), hit = book.filter(p => p.code.toLowerCase() === s || p.label.toLowerCase() === s), near = hit.length ? hit : book.filter(p => p.label.toLowerCase().includes(s) || s.includes(p.label.toLowerCase()));
    const qty = Number(x.qty ?? 1); if (!(qty > 0 && qty <= 100000)) throw fail(`${said}: how many has to be more than zero.`);
    const typed = x.rate === undefined || x.rate === null || x.rate === '' ? NaN : Number(bare(x.rate)); if (typed < 0) throw fail(`${said}: a price can't be less than zero.`);
    if (near.length > 1) throw fail(`More than one price book item matches "${said}": ${near.slice(0, 8).map(p => `${p.label} (${p.code})`).join('; ')}. Give the code.`, 409);
    if (near.length) { if (Number.isFinite(typed) && Math.abs(typed - near[0].rate) > 0.005) notes.push(`${near[0].label} at ${cad(typed)}, price book ${cad(near[0].rate)}`); return line(near[0], qty, Number.isFinite(typed) ? typed : near[0].rate); }
    if (!Number.isFinite(typed)) throw fail(`"${said}" is not in the price book. Look in a saved rate sheet or ask the person for the price. Never make one up.`);
    notes.push(`${said} at ${cad(typed)}, not in the price book`);
    return { code: '', label: said.slice(0, 120), kind: 'fee', uom: UOMS.includes(x.per) ? x.per : 'each', qty, rate: typed };
  });
}
const line = (p: V, qty: number, rate: number) => ({ price_item_id: p.id, code: p.code, label: p.label, kind: p.kind, uom: p.uom, qty, rate, book_rate: p.rate });
async function buildQuote(t: Tenant, f: V): Promise<Built> {
  if (!f.customer && !f.deal) throw fail('Say which customer or deal the quote is for.');
  const cu = f.customer ? await customer(t, f.customer) : null, dl = cu ? null : await deal(t, f.deal), book = await priceList(t.db, cu?.id ?? dl?.row.customer_id ?? ''), notes: string[] = [], tax = await companyTax(t);
  const one = async (x: V) => { const needs = x.needs ? await needsOf(t, x.needs) : [], hours = hoursOf(x.hours ?? f.hours), days = daysOf(x.days ?? f.days); return { hours, days, needs, lines: needs.length || x.lines ? await quoteLines(t, x.lines, needs, hours, days, book, notes) : [] }; };
  const raw = Array.isArray(f.options) ? f.options as V[] : [], types = await companyTypes(t.db); if (raw.some(x => !x || typeof x !== 'object')) throw fail('Each option needs a name, its units and its lines.');
  const picks = []; for (const o of raw) picks.push({ name: String(o.name ?? '').trim(), blurb: String(o.about ?? o.blurb ?? '').trim(), best: o.suggested === true, ...await one(o) });
  const options = await cleanOptions(t.db, picks), single = options.length ? null : await one(f);
  const empty = options.find(o => !o.lines.length); if (empty) throw fail(`The ${empty.name} option has no units and no lines, so it has no price.`);
  const a = f.after_signing && typeof f.after_signing === 'object' ? f.after_signing as V : null, on = a ? checkOnSign(t, tidyOnSign({ job: a.job, hold: a.hold, deposit_pct: a.deposit_percent ?? a.deposit_pct }), signDefault(t)) : signDefault(t);
  if (on.hold && !f.est_date) notes.push('No start day yet: give one, or no units can be held');
  const body = { title: f.title, scope: f.scope, est_date: f.est_date, valid_until: f.valid_until, on_sign: on, ...(cu ? { customer_id: cu.id } : { opportunity_id: dl!.id }), ...(options.length ? { options } : single) };
  const costs = permissions(t.role, t.settings).includes('payroll') ? await costOf(t, (options.length ? options : [{ id: '', ...single! }]).map(o => ({ id: o.id, needs: o.needs, hours: o.hours, days: o.days, subtotal: totalsOf(o.lines, tax).subtotal }))) : null;
  const say = (id: string, o: V) => { const c = costs?.find(x => x.id === id), x = totalsOf(o.lines, tax);
    return [String(o.blurb ?? ''), tax.rate ? `${cad(x.subtotal)} before ${tax.name}, ${cad(x.total)} with it` : `${cad(x.subtotal)}${tax.rate == null ? ' before tax' : ''}`, o.needs.length ? `${needsText(types, o.needs)}, ${o.hours} h a day${o.days > 1 ? `, ${o.days} days` : ''}` : '', o.lines.map((l: V) => `${l.qty} ${l.uom} ${l.label} at ${cad(l.rate)}`).join(', '), c && !c.missing.length ? `People and equipment cost about ${cad(c.cost)}, leaving ${c.pct}%` : ''].filter(Boolean).join('. '); };
  const after = [on.job ? 'make the job' : '', on.hold ? 'hold free vehicles and equipment, nobody assigned yet' : '', on.deposit_pct ? `draft a ${on.deposit_pct}% deposit invoice` : ''].filter(Boolean).join(', ');
  return { method: 'POST', path: '/api/ops/quotes', body, title: `Add draft quote: ${f.title}`, lines: [{ label: cu ? 'Customer' : 'Deal', to: cu?.name ?? dl!.name }, ...(f.scope ? [{ label: 'Scope', to: f.scope }] : []), ...(f.est_date ? [{ label: 'Start', to: f.est_date }] : []), { label: 'Good until', to: f.valid_until || '30 days from today' },
    ...(options.length ? options.map(o => ({ label: `${o.name}${o.best ? ' (suggested)' : ''}`, to: say(o.id, o) })) : single!.lines.length ? [{ label: 'Price', to: say('', single!) }] : [{ label: 'Price', to: 'No lines yet' }]), { label: 'When signed', to: after ? `${after[0].toUpperCase()}${after.slice(1)}` : 'Nothing happens by itself' }, ...(notes.length ? [{ label: 'Check', to: [...new Set(notes)].join('. ') }] : [])] };
}
const theList = async (lists: Lists | undefined, said: string) => {
  const all = lists ? await lists.all() : [], s = said.trim().toLowerCase(); if (!all.length) throw fail('This company has no lists of its own that this person can see.');
  const hit = all.filter(x => x.name.toLowerCase() === s || x.slug === s), near = hit.length ? hit : all.filter(x => s && x.name.toLowerCase().includes(s));
  if (near.length !== 1) throw fail(`${near.length ? 'More than one list matches' : 'No list is called'} "${said}". The lists are: ${(near.length ? near : all).map(x => x.name).join('; ')}.`, near.length ? 409 : 404);
  return near[0];
};
/** Values by the words on the form ("Insurance expires") or the field's key, checked as the form checks them. */
function listValues(lists: Lists, l: { name: string; fields: ListField[] }, v: unknown, partial: boolean) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw fail('Give values: each field of the list and what goes in it.');
  const raw: V = {};
  for (const [k, x] of Object.entries(v as V)) {
    const f = byName(k, l.fields); if (!f) throw fail(`${l.name} has no field called ${k}. It has: ${l.fields.map(y => y.label).join(', ')}.`);
    if (f.type === 'calc') throw fail(`${f.label} is worked out from other fields, so it can't be typed in. Change the fields it uses.`);
    raw[f.key] = f.type === 'choice' ? f.options?.find(o => o.toLowerCase() === String(x).trim().toLowerCase()) ?? x : x;
  }
  return lists.read(l.fields, raw, partial);
}
const shown = (f: ListField, v: any) => v === '' || v == null ? '' : f.type === 'money' ? cad(Number(v)) : String(v);

// ---- the changes ----
const day = 'YYYY-MM-DD';
const JOB_FIELDS: Record<string, Field> = { scope: { d: 'what the work is' }, start: { d: 'HH:MM', is: TIME, col: 'req_start' }, hours: { d: 'length in hours', num: true }, crew_size: { d: 'people needed', num: true }, priority: { d: 'normal or urgent', one: ['normal', 'urgent'] }, po: { d: 'customer PO number' }, notes: { d: 'notes' } };
const jobBody = (f: V) => ({ ...without(f, 'customer', 'site', 'needs', 'date', 'start'), ...(f.date ? { req_date: f.date } : {}), ...(f.start ? { req_start: f.start } : {}) });
const UNIT_FIELDS: Record<string, Field> = { make: { d: 'make' }, model: { d: 'model' }, year: { d: 'year', num: true }, plate: { d: 'plate' }, yard: { d: 'the name of the location it is based at', col: 'yard_id' }, odometer_km: { d: 'odometer in km', num: true }, engine_hours: { d: 'engine hours', num: true }, inspection_due: { d: `inspection expiry ${day}`, is: DAY, col: 'cvip_expiry' }, reg_expiry: { d: `registration expiry ${day}`, is: DAY }, capacity: { d: 'capacity' }, notes: { d: 'notes' } };
const PERSON_FIELDS: Record<string, Field> = { position: { d: 'position' }, phone: { d: 'phone' }, email: { d: 'email' }, yard: { d: 'the name of the location they work from', col: 'yard_id' }, licence_class: { d: "driver's licence class, when it is a number", num: true }, licence_expiry: { d: day, is: DAY }, notes: { d: 'notes' } };
const DEAL_FIELDS: Record<string, Field> = { value: { d: 'dollars the deal is worth', num: true }, next_step: { d: 'next step' }, next_date: { d: day, is: DAY }, notes: { d: 'notes' } };
const STAGE: Field = { d: 'prospect, contacted, meeting, quoted, won or lost', one: ['prospect', 'contacted', 'meeting', 'quoted', 'won', 'lost'] };
const CONTACT_FIELDS: Record<string, Field> = { role: { d: 'job title' }, phone: { d: 'phone' }, email: { d: 'email' }, notes: { d: 'notes' } };
/** Whose list a follow-up goes on. Only a role with the Follow-ups screen can hold one: given to anyone else it would sit where nobody sees it. */
async function holder(f: V, user: string, lists?: Lists): Promise<{ owner_user_id?: string }> {
  const all = await lists?.people?.() ?? [], said = String(f.for ?? '').trim(), low = said.toLowerCase(), me = all.find(p => p.id === user);
  if (!said || /^(me|myself)$/.test(low)) { if (me) f.for = me.name; else delete f.for; return {}; }
  const hit = all.filter(p => p.name.toLowerCase() === low), some = hit.length ? hit : all.filter(p => p.name.toLowerCase().includes(low)), can = all.filter(p => p.holds).map(p => p.name).slice(0, 12).join(', ');
  if (!some.length) throw fail(`Nobody who signs in here is called "${said}", so a follow-up can't go on their list. It can go to: ${can}. For someone else, offer a reminder with propose_alert when they have a sign-in, or a follow-up for the asker to tell them.`, 404);
  if (some.length > 1) throw fail(`More than one person matches "${said}": ${some.slice(0, 6).map(p => p.name).join('; ')}. Say which one.`, 409);
  if (!some[0].holds) throw fail(`${some[0].name}'s role has no Follow-ups list, so they would never see it. Offer them a reminder at a set time instead (propose_alert), or put the follow-up on the list of: ${can}.`, 409);
  f.for = some[0].name; return { owner_user_id: some[0].id };
}
const TASK_FIELDS: Record<string, Field> = { for: { d: 'whose list it goes on: a name', col: 'owner_user_id' }, notes: { d: 'notes' }, due: { d: day, is: DAY, col: 'due_date' }, time: { d: 'HH:MM', is: TIME, col: 'due_time' } };
const taskBody = (f: V) => ({ ...without(f, 'due', 'time', 'customer', 'deal', 'for'), ...(f.due ? { due_date: f.due } : {}), ...(f.time ? { due_time: f.time } : {}) });
const withYard = async (t: Tenant, f: V) => ({ ...without(f, 'yard', 'inspection_due'), ...(f.inspection_due !== undefined ? { cvip_expiry: f.inspection_due } : {}), ...(f.yard ? { yard_id: await yard(t, f.yard) } : {}) });

const STAFF = ['manager', 'dispatcher', 'office', 'sales', 'supervisor', 'field'];
/** The company's own lists belong to every team: a lead can have one made by any team's agent. */
const EVERY_TEAM = ['ask', 'dispatch', 'sales', 'hr', 'operations', 'marketing'];
export const KINDS: Record<string, Kind> = {
  add_job: { teams: ['dispatch', 'operations'], perm: 'jobs.write', verb: 'Add', noun: 'job', says: 'needs is the units the job needs, like "1 van, 2 trailers", using the unit types on file', fields: { customer: { d: 'customer name', req: true }, title: { d: 'short title', req: true }, date: { d: day, req: true, is: DAY }, needs: { d: 'units needed', req: true, needs: true }, site: { d: "one of that customer's sites" }, ...JOB_FIELDS },
    build: async (t, f) => { const cu = await customer(t, f.customer); return { method: 'POST', path: '/api/ops/jobs', body: { ...jobBody(f), customer_id: cu.id, needs: await needsOf(t, f.needs), ...(f.site ? { site_id: await site(t, cu.id, f.site) } : {}) } }; } },
  change_job: { teams: ['dispatch', 'operations'], perm: 'jobs.write', verb: 'Change', noun: 'job', by: 'job number', tbl: 'jobs', find: job, says: 'a new date here does not move bookings already on the board', fields: { title: { d: 'short title' }, date: { d: day, is: DAY, col: 'req_date' }, ...JOB_FIELDS }, build: (_t, f, r) => ({ method: 'PATCH', path: `/api/ops/jobs/${r!.id}`, body: jobBody(f) }) },
  cancel_job: { teams: ['dispatch', 'operations'], perm: 'jobs.write', verb: 'Cancel', noun: 'job', by: 'job number', tbl: 'jobs', find: job, says: 'its people and equipment are released', build: (_t, _f, r) => ({ method: 'PATCH', path: `/api/ops/jobs/${r!.id}`, body: { status: 'cancelled' } }) },
  change_booking: { teams: ['dispatch'], perm: 'book', verb: 'Change', noun: 'booking', by: 'job number', tbl: 'bookings', find: booking, says: 'unit picks the booking when the job has several; to_unit, start and end are the new values. The booking rules are checked when it is confirmed', fields: { unit: { d: 'unit on the booking now' }, to_unit: { d: 'move it to this unit', col: 'unit_id' }, start: { d: 'YYYY-MM-DDTHH:MM', is: STAMP, col: 'start_at' }, end: { d: 'YYYY-MM-DDTHH:MM', is: STAMP, col: 'end_at' } },
    build: async (t, f, r) => { if (!f.to_unit && !f.start && !f.end) throw fail('Give to_unit, start or end: what should change on the booking.'); return { method: 'PATCH', path: `/api/ops/bookings/${r!.id}`, body: { ...(f.to_unit ? { unit_id: (await unit(t, f.to_unit)).id } : {}), ...(f.start ? { start_at: f.start } : {}), ...(f.end ? { end_at: f.end } : {}) } }; } },
  remove_booking: { teams: ['dispatch'], perm: 'book', verb: 'Remove', noun: 'booking', by: 'job number', tbl: 'bookings', find: booking, says: 'unit picks the booking when the job has several', fields: { unit: { d: 'unit on the booking' } }, build: (_t, _f, r) => ({ method: 'DELETE', path: `/api/ops/bookings/${r!.id}`, body: {} }) },
  add_unit: { teams: ['operations', 'dispatch'], perm: 'fleet.write', verb: 'Add', noun: 'unit', says: 'a unit is one vehicle, machine or other thing jobs are booked on', fields: { unit_no: { d: 'unit number', req: true }, type: { d: "one of the company's unit types", req: true }, ...UNIT_FIELDS }, build: async (t, f) => ({ method: 'POST', path: '/api/ops/units', body: { ...(await withYard(t, f)), type: (await unitType(t, f.type)).code } }) },
  change_unit: { teams: ['operations', 'dispatch'], perm: 'fleet.write', verb: 'Change', noun: 'unit', by: 'unit number', tbl: 'units', find: unit, says: 'status retired takes it off the board for good; jobs booked on a unit going down are flagged', fields: { status: { d: 'active, pending, repair_on_site, in_shop, out_of_service or retired', one: ['active', 'pending', 'repair_on_site', 'in_shop', 'out_of_service', 'retired'] }, status_note: { d: 'why, and when it is back' }, ...UNIT_FIELDS }, build: async (t, f, r) => ({ method: 'PATCH', path: `/api/ops/units/${r!.id}`, body: await withYard(t, f) }) },
  remove_unit: { teams: ['operations'], perm: 'admin', verb: 'Remove', noun: 'unit', by: 'unit number', tbl: 'units', find: unit, says: 'only for one added by mistake with no history; otherwise change its status to retired', build: (_t, _f, r) => ({ method: 'DELETE', path: `/api/ops/units/${r!.id}`, body: {} }) },
  add_equipment: { teams: ['operations'], perm: 'fleet.write', verb: 'Add', noun: 'piece of equipment', fields: { name: { d: 'name', req: true }, kind: { d: 'trailer, tool, bin, lockbox or location', one: ['trailer', 'tool', 'bin', 'lockbox', 'location'] }, notes: { d: 'notes' } }, build: (_t, f) => ({ method: 'POST', path: '/api/ops/field/assets', body: f }) },
  add_site: { teams: ['operations', 'dispatch', 'sales'], perm: 'customers.write', verb: 'Add', noun: 'customer site', fields: { customer: { d: 'customer name', req: true }, name: { d: 'site name', req: true }, address: { d: 'street address, or however people find it' }, access_notes: { d: 'how to get in' } }, build: async (t, f) => ({ method: 'POST', path: `/api/ops/customers/${(await customer(t, f.customer)).id}/sites`, body: { ...without(f, 'customer', 'address'), ...(f.address ? { lsd: f.address } : {}) } }) },
  add_person: { teams: ['hr', 'operations'], perm: 'people.write', verb: 'Add', noun: 'person', says: 'this adds a record in People, not a sign-in', fields: { name: { d: 'full name', req: true }, ...PERSON_FIELDS }, build: async (t, f) => ({ method: 'POST', path: '/api/ops/people', body: await withYard(t, f) }) },
  change_person: { teams: ['hr', 'operations'], perm: 'people.write', verb: 'Change', noun: 'person', by: 'name', tbl: 'people', find: person, says: 'status inactive means no longer with us', fields: { name: { d: 'corrected name' }, status: { d: 'active, leave or inactive', one: ['active', 'leave', 'inactive'] }, ...PERSON_FIELDS }, build: async (t, f, r) => ({ method: 'PATCH', path: `/api/ops/people/${r!.id}`, body: await withYard(t, f) }) },
  remove_person: { teams: ['hr'], perm: 'admin', verb: 'Remove', noun: 'person', by: 'name', tbl: 'people', find: person, says: 'only for one added by mistake with no history; otherwise change their status to inactive', build: (_t, _f, r) => ({ method: 'DELETE', path: `/api/ops/people/${r!.id}`, body: {} }) },
  add_ticket: { teams: ['hr'], perm: 'people.write', verb: 'Add', noun: 'certificate', fields: { person: { d: 'name', req: true }, name: { d: 'certificate, licence or course, e.g. First Aid', req: true }, issued: { d: day, is: DAY }, expires: { d: day, is: DAY } }, build: async (t, f) => ({ method: 'POST', path: `/api/ops/people/${(await person(t, f.person)).id}/certs`, body: without(f, 'person') }) },
  remove_ticket: { teams: ['hr'], perm: 'people.write', verb: 'Remove', noun: 'certificate', by: 'its name', tbl: 'certifications', fields: { person: { d: 'whose it is', req: true } },
    find: async (t, n, f) => { const p = await ofPerson(f, t); return pick(t, `certificate for ${p.name}`, n, 'SELECT * FROM certifications WHERE LOWER(name) @@ AND person_id=? ORDER BY expires LIMIT 12', r => `${r.name}${r.expires ? `, expires ${r.expires}` : ''}`, [p.id]); }, build: (_t, _f, r) => ({ method: 'DELETE', path: `/api/ops/certs/${r!.id}`, body: {} }) },
  add_time_off: { teams: ['hr', 'dispatch'], perm: 'people.write', verb: 'Add', noun: 'time off', fields: { person: { d: 'name', req: true }, first_day: { d: day, req: true, is: DAY }, last_day: { d: day, is: DAY }, reason: { d: 'short reason, nothing medical' } }, build: async (t, f) => ({ method: 'POST', path: `/api/ops/people/${(await person(t, f.person)).id}/time-off`, body: { start_date: f.first_day, end_date: f.last_day ?? f.first_day, reason: f.reason ?? '' } }) },
  remove_time_off: { teams: ['hr', 'dispatch'], perm: 'people.write', verb: 'Remove', noun: 'time off', by: 'first day (YYYY-MM-DD)', tbl: 'time_off', fields: { person: { d: 'whose time off', req: true } },
    find: async (t, n, f) => { const p = await ofPerson(f, t); return pick(t, `time off for ${p.name} starting`, n, 'SELECT * FROM time_off WHERE LOWER(start_date) @@ AND person_id=? ORDER BY start_date LIMIT 12', r => `${p.name}, ${r.start_date} to ${r.end_date}`, [p.id]); }, build: (_t, _f, r) => ({ method: 'DELETE', path: `/api/ops/time-off/${r!.id}`, body: {} }) },
  add_customer: { teams: ['sales'], perm: 'customers.write', verb: 'Add', noun: 'customer', fields: { name: { d: 'name', req: true }, billing_email: { d: 'billing email' }, msa_status: { d: 'signed, pending or none', one: ['signed', 'pending', 'none'] }, notes: { d: 'notes' } }, build: (_t, f) => ({ method: 'POST', path: '/api/ops/customers', body: f }) },
  change_customer: { teams: ['sales'], perm: 'customers.write', verb: 'Change', noun: 'customer', by: 'name', tbl: 'customers', find: customer, fields: { name: { d: 'corrected name' }, billing_email: { d: 'billing email' }, msa_status: { d: 'signed, pending or none', one: ['signed', 'pending', 'none'] }, notes: { d: 'notes' } }, build: (_t, f, r) => ({ method: 'PATCH', path: `/api/ops/customers/${r!.id}`, body: f }) },
  add_contact: { teams: ['sales', 'marketing'], perm: 'customers.write', verb: 'Add', noun: 'contact', says: 'give customer or deal', fields: { name: { d: 'name', req: true }, customer: { d: 'customer name' }, deal: { d: 'deal name' }, ...CONTACT_FIELDS }, build: async (t, f) => { if (!f.customer && !f.deal) throw fail('Say which customer or deal the contact belongs to.'); return { method: 'POST', path: '/api/ops/accounts/contacts', body: { ...without(f, 'customer', 'deal'), ...(f.customer ? { customer_id: (await customer(t, f.customer)).id } : { opportunity_id: (await deal(t, f.deal)).id }) } }; } },
  change_contact: { teams: ['sales', 'marketing'], perm: 'customers.write', verb: 'Change', noun: 'contact', by: 'name', tbl: 'contacts', find: contact, fields: { name: { d: 'corrected name' }, ...CONTACT_FIELDS }, build: (_t, f, r) => ({ method: 'PATCH', path: `/api/ops/accounts/contacts/${r!.id}`, body: f }) },
  remove_contact: { teams: ['sales', 'marketing'], perm: 'customers.write', verb: 'Remove', noun: 'contact', by: 'name', tbl: 'contacts', find: contact, build: (_t, _f, r) => ({ method: 'DELETE', path: `/api/ops/accounts/contacts/${r!.id}`, body: {} }) },
  add_deal: { teams: ['sales'], perm: 'crm', verb: 'Add', noun: 'deal', fields: { name: { d: 'name', req: true }, customer: { d: 'customer name, when they already are one' }, stage: STAGE, ...DEAL_FIELDS }, build: async (t, f) => ({ method: 'POST', path: '/api/ops/crm/opportunities', body: { ...without(f, 'customer'), ...(f.customer ? { customer_id: (await customer(t, f.customer)).id } : {}) } }) },
  change_deal: { teams: ['sales'], perm: 'crm', verb: 'Change', noun: 'deal', by: 'name', tbl: 'opportunities', find: deal, says: 'stage won makes them a customer; stage lost closes it, with lost_reason', fields: { name: { d: 'corrected name' }, stage: STAGE, lost_reason: { d: 'why it was lost' }, ...DEAL_FIELDS }, build: (_t, f, r) => ({ method: 'PATCH', path: `/api/ops/crm/opportunities/${r!.id}`, body: f }) },
  add_follow_up: { teams: ['sales', 'marketing', 'dispatch', 'hr', 'operations'], perm: 'tasks', verb: 'Add', noun: 'follow-up', says: 'a task on a Follow-ups list, with a due day; the person gets a reminder that day. It goes on the list of the person asking unless for names someone. One for each thing to do', fields: { title: { d: 'what needs doing', req: true }, customer: { d: 'customer name' }, deal: { d: 'deal name' }, ...TASK_FIELDS }, build: async (t, f, _r, lists, user) => { f.due ??= localToday(t.company.timezone); const who = await holder(f, user, lists); return { method: 'POST', path: '/api/ops/accounts/tasks', body: { ...taskBody(f), ...who, ...(f.customer ? { customer_id: (await customer(t, f.customer)).id } : {}), ...(f.deal ? { opportunity_id: (await deal(t, f.deal)).id } : {}) } }; } },
  change_follow_up: { teams: ['sales', 'marketing', 'dispatch', 'hr', 'operations'], perm: 'tasks', verb: 'Change', noun: 'follow-up', by: 'its words', tbl: 'tasks', find: task, fields: { title: { d: 'what needs doing' }, ...TASK_FIELDS }, build: async (_t, f, r, lists, user) => { const who = f.for ? { owner_user_id: user, ...(await holder(f, user, lists)) } : {}; return { method: 'PATCH', path: `/api/ops/accounts/tasks/${r!.id}`, body: { ...taskBody(f), ...who } }; } },
  remove_follow_up: { teams: ['sales', 'marketing', 'dispatch', 'hr', 'operations'], perm: 'tasks', verb: 'Remove', noun: 'follow-up', by: 'its words', tbl: 'tasks', find: task, build: (_t, _f, r) => ({ method: 'DELETE', path: `/api/ops/accounts/tasks/${r!.id}`, body: {} }) },
  add_quote: { teams: ['ask', 'sales'], perm: 'quotes', verb: 'Add', noun: 'draft quote', opens: '/quotes/', says: `a draft with one price, or two to four options (good, better, best) the customer switches between on a private live link and signs there. ${PRODUCT} then shows when they open it, which option is on their screen and for how long. A person checks it and sends it from its page. Use it for a proposal or an estimate for a customer. Look at price_book first. Give customer or deal. Each option has: name, about (one sentence for the customer), needs ("1 van"), hours (a day), days, lines, suggested: true on one. Each line has: item (name or code in the price book), qty, and rate only when the person gave one or it is not in the book. Leave lines out and the units are priced by the hour or day from the price book. after_signing is what ${PRODUCT} does when the customer signs: {job: true, hold: true, deposit_percent: 25}: makes the job, holds free vehicles and equipment with nobody assigned yet, drafts the deposit invoice. Use it only if they asked; if they want a deposit and gave no percent, ask`,
    fields: { customer: { d: 'customer name' }, deal: { d: 'deal name' }, title: { d: 'short title', req: true }, scope: { d: 'what the work is, in words for the customer' }, est_date: { d: `start day, ${day}`, is: DAY }, valid_until: { d: day, is: DAY }, hours: { d: 'hours a day', num: true }, days: { d: 'days on site', num: true }, needs: { d: 'units, like "1 van"', needs: true }, lines: { d: 'the lines, for a quote with one price', any: true }, options: { d: 'the options, instead of needs and lines', any: true }, after_signing: { d: `what ${PRODUCT} does when it is signed`, any: true } }, build: buildQuote },
  add_supplier: { teams: ['ask', 'operations'], perm: 'purchasing.write', verb: 'Add', noun: 'supplier', fields: { name: { d: 'name', req: true }, kind: { d: 'rental, subcontractor, supplier, lodging or other', one: ['rental', 'subcontractor', 'supplier', 'lodging', 'other'] }, contact: { d: 'contact name' }, phone: { d: 'phone' }, email: { d: 'email' } }, build: (_t, f) => ({ method: 'POST', path: '/api/ops/purchasing/suppliers', body: f }) },
  add_purchase_order: { teams: ['ask', 'operations'], perm: 'purchasing.write', verb: 'Add', noun: 'draft purchase order', opens: '/purchasing/', says: 'one order for each supplier. It is a draft: approving it and emailing it to the supplier is one press on its page, where the email is already written. Prices come from a price sheet, a quote, a bid or the person, never from you',
    fields: { supplier: { d: 'supplier name, exactly as in Suppliers', req: true }, lines: { d: 'a list of {what, qty, unit_cost, uom: each|hr|day|L|m3|km|night|lot, category: rental|subcontract|consumables|materials|freight|accommodation|other, and for a rental start_date and end_date}', req: true, any: true }, job: { d: 'job number it is for' }, needed_by: { d: day, is: DAY }, notes: { d: 'notes' } },
    build: async (t, f, _r, lists) => {
      const su = lists?.soon?.suppliers.includes(String(f.supplier).trim().toLowerCase()) ? { id: '', name: String(f.supplier).trim() } : await supplier(t, f.supplier), ls = await tied(t, poLines(f.lines)) as ReturnType<typeof poLines>, j = f.job ? await jobOr(t, f.job, lists) : null, total = ls.reduce((n, l) => n + lineCost(l), 0);
      return { method: 'POST', path: '/api/ops/purchasing', title: `Add draft purchase order: ${su.name}, ${cad(total)}`, body: { supplier_id: su.id, job_id: j?.id ?? null, needed_by: f.needed_by ?? '', notes: f.notes ?? '', lines: ls },
        lines: [{ label: 'Supplier', to: su.name }, ...ls.map((l, i) => ({ label: ls.length > 1 ? `Line ${i + 1}` : 'Line', to: `${l.label}: ${l.qty} ${l.category === 'rental' ? `a day, ${l.start_date} to ${l.end_date},` : l.uom} at ${cad(l.unit_cost)} = ${cad(lineCost(l))}` })), { label: 'Total', to: cad(total) }, ...(j ? [{ label: 'Job', to: j.name }] : []), ...(f.needed_by ? [{ label: 'Needed by', to: f.needed_by }] : []), ...(f.notes ? [{ label: 'Notes', to: f.notes }] : [])] };
    } },
  use_part: { teams: ['ask'], perm: 'tickets.write', verb: 'Add', noun: 'part used', says: 'a part or supply taken off the shelf for a unit or a job, like "I put two filters in VAN-4". The count drops when it is confirmed. Give unit, job or both', fields: { part: { d: 'the part number or its name', req: true }, qty: { d: 'how many', req: true, num: true }, unit: { d: 'unit number it went on' }, job: { d: 'job number it was for' }, note: { d: 'note' } },
    build: async (t, f) => { if (!f.unit && !f.job) throw fail('Say which unit or job it was for.'); const p = await part(t, f.part), u = f.unit ? await unit(t, f.unit) : null, j = f.job ? await job(t, f.job) : null;
      return { method: 'POST', path: '/api/ops/parts/out', title: `Take out ${f.qty} ${p.row.uom} ${p.name}`, body: { item_id: p.id, qty: f.qty, unit_id: u?.id, job_id: j?.id, note: f.note ?? '' }, lines: [{ label: 'Part', to: p.name }, { label: 'How many', to: `${f.qty} ${p.row.uom}` }, ...(u ? [{ label: 'Unit', to: u.name }] : []), ...(j ? [{ label: 'Job', to: j.name }] : []), ...(f.note ? [{ label: 'Note', to: f.note }] : [])] }; } },
  set_usual_part: { teams: ['ask', 'operations'], perm: 'fleet.write', verb: 'Add', noun: 'usual part', says: 'what one unit of a type goes through, so booked jobs can be turned into parts needed: "a service van uses two filters a day". qty 0 takes it off', fields: { unit_type: { d: "one of the company's unit types", req: true }, part: { d: 'the part number or its name', req: true }, qty: { d: 'how many for one unit', req: true, num: true }, per: { d: 'day or job', one: ['day', 'job'] } },
    build: async (t, f) => { const p = await part(t, f.part), ty = await unitType(t, f.unit_type), per = f.per ?? 'day'; return { method: 'PUT', path: '/api/ops/parts/usual', title: f.qty ? `Usual parts: ${ty.label}` : `Take ${p.name} off the usual parts for ${ty.label}`, body: { item_id: p.id, unit_type: ty.code, qty: f.qty, per }, lines: [{ label: 'Unit type', to: ty.label }, { label: 'Part', to: p.name }, { label: 'Uses', to: f.qty ? `${f.qty} ${p.row.uom} a ${per}` : 'none' }] }; } },
  order_short_parts: { teams: ['ask', 'operations'], perm: 'purchasing.write', verb: 'Add', noun: 'draft orders for short parts', opens: '', says: 'for "draft orders for what we are running short on": one draft order for each supplier, for every part part_needs shows as short, from the cheapest supplier with enough stock. Use this instead of add_purchase_order for restocking. Each order then waits for Approve, with its email to the supplier written. Nothing is emailed until a person presses that', fields: { from: { d: `first day of the work, ${day} (next Monday when left out)`, is: DAY }, to: { d: `last day, ${day}`, is: DAY } },
    still: async (t, body, before) => orderKey(await partNeeds(t, body.from, body.to)) === before.key,
    build: async (t, f) => { const w = nextWeek(localToday(t.company.timezone)), from = f.from ?? w.from, to = f.to ?? (f.from ? addDays(f.from, 6) : w.to), n = await partNeeds(t, from, to), go = n.short.filter(r => r.order && r.pick), no = n.short.filter(r => r.order && !r.pick);
      if (!go.length) throw fail(no.length ? `Nothing can be ordered: ${no.map(r => `${r.name}: ${r.why}`).join(' ')}` : 'Nothing needs ordering: no part runs short, or it is already on an order.', 409);
      const by = new Map<string, typeof go>(); for (const r of go) by.set(r.pick!.supplier, [...(by.get(r.pick!.supplier) ?? []), r]);
      return { method: 'POST', path: '/api/ops/parts/orders', body: { from, to }, before: { key: orderKey(n) }, title: `Draft ${by.size === 1 ? 'an order' : `${by.size} orders`} for ${go.length} ${go.length === 1 ? 'part' : 'parts'}, ${cad(go.reduce((x, r) => x + r.order * r.pick!.price, 0))}`,
        lines: [...[...by].map(([s, ls]) => ({ label: s, to: `${ls.map(r => `${r.order} ${r.name} at ${cad(r.pick!.price)}`).join('; ')} = ${cad(ls.reduce((x, r) => x + r.order * r.pick!.price, 0))}` })), ...(no.length ? [{ label: 'Not ordered', to: no.map(r => `${r.name}: ${r.why}`).join(' ') }] : [])] }; } },
  add_invoice: { teams: ['ask'], perm: 'billing', verb: 'Add', noun: 'draft invoice', opens: '/invoices/', says: "made from a customer's approved work orders, never from typed amounts; one for each PO or cost reference. It is a draft: sending it stays on the Invoices screen",
    fields: { customer: { d: 'customer name', req: true }, tickets: { d: 'a list of work order numbers, when not all of them', any: true }, from: { d: `work from ${day}`, is: DAY }, to: { d: `work up to ${day}`, is: DAY } },
    still: async (t, body, before) => { const now = await billable(t, `f.id IN (${body.ticket_ids.map(() => '?').join(',')})`, body.ticket_ids); return now.length === body.ticket_ids.length && Math.abs(now.reduce((n: number, x: V) => n + x.subtotal, 0) - before.subtotal) < 0.005; },
    build: async (t, f) => {
      const cu = await customer(t, f.customer); let rows = await billable(t, "f.customer_id=? AND f.work_date>=? AND f.work_date<=?", [cu.id, f.from ?? '0000', f.to ?? '9999']);
      if (f.tickets) { const want = (Array.isArray(f.tickets) ? f.tickets : String(f.tickets).split(/[,\s]+/)).map((x: unknown) => String(x).trim().toUpperCase()).filter(Boolean), miss = want.filter((n: string) => !rows.some(x => x.number.toUpperCase() === n)); if (miss.length) throw fail(`${miss.join(', ')}: not approved work for ${cu.name} that is waiting to be invoiced.`, 409); rows = rows.filter(x => want.includes(x.number.toUpperCase())); }
      if (!rows.length) throw fail(`${cu.name} has no approved work waiting to be invoiced${f.from || f.to ? ' for those days' : ''}. Work is approved on the ${relabel(vocab(t.settings), 'Work orders')} screen first.`, 409);
      if (rows.length > 500) throw fail('That is more than 500 pieces of work. Give from and to so it is done in parts.');
      const sub = rows.reduce((n, x) => n + x.subtotal, 0), co = await companyTax(t), n = new Set(rows.map(x => `${x.po}|${x.afe}|${taxKey(x, co)}`)).size, before = taxWords(co, ' before GST');
      return { method: 'POST', path: '/api/ops/invoices', body: { ticket_ids: rows.map(x => x.id) }, before: { subtotal: sub }, title: `Add ${n === 1 ? 'a draft invoice' : `${n} draft invoices`}: ${cu.name}, ${cad(sub)}${before}`,
        lines: [{ label: 'Customer', to: cu.name }, ...rows.slice(0, 15).map(x => ({ label: x.number, to: `${x.work_date}, ${cad(x.subtotal)}${x.po ? `, PO ${String(x.po).replace(/^PO\s*/i, '')}` : ''}` })), ...(rows.length > 15 ? [{ label: 'And', to: `${rows.length - 15} more` }] : []), ...(n > 1 ? [{ label: 'Invoices', to: `${n}, one for each PO or cost reference` }] : []), { label: before ? `B${before.slice(2)}` : 'Total', to: cad(sub) }] };
    } },
  add_list: { teams: EVERY_TEAM, perm: 'custom.build', verb: 'Add', noun: 'list', opens: '', says: `a new list of the company's own records (holdings, resumes, tool loans, anything), with its first rows if you have them, like the ones read off a photo or screenshot. Only the person and the people above them see it, unless team is true. It works for everyone who can make lists, so use it when no ${PRODUCT} screen, own list or built tool keeps these records. Not when one of their lists already does: add_record there`,
    fields: { name: { d: 'name of the list', req: true }, columns: { d: `3 to 14 columns, most useful first: [{"label":"Symbol","type":"text"}]. Types: text, longtext, number, money, date, yesno, choice (with options), email, phone, link, calc (with formula). For calc: ${CALC_HELP}`, req: true, any: true }, rows: { d: 'the first records, up to 500: [{"Symbol":"SU","Shares":100}], using the column labels. Leave out a value you do not have', any: true }, about: { d: 'one sentence on what it is for' }, team: { d: 'true when they said the team, everyone or other people here should see it and fill it in. Never for private details about people, like applicants or pay', any: true } },
    build: async (_t, f, _r, lists) => { if (!lists) throw fail(`A list can only be made from ${AGENT}.`); const fields = lists.make(f.columns), l = { name: String(f.name).slice(0, 60), fields }, rows = (Array.isArray(f.rows) ? f.rows : []).slice(0, 501).map((r: V) => listValues(lists, l, r, false));
      if (rows.length > 500) throw fail('Up to 500 rows to start with. Bring a bigger list in from a spreadsheet after it is made.');
      const say = (r: V) => fields.filter(x => x.type !== 'calc' && shown(x, r[x.key])).map(x => `${x.label} ${shown(x, r[x.key])}`).join(', ');
      return { method: 'POST', path: '/api/ops/custom/categories', body: { name: l.name, description: String(f.about ?? '').slice(0, 300), fields, records: rows, ...(f.team === true ? { visibility: 'shared', shared_roles: STAFF } : {}) }, title: `Add a list: ${l.name}${rows.length ? `, with ${rows.length} record${rows.length === 1 ? '' : 's'}` : ''}`,
        lines: [...(f.about ? [{ label: 'What it is for', to: String(f.about).slice(0, 300) }] : []), { label: 'Columns', to: fields.map(x => `${x.label}${x.options?.length ? ` (${x.options.join(' or ')})` : x.formula ? ` (= ${x.formula})` : ''}`).join(', ') }, ...rows.map((r, i) => ({ label: `${i + 1}`, to: say(r) })), { label: 'Who sees it', to: f.team === true ? 'Everyone on staff, and they can add to it' : 'You and the people above you, until you share it' }] }; } },
  add_record: { teams: EVERY_TEAM, perm: 'custom', verb: 'Add', noun: 'record', opens: '', says: "for the company's own lists. values uses the field names of that list", fields: { list: { d: 'the list', req: true }, values: { d: 'an object: field name to value', req: true, any: true }, job: { d: 'job number to link it to' } },
    build: async (t, f, _r, lists) => { const l = await theList(lists, f.list), v = listValues(lists!, l, f.values, false), j = f.job ? await jobOr(t, f.job, lists) : null, set = l.fields.filter(x => v[x.key] !== '' && v[x.key] !== undefined); if (!set.length) throw fail('Give at least one value.');
      return { method: 'POST', path: `/api/ops/custom/categories/${l.id}/records`, body: { data: v, ...(j ? { linked_job_id: j.id } : {}) }, title: `Add to ${l.name}: ${shown(set[0], v[set[0].key])}`, lines: [...set.map(x => ({ label: x.label, to: shown(x, v[x.key]) })), ...(j ? [{ label: 'Job', to: j.name }] : [])] }; } },
  add_records: { teams: EVERY_TEAM, perm: 'custom', verb: 'Add', noun: 'records', opens: '', says: "several records in one of the company's own lists at once, like the rows read off a screenshot", fields: { list: { d: 'the list', req: true }, rows: { d: 'up to 500 objects: field name to value', req: true, any: true } },
    build: async (_t, f, _r, lists) => { const l = await theList(lists, f.list), raw = Array.isArray(f.rows) ? f.rows : []; if (!raw.length) throw fail('Give the rows to add.'); if (raw.length > 500) throw fail('Up to 500 rows at a time.');
      const rows = raw.map((r: V) => listValues(lists!, l, r, false)), say = (r: V) => l.fields.filter(x => x.type !== 'calc' && shown(x, r[x.key])).map(x => `${x.label} ${shown(x, r[x.key])}`).join(', ');
      return { method: 'POST', path: `/api/ops/custom/categories/${l.id}/records`, body: { records: rows }, title: `Add ${rows.length} record${rows.length === 1 ? '' : 's'} to ${l.name}`, lines: rows.map((r, i) => ({ label: `${i + 1}`, to: say(r) })) }; } },
  add_list_button: { teams: EVERY_TEAM, perm: 'custom.build', verb: 'Add', noun: 'button', by: 'the name of the list it goes on', tbl: 'custom_categories', says: `a saved button on every record of one of the company's own lists, for work that follows a decision, like Award on a bid. It only works on a list that exists. Inside steps, {Field name} is that record's value and {new job} is the job made by an earlier step. steps is a list of {do, fields}, in order. do is one of: add_supplier (name, kind, contact, phone, email; skipped when there already), add_job, add_purchase_order, add_record (the same fields as the changes above) or set (field of this record: its new value). Example: [{"do":"add_supplier","fields":{"name":"{Company}","kind":"subcontractor"}},{"do":"add_job","fields":{"customer":"{Customer}","title":"{Work}","date":"{Start date}"}},{"do":"add_purchase_order","fields":{"supplier":"{Company}","job":"{new job}","lines":[{"what":"{Work}","qty":1,"unit_cost":"{Bid}","category":"subcontract"}]}},{"do":"set","fields":{"Status":"Awarded"}}]. A button with the same name is replaced`,
    fields: { label: { d: 'what the button says, one or two words', req: true }, steps: { d: 'the steps', req: true, any: true }, when: { d: 'a list of rules that must hold before it can be pressed: {field, is: value}, {field, filled: true} or {field, not_expired: true}', any: true }, once_for: { d: 'a field, when only one record for each value may be pressed, e.g. Load so a load has one winner. Otherwise it is once on each record' } },
    find: async (_t, n, _f, _u, lists) => { const l = await theList(lists, n); return { id: l.id, name: l.name, row: {} }; },
    build: async (_t, f, r, lists) => { const x = await lists!.button(r!.id, f); return { method: 'POST', path: `/api/ops/list-buttons/list/${r!.id}`, body: x.button, title: `Add a button to ${r!.name}: ${x.button.label}`, lines: x.lines, before: { buttons: x.before } }; } },
  change_record: { teams: EVERY_TEAM, perm: 'custom', verb: 'Change', noun: 'record', by: "the record's name in its list, or its id", tbl: 'custom_records', says: "for the company's own lists", fields: { list: { d: 'the list it is in', req: true }, values: { d: 'an object: only the fields that change, field name to new value', req: true, any: true } },
    find: async (t, n, f, _u, lists) => { const l = await theList(lists, f.list), byId = await t.db.prepare('SELECT * FROM custom_records WHERE id=? AND category_id=?').bind(String(n ?? '').trim(), l.id).first<any>(), x = byId ? { id: String(byId.id), name: String(byId.title || byId.id), row: byId } : await pick(t, `record in ${l.name}`, n, 'SELECT * FROM custom_records WHERE LOWER(title) @@ AND category_id=? ORDER BY updated_at DESC LIMIT 12', r => r.title, [l.id]); if (!await lists!.may(x.id)) throw fail('Only the person who added this record, the people who run the list, or an owner can change it.', 403); return x; },
    build: async (_t, f, r, lists) => { const l = await theList(lists, f.list), v = listValues(lists!, l, f.values, true), old = JSON.parse(r!.row.data || '{}'), set = l.fields.filter(x => x.key in v && String(old[x.key] ?? '') !== String(v[x.key] ?? '')); if (!set.length) throw fail(`${r!.name} already says that. Nothing to change.`, 409);
      return { method: 'PATCH', path: `/api/ops/custom/records/${r!.id}`, body: { data: Object.fromEntries(set.map(x => [x.key, v[x.key]])) }, title: `Change ${l.name}: ${r!.name}`, before: { data: r!.row.data }, lines: set.map(x => ({ label: x.label, from: shown(x, old[x.key]), to: shown(x, v[x.key]) || 'blank' })) }; } },
  add_ad: { teams: ['marketing'], perm: 'ads', verb: 'Add', noun: 'ad draft', says: 'the ad writer drafts it from what the company can back up; nothing is published', fields: { ask: { d: 'what the ad is for, in plain words', req: true }, platform: { d: 'facebook, google, linkedin or print', one: ['facebook', 'google', 'linkedin', 'print'] } }, build: (_t, f) => ({ method: 'POST', path: '/api/ops/ads/draft', body: { platform: 'facebook', ...f } }) },
  change_ad: { teams: ['marketing'], perm: 'ads', verb: 'Change', noun: 'ad draft', by: 'title', tbl: 'ad_drafts', find: ad, says: 'an approved ad goes back to draft', fields: { headline: { d: 'headline' }, body: { d: 'text' }, cta: { d: 'call to action' }, picture: { d: 'picture brief' } }, build: (_t, f, r) => ({ method: 'PATCH', path: `/api/ops/ads/${r!.id}`, body: f }) },
  retire_ad: { teams: ['marketing'], perm: 'ads', verb: 'Retire', noun: 'ad draft', by: 'title', tbl: 'ad_drafts', find: ad, build: (_t, _f, r) => ({ method: 'POST', path: `/api/ops/ads/${r!.id}/retire`, body: {} }) },
};
/** The changes this lead can ask for in this team: the team's list, cut to what their role and the company allow. */
/** How far someone's own AI has to be allowed to go to prepare this (own-ai.ts). Adding and changing is Look and change; taking away, and
 *  money papers, are Full access. A new kind that doesn't start with Add or Change lands in Full access until someone decides. */
const MONEY = new Set(['add_invoice', 'add_purchase_order', 'order_short_parts', 'add_list_button']);   // a button can be made to write purchase orders
/** `body`: what it would save. Retiring a unit or marking someone as gone is taking away, though it is written as a change. */
export const levelOf = (key: string, body?: V): 'change' | 'full' => !MONEY.has(key) && ['Add', 'Change'].includes(KINDS[key]?.verb) && !['retired', 'inactive'].includes(body?.status) ? 'change' : 'full';
/** `level`: only what someone's own AI may prepare at that level, and never an ad draft: that one sets our own AI to work, on us.
 *  Left out for OSMO and team agents, which have no levels. */
export const kindsFor = (t: Tenant, team: string, level?: 'change' | 'full') => { const p = permissions(t.role, t.settings); return Object.entries(KINDS).filter(([key, k]) => (team === 'ask' || k.teams.includes(team)) && p.includes(k.perm) && (level !== 'change' || levelOf(key) === 'change') && !(level && key === 'add_ad')); };

const kindLine = ([key, k]: [string, Kind]) => `- ${key}${k.by ? `: record = ${k.by}` : ''}${k.fields ? `${k.by ? ';' : ':'} ${Object.entries(k.fields).map(([n, f]) => `${n}${f.req ? ' (needed)' : ''} = ${f.d}`).join('; ')}` : ''}${k.says ? `. Note: ${k.says}` : ''}`;
export function changeTool(t: Tenant, team: string, level?: 'change' | 'full') {
  const ks = kindsFor(t, team, level); if (!ks.length) return null;
  const lines = ks.map(kindLine).join('\n');
  return { name: 'propose_change', description: `Prepare one change for the person asking. It changes nothing: ${level ? `you get a link to give the person, who reads the change in ${PRODUCT} and presses Confirm there. You can not confirm it, and it is not saved until they do` : 'the answer gets a Confirm button, and the server checks it again when the lead presses it'}. Call it once for each change, up to 20. Look the record up first so the name or number is exact. Use only these:\n${lines}`,
    input_schema: { type: 'object', properties: { change: { type: 'string', enum: ks.map(x => x[0]) }, record: { type: 'string', description: 'For a change or removal: the record, as people call it.' }, fields: { type: 'object', description: 'The values, using only the names listed for that change. Leave out what the person did not say.' } }, required: ['change'] } };
}

const words = (k: string) => ({ msa_status: 'Service agreement', po: 'PO', cvip_expiry: 'Inspection expiry', reg_expiry: 'Registration expiry', odometer_km: 'Odometer (km)', to_unit: 'Unit', est_date: 'Date', cta: 'Call to action', lsd: 'Address', first_day: 'First day', last_day: 'Last day' } as Record<string, string>)[k] ?? k.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
export interface Prepared { kind: string; title: string; lines: { label: string; from?: string; to: string }[]; method: string; path: string; body: V; tbl: string; row_id: string; before: V }

/** Check one change and say exactly what it would do. Reads only. */
export async function prepare(t: Tenant, team: string, user: string, input: any, lists?: Lists, level?: 'change' | 'full'): Promise<Prepared> {
  const hit = kindsFor(t, team, level).find(([key]) => key === String(input?.change ?? ''));
  if (!hit) throw fail('That change is not one this person can make here.', 403);
  const [key, k] = hit, f: V = {}, spec = k.fields ?? {};
  for (const [n, v] of Object.entries((input.fields && typeof input.fields === 'object' ? input.fields : {}) as V)) {
    const s = spec[n]; if (!s) throw fail(`${key} has no field called ${n}. It takes: ${Object.keys(spec).join(', ') || 'none'}.`);
    if (v === null || v === undefined || v === '') continue;
    if (s.needs || s.any) { f[n] = v; continue; }
    if (s.num) { const x = Number(v); if (!Number.isFinite(x) || x < 0) throw fail(`${words(n)} has to be a number.`); f[n] = x; continue; }
    if (typeof v === 'object') throw fail(`${words(n)} has to be plain words.`);
    const x = String(v).trim().slice(0, 2000);
    if (s.is && !s.is.test(x)) throw fail(`${words(n)} has to look like ${s.d}.`);
    if (s.one && !s.one.includes(x.toLowerCase())) throw fail(`${words(n)} is one of: ${s.one.join(', ')}.`);
    f[n] = s.one ? x.toLowerCase() : x;
  }
  for (const [n, s] of Object.entries(spec)) if (s.req && f[n] === undefined) throw fail(`It needs ${n} (${s.d}). Ask the person for it.`);
  const rec = k.find ? await k.find(t, String(input.record ?? ''), f, user, lists) : null;
  if (k.verb === 'Change' && !Object.keys(f).filter(n => !(key === 'change_booking' && n === 'unit')).length) throw fail('Say what should change.');
  const b = await k.build(t, f, rec, lists, user);
  if (level === 'change' && levelOf(key, b.body) === 'full') throw fail(`This connection is on ${ACCESS.change.label}. Retiring a unit or marking a person inactive needs ${ACCESS.full.label}.`, 403);
  if (b.lines) return { kind: key, title: (b.title ?? `${k.verb} ${k.noun}`).slice(0, 200), lines: b.lines, method: b.method, path: b.path, body: b.body, tbl: k.tbl ?? '', row_id: rec?.id ?? '', before: b.before ?? {} };
  // What the record holds now for each value that changes, for the lead to read and for the check at Confirm.
  const before: V = {}, lines: Prepared['lines'] = [];
  const named = async (col: string, v: any) => v == null || v === '' ? '' : col === 'owner_user_id' ? (await lists?.people?.())?.find(p => p.id === v)?.name ?? '' : col === 'yard_id' ? (await t.db.prepare('SELECT name FROM yards WHERE id=?').bind(v).first<any>())?.name ?? '' : col === 'unit_id' ? (await t.db.prepare('SELECT unit_no FROM units WHERE id=?').bind(v).first<any>())?.unit_no ?? '' : String(v);
  for (const [n, v] of Object.entries(f)) {
    const col = spec[n].col ?? n, has = rec && k.verb === 'Change' && col in rec.row;
    if (key === 'change_booking' && n === 'unit') continue;
    if (has) before[col] = rec!.row[col];
    const to = spec[n].needs ? needsText(await companyTypes(t.db), b.body.needs as any[]) : String(v), from = has ? await named(col, rec!.row[col]) : undefined;
    if (has && from === to) { delete before[col]; continue; }
    const say = (x: string) => spec[n].one ? x.replace(/_/g, ' ') : x;   // in_shop reads as "in shop"
    lines.push({ label: words(n), ...(has ? { from: say(from!) } : {}), to: say(to) });
  }
  if (k.verb === 'Change' && !lines.length) throw fail(`${rec!.name} already says that. Nothing to change.`, 409);
  if (rec && k.verb !== 'Change') for (const c of ['status', 'start_at', 'end_at', 'unit_id', 'done_at', 'expires', 'end_date', 'updated_at']) if (c in rec.row) before[c] = rec.row[c];
  const title = `${k.verb} ${k.noun}${rec ? `: ${rec.name}` : f.name || f.title || f.unit_no ? `: ${f.name ?? f.title ?? f.unit_no}` : ''}`.slice(0, 200);
  return { kind: key, title, lines, method: b.method, path: b.path, body: b.body, tbl: k.tbl ?? '', row_id: rec?.id ?? '', before };
}
/** The card as an AI reads it back. The person's own card always shows every word that would be saved. */
export const brief = (lines: { label: string; from?: string; to: string }[]) => lines.map(l => l.to.length > 600 ? { ...l, to: `${l.to.slice(0, 600)}…` } : l);
/** Is the record still as it was when the change was prepared? */
export async function stillAsBefore(t: Tenant, ch: { kind: string; tbl: string; row_id: string; before: V; body?: V }) {
  const still = KINDS[ch.kind]?.still; if (still) return still(t, ch.body ?? {}, ch.before);
  if (!ch.tbl || !ch.row_id || KINDS[ch.kind]?.tbl !== ch.tbl) return true;
  const row = await t.db.prepare(`SELECT * FROM ${ch.tbl} WHERE id=?`).bind(ch.row_id).first<any>();
  return !!row && Object.entries(ch.before).every(([c, v]) => String(row[c] ?? '') === String(v ?? ''));
}
/** Where something new opens once it is saved. */
export const opensAt = (kind: string, d: V) => { const k = KINDS[kind], id = d?.id ?? d?.invoices?.[0]?.id; return k?.opens && id ? `${k.opens}${encodeURIComponent(id)}` : (kind === 'add_list' || kind === 'add_records') && d?.slug ? `/custom/${encodeURIComponent(d.slug)}` : kind === 'add_list_button' && d?.slug ? `/custom/${d.slug}` : kind === 'add_job' && d?.number ? `/jobs/${d.number}` : ''; };

// Someone's own AI gets three tools instead of one, so clients can treat taking something away differently from adding it.
export type Way = 'addition' | 'change' | 'removal';
const REPLACES = new Set(['set_usual_part', 'add_list_button']);
const wayOf = (key: string): Way => REPLACES.has(key) || KINDS[key].verb === 'Change' ? 'change' : KINDS[key].verb === 'Add' ? 'addition' : 'removal';
const WAYS: Record<Way, { name: string; title: string; does: string; destructive: boolean }> = {
  addition: { name: 'prepare_addition', title: 'Prepare something new', does: 'Prepare one new thing for the person asking, like a job, a customer, a quote or a record in one of their lists', destructive: false },
  change: { name: 'prepare_change', title: 'Prepare a change', does: 'Prepare one change to something already on file', destructive: true },
  removal: { name: 'prepare_removal', title: 'Prepare a removal', does: 'Prepare taking one thing away: removing, cancelling or retiring it', destructive: true },
};
export interface ChangeTool { way: Way; name: string; title: string; destructive: boolean; description: string; input_schema: { type: 'object'; properties: Record<string, any>; required: string[] } }
export function changeTools(t: Tenant, level: 'change' | 'full'): ChangeTool[] {
  return (Object.keys(WAYS) as Way[]).flatMap(way => {
    const ks = kindsFor(t, 'ask', level).filter(([key]) => wayOf(key) === way), w = WAYS[way]; if (!ks.length) return [];
    const record = way !== 'addition' || ks.some(([, k]) => k.by);
    return [{ way, name: w.name, title: w.title, destructive: w.destructive,
      description: `${w.does}. Nothing is saved by this: it returns a link where the person reads it in ${PRODUCT} and presses Confirm. One call for each thing. Names and numbers have to match what is on file. The values for change, and what each takes:\n${ks.map(kindLine).join('\n')}`,
      input_schema: { type: 'object' as const, properties: { change: { type: 'string', enum: ks.map(x => x[0]), description: 'Which one, from the list above.' }, ...(record ? { record: { type: 'string', description: way === 'addition' ? 'Only where the list above says record.' : 'The record, by the name or number the list above says.' } } : {}), fields: { type: 'object', description: 'The values, using only the names listed for that one.' } }, required: ks.every(([, k]) => k.by) ? ['change', 'record'] : ['change'] } }];
  });
}
export const otherTool = (t: Tenant, way: Way, change: string, level: 'change' | 'full') => {
  if (!kindsFor(t, 'ask', level).some(([key]) => key === change) || wayOf(change) === way) return '';
  return `Nothing was prepared yet: ${change} goes through ${WAYS[wayOf(change)].name} now. Call ${WAYS[wayOf(change)].name} with the same change, record and fields.`;
};
