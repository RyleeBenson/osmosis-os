// Client-side types and helpers for the operations module (fleet, people, customers, jobs, board).
import { HOME, isCode, moneyFrom } from '../../worker/src/ops/currency';
import { createContext, useContext } from 'react';
import type { MenuPrefs } from '../../worker/src/ops/screens';

export interface UnitType { code: string; label: string; licence_class: number; air_brake: number; tickets: string; crew_size: number; powered: number; sort: number }
export interface Yard { id: string; name: string; address?: string; lat: number | null; lon: number | null; sample: number }
export interface Meta {
  viewing: string | null; personId: string | null; customerId: string | null;
  /** Whose AI answers (company-ai.ts). free: a free account and its limits. */
  ai?: { mode: 'ours' | 'own' | 'local' | 'none'; problem: string; free?: { people: number; mb: number } };
  company: { id: string; name: string; timezone: string; country?: string; dial?: string }; currency?: string; role: string; permissions: string[]; builder?: boolean; plan?: { kind: 'trial' | 'due' | 'locked'; days: number } | null; invites?: { id: string; name: string; role: string; invited_by: string }[];
  settings: { dayStart: number; dayEnd: number; warnHours: number; maxHours: number; expiryWarnDays: number; autoSheets: boolean; presentation?: boolean; industry?: string; details?: Record<string, string>; areasOff?: string[]; menu?: MenuPrefs; setupHidden?: boolean; hasLogo?: boolean; [k: string]: any };
  /** The tax they charge now. rate null: no one has said (web/src/tax.tsx asks). */
  tax: CompanyTax;
  today: string; workspaces?: { id: string; name: string; role: string }[]; yards: Yard[]; types: UnitType[]; sample: boolean; counts: { units: number; people: number; customers: number; jobs: number };
}
import { isGst5, NOT_SAID, taxWords, type CompanyTax } from '../../worker/src/ops/tax';
/** The company's tax and our words about it, set when its settings load. A saved document brings its own instead (its `tax`). */
let TAX: CompanyTax = NOT_SAID;
export const setTax = (t: CompanyTax | undefined) => { TAX = t ?? NOT_SAID; };
export const coTax = () => TAX;
/** Where the company is (worker/src/country.ts, from its time zone): how an address, a phone number and our prices are put to it. */
export let PLACE = { country: 'CA', dial: '1' };
export const setPlace = (c: { country?: string; dial?: string }) => { PLACE = { country: c.country ?? 'CA', dial: c.dial ?? '1' }; };
export const inCanada = () => PLACE.country === 'CA';
export const addressHint = () => PLACE.country === 'CA' ? 'Street, town, province, postal code' : PLACE.country === 'US' ? 'Street, city, state, ZIP code' : 'Street, town, postal code, country';
/** An example number: the one given for Canada and the US, else how to write one from there. */
export const phoneHint = (local: string) => PLACE.dial === '1' ? local : `Local or +${PLACE.dial}`;
let MONEY: string = HOME;
moneyFrom(() => MONEY);
/** The company's own currency: from meta when signed in, from the page's own answer on a page for customers. */
export const setMoney = (code: string | undefined) => { MONEY = isCode(code) ? code : HOME; };
/** After one of our own prices, for a company that would read "$" as its own money. */
export const inCad = () => PLACE.country === 'CA' ? '' : ', in Canadian dollars';
/** "before GST" in this company's own words: the same on GST 5%, "before tax" on another, nothing with no tax. */
export const tw = (s: string) => taxWords(TAX, s);
/** What a supplier charges before tax: their tax, so it never goes away with ours. */
export const supTax = () => isGst5(TAX) ? 'GST' : 'tax';
import { indoors, isOilfield, roadWork, vocab, relabel, cap, type Vocab } from '../../worker/src/ops/words';
/** This company's words (worker/src/ops/words.ts), set from its settings when they load. The energy pack's fields and lookups
 *  ask `oil()` while they draw; every other company never sees them. */
let OIL = false, VOC: Vocab = vocab(undefined);
let WHEELS = false, ROAD = false;
export const setKind = (s: any, units = 0) => { WHEELS = units > 0 || isOilfield(s); ROAD = WHEELS || roadWork(s); OIL = isOilfield(s); VOC = vocab(s); };
/** This company's words for its vehicles, work orders, certificates, shop and safety checks (worker/src/ops/words.ts). */
export const vw = () => VOC;
/** A screen or menu name in this company's words. */
export const say = (label: string) => ROAD || OIL ? relabel(VOC, label) : indoors(relabel(VOC, label));
export { cap };
export const oil = () => OIL;
/** Has vehicles, or does the kind of work that is driven to. A gym or a flower studio sees no licences, fuel or directions. */
export const onTheRoad = () => ROAD;
/** The energy pack's word, or the plain one for every other company. */
export const ow = (oilfield: string, other: string) => OIL ? oilfield : other;
/** One person's role, in the same words. */
export const roleOne = (r: string) => ({ owner: 'Owner', manager: 'Manager', supervisor: 'Supervisor', office: 'Office', sales: 'Sales', dispatcher: OIL ? 'Dispatcher' : 'Scheduler', field: OIL ? 'Field' : 'Staff', customer: 'Customer' } as Record<string, string>)[r] ?? r;
/** Everyone with a role, as this company would say it. */
export const roleGroup = (r: string) => ({ owner: 'Owners', manager: 'Managers', supervisor: 'Supervisors', office: 'Office', sales: 'Sales', dispatcher: OIL ? 'Dispatch' : 'Schedulers', field: OIL ? 'Crew' : 'Staff', customer: 'Customers' } as Record<string, string>)[r] ?? r;
/** A role on a booking: the second person is stored as `swamper` and shown as a helper. */
export const roleWord = (r: string, plural = false) => {
  const w = r === 'swamper' && !OIL ? 'helper' : r;
  const s = w.charAt(0).toUpperCase() + w.slice(1);
  return plural ? s + 's' : s;
};
export const MetaCtx = createContext<{ meta: Meta | null; reload: () => void }>({ meta: null, reload: () => {} });
export const useMeta = () => useContext(MetaCtx);
/** Field staff and supervisors: the phone-first staff screens (My day, My work orders, My time). */
export const isCrew = (role: string | null | undefined) => role === 'field' || role === 'supervisor';
export const can = (m: Meta | null, p: string) => !!m?.permissions.includes(p);

