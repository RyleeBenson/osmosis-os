// What a quote offers and what signing one sets off (2026-12-16).
// Options: a quote can offer two to four ways to do the work (good, better, best). The customer switches between them and
// signs one. Until then the quote counts as the suggested option; after, as the one signed.
// After signing: whoever prepared the quote can have Ops make the job, hold the vehicles and draft the deposit invoice. That
// choice is theirs, made before the quote goes out, and each part needs the same permission as doing it by hand. Nothing here
// puts a person on a job or sends an invoice: a hold has no staff and the deposit is a draft.
import { roundRate, roundTo, sym, cur, HOME } from './currency';
import { sha256 } from '../auth';
import { can, type Tenant } from './tenant';
import { localToday } from './sample';
import { logEvent } from './timeline';
import { priceList } from './tickets';
import { depositOk, isGst5, taxOf, taxOn, whyNoDeposit, type Tax } from './tax';
import { addDays } from './finance';
import { checkNeeds, companyTypes, startType, type UnitNeed } from './unitneeds';
import { checkBooking } from './rules';
import { draftDeposit, dollars } from './deposits';
import { payRates, paySettings, hourlyCost } from './timesheets';
import { typed, words } from '../asktext';

const nowIso = () => new Date().toISOString();
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
const str = typed;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const money = (n: number) => roundTo(n);
const within = (v: unknown, lo: number, hi: number, d: number) => Math.min(hi, Math.max(lo, num(v) || d));
export const hoursOf = (v: unknown) => within(v, 1, 24, 8);
export const daysOf = (v: unknown) => Math.floor(within(v, 1, 60, 1));
const HOLD_DAYS = 14;   // the longest the board takes as one stretch

export interface Line { price_item_id: string | null; code: string; label: string; kind: string; uom: string; qty: number; rate: number; book_rate: number | null; amount: number }
export interface QuoteOption { id: string; name: string; blurb: string; best: boolean; hours: number; days: number; needs: UnitNeed[]; lines: Line[] }
export interface OnSign { job: boolean; hold: boolean; deposit_pct: number }
export interface Step { step: 'job' | 'hold' | 'deposit'; ok: boolean; text: string; url?: string }

export const cleanLines = (lines: unknown): Line[] => (Array.isArray(lines) ? lines : []).slice(0, 60).map((l: any) => {
  const qty = Math.max(0, num(l?.qty)), rate = Math.max(0, num(l?.rate));
  return { price_item_id: l?.price_item_id ?? null, code: str(l?.code, 30), label: str(l?.label, 120) || 'Item', kind: str(l?.kind, 20) || 'equipment', uom: str(l?.uom, 10) || 'hr', qty, rate, book_rate: l?.book_rate == null ? null : num(l.book_rate), amount: money(qty * rate) };
});
const dayName = (d: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${d}T12:00:00Z`));
/** The total is always the subtotal and the tax as they print, so a page never adds up a cent out. */
export const totalsOf = (lines: { qty: number; rate: number }[], tax: Tax) => { const subtotal = money(lines.reduce((n, l) => n + l.qty * l.rate, 0)), gst = taxOn(subtotal, tax); return { subtotal, gst, total: money(subtotal + gst) }; };

/** None, or two to four. Exactly one is suggested. */
export async function cleanOptions(db: D1Database, raw: unknown, had: QuoteOption[] = []): Promise<QuoteOption[]> {
  const list = Array.isArray(raw) ? raw.filter(x => x && typeof x === 'object') : []; if (!list.length) return [];
  if (list.length === 1) throw new Error('Give the customer at least two options, or none.');
  if (list.length > 4) throw new Error('Four options is the most a quote can have.');
  const out: QuoteOption[] = [], ids = new Set<string>(), names = new Set<string>();
  for (const [i, o] of (list as any[]).entries()) {
    const name = str(o.name, 40) || ['Good', 'Better', 'Best', 'Other'][i], low = name.toLowerCase();
    if (names.has(low)) throw new Error(`Two options are called ${name}. Give each its own name.`); names.add(low);
    let id = /^o[0-9a-f]{6}$/.test(o.id ?? '') && !ids.has(o.id) ? o.id as string : `o${crypto.randomUUID().replace(/-/g, '').slice(0, 6)}`; while (ids.has(id)) id = `o${crypto.randomUUID().replace(/-/g, '').slice(0, 6)}`; ids.add(id);
    out.push({ id, name, blurb: words(o.blurb), best: o.best === true, hours: hoursOf(o.hours), days: daysOf(o.days), needs: await checkNeeds(db, o.needs, 10, had.find(h => h.id === o.id)?.needs ?? []), lines: cleanLines(o.lines) });
  }
  const best = out.findIndex(o => o.best), at = best >= 0 ? best : Math.floor((out.length - 1) / 2);
  return out.map((o, i) => ({ ...o, best: i === at }));
}
/** The option the quote stands for right now: the one signed, or the one suggested. */
export const standing = (options: QuoteOption[], chosen: string) => options.find(o => o.id === chosen) ?? options.find(o => o.best) ?? options[0] ?? null;

// ---------------- what happens when it is signed ----------------
export const signDefault = (t: Tenant): OnSign => tidyOnSign((t.settings as any).quoteSign);
export const tidyOnSign = (v: any): OnSign => { const hold = v?.hold === true; return { job: hold || v?.job === true, hold, deposit_pct: Math.min(100, Math.max(0, Math.round(num(v?.deposit_pct)))) }; };
const NEEDS: [keyof OnSign, string, string][] = [['job', 'jobs.write', 'make jobs'], ['hold', 'book', 'book units'], ['deposit_pct', 'billing', 'make invoices']];
/** Anyone may turn a part off. Turning one on takes the permission to do it by hand, or the owner having set it for every quote. */
export function checkOnSign(t: Tenant, want: OnSign, had: OnSign) {
  const usual = signDefault(t);
  for (const [k, perm, what] of NEEDS) if (want[k] && want[k] !== had[k] && want[k] !== usual[k] && !can(t.role, perm)) throw Object.assign(new Error(`Your role can't ${what}, so someone who can has to turn that on for this quote.`), { status: 403 });
  return want;
}

