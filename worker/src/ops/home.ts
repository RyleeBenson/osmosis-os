// The owner's home screen: the business on one page (work, trucks, money, risk, compliance, sales)
// and a short AI morning brief written only from those numbers.
import { numbersRead, strayAmounts, withoutStrays } from './sums.ts';
import { Hono } from 'hono';
import { companyContext } from './tenant';
import { vocab, relabel, NO_TRADE } from './words';
import type { Env, User } from '../env';
import { need, type Tenant } from './tenant';
import { localToday } from './sample';
import { addDays, serviceState, unitStop, hoursOnDay } from './rules';
import { claude, newMeter } from '../ai';
import { billingFacts } from './tickets';
import { safetyFacts } from './safety';
import { timeFacts } from './timesheets';
import { docFacts } from './docs';
import { financeFacts } from './finance';
import { isGuest } from '../guest';
import { quoteFacts } from './quotes';
import { rentalFacts } from './rentals';
import { linksFor } from './linker';
import { can } from './tenant';
import { callsToReturn } from './calls';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const home = new Hono<Ctx>();

const WORKDAY = 10; // hours a truck can realistically bill in a day, for utilization

// Each "Just happened" line opens the record it is about (review finding 2): the first job, customer, truck or person it names.
const EVENT_ROUTE: Record<string, string> = { job: '/jobs/', customer: '/customers/', unit: '/fleet/', person: '/people/', ticket: '/tickets/', invoice: '/invoices/', quote: '/quotes/', report: '/scheduled?run=' };
async function withEventLinks(db: D1Database, events: any[]) {
  if (!events.length) return events;
  const rows = (await db.prepare(`SELECT event_id, entity, entity_id FROM event_links WHERE event_id IN (${events.map(() => '?').join(',')})`).bind(...events.map(e => e.id)).all<any>().catch(() => ({ results: [] as any[] }))).results;
  const order = Object.keys(EVENT_ROUTE);
  return events.map(e => { const l = rows.filter(r => r.event_id === e.id && EVENT_ROUTE[r.entity]).sort((a, b) => order.indexOf(a.entity) - order.indexOf(b.entity))[0]; return { ...e, to: l ? EVENT_ROUTE[l.entity] + l.entity_id : null }; });
}

