// Quotes. Built from the price book (the customer's own rates win), sent to a customer contact with a private link,
// accepted with a typed name (signature optional) or declined with a reason, then turned into the job in one click:
// the job carries the scope, day, hours and trucks, and quoted rates that differ from the price book become that
// customer's rates, so the field tickets price the way the quote did. A prospect becomes a customer on that click.
// Options to switch between, signing and what follows it: quotesign.ts (2026-12-16).
import { dollars } from './deposits';
import { Hono, type Context } from 'hono';
import { keepVersion } from './versions';
import type { Env, User } from '../env';
import { need, can, DEFAULT_SETTINGS, type Tenant } from './tenant';
import { localToday } from './sample';
import { sampleKind } from './sample-service';
import { logEvent } from './timeline';
import { priceList } from './tickets';
import { addDays } from './finance';
import { checkNeeds } from './unitneeds';
import { money, hoursOf, daysOf, cleanLines, cleanOptions, totalsOf, standing, tidyOnSign, signDefault, checkOnSign, sealOf, makeJob, holdUnits, deposit, afterSigning, keepSteps, costOf, costList, type Line, type QuoteOption, type Step } from './quotesign';
import { currentUser, sha256 } from '../auth';
import { allow } from '../guest';
import { sendEmail, shell, esc } from '../email';
import { pushToUser } from '../push';
import { publicOrigin } from './calendar';
import { realInbox } from './reports';
import { companyDb } from '../db/companies';
import { typed, words } from '../asktext';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const quotes = new Hono<Ctx>();
export const portalQuotes = new Hono<Ctx>();
export const quoteLink = new Hono<{ Bindings: Env }>();
const nowIso = () => new Date().toISOString();
const nid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
const str = typed;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const parse = (v: unknown, d: any) => { try { return JSON.parse(String(v || '')) ?? d; } catch { return d; } };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const QUOTE_STATUS: Record<string, string> = { draft: 'Draft', sent: 'Waiting on customer', accepted: 'Accepted', declined: 'Declined', void: 'Void', expired: 'Expired' };
const shown = (q: any, today: string) => q.status === 'sent' && q.valid_until < today ? 'expired' : q.status;

async function nextQuoteNumber(db: D1Database) {
  const r = await db.prepare(`SELECT MAX(CAST(SUBSTR(number,3) AS INTEGER)) n FROM quotes WHERE number LIKE 'Q-%'`).first<{ n: number }>();
  return `Q-${(r?.n ?? 3000) + 1}`;
}
async function full(db: D1Database, id: string) {
  const q = await db.prepare(`SELECT q.*, COALESCE(c.name, o.name) customer, c.name customer_name, o.name opportunity, o.operator_key, s.name site, s.lsd, ct.name contact, ct.email contact_email, j.number job_number FROM quotes q LEFT JOIN customers c ON c.id=q.customer_id LEFT JOIN opportunities o ON o.id=q.opportunity_id LEFT JOIN sites s ON s.id=q.site_id LEFT JOIN contacts ct ON ct.id=q.contact_id LEFT JOIN jobs j ON j.id=q.job_id WHERE q.id=? OR q.number=?`).bind(id, id).first<any>();
  if (!q) return null;
  const options: QuoteOption[] = parse(q.options, []), on = standing(options, q.chosen);
  // With options, the lines are the ones on the option it stands for. quote_lines keeps a copy for older readers.
  const lines: any[] = on ? on.lines : (await db.prepare('SELECT * FROM quote_lines WHERE quote_id=? ORDER BY sort').bind(q.id).all<any>()).results;
  return { ...q, needs: on ? on.needs : parse(q.needs, []), hours: on ? on.hours : q.hours, days: on ? on.days : q.days, options, lines, on_sign: tidyOnSign(parse(q.on_sign, {})), signed: parse(q.signed, null), after_sign: parse(q.after_sign, []) as Step[] };
}
/** The time of a save, with extra digits so two saves in the same millisecond never look like one. */
const stampNow = () => nowIso().replace('Z', String(Math.floor(Math.random() * 1e6)).padStart(6, '0') + 'Z');
/** A copy of the lines beside the quote. `stamp` is the save it belongs to: if that save didn't land, neither do its lines. */
const lineRows = (db: D1Database, quoteId: string, lines: Line[], stamp: string) => { const mine = 'EXISTS (SELECT 1 FROM quotes WHERE id=? AND updated_at=?)';
  return [db.prepare(`DELETE FROM quote_lines WHERE quote_id=? AND ${mine}`).bind(quoteId, quoteId, stamp),
    ...lines.map((l, i) => db.prepare(`INSERT INTO quote_lines (id,quote_id,price_item_id,code,label,kind,uom,qty,rate,amount,book_rate,sort) SELECT CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS DOUBLE PRECISION),CAST(? AS DOUBLE PRECISION),CAST(? AS DOUBLE PRECISION),CAST(? AS DOUBLE PRECISION),CAST(? AS INTEGER) WHERE ${mine}`).bind(nid('ql'), quoteId, l.price_item_id, l.code, l.label, l.kind, l.uom, l.qty, l.rate, l.amount, l.book_rate, i, quoteId, stamp))]; };
/** One save for everything the quote says, and only while it is still the version this was built from and not yet answered. A
 *  signature and an edit at the same moment: whichever lands first stands, and the other is told. */
async function save(db: D1Database, q: { id: string; updated_at: string }, set: Record<string, unknown>, what: { lines?: Line[]; options?: QuoteOption[] }) {
  const on = what.options?.length ? standing(what.options, '')! : null, lines = on ? on.lines : what.lines, stamp = stampNow();
  const v = { ...set, ...(what.options ? { options: JSON.stringify(what.options) } : {}), ...(on ? { needs: JSON.stringify(on.needs), hours: on.hours, days: on.days } : {}), ...(lines ? totalsOf(lines) : {}), updated_at: stamp };
  const r = await db.batch([db.prepare(`UPDATE quotes SET ${Object.keys(v).map(k => `${k}=?`).join(', ')} WHERE id=? AND updated_at=? AND status IN ('draft','sent')`).bind(...Object.values(v), q.id, q.updated_at), ...(lines ? lineRows(db, q.id, lines, stamp) : [])]);
  if (!r[0].meta.changes) throw Object.assign(new Error('Someone changed or answered this quote just now. Reload to see it, then make your change.'), { status: 409 });
  return stamp;
}
const shut = (l: any) => ({ label: l.label, qty: l.qty, uom: l.uom, rate: l.rate, amount: l.amount });
/** What the customer's page gets, built field by field. `seal` is the fingerprint of what they are agreeing to. */
async function publicView(q: any, today: string) {
  const v = { number: q.number, title: q.title, scope: q.scope, customer: q.customer, site: q.site, lsd: q.lsd, est_date: q.est_date, valid_until: q.valid_until, status: shown(q, today), status_label: QUOTE_STATUS[shown(q, today)], days: q.days, hours: q.hours, lines: q.lines.map(shut), subtotal: q.subtotal, gst: q.gst, total: q.total,
    options: (q.options as QuoteOption[]).map(o => ({ id: o.id, name: o.name, blurb: o.blurb, best: o.best, days: o.days, hours: o.hours, lines: o.lines.map(shut), ...totalsOf(o.lines) })), chosen: q.chosen || '', deposit_pct: q.on_sign.deposit_pct,
    accepted_name: q.accepted_name, accepted_at: q.accepted_at, po: q.po, signature: q.status === 'accepted' ? q.signature || '' : '', record: q.signed?.hash ?? '' };
  return { ...v, seal: (await sealOf(v)).hash };
}