/** Everything the customer agrees to, in a fixed order, and its SHA-256. The page sends the hash back with the signature, so a
 *  quote that changed while it was open is never signed by mistake. */
export async function sealOf(view: any) {
  const line = (l: any) => [l.label, l.qty, l.uom, l.rate, l.amount];
  const terms = { number: view.number, title: view.title, scope: view.scope, customer: view.customer, site: view.site ?? '', lsd: view.lsd ?? '', start: view.est_date, valid_until: view.valid_until, deposit_pct: view.deposit_pct ?? 0,
    options: view.options.length ? view.options.map((o: any) => ({ id: o.id, name: o.name, blurb: o.blurb, days: o.days, hours: o.hours, lines: o.lines.map(line), subtotal: o.subtotal, gst: o.gst, total: o.total })) : [{ id: '', lines: view.lines.map(line), subtotal: view.subtotal, gst: view.gst, total: view.total }],
    // Only for other taxes, so every quote signed or opened before owners could set theirs keeps the fingerprint it had.
    ...(view.tax && !isGst5(view.tax) ? { tax: [view.tax.name, view.tax.rate] } : {}), ...(cur() === HOME ? {} : { currency: cur() }) };
  return { terms, hash: await sha256(JSON.stringify(terms)) };
}

/** The job from an accepted quote. A prospect becomes a customer, and quoted rates that differ from the price book become that
 *  customer's, so the work orders price the way the quote did. Asking twice gives the same job. */