export async function homeNumbers(t: Tenant) {
  const db = t.db; const today = localToday(t.company.timezone);
  const wkEnd = addDays(today, 7), wkAgo = addDays(today, -7), d30 = addDays(today, -30), warn = addDays(today, t.settings.expiryWarnDays);
  const [units, types, bookings, jobs, certs, people, off, opps, tickets, events] = await Promise.all([
    db.prepare(`SELECT * FROM units WHERE status<>'retired'`).all<any>().then(r => r.results),
    db.prepare('SELECT code,label,powered FROM unit_types').all<any>().then(r => r.results),
    db.prepare(`SELECT b.*, j.customer_id, c.name customer FROM bookings b LEFT JOIN jobs j ON j.id=b.job_id LEFT JOIN customers c ON c.id=j.customer_id WHERE b.kind='job' AND b.start_at < ? AND b.end_at > ?`).bind(wkEnd + 'T00:00', wkAgo + 'T00:00').all<any>().then(r => r.results),
    db.prepare(`SELECT j.*, c.name customer FROM jobs j JOIN customers c ON c.id=j.customer_id WHERE j.req_date>=? AND j.req_date<? AND j.status<>'cancelled'`).bind(wkAgo, wkEnd).all<any>().then(r => r.results),
    db.prepare(`SELECT cr.name, cr.expires, p.name person, p.id person_id FROM certifications cr JOIN people p ON p.id=cr.person_id WHERE p.status='active' AND cr.expires IS NOT NULL AND cr.expires <= ?`).bind(warn).all<any>().then(r => r.results),
    db.prepare(`SELECT COUNT(*) n FROM people WHERE status='active'`).first<{ n: number }>(),
    db.prepare('SELECT t.*, p.name FROM time_off t JOIN people p ON p.id=t.person_id WHERE t.start_date<=? AND t.end_date>=?').bind(today, today).all<any>().then(r => r.results),
    db.prepare(`SELECT stage, value, next_date, closed_at FROM opportunities`).all<any>().then(r => r.results).catch(() => [] as any[]),
    db.prepare(`SELECT COALESCE(SUM(amount),0) total, COUNT(*) n FROM tickets WHERE work_date>=? AND dup_of IS NULL`).bind(d30).first<any>().catch(() => ({ total: 0, n: 0 })),
    db.prepare(`SELECT id, at, kind, title, actor FROM events ORDER BY id DESC LIMIT 30`).all<any>().then(r => r.results),
  ]);
  const [mail, spend] = await Promise.all([
    db.prepare(`SELECT id, subject, from_name, category, urgency, needs_reply, summary, action FROM messages WHERE state<>'done' ORDER BY received_at DESC LIMIT 100`).all<any>().then(r => r.results).catch(() => [] as any[]),
    db.prepare(`SELECT x.amount, x.flags, x.merchant, x.posted_at, p.name person FROM card_transactions x LEFT JOIN people p ON p.id=x.person_id WHERE x.posted_at >= ? AND x.review='open'`).bind(addDays(today, -30) + 'T00:00').all<any>().then(r => r.results).catch(() => [] as any[]),
  ]);
  const powered = new Set(types.filter(x => x.powered).map(x => x.code));
  const pUnits = units.filter(u => powered.has(u.type));
  // What each unit is (Car, Pickup, Vac truck): the brief called a company's only car "the only truck" (ad shoot, 2026-12-14).
  const kindOf = (u: any) => String(types.find(x => x.code === u.type)?.label ?? u.type ?? '');
  const rate = new Map(units.map(u => [u.id, u.day_rate ?? 0]));

  // Trucks today
  const todayB = bookings.filter(b => b.start_at < addDays(today, 1) + 'T00:00' && b.end_at > today + 'T00:00');
  const down = pUnits.filter(u => unitStop(u, today));
  const busy = pUnits.filter(u => !down.includes(u) && todayB.some(b => b.unit_id === u.id));
  const idle = pUnits.filter(u => !down.includes(u) && !busy.includes(u));

  // Utilization and estimated revenue (day rate × booked hours / workday), past 7 days and next 7
  const span = (from: string, days: number) => Array.from({ length: days }, (_, i) => addDays(from, i));
  const sumHours = (days: string[], filter: (b: any) => boolean = () => true) => bookings.filter(filter).reduce((n, b) => n + days.reduce((m, d) => m + Math.min(WORKDAY + 4, hoursOnDay(b.start_at, b.end_at, d)), 0), 0);
  const est = (days: string[], filter: (b: any) => boolean = () => true) => Math.round(bookings.filter(filter).reduce((n, b) => n + days.reduce((m, d) => m + Math.min(1.2, hoursOnDay(b.start_at, b.end_at, d) / WORKDAY) * (rate.get(b.unit_id) ?? 0), 0), 0));
  const past = span(wkAgo, 7), next = span(today, 7);
  const cap = (days: number) => Math.max(1, pUnits.length * days * WORKDAY);
  const pBook = (b: any) => powered.has(units.find(u => u.id === b.unit_id)?.type);
  const byCustomer = new Map<string, { name: string; value: number; id: string }>();
  for (const b of bookings) {
    if (!b.customer_id) continue;
    const v = next.reduce((m, d) => m + Math.min(1.2, hoursOnDay(b.start_at, b.end_at, d) / WORKDAY) * (rate.get(b.unit_id) ?? 0), 0);
    if (!v) continue;
    const c = byCustomer.get(b.customer_id) ?? { name: b.customer, value: 0, id: b.customer_id }; c.value += v; byCustomer.set(b.customer_id, c);
  }
  const perUnit = pUnits.map(u => ({ id: u.id, unit_no: u.unit_no, kind: kindOf(u), hours: Math.round(sumHours(past, b => b.unit_id === u.id)) })).sort((a, b) => a.hours - b.hours);

  // Jobs at risk: today/tomorrow without all their units or an operator; customer requests not yet scheduled
  const tomorrow = addDays(today, 1);
  const unitType = new Map(units.map(u => [u.id, u.type]));
  const atRisk = jobs.filter(j => j.req_date >= today && j.req_date <= tomorrow && !['complete', 'ticketed', 'invoiced'].includes(j.status)).map(j => {
    const needs: { type: string; qty: number }[] = JSON.parse(j.needs || '[]');
    const mine = bookings.filter(b => b.job_id === j.id);
    const open = needs.reduce((n, x) => n + Math.max(0, x.qty - mine.filter(b => unitType.get(b.unit_id) === x.type).length), 0);
    return { id: j.id, number: j.number, customer: j.customer, customer_id: j.customer_id, title: j.title, req_date: j.req_date, req_start: j.req_start, priority: j.priority, open, requested_by_customer_online: /customer portal/i.test(j.notes ?? "") };
  }).filter(j => j.open > 0).sort((a, b) => (b.priority === 'urgent' ? 1 : 0) - (a.priority === 'urgent' ? 1 : 0) || a.req_date.localeCompare(b.req_date) || a.req_start.localeCompare(b.req_start));

  // Compliance
  const expired = certs.filter(c => c.expires < today), expiring = certs.filter(c => c.expires >= today);
  const cvip = units.filter(u => u.cvip_expiry && u.cvip_expiry <= warn).map(u => ({ id: u.id, unit_no: u.unit_no, date: u.cvip_expiry, expired: u.cvip_expiry < today }));
  const service = pUnits.map(u => ({ u, s: serviceState(u, addDays(today, 7)) })).filter(x => x.s.blocked || x.s.warn).map(x => ({ id: x.u.id, unit_no: x.u.unit_no, why: x.s.blocked ?? x.s.warn, now: !!serviceState(x.u, today).blocked }));

  const open = opps.filter(o => !['won', 'lost'].includes(o.stage));
  const month = today.slice(0, 8) + '01';
  return {
    today, company: t.company.name,
    trucks: { total: pUnits.length, kinds: Object.fromEntries([...new Set(pUnits.map(kindOf))].map(k => [k, pUnits.filter(u => kindOf(u) === k).length])), busy: busy.length, idle: idle.map(u => ({ id: u.id, unit_no: u.unit_no, kind: kindOf(u) })), down: down.map(u => ({ id: u.id, unit_no: u.unit_no, kind: kindOf(u), why: unitStop(u, today),
      // Jobs still booked on it today or tomorrow: each needs a replacement truck.
      needs: u.status === 'active' ? [] : bookings.filter(b => b.unit_id === u.id && b.end_at > today + 'T00:00' && b.start_at < addDays(today, 2) + 'T00:00').map(b => ({ job: jobs.find(j => j.id === b.job_id), date: b.start_at.slice(0, 10) })).filter(x => x.job && !['complete', 'ticketed', 'invoiced'].includes(x.job.status)).map(x => ({ number: x.job.number as string, date: x.date })) })) },
    utilization: { past7: Math.round(sumHours(past, pBook) / cap(7) * 100), next7: Math.round(sumHours(next, pBook) / cap(7) * 100), quietest: perUnit.slice(0, 3), busiest: perUnit.slice(-3).reverse() },
    revenue: { past7: est(past), next7: est(next), fieldcap30: tickets?.total ?? 0, fieldcapTickets: tickets?.n ?? 0, topCustomers: [...byCustomer.values()].sort((a, b) => b.value - a.value).slice(0, 5).map(c => ({ ...c, value: Math.round(c.value) })) },
    jobs: { thisWeek: jobs.filter(j => j.req_date >= today).length, done7: jobs.filter(j => j.req_date < today && ['complete', 'ticketed', 'invoiced'].includes(j.status)).length, notTicketed: jobs.filter(j => j.req_date < today && j.status === 'complete').length, today: jobs.filter(j => j.req_date === today).length },
    atRisk: atRisk.slice(0, 8),
    compliance: { expired: expired.map(c => ({ person: c.person, person_id: c.person_id, name: c.name, date: c.expires })), expiring: expiring.sort((a, b) => a.expires.localeCompare(b.expires)).slice(0, 6).map(c => ({ person: c.person, person_id: c.person_id, name: c.name, date: c.expires })), cvip, service, documents: await docFacts(t) },
    people: { active: people?.n ?? 0, off: off.map(o => ({ id: o.person_id, name: o.name, reason: o.reason })) },
    sales: { openValue: open.reduce((n, o) => n + (o.value ?? 0), 0), open: open.length, wonMonth: opps.filter(o => o.stage === 'won' && (o.closed_at ?? '') >= month).reduce((n, o) => n + (o.value ?? 0), 0), overdue: open.filter(o => o.next_date && o.next_date < today).length },
    // "Field ticket FT-10020 started" was written in the oilfield's words; a heating company reads "Work order".
    recent: (await withEventLinks(db, events)).map((e: any) => ({ ...e, title: relabel(vocab(t.settings), String(e.title ?? '')) })),
    inbox: { open: mail.length, urgent: mail.filter(m => m.urgency === 'urgent').map(m => ({ id: m.id, subject: m.subject, from: m.from_name, action: m.action })), needsReply: mail.filter(m => m.needs_reply).length, requests: mail.filter(m => ['request', 'quote'].includes(m.category)).length },
    billing: await billingFacts(db, today).catch(() => null),
    safety: await safetyFacts(t).catch(() => null),
    time: await timeFacts(t).catch(() => null),
    finance: can(t.role, 'finance') ? await financeFacts(t).catch(() => null) : null,
    quotes: can(t.role, 'quotes') || can(t.role, 'jobs.write') ? await quoteFacts(t).catch(() => null) : null,
    rentals: can(t.role, 'rentals') ? await rentalFacts(t).catch(() => null) : null,
    reportsAwaiting: can(t.role, 'reports.approve') ? await db.prepare(`SELECT r.id, r.title, c.name customer FROM report_runs r LEFT JOIN customers c ON c.id=r.customer_id WHERE r.status='awaiting_approval' ORDER BY r.created_at DESC LIMIT 5`).all<any>().then(r => r.results).catch(() => []) : [],
    spend: { total30: Math.round(spend.reduce((n, x) => n + x.amount, 0)), flagged: spend.filter(x => x.flags && x.flags !== '[]').map(x => ({ person: x.person, merchant: x.merchant, amount: x.amount, when: x.posted_at, why: JSON.parse(x.flags).join('; ') })).slice(0, 6) },
  };
}

