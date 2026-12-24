// Rentals and the company booking page (STRATEGY.md 9a, NEXT.md 4a).
//
// What a company rents or sells is a list of rental_items, each pointing at a fleet unit, a labelled piece of
// equipment (assets) or a stock item (items), with prices per day, week, month or a one-time fee, and a sale price.
// Customers ask on the company's booking page (/book/<slug>, later <slug>.book.serviceroad.ca). Every booking comes in
// as a REQUEST; a person at the company confirms it before anything is promised or charged. A confirmed rental of a
// fleet unit holds the unit on the board as a booking of kind 'rental', so the board's own checks (down trucks, CVIP,
// service, other bookings) apply to it. Down units (pending, repair_on_site, in_shop, out_of_service) are never
// available. No payment is taken yet: the provider is Rylee's decision.
import { isOilfield } from './words';
import { Hono } from 'hono';
import { keepVersion } from './versions';
import type { Env, User } from '../env';
import { need, can, type Tenant, type CompanySettings, DEFAULT_SETTINGS, isCrew, isClosed } from './tenant';
import { DOWN_STATUS, STATUS_WORDS } from './units';
import { checkBooking } from './rules';
import { localToday } from './sample';
import { logEvent } from './timeline';
import { pushToUser } from '../push';
import { companyDb } from '../db/companies';
import { ipOf, isGuest } from '../guest';
import { hasRoom } from '../limits';
import { maskPhone } from './calls';
import { typed, words } from '../asktext';
import { sampleKind } from './sample-service';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
const nowIso = () => new Date().toISOString();
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
const str = typed;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const money = (n: number) => Math.round(n * 100) / 100;
const price = (v: unknown) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) && n >= 0 ? money(n) : null; };
const fail = (status: number, error: string) => Object.assign(new Error(error), { status });
const cad = (n: number) => `$${n.toLocaleString('en-CA', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const addDaysTo = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
const daysInclusive = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400_000) + 1;
const pad = (n: number) => String(Math.max(0, Math.min(23, Math.floor(n)))).padStart(2, '0');

export const RENTAL_KINDS = ['unit', 'equipment', 'item'] as const;
export const RENTAL_STATUS: Record<string, string> = {
  requested: 'Waiting to be confirmed', confirmed: 'Confirmed', out: 'Out', returned: 'Returned', sold: 'Handed over',
  declined: 'Declined', cancelled: 'Cancelled',
};
/** Statuses that hold the thing: nothing else can be promised against it for those dates. */
const HOLDS = ['confirmed', 'out'];
/** Names a company can't take as its booking address. */
const RESERVED = new Set(['www', 'app', 'api', 'book', 'admin', 'demo', 'solutions', 'mail', 'help', 'support', 'status', 'serviceroad', 'try', 'explore']);
export const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
export const BOOK_HOST = 'book.serviceroad.ca';
export const bookingUrl = (env: Env, slug: string) => `${String(env.APP_URL ?? '').replace(/\/$/, '')}/book/${slug}`;

// ---------------- the booking address (slug) and the Cloudflare hook ----------------

/** A free, URL-safe booking address for a new company: its name, then -2, -3… if taken or reserved. */
export async function uniqueSlug(env: Env, name: string) {
  const base = slugify(name) || 'company';
  for (let i = 1; i < 200; i++) {
    const s = i === 1 ? base : `${base.slice(0, 36)}-${i}`;
    if (RESERVED.has(s)) continue;
    if (!(await env.DB.prepare('SELECT 1 AS ok FROM companies WHERE slug=?').bind(s).first<any>())) return s;
  }
  return `${base.slice(0, 30)}-${crypto.randomUUID().slice(0, 6)}`;
}

/**
 * Attach <slug>.book.serviceroad.ca to the booking page as a Cloudflare Workers Custom Domain (decided by Rylee,
 * 2026-12-03: option 2 in STRATEGY.md 9a, the free way, one automated step per company).
 *
 * TODO(website lead): make the Cloudflare call here. PUT /accounts/{account_id}/workers/domains with
 * { hostname: `${slug}.${BOOK_HOST}`, service: <booking worker>, zone_id: <serviceroad.ca> }, using a token scoped to
 * Workers Routes + DNS on that one zone, read from Key Vault, never printed. The first DNS change goes to Rylee.
 * Until then this does nothing on the network: the page works at APP_URL/book/<slug>, and the result says so.
 */
export async function attachBookingDomain(_env: Env, slug: string): Promise<{ hostname: string; attached: false; note: string }> {
  return { hostname: `${slug}.${BOOK_HOST}`, attached: false, note: 'Not attached yet: the Cloudflare step is not built (rentals.ts attachBookingDomain).' };
}

// ---------------- prices ----------------

export interface Priced { price_day: number | null; price_week: number | null; price_month: number | null; price_once: number | null; sale_price: number | null }

/** What a rental or purchase would cost from the item's own prices: the cheapest mix of months, weeks and days. Not a charge. */
export function estimate(it: Priced, kind: 'rent' | 'buy', qty: number, start: string, end: string): { total: number | null; note: string } {
  const q = Math.max(1, Math.floor(qty) || 1);
  if (kind === 'buy') {
    if (it.sale_price == null) return { total: null, note: 'Price on request' };
    return { total: money(it.sale_price * q), note: `${q} at ${cad(it.sale_price)}` };
  }
  const days = DAY.test(start) && DAY.test(end) ? Math.max(1, daysInclusive(start, end)) : 1;
  const steps: [number, number | null, string][] = [[30, it.price_month, 'month'], [7, it.price_week, 'week'], [1, it.price_day, 'day']];
  const usable = steps.filter(s => s[1] != null) as [number, number, string][];
  let time = 0; const parts: string[] = [];
  if (usable.length) {
    // best[i]: cheapest way to cover i days (a longer block may cover fewer days if it's cheaper).
    const best: number[] = [0], pick: number[] = [-1];
    for (let i = 1; i <= days; i++) {
      best[i] = Infinity; pick[i] = -1;
      usable.forEach(([len, p], k) => { const v = best[Math.max(0, i - len)] + p; if (v < best[i] - 1e-9) { best[i] = v; pick[i] = k; } });
    }
    const count = usable.map(() => 0);
    for (let i = days; i > 0;) { const k = pick[i]; count[k]++; i = Math.max(0, i - usable[k][0]); }
    time = best[days];
    usable.forEach(([, p, word], k) => { if (count[k]) parts.push(`${count[k]} ${word}${count[k] > 1 ? 's' : ''} at ${cad(p)}`); });
  }
  const once = it.price_once ?? 0;
  if (!usable.length && it.price_once == null) return { total: null, note: 'Price on request' };
  if (once) parts.push(usable.length ? `one-time ${cad(once)}` : `flat ${cad(once)}`);
  const each = time + once;
  return { total: money(each * q), note: `${parts.join(' + ')}${q > 1 ? `, × ${q}` : ''}` };
}

// ---------------- availability ----------------

const unitWindow = (s: CompanySettings, start: string, end: string) => ({ start_at: `${start}T${pad(s.dayStart)}:00`, end_at: `${end}T${pad(Math.max(s.dayStart + 1, s.dayEnd))}:00` });

export interface Avail { ok: boolean; free: number; reasons: string[]; public: string }

/**
 * Can `qty` of this item be promised from `start` to `end`? Staff see the reasons; the booking page sees only a short
 * word (never another customer's name or a job number). Requests that nobody has confirmed hold nothing.
 */
export async function availability(db: D1Database, s: CompanySettings, it: any, kind: 'rent' | 'buy', qty: number, start: string, end: string, skip: { rentalId?: string; bookingId?: string; today?: string } = {}): Promise<Avail> {
  const reasons: string[] = [];
  if (!it.active) return { ok: false, free: 0, reasons: ['No longer offered.'], public: 'Not offered' };
  if (kind === 'rent' && !it.rent) return { ok: false, free: 0, reasons: ['Not offered for rent.'], public: 'Not for rent' };
  if (kind === 'buy' && !it.sell) return { ok: false, free: 0, reasons: ['Not offered for sale.'], public: 'Not for sale' };
  if (kind === 'buy') {
    let onHand = it.qty as number;
    if (it.item_id) onHand = Number((await db.prepare('SELECT COALESCE(SUM(qty),0) n FROM stock WHERE item_id=?').bind(it.item_id).first<{ n: number }>())?.n ?? 0);
    const promised = Number((await db.prepare(`SELECT COALESCE(SUM(qty),0) n FROM rentals WHERE rental_item_id=? AND kind='buy' AND status='confirmed' AND id<>?`).bind(it.id, skip.rentalId ?? '').first<{ n: number }>())?.n ?? 0);
    const free = Math.max(0, Math.floor(onHand - promised));
    if (free < qty) reasons.push(free ? `Only ${free} left after confirmed orders.` : 'None in stock after confirmed orders.');
    return { ok: !reasons.length, free, reasons, public: reasons.length ? (free ? `Only ${free} available` : 'Out of stock') : 'Available' };
  }
  if (it.unit_id) {
    const u = await db.prepare('SELECT id, unit_no, status, status_note FROM units WHERE id=?').bind(it.unit_id).first<any>();
    if (!u || u.status === 'retired') return { ok: false, free: 0, reasons: ['The unit is retired or gone.'], public: 'Not offered' };
    if (DOWN_STATUS.includes(u.status)) return { ok: false, free: 0, reasons: [`${u.unit_no} is ${STATUS_WORDS[u.status] ?? u.status.replace(/_/g, ' ')}${u.status_note ? `: ${u.status_note}` : ''}.`], public: 'Not available right now' };
    // The board's own checks: other bookings, CVIP, registration, service.
    const w = unitWindow(s, start, end);
    const conflicts = await checkBooking(db, s, { booking_id: skip.bookingId, unit_id: u.id, kind: 'rental', ...w });
    const blocks = conflicts.filter(x => x.level === 'block');
    reasons.push(...blocks.map(x => x.msg));
    const busy = blocks.some(x => x.code === 'unit-overlap');
    return { ok: !reasons.length, free: reasons.length ? 0 : 1, reasons, public: reasons.length ? (busy ? 'Booked on those dates' : 'Not available on those dates') : 'Available' };
  }
  if (it.asset_id) {
    const a = await db.prepare('SELECT name, status, notes FROM assets WHERE id=?').bind(it.asset_id).first<any>();
    if (!a || a.status === 'retired') return { ok: false, free: 0, reasons: ['The equipment is retired or gone.'], public: 'Not offered' };
    if (a.status === 'problem') return { ok: false, free: 0, reasons: [`${a.name} is tagged with a problem${a.notes ? `: ${a.notes}` : ''}.`], public: 'Not available right now' };
    // Out with a crew on a job (not on rent): not free today; later dates are up to the yard.
    if (a.status === 'out' && !String(a.notes ?? '').startsWith('On rent') && skip.today && start <= skip.today) return { ok: false, free: 0, reasons: [`${a.name} is out with a crew today.`], public: 'Not available today' };
  }
  // One that is out holds the days it was promised for; once it is late, every day until it is back (nobody knows which).
  const held = (await db.prepare(
    `SELECT r.number, r.qty, r.start_date, r.end_date, r.status, COALESCE(c.name, NULLIF(r.contact_company,''), r.contact_name) who FROM rentals r LEFT JOIN customers c ON c.id=r.customer_id WHERE r.rental_item_id=? AND r.kind='rent' AND r.id<>? AND (
       (r.status='confirmed' AND r.start_date<=? AND r.end_date>=?) OR (r.status='out' AND r.start_date<=? AND (r.end_date>=? OR r.end_date<?)))`,
  ).bind(it.id, skip.rentalId ?? '', end, start, end, start, skip.today ?? '9999-12-31').all<any>()).results;
  const used = held.reduce((n, r) => n + Number(r.qty || 1), 0);
  const free = Math.max(0, Number(it.qty || 1) - used);
  if (free < qty) reasons.push(`${free ? `Only ${free} free` : 'All out'} on those dates: ${held.map(r => `${r.number} (${r.who || 'no name'}, ${r.start_date} to ${r.end_date}${r.status === 'out' ? ', out' : ''})`).join('; ')}.`);
  return { ok: !reasons.length, free, reasons, public: reasons.length ? (free ? `Only ${free} free on those dates` : 'Booked on those dates') : 'Available' };
}

/** "TK-801 · Tank (400 bbl)": the unit number, its type, and its capacity unless the type already says it. */
const unitLabel = (u: any) => { const ty = String(u.label ?? u.type); return `${u.unit_no} · ${ty}${u.capacity && !ty.includes(u.capacity) ? ` (${u.capacity})` : ''}`; };

// ---------------- reading ----------------

const ITEM_SQL = `SELECT ri.*, u.unit_no, u.status unit_status, u.type unit_type, a.code asset_code, a.status asset_status, i.sku item_sku, i.uom item_uom
  FROM rental_items ri LEFT JOIN units u ON u.id=ri.unit_id LEFT JOIN assets a ON a.id=ri.asset_id LEFT JOIN items i ON i.id=ri.item_id`;
const RENTAL_SQL = `SELECT r.*, ri.name item, ri.kind item_kind, ri.unit_id, ri.category, c.name customer FROM rentals r JOIN rental_items ri ON ri.id=r.rental_item_id LEFT JOIN customers c ON c.id=r.customer_id`;

/** What a rental row looks like to a role: field staff don't see money or contact details; demo visitors see masked contacts. */
function shape(r: any, t: Tenant, guest: boolean, today: string) {
  const overdue = r.kind === 'rent' && r.status === 'out' && r.end_date < today;
  const base = { id: r.id, number: r.number, kind: r.kind, item: r.item, item_kind: r.item_kind, category: r.category, unit_id: r.unit_id, rental_item_id: r.rental_item_id, qty: r.qty,
    start_date: r.start_date, end_date: r.end_date, handoff: r.handoff, place: r.place, status: r.status, status_label: RENTAL_STATUS[r.status] ?? r.status, source: r.source,
    who: r.customer || r.contact_company || r.contact_name, overdue, due_today: r.kind === 'rent' && HOLDS.includes(r.status) && r.end_date === today, booking_id: r.booking_id,
    confirmed_by: r.confirmed_by, confirmed_at: r.confirmed_at, out_at: r.out_at, returned_at: r.returned_at, created_at: r.created_at };
  if (isCrew(t.role)) return base;
  return { ...base, customer_id: r.customer_id, customer: r.customer, contact_name: r.contact_name, contact_company: r.contact_company,
    contact_phone: guest ? maskPhone(r.contact_phone) : r.contact_phone, contact_email: guest && r.contact_email ? r.contact_email.replace(/^(.).*(@.*)$/, '$1•••$2') : r.contact_email,
    message: r.message, estimate: r.estimate, price_note: r.price_note, decline_reason: r.decline_reason, return_note: r.return_note, returned_by: r.returned_by, out_by: r.out_by };
}

/** Rentals out, due back or overdue, soonest first. Used by the board, Home and the field's due-back list. */
export async function dueBack(db: D1Database, today: string, days = 7) {
  return (await db.prepare(`${RENTAL_SQL} WHERE r.kind='rent' AND r.status IN ('confirmed','out') AND r.end_date<=? ORDER BY r.end_date, r.number`).bind(addDaysTo(today, days)).all<any>()).results;
}

/** Confirmed or out rentals on a day (the board's strip). */
export async function rentalsOnDay(db: D1Database, date: string) {
  return (await db.prepare(`${RENTAL_SQL} WHERE r.kind='rent' AND ((r.status='confirmed' AND r.start_date<=? AND r.end_date>=?) OR (r.status='out' AND r.start_date<=?)) ORDER BY r.end_date, r.number`).bind(date, date, date).all<any>().catch(() => ({ results: [] as any[] }))).results
    .map(r => ({ id: r.id, number: r.number, item: r.item, unit_id: r.unit_id, who: r.customer || r.contact_company || r.contact_name, start_date: r.start_date, end_date: r.end_date, status: r.status, overdue: r.status === 'out' && r.end_date < date, due_today: r.end_date === date }));
}

/** For Home, the brief and Ask: requests waiting on a person, what's out, due back and overdue. */
export async function rentalFacts(t: Tenant) {
  const today = localToday(t.company.timezone);
  const [waiting, due] = await Promise.all([
    t.db.prepare(`${RENTAL_SQL} WHERE r.status='requested' ORDER BY r.created_at`).all<any>().then(r => r.results),
    dueBack(t.db, today, 7),
  ]);
  const out = (await t.db.prepare(`SELECT COUNT(*) n FROM rentals WHERE kind='rent' AND status='out'`).first<{ n: number }>())?.n ?? 0;
  const brief = (r: any) => ({ number: r.number, item: r.item, who: r.customer || r.contact_company || r.contact_name, from: r.start_date, to: r.end_date, kind: r.kind, status: r.status });
  return {
    waiting: waiting.length, requests: waiting.slice(0, 6).map(brief), out,
    overdue: due.filter(r => r.status === 'out' && r.end_date < today).map(brief),
    dueToday: due.filter(r => r.end_date === today).map(brief),
    dueThisWeek: due.filter(r => r.end_date > today).map(brief),
  };
}

async function nextNumber(db: D1Database) {
  const r = await db.prepare(`SELECT MAX(CAST(SUBSTR(number,3) AS INTEGER)) n FROM rentals WHERE number LIKE 'R-%'`).first<{ n: number }>();
  return `R-${(r?.n ?? 1000) + 1}`;
}

async function notifyStaff(env: Env, companyId: string, title: string, body: string, url: string) {
  const rows = (await env.DB.prepare(`SELECT user_id FROM memberships WHERE company_id=? AND role IN ('owner','office','dispatcher')`).bind(companyId).all<any>()).results;
  for (const r of rows) await pushToUser(env, r.user_id, { title, body, url }).catch(() => 0);
}

interface RequestIn { rental_item_id: string; kind?: string; qty?: number; start_date: string; end_date?: string; handoff?: string; place?: string; message?: string; contact_name?: string; contact_company?: string; contact_phone?: string; contact_email?: string; customer_id?: string | null; /** Office only: it went out before it was typed in. */ already_out?: boolean }

/** Check and write a request (from the booking page or typed in by the office). Nothing is held until a person confirms. */
async function createRequest(db: D1Database, s: CompanySettings, today: string, b: RequestIn, source: 'booking_page' | 'office', actor: string) {
  const it = await db.prepare('SELECT * FROM rental_items WHERE id=?').bind(str(b.rental_item_id, 60)).first<any>();
  if (!it || !it.active || (source === 'booking_page' && !it.listed)) throw fail(404, 'That item is not offered.');
  const kind = b.kind === 'buy' ? 'buy' : 'rent';
  const qty = Math.max(1, Math.min(99, Math.floor(Number(b.qty) || 1)));
  if (it.unit_id || it.asset_id) { if (qty > 1) throw fail(400, 'There is only one of these.'); }
  const start = str(b.start_date, 10), end = kind === 'buy' ? start : str(b.end_date, 10) || start;
  if (!DAY.test(start) || !DAY.test(end)) throw fail(400, 'Pick the dates.');
  // One that went out before the company was on Ops can be typed in while it is still out.
  if (start < today && !(source === 'office' && b.already_out === true && kind === 'rent' && end >= today)) throw fail(400, 'The start date has passed.');
  if (end < start) throw fail(400, 'The return date is before the start date.');
  if (daysInclusive(start, end) > 1830) throw fail(400, 'A rental can be at most five years. Call for longer.');
  if (start > addDaysTo(today, 365)) throw fail(400, 'Bookings open up to a year ahead.');
  const name = str(b.contact_name, 80), phone = str(b.contact_phone, 30), email = str(b.contact_email, 120).toLowerCase();
  if (source === 'booking_page') {
    if (!name) throw fail(400, 'Type your name.');
    if (!phone && !email) throw fail(400, 'Leave a phone number or an email so they can confirm with you.');
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw fail(400, 'That email does not look right.');
  }
  const handoff = b.handoff === 'delivery' ? 'delivery' : 'pickup';
  const place = words(b.place);
  if (handoff === 'delivery' && !place) throw fail(400, 'Say where to deliver it (site, LSD or address).');
  const est = estimate(it, kind, qty, start, end);
  const id = nid('rn'), number = await nextNumber(db), at = nowIso();
  await db.prepare(`INSERT INTO rentals (id,number,rental_item_id,kind,qty,customer_id,contact_name,contact_company,contact_phone,contact_email,start_date,end_date,handoff,place,message,estimate,price_note,status,source,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(id, number, it.id, kind, qty, b.customer_id || null, name, str(b.contact_company, 120), phone, email, start, end, handoff, place, words(b.message), est.total, est.note, 'requested', source, at, at).run();
  const who = str(b.contact_company, 120) || name || 'a customer';
  await logEvent(db, { kind: 'rental', actor, title: `${number}: ${who} asked to ${kind === 'buy' ? `buy ${qty > 1 ? `${qty} × ` : ''}${it.name}` : `rent ${qty > 1 ? `${qty} × ` : ''}${it.name}`}`, body: `${kind === 'buy' ? start : `${start} to ${end}`} · ${handoff}${place ? ` to ${place}` : ''}${source === 'booking_page' ? ' · from the booking page' : ''}\nWaiting for a person to confirm.`, links: [['unit', it.unit_id], ['customer', b.customer_id ?? null]] });
  return { id, number, item: it, kind, qty, start, end, estimate: est };
}