// ---------------- who opened it ----------------
const NOW_FOR = 45_000;   // the page reports every 15 seconds while it is on screen
const lookAt = (rows: any[], options: QuoteOption[], open: boolean) => {
  const name = (id: string) => options.find(o => o.id === id)?.name ?? '', last = [...rows].sort((a, b) => b.last_at.localeCompare(a.last_at))[0];
  const live = open && !!last && Date.now() - Date.parse(last.last_at) < NOW_FOR, secs = new Map<string, number>();
  for (const r of rows) for (const [k, n] of Object.entries(parse(r.seconds, {}))) secs.set(k, (secs.get(k) ?? 0) + num(n));
  return { times: rows.length, first_at: rows.map(r => r.first_at).sort()[0] ?? '', last_at: last?.last_at ?? '', on_now: live, option: last ? name(last.option_id) : '', seconds: options.map(o => ({ id: o.id, name: o.name, seconds: Math.round(secs.get(o.id) ?? 0) })) };
};

// ---------------- staff ----------------
quotes.get('/', async c => {
  const t = need(c, 'quotes'); const today = localToday(t.company.timezone);
  const rows = (await t.db.prepare(`SELECT q.id, q.number, q.title, q.status, q.total, q.valid_until, q.est_date, q.sent_at, q.accepted_at, q.job_id, q.customer_id, q.opportunity_id, q.created_by, q.created_at, q.options, q.chosen, q.subtotal, COALESCE(c.name, o.name) customer, j.number job_number, (SELECT i.number FROM invoices i WHERE i.quote_id=q.id AND i.kind='deposit' AND i.status<>'void' LIMIT 1) deposit_invoice FROM quotes q LEFT JOIN customers c ON c.id=q.customer_id LEFT JOIN opportunities o ON o.id=q.opportunity_id LEFT JOIN jobs j ON j.id=q.job_id ${c.req.query('customer') ? 'WHERE q.customer_id=?' : ''} ORDER BY q.created_at DESC LIMIT 300`).bind(...(c.req.query('customer') ? [c.req.query('customer')] : [])).all<any>()).results;
  const views = new Map<string, any[]>(); if (rows.length) for (const v of (await t.db.prepare(`SELECT quote_id, option_id, seconds, first_at, last_at FROM quote_views WHERE quote_id IN (${rows.map(() => '?').join(',')})`).bind(...rows.map(q => q.id)).all<any>()).results) views.set(v.quote_id, [...(views.get(v.quote_id) ?? []), v]);
  const list = rows.map(({ options: raw, ...q }) => { const options: QuoteOption[] = parse(raw, []), l = lookAt(views.get(q.id) ?? [], options, q.status === 'sent');
    return { ...q, status: shown(q, today), status_label: QUOTE_STATUS[shown(q, today)], options: options.length, option_names: options.map(o => o.name).join(', '), signed_option: options.find(o => o.id === q.chosen)?.name ?? '', opened_times: l.times, last_opened: l.last_at, looking_at: l.option, on_screen_now: l.on_now }; });
  const sum = (s: string) => list.filter(q => q.status === s).reduce((n, q) => n + q.total, 0);
  return c.json({ today, quotes: list, totals: { waiting: money(sum('sent')), accepted_not_booked: money(list.filter(q => q.status === 'accepted' && !q.job_id).reduce((n, q) => n + q.total, 0)), won_90: money(list.filter(q => q.status === 'accepted' && q.accepted_at >= addDays(today, -90)).reduce((n, q) => n + q.total, 0)) } });
});
quotes.get('/:id', async c => {
  const t = need(c, 'quotes'); const today = localToday(t.company.timezone);
  const q = await full(t.db, c.req.param('id')); if (!q) throw Object.assign(new Error('Quote not found'), { status: 404 });
  const book = await priceList(t.db, q.customer_id ?? '');
  const sites = q.customer_id ? (await t.db.prepare('SELECT id, name, lsd FROM sites WHERE customer_id=? ORDER BY name').bind(q.customer_id).all<any>()).results : [];
  const contacts = (await t.db.prepare(`SELECT id, name, role, email FROM contacts WHERE ${q.customer_id ? 'customer_id=?' : 'opportunity_id=?'} ORDER BY name`).bind(q.customer_id ?? q.opportunity_id ?? '').all<any>()).results;
  return c.json({ ...q, status: shown(q, today), status_label: QUOTE_STATUS[shown(q, today)], link: q.approval_token ? `${publicOrigin(c.req.url)}/q/${encodeURIComponent(q.approval_token)}` : null, book, sites, contacts, today, approval_token: undefined, looks: await looks(t.db, q), signs: { usual: signDefault(t), may: { job: can(t.role, 'jobs.write'), hold: can(t.role, 'book'), deposit_pct: can(t.role, 'billing') } },
    deposit: (await t.db.prepare(`SELECT id, number, status, total FROM invoices WHERE quote_id=? AND kind='deposit' AND status<>'void'`).bind(q.id).first<any>()) ?? null,
    // Pay is for the owner and office, so nobody else gets what the work costs us.
    costs: can(t.role, 'payroll') ? await costOf(t, q.options.length ? q.options.map((o: QuoteOption) => ({ ...o, subtotal: totalsOf(o.lines).subtotal })) : [{ id: '', needs: q.needs, hours: q.hours, days: q.days, subtotal: q.subtotal }]) : null });
});
const looks = async (db: D1Database, q: any) => lookAt((await db.prepare('SELECT option_id, seconds, first_at, last_at FROM quote_views WHERE quote_id=?').bind(q.id).all<any>()).results, q.options, q.status === 'sent');
/** The quote page asks this while it is open, to show what the customer has on screen. */
/** Wages and unit costs behind a quote's margin. Pay, so the owner and office only. */
quotes.get('/costs/basis', async c => c.json(await costList(need(c, 'payroll'))));
quotes.get('/:id/looks', async c => { const t = need(c, 'quotes'), q = await full(t.db, c.req.param('id')); if (!q) throw Object.assign(new Error('Quote not found'), { status: 404 }); return c.json({ ...await looks(t.db, q), status: shown(q, localToday(t.company.timezone)), updated_at: q.updated_at }); });
quotes.post('/', async c => {
  const t = need(c, 'quotes'); const db = t.db; const today = localToday(t.company.timezone);
  const b = await c.req.json<any>();
  let customer = b.customer_id || null, opp = b.opportunity_id || null;
  if (customer && !(await db.prepare('SELECT 1 FROM customers WHERE id=?').bind(customer).first())) throw new Error('Unknown customer.');
  if (opp) { const o = await db.prepare('SELECT id, customer_id FROM opportunities WHERE id=?').bind(opp).first<any>(); if (!o) throw new Error('Unknown deal.'); customer ||= o.customer_id; }
  if (!customer && !opp) throw new Error('Pick the customer or deal.');
  if (Array.isArray(b.needs)) b.needs = await checkNeeds(db, b.needs);
  const options = await cleanOptions(db, b.options), usual = signDefault(t), onSign = b.on_sign ? checkOnSign(t, tidyOnSign(b.on_sign), usual) : usual;
  const id = nid('qt'); const number = await nextQuoteNumber(db); const now = nowIso();
  await db.prepare(`INSERT INTO quotes (id,number,customer_id,opportunity_id,site_id,contact_id,title,scope,est_date,hours,days,needs,valid_until,status,notes,on_sign,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'draft',?,?,?,?,?)`)
    .bind(id, number, customer, opp, b.site_id || null, b.contact_id || null, str(b.title, 160) || 'Quote', words(b.scope), DAY.test(b.est_date ?? '') ? b.est_date : '', hoursOf(b.hours), daysOf(b.days), JSON.stringify(Array.isArray(b.needs) ? b.needs : []), DAY.test(b.valid_until ?? '') ? b.valid_until : addDays(today, 30), words(b.notes), JSON.stringify(onSign), t.actor, now, now).run();
  // Start with the main equipment line(s) from the price book when the trucks are known.
  let lines = Array.isArray(b.lines) ? b.lines : [];
  if (!lines.length && Array.isArray(b.needs) && b.needs.length) {
    const book = await priceList(db, customer ?? '');
    for (const n of b.needs) { const p = book.find((x: any) => x.kind === 'equipment' && x.unit_type === n.type && x.uom === 'hr'); if (p) lines.push({ price_item_id: p.id, code: p.code, label: p.label, kind: p.kind, uom: p.uom, qty: (num(n.qty) || 1) * hoursOf(b.hours) * daysOf(b.days), rate: p.rate, book_rate: p.rate }); }
  }
  await save(db, { id, updated_at: now }, {}, options.length ? { options } : { lines: cleanLines(lines) });
  await logEvent(db, { kind: 'quote', actor: t.actor, title: `Quote ${number} started: ${str(b.title, 160)}`, links: customer ? [['customer', customer]] : [] });
  return c.json({ id, number });
});
quotes.patch('/:id', async c => {
  const t = need(c, 'quotes'); const db = t.db;
  const q = await full(db, c.req.param('id')); if (!q) throw new Error('Quote not found');
  if (!['draft', 'sent'].includes(q.status)) throw new Error(`This quote is ${QUOTE_STATUS[q.status].toLowerCase()}; make a new one to change it.`);
  const b = await c.req.json<any>();
  // Two people with the quote open: the second save must not quietly undo the first.
  if (b.was && b.was !== q.updated_at) throw Object.assign(new Error('Someone else changed this quote since you opened it. Reload to see it, then make your change.'), { status: 409 });
  const options = Array.isArray(b.options) ? await cleanOptions(db, b.options, q.options) : null;
  if (Array.isArray(b.lines) && (options ?? q.options).length) throw new Error('This quote has options. Change the lines on the option.');
  const onSign = b.on_sign ? checkOnSign(t, tidyOnSign(b.on_sign), q.on_sign) : q.on_sign;
  const v = { title: 'title' in b ? str(b.title, 160) || q.title : q.title, scope: 'scope' in b ? words(b.scope) : q.scope, est_date: DAY.test(b.est_date ?? '') ? b.est_date : 'est_date' in b ? '' : q.est_date, hours: 'hours' in b ? hoursOf(b.hours) : q.hours, days: 'days' in b ? daysOf(b.days) : q.days, needs: JSON.stringify(Array.isArray(b.needs) ? await checkNeeds(db, b.needs, 10, q.needs) : q.needs), valid_until: DAY.test(b.valid_until ?? '') ? b.valid_until : q.valid_until, site_id: 'site_id' in b ? b.site_id || null : q.site_id, contact_id: 'contact_id' in b ? b.contact_id || null : q.contact_id, notes: 'notes' in b ? words(b.notes) : q.notes };
  await keepVersion(db, 'quotes', q.id, 'edit', t.actor, '', { quote_lines: (await db.prepare('SELECT * FROM quote_lines WHERE quote_id=? ORDER BY sort').bind(q.id).all<any>()).results });
  // Back to one price (an empty list of options) keeps the lines of the option it stood for, unless new ones came with it.
  const at = await save(db, q, { ...v, on_sign: JSON.stringify(onSign) }, options ? options.length ? { options } : { options, lines: Array.isArray(b.lines) ? cleanLines(b.lines) : cleanLines(q.lines) } : Array.isArray(b.lines) ? { lines: cleanLines(b.lines) } : {});
  return c.json({ ok: true, updated_at: at });
});
/** Send to the contact: a private link by email (and in the portal for customers). Reserved/test addresses get the link to copy instead. */
quotes.post('/:id/send', async c => {
  const t = need(c, 'quotes'); const db = t.db;
  const q = await full(db, c.req.param('id')); if (!q) throw new Error('Quote not found');
  if (!['draft', 'sent'].includes(q.status)) throw new Error(`This quote is ${QUOTE_STATUS[q.status].toLowerCase()}.`);
  if (!q.lines.length || q.total <= 0) throw new Error('Add at least one priced line first.');
  const bare = (q.options as QuoteOption[]).find(o => totalsOf(o.lines).total <= 0); if (bare) throw new Error(`The ${bare.name} option has no price yet.`);
  // link_only: opened for the customer, and whoever sends it does that themselves (a text, their own email).
  const b = await c.req.json<{ to?: string; link_only?: boolean }>().catch(() => ({} as any));
  const to = b.link_only ? '' : str(b.to || q.contact_email, 254).toLowerCase();
  if (!b.link_only && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw new Error('Pick a contact with an email address, or type one.');
  const token = q.approval_token || `${t.company.id}~${crypto.randomUUID().replace(/-/g, '')}`;
  const put = await db.prepare(`UPDATE quotes SET status='sent', approval_token=?, sent_to=?, sent_at=?, updated_at=? WHERE id=? AND status IN ('draft','sent')`).bind(token, to, nowIso(), nowIso(), q.id).run();
  if (!put.meta.changes) throw Object.assign(new Error('The customer answered this quote just now. Reload to see it.'), { status: 409 });
  const link = `${publicOrigin(c.req.url)}/q/${encodeURIComponent(token)}`;
  let emailed = false;
  if (to && realInbox(to) && !t.viewing) {
    const opts = (q.options as QuoteOption[]).map(o => ({ ...o, ...totalsOf(o.lines) }));
    const rows = opts.length ? opts.map(o => `<tr><td style="padding:6px 0"><b>${esc(o.name)}</b>${o.best ? ' (suggested)' : ''}${o.blurb ? `<div style="color:#5D6589">${esc(o.blurb)}</div>` : ''}</td><td></td><td style="padding:6px 0;text-align:right;vertical-align:top">${dollars(o.total)}</td></tr>`).join('') : q.lines.map((l: any) => `<tr><td style="padding:4px 0">${esc(l.label)}</td><td style="padding:4px 8px;color:#5D6589">${l.qty} ${esc(l.uom)} × $${l.rate.toFixed(2)}</td><td style="padding:4px 0;text-align:right">$${l.amount.toFixed(2)}</td></tr>`).join('');
    await sendEmail(c.env, [to], `Quote ${q.number} from ${t.company.name}: ${q.title}`, shell(`Quote ${q.number}`, `<p style="margin:0 0 10px"><b>${esc(q.title)}</b>${q.site ? ` · ${esc(q.site)}${q.lsd ? ` (${esc(q.lsd)})` : ''}` : ''}</p>${q.scope ? `<p style="white-space:pre-wrap;margin:0 0 12px">${esc(q.scope)}</p>` : ''}<table width="100%" style="font-size:14px">${rows}${opts.length ? '<tr><td colspan="3" style="padding-top:8px;color:#5D6589">Prices include GST. Compare them line by line on the link.</td></tr>' : `<tr><td colspan="2" style="padding-top:8px">GST 5%</td><td style="text-align:right;padding-top:8px">$${q.gst.toFixed(2)}</td></tr><tr><td colspan="2"><b>Total</b></td><td style="text-align:right"><b>${dollars(q.total)}</b></td></tr>`}</table><p style="margin:16px 0"><a href="${link}" style="background:#17171a;color:#fff;padding:10px 16px;border-radius:7px;text-decoration:none">${opts.length ? 'Compare and sign' : 'Review and sign'}</a></p><p style="font-size:12px;color:#5D6589">Valid until ${esc(q.valid_until)}.</p>`), `Quote ${q.number}: ${q.title}\n${opts.length ? opts.map(o => `${o.name}: ${dollars(o.total)} incl. GST`).join('\n') : `Total ${dollars(q.total)} incl. GST`}\nReview and sign: ${link}\nValid until ${q.valid_until}`);
    emailed = true;
  }
  if (q.opportunity_id) await db.prepare(`UPDATE opportunities SET stage=CASE WHEN stage IN ('prospect','contacted','meeting') THEN 'quoted' ELSE stage END, value=COALESCE(value, ?), updated_at=? WHERE id=?`).bind(q.subtotal, nowIso(), q.opportunity_id).run();
  await db.prepare(`INSERT INTO sales_activities (id,opportunity_id,customer_id,kind,at,summary,outcome,"by",sample,contact_id,message_id,auto) VALUES (?,?,?,'quote',?,?,?,?,0,?,NULL,0)`).bind(nid('sa'), q.opportunity_id, q.customer_id, nowIso(), `Quote ${q.number} sent: ${q.title} (${dollars(q.total)} incl. GST)`, emailed ? `Emailed to ${to}` : 'Link ready to share', t.actor, q.contact_id).run();
  await logEvent(db, { kind: 'quote', actor: t.actor, title: to ? `Quote ${q.number} sent to ${to}` : `Quote ${q.number} opened for the customer, link to share`, body: `${dollars(q.total)} incl. GST · valid until ${q.valid_until}`, links: q.customer_id ? [['customer', q.customer_id]] : [] });
  return c.json({ ok: true, link, emailed, to });
});
quotes.post('/:id/status', async c => {
  const t = need(c, 'quotes'); const db = t.db;
  const q = await full(db, c.req.param('id')); if (!q) throw new Error('Quote not found');
  const b = await c.req.json<{ status: string; name?: string; reason?: string; option?: string }>(); let steps: Step[] = [];
  if (b.status === 'void') { if (q.job_id) throw new Error('A job was made from this quote.');
    const dep = await db.prepare(`SELECT number FROM invoices WHERE quote_id=? AND kind='deposit' AND status<>'void'`).bind(q.id).first<any>(); if (dep) throw new Error(`Void the deposit invoice ${dep.number} first.`);
    const r = await db.prepare(`UPDATE quotes SET status='void', updated_at=? WHERE id=? AND status=? AND job_id IS NULL`).bind(nowIso(), q.id, q.status).run(); if (!r.meta.changes) throw Object.assign(new Error('This quote changed just now. Reload to see it.'), { status: 409 }); }
  else if (b.status === 'accepted') { if (q.status !== 'sent') throw new Error('Only a sent quote can be accepted.'); const s = await accept(db, q, { name: str(b.name, 80) || 'Accepted by phone', via: 'office', actor: t.actor, option: b.option }); steps = await afterSigning(t, s, p => can(t.role, p)); }
  else if (b.status === 'declined') { if (q.status !== 'sent') throw new Error('Only a sent quote can be declined.'); await decline(db, q, words(b.reason) || 'No reason given', t.actor); }
  else throw new Error('Unknown status');
  return c.json({ ok: true, steps });
});
interface Yes { name: string; via: 'email' | 'portal' | 'office'; actor: string; option?: string; sig?: string; po?: string; seal?: string; agree?: boolean; today?: string }
/** The customer's yes. Saved in one step that only works while the quote is still waiting and unchanged, so two people pressing
 *  at once, or an edit made while they were reading, can't leave a signature on something they never saw. */
async function accept(db: D1Database, q: any, y: Yes) {
  const sig = y.sig ?? ''; if (sig && (!/^data:image\/(png|jpeg);base64,/.test(sig) || sig.length > 300_000)) throw new Error('Bad signature image.');
  const changed = () => Object.assign(new Error('This quote changed while you had it open. Look it over again, then sign.'), { status: 409, code: 'changed' });
  const options = q.options as QuoteOption[], pick = options.length ? options.find(o => o.id === y.option) : null;
  const { terms, hash } = await sealOf(await publicView(q, y.today ?? ''));
  if (y.via !== 'office' && (y.seal || options.length) && y.seal !== hash) throw changed();
  if (options.length && !pick) throw new Error(`Pick one of the options: ${options.map(o => o.name).join(', ')}.`);
  if (y.seal && !y.agree) throw new Error('Tick the box to say you accept this quote.');
  const at = nowIso(), stamp = stampNow(), x = totalsOf(pick ? pick.lines : q.lines), by = { name: y.name, at, via: y.via, sent_to: q.sent_to, option: pick ? { id: pick.id, name: pick.name } : null, drawn: !!sig };
  const signed = JSON.stringify({ by, terms, hash: await sha256(JSON.stringify({ by, terms, signature: sig })) });
  const r = await db.prepare(`UPDATE quotes SET status='accepted', chosen=?, needs=?, hours=?, days=?, subtotal=?, gst=?, total=?, accepted_name=?, signature=?, accepted_at=?, accepted_via=?, po=?, signed=?, updated_at=? WHERE id=? AND status='sent' AND updated_at=?`)
    .bind(pick?.id ?? '', JSON.stringify(pick?.needs ?? q.needs), pick?.hours ?? q.hours, pick?.days ?? q.days, x.subtotal, x.gst, x.total, y.name, sig, at, y.via, str(y.po, 60), signed, stamp, q.id, q.updated_at).run();
  if (!r.meta.changes) throw changed();
  if (pick) await db.batch(lineRows(db, q.id, pick.lines, stamp));
  if (q.opportunity_id) await db.prepare(`UPDATE opportunities SET stage='won', closed_at=?, updated_at=? WHERE id=? AND stage<>'won'`).bind(at, at, q.opportunity_id).run();
  const what = pick ? `, ${pick.name} option` : '';
  await db.prepare(`INSERT INTO sales_activities (id,opportunity_id,customer_id,kind,at,summary,outcome,"by",sample,contact_id,message_id,auto) VALUES (?,?,?,'quote',?,?,?,?,0,?,NULL,1)`).bind(nid('sa'), q.opportunity_id, q.customer_id, at, `Quote ${q.number} accepted by ${y.name}${what}`, y.via === 'email' ? 'Signed from the link' : y.via === 'portal' ? 'Accepted in the portal' : 'Recorded by the office', y.actor, q.contact_id).run();
  await logEvent(db, { kind: 'quote', actor: y.actor, title: `Quote ${q.number} accepted by ${y.name}${what}`, body: `${dollars(x.total)} incl. GST${y.po ? ` · PO ${str(y.po, 60)}` : ''}`, links: q.customer_id ? [['customer', q.customer_id]] : [] });
  return (await full(db, q.id))!;
}
async function decline(db: D1Database, q: any, reason: string, actor: string) {
  const r = await db.prepare(`UPDATE quotes SET status='declined', decline_reason=?, updated_at=? WHERE id=? AND status='sent'`).bind(reason, nowIso(), q.id).run();
  if (!r.meta.changes) throw Object.assign(new Error('This quote was already answered. Reload the page.'), { status: 409 });
  await logEvent(db, { kind: 'quote', actor, title: `Quote ${q.number} declined`, body: reason, links: q.customer_id ? [['customer', q.customer_id]] : [] });
}
/** Click two: the accepted quote becomes the job, and its rates become the customer's. */
quotes.post('/:id/job', async c => {
  const t = need(c, 'jobs.write'), q = await full(t.db, c.req.param('id')); if (!q) throw new Error('Quote not found');
  const j = await makeJob(t, q); if (!j.already) await keepSteps(t.db, q.id, [{ step: 'job', ok: true, text: `Job ${j.number} made.`, url: `/jobs/${j.job_id}` }]);
  return c.json(j);
});
const signedQuote = async (t: Tenant, id: string) => { const q = await full(t.db, id); if (!q) throw Object.assign(new Error('Quote not found'), { status: 404 }); if (q.status !== 'accepted') throw new Error('The customer hasn’t accepted this quote yet.'); return q; };
/** The same two steps signing can do, by hand: for a quote that didn't ask for them, or one where a step couldn't be done then. */
quotes.post('/:id/hold', async c => {
  const t = need(c, 'book'), q = await signedQuote(t, c.req.param('id')); if (!q.job_id) throw new Error('Make the job first.');
  const r = await holdUnits(t, q, q.job_id); await keepSteps(t.db, q.id, [{ step: 'hold', ...r, url: `/jobs/${q.job_id}` }]); return c.json(r);
});
quotes.post('/:id/deposit', async c => {
  const t = need(c, 'billing'), q = await signedQuote(t, c.req.param('id')), b = await c.req.json<{ pct?: number }>().catch(() => ({} as { pct?: number }));
  const d = await deposit(t, q, num(b.pct) || q.on_sign.deposit_pct); await keepSteps(t.db, q.id, [{ step: 'deposit', ok: true, text: `Draft deposit invoice ${d.number} for ${dollars(d.amount)}. Read it, then send it.`, url: `/invoices/${d.id}` }]); return c.json(d);
});

// ---------------- customer portal ----------------
portalQuotes.get('/', async c => {
  const t = need(c, 'portal'); const today = localToday(t.company.timezone);
  const rows = (await t.db.prepare(`SELECT id FROM quotes WHERE customer_id=? AND status IN ('sent','accepted','declined') ORDER BY created_at DESC LIMIT 40`).bind(t.customerId).all<any>()).results;
  const out = []; for (const r of rows) { const q = await full(t.db, r.id); if (q) out.push({ id: q.id, ...await publicView(q, today) }); }
  return c.json({ quotes: out });
});
portalQuotes.post('/:id/accept', async c => {
  const t = need(c, 'portal'); const today = localToday(t.company.timezone);
  const q = await full(t.db, c.req.param('id')); if (!q || q.customer_id !== t.customerId) throw Object.assign(new Error('Quote not found'), { status: 404 });
  if (shown(q, today) !== 'sent') throw new Error(`This quote is ${QUOTE_STATUS[shown(q, today)].toLowerCase()}.`);
  const b = await c.req.json<{ name?: string; data?: string; po?: string; option?: string; seal?: string; agree?: boolean }>(), name = str(b.name, 80) || t.actor;
  const s = await accept(t.db, q, { name, sig: b.data, via: 'portal', actor: t.actor, po: b.po, option: b.option, seal: b.seal, agree: b.agree, today });
  // The steps were set up by the company's own people, so they run as the company, not as the customer.
  const steps = await afterSigning({ ...t, role: 'owner', customerId: null, actor: `Quote ${q.number} signed` }, s, () => true);
  await tell(c.env, t.db, t.company.id, 'signed', q, `Quote ${q.number} accepted`, said(s, name, steps));
  return c.json({ ok: true });
});

// ---------------- public link (no sign-in; the token is the key) ----------------
async function byToken(env: Env, token: string) {
  const [companyId] = token.split('~');
  if (!companyId || token.length < 30) throw Object.assign(new Error('This link isn’t valid.'), { status: 404 });
  const co = await env.DB.prepare('SELECT id, name, timezone, db_binding, settings FROM companies WHERE id=?').bind(companyId).first<any>();
  const db: D1Database | undefined = co ? companyDb(env, co.db_binding) : undefined;
  if (!db) throw Object.assign(new Error('This link isn’t valid.'), { status: 404 });
  const row = await db.prepare('SELECT id FROM quotes WHERE approval_token=?').bind(token).first<any>();
  if (!row) throw Object.assign(new Error('This quote link has expired or was replaced.'), { status: 404 });
  return { db, co, q: (await full(db, row.id))! };
}
const said = (q: any, name: string, steps: Step[]) => [`${q.customer} · ${name}${q.chosen ? ` · ${standing(q.options, q.chosen)?.name}` : ''} · ${dollars(q.total)}`, ...steps.map(x => x.text)].join('\n');
/** To the owner, office and sales: on their phone, and kept on their Alerts screen so it lands with notifications off too. */
async function tell(env: Env, db: D1Database, companyId: string, what: string, q: any, title: string, body: string) {
  const rows = (await env.DB.prepare(`SELECT user_id FROM memberships WHERE company_id=? AND role IN ('owner','office','sales')`).bind(companyId).all<any>()).results;
  for (const r of rows) {
    const pushed = await pushToUser(env, r.user_id, { title, body: body.slice(0, 160), url: `/quotes/${q.id}` }).catch(() => 0);
    await db.prepare(`INSERT INTO alert_runs (id,alert_id,user_id,item,title,body,url,pushed,created_at) VALUES (?,'quote',?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).bind(nid('ar'), r.user_id, `quote:${q.id}:${what}`, title.slice(0, 200), body.slice(0, 1000), `/quotes/${q.id}`, pushed, nowIso()).run().catch(e => console.error('quote notice', e));
  }
}
quoteLink.onError((e, c) => c.json({ error: e.message, code: (e as any).code }, ((e as any).status ?? 400) as any));
quoteLink.get('/:token', async c => { const { co, q } = await byToken(c.env, c.req.param('token')); return c.json({ company: co.name, quote: await publicView(q, localToday(co.timezone)) }); });
/** The open page says what is on screen: which option, and for how long. No cookie, no network address, nothing about who it is. */
quoteLink.post('/:token/look', async c => {
  const { db, co, q } = await byToken(c.env, c.req.param('token')), b = await c.req.json<{ visit?: string; option?: string; seconds?: Record<string, number> }>().catch(() => ({} as any));
  const visit = String(b.visit ?? ''); if (!/^[\w-]{16,40}$/.test(visit) || q.status !== 'sent' || !allow(`quote-look:${q.id}`, 600, 3600_000)) return c.json({ ok: true });
  // Our own people checking the link aren't the customer opening it.
  const me = await currentUser(c as any).catch(() => null); if (me && await c.env.DB.prepare(`SELECT 1 FROM memberships WHERE user_id=? AND company_id=? AND role<>'customer'`).bind(me.id, co.id).first()) return c.json({ ok: true, ours: true });
  const had = await db.prepare('SELECT first_at FROM quote_views WHERE quote_id=? AND visit=?').bind(q.id, visit).first<any>(), now = nowIso(), ids = (q.options as QuoteOption[]).map(o => o.id);
  const n = Number((await db.prepare('SELECT COUNT(*) n FROM quote_views WHERE quote_id=?').bind(q.id).first<any>())?.n ?? 0); if (!had && n >= 300) return c.json({ ok: true });
  // Never more seconds than the visit has lasted, whatever the page claims.
  let room = had ? (Date.now() - Date.parse(had.first_at)) / 1000 + 20 : 20; const seconds: Record<string, number> = {};
  for (const id of ids) { const s = Math.min(room, Math.max(0, num(b.seconds?.[id]))); if (s > 0) { seconds[id] = Math.round(s); room -= s; } }
  const r = await db.prepare('INSERT INTO quote_views (id,quote_id,visit,option_id,seconds,first_at,last_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT (quote_id, visit) DO UPDATE SET option_id=excluded.option_id, seconds=excluded.seconds, last_at=excluded.last_at').bind(nid('qv'), q.id, visit, ids.includes(String(b.option)) ? String(b.option) : '', JSON.stringify(seconds), now, now).run();
  if (r.meta.changes && !had && !n) {
    await logEvent(db, { kind: 'quote', actor: 'Customer link', title: `Quote ${q.number} opened by the customer`, body: q.title, links: q.customer_id ? [['customer', q.customer_id]] : [] });
    await tell(c.env, db, co.id, 'opened', q, `Quote ${q.number} opened`, `${q.customer} is looking at it now. ${q.title}`);
  }
  return c.json({ ok: true });
});
quoteLink.post('/:token', async c => {
  const { db, co, q } = await byToken(c.env, c.req.param('token')), today = localToday(co.timezone);
  if (shown(q, today) !== 'sent') throw new Error(`This quote is ${QUOTE_STATUS[shown(q, today)].toLowerCase()}.`);
  const b = await c.req.json<{ decision: 'accept' | 'decline'; name: string; reason?: string; data?: string; po?: string; option?: string; seal?: string; agree?: boolean }>();
  const name = str(b.name, 80); if (!name) throw new Error('Type your name.');
  const who = `${name} (${q.sent_to || 'email link'})`;
  if (b.decision === 'decline') { await decline(db, q, words(b.reason) || 'No reason given', who); await tell(c.env, db, co.id, 'declined', q, `Quote ${q.number} declined`, `${q.customer} · ${name}${b.reason ? `: ${words(b.reason)}` : ''}`); return c.json({ ok: true }); }
  if (b.decision !== 'accept') throw new Error('Accept or decline the quote.');
  const s = await accept(db, q, { name, sig: b.data, via: 'email', actor: who, po: b.po, option: b.option, seal: b.seal, agree: b.agree, today });
  const t: Tenant = { company: { id: co.id, name: co.name, timezone: co.timezone }, role: 'owner', personId: null, customerId: null, viewing: null, db, settings: { ...DEFAULT_SETTINGS, ...parse(co.settings, {}) }, actor: `Quote ${q.number} signed` };
  const steps = await afterSigning(t, s, () => true);
  await tell(c.env, db, co.id, 'signed', q, `Quote ${q.number} signed`, said(s, name, steps));
  return c.json({ ok: true, quote: await publicView((await full(db, q.id))!, today) });
});

/** For Home and Ask: quotes waiting, accepted but not booked, expiring this week. */
export async function quoteFacts(t: Tenant) {
  const today = localToday(t.company.timezone);
  const rows = (await t.db.prepare(`SELECT q.id, q.number, q.title, q.status, q.total, q.valid_until, q.sent_at, q.job_id, COALESCE(c.name, o.name) customer FROM quotes q LEFT JOIN customers c ON c.id=q.customer_id LEFT JOIN opportunities o ON o.id=q.opportunity_id WHERE q.status IN ('sent','accepted')`).all<any>().catch(() => ({ results: [] as any[] }))).results;
  return {
    acceptedNotBooked: rows.filter(q => q.status === 'accepted' && !q.job_id).map(q => ({ id: q.id, number: q.number, customer: q.customer, title: q.title, total: q.total })),
    waiting: rows.filter(q => q.status === 'sent' && q.valid_until >= today).length,
    waitingValue: money(rows.filter(q => q.status === 'sent' && q.valid_until >= today).reduce((n, q) => n + q.total, 0)),
    expiringSoon: rows.filter(q => q.status === 'sent' && q.valid_until >= today && q.valid_until <= addDays(today, 7)).map(q => ({ id: q.id, number: q.number, customer: q.customer, valid_until: q.valid_until })),
  };
}

// ---------------- demo ----------------
export async function seedSampleQuotes(t: Tenant) {
  const db = t.db; const today = localToday(t.company.timezone);
  if (((await db.prepare('SELECT COUNT(*) n FROM quotes WHERE sample=1').first<{ n: number }>().catch(() => null))?.n ?? 0) > 0) return;
  const custs = (await db.prepare(`SELECT c.id, c.name FROM customers c WHERE c.sample=1 ORDER BY c.name`).all<any>()).results;
  const opp = await db.prepare(`SELECT id, name FROM opportunities WHERE customer_id IS NULL AND stage IN ('prospect','contacted','meeting') ORDER BY value DESC LIMIT 1`).first<any>();
  if (!custs.length) return;
  const pick = (n: string) => custs.find((c: any) => c.name.startsWith(n)) ?? custs[0];
  const svc = sampleKind(t.settings) === 'service', main = svc ? 'VAN' : 'VAC';
  const site = async (cid: string) => (await db.prepare('SELECT id FROM sites WHERE customer_id=? LIMIT 1').bind(cid).first<any>())?.id ?? null;
  const contact = async (cid: string) => (await db.prepare(`SELECT id, email FROM contacts WHERE customer_id=? AND email<>'' ORDER BY role LIMIT 1`).bind(cid).first<any>());
  const mk = async (cust: any, oppId: string | null, title: string, scope: string, needs: any[], hours: number, lines: [string, number][], status: string, age: number) => {
    const id = `qt-s${title.length}${age}`; const number = await nextQuoteNumber(db); const ct = cust ? await contact(cust.id) : null;
    const created = addDays(today, -age) + 'T16:00:00.000Z';
    await db.prepare(`INSERT INTO quotes (id,number,customer_id,opportunity_id,site_id,contact_id,title,scope,est_date,hours,needs,valid_until,status,approval_token,sent_to,sent_at,accepted_name,accepted_at,accepted_via,po,sample,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,'Sam (sales)',?,?)`)
      .bind(id, number, cust?.id ?? null, oppId, cust ? await site(cust.id) : null, ct?.id ?? null, title, scope, addDays(today, 6), hours, JSON.stringify(needs), addDays(today, 30 - age), status, status === 'draft' ? null : `${t.company.id}~${crypto.randomUUID().replace(/-/g, '')}`, status === 'draft' ? '' : ct?.email ?? 'procurement@prospect.example', status === 'draft' ? '' : created, status === 'accepted' ? 'Priya Natarajan' : '', status === 'accepted' ? addDays(today, -1) + 'T18:20:00.000Z' : '', status === 'accepted' ? 'email' : '', status === 'accepted' ? 'PO-77310' : '', created, created).run();
    const book = await priceList(db, cust?.id ?? '');
    const made = cleanLines(lines.map(([code, qty]) => { const p = book.find((x: any) => x.code === code); return { price_item_id: p?.id, code, label: p?.label ?? code, kind: p?.kind, uom: p?.uom, qty, rate: code === main && status === 'accepted' ? (p?.rate ?? 0) - 10 : p?.rate ?? 0, book_rate: p?.rate }; })), stamp = (await db.prepare('SELECT updated_at u FROM quotes WHERE id=?').bind(id).first<{ u: string }>())!.u, x = totalsOf(made);
    await db.batch([...lineRows(db, id, made, stamp), db.prepare('UPDATE quotes SET subtotal=?, gst=?, total=? WHERE id=?').bind(x.subtotal, x.gst, x.total, id)]);
  };
  if (svc) {
    await mk(pick('Bluestem'), null, 'Truck scale calibration, Camrose and Vegreville', 'Annual calibration of both elevator truck scales with 20,000 kg of test weights. As-found and as-left readings, adjustment if needed, certificate for each scale.', [{ type: 'scaletruck', qty: 1 }], 8, [['SCALETRUCK', 16], ['TECH2', 16], ['KM', 480], ['CERT', 2]], 'sent', 2);
    await mk(pick('Larkspur'), null, 'Balance and pipette program, both labs', 'Calibrate every analytical balance and pipette at the Edmonton and Calgary labs over three visits, with certificates the same day.', [{ type: 'van', qty: 1 }], 8, [['VAN', 24], ['LABCAL', 60], ['KM', 220], ['CERT', 60]], 'accepted', 4);
    await mk(pick('Copperline'), null, 'Flow meter verification, brewhouse', 'Verify the four flow meters on the brewhouse and cellar lines against our reference meter.', [{ type: 'van', qty: 1 }], 6, [['VAN', 6], ['KM', 40], ['CERT', 4]], 'draft', 0);
  } else {
    await mk(pick('Larch'), null, 'Hydrovac daylighting, 6 pipeline crossings', 'Daylight 6 crossings along the new gathering line, 2 m depth, locates by the customer. Includes disposal of slurry at an approved facility.', [{ type: 'hydrovac', qty: 1 }], 10, [['HYDROVAC', 20], ['KM', 360], ['DISPOSAL', 24], ['H2S', 2]], 'sent', 2);
    await mk(pick('Bluestem'), null, 'Winter tank cleanout program, 3 batteries', 'Cleanouts at three batteries in January before breakup: vac truck with swamper, 2 days per battery.', [{ type: 'vac', qty: 1 }], 10, [['VAC', 60], ['SWAMPER', 60], ['KM', 540], ['DISPOSAL', 90]], 'accepted', 4);
    await mk(pick('Wolf'), null, 'Flush-by on 4 wells', 'Flush-by unit and operator, one well per day.', [{ type: 'flushby', qty: 1 }], 9, [['FLUSHBY', 36], ['KM', 400]], 'draft', 0);
  }
  // One with options, so the customer's side of it can be tried.
  const two = pick(svc ? 'Ridgeview' : 'Larch'), vac = (await priceList(db, two.id)), at = (code: string, qty: number) => { const p = vac.find((x: any) => x.code === code); return { price_item_id: p?.id, code, label: p?.label ?? code, kind: p?.kind, uom: p?.uom, qty, rate: p?.rate ?? 0, book_rate: p?.rate }; };
  const options = await cleanOptions(db, svc ? [
    { name: 'Good', blurb: 'Find the fault and recalibrate. If a load cell has failed you will need another visit.', hours: 6, days: 1, needs: [{ type: 'scaletruck', qty: 1 }], lines: [at('SCALETRUCK', 6), at('KM', 60), at('CERT', 1)] },
    { name: 'Better', blurb: 'Replace the failed load cell, corner-test and recalibrate in one visit.', best: true, hours: 8, days: 1, needs: [{ type: 'scaletruck', qty: 1 }], lines: [at('SCALETRUCK', 8), at('TECH2', 8), at('LOADCELL', 1), at('KM', 60), at('CERT', 1)] },
    { name: 'Best', blurb: 'Replace all four load cells and recalibrate, so the scale starts fresh.', hours: 12, days: 1, needs: [{ type: 'scaletruck', qty: 1 }], lines: [at('SCALETRUCK', 12), at('TECH2', 12), at('LOADCELL', 4), at('KM', 60), at('CERT', 1)] }] : [
    { name: 'Good', blurb: 'One hydrovac, one long day. You stake the line and arrange disposal.', hours: 12, days: 1, needs: [{ type: 'hydrovac', qty: 1 }], lines: [at('HYDROVAC', 12), at('KM', 180)] },
    { name: 'Better', blurb: 'One hydrovac over two days, slurry hauled and disposed of for you.', best: true, hours: 10, days: 2, needs: [{ type: 'hydrovac', qty: 1 }], lines: [at('HYDROVAC', 20), at('KM', 360), at('DISPOSAL', 16)] },
    { name: 'Best', blurb: 'Two hydrovacs, done in one day, slurry hauled and disposed of for you.', hours: 10, days: 1, needs: [{ type: 'hydrovac', qty: 2 }], lines: [at('HYDROVAC', 20), at('KM', 360), at('DISPOSAL', 16), at('H2S', 2)] }]).catch(() => [] as QuoteOption[]);
  if (options.length && options.every(o => totalsOf(o.lines).total > 0)) {
    const id = 'qt-sopt', now = nowIso(), ct = await contact(two.id), on = standing(options, '')!, x = totalsOf(on.lines);
    await db.prepare(`INSERT INTO quotes (id,number,customer_id,site_id,contact_id,title,scope,est_date,hours,days,needs,options,on_sign,subtotal,gst,total,valid_until,status,approval_token,sent_to,sent_at,sample,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'sent',?,?,?,1,'Sam (sales)',?,?)`)
      .bind(id, await nextQuoteNumber(db), two.id, await site(two.id), ct?.id ?? null, svc ? 'Scale house truck scale, repair options' : 'Expose and tie in, lease road crossing', svc ? 'The truck scale reads heavy. Pick how far you want us to go; every option ends with a calibration certificate.' : 'Daylight the existing line at the lease road crossing so it can be tied in. Locates are yours; we bring the crew, truck and water.', addDays(today, 9), on.hours, on.days, JSON.stringify(on.needs), JSON.stringify(options), JSON.stringify({ job: true, hold: true, deposit_pct: 25 }), x.subtotal, x.gst, x.total, addDays(today, 28), `${t.company.id}~${crypto.randomUUID().replace(/-/g, '')}`, ct?.email ?? '', now, now, now).run();
    await db.batch(lineRows(db, id, on.lines, now));
  }
  if (opp) await (svc ? mk(null, opp.id, `Calibration program for ${opp.name}`, 'Yearly calibration of their scales and gauges, two visits a year.', [{ type: 'van', qty: 1 }], 8, [['VAN', 16], ['KM', 240], ['CERT', 12]], 'sent', 6)
    : mk(null, opp.id, `Pressure testing for ${opp.name}`, 'Pressure test new flowlines ahead of tie-in.', [{ type: 'pressure', qty: 1 }], 8, [['PRESSURE', 16], ['KM', 240]], 'sent', 6));
}
export async function clearSampleQuotes(db: D1Database) {
  await db.batch([db.prepare('DELETE FROM quote_lines WHERE quote_id IN (SELECT id FROM quotes WHERE sample=1)'), db.prepare('DELETE FROM quote_views WHERE quote_id IN (SELECT id FROM quotes WHERE sample=1)'), db.prepare('DELETE FROM quotes WHERE sample=1')]);
}
void (null as unknown as Context<Ctx>);
