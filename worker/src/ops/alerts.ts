// Alerts and timed messages: "text me at 6 with today's jobs", "tell me when a van goes down",
// "if someone hasn't started their day half an hour after their job, text them". Set up by asking or on the Alerts screen.
// - The AI only fills in the form. A person presses to turn one on, and the server checks it again then.
// - Staff only: nothing here reaches a customer. Anyone can alert themselves; desk roles can alert other people.
// - Each person is told only what their own role may see, decided when it is sent, not when it was set up.
// - A question is answered fresh each time through Ask, signed in as the person who gets it.
// - Everything told is kept on the Alerts screen, so a phone with notifications off still has it. Texts are capped.
import { flat } from './currency';
import { moneyIs } from './currency-scope';
import { askText, oneLine } from '../asktext';
import { Hono, type Context } from 'hono';
import type { Env, User } from '../env';
import { need, can, permissions, isCrew, demoMembers, DEFAULT_SETTINGS, isClosed, type Tenant, type Role } from './tenant';
import { localToday } from './sample';
import { addDays } from './rules';
import { nextRun, localToUtc } from './reports';
import { openSegment, dayTaps } from './clockday';
import { keepVersion } from './versions';
import { companyDb } from '../db/companies';
import { pushToUser } from '../push';
import { sendSms, phoneIn } from '../sms';
import { askAs, MORE } from '../textask';
import { partNeeds, draftOrders, nextWeek } from './parts';
import { renewalsDue } from './renewals';
import { AGENT, PRODUCT } from '../brand.ts';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const alerts = new Hono<Ctx>();
const nowIso = () => new Date().toISOString();
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 12)}`;
const str = oneLine;
const fail = (msg: string, status = 400) => Object.assign(new Error(msg), { status });
const MIN = 60_000, HOUR = 60 * MIN;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/, DAY = /^\d{4}-\d{2}-\d{2}$/;
const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ROLE_WORDS: Record<string, string> = { owner: 'the owners', dispatcher: 'whoever runs the schedule', office: 'the office', sales: 'sales', manager: 'the managers', supervisor: 'the supervisors', field: 'the people out on jobs' };
/** Texts cost money and one line serves everyone, so alerts stop texting at these counts in a day. The app copy still arrives. */
const TEXT_MAX = 1400;   // the phone company takes 1,600 in one message, with the company's name in front
export const TEXT_CAPS = { person: 12, company: 40, all: 120 };
const PER_USER = 25, GROUP_OVER = 3;

interface Item { key: string; title: string; body: string; url: string; job?: string; unit?: string; person?: string }
interface Ev { label: string; when: string; perm: string; ref?: 'job' | 'unit'; person?: boolean; wait?: { d: number; min: number; max: number; unit: 'minutes' | 'hours' }; at?: string; find: (x: Scan) => Promise<Item[]> }
interface Scan { env: Env; t: Tenant; a: any; since: string; now: Date; today: string; here: string }
const all = async (p: D1PreparedStatement) => (await p.all<any>()).results;
const localNow = (tz: string, d: Date) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
const DOWN: Record<string, string> = { pending: 'reported broken', repair_on_site: 'being repaired on site', in_shop: 'in the shop', out_of_service: 'out of service' };

/** A job's status lines since the alert was turned on ("J-24202 on site (Dale)"). The log is written by every way a job moves. */
const jobMoved = (words: RegExp, label: string) => async ({ t, since }: Scan): Promise<Item[]> => (await all(t.db.prepare(
  `SELECT e.id, e.title, e.body, e.actor, j.id job_id, j.number, j.title job, c.name customer FROM events e JOIN event_links l ON l.event_id=e.id AND l.entity='job' JOIN jobs j ON j.id=l.entity_id JOIN customers c ON c.id=j.customer_id
   WHERE e.kind='status' AND e.sample=0 AND e.at > ? ORDER BY e.id LIMIT 200`).bind(since)))
  .filter(e => e.title.startsWith(e.number) && words.test(e.title.slice(e.number.length)))
  .map(e => ({ key: `e${e.id}`, title: `${e.number} ${label}`, body: `${e.customer}, ${e.job}${e.actor ? `. ${e.actor}` : ''}`, url: `/jobs/${e.job_id}`, job: e.job_id }));
const unitMoved = (to: (s: string) => boolean, word: (s: string) => string) => async ({ t, since }: Scan): Promise<Item[]> => (await all(t.db.prepare(
  `SELECT h.id, h.from_status, h.to_status, h.reason, h.actor, u.id unit_id, u.unit_no FROM unit_status_history h JOIN units u ON u.id=h.unit_id WHERE h.at > ? ORDER BY h.at LIMIT 200`).bind(since)))
  .filter(h => to(h.to_status) && (to(h.from_status) ? false : true))
  .map(h => ({ key: h.id, title: `${h.unit_no} ${word(h.to_status)}`, body: [h.reason, h.actor].filter(Boolean).join('. '), url: `/fleet/${h.unit_id}`, unit: h.unit_id }));

/** For checks done once a day: true for two hours from the time they set. */
const dueAt = ({ a, here }: Scan) => { const m = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5)), past = m(here.slice(11)) - m(a.at_time || '07:00'); return past >= 0 && past <= 120; };

export const EVENTS: Record<string, Ev> = {
  unit_down: { label: 'Something goes out of service', when: 'when a vehicle or piece of equipment goes out of service', perm: 'ops.read', ref: 'unit', find: unitMoved(s => s in DOWN, s => DOWN[s]) },
  unit_back: { label: 'Something is back in service', when: 'when a vehicle or piece of equipment is back in service', perm: 'ops.read', ref: 'unit', find: unitMoved(s => s === 'active', () => 'back in service') },
  job_on_site: { label: 'People get to a job', when: 'when the people booked get to site', perm: 'ops.read', ref: 'job', find: jobMoved(/^ on site\b/, 'people on site') },
  job_done: { label: 'A job is done', when: 'when a job is done', perm: 'ops.read', ref: 'job', find: jobMoved(/^ (done|complete)\b/, 'done') },
  work_request: { label: 'A customer asks for work', when: 'when a customer asks for work in their portal', perm: 'jobs.write', find: async ({ t, since }) => (await all(t.db.prepare(
    `SELECT e.id, e.title, e.body, l.entity_id job_id FROM events e JOIN event_links l ON l.event_id=e.id AND l.entity='job' WHERE e.sample=0 AND e.at > ? AND e.title LIKE '% requested by the customer%' ORDER BY e.id LIMIT 100`).bind(since)))
    .map(e => ({ key: `e${e.id}`, title: e.title, body: e.body, url: `/jobs/${e.job_id}`, job: e.job_id })) },
  missed_call: { label: 'A call is missed', when: 'when nobody picks up a call', perm: 'sms', find: async ({ env, t, since }) => (await all(env.DB.prepare(
    `SELECT id, phone, summary, status FROM calls WHERE company_id=? AND direction='in' AND status IN ('missed','voicemail') AND created_at > ? AND provider_call_id NOT LIKE 'sample:%' ORDER BY created_at LIMIT 100`).bind(t.company.id, since)))
    .map(x => ({ key: x.id, title: `Missed call from ${x.phone}`, body: String(x.summary ?? '').slice(0, 240) || (x.status === 'voicemail' ? 'They left a message.' : 'No message.'), url: '/calls' })) },
  ticket_signed: { label: 'Finished work is signed', when: 'when a customer signs for finished work', perm: 'tickets.approve', find: async ({ t, since }) => (await all(t.db.prepare(
    `SELECT k.id, k.number, k.signed_name, c.name customer FROM field_tickets k JOIN customers c ON c.id=k.customer_id WHERE k.signed_at > ? AND k.sample=0 ORDER BY k.signed_at LIMIT 100`).bind(since)))
    .map(x => ({ key: x.id, title: `${x.number} signed by ${x.signed_name || 'the customer'}`, body: `${x.customer}. Ready to approve.`, url: `/tickets/${x.id}` })) },
  quote_opened: { label: 'A customer opens a quote', when: 'when a customer opens a quote for the first time', perm: 'quotes', find: async ({ t, since }) => (await all(t.db.prepare(
    `SELECT q.id, q.number, q.title, COALESCE(c.name, o.name) customer, MIN(v.first_at) at FROM quote_views v JOIN quotes q ON q.id=v.quote_id LEFT JOIN customers c ON c.id=q.customer_id LEFT JOIN opportunities o ON o.id=q.opportunity_id WHERE q.sample=0 GROUP BY q.id, q.number, q.title, c.name, o.name HAVING MIN(v.first_at) > ? ORDER BY 5 LIMIT 100`).bind(since)))
    .map(x => ({ key: x.id, title: `Quote ${x.number} opened`, body: [x.customer, x.title].filter(Boolean).join('. '), url: `/quotes/${x.id}` })) },
  quote_accepted: { label: 'A quote is accepted', when: 'when a customer accepts a quote', perm: 'quotes', find: async ({ t, since }) => (await all(t.db.prepare(
    `SELECT id, number, title, accepted_name FROM quotes WHERE accepted_at > ? AND sample=0 ORDER BY accepted_at LIMIT 100`).bind(since)))
    .map(x => ({ key: x.id, title: `Quote ${x.number} accepted`, body: [x.title, x.accepted_name].filter(Boolean).join('. '), url: `/quotes/${x.id}` })) },
  safety_report: { label: 'A near miss or incident is reported', when: 'when a near miss or incident is reported', perm: 'safety.review', find: async ({ t, since }) => (await all(t.db.prepare(
    `SELECT id, number, kind, title FROM safety_forms WHERE kind IN ('near_miss','incident') AND created_at > ? AND sample=0 ORDER BY created_at LIMIT 100`).bind(since)))
    .map(x => ({ key: x.id, title: `${x.kind === 'incident' ? 'Incident' : 'Near miss'} ${x.number} reported`, body: String(x.title ?? '').slice(0, 200), url: `/safety/${x.id}` })) },
  not_started: { label: 'Someone hasn’t started their day', when: 'when someone booked today hasn’t started their day', perm: 'time.approve', person: true, wait: { d: 30, min: 5, max: 240, unit: 'minutes' }, find: async ({ t, a, today, now }) => {
    const rows = await all(t.db.prepare(`SELECT cr.person_id, p.name, b.start_at, j.id job_id, j.number FROM crew cr JOIN people p ON p.id=cr.person_id JOIN bookings b ON b.id=cr.booking_id JOIN jobs j ON j.id=b.job_id
      WHERE b.kind='job' AND b.start_at < ? AND b.end_at > ? AND j.status NOT IN ('complete','ticketed','invoiced','cancelled')
        AND NOT EXISTS (SELECT 1 FROM observations o WHERE o.kind='clock' AND o.action='start' AND o.person_id=cr.person_id AND o.work_date=?) ORDER BY b.start_at`).bind(`${today}T23:59`, `${today}T00:00`, today));
    const seen = new Set<string>(), out: Item[] = [];
    for (const r of rows) {
      if (seen.has(r.person_id)) continue;
      // A booking over several days starts at the same time each day. Only the few hours after it, so nobody hears at night about the morning.
      const late = now.getTime() - Date.parse(localToUtc(today, String(r.start_at).slice(11, 16) || '00:00', t.company.timezone)) - a.minutes * MIN;
      if (late < 0) continue; seen.add(r.person_id); if (late > 4 * HOUR) continue;
      out.push({ key: `${r.person_id}:${today}`, title: `${r.name} hasn’t started their day`, body: `Booked on ${r.number} at ${String(r.start_at).slice(11, 16)}.`, url: `/jobs/${r.job_id}`, job: r.job_id, person: r.person_id });
    }
    return out; } },
  still_on: { label: 'Someone is still clocked in', when: 'when someone has been clocked in a long time', perm: 'time.approve', person: true, wait: { d: 14, min: 6, max: 24, unit: 'hours' }, find: async ({ t, a, today, now }) => {
    const out: Item[] = [];
    for (const r of await all(t.db.prepare(`SELECT DISTINCT o.person_id, o.work_date, p.name FROM observations o JOIN people p ON p.id=o.person_id WHERE o.kind='clock' AND o.action='start' AND o.work_date >= ?`).bind(addDays(today, -1)))) {
      const open = openSegment(await dayTaps(t.db, r.person_id, r.work_date)); const ms = open ? now.getTime() - Date.parse(open.start) : 0;
      if (open && ms >= a.minutes * MIN) out.push({ key: `${r.person_id}:${open.start}`, title: `${r.name} has been clocked in ${Math.floor(ms / HOUR)} hours`, body: `Since ${localNow(t.company.timezone, new Date(open.start)).slice(11)} on ${r.work_date}.`, url: '/timesheets', person: r.person_id });
    }
    return out; } },
  timesheet_open: { label: 'A timesheet isn’t sent in', when: 'when a finished day’s timesheet isn’t sent in', perm: 'time.approve', person: true, at: '19:00', find: async ({ t, a, today, here }) => {
    const past = Number(here.slice(11, 13)) * 60 + Number(here.slice(14)) - (Number(a.at_time.slice(0, 2)) * 60 + Number(a.at_time.slice(3))); if (past < 0 || past > 120) return [];
    const by = new Map<string, any[]>();
    for (const r of await all(t.db.prepare(`SELECT s.person_id, s.work_date, p.name FROM timesheets s JOIN people p ON p.id=s.person_id WHERE s.status='draft' AND s.work_date >= ? AND s.work_date <= ? ORDER BY s.work_date`).bind(addDays(today, -6), today))) {
      if (openSegment(await dayTaps(t.db, r.person_id, r.work_date))) continue;
      by.set(r.person_id, [...(by.get(r.person_id) ?? []), r]);
    }
    return [...by].map(([id, l]) => ({ key: `${id}:${today}`, title: `${l[0].name} has ${l.length === 1 ? 'a timesheet' : `${l.length} timesheets`} to send in`, body: `For ${l.map(x => x.work_date).join(', ')}.`, url: '/timesheets', person: id })); } },
  renewals_due: { label: 'Cards and certificates are running out', when: 'when a licence, certificate, inspection, registration or a date on your lists is about to run out, with the reminder ready to send', perm: 'renewals', at: '07:00', find: async x => {
    if (!dueAt(x)) return [];
    const n = await renewalsDue(x.t, x.today); if (!n.length) return [];
    // Told again only when something joins the list, not every morning about the same cards.
    return n.map(r => ({ key: `renew:${r.id}:${r.date}`, title: `${r.name}: ${r.what} ${r.date < x.today ? 'ran out' : 'runs out'} ${r.date}`, body: 'The reminder is ready to send, with a link to send back the new card.', url: '/renewals?tab=send', person: r.person_id || undefined })); } },
  parts_short: { label: 'Parts will run short next week', when: 'when next week’s booked jobs will run a part short', perm: 'purchasing', at: '07:00', find: async x => {
    if (!dueAt(x)) return [];
    const w = nextWeek(x.today), n = await partNeeds(x.t, w.from, w.to), s = n.short.filter(r => r.order); if (!s.length) return [];
    return [{ key: `short:${w.from}:${s.map(r => r.id.slice(-6)).sort().join('')}`, title: `${s.length} ${s.length === 1 ? 'part' : 'parts'} short for next week`, body: `${s.slice(0, 6).map(r => `${r.name}: ${r.on_hand} on hand, ${r.needed + r.before} to be used, minimum ${r.min_qty}`).join('; ')}${s.length > 6 ? `; and ${s.length - 6} more` : ''}.`, url: '/purchasing?tab=parts' }]; } },
  parts_orders: { label: 'Draft orders for parts running short', when: 'when next week’s booked jobs will run a part short, with a draft order to the cheapest supplier with enough stock ready to approve', perm: 'purchasing.write', at: '07:00', find: async x => {
    if (!dueAt(x)) return [];
    const w = nextWeek(x.today), by = 'Parts check', made = await draftOrders({ ...x.t, actor: by }, w.from, w.to);
    // Whoever asked second is told about the same drafts, so this reads what is waiting, not only what this run made.
    const po = await all(x.t.db.prepare(`SELECT po.id, po.number, po.total, s.name supplier FROM purchase_orders po LEFT JOIN suppliers s ON s.id=po.supplier_id WHERE po.status='draft' AND po.created_by=? AND po.created_at>? ORDER BY po.number`).bind(by, new Date(x.now.getTime() - 24 * HOUR).toISOString()));
    const none = made.left.filter(l => !/on order$/.test(l.why));
    return [...(po.length ? [{ key: `orders:${po.map(p => p.number).join(',')}`, title: `${po.length} draft ${po.length === 1 ? 'order' : 'orders'} for parts, ready to approve`, body: `${po.map(p => `${p.number} ${p.supplier}, ${flat(Number(p.total))}`).join('; ')}.`, url: po.length === 1 ? `/purchasing/${po[0].number}` : '/purchasing' }] : []),
      ...(none.length ? [{ key: `nosup:${w.from}:${none.length}`, title: `${none.length} ${none.length === 1 ? 'part' : 'parts'} short with no supplier to order from`, body: none.slice(0, 5).map(l => `${l.item}: ${l.why}`).join(' '), url: '/purchasing?tab=parts' }] : [])]; } },
};
/** The same news, written to the person it is about. */
const TO_THEM: Record<string, (i: Item) => { title: string; body: string; url: string }> = {
  not_started: i => ({ title: `Your day isn’t started in ${PRODUCT}`, body: `${i.body} Open My day and press Start, or tell ${AGENT} "start my day".`, url: '/sheets' }),
  still_on: i => ({ title: 'You’re still clocked in', body: `${i.body} If you’re done, open My day and end it.`, url: '/sheets' }),
  timesheet_open: i => ({ title: 'Your timesheet is ready to check and send in', body: i.body, url: '/time' }),
};

// ---------------- who is in the company ----------------
interface Member { id: string; name: string; role: Role; person_id: string | null; phone: string }
async function members(env: Env, t: Tenant): Promise<Member[]> {
  const rows = (await env.DB.prepare(`SELECT u.id, u.name, u.phone, m.role, m.person_id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.role<>'customer' AND u.id NOT LIKE 'guest-%'${demoMembers(t)} ORDER BY u.name`).bind(t.company.id).all<any>()).results;
  const phones = new Map((await all(t.db.prepare(`SELECT id, phone FROM people WHERE phone<>''`))).map(p => [p.id, p.phone]));
  return rows.map(r => ({ ...r, phone: phoneIn(t, r.phone) || phoneIn(t, phones.get(r.person_id) ?? '') }));
}
const ids = (a: any): string[] => { try { return JSON.parse(a.recipients || '[]'); } catch { return []; } };
const toWho = (a: any, ms: Member[]) => { const r = new Set(ids(a)); return ms.filter(m => r.has(`u:${m.id}`) || r.has(`r:${m.role}`)); };

// ---------------- checking what was asked for ----------------
const clock12 = (hhmm: string) => { const h = +hhmm.slice(0, 2); return `${h % 12 || 12}:${hhmm.slice(3)} ${h < 12 ? 'am' : 'pm'}`; };
const dayWords = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
function whenWords(a: any, refName = '') {
  if (a.kind === 'time') return a.cadence === 'once' ? `${dayWords(a.once_on)} at ${clock12(a.at_time)}` : `${a.cadence === 'daily' ? 'Every day' : a.cadence === 'weekdays' ? 'Weekdays' : `Every ${DOW[a.dow]}`} at ${clock12(a.at_time)}`;
  const e = EVENTS[a.event]; if (!e) return '';
  const w = refName ? e.when.replace(/a vehicle or piece of equipment|a job/, refName).replace('get to site', `get to ${refName}`) : e.when;
  const extra = a.event === 'not_started' ? `, ${a.minutes} minutes after their start time` : a.event === 'still_on' ? ` (${a.minutes / 60} hours)` : EVENTS[a.event].at ? `, checked at ${clock12(a.at_time)}` : '';
  return w[0].toUpperCase() + w.slice(1) + extra;
}
const whoWords = (a: any, ms: Member[], me: string) => {
  const l = ids(a).map(r => r.startsWith('r:') ? ROLE_WORDS[r.slice(2)] ?? r.slice(2) : r === `u:${me}` ? 'you' : ms.find(m => `u:${m.id}` === r)?.name ?? 'someone who left');
  if (a.about) l.unshift('the person it’s about');
  return l.join(', ');
};
const ROLE_SAID: [RegExp, string][] = [[/^(the )?owners?$/i, 'owner'], [/^(the )?(dispatch(ers?)?|schedulers?)$/i, 'dispatcher'], [/^(the )?office( staff)?$/i, 'office'], [/^(the )?sales( team| staff)?$/i, 'sales'], [/^(the )?managers?$/i, 'manager'], [/^(the )?supervisors?$/i, 'supervisor'], [/^(the )?((field )?crews?|field|field staff|drivers|operators|technicians|techs|guys|hands)$/i, 'field']];

/** Turns what was asked (by Ask or the form) into an alert that can be saved, or says in plain words what is missing. */
async function shape(c: Context<Ctx>, t: Tenant, b: any) {
  const user = c.get('user') as User; const ms = await members(c.env, t); const perms = permissions(t.role, t.settings); const today = localToday(t.company.timezone);
  const a: any = { kind: b.event ? 'event' : 'time', cadence: '', dow: 1, at_time: '', once_on: '', event: '', minutes: 0, ref_kind: '', ref_id: '', message: askText(b.message), question: askText(b.question), by_text: b.by_text ? 1 : 0, about: 0 };
  let refName = '';
  if (a.kind === 'event') {
    const e = EVENTS[b.event]; if (!e) throw fail(`${PRODUCT} can't watch for that yet. It can watch for: ${Object.values(EVENTS).map(x => x.label.toLowerCase()).join('; ')}.`);
    if (a.question) throw fail('A question needs a time of day. For something that happens, leave the question out.');
    a.event = b.event;
    if (e.wait) { const n = Number(b.minutes) || (e.wait.unit === 'hours' ? e.wait.d * 60 : e.wait.d); const lo = e.wait.min * (e.wait.unit === 'hours' ? 60 : 1), hi = e.wait.max * (e.wait.unit === 'hours' ? 60 : 1); if (n < lo || n > hi) throw fail(`Pick between ${e.wait.min} and ${e.wait.max} ${e.wait.unit}.`); a.minutes = Math.round(n); }
    if (e.at) { a.at_time = str(b.at_time, 5) || e.at; if (!TIME.test(a.at_time)) throw fail('Give the time as HH:MM.'); }
    const said = str(b.only, 60);
    if (said) {
      if (!e.ref) throw fail(`"${e.label}" watches the whole company, not one job or vehicle.`);
      const r = e.ref === 'job' ? await all(t.db.prepare(`SELECT id, number name FROM jobs WHERE id=? OR LOWER(number)=LOWER(?) LIMIT 2`).bind(said, said)) : await all(t.db.prepare(`SELECT id, unit_no name FROM units WHERE id=? OR LOWER(unit_no)=LOWER(?) LIMIT 2`).bind(said, said));
      if (r.length !== 1) throw fail(`There is no ${e.ref === 'job' ? 'job' : 'unit'} "${said}". Use its number, like ${e.ref === 'job' ? 'J-24202' : 'V-104'}.`);
      // Staff hear about their own jobs only, so an alert on someone else's would never arrive: say so now.
      if (e.ref === 'job' && isCrew(t.role) && !(await onJob(t, t.personId, r[0].id))) throw fail('You can only be told about jobs you are booked on.', 403);
      a.ref_kind = e.ref; a.ref_id = r[0].id; refName = r[0].name;
    }
    if (b.about) { if (!e.person) throw fail('That isn’t about one person, so pick who to tell.'); a.about = 1; }
  } else {
    if (!TIME.test(str(b.at_time, 5))) throw fail('What time should it go out? Give a time like 06:00.');
    a.at_time = str(b.at_time, 5); a.cadence = b.cadence || (b.once_on ? 'once' : '');
    if (!['once', 'daily', 'weekdays', 'weekly'].includes(a.cadence)) throw fail('How often: once, every day, weekdays or weekly?');
    if (a.cadence === 'weekly') { a.dow = Number(b.dow ?? 1); if (!(a.dow >= 0 && a.dow <= 6)) throw fail('Which day of the week?'); }
    if (a.cadence === 'once') {
      a.once_on = str(b.once_on, 10) || (localToUtc(today, a.at_time, t.company.timezone) > nowIso() ? today : addDays(today, 1));
      if (!DAY.test(a.once_on) || localToUtc(a.once_on, a.at_time, t.company.timezone) <= nowIso()) throw fail('That time has already passed.');
    }
    if (a.by_text && a.message.length > TEXT_MAX) throw fail(`A text message holds about ${TEXT_MAX.toLocaleString('en-CA')} characters and this is ${a.message.length.toLocaleString('en-CA')}. Shorten it, or send it as an app notification.`);
    if (!a.message && !a.question) throw fail(`What should it say? Give the words, or a question for ${PRODUCT} to answer each time.`);
  }
  // Who gets it. Yourself unless you say otherwise; other people need a role that runs other people's work.
  const to = (Array.isArray(b.to) ? b.to : b.to ? [b.to] : []).map((x: unknown) => str(x, 80)).filter(Boolean), r = new Set<string>();
  for (const x of to) {
    if (/^(me|myself|you)$/i.test(x) || x === `u:${user.id}`) { r.add(`u:${user.id}`); continue; }
    const role = x.startsWith('r:') && ROLE_WORDS[x.slice(2)] ? x.slice(2) : ROLE_SAID.find(([re]) => re.test(x))?.[1];
    if (role) { r.add(`r:${role}`); continue; }
    const q = x.toLowerCase(), hit = ms.filter(m => `u:${m.id}` === x || m.name.toLowerCase() === q), near = hit.length ? hit : ms.filter(m => m.name.toLowerCase().split(/\s+/).includes(q));
    if (near.length !== 1) throw fail(near.length ? `More than one person matches "${x}": ${near.map(m => m.name).join(', ')}. Say which one.` : `${x} has no sign-in to ${PRODUCT}, so an alert can't reach them. Add one under Settings.`);
    r.add(`u:${near[0].id}`);
  }
  if (!r.size && !a.about) r.add(`u:${user.id}`);
  if ((a.about || [...r].some(x => x !== `u:${user.id}`)) && !perms.includes('alerts.others')) throw fail('You can set alerts for yourself. The office or a manager can set them for other people.', 403);
  a.recipients = JSON.stringify([...r]);
  if (a.kind === 'event' && !perms.includes(EVENTS[a.event].perm)) throw fail('Your role can’t see that, so it can’t be an alert.', 403);
  const people = toWho(a, ms), notes: string[] = [];
  if (!people.length && !a.about) throw fail('Nobody in the company matches that yet.');
  if (a.kind === 'event') { const no = people.filter(m => !permissions(m.role, t.settings).includes(EVENTS[a.event].perm)); if (no.length) notes.push(`${no.map(m => m.name).join(', ')} won’t get it: their role can’t see that.`); }
  if (a.by_text) { const no = people.filter(m => !m.phone); if (no.length) notes.push(`No cell number on file for ${no.map(m => m.id === user.id ? 'you' : m.name).join(', ')}, so it shows in the app only until one is added.`); }
  a.title = str(b.title, 90) || (a.kind === 'event' ? EVENTS[a.event].label + (refName ? `: ${refName}` : '') : (a.question || a.message).replace(/\s+/g, ' ').slice(0, 90));
  const lines = [{ label: 'When', to: whenWords(a, refName) }, { label: 'Who', to: whoWords(a, ms, user.id) }, { label: 'How', to: a.by_text ? 'Text and app notification' : 'App notification' },
    ...(a.question ? [{ label: 'Answers', to: a.question }] : []), ...(a.message ? [{ label: 'Says', to: a.message }] : [])];
  return { a, lines, notes };
}
async function onJob(t: Tenant, person: string | null, jobId: string) {
  return !!person && !!(await t.db.prepare('SELECT 1 FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE b.job_id=? AND cr.person_id=?').bind(jobId, person).first());
}
const firstRun = (a: any, tz: string, after = new Date()) => a.kind !== 'time' ? '' : a.cadence === 'once' ? localToUtc(a.once_on, a.at_time, tz) : nextRun(a, tz, after);