export async function makeJob(t: Tenant, q: any): Promise<{ job_id: string; number: string; already: boolean; rates: string[] }> {
  const db = t.db, today = localToday(t.company.timezone), jid = `j-${crypto.randomUUID().slice(0, 8)}`;
  // Claimed first, so two people pressing at once can't make two jobs.
  const took = await db.prepare(`UPDATE quotes SET job_id=?, updated_at=? WHERE id=? AND job_id IS NULL AND status='accepted'`).bind(jid, nowIso(), q.id).run();
  if (!took.meta.changes) {
    const now = await db.prepare('SELECT q.job_id, q.status, j.number FROM quotes q LEFT JOIN jobs j ON j.id=q.job_id WHERE q.id=?').bind(q.id).first<any>();
    if (now?.job_id) return { job_id: now.job_id, number: now.number ?? '', already: true, rates: [] };
    throw new Error('The customer hasn’t accepted this quote yet.');
  }
  try {
    let customer = q.customer_id;
    if (!customer) {   // a prospect: becomes a customer now
      const o = await db.prepare('SELECT * FROM opportunities WHERE id=?').bind(q.opportunity_id).first<any>(); if (!o) throw new Error('The deal this quote was for is gone, so there is no customer to make the job for.');
      customer = o.customer_id;
      if (!customer) {
        customer = `cu-${String(o.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}-${crypto.randomUUID().slice(0, 4)}`;
        await db.prepare(`INSERT INTO customers (id,name,operator_key,msa_status,rate_note,billing_email,notes,created_at) VALUES (?,?,?,'none','','',?,?)`).bind(customer, o.name, o.operator_key ?? '', `Won from quote ${q.number}.`, nowIso()).run();
        await db.batch([db.prepare('UPDATE opportunities SET customer_id=? WHERE id=?').bind(customer, o.id), db.prepare('UPDATE contacts SET customer_id=? WHERE opportunity_id=?').bind(customer, o.id)]);
        await logEvent(db, { kind: 'created', actor: t.actor, title: `${o.name} is now a customer (quote ${q.number} accepted)`, links: [['customer', customer]] });
      }
      await db.prepare('UPDATE quotes SET customer_id=? WHERE id=?').bind(customer, q.id).run();
    }
    // Quoted rates that differ from the price book become this customer's rates.
    const book = await priceList(db, customer), st: D1PreparedStatement[] = [], changed: string[] = [], done = new Set<string>();
    for (const l of q.lines) {
      if (!l.code || done.has(l.code)) continue; done.add(l.code);
      const cur = book.find((p: any) => p.code === l.code);
      if (cur && Math.abs(cur.rate - l.rate) < 0.005) continue;
      st.push(db.prepare(`DELETE FROM price_items WHERE customer_id=? AND code=?`).bind(customer, l.code));
      st.push(db.prepare('INSERT INTO price_items (id,customer_id,code,label,kind,unit_type,uom,rate,active,sample,created_at) VALUES (?,?,?,?,?,?,?,?,1,0,?)').bind(nid('pi'), customer, l.code, `${l.label} (quote ${q.number})`, l.kind, cur?.unit_type ?? '', l.uom, l.rate, nowIso()));
      changed.push(`${l.code} ${sym()}${l.rate}`);
    }
    if (st.length) await db.batch(st);
    const needs = await checkNeeds(db, q.needs.length ? q.needs : [{ type: startType(await companyTypes(db)), qty: 1 }], 10, q.needs), dated = q.est_date && q.est_date >= today;
    const option = standing(q.options, q.chosen), notes = [`From quote ${q.number}${option ? `, ${option.name} option` : ''}, accepted by ${q.accepted_name}.`, q.days > 1 ? `Quoted for ${q.days} days.` : '', dated ? '' : 'No start day was agreed on the quote.'].filter(Boolean).join(' ');
    let number = '';
    for (let tries = 0; ; tries++) {
      const r = await db.prepare(`SELECT MAX(CAST(SUBSTR(number,3) AS INTEGER)) n FROM jobs WHERE number LIKE 'J-%'`).first<{ n: number }>(); number = `J-${(r?.n ?? 24000) + 1}`;
      const now = nowIso();
      try {
        await db.prepare(`INSERT INTO jobs (id,number,customer_id,site_id,title,scope,status,priority,req_date,req_start,hours,needs,crew_size,contact_id,po,notes,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,'requested','normal',?,'07:00',?,?,1,?,?,?,?,?,?)`)
          .bind(jid, number, customer, q.site_id, q.title, q.scope, dated ? q.est_date : addDays(today, 1), q.hours, JSON.stringify(needs), q.contact_id, q.po, notes, t.actor, now, now).run(); break;
      } catch (e: any) { if (tries >= 3 || !/unique|duplicate/i.test(e.message)) throw e; }
    }
    await db.prepare(`UPDATE invoices SET job_id=?, customer_id=? WHERE quote_id=? AND kind='deposit' AND job_id IS NULL`).bind(jid, customer, q.id).run();
    await logEvent(db, { kind: 'created', actor: t.actor, title: `${number} made from quote ${q.number}: ${q.title}`, body: changed.length ? `Customer rates set from the quote: ${changed.join(', ')}` : 'Price book rates unchanged', links: [['job', jid], ['customer', customer], ['site', q.site_id]] });
    return { job_id: jid, number, already: false, rates: changed };
  } catch (e) { await db.prepare('UPDATE quotes SET job_id=NULL WHERE id=? AND job_id=?').bind(q.id, jid).run(); throw e; }
}

/** Puts the units the customer signed for on the board for those days, with no staff. Only units that are free and fit to go: the
 *  same rules as booking by hand. What can't be held is said, not forced. */
