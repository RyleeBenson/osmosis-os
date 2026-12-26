// Sage Intacct export (private SSI demo, 2026-12-08). The accountant downloads two CSV files and imports them in
// Intacct (Company > Setup > Configuration > Import data): AR invoices, and a job-cost GL journal for labour by project,
// division (department and location) and employee. Nothing is sent to Intacct from here; a person imports the file.
//
// Intacct's rules this follows (Sage Intacct help, checked 2026-12-08: import-AR-invoices.htm,
// import-GL-journal-entries.htm): header names exactly as the template; one bad row rejects the whole file; IDs are
// case-sensitive and must already exist in Intacct; no commas inside fields; LINE_NO starts at 1 for each invoice or
// entry; an invoice's AMOUNT lines add up to TOTAL_DUE; a journal entry balances; journal header fields only on the
// first row of each entry. Intacct does not catch a file imported twice, so each download is a batch here and the
// invoices and timesheets in it are marked; sending them again is an explicit choice.
//
// Exceptions block the download and say what to fix: a customer with no Intacct ID, a project with no division or a
// division with no codes, an account not mapped, a person with no employee number or pay rate.
import { flat, roundTo, decimals } from './currency';
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need, type Tenant } from './tenant';
import { localToday } from './sample';
import { addDays, daysBetween } from './finance';
import { paySettings, periodOf, payRates, hourlyCost, payCalc } from './timesheets';
import { logEvent } from './timeline';
import { sha256 } from '../auth';

import { extraOf } from './deposits';
import { isGst5, taxLabel, taxOf } from './tax';
import { companyTax } from './companytax';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const accounting = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ACCT = /^[A-Za-z0-9._-]{1,24}$/;
const q2 = (n: number) => Math.round(n * 100) / 100;   // hours and quantities
const c2 = (n: number) => roundTo(n);
const nowIso = () => new Date().toISOString();

/** Work order line kinds and master work order sections, each mapped to a revenue account. */
export const REVENUE_KEYS = ['equipment', 'labour', 'standby', 'mileage', 'material', 'fee', 'rentals', 'other', 'deposit'] as const;
export const REVENUE_LABEL: Record<string, string> = { equipment: 'Equipment and vehicles', labour: 'Labour (people billed by the hour)', standby: 'Standby', mileage: 'Mileage and travel', material: 'Materials', fee: 'Fees', rentals: 'Rentals billed on', deposit: 'Customer deposits (a liability account, not revenue)', other: 'Anything else' };
export interface IntacctSettings {
  dateFormat: 'MM/DD/YYYY' | 'YYYY-MM-DD' | 'DD/MM/YYYY';
  repeatHeader: boolean;        // AR: invoice fields on every line (some templates) or only on the first line of each invoice
  arProjectColumn: string;      // AR: name of the project column in the company's template ('' = leave out)
  revenue: Record<string, string>;
  gst: string;                  // GST collected (liability)
  labourCost: string;           // job cost: labour (debit)
  wagesAccrual: string;         // accrued wages (credit)
  burdenAccrual: string;        // accrued payroll burden: CPP, EI, WCB, benefits (credit; '' = burden goes to wages accrual)
  journal: string;              // GL journal symbol, up to 4 characters
  employeeDim: boolean;         // GLENTRY_EMPLOYEEID on labour lines
}
export const DEFAULT_INTACCT: IntacctSettings = { dateFormat: 'MM/DD/YYYY', repeatHeader: false, arProjectColumn: '', revenue: {}, gst: '', labourCost: '', wagesAccrual: '', burdenAccrual: '', journal: 'PRJ', employeeDim: true };
export const intacctSettings = (t: Tenant): IntacctSettings => { const s = (t.settings as any).intacct ?? {}; return { ...DEFAULT_INTACCT, ...s, revenue: { ...(s.revenue ?? {}) } }; };