// ---------------- telling people ----------------
async function textTo(env: Env, t: Tenant, m: Member, title: string, body: string) {
  if (!m.phone) return 'No cell number on file';
  const day = new Date(Date.now() - 24 * HOUR).toISOString();
  const n = (await env.DB.prepare(`SELECT COUNT(*) n, SUM(CASE WHEN company_id=? THEN 1 ELSE 0 END) co, SUM(CASE WHEN phone=? THEN 1 ELSE 0 END) p FROM sms_messages WHERE direction='out' AND created_at > ? AND status NOT IN ('blocked','failed') AND context LIKE '%"kind":"alert"%'`).bind(t.company.id, m.phone, day).first<any>());
  if (Number(n?.p ?? 0) >= TEXT_CAPS.person || Number(n?.co ?? 0) >= TEXT_CAPS.company || Number(n?.n ?? 0) >= TEXT_CAPS.all) return 'Not texted: the daily limit for alert texts was reached';
  const first = !(await env.DB.prepare(`SELECT 1 FROM sms_messages WHERE direction='out' AND phone=? AND context LIKE '%"kind":"alert"%' LIMIT 1`).bind(m.phone).first());
  const said = `${t.company.name}: ${title}${body ? `${/[.!?]$/.test(title) ? '' : '.'} ${body}` : ''}`;
  const r = await sendSms(env, { companyId: t.company.id, to: m.phone, body: (said.length > 1500 ? said.slice(0, 1497).replace(/\s+\S*$/, '') + '...' : said) + (first ? '\nReply STOP to stop these texts.' : ''), actor: 'Alerts', context: { kind: 'alert', person_id: m.person_id ?? undefined } });
  return r.status === 'sent' || r.status === 'queued' ? 'sent' : r.status === 'logged' ? 'Not texted: no texting line is connected' : `Not texted: ${(r as any).error ?? r.status}`;
}
/** Record it first, so an overlapping run never tells the same person twice, then notify. */
async function tell(env: Env, t: Tenant, a: any, m: Member, items: Item[], word: (i: Item) => { title: string; body: string; url: string }) {
  const fresh: { id: string; i: Item }[] = [];
  for (const i of items) {
    const id = nid('al'); const w = word(i);
    const r = await t.db.prepare(`INSERT INTO alert_runs (id,alert_id,user_id,item,title,body,url,created_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).bind(id, a.id, m.id, i.key.slice(0, 200), w.title.slice(0, 200), w.body.slice(0, 20_000), w.url, nowIso()).run();
    if ((r.meta as any)?.changes) fresh.push({ id, i });
  }
  if (!fresh.length) return 0;
  // Several at once become one message, so a busy morning is one buzz.
  let head = fresh[0], w = word(head.i);
  if (fresh.length > GROUP_OVER) {
    w = { title: `${a.title}: ${fresh.length}`, body: fresh.map(f => word(f.i).title).join('; '), url: '/alerts' };
    await t.db.prepare('UPDATE alert_runs SET title=?, body=?, url=? WHERE id=?').bind(w.title.slice(0, 200), w.body.slice(0, 20_000), w.url, head.id).run();
    for (const f of fresh.slice(1)) await t.db.prepare('UPDATE alert_runs SET grouped=1 WHERE id=?').bind(f.id).run();
  }
  for (const f of fresh.length > GROUP_OVER ? [head] : fresh) {
    const x = f === head ? w : word(f.i);
    const pushed = await pushToUser(env, m.id, { title: x.title, body: x.body.slice(0, 180), url: x.url }).catch(() => 0);
    const texted = a.by_text ? await textTo(env, t, m, a.question ? x.body : x.title, a.question ? '' : x.body).catch(e => `Not texted: ${(e as Error).message.slice(0, 120)}`) : '';
    await t.db.prepare('UPDATE alert_runs SET pushed=?, texted=? WHERE id=?').bind(pushed, texted, f.id).run();
  }
  return fresh.length;
}
async function sendTimed(env: Env, t: Tenant, a: any, ms: Member[], key: string) {
  let n = 0;
  for (const m of toWho(a, ms)) {
    let body = a.question ? a.message : '', title = a.question ? a.title : a.message;
    if (a.question) {
      const got = await askAs(env, { name: m.name, userId: m.id, role: m.role }, t.company.id, a.question, [], 'alert').catch(() => '');
      body = [a.message, (got.endsWith(`\n${MORE}`) ? got.slice(0, -MORE.length - 1) : got) || `${PRODUCT} could not answer this one just now. Ask it in the app.`].filter(Boolean).join('\n');
    } else if (title.length > 90) { body = title; title = a.title; }
    n += await tell(env, t, a, m, [{ key, title, body, url: '/alerts' }], i => i);
  }
  return n;
}

/** Every five minutes: timed messages that are due, and anything the event alerts watch for. */
export async function runAlerts(env: Env, only?: string, now = new Date()) {
  const cos = (await env.DB.prepare('SELECT * FROM companies').all<any>()).results; let told = 0; const bad: string[] = [];
  for (const co of cos) {
    if (only && co.id !== only) continue;
    if (isClosed(co.settings)) continue;   // deleted by its owner: no timed messages
    const db = companyDb(env, co.db_binding); if (!db) continue;
    try {
      const list = (await db.prepare('SELECT * FROM alerts WHERE active=1 AND sample=0 AND company_id=?').bind(co.id).all<any>()).results; if (!list.length) continue;
      let settings = DEFAULT_SETTINGS; try { settings = { ...DEFAULT_SETTINGS, ...JSON.parse(co.settings || '{}') }; } catch { /* defaults */ } moneyIs(settings);
      const t: Tenant = { company: { id: co.id, name: co.name, timezone: co.timezone }, role: 'owner', personId: null, customerId: null, viewing: null, db, settings, actor: 'Alerts' };
      const ms = await members(env, t); const today = localToday(co.timezone), here = localNow(co.timezone, now);
      for (const a of list) {
        try {
          // Whoever set it up has left, or lost the role that let them alert others: it stops, and the record says why.
          const by = ms.find(m => m.id === a.user_id);
          const others = a.about || ids(a).some(r => r !== `u:${a.user_id}`);
          if (!by || (others && !can(by.role, 'alerts.others'))) { await db.prepare('UPDATE alerts SET active=0, updated_at=? WHERE id=?').bind(nowIso(), a.id).run(); continue; }
          if (a.kind === 'time') {
            if (!a.next_run_at || a.next_run_at > now.toISOString()) continue;
            const once = a.cadence === 'once';
            const r = await db.prepare('UPDATE alerts SET next_run_at=?, last_run_at=?, active=? WHERE id=? AND next_run_at=?').bind(once ? '' : nextRun(a, co.timezone, now), nowIso(), once ? 0 : 1, a.id, a.next_run_at).run();
            if (!(r.meta as any)?.changes) continue;
            if (now.getTime() - Date.parse(a.next_run_at) > 2 * HOUR) { console.error(`alert ${a.id} skipped: more than 2 hours late`); continue; }   // a 6 am message at noon helps nobody
            told += await sendTimed(env, t, a, ms, a.next_run_at); continue;
          }
          const ev = EVENTS[a.event]; if (!ev) continue;
          // Looks back a day at most and never before it was turned on; alert_runs keeps anyone from hearing twice.
          const since = [a.since, new Date(now.getTime() - 24 * HOUR).toISOString()].sort().at(-1)!;
          const items = (await ev.find({ env, t, a, since, now, today, here })).filter(i => !a.ref_id || (a.ref_kind === 'job' ? i.job : i.unit) === a.ref_id);
          if (!items.length) continue;
          const said = (w: { title: string; body: string; url: string }) => ({ ...w, body: [a.message, w.body].filter(Boolean).join(' ') });
          if (a.about) for (const i of items) { const m = ms.find(x => x.person_id && x.person_id === i.person); if (m) told += await tell(env, t, a, m, [i], x => said(TO_THEM[a.event](x))); }
          for (const m of toWho(a, ms)) {
            if (!permissions(m.role, settings).includes(ev.perm)) continue;
            const own = isCrew(m.role) ? (await Promise.all(items.map(async i => !i.job || await onJob(t, m.person_id, i.job) ? i : null))).filter(Boolean) as Item[] : items;
            if (own.length) told += await tell(env, t, a, m, own, said);
          }
          await db.prepare('UPDATE alerts SET last_run_at=? WHERE id=?').bind(nowIso(), a.id).run();
        } catch (e) { bad.push(`${a.id}: ${(e as Error).message}`); }
      }
    } catch (e) { bad.push(`${co.id}: ${(e as Error).message}`); }
  }
  if (bad.length) throw Object.assign(new Error(`alerts: ${bad.join('; ').slice(0, 600)}`), { told });
  return told;
}

// ---------------- routes ----------------
const mine = (t: Tenant, u: User) => (t.settings as any)?.presentation ? { sql: `(user_id=? OR sample=1)`, args: [u.id] } : { sql: 'user_id=?', args: [u.id] };
const view = (a: any, ms: Member[], me: string, refs: Map<string, string>) => ({ ...a, recipients: ids(a), when: whenWords(a, refs.get(a.ref_id)), who: a.sample ? 'you' : whoWords(a, ms, me), only: refs.get(a.ref_id) ?? '', mine: a.user_id === me || !!a.sample, by: ms.find(m => m.id === a.user_id)?.name ?? '' });
const own = async (c: Context<Ctx>) => {
  const t = need(c, 'alerts'), u = c.get('user') as User; if (t.viewing) throw fail('You are viewing as another role. Go back to your own view to change alerts.', 403);
  const a = await t.db.prepare('SELECT * FROM alerts WHERE id=? AND company_id=?').bind(c.req.param('id'), t.company.id).first<any>();
  if (!a || a.sample || (a.user_id !== u.id && t.role !== 'owner')) throw fail('Alert not found.', 404);
  return { t, u, a };
};

alerts.get('/', async c => {
  const t = need(c, 'alerts'), u = c.get('user') as User, perms = permissions(t.role, t.settings), w = mine(t, u);
  const ms = await members(c.env, t);
  const rows = await all(t.db.prepare(`SELECT * FROM alerts WHERE company_id=? AND ${t.role === 'owner' && !t.viewing ? '1=1' : w.sql} ORDER BY active DESC, created_at DESC LIMIT 200`).bind(t.company.id, ...(t.role === 'owner' && !t.viewing ? [] : w.args)));
  const refs = new Map<string, string>();
  for (const [k, tbl, col] of [['job', 'jobs', 'number'], ['unit', 'units', 'unit_no']]) { const l = [...new Set(rows.filter(r => r.ref_kind === k).map(r => r.ref_id))]; if (l.length) for (const r of await all(t.db.prepare(`SELECT id, ${col} name FROM ${tbl} WHERE id IN (${l.map(() => '?').join(',')})`).bind(...l))) refs.set(r.id, r.name); }
  const runs = await all(t.db.prepare(`SELECT id, alert_id, title, body, url, pushed, texted, read_at, created_at FROM alert_runs WHERE grouped=0 AND ${w.sql} ORDER BY created_at DESC LIMIT 50`).bind(...w.args));
  const others = perms.includes('alerts.others');
  return c.json({ alerts: rows.map(a => view(a, ms, u.id, refs)), runs, others, me: u.id, phone: !!ms.find(m => m.id === u.id)?.phone, sandbox: (t.settings as any)?.sandbox === true,
    events: Object.entries(EVENTS).filter(([, e]) => perms.includes(e.perm)).map(([key, e]) => ({ key, label: e.label, ref: e.ref ?? '', person: !!e.person, wait: e.wait ?? null, at: e.at ?? '' })),
    people: others ? ms.map(m => ({ id: m.id, name: m.name, role: m.role, phone: !!m.phone })) : [], roles: others ? Object.entries(ROLE_WORDS).map(([key, label]) => ({ key, label })) : [] });
});
alerts.get('/unread', async c => { const t = need(c, 'alerts'), w = mine(t, c.get('user') as User); return c.json({ unread: Number((await t.db.prepare(`SELECT COUNT(*) n FROM alert_runs WHERE grouped=0 AND read_at='' AND ${w.sql}`).bind(...w.args).first<any>())?.n ?? 0) }); });
alerts.post('/read', async c => { const t = need(c, 'alerts'); if (!t.viewing) await t.db.prepare(`UPDATE alert_runs SET read_at=? WHERE user_id=? AND read_at='' AND sample=0`).bind(nowIso(), (c.get('user') as User).id).run(); return c.json({ ok: true }); });
/** Ask prepares one here: checked and put in words, nothing saved. */
alerts.post('/check', async c => { const t = need(c, 'alerts'); const { a, lines, notes } = await shape(c, t, await c.req.json()); return c.json({ alert: { ...a, recipients: undefined, to: ids(a), only: a.ref_id }, title: a.title, lines, notes }); });
const COLS = ['title', 'kind', 'cadence', 'dow', 'at_time', 'once_on', 'event', 'minutes', 'ref_kind', 'ref_id', 'message', 'question', 'recipients', 'about', 'by_text'];
alerts.post('/', async c => {
  const t = need(c, 'alerts'), u = c.get('user') as User; if (t.viewing) throw fail('You are viewing as another role. Go back to your own view to set an alert.', 403);
  const { a, notes } = await shape(c, t, await c.req.json());
  if (Number((await t.db.prepare('SELECT COUNT(*) n FROM alerts WHERE user_id=? AND active=1').bind(u.id).first<any>())?.n ?? 0) >= PER_USER) throw fail(`You have ${PER_USER} alerts on. Turn one off first.`);
  const id = nid('alert'), now = nowIso();
  await t.db.prepare(`INSERT INTO alerts (id,company_id,user_id,${COLS.join(',')},next_run_at,since,created_at,updated_at) VALUES (?,?,?,${COLS.map(() => '?').join(',')},?,?,?,?)`).bind(id, t.company.id, u.id, ...COLS.map(k => a[k]), firstRun(a, t.company.timezone), now, now, now).run();
  return c.json({ ok: true, id, notes });
});
alerts.patch('/:id', async c => {
  const { t, u, a } = await own(c); const b = await c.req.json();
  await keepVersion(t.db, 'alerts', a.id, 'edit', t.actor);
  if ('active' in b && Object.keys(b).length === 1) {
    const on = !!b.active; if (on && a.user_id !== u.id) throw fail('Only the person who set it up can turn it back on.', 403);
    if (on && a.kind === 'time' && a.cadence === 'once' && localToUtc(a.once_on, a.at_time, t.company.timezone) <= nowIso()) throw fail('That time has passed. Set a new one.');
    await t.db.prepare('UPDATE alerts SET active=?, since=?, next_run_at=?, updated_at=? WHERE id=?').bind(on ? 1 : 0, on ? nowIso() : a.since, on ? firstRun(a, t.company.timezone) : '', nowIso(), a.id).run();
    return c.json({ ok: true });
  }
  if (a.user_id !== u.id) throw fail('Only the person who set it up can change it. You can turn it off.', 403);
  const { a: n, notes } = await shape(c, t, b);
  await t.db.prepare(`UPDATE alerts SET ${COLS.map(k => `${k}=?`).join(', ')}, active=1, since=?, next_run_at=?, updated_at=? WHERE id=?`).bind(...COLS.map(k => n[k]), nowIso(), firstRun(n, t.company.timezone), nowIso(), a.id).run();
  return c.json({ ok: true, id: a.id, notes });
});
alerts.delete('/:id', async c => { const { t, a } = await own(c); await keepVersion(t.db, 'alerts', a.id, 'remove', t.actor); await t.db.prepare('DELETE FROM alerts WHERE id=?').bind(a.id).run(); return c.json({ ok: true }); });

/** The demo company's own examples, so a visitor sees what one looks like. They are never sent to anyone. */
export async function ensureSampleAlerts(db: D1Database, companyId: string) {
  const now = nowIso(), ago = (h: number) => new Date(Date.now() - h * HOUR).toISOString();
  const A: [string, string, Record<string, string | number>][] = [
    ['alert-sample-1', 'What jobs are on today, and which still need people?', { kind: 'time', cadence: 'weekdays', at_time: '06:00', question: 'What jobs are on today, and which still need people?', by_text: 1 }],
    ['alert-sample-2', 'Something goes out of service', { kind: 'event', event: 'unit_down', by_text: 1 }],
    ['alert-sample-3', 'A call is missed', { kind: 'event', event: 'missed_call' }],
  ];
  for (const [id, title, v] of A) { const k = Object.keys(v); await db.prepare(`INSERT INTO alerts (id,company_id,user_id,title,${k.join(',')},recipients,sample,created_at,updated_at) VALUES (?,?,'sample',?,${k.map(() => '?').join(',')},'[]',1,?,?) ON CONFLICT DO NOTHING`).bind(id, companyId, title, ...k.map(x => v[x]), now, now).run(); }
  const u = await db.prepare(`SELECT id, unit_no, status, status_note FROM units WHERE status IN ('in_shop','out_of_service','pending') ORDER BY unit_no LIMIT 1`).first<any>();
  await db.prepare(`DELETE FROM alert_runs WHERE sample=1`).run();
  const R: [string, string, string, string, string, number][] = [['alert-sample-3', 'Missed call from +16135550142', 'Kestrel Ready-Mix needs their truck scale checked; it reads about 200 kg heavy. First thing tomorrow.', '/calls', '', 11]];
  if (u) R.push(['alert-sample-2', `${u.unit_no} ${DOWN[u.status]}`, String(u.status_note ?? '').slice(0, 200), `/fleet/${u.id}`, 'sent', 20]);
  for (const [a, title, body, url, texted, h] of R) await db.prepare(`INSERT INTO alert_runs (id,alert_id,user_id,item,title,body,url,texted,sample,created_at) VALUES (?,?,'sample','sample',?,?,?,?,1,?) ON CONFLICT DO NOTHING`).bind(`al-${a}`, a, title, body, url, texted, ago(h)).run();
}