export async function holdUnits(t: Tenant, q: any, jobId: string): Promise<{ ok: boolean; text: string }> {
  const db = t.db, today = localToday(t.company.timezone);
  const job = await db.prepare('SELECT id, number, needs, status, customer_id FROM jobs WHERE id=?').bind(jobId).first<any>(); if (!job) throw new Error('Make the job first.');
  if (!['requested', 'scheduled'].includes(job.status)) throw new Error(`${job.number} has already moved on, so nothing was held.`);
  if (!q.est_date) return { ok: false, text: 'The quote has no start day, so no units are held.' };
  if (q.est_date < today) return { ok: false, text: `The start day on the quote (${q.est_date}) has passed, so no units are held.` };
  if (q.days > HOLD_DAYS) return { ok: false, text: `The work is ${q.days} days. Units can be held for up to ${HOLD_DAYS}, so book this one on the board.` };
  if (await db.prepare('SELECT 1 FROM bookings WHERE job_id=?').bind(jobId).first()) return { ok: true, text: `${job.number} already has units on the board.` };
  const needs = JSON.parse(job.needs || '[]') as UnitNeed[], types = await companyTypes(db), start = (n: number) => `${addDays(q.est_date, n)}T07:00`;
  const end = (n: number) => new Date(Date.parse(start(n) + ':00Z') + q.hours * 3600_000).toISOString().slice(0, 16);
  const held: string[] = [], short: string[] = [], st: D1PreparedStatement[] = [], links: [any, string][] = [];
  for (const need of needs) {
    const label = types.find(x => x.code === need.type)?.label ?? need.type, units = (await db.prepare(`SELECT id, unit_no FROM units WHERE type=? AND status='active' ORDER BY unit_no`).bind(need.type).all<any>()).results;
    const free: { id: string; unit_no: string; warns: number }[] = [];
    for (const u of units) {
      const cs = await checkBooking(db, t.settings, { unit_id: u.id, job_id: jobId, kind: 'job', start_at: start(0), end_at: end(q.days - 1) });
      if (!cs.some(x => x.level === 'block')) free.push({ ...u, warns: cs.length });
    }
    const take = free.sort((a, b) => a.warns - b.warns).slice(0, need.qty);
    for (const u of take) {
      held.push(u.unit_no); links.push(['unit', u.id]);
      for (let n = 0; n < q.days; n++) st.push(db.prepare(`INSERT INTO bookings (id,unit_id,job_id,kind,start_at,end_at,note,created_by,created_at) VALUES (?,?,?,'job',?,?,?,?,?)`).bind(nid('bk'), u.id, jobId, start(n), end(n), `Held when quote ${q.number} was signed. Check the day and add the team.`, t.actor, nowIso()));
    }
    if (take.length < need.qty) short.push(`${need.qty - take.length}× ${label}`);
  }
  if (st.length) await db.batch(st);
  // The job stays "requested": a unit is held, but nobody here has confirmed the day or put a team on it.
  const when = q.days > 1 ? `${dayName(q.est_date)} to ${dayName(addDays(q.est_date, q.days - 1))}` : dayName(q.est_date);
  if (held.length) await logEvent(db, { kind: 'booked', actor: t.actor, title: `${held.join(', ')} held on ${job.number}, no staff yet`, body: `${when} · quote ${q.number} signed`, links: [...links, ['job', jobId], ['customer', job.customer_id]] });
  const none = short.length ? `Not held: ${short.join(', ')}, nothing free ${when}.` : '';
  return held.length ? { ok: !short.length, text: [`${held.join(', ')} held ${when}. No staff yet: the office picks the people.`, none].filter(Boolean).join(' ') } : { ok: false, text: none || `${job.number} doesn't ask for any units.` };
}

export async function deposit(t: Tenant, q: any, pct: number) {
  if (!q.customer_id) throw new Error('This is still a prospect. Make the job first: that adds the customer to invoice.');
  const tax = taxOf(q); if (!depositOk(tax)) throw new Error(whyNoDeposit(tax));
  return draftDeposit(t, q, pct, q.subtotal, tax);
}