// ---------------- staff: /api/ops/rentals ----------------
export const rentals = new Hono<Ctx>();

rentals.get('/', async c => {
  const t = need(c, 'rentals');
  const today = localToday(t.company.timezone);
  const guest = isGuest(c.get('user'));
  const [items, rows, customers, co] = await Promise.all([
    t.db.prepare(`${ITEM_SQL} ORDER BY ri.active DESC, ri.category, ri.name`).all<any>().then(r => r.results),
    t.db.prepare(`${RENTAL_SQL} WHERE r.status IN ('requested','confirmed','out') OR r.updated_at >= ? ORDER BY CASE r.status WHEN 'requested' THEN 0 WHEN 'out' THEN 1 WHEN 'confirmed' THEN 2 ELSE 3 END, r.end_date, r.number`).bind(addDaysTo(today, -45) + 'T00:00').all<any>().then(r => r.results),
    can(t.role, 'rentals.confirm') ? t.db.prepare('SELECT id, name FROM customers ORDER BY name').all<any>().then(r => r.results) : Promise.resolve([]),
    c.env.DB.prepare('SELECT slug FROM companies WHERE id=?').bind(t.company.id).first<any>(),
  ]);
  const outNow = new Map<string, number>();
  for (const r of rows) if (r.kind === 'rent' && (r.status === 'out' || (r.status === 'confirmed' && r.start_date <= today && r.end_date >= today))) outNow.set(r.rental_item_id, (outNow.get(r.rental_item_id) ?? 0) + Number(r.qty || 1));
  const money = !isCrew(t.role);
  const shownItems = await Promise.all(items.map(async it => {
    const a = it.active && it.rent ? await availability(t.db, t.settings, it, 'rent', 1, today, today, { today }) : null;
    const base = { id: it.id, kind: it.kind, name: it.name, category: it.category, unit_id: it.unit_id, unit_no: it.unit_no, unit_status: it.unit_status, asset_id: it.asset_id, asset_code: it.asset_code, item_id: it.item_id, item_sku: it.item_sku, qty: it.qty, rent: !!it.rent, sell: !!it.sell, listed: !!it.listed, active: !!it.active, out: outNow.get(it.id) ?? 0, today: a ? { ok: a.ok, reasons: a.reasons } : null };
    return money ? { ...base, description: it.description, notes: it.notes, price_day: it.price_day, price_week: it.price_week, price_month: it.price_month, price_once: it.price_once, sale_price: it.sale_price } : base;
  }));
  const nFiles = new Map<string, number>((await t.db.prepare(`SELECT owner_id, COUNT(*) n FROM attachments WHERE owner='rental' GROUP BY owner_id`).all<any>()).results.map(r => [r.owner_id, Number(r.n)]));
  const shaped = rows.map(r => ({ ...shape(r, t, guest, today), files: nFiles.get(r.id) ?? 0 }));
  const page = { slug: co?.slug ?? '', on: !!t.settings.booking, url: co?.slug ? bookingUrl(c.env, co.slug) : '', hostname: co?.slug ? `${co.slug}.${BOOK_HOST}` : '' };
  return c.json({
    today, guest, items: shownItems, rentals: shaped, customers, page,
    counts: { waiting: shaped.filter(r => r.status === 'requested').length, out: shaped.filter(r => r.status === 'out').length, dueToday: shaped.filter(r => r.due_today).length, overdue: shaped.filter(r => r.overdue).length },
  });
});