const fmtDate = (d: string, f: IntacctSettings['dateFormat']) => { const [y, m, dd] = d.split('-'); return f === 'YYYY-MM-DD' ? d : f === 'DD/MM/YYYY' ? `${dd}/${m}/${y}` : `${m}/${dd}/${y}`; };
/** Intacct rejects commas inside fields and stray spaces; quotes and new lines are cleaned too. */
const clean = (v: unknown, max = 1000) => String(v ?? '').replace(/[,\r\n"]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const toCsv = (head: string[], rows: (string | number)[][]) => [head, ...rows].map(r => r.map(v => typeof v === 'number' ? v.toFixed(Math.max(2, decimals())) : clean(v)).join(',')).join('\r\n') + '\r\n';

// ---------------- AR invoices ----------------
type Exc = { what: string; fix: string; link?: string; customer_id?: string };
type Mode = 'new' | 'again' | 'corrections';
/** What an exported record looked like, so an edit after export shows up as "changed since batch X". */
const fingerprint = (v: unknown) => sha256(JSON.stringify(v));
async function arData(t: Tenant, from: string, to: string, mode: Mode | boolean) {
  if (typeof mode === 'boolean') mode = mode ? 'again' : 'new';
  const again = mode === 'again';
  const s = intacctSettings(t);
  const inv = (await t.db.prepare(`SELECT i.*, c.name customer, c.acct_id, c.terms_days FROM invoices i JOIN customers c ON c.id=i.customer_id WHERE i.status IN ('draft','sent','paid') AND i.issue_date>=? AND i.issue_date<=? ORDER BY i.issue_date, i.number`).bind(from, to).all<any>()).results;
  const ids = inv.map(i => i.id);
  const lines = new Map<string, { key: string; label: string; amount: number; project: string; division: string }[]>();
  const push = (id: string, l: any) => lines.set(id, [...(lines.get(id) ?? []), l]);
  for (let i = 0; i < ids.length; i += 200) {
    const part = ids.slice(i, i + 200); const q = part.map(() => '?').join(',');
    // Work orders billed on their own (not rolled up on a master work order), with the project their job is on, if any.
    const tl = (await t.db.prepare(`SELECT ft.invoice_id, ft.number ticket, l.kind, l.label, l.amount, p.number project, p.division_id FROM field_tickets ft JOIN ticket_lines l ON l.ticket_id=ft.id LEFT JOIN jobs j ON j.id=ft.job_id LEFT JOIN projects p ON p.id=j.project_id
      WHERE ft.invoice_id IN (${q}) AND NOT EXISTS (SELECT 1 FROM master_tickets mx WHERE mx.invoice_id=ft.invoice_id) AND l.amount<>0 ORDER BY ft.work_date, ft.number, l.sort`).bind(...part).all<any>()).results;
    for (const l of tl) push(l.invoice_id, { key: REVENUE_KEYS.includes(l.kind) ? l.kind : 'other', label: `${l.ticket} ${l.label}`, amount: Number(l.amount) || 0, project: l.project ?? '', division: l.division_id ?? '' });
    const ml = (await t.db.prepare(`SELECT m.invoice_id, m.number master, ml.section, ml.what, ml.label, ml.amount, p.number project, p.division_id FROM master_tickets m JOIN master_ticket_lines ml ON ml.master_id=m.id JOIN projects p ON p.id=m.project_id
      WHERE m.invoice_id IN (${q}) AND ml.section<>'plan' AND ml.amount<>0 ORDER BY m.work_date, m.shift, ml.sort`).bind(...part).all<any>()).results;
    for (const l of ml) {
      const key = l.section === 'people' ? 'labour' : l.section === 'units' ? 'equipment' : l.section === 'rentals' ? 'rentals' : REVENUE_KEYS.includes(l.what) ? l.what : 'other';
      push(l.invoice_id, { key, label: `${l.master} ${l.label}`, amount: Number(l.amount) || 0, project: l.project, division: l.division_id });
    }
  }
  for (const i of inv) { const x = extraOf(i), l = (label: string, amount: number) => push(i.id, { key: 'deposit', label, amount, project: '', division: '' });
    if (i.kind === 'deposit') l(x.label ?? 'Deposit', Number(i.subtotal) || 0); for (const k of x.credits ?? []) l(`Less deposit ${k.number}`, -k.amount); }
  const divs = new Map((await t.db.prepare('SELECT id, code, cost_centre, location FROM divisions').all<any>()).results.map((d: any) => [d.id, d]));
  const exceptions: Exc[] = []; const ready: any[] = []; const already: any[] = []; const drafts: any[] = []; const changed: any[] = [];
  const once = new Set<string>(); const exc = (k: string, e: Exc) => { if (!once.has(k)) { once.add(k); exceptions.push(e); } };
  for (const i of inv) {
    const ls = lines.get(i.id) ?? [];
    const fp = await fingerprint([i.number, i.po ?? '', i.acct_id ?? '', i.issue_date, i.due_date, c2(Number(i.total) || 0), c2(Number(i.subtotal) || 0), i.gst ?? null,
      ls.map(l => [l.key, l.label, c2(l.amount), l.project ?? '', l.division ?? ''])]);
    const row = { id: i.id, number: i.number, customer: i.customer, acct_id: i.acct_id, issue_date: i.issue_date, due_date: i.due_date, po: i.po, total: i.total, tax: taxLabel(taxOf(i)), status: i.status, lines: ls.length, batch: i.intacct_batch ?? null, fp, problems: [] as string[] };
    // Drafts are not in accounts receivable yet: they wait until the office marks them sent.
    if (i.status === 'draft') { drafts.push(row); continue; }
    // Exported, then edited: Intacct holds the old version. Never skipped quietly: listed, and sent as a correction.
    const isChanged = !!row.batch && !!i.intacct_fp && i.intacct_fp !== fp;
    if (isChanged) changed.push(row);
    if (mode === 'corrections' ? !isChanged : (row.batch && !again)) { if (!isChanged) already.push(row); continue; }
    ready.push(row);
    if (!i.acct_id) { row.problems.push('Customer has no Intacct customer ID'); exc(`cust-${i.customer_id}`, { what: `${i.customer} has no Intacct customer ID`, fix: 'Type the ID exactly as it is in Intacct (case matters).', customer_id: i.customer_id }); }
    if (!ls.length) row.problems.push('No lines to send (nothing billed on it)');
    const sum = c2(ls.reduce((n, l) => n + l.amount, 0));
    if (ls.length && Math.abs(sum - c2(i.subtotal)) > 0.01) row.problems.push(`Lines add up to ${flat(sum)}, the invoice says ${flat(Number(i.subtotal))} before ${isGst5(taxOf(i)) ? 'GST' : 'tax'}`);
    for (const l of ls) if (l.project) {
      const d = l.division ? divs.get(l.division) : null;
      if (!d) { row.problems.push(`Project ${l.project} has no division`); exc(`pd-${l.project}`, { what: `Project ${l.project} has no division, so its lines have no department or location`, fix: 'Set the division on the project.', link: `/projects/${l.project}` }); }
      else if (!d.cost_centre || !d.location) exc(`dv-${d.id}`, { what: `Division ${d.code} is missing its cost centre or location code`, fix: 'Add both under Project controls > Divisions.', link: '/controls' });
    }
    row.problems = [...new Set(row.problems)];
    const own = row.problems.filter(x => /^No lines|^Lines add up/.test(x));
    if (own.length) exceptions.push({ what: `${i.number}: ${own.join('; ')}`, fix: 'Fix the invoice or its work orders, or void it.', link: `/invoices/${i.id}` });
  }
  for (const key of new Set(ready.flatMap(r => (lines.get(r.id) ?? []).map(l => l.key)))) if (!ACCT.test(s.revenue[key] ?? '')) exc(`rev-${key}`, { what: `No revenue account for ${REVENUE_LABEL[key].toLowerCase()}`, fix: 'Set it under Accounts on this page.' });
  if (ready.some(r => inv.find(i => i.id === r.id)?.gst) && !ACCT.test(s.gst)) { const gst = isGst5(await companyTax(t)) ? 'GST' : 'tax'; exc('gst', { what: `No ${gst} account`, fix: `Set the ${gst} collected account under Accounts on this page.` }); }
  return { s, ready, already, drafts, changed, exceptions, lines, divs };
}

function arCsv(d: Awaited<ReturnType<typeof arData>>) {
  const s = d.s; const proj = s.arProjectColumn.trim();
  const head = ['DONOTIMPORT', 'INVOICE_NO', 'PO_NO', 'CUSTOMER_ID', 'CREATED_DATE', 'DUE_DATE', 'TOTAL_DUE', 'TERM_NAME', 'DESCRIPTION', 'LINE_NO', 'ACCT_NO', 'AMOUNT', 'MEMO', 'LOCATION_ID', 'DEPT_ID', ...(proj ? [proj] : [])];
  const rows: (string | number)[][] = []; let total = 0;
  for (const i of d.ready) {
    const ls = d.lines.get(i.id) ?? [];
    // Tax is its own line to the tax account, so the lines always add up to TOTAL_DUE to the cent.
    const sub = c2(ls.reduce((n, l) => n + c2(l.amount), 0)); const gst = c2(i.total - sub);
    const all = [...ls.map(l => ({ acct: s.revenue[l.key], amount: c2(l.amount), memo: l.label, project: l.project, division: l.division })), ...(gst ? [{ acct: s.gst, amount: gst, memo: i.tax || 'Tax', project: '', division: '' }] : [])];
    all.forEach((l, n) => {
      const first = n === 0 || s.repeatHeader; const dv = l.division ? d.divs.get(l.division) : null;
      rows.push(['', first ? i.number : '', first ? i.po : '', first ? i.acct_id : '', first ? fmtDate(i.issue_date, s.dateFormat) : '', first ? fmtDate(i.due_date, s.dateFormat) : '', first ? c2(i.total) : '', '', first ? `${i.number} ${i.customer}` : '',
        String(n + 1), l.acct, l.amount, l.memo, dv?.location ?? '', dv?.cost_centre ?? '', ...(proj ? [l.project] : [])]);
    });
    total += c2(i.total);
  }
  return { head, rows, total: c2(total) };
}

// ---------------- GL journal: labour by project ----------------
async function glData(t: Tenant, from: string, to: string, mode: Mode | boolean) {
  if (typeof mode === 'boolean') mode = mode ? 'again' : 'new';
  const again = mode === 'again';
  const s = intacctSettings(t); const pay = paySettings(t);
  const per0 = periodOf(pay, from).start;
  const [sheets, tlines, rates, projects, divs, people] = await Promise.all([
    t.db.prepare(`SELECT id, person_id, work_date, hours, status, intacct_batch, intacct_fp FROM timesheets WHERE work_date>=? AND work_date<=?`).bind(per0 < from ? per0 : from, to).all<any>().then(r => r.results),
    t.db.prepare(`SELECT l.timesheet_id, l.job_id, l.hours, l.kind, s.person_id, s.work_date, s.status, s.intacct_batch, s.intacct_fp, j.project_id FROM timesheet_lines l JOIN timesheets s ON s.id=l.timesheet_id JOIN jobs j ON j.id=l.job_id WHERE s.work_date>=? AND s.work_date<=? AND j.project_id IS NOT NULL AND l.kind IN ('work','travel','standby')`).bind(from, to).all<any>().then(r => r.results),
    payRates(t.db),
    t.db.prepare('SELECT p.id, p.number, p.name, p.division_id, p.estimate_id, c.acct_id customer_acct FROM projects p JOIN customers c ON c.id=p.customer_id').all<any>().then(r => new Map(r.results.map((x: any) => [x.id, x]))),
    t.db.prepare('SELECT id, code, cost_centre, location FROM divisions').all<any>().then(r => new Map(r.results.map((x: any) => [x.id, x]))),
    t.db.prepare('SELECT id, name FROM people').all<any>().then(r => new Map(r.results.map((x: any) => [x.id, x.name]))),
  ]);
  const burdens = new Map<string, number>();
  for (const p of projects.values()) {
    const est = p.estimate_id ? await t.db.prepare('SELECT burden_pct FROM estimates WHERE id=?').bind(p.estimate_id).first<any>() : null;
    burdens.set(p.id, Number(est?.burden_pct ?? (t.settings as any).labourBurden ?? 0) || 0);
  }
  // Overtime premium per paid hour, per person per week (the greater of daily and weekly overtime, by the company's own rule), the same
  // way Finance prices labour, so the journal and the project's spent-to-date agree.
  const prem = new Map<string, number>();
  { const byPW = new Map<string, any[]>();
    for (const sh of sheets) { const w = Math.floor(daysBetween(per0, sh.work_date) / 7); const k = `${sh.person_id}|${w}`; byPW.set(k, [...(byPW.get(k) ?? []), sh]); }
    for (const [k, list] of byPW) { const [pid, w] = k.split('|'); const r = rates.get(pid); if (r?.pay_type !== 'hourly' || !r.rate) continue;
      const c = payCalc(pay, list, addDays(per0, Number(w) * 7)).get(pid); const tot = list.reduce((n, x) => n + (Number(x.hours) || 0), 0);
      if (c && tot > 0) prem.set(k, ((c.ot + c.holiday) * r.rate * (pay.otRate - 1) + c.double * r.rate) / tot); } }
  const exceptions: Exc[] = []; const once = new Set<string>(); const exc = (k: string, e: Exc) => { if (!once.has(k)) { once.add(k); exceptions.push(e); } };
  for (const [k, label] of [['labourCost', 'labour cost'], ['wagesAccrual', 'accrued wages']] as const) if (!ACCT.test(s[k])) exc(k, { what: `No ${label} account`, fix: 'Set it under Accounts on this page.' });
  if (!/^[A-Za-z0-9]{1,4}$/.test(s.journal)) exc('journal', { what: 'No journal symbol', fix: 'Set the GL journal symbol (up to 4 letters, as in Intacct) under Accounts.' });
  // A fingerprint per timesheet of what goes in the journal (its approved project hours), to catch edits after export.
  const sheetFp = new Map<string, string>(); const changedSheets = new Map<string, { id: string; person: string; work_date: string; batch: string }>();
  { const by = new Map<string, any[]>(); for (const l of tlines) by.set(l.timesheet_id, [...(by.get(l.timesheet_id) ?? []), l]);
    for (const [id, ls] of by) {
      const sh = sheets.find((x: any) => x.id === id) ?? ls[0];
      const fp = await fingerprint([sh.person_id, sh.work_date, Number(sh.hours) || 0, sh.status, ls.map(l => [l.job_id, Number(l.hours) || 0, l.kind]).sort((a, b) => String(a).localeCompare(String(b)))]);
      sheetFp.set(id, fp);
      if (ls[0].intacct_batch && ls[0].intacct_fp && ls[0].intacct_fp !== fp) changedSheets.set(id, { id, person: people.get(ls[0].person_id) ?? 'Someone', work_date: ls[0].work_date, batch: ls[0].intacct_batch });
    } }
  const waiting = new Map<string, number>(); let done = 0; const expected = new Map<string, string>();
  // project -> person -> amounts
  const entries = new Map<string, Map<string, { hours: number; wages: number; burden: number }>>(); const used = new Set<string>();
  for (const l of tlines) {
    if (l.status !== 'approved' && l.status !== 'exported') { waiting.set(l.timesheet_id, 1); continue; }
    const isChanged = changedSheets.has(l.timesheet_id);
    if (mode === 'corrections' ? !isChanged : (l.intacct_batch && !again)) { if (!isChanged) done++; continue; }
    expected.set(l.timesheet_id, l.intacct_batch ?? '');
    const p = projects.get(l.project_id); if (!p) continue;
    const r = rates.get(l.person_id); const name = people.get(l.person_id) ?? 'Someone';
    const hc = hourlyCost(r, pay);
    if (hc == null) { exc(`rate-${l.person_id}`, { what: `${name} has no hourly cost (${r?.rate ? 'paid per job' : 'no pay rate'})`, fix: 'Set the pay rate under Timesheets > Pay rates.', link: '/timesheets' }); continue; }
    if (s.employeeDim && !r?.employee_no) exc(`emp-${l.person_id}`, { what: `${name} has no employee number`, fix: 'Add the Intacct employee ID under Timesheets > Pay rates.', link: '/timesheets' });
    const d = p.division_id ? divs.get(p.division_id) : null;
    if (!d) exc(`pd-${p.id}`, { what: `Project ${p.number} has no division, so its labour has no department or location`, fix: 'Set the division on the project.', link: `/projects/${p.number}` });
    else if (!d.cost_centre || !d.location) exc(`dv-${d.id}`, { what: `Division ${d.code} is missing its cost centre or location code`, fix: 'Add both under Project controls > Divisions.', link: '/controls' });
    const w = Math.floor(daysBetween(per0, l.work_date) / 7);
    const wages = (Number(l.hours) || 0) * (hc + (prem.get(`${l.person_id}|${w}`) ?? 0));
    const byP = entries.get(p.id) ?? new Map(); const e = byP.get(l.person_id) ?? { hours: 0, wages: 0, burden: 0 };
    e.hours += Number(l.hours) || 0; e.wages += wages; e.burden += wages * (burdens.get(p.id) ?? 0) / 100;
    byP.set(l.person_id, e); entries.set(p.id, byP); used.add(l.timesheet_id);
  }
  return { s, entries, projects, divs, people, rates, used: [...used], waiting: waiting.size, already: done, exceptions, sheetFp, expected, changed: [...changedSheets.values()] };
}

function glCsv(d: Awaited<ReturnType<typeof glData>>, from: string, to: string, today: string) {
  const s = d.s; const date = to > today ? today : to;
  const head = ['DONOTIMPORT', 'JOURNAL', 'DATE', 'DESCRIPTION', 'REFERENCE_NO', 'LINE_NO', 'ACCT_NO', 'DEBIT', 'CREDIT', 'MEMO', 'LOCATION_ID', 'DEPT_ID', 'GLENTRY_PROJECTID', 'GLENTRY_CUSTOMERID', ...(s.employeeDim ? ['GLENTRY_EMPLOYEEID'] : [])];
  const rows: (string | number)[][] = []; let debits = 0; let entries = 0;
  for (const [pid, byPerson] of [...d.entries].sort((a, b) => (d.projects.get(a[0])?.number ?? '').localeCompare(d.projects.get(b[0])?.number ?? ''))) {
    const p = d.projects.get(pid)!; const dv = p.division_id ? d.divs.get(p.division_id) : null;
    const out: (string | number)[][] = []; let wages = 0, burden = 0;
    for (const [person, e] of [...byPerson].sort((a, b) => (d.people.get(a[0]) ?? '').localeCompare(d.people.get(b[0]) ?? ''))) {
      const amt = c2(e.wages + e.burden); if (!amt) continue;
      wages += c2(e.wages); burden += c2(amt - c2(e.wages));
      out.push([s.labourCost, amt, '', `${d.people.get(person) ?? ''} ${e.hours.toFixed(2)} h`, person]);
    }
    if (!out.length) continue;
    burden = c2(burden); wages = c2(wages);
    // Credits balance the entry to the cent: accrued wages, and payroll burden to its own account when one is set.
    const credits: [string, number, string][] = s.burdenAccrual && burden ? [[s.wagesAccrual, wages, 'Accrued wages'], [s.burdenAccrual, burden, 'Accrued payroll burden']] : [[s.wagesAccrual, c2(wages + burden), 'Accrued wages and burden']];
    const lines = [...out.map(o => ({ acct: o[0] as string, debit: o[1] as number, credit: '' as string | number, memo: o[3] as string, emp: d.rates.get(o[4] as string)?.employee_no ?? '' })), ...credits.filter(c => c[1]).map(c => ({ acct: c[0], debit: '' as string | number, credit: c[1], memo: c[2], emp: '' }))];
    lines.forEach((l, n) => rows.push(['', n === 0 ? s.journal : '', n === 0 ? fmtDate(date, s.dateFormat) : '', n === 0 ? `Labour ${p.number} ${from} to ${to}` : '', n === 0 ? `${p.number}-${to}`.slice(0, 20) : '',
      String(n + 1), l.acct, l.debit, l.credit, l.memo, dv?.location ?? '', dv?.cost_centre ?? '', p.number, p.customer_acct ?? '', ...(s.employeeDim ? [l.emp] : [])]));
    debits += out.reduce((n, o) => n + (o[1] as number), 0); entries++;
  }
  return { head, rows, total: c2(debits), entries };
}

// ---------------- routes ----------------
function period(c: any, t: Tenant) {
  const today = localToday(t.company.timezone);
  let from = c.req.query('from') ?? '', to = c.req.query('to') ?? '';
  if (!DAY.test(from) || !DAY.test(to)) { const p = periodOf(paySettings(t), addDays(today, -14)); from = p.start; to = p.end; }
  if (from > to) throw fail('The period starts after it ends.');
  if (daysBetween(from, to) > 366) throw fail('Export at most a year at a time.');
  return { from, to, today };
}

accounting.get('/', async c => {
  const t = need(c, 'billing'); const { from, to, today } = period(c, t);
  const [ar, gl, batches] = await Promise.all([
    arData(t, from, to, false), glData(t, from, to, false),
    batchList(t, 30),
  ]);
  const glPreview = glCsv(gl, from, to, today);
  return c.json({ from, to, today, periods: [periodOf(paySettings(t), today), periodOf(paySettings(t), addDays(today, -14)), periodOf(paySettings(t), addDays(today, -28))],
    settings: intacctSettings(t), revenueKeys: REVENUE_KEYS.map(k => ({ key: k, label: REVENUE_LABEL[k] })),
    ar: { ready: ar.ready, already: ar.already, drafts: ar.drafts.length, changed: ar.changed, exceptions: ar.exceptions, total: c2(ar.ready.reduce((n, i) => n + i.total, 0)) },
    gl: { entries: glPreview.entries, total: glPreview.total, timesheets: gl.used.length, waiting: gl.waiting, already: gl.already, changed: gl.changed, exceptions: gl.exceptions,
      projects: [...gl.entries].map(([pid, m]) => ({ number: gl.projects.get(pid)?.number, name: gl.projects.get(pid)?.name, people: m.size, hours: q2([...m.values()].reduce((n, e) => n + e.hours, 0)), cost: c2([...m.values()].reduce((n, e) => n + e.wages + e.burden, 0)) })) },
    batches,
    source: 'Sage Intacct help, checked 2026-12-08: CSV import AR invoices and GL journal entries. Header names must match the template your Intacct company downloads; check them against it before the first import.' });
});

/** Save the account mapping. Owner and office. */
accounting.put('/settings', async c => {
  const t = need(c, 'billing'); const b = await c.req.json<any>();
  const acct = (v: unknown, label: string) => { const x = String(v ?? '').trim(); if (x && !ACCT.test(x)) throw fail(`${label}: an account number is letters, numbers, dot, dash or underscore, up to 24.`); return x; };
  const revenue: Record<string, string> = {}; for (const k of REVENUE_KEYS) revenue[k] = acct(b.revenue?.[k], REVENUE_LABEL[k]);
  const journal = String(b.journal ?? '').trim().toUpperCase(); if (journal && !/^[A-Z0-9]{1,4}$/.test(journal)) throw fail('The journal symbol is up to 4 letters or numbers, as in Intacct.');
  const col = String(b.arProjectColumn ?? '').trim(); if (col && !/^[A-Z][A-Z0-9_]{1,40}$/.test(col)) throw fail('The project column name is the header from your Intacct template, in capitals, for example PROJECTID.');
  const next: IntacctSettings = { dateFormat: ['MM/DD/YYYY', 'YYYY-MM-DD', 'DD/MM/YYYY'].includes(b.dateFormat) ? b.dateFormat : 'MM/DD/YYYY', repeatHeader: !!b.repeatHeader, arProjectColumn: col, revenue,
    gst: acct(b.gst, isGst5(await companyTax(t)) ? 'GST' : 'Tax collected'), labourCost: acct(b.labourCost, 'Labour cost'), wagesAccrual: acct(b.wagesAccrual, 'Accrued wages'), burdenAccrual: acct(b.burdenAccrual, 'Accrued burden'), journal, employeeDim: b.employeeDim !== false };
  const row = await c.env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first<any>();
  let cur: any = {}; try { cur = JSON.parse(row?.settings || '{}'); } catch { /* start fresh */ }
  await c.env.DB.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify({ ...cur, intacct: next }), t.company.id).run();
  return c.json({ ok: true, settings: next });
});

const KEY_RE = /^[A-Za-z0-9_-]{8,80}$/;
const BATCH_COLS = 'id, kind, period_from, period_to, ref_ids, items, line_count, total, again, correction, filename, created_by, created_at, confirmed_at, confirmed_by, voided_at, voided_by, void_reason';
/** Batches newest first, each with its state and how many of its records have since moved to a later batch. */
async function batchList(t: Tenant, limit: number) {
  const rows = (await t.db.prepare(`SELECT ${BATCH_COLS} FROM accounting_exports ORDER BY created_at DESC LIMIT ?`).bind(limit).all<any>()).results;
  const out = [];
  for (const b of rows) {
    let ids: string[] = []; try { ids = JSON.parse(b.ref_ids || '[]'); } catch { /* none */ }
    let still = 0;
    const table = b.kind === 'ar_invoices' ? 'invoices' : 'timesheets';
    for (let i = 0; i < ids.length; i += 500) { const part = ids.slice(i, i + 500); still += Number((await t.db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE intacct_batch=? AND id IN (${part.map(() => '?').join(',')})`).bind(b.id, ...part).first<any>())?.n ?? 0); }
    const { ref_ids: _r, ...rest } = b;
    out.push({ ...rest, state: b.voided_at ? 'voided' : b.confirmed_at ? 'imported' : 'waiting', records: ids.length, moved: b.voided_at ? 0 : ids.length - still });
  }
  return out;
}

/**
 * Make the file. One request makes at most one batch, whatever happens to the connection or the reply:
 * - the request carries a key (the Idempotency-Key header the web app sends with every change); a repeat of that key
 *   gets the batch the first one made, never a second file;
 * - the batch row and the marking of every record in it are one transaction: both happen or neither does;
 * - a record is only marked if it is still in the state this request read (not yet in a batch, or in the batch it was
 *   in), so two people exporting at once can't both put the same invoice in a file.
 * mode 'corrections' sends only records changed after they were exported (see `changed`), as a correction batch.
 */
accounting.post('/export', async c => {
  const t = need(c, 'billing'); const b = await c.req.json<any>();
  const kind = b.kind === 'gl_labour' ? 'gl_labour' : b.kind === 'ar_invoices' ? 'ar_invoices' : '';
  if (!kind) throw fail('Pick AR invoices or the labour journal.');
  const from = String(b.from ?? ''), to = String(b.to ?? ''); if (!DAY.test(from) || !DAY.test(to) || from > to) throw fail('Pick the period.');
  const mode: Mode = b.corrections ? 'corrections' : b.again ? 'again' : 'new';
  const key = String(c.req.header('idempotency-key') ?? b.key ?? '');
  if (key && !KEY_RE.test(key)) throw fail('Refresh the page and try again (the request key is not valid).');
  if (mode !== 'new' && !key) throw fail('Refresh the page and try again: sending again needs a request key.');
  const prior = async () => key ? t.db.prepare('SELECT id, filename, items, line_count, total FROM accounting_exports WHERE request_key=?').bind(key).first<any>() : null;
  const repeat = (r: any) => c.json({ id: r.id, filename: r.filename, items: r.items, lines: r.line_count, total: r.total, repeat: true });
  { const p = await prior(); if (p) return repeat(p); }

  let csv = '', items = 0, lineCount = 0, total = 0;
  let marks: { id: string; fp: string | null; expect: string }[] = [];
  if (kind === 'ar_invoices') {
    const d = await arData(t, from, to, mode);
    if (d.exceptions.length) throw fail(`Fix these first: ${d.exceptions.slice(0, 3).map(e => e.what).join('; ')}${d.exceptions.length > 3 ? ` and ${d.exceptions.length - 3} more` : ''}.`, 409);
    if (!d.ready.length) {
      if (mode === 'corrections') throw fail('Nothing in this period changed after it was exported.');
      if (d.changed.length) throw fail(`Nothing new to send, but ${d.changed.length === 1 ? `${d.changed[0].number} was` : `${d.changed.length} invoices were`} changed after export (${d.changed.slice(0, 3).map((x: any) => `${x.number} in ${x.batch}`).join(', ')}). Send the corrections instead.`, 409);
      throw fail(d.already.length ? 'Every invoice in this period is already in a batch. Tick "Send again" only if Intacct does not have them.' : 'No invoices in this period.');
    }
    const f = arCsv(d); csv = toCsv(f.head, f.rows); items = d.ready.length; lineCount = f.rows.length; total = f.total;
    marks = d.ready.map(i => ({ id: i.id, fp: i.fp, expect: i.batch ?? '' }));
  } else {
    const d = await glData(t, from, to, mode);
    if (d.exceptions.length) throw fail(`Fix these first: ${d.exceptions.slice(0, 3).map(e => e.what).join('; ')}${d.exceptions.length > 3 ? ` and ${d.exceptions.length - 3} more` : ''}.`, 409);
    const f = glCsv(d, from, to, localToday(t.company.timezone));
    if (!f.entries) {
      if (mode === 'corrections') throw fail('No timesheet in this period changed after it was exported.');
      if (d.changed.length) throw fail(`Nothing new to send, but ${d.changed.length} timesheet${d.changed.length === 1 ? ' was' : 's were'} changed after export. Send the corrections instead.`, 409);
      throw fail(d.already ? 'The approved project labour in this period is already in a batch.' : 'No approved timesheet hours on project jobs in this period.');
    }
    csv = toCsv(f.head, f.rows); items = f.entries; lineCount = f.rows.length; total = f.total;
    marks = d.used.map(id => ({ id, fp: d.sheetFp.get(id) ?? null, expect: d.expected.get(id) ?? '' }));
  }
  const id = `ax-${crypto.randomUUID().slice(0, 10)}`; const now = nowIso();
  const filename = `intacct-${kind === 'ar_invoices' ? 'ar-invoices' : 'labour-journal'}-${from}-to-${to}${mode === 'corrections' ? '-corrections' : ''}.csv`;
  const table = kind === 'ar_invoices' ? 'invoices' : 'timesheets';
  const tx = (t.db as any).tx?.bind(t.db) as undefined | (<T>(fn: (q: (sql: string, v?: unknown[]) => Promise<{ rows: any[]; rowCount: number }>) => Promise<T>) => Promise<T>);
  if (!tx) throw fail('Exports need the Postgres database.', 503);
  try {
    await tx(async q => {
      await q('INSERT INTO accounting_exports (id,kind,period_from,period_to,ref_ids,items,line_count,total,again,correction,filename,file,created_by,created_at,request_key) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [id, kind, from, to, JSON.stringify(marks.map(m => m.id)), items, lineCount, total, mode === 'again' ? 1 : 0, mode === 'corrections' ? 1 : 0, filename, csv, t.actor, now, key || null]);
      for (const m of marks) {
        const r = await q(`UPDATE ${table} SET intacct_batch=?, intacct_fp=? WHERE id=? AND COALESCE(intacct_batch,'')=?`, [id, m.fp, m.id, m.expect]);
        if (r.rowCount !== 1) throw fail('Someone else just exported some of these. Nothing was saved; refresh to see the latest batches.', 409);
      }
    });
  } catch (e: any) {
    if (e?.code === '23505' && /request_key/.test(String(e?.constraint ?? e?.message))) { const p = await prior(); if (p) return repeat(p); }
    throw e;
  }
  await logEvent(t.db, { kind: 'invoice', actor: t.actor, title: `Sage Intacct ${kind === 'ar_invoices' ? 'AR invoices' : 'labour journal'} for ${from} to ${to}: ${items} ${kind === 'ar_invoices' ? 'invoices' : 'entries'}, ${flat(total)}${mode === 'again' ? ' (sent again)' : mode === 'corrections' ? ' (corrections)' : ''}`, links: [] } as any).catch(() => 0);
  return c.json({ id, filename, items, lines: lineCount, total });
});

/** Every batch with its state: waiting for import, imported (someone confirmed Intacct took it), or voided. */
accounting.get('/batches', async c => { const t = need(c, 'billing'); return c.json({ batches: await batchList(t, 200) }); });

/** Intacct accepted the file: the batch counts as posted from here on and can no longer be voided. */
accounting.post('/batch/:id/confirm', async c => {
  const t = need(c, 'billing');
  const r = await t.db.prepare('UPDATE accounting_exports SET confirmed_at=?, confirmed_by=? WHERE id=? AND confirmed_at IS NULL AND voided_at IS NULL').bind(nowIso(), t.actor, c.req.param('id')).run();
  if (!r.meta.changes) { const b = await t.db.prepare('SELECT confirmed_at, voided_at FROM accounting_exports WHERE id=?').bind(c.req.param('id')).first<any>(); throw fail(!b ? 'Batch not found' : b.voided_at ? 'This batch was voided.' : 'Already marked imported.', b ? 409 : 404); }
  await logEvent(t.db, { kind: 'invoice', actor: t.actor, title: `Sage Intacct batch ${c.req.param('id')} marked imported`, links: [] } as any).catch(() => 0);
  return c.json({ ok: true });
});

/** Intacct rejected the file or it was never imported: the batch is kept (and still downloadable) but its records are
 *  free to go in the next export. Not allowed once it was marked imported. */
accounting.post('/batch/:id/void', async c => {
  const t = need(c, 'billing'); const b = await c.req.json<any>().catch(() => ({}));
  const reason = String(b.reason ?? '').trim().slice(0, 300); if (!reason) throw fail('Say why (for example: Intacct rejected the file).');
  const id = c.req.param('id');
  const row = await t.db.prepare('SELECT kind, confirmed_at, voided_at FROM accounting_exports WHERE id=?').bind(id).first<any>();
  if (!row) throw fail('Batch not found', 404);
  if (row.voided_at) throw fail('Already voided.', 409);
  if (row.confirmed_at) throw fail('This batch was marked imported in Intacct. Reverse it in Intacct and export a correction instead.', 409);
  const table = row.kind === 'ar_invoices' ? 'invoices' : 'timesheets';
  await (t.db as any).tx(async (q: any) => {
    const v = await q('UPDATE accounting_exports SET voided_at=?, voided_by=?, void_reason=? WHERE id=? AND voided_at IS NULL AND confirmed_at IS NULL', [nowIso(), t.actor, reason, id]);
    if (v.rowCount !== 1) throw fail('This batch changed while you were looking. Refresh.', 409);
    await q(`UPDATE ${table} SET intacct_batch=NULL, intacct_fp=NULL WHERE intacct_batch=?`, [id]);
  });
  await logEvent(t.db, { kind: 'invoice', actor: t.actor, title: `Sage Intacct batch ${id} voided: ${reason}`, links: [] } as any).catch(() => 0);
  return c.json({ ok: true });
});

/** Download a batch's file exactly as it was made. */
accounting.get('/batch/:id', async c => {
  const t = need(c, 'billing');
  const r = await t.db.prepare('SELECT filename, file FROM accounting_exports WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!r) throw fail('Batch not found', 404);
  return new Response(r.file, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${r.filename}"` } });
});