/** Runs what the quote asked for, one part at a time. A part that fails never undoes the signature: it is written down with the reason. */
export async function afterSigning(t: Tenant, q: any, may: (perm: string) => boolean): Promise<Step[]> {
  const want = tidyOnSign(q.on_sign), out: Step[] = [];
  const part = async (step: Step['step'], perm: string, run: () => Promise<Omit<Step, 'step'>>) => {
    if (!may(perm)) { out.push({ step, ok: false, text: step === 'job' ? 'The job still has to be made by someone who can make jobs.' : step === 'hold' ? 'Units still have to be held by someone who books them.' : 'The deposit invoice still has to be made by someone who invoices.' }); return; }
    try { out.push({ step, ...await run() }); } catch (e: any) { console.error('after signing', q.number, step, e); out.push({ step, ok: false, text: String(e?.status && e.status >= 500 ? 'Something went wrong. Try it from this page.' : e.message).slice(0, 300) }); }
  };
  if (want.job) await part('job', 'jobs.write', async () => { const j = await makeJob(t, q); q.job_id = j.job_id; const row = await t.db.prepare('SELECT customer_id FROM quotes WHERE id=?').bind(q.id).first<any>(); q.customer_id = row?.customer_id ?? q.customer_id; return { ok: true, text: `Job ${j.number} made.`, url: `/jobs/${j.job_id}` }; });
  if (want.hold) await part('hold', 'book', async () => q.job_id ? { ...await holdUnits(t, q, q.job_id), url: `/jobs/${q.job_id}` } : { ok: false, text: 'No job yet, so no units are held.' });
  if (want.deposit_pct) await part('deposit', 'billing', async () => { const d = await deposit(t, q, want.deposit_pct); return { ok: true, text: `Draft deposit invoice ${d.number} for ${dollars(d.amount)}. Read it, then send it.`, url: `/invoices/${d.id}` }; });
  await keepSteps(t.db, q.id, out);
  return out;
}
/** One result for each part, the newest one. */
export async function keepSteps(db: D1Database, id: string, steps: Step[]) {
  if (!steps.length) return;
  const row = await db.prepare('SELECT after_sign FROM quotes WHERE id=?').bind(id).first<any>(); let had: Step[] = []; try { had = JSON.parse(row?.after_sign || '[]'); } catch { /* start again */ }
  await db.prepare('UPDATE quotes SET after_sign=? WHERE id=?').bind(JSON.stringify([...had.filter(h => !steps.some(s => s.step === h.step)), ...steps]), id).run();
}

// ---------------- what it costs us (owner and office only) ----------------
/** A quick look at margin for each option: people on the units at the average wage, and what each unit costs a day. It leaves out
 *  fuel, materials and disposal, and says so, because the quote doesn't know them. */
async function costBasis(t: Tenant) {
  const db = t.db, pay = paySettings(t);
  const [rates, people, types, units] = await Promise.all([payRates(db), db.prepare(`SELECT id FROM people WHERE status='active'`).all<any>().then(r => new Set(r.results.map(x => x.id as string))),
    db.prepare('SELECT code, label, crew_size, powered FROM unit_types ORDER BY sort, label').all<any>().then(r => new Map(r.results.map(x => [x.code as string, x]))), db.prepare(`SELECT type, AVG(daily_cost) cost FROM units WHERE status<>'retired' AND daily_cost>0 GROUP BY type`).all<any>().then(r => new Map(r.results.map(x => [x.type as string, Number(x.cost)])))]);
  const wages = [...rates].filter(([id]) => people.has(id)).map(([, r]) => hourlyCost(r, pay)).filter((x): x is number => !!x), wage = wages.length ? wages.reduce((a, b) => a + b, 0) / wages.length : 0, burden = num((t.settings as any).labourBurden);
  return { types, units, wage, burden, people: wages.length };
}
/** What a unit and its staff cost us, for Ask: the figures costOf works from. */
export async function costList(t: Tenant) {
  const { types, units, wage, burden, people } = await costBasis(t);
  return { average_wage_per_hour: wage ? roundRate(wage) : null, people_with_pay: people, burden_percent: burden, not_counted: 'fuel, materials, disposal', units: [...types.values()].map(x => ({ type: x.label, crew: x.powered ? Number(x.crew_size) || 1 : 0, unit_cost_per_day: units.has(x.code) ? money(units.get(x.code)!) : null })) };
}
export async function costOf(t: Tenant, picks: { id: string; needs: UnitNeed[]; hours: number; days: number; subtotal: number }[]) {
  const { types, units, wage, burden } = await costBasis(t);
  return picks.map(p => {
    const missing: string[] = []; let labour = 0, equipment = 0;
    for (const n of p.needs) {
      const crew = types.get(n.type)?.powered ? Number(types.get(n.type)?.crew_size) || 1 : 0, cost = units.get(n.type);
      labour += n.qty * crew * p.hours * p.days * wage * (1 + burden / 100); if (cost) equipment += n.qty * cost * p.days; else missing.push('a daily cost on the units');
    }
    if (!wage) missing.push('pay rates'); if (!p.needs.length) missing.push('the units it needs');
    const cost = money(labour + equipment);
    return { id: p.id, labour: money(labour), equipment: money(equipment), cost, left: money(p.subtotal - cost), pct: p.subtotal ? Math.round((p.subtotal - cost) / p.subtotal * 100) : null, missing: [...new Set(missing)] };
  });
}