export interface Conflict { level: 'block' | 'warn'; code: string; msg: string; person_id?: string; unit_id?: string }
export interface CrewRef { person_id: string; name: string; role: string }
export interface Booking { lat?: number | null; lon?: number | null; id: string; unit_id: string; job_id: string | null; kind: 'job' | 'maintenance' | 'reserved' | 'rental'; start_at: string; end_at: string; note: string; number?: string; title?: string; job_status?: string; priority?: string; customer?: string; lsd?: string; site_name?: string; crew: CrewRef[]; sample?: number; needs_unit?: DownUnit | null }
export interface DownUnit { unit_no: string; status: string; reason: string }
export interface Need { type: string; qty: number; booked: number }
export interface BoardJob { id: string; number: string; title: string; scope: string; customer: string; customer_id: string; site_name: string; lsd: string; req_date: string; req_start: string; hours: number; needs: Need[]; crew_size: number; status: string; priority: string; open: number; missingCrew: number; down: (DownUnit & { booking_id: string; start_at: string; end_at: string })[]; notes: string; lat: number | null; lon: number | null; ticket_state?: { state: string; label: string; detail: string } | null }
export interface Qual { ok: boolean; blocks: string[]; warns: string[] }
export interface BoardUnit { id: string; unit_no: string; type: string; yard_id: string; yard: string; make: string; model: string; status: string; status_note: string; blocks: string[]; warns: string[]; hours: number; sample: number }
export interface BoardPerson { id: string; name: string; position: string; yard_id: string; yard: string; phone: string; licence_class: number | null; air_brake: number; status: string; off: { start_date: string; end_date: string; reason: string } | null; hours: number; bookings: string[]; quals: Record<string, Qual>; swamper: Qual; sample: number }
export interface Board { date: string; today: string; settings: Meta['settings']; yards: Yard[]; types: UnitType[]; units: BoardUnit[]; people: BoardPerson[]; bookings: Booking[]; jobs: BoardJob[]; rentals?: BoardRental[] }
export interface BoardRental { id: string; number: string; item: string; unit_id: string | null; who: string; start_date: string; end_date: string; status: string; overdue: boolean; due_today: boolean }

export const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
export const hm = (iso: string) => iso.slice(11, 16);
export const hoursOf = (iso: string, day: string) => (Date.parse(iso + ':00Z') - Date.parse(day + 'T00:00:00Z')) / 3600_000;
export const isoAt = (day: string, hours: number) => new Date(Date.parse(day + 'T00:00:00Z') + Math.round(hours * 4) / 4 * 3600_000).toISOString().slice(0, 16);
export const endOf = (start: string, hours: number) => new Date(Date.parse(start + ':00Z') + hours * 3600_000).toISOString().slice(0, 16);
export const dayLabel = (d: string, opts: Intl.DateTimeFormatOptions = { weekday: 'long', month: 'long', day: 'numeric' }) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { ...opts, timeZone: 'UTC' });
export const shortName = (n: string) => { const [f, ...r] = n.split(' '); return r.length ? `${f} ${r[r.length - 1][0]}.` : f; };
/** The type a new job or quote starts on: the company's own first vehicle, never a type it doesn't have (same rule as worker/src/ops/unitneeds.ts). */
export const startType = (types: UnitType[]) => (types.find(t => t.powered && t.code !== 'pickup') ?? types[0])?.code ?? '';
export const typeLabel = (types: UnitType[], code: string) => types.find(t => t.code === code)?.label ?? code;
export const plural = (n: number, w: string, p = w + 's') => `${n} ${n === 1 ? w : p}`;
export const daysFrom = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400_000);

export const JOB_STATUS: Record<string, { label: string; tone: string }> = {
  requested: { label: 'Requested', tone: 'amber' }, scheduled: { label: 'Scheduled', tone: 'blue' }, dispatched: { get label() { return say('Assigned'); }, tone: 'blue' },
  on_site: { label: 'On site', tone: 'green' }, complete: { label: 'Complete', tone: 'green' }, ticketed: { label: 'Ticketed', tone: '' }, invoiced: { label: 'Invoiced', tone: '' }, cancelled: { label: 'Cancelled', tone: 'red' },
};
export const UNIT_STATUS: Record<string, { label: string; tone: string }> = {
  active: { label: 'Active', tone: 'green' }, pending: { label: 'Reported broken', tone: 'red' }, repair_on_site: { label: 'Repair on site', tone: 'amber' }, in_shop: { label: 'In shop', tone: 'amber' }, out_of_service: { label: 'Out of service', tone: 'red' }, retired: { label: 'Retired', tone: '' },
};