home.get('/', async c => {
  const t = need(c, 'home');
  const n = await homeNumbers(t);
  const calls = can(t.role, 'sms') ? await callsToReturn(c.env, t, isGuest(c.get('user'))) : null;
  const brief = await t.db.prepare('SELECT text, created_at FROM briefs WHERE company_id=? AND day=? AND role=?').bind(t.company.id, n.today, t.role).first<any>().catch(() => null);
  // Names and numbers inside the brief and the "Just happened" lines open their own pages (review finding 2).
  const links = await linksFor(t, [brief?.text, ...n.recent.map((e: any) => e.title), ...(n.rentals ? [...n.rentals.requests, ...n.rentals.overdue, ...n.rentals.dueToday].map((r: any) => `${r.item} ${r.who}`) : [])]);
  return c.json({ ...n, calls, brief, links });
});

/** The brief's facts without record ids: the model copied one into the text ("Truck 1 (u-ee6…397b)", ad shoot 2026-12-14).
 *  The ids stay in the page's own copy, where they open the records. */
export function withoutIds(v: any): any {
  if (Array.isArray(v)) return v.map(withoutIds);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'id' && !k.endsWith('_id')).map(([k, x]) => [k, withoutIds(x)]));
  return v;
}
/** He/she words the brief must not guess from a name. */
export const GENDERED = /\b(he|him|his|himself|she|her|hers|herself)\b/i;