/** The names of what the company rents out, so Ask knows a name like "Brenda" may be an item and not a person, and where its booking page is. */
rentals.get('/names', async c => {
  const t = need(c, 'rentals');
  const co = await c.env.DB.prepare('SELECT slug FROM companies WHERE id=?').bind(t.company.id).first<any>();
  return c.json({ names: (await t.db.prepare('SELECT name FROM rental_items WHERE active=1 AND rent=1 ORDER BY name').all<{ name: string }>()).results.map(r => r.name), page: { on: !!t.settings.booking, url: co?.slug ? bookingUrl(c.env, co.slug) : '' } });
});

/** Who has what between two dates (one day when `to` is left out), and what is free on every one of those days. `customer` narrows it to one. */
rentals.get('/dates', async c => {
  const t = need(c, 'rentals'), today = localToday(t.company.timezone), guest = isGuest(c.get('user'));
  const from = c.req.query('from') || today, to = c.req.query('to') || from, customer = c.req.query('customer') ?? '';
  if (!DAY.test(from) || !DAY.test(to)) throw fail(400, 'Give the dates as YYYY-MM-DD.');
  if (to < from) throw fail(400, 'The dates are the wrong way round.');
  if (daysInclusive(from, to) > 400) throw fail(400, 'Pick a shorter range.');
  // An item still out covers every day from when it left until it is back; one that came back stops on the day it did.
  const rows = (await t.db.prepare(`${RENTAL_SQL} WHERE r.start_date<=? AND (r.status='out' OR (r.status IN ('requested','confirmed') AND r.end_date>=?) OR (r.status='returned' AND COALESCE(SUBSTR(r.returned_at,1,10), r.end_date)>=?))${customer ? ' AND r.customer_id=?' : ''} ORDER BY r.start_date, r.number`)
    .bind(to, from, from, ...(customer ? [customer] : [])).all<any>()).results.map(r => shape(r, t, guest, today));
  const items = c.req.query('items') === '0' || customer || to < today ? [] : await Promise.all((await t.db.prepare('SELECT * FROM rental_items WHERE active=1 AND rent=1 ORDER BY category, name').all<any>()).results.map(async it => {
    const a = await availability(t.db, t.settings, it, 'rent', 1, from, to, { today });
    return { id: it.id, name: it.name, category: it.category, qty: it.qty, free: a.ok ? a.free : 0, why: a.reasons.join(' ') || undefined };
  }));
  return c.json({ from, to, today, rentals: rows, items });
});