home.post('/brief', async c => {
  const t = need(c, 'home');
  const n = await homeNumbers(t);
  // Demo guests get the day's brief written once; Refresh doesn't spend another AI call on it.
  if (isGuest(c.get('user'))) {
    const cached = await t.db.prepare('SELECT text, created_at FROM briefs WHERE company_id=? AND day=? AND role=?').bind(t.company.id, n.today, t.role).first<any>().catch(() => null);
    if (cached) return c.json({ ...cached, links: await linksFor(t, [cached.text]) });
  }
  const meter = newMeter();
  const { recent, ...rest } = n;
  // Calls nobody has returned yet: who (name or masked number) and what they said, never the full number.
  const facts = withoutIds({ ...rest, callsToReturn: can(t.role, 'sms') ? (await callsToReturn(c.env, t, true)).map(({ id, ...x }) => x) : undefined });
  // The server runs in UTC; morning/afternoon and "today" are the company's local time.
  const tz = t.company.timezone || 'America/Edmonton';
  const hour = Number(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  const dateLine = new Intl.DateTimeFormat('en-CA', { timeZone: tz, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date());
  // The decisions in the company's words: a heating company has vans, work orders and safety checks (studio, 2026-12-19).
  const v = vocab(t.settings);
  const decide = v.oil ? 'anyone overdue on a journey check-in comes first, then crews working with no hazard assessment, open incidents, jobs at risk, units down, expired tickets, finished work nobody ticketed, disputed field tickets'
    : `anyone overdue on a check-in comes first, then jobs under way with no safety check, open incidents, jobs at risk, ${v.vehicles} out of service, expired ${v.certs}, finished work with no ${v.workOrder}, disputed ${v.workOrders}`;
  const say = v.oil ? '' : ` ${NO_TRADE} This company calls its vehicles ${v.vehicles}, the record of finished work a ${v.workOrder}, safety cards ${v.certs}, the place it works from its ${v.yard}, and the check before work a ${v.safetyCheck}: never write ${['field ticket', 'ticketed', 'hazard assessment', 'FLHA', 'journey', 'swamper', 'CVIP', 'yard', 'truck', 'crew'].filter(w => w !== v.yard && w !== v.vehicle).join(', ')} unless the facts use the word. Leave out anything that is fine: never write that there is nothing overdue, missing or open.`;
  let text = '';
  try {
    const system = `Today is ${dateLine}. You write the ${hour < 12 ? 'morning' : 'afternoon'} brief for the owner of ${companyContext(t.company.name, t.settings)}. Use ONLY the JSON facts; never invent names, numbers or events. Exactly 5 bullets of at most 35 words each, most important first: what needs a decision today (${decide}), customer reports waiting for the owner's review, then money (revenue last 30 days, money owed and anything over 60 days late, units losing money, the next-30-day outlook with its range) and utilization, then sales. Name the specific units, people, jobs and customers. Dollar figures are estimates from day rates; say "about". No greeting, no preamble. Refer to people by name; never guess he/she from a name (use their name or "they"). Say "the last 30 days", never "last month". In the facts, "trucks" means every powered unit; each has a kind (Car, Pickup, Vac truck): call a unit by its unit number exactly as the facts write it, with its kind ("PU-7, the pickup"); never number units yourself ("unit 1"), and only call it a truck when its kind is one. Never write an id or code from the facts.${say}`;
    const ask = (messages: any[]) => claude(c.env, meter, 'sr-haiku', { max_tokens: 4000, thinking: { type: 'disabled' }, system, messages });
    const first: any[] = [{ role: 'user', content: JSON.stringify(facts) }];
    const r = await ask(first);
    text = r.content.filter((x: any) => x.type === 'text').map((x: any) => x.text).join('').trim();
    if (!text) throw new Error(`empty reply (${r.stop_reason}; ${r.content.map((x: any) => x.type).join(',')})`);
    // The model sometimes still writes "his crew" about someone it only knows by name. One rewrite, then keep whichever has none.
    if (GENDERED.test(text)) {
      const r2 = await ask([...first, { role: 'assistant', content: text }, { role: 'user', content: 'Rewrite the same 5 bullets with no he, him, his, she, her or hers. Use the person\'s name or "they". Change nothing else.' }]).catch(() => null);
      const t2 = r2?.content.filter((x: any) => x.type === 'text').map((x: any) => x.text).join('').trim();
      if (t2 && !GENDERED.test(t2)) text = t2;
    }
    // An amount the facts don't hold (added up by the AI, or made up) is asked for again once, then its line is left out.
    const odd = strayAmounts(text, numbersRead(JSON.stringify(facts)));
    if (odd.length) {
      const r3 = await ask([...first, { role: 'assistant', content: text }, { role: 'user', content: `${odd.join(', ')} ${odd.length === 1 ? 'is' : 'are'} not in the facts. Rewrite the same 5 bullets using only amounts exactly as the facts give them, and never add amounts up. Change nothing else.` }]).catch(() => null);
      const t3 = r3?.content.filter((x: any) => x.type === 'text').map((x: any) => x.text).join('').trim();
      text = withoutStrays(t3 && !GENDERED.test(t3) ? t3 : text, facts).text || text;
    }
  } catch (e) { throw new Error('The AI is busy right now. The numbers on the page are complete.'); }
  const now = new Date().toISOString();
  await t.db.prepare('INSERT OR REPLACE INTO briefs (company_id,day,role,text,numbers,created_at) VALUES (?,?,?,?,?,?)').bind(t.company.id, n.today, t.role, text, JSON.stringify(facts).slice(0, 20000), now).run();
  return c.json({ text, created_at: now, cost: meter.usd, links: await linksFor(t, [text]) });
});