/** Out, due back and overdue: what the crew and the yard need to know, without prices or contacts. */
rentals.get('/due', async c => {
  const t = need(c, 'rentals');
  const today = localToday(t.company.timezone);
  const guest = isGuest(c.get('user'));
  return c.json({ today, rentals: (await dueBack(t.db, today, 14)).map(r => shape(r, t, guest, today)) });
});

/** Fleet units, labelled equipment and stock items that can be listed for rent or sale. */
rentals.get('/options', async c => {
  const t = need(c, 'rentals.write');
  const [units, assets, items, listed] = await Promise.all([
    t.db.prepare(`SELECT u.id, u.unit_no, u.type, u.status, u.make, u.model, u.capacity, ut.label type_label FROM units u LEFT JOIN unit_types ut ON ut.code=u.type WHERE u.status<>'retired' ORDER BY u.unit_no`).all<any>().then(r => r.results),
    t.db.prepare(`SELECT id, code, kind, name, status FROM assets WHERE kind IN ('trailer','tool') AND status<>'retired' ORDER BY name`).all<any>().then(r => r.results),
    t.db.prepare(`SELECT i.id, i.sku, i.name, i.uom, COALESCE((SELECT SUM(qty) FROM stock s WHERE s.item_id=i.id),0) on_hand FROM items i ORDER BY i.name`).all<any>().then(r => r.results),
    t.db.prepare('SELECT unit_id, asset_id, item_id FROM rental_items WHERE active=1').all<any>().then(r => r.results),
  ]);
  const has = (k: 'unit_id' | 'asset_id' | 'item_id', id: string) => listed.some(l => l[k] === id);
  return c.json({ units: units.map(u => ({ ...u, listed: has('unit_id', u.id) })), assets: assets.map(a => ({ ...a, listed: has('asset_id', a.id) })), items: items.map(i => ({ ...i, listed: has('item_id', i.id) })) });
});

function itemFields(b: any, cur: any = {}) {
  const pick = <K extends string>(k: K, f: (v: unknown) => unknown) => (k in b ? f(b[k]) : cur[k]);
  const out = {
    name: pick('name', v => str(v, 120)), category: pick('category', v => str(v, 40)), description: pick('description', v => str(v, 1000)), notes: pick('notes', v => str(v, 1000)),
    qty: pick('qty', v => Math.max(1, Math.min(9999, Math.floor(Number(v) || 1)))),
    rent: pick('rent', v => (v ? 1 : 0)), sell: pick('sell', v => (v ? 1 : 0)), listed: pick('listed', v => (v ? 1 : 0)), active: pick('active', v => (v ? 1 : 0)),
    price_day: pick('price_day', price), price_week: pick('price_week', price), price_month: pick('price_month', price), price_once: pick('price_once', price), sale_price: pick('sale_price', price),
  };
  if (!out.name) throw fail(400, 'Give it a name.');
  return out;
}

rentals.post('/items', async c => {
  const t = need(c, 'rentals.write');
  const b = await c.req.json<any>();
  let kind = RENTAL_KINDS.includes(b.kind) ? b.kind : 'equipment';
  let unit_id: string | null = null, asset_id: string | null = null, item_id: string | null = null, name = str(b.name, 120), category = str(b.category, 40);
  if (b.unit_id) {
    const u = await t.db.prepare(`SELECT u.*, ut.label FROM units u LEFT JOIN unit_types ut ON ut.code=u.type WHERE u.id=?`).bind(str(b.unit_id, 60)).first<any>();
    if (!u) throw fail(404, 'No such unit.');
    kind = 'unit'; unit_id = u.id; name ||= unitLabel(u); category ||= /tank/i.test(u.type) ? 'Tanks' : /trailer|light/i.test(u.type) ? 'Trailers' : 'Trucks';
  } else if (b.asset_id) {
    const a = await t.db.prepare('SELECT * FROM assets WHERE id=?').bind(str(b.asset_id, 60)).first<any>();
    if (!a) throw fail(404, 'No such equipment.');
    kind = 'equipment'; asset_id = a.id; name ||= a.name; category ||= a.kind === 'trailer' ? 'Trailers' : 'Tools';
  } else if (b.item_id) {
    const i = await t.db.prepare('SELECT * FROM items WHERE id=?').bind(str(b.item_id, 60)).first<any>();
    if (!i) throw fail(404, 'No such stock item.');
    kind = 'item'; item_id = i.id; name ||= i.name; category ||= 'Supplies';
  }
  if ((unit_id || asset_id) && await t.db.prepare('SELECT 1 AS ok FROM rental_items WHERE active=1 AND (unit_id=? OR asset_id=?)').bind(unit_id ?? '-', asset_id ?? '-').first<any>()) throw fail(400, 'That one is already listed.');
  const f = itemFields({ ...b, name, category }, { rent: 1, sell: 0, listed: 1, active: 1, qty: 1, description: '', notes: '' });
  if (unit_id || asset_id) f.qty = 1;
  const id = nid('ri'), at = nowIso();
  await t.db.prepare(`INSERT INTO rental_items (id,kind,unit_id,asset_id,item_id,name,category,description,qty,rent,price_day,price_week,price_month,price_once,sell,sale_price,listed,active,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(id, kind, unit_id, asset_id, item_id, f.name, f.category, f.description, f.qty, f.rent, f.price_day, f.price_week, f.price_month, f.price_once, f.sell, f.sale_price, f.listed, f.active, f.notes, at, at).run();
  return c.json({ id });
});

rentals.patch('/items/:id', async c => {
  const t = need(c, 'rentals.write');
  const cur = await t.db.prepare('SELECT * FROM rental_items WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!cur) throw fail(404, 'No such item.');
  const f = itemFields(await c.req.json<any>(), cur);
  if (cur.unit_id || cur.asset_id) f.qty = 1;
  await keepVersion(t.db, 'rental_items', c.req.param('id'), 'edit', t.actor);
  await t.db.prepare(`UPDATE rental_items SET name=?,category=?,description=?,qty=?,rent=?,price_day=?,price_week=?,price_month=?,price_once=?,sell=?,sale_price=?,listed=?,active=?,notes=?,updated_at=? WHERE id=?`)
    .bind(f.name, f.category, f.description, f.qty, f.rent, f.price_day, f.price_week, f.price_month, f.price_once, f.sell, f.sale_price, f.listed, f.active, f.notes, nowIso(), cur.id).run();
  return c.json({ ok: true });
});

/** Is it free on these dates, and what would it cost? (The office checks before confirming or while on the phone.) */
rentals.get('/items/:id/check', async c => {
  const t = need(c, 'rentals');
  const it = await t.db.prepare('SELECT * FROM rental_items WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!it) throw fail(404, 'No such item.');
  const kind = c.req.query('kind') === 'buy' ? 'buy' : 'rent', start = c.req.query('start') ?? '', end = c.req.query('end') || start, qty = Math.max(1, Number(c.req.query('qty') || 1));
  if (!DAY.test(start) || !DAY.test(end)) throw fail(400, 'Pick the dates.');
  const a = await availability(t.db, t.settings, it, kind, qty, start, end, { today: localToday(t.company.timezone) });
  return c.json({ ok: a.ok, free: a.free, reasons: a.reasons, estimate: isCrew(t.role) ? null : estimate(it, kind, qty, start, end) });
});

/** The office types in a request taken on the phone. It still waits for a person to confirm it. */
rentals.post('/', async c => {
  const t = need(c, 'rentals.confirm');
  const b = await c.req.json<RequestIn>();
  if (b.customer_id && !(await t.db.prepare('SELECT 1 AS ok FROM customers WHERE id=?').bind(b.customer_id).first<any>())) throw fail(400, 'No such customer.');
  if (!b.customer_id && !str(b.contact_name) && !str(b.contact_company)) throw fail(400, 'Pick the customer or type who it is for.');
  const r = await createRequest(t.db, t.settings, localToday(t.company.timezone), b, 'office', t.actor);
  return c.json({ id: r.id, number: r.number });
});

async function loadRental(t: Tenant, id: string) {
  const r = await t.db.prepare(`${RENTAL_SQL} WHERE r.id=?`).bind(id).first<any>();
  if (!r) throw fail(404, 'No such rental.');
  const it = await t.db.prepare('SELECT * FROM rental_items WHERE id=?').bind(r.rental_item_id).first<any>();
  return { r, it };
}
const touch = (t: Tenant, sql: string, ...v: unknown[]) => t.db.prepare(sql).bind(...v).run();

/** A person confirms the request: only now is anything promised. A fleet unit is held on the board for the dates. */
rentals.post('/:id/confirm', async c => {
  const t = need(c, 'rentals.confirm');
  const { r, it } = await loadRental(t, c.req.param('id'));
  if (r.status !== 'requested') throw fail(400, `${r.number} is already ${RENTAL_STATUS[r.status]?.toLowerCase() ?? r.status}.`);
  const b = await c.req.json<{ customer_id?: string | null; already_out?: boolean }>().catch(() => ({} as { customer_id?: string | null; already_out?: boolean }));
  const customerId = b.customer_id === undefined ? r.customer_id : (b.customer_id || null);
  if (customerId && !(await t.db.prepare('SELECT 1 AS ok FROM customers WHERE id=?').bind(customerId).first<any>())) throw fail(400, 'No such customer.');
  const today = localToday(t.company.timezone);
  if (r.start_date < today && !(b.already_out === true && r.kind === 'rent' && r.end_date >= today)) throw fail(400, `${r.number} started ${r.start_date}. Change the dates with the customer, or decline it.`);
  const a = await availability(t.db, t.settings, it, r.kind, r.qty, r.start_date, r.end_date, { rentalId: r.id, today });
  if (!a.ok) return c.json({ error: `Can't confirm ${r.number}: ${a.reasons.join(' ')}`, reasons: a.reasons }, 409);
  const at = nowIso(); let bookingId: string | null = null;
  if (it.unit_id && r.kind === 'rent') {
    bookingId = nid('bk');
    const w = unitWindow(t.settings, r.start_date, r.end_date);
    await t.db.prepare('INSERT INTO bookings (id,unit_id,job_id,kind,start_at,end_at,note,created_by,sample,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(bookingId, it.unit_id, null, 'rental', w.start_at, w.end_at, `${r.number} · ${r.customer || r.contact_company || r.contact_name}`.slice(0, 300), t.actor, r.sample ? 1 : 0, at).run();
  }
  await touch(t, `UPDATE rentals SET status='confirmed', customer_id=?, booking_id=?, confirmed_by=?, confirmed_at=?, updated_at=? WHERE id=?`, customerId, bookingId, t.actor, at, at, r.id);
  await logEvent(t.db, { kind: 'rental', actor: t.actor, title: `${r.number} confirmed: ${it.name} for ${r.customer || r.contact_company || r.contact_name}`, body: `${r.kind === 'buy' ? r.start_date : `${r.start_date} to ${r.end_date}`}${r.estimate != null ? ` · estimate ${cad(r.estimate)} (${r.price_note})` : ''}`, links: [['unit', it.unit_id], ['customer', customerId]] });
  return c.json({ ok: true, booking_id: bookingId });
});

rentals.post('/:id/decline', async c => {
  const t = need(c, 'rentals.confirm');
  const { r } = await loadRental(t, c.req.param('id'));
  if (r.status !== 'requested') throw fail(400, `${r.number} is ${RENTAL_STATUS[r.status]?.toLowerCase() ?? r.status}.`);
  const b = await c.req.json<{ reason?: string }>().catch(() => ({} as { reason?: string }));
  const reason = words(b.reason) || 'No reason given';
  await touch(t, `UPDATE rentals SET status='declined', decline_reason=?, updated_at=? WHERE id=?`, reason, nowIso(), r.id);
  await logEvent(t.db, { kind: 'rental', actor: t.actor, title: `${r.number} declined: ${r.item} for ${r.customer || r.contact_company || r.contact_name}`, body: reason, links: [['unit', r.unit_id], ['customer', r.customer_id]] });
  return c.json({ ok: true });
});

/** Handed over: out on rent, or a sale picked up / delivered (stock goes down). */
rentals.post('/:id/out', async c => {
  const t = need(c, 'rentals.confirm');
  const { r, it } = await loadRental(t, c.req.param('id'));
  if (r.status !== 'confirmed') throw fail(400, `${r.number} has to be confirmed first.`);
  const at = nowIso();
  if (r.kind === 'buy') {
    if (it.item_id) {
      const place = await t.db.prepare('SELECT id, place_id, qty FROM stock WHERE item_id=? ORDER BY qty DESC LIMIT 1').bind(it.item_id).first<any>();
      if (place) await t.db.batch([
        t.db.prepare('UPDATE stock SET qty=? WHERE id=?').bind(Math.max(0, Number(place.qty) - r.qty), place.id),
        t.db.prepare('INSERT INTO stock_moves (id,item_id,from_place,to_place,qty,kind,actor,note,at,sample) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(nid('sm'), it.item_id, place.place_id, null, r.qty, 'sold', t.actor, `${r.number} · ${r.customer || r.contact_company || r.contact_name}`, at, r.sample ? 1 : 0),
      ]);
    }
    await touch(t, `UPDATE rentals SET status='sold', out_at=?, out_by=?, updated_at=? WHERE id=?`, at, t.actor, at, r.id);
  } else {
    await touch(t, `UPDATE rentals SET status='out', out_at=?, out_by=?, updated_at=? WHERE id=?`, at, t.actor, at, r.id);
    if (it.asset_id) await touch(t, `UPDATE assets SET status='out', out_at=?, notes=?, updated_at=? WHERE id=? AND status='in'`, at, `On rent: ${r.number}`, at, it.asset_id);
  }
  await logEvent(t.db, { kind: 'rental', actor: t.actor, title: r.kind === 'buy' ? `${r.number}: ${it.name} handed over to ${r.customer || r.contact_company || r.contact_name}` : `${r.number}: ${it.name} out to ${r.customer || r.contact_company || r.contact_name}, due back ${r.end_date}`, links: [['unit', it.unit_id], ['customer', r.customer_id]] });
  return c.json({ ok: true });
});

/** Back in the yard. An early return frees the unit on the board from now on. */
rentals.post('/:id/return', async c => {
  const t = need(c, 'rentals.confirm');
  const { r, it } = await loadRental(t, c.req.param('id'));
  if (r.kind !== 'rent' || !HOLDS.includes(r.status)) throw fail(400, `${r.number} is not out.`);
  const b = await c.req.json<{ note?: string }>().catch(() => ({} as { note?: string }));
  const note = words(b.note), at = nowIso();
  if (r.booking_id) {
    const nowLocal = new Intl.DateTimeFormat('sv-SE', { timeZone: t.company.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).replace(' ', 'T');
    const bk = await t.db.prepare('SELECT start_at, end_at FROM bookings WHERE id=?').bind(r.booking_id).first<any>();
    if (bk && nowLocal < bk.end_at) {
      if (nowLocal <= bk.start_at) await touch(t, 'DELETE FROM bookings WHERE id=?', r.booking_id);
      else await touch(t, 'UPDATE bookings SET end_at=? WHERE id=?', nowLocal, r.booking_id);
    }
  }
  if (it.asset_id) await touch(t, `UPDATE assets SET status='in', out_at='', notes='', updated_at=? WHERE id=? AND status='out' AND notes=?`, at, it.asset_id, `On rent: ${r.number}`);
  await touch(t, `UPDATE rentals SET status='returned', returned_at=?, returned_by=?, return_note=?, updated_at=? WHERE id=?`, at, t.actor, note, at, r.id);
  const late = r.end_date < localToday(t.company.timezone);
  await logEvent(t.db, { kind: 'rental', actor: t.actor, title: `${r.number}: ${it.name} back from ${r.customer || r.contact_company || r.contact_name}${late ? ` (due ${r.end_date})` : ''}`, body: note, links: [['unit', it.unit_id], ['customer', r.customer_id]] });
  return c.json({ ok: true });
});

/** Cancel a confirmed rental before it goes out (the customer called it off). The board hold is removed. */
rentals.post('/:id/cancel', async c => {
  const t = need(c, 'rentals.confirm');
  const { r } = await loadRental(t, c.req.param('id'));
  if (!['requested', 'confirmed'].includes(r.status)) throw fail(400, `${r.number} is ${RENTAL_STATUS[r.status]?.toLowerCase() ?? r.status}.`);
  const b = await c.req.json<{ reason?: string }>().catch(() => ({} as { reason?: string }));
  if (r.booking_id) await touch(t, 'DELETE FROM bookings WHERE id=?', r.booking_id);
  await touch(t, `UPDATE rentals SET status='cancelled', booking_id=NULL, decline_reason=?, updated_at=? WHERE id=?`, words(b.reason), nowIso(), r.id);
  await logEvent(t.db, { kind: 'rental', actor: t.actor, title: `${r.number} cancelled: ${r.item} for ${r.customer || r.contact_company || r.contact_name}`, body: words(b.reason), links: [['unit', r.unit_id], ['customer', r.customer_id]] });
  return c.json({ ok: true });
});

/** The booking page: its address and whether it is on. Owners only. */
rentals.get('/page', async c => {
  const t = need(c, 'admin');
  const co = await c.env.DB.prepare('SELECT slug FROM companies WHERE id=?').bind(t.company.id).first<any>();
  return c.json({ slug: co?.slug ?? '', on: !!t.settings.booking, url: co?.slug ? bookingUrl(c.env, co.slug) : '', hostname: co?.slug ? `${co.slug}.${BOOK_HOST}` : '' });
});
rentals.put('/page', async c => {
  const t = need(c, 'admin');
  const b = await c.req.json<{ slug?: string; on?: boolean }>();
  const co = await c.env.DB.prepare('SELECT slug, settings FROM companies WHERE id=?').bind(t.company.id).first<any>();
  let slug = co?.slug ?? '';
  if (typeof b.slug === 'string' && b.slug !== slug) {
    const want = slugify(b.slug);
    if (!SLUG.test(want)) throw fail(400, 'Use letters, numbers and dashes.');
    if (RESERVED.has(want)) throw fail(400, `"${want}" is reserved. Pick another.`);
    if (await c.env.DB.prepare('SELECT 1 AS ok FROM companies WHERE slug=? AND id<>?').bind(want, t.company.id).first<any>()) throw fail(400, `"${want}" is taken. Pick another.`);
    await c.env.DB.prepare('UPDATE companies SET slug=? WHERE id=?').bind(want, t.company.id).run();
    slug = want;
    await attachBookingDomain(c.env, slug);
  }
  if (typeof b.on === 'boolean') {
    let s: any = {}; try { s = JSON.parse(co?.settings || '{}'); } catch { /* keep */ }
    await c.env.DB.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify({ ...s, booking: b.on }), t.company.id).run();
  }
  return c.json({ slug, on: typeof b.on === 'boolean' ? b.on : !!t.settings.booking, url: bookingUrl(c.env, slug), hostname: `${slug}.${BOOK_HOST}` });
});

// ---------------- customer portal: their own rentals ----------------
export const portalRentals = new Hono<Ctx>();
portalRentals.get('/', async c => {
  const t = need(c, 'portal');
  const today = localToday(t.company.timezone);
  const rows = (await t.db.prepare(`${RENTAL_SQL} WHERE r.customer_id=? AND r.status IN ('requested','confirmed','out','returned','sold') ORDER BY r.start_date DESC LIMIT 50`).bind(t.customerId).all<any>()).results;
  return c.json({ rentals: rows.map(r => ({ number: r.number, item: r.item, kind: r.kind, qty: r.qty, start_date: r.start_date, end_date: r.end_date, status: r.status, status_label: RENTAL_STATUS[r.status], handoff: r.handoff, place: r.place, estimate: r.estimate, price_note: r.price_note, overdue: r.status === 'out' && r.end_date < today })) });
});

// ---------------- public booking page: /api/book/<slug> ----------------
export const bookLink = new Hono<{ Bindings: Env }>();
bookLink.onError((e, c) => c.json({ error: e.message }, ((e as any).status ?? 400) as any));

async function bySlug(env: Env, slug: string) {
  const co = SLUG.test(slug) ? await env.DB.prepare('SELECT id, name, timezone, db_binding, settings FROM companies WHERE slug=?').bind(slug).first<any>() : null;
  let settings: CompanySettings = DEFAULT_SETTINGS;
  try { settings = { ...DEFAULT_SETTINGS, ...JSON.parse(co?.settings || '{}') }; } catch { /* defaults */ }
  const db = co ? companyDb(env, co.db_binding) : undefined;
  if (!co || !db || !settings.booking || isClosed(co.settings)) throw fail(404, 'There is no booking page at this address.');
  return { co, db, settings };
}

bookLink.get('/:slug', async c => {
  const { co, db, settings } = await bySlug(c.env, c.req.param('slug'));
  const today = localToday(co.timezone);
  let start = c.req.query('start') ?? '', end = c.req.query('end') ?? '';
  if (!DAY.test(start) || start < today) start = today;
  if (!DAY.test(end) || end < start) end = start;
  if (daysInclusive(start, end) > 366) end = addDaysTo(start, 365);
  const items = (await db.prepare(`${ITEM_SQL} WHERE ri.active=1 AND ri.listed=1 AND (ri.rent=1 OR ri.sell=1) ORDER BY ri.category, ri.name`).all<any>()).results;
  const out = await Promise.all(items.map(async it => {
    const rent = it.rent ? await availability(db, settings, it, 'rent', 1, start, end, { today }) : null;
    const buy = it.sell ? await availability(db, settings, it, 'buy', 1, start, start, { today }) : null;
    return { id: it.id, name: it.name, category: it.category || 'Other', description: it.description, rent: !!it.rent, sell: !!it.sell, multiple: !it.unit_id && !it.asset_id,
      price_day: it.price_day, price_week: it.price_week, price_month: it.price_month, price_once: it.price_once, sale_price: it.sale_price,
      available: rent ? { ok: rent.ok, word: rent.public, free: it.unit_id || it.asset_id ? undefined : rent.free } : null,
      in_stock: buy ? { ok: buy.ok, word: buy.public } : null,
      estimate: it.rent ? estimate(it, 'rent', 1, start, end) : null };
  }));
  return c.json({ company: co.name, oil: isOilfield(settings), today, start, end, items: out });
});

bookLink.post('/:slug', async c => {
  const ip = ipOf(c as any);
  if (!await hasRoom(c.env, `book:${ip}`, 8, 3600_000)) throw fail(429, 'Too many requests from this network in the last hour. Call the company instead.');
  const { co, db, settings } = await bySlug(c.env, c.req.param('slug'));
  if (!await hasRoom(c.env, `book-co:${co.id}`, 120, 3600_000)) throw fail(429, 'This booking page is busy. Try again in a few minutes, or call.');
  const b = await c.req.json<RequestIn & { website?: string }>();
  if (str(b.website)) return c.json({ ok: true, number: 'R-0000' });   // filled in by a bot: accept quietly, keep nothing
  const r = await createRequest(db, settings, localToday(co.timezone), { ...b, customer_id: null }, 'booking_page', 'Booking page');
  const a = await availability(db, settings, r.item, r.kind as 'rent' | 'buy', r.qty, r.start, r.end, { today: localToday(co.timezone) });
  await notifyStaff(c.env, co.id, `Booking request ${r.number}`, `${str(b.contact_company, 120) || str(b.contact_name, 80)}: ${r.item.name}, ${r.kind === 'buy' ? r.start : `${r.start} to ${r.end}`}`, '/rentals');
  return c.json({ ok: true, number: r.number, estimate: r.estimate, available: a.ok, company: co.name });
});

// ---------------- sample data (the made-up Northbound company, or a company trying sample data) ----------------
export async function seedSampleRentals(t: Tenant, env: Env) {
  const db = t.db;
  if (await db.prepare('SELECT 1 AS ok FROM rental_items WHERE sample=1 LIMIT 1').first<any>()) return { skipped: true };
  const today = localToday(t.company.timezone), at = nowIso(), d = (n: number) => addDaysTo(today, n);
  const units = (await db.prepare(`SELECT u.id, u.unit_no, u.type, u.status, u.capacity, ut.label FROM units u LEFT JOIN unit_types ut ON ut.code=u.type WHERE u.status<>'retired'`).all<any>()).results;
  const assets = (await db.prepare(`SELECT id, name, kind, status FROM assets WHERE kind IN ('trailer','tool')`).all<any>()).results;
  const items = (await db.prepare('SELECT id, sku, name FROM items').all<any>()).results;
  const customers = (await db.prepare('SELECT id, name FROM customers ORDER BY name LIMIT 6').all<any>()).results;
  const st: D1PreparedStatement[] = [];
  const list: Record<string, any> = {};
  const add = (key: string, o: { kind: string; unit_id?: string; asset_id?: string; item_id?: string; name: string; category: string; description: string; qty?: number; rent?: boolean; sell?: boolean; day?: number | null; week?: number | null; month?: number | null; once?: number | null; sale?: number | null }) => {
    const id = nid('ri');
    list[key] = { id, active: 1, rent: o.rent === false ? 0 : 1, sell: o.sell ? 1 : 0, qty: o.qty ?? 1, unit_id: o.unit_id ?? null, asset_id: o.asset_id ?? null, item_id: o.item_id ?? null, name: o.name, price_day: o.day ?? null, price_week: o.week ?? null, price_month: o.month ?? null, price_once: o.once ?? null, sale_price: o.sale ?? null };
    st.push(db.prepare(`INSERT INTO rental_items (id,kind,unit_id,asset_id,item_id,name,category,description,qty,rent,price_day,price_week,price_month,price_once,sell,sale_price,listed,active,notes,sample,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,1,'',1,?,?)`)
      .bind(id, o.kind, o.unit_id ?? null, o.asset_id ?? null, o.item_id ?? null, o.name, o.category, o.description, o.qty ?? 1, o.rent === false ? 0 : 1, o.day ?? null, o.week ?? null, o.month ?? null, o.once ?? null, o.sell ? 1 : 0, o.sale ?? null, at, at));
  };
  const unitBy = (re: RegExp, n = 0) => units.filter(u => re.test(u.type)).sort((a, b) => a.unit_no.localeCompare(b.unit_no, 'en', { numeric: true }))[n];
  const lab = unitLabel;
  const svc = sampleKind(t.settings) === 'service';
  const asset = (re: RegExp) => assets.find(a => re.test(a.name));
  const item = (sku: string) => items.find(i => i.sku === sku);
  if (svc) {
    const tw = unitBy(/trailer/), pu = units.find(u => /pickup/.test(u.type) && u.status === 'active');
    if (tw) add('tw', { kind: 'unit', unit_id: tw.id, name: lab(tw), category: 'Test weights', description: 'Trailer with 10 x 500 kg certified test weights. Delivered and set by our scale crew, or towed by you with a class 5 licence.', day: 380, week: 1700, once: 250 });
    if (pu) add('pu', { kind: 'unit', unit_id: pu.id, name: lab(pu), category: 'Vehicles', description: '1/2 ton pickup with a canopy, first aid kit and fire extinguisher.', day: 140, week: 700, month: 2400 });
    const rw = asset(/RW-07/), pc = asset(/PC-3/), mm = asset(/MM-12/), rt = asset(/RT-4/), lc = asset(/LC-2/);
    if (rw) add('rw', { kind: 'equipment', asset_id: rw.id, name: rw.name, category: 'Instruments', description: 'Class F1 weight set in a fitted case, with its certificate.', day: 60, week: 260 });
    if (pc) add('pc', { kind: 'equipment', asset_id: pc.id, name: pc.name, category: 'Instruments', description: 'Handheld pressure calibrator, 0 to 300 psi, calibrated before it goes out.', day: 75, week: 320 });
    if (mm) add('mm', { kind: 'equipment', asset_id: mm.id, name: mm.name, category: 'Instruments', description: 'True RMS multimeter with leads and clamp.', day: 30, week: 120 });
    if (rt) add('rt', { kind: 'equipment', asset_id: rt.id, name: rt.name, category: 'Instruments', description: 'Reference thermometer with a PT100 probe, certificate included.', day: 45, week: 190 });
    if (lc) add('lc', { kind: 'equipment', asset_id: lc.id, name: lc.name, category: 'Instruments', description: '4-20 mA loop calibrator for transmitters and controllers.', day: 50, week: 210 });
    add('bal', { kind: 'equipment', name: 'Analytical balance, 220 g x 0.1 mg', category: 'Instruments', description: 'Lab balance on loan while yours is in for repair. Delivered, levelled and checked. Two on the shelf.', qty: 2, day: 40, week: 180, month: 520 });
    const gauge = item('GAUGE-100'), lbl = item('LBL-CAL'), buf = item('PH-BUF');
    if (gauge) add('gauge', { kind: 'item', item_id: gauge.id, name: gauge.name, category: 'Supplies', description: 'Stainless 4 inch gauge, glycerin filled, sold each with a calibration certificate.', rent: false, sell: true, qty: 1, sale: 89 });
    if (buf) add('buf', { kind: 'item', item_id: buf.id, name: buf.name, category: 'Supplies', description: 'Certified buffer set, 500 mL each.', rent: false, sell: true, qty: 1, sale: 79 });
    if (lbl) add('lbl', { kind: 'item', item_id: lbl.id, name: lbl.name, category: 'Supplies', description: 'Calibrated-by labels with due date, roll of 500.', rent: false, sell: true, qty: 1, sale: 59 });
  } else {
  const tk1 = unitBy(/tank/), tk2 = unitBy(/tank/, 1), lt = unitBy(/light/), pu = units.find(u => /pickup/.test(u.type) && u.status === 'active'), puDown = units.find(u => /pickup/.test(u.type) && DOWN_STATUS.includes(u.status));
  if (tk1) add('tk1', { kind: 'unit', unit_id: tk1.id, name: lab(tk1), category: 'Tanks', description: '400 bbl frac tank, cleaned and inspected before every rental. Delivery and pickup by our tractor.', day: 95, week: 560, month: 1900, once: 350 });
  if (tk2) add('tk2', { kind: 'unit', unit_id: tk2.id, name: lab(tk2), category: 'Tanks', description: '400 bbl frac tank, cleaned and inspected before every rental. Delivery and pickup by our tractor.', day: 95, week: 560, month: 1900, once: 350 });
  if (lt) add('lt', { kind: 'unit', unit_id: lt.id, name: lab(lt), category: 'Trailers', description: 'Diesel light tower, 4 × 1000 W, runs about 60 hours on a tank.', day: 140, week: 650, month: 2100 });
  if (pu) add('pu', { kind: 'unit', unit_id: pu.id, name: lab(pu), category: 'Trucks', description: '3/4 ton crew cab pickup, field ready: first aid kit, fire extinguisher, spill kit, flags.', day: 180, week: 900, month: 3200 });
  if (puDown) add('pud', { kind: 'unit', unit_id: puDown.id, name: lab(puDown), category: 'Trucks', description: '3/4 ton crew cab pickup, field ready.', day: 180, week: 900, month: 3200 });
  const lt9 = asset(/LT-09/), st2 = asset(/ST-02/), gm14 = asset(/GM-14/), gm15 = asset(/GM-15/), tp2 = asset(/TP-2/);
  if (lt9) add('lt9', { kind: 'equipment', asset_id: lt9.id, name: lt9.name, category: 'Trailers', description: 'Towable light tower. Pickup from the yard or delivered.', day: 120, week: 560 });
  if (st2) add('st2', { kind: 'equipment', asset_id: st2.id, name: st2.name, category: 'Trailers', description: 'Steam trailer for thawing lines and wellheads. Fuel extra at cost.', day: 450, week: 2400, once: 150 });
  if (gm14) add('gm14', { kind: 'equipment', asset_id: gm14.id, name: gm14.name, category: 'Tools', description: '4-head gas monitor (H2S, LEL, O2, CO), bump tested and calibrated before it goes out.', day: 45, week: 200 });
  if (gm15) add('gm15', { kind: 'equipment', asset_id: gm15.id, name: gm15.name, category: 'Tools', description: '4-head gas monitor (H2S, LEL, O2, CO), bump tested and calibrated before it goes out.', day: 45, week: 200 });
  if (tp2) add('tp2', { kind: 'equipment', asset_id: tp2.id, name: tp2.name, category: 'Tools', description: '3 inch trash pump with suction and discharge hose.', day: 85, week: 380 });
  add('heat', { kind: 'equipment', name: 'Indirect-fired heater, 500k BTU', category: 'Tools', description: 'Diesel indirect-fired heater with 2 × 25 ft ducts. Two in the fleet.', qty: 2, day: 220, week: 1100, month: 3600 });
  const boom = item('ABS-BOOM'), pads = item('ABS-PAD'), hose = item('HOS-2SUC');
  if (boom) add('boom', { kind: 'item', item_id: boom.id, name: boom.name, category: 'Supplies', description: 'Oil-only absorbent boom, 10 ft, sold each.', rent: false, sell: true, qty: 1, sale: 72 });
  if (pads) add('pads', { kind: 'item', item_id: pads.id, name: pads.name, category: 'Supplies', description: 'Universal absorbent pads, bale of 100.', rent: false, sell: true, qty: 1, sale: 95 });
  if (hose) add('hose', { kind: 'item', item_id: hose.id, name: hose.name, category: 'Tools', description: '2 inch suction hose with camlocks, 20 ft lengths.', qty: 4, day: 25, week: 110, sell: true, sale: 260 });
  }
  await db.batch(st);
  if (!t.settings.booking && t.settings.presentation) {
    const co = await env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first<any>();
    let s: any = {}; try { s = JSON.parse(co?.settings || '{}'); } catch { /* keep */ }
    await env.DB.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify({ ...s, booking: true }), t.company.id).run();
    t.settings.booking = true;
  }

  // Rentals: two requests from the booking page waiting on a person, one confirmed (on the board), two out (one due
  // back today, one overdue), one returned, one sale handed over.
  const keyOf = (it: any) => Object.keys(list).find(k => list[k] === it)!;
  async function freeWindow(db: D1Database, s: CompanySettings, its: any[], offsets: number[], len: number) {
    for (const off of offsets) for (const it of its) {
      const w = unitWindow(s, d(off), d(off + len));
      if (!(await checkBooking(db, s, { unit_id: it.unit_id, kind: 'rental', ...w })).some(x => x.level === 'block')) return { key: keyOf(it), offset: off };
    }
    return null;
  }
  const cust = (i: number) => customers[i % Math.max(1, customers.length)] ?? null;
  let n = 1000;
  const rows: any[] = [];
  const rent = (key: string, o: { kind?: 'rent' | 'buy'; qty?: number; start: string; end: string; status: string; source?: string; customer?: any; name: string; company: string; phone: string; email?: string; handoff?: string; place?: string; message?: string; created: number }) => {
    const it = list[key]; if (!it) return;
    const kind = o.kind ?? 'rent', est = estimate(it, kind, o.qty ?? 1, o.start, o.end);
    rows.push({ it, id: nid('rn'), number: `R-${++n}`, kind, qty: o.qty ?? 1, ...o, est, createdAt: new Date(Date.now() - o.created * 3600_000).toISOString() });
  };
  if (svc) {
    rent('tw', { start: d(2), end: d(4), status: 'requested', source: 'booking_page', name: 'Morgan Lebeau', company: 'Kettle Valley Feeds', phone: '780-555-0148', email: 'mlebeau@kettlevalley.example', handoff: 'delivery', place: '4410 50 Ave, Lacombe', message: 'Weights for our new truck scale, inspector comes Thursday. Need them there by 10 am if possible.', created: 3 });
    rent('bal', { qty: 2, start: d(1), end: d(15), status: 'requested', source: 'booking_page', name: 'Jamie Okafor', company: 'Birch Hills Seed Lab', phone: '587-555-0192', handoff: 'pickup', message: 'Two balances while ours are in for repair. We can pick up at 8.', created: 1 });
    const free = await freeWindow(db, t.settings, ['pu'].map(k => list[k]).filter(Boolean), [1, 2, 3, 5, 8, 12], 6);
    if (free) rent(free.key, { start: d(free.offset), end: d(free.offset + 6), status: 'confirmed', source: 'office', customer: cust(0), name: '', company: '', phone: '', handoff: 'pickup', created: 26 });
    rent('pc', { start: d(-4), end: d(0), status: 'out', source: 'booking_page', customer: cust(1), name: 'Riley Desjarlais', company: '', phone: '780-555-0110', handoff: 'pickup', created: 120 });
    rent('rt', { start: d(-9), end: d(-1), status: 'out', source: 'office', customer: cust(2), name: '', company: '', phone: '', handoff: 'delivery', created: 240 });
    rent('mm', { qty: 1, start: d(-12), end: d(-8), status: 'returned', source: 'booking_page', customer: cust(3), name: 'Sam Whitford', company: '', phone: '780-555-0177', handoff: 'pickup', created: 300 });
    rent('gauge', { kind: 'buy', qty: 3, start: d(-2), end: d(-2), status: 'sold', source: 'booking_page', name: 'Avery Thunderchild', company: 'Smoky River Bottling', phone: '780-555-0131', handoff: 'pickup', created: 60 });
  } else {
  rent('tk2', { start: d(2), end: d(15), status: 'requested', source: 'booking_page', name: 'Morgan Lebeau', company: 'Kettle Lake Energy', phone: '780-555-0148', email: 'mlebeau@kettlelake.example', handoff: 'delivery', place: '07-22-071-06W6', message: 'Water storage for a flowback. Need it there by 10 am if possible.', created: 3 });
  rent('heat', { qty: 2, start: d(1), end: d(5), status: 'requested', source: 'booking_page', name: 'Jamie Okafor', company: 'Birch Hills Pipeline', phone: '587-555-0192', handoff: 'pickup', message: 'Two heaters for a tie-in. We can pick up at 7.', created: 1 });
  const free = await freeWindow(db, t.settings, ['lt', 'tk1', 'pu'].map(k => list[k]).filter(Boolean), [1, 2, 3, 5, 8, 12], 6);
  if (free) rent(free.key, { start: d(free.offset), end: d(free.offset + 6), status: 'confirmed', source: 'office', customer: cust(0), name: '', company: '', phone: '', handoff: 'delivery', place: 'North battery, 14-09-068-08W6', created: 26 });
  rent('gm15', { start: d(-4), end: d(0), status: 'out', source: 'booking_page', customer: cust(1), name: 'Riley Desjarlais', company: '', phone: '780-555-0110', handoff: 'pickup', created: 120 });
  rent('gm14', { start: d(-9), end: d(-1), status: 'out', source: 'office', customer: cust(2), name: '', company: '', phone: '', handoff: 'delivery', place: 'Pad 4, 02-31-070-05W6', created: 240 });
  rent('hose', { qty: 2, start: d(-12), end: d(-8), status: 'returned', source: 'booking_page', customer: cust(3), name: 'Sam Whitford', company: '', phone: '780-555-0177', handoff: 'pickup', created: 300 });
  rent('boom', { kind: 'buy', qty: 3, start: d(-2), end: d(-2), status: 'sold', source: 'booking_page', name: 'Avery Thunderchild', company: 'Smoky River Contracting', phone: '780-555-0131', handoff: 'pickup', created: 60 });
  }
  const ins: D1PreparedStatement[] = [];
  for (const r of rows) {
    let bookingId: string | null = null;
    if (r.it.unit_id && ['confirmed', 'out'].includes(r.status)) {
      const w = unitWindow(t.settings, r.start, r.end);
      const blocks = (await checkBooking(db, t.settings, { unit_id: r.it.unit_id, kind: 'rental', ...w })).filter(x => x.level === 'block');
      if (blocks.length) { r.status = 'requested'; }   // the sample board already uses it: leave it waiting instead of double-booking
      else { bookingId = nid('bk'); ins.push(db.prepare('INSERT INTO bookings (id,unit_id,job_id,kind,start_at,end_at,note,created_by,sample,created_at) VALUES (?,?,?,?,?,?,?,?,1,?)').bind(bookingId, r.it.unit_id, null, 'rental', w.start_at, w.end_at, `${r.number} · ${r.customer?.name || r.company || r.name}`, 'Office', at)); }
    }
    const confirmed = ['confirmed', 'out', 'returned', 'sold'].includes(r.status);
    ins.push(db.prepare(`INSERT INTO rentals (id,number,rental_item_id,kind,qty,customer_id,contact_name,contact_company,contact_phone,contact_email,start_date,end_date,handoff,place,message,estimate,price_note,status,source,booking_id,confirmed_by,confirmed_at,out_at,out_by,returned_at,returned_by,sample,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`)
      .bind(r.id, r.number, r.it.id, r.kind, r.qty, r.customer?.id ?? null, r.name, r.company, r.phone, r.email ?? '', r.start, r.end, r.handoff ?? 'pickup', r.place ?? '', r.message ?? '', r.est.total, r.est.note, r.status, r.source ?? 'office', bookingId,
        confirmed ? 'Office' : '', confirmed ? r.createdAt : null, ['out', 'returned', 'sold'].includes(r.status) ? r.start + 'T14:00:00.000Z' : null, ['out', 'returned', 'sold'].includes(r.status) ? 'Yard' : '', r.status === 'returned' ? r.end + 'T22:00:00.000Z' : null, r.status === 'returned' ? 'Yard' : '', r.createdAt, r.createdAt));
    if (r.status === 'out' && r.it.asset_id) ins.push(db.prepare(`UPDATE assets SET status='out', out_at=?, notes=?, holder_person_id=NULL, job_id=NULL, updated_at=? WHERE id=?`).bind(r.start + 'T14:00:00.000Z', `On rent: ${r.number}`, at, r.it.asset_id));
  }
  if (ins.length) await db.batch(ins);
  return { items: Object.keys(list).length, rentals: rows.length };
}

export async function clearSampleRentals(db: D1Database) {
  await db.prepare(`DELETE FROM bookings WHERE kind='rental' AND sample=1`).run().catch(() => {});
  await db.prepare('DELETE FROM rentals WHERE sample=1').run().catch(() => {});
  await db.prepare('DELETE FROM rental_items WHERE sample=1').run().catch(() => {});
}
