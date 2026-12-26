// Deposit invoices (2026-12-16). A deposit is asked for when a quote is signed, before there are any work orders, so it is
// an invoice with one line of its own. It is always a draft: a person reads it and sends it.
// GST: a deposit is not payment for the work until it is applied to it (Excise Tax Act s. 168(9), CRA GST 300-6-8, read
// 2026-12-16), so the deposit carries no GST. The invoice for the work charges GST on the whole price and takes the deposit
// off before GST is added. The two invoices together add up to the price plus GST once. HST is the same tax and works the same way.
// Other taxes are not made here yet (tax.ts depositOk): VAT, for one, is normally due when the deposit is paid.
import { cash, roundTo } from './currency';
import type { Tenant } from './tenant';
import { localToday } from './sample';
import { logEvent } from './timeline';
import { type Tax } from './tax';

const nowIso = () => new Date().toISOString();
const money = (n: number) => roundTo(n);
export interface Credit { id: string; number: string; amount: number }
export const extraOf = (i: any): { label?: string; credits?: Credit[] } => { try { return JSON.parse(i?.extra || '{}'); } catch { return {}; } };

export async function nextInvoiceNumber(db: D1Database) {
  const r = await db.prepare(`SELECT MAX(CAST(SUBSTR(number,5) AS INTEGER)) n FROM invoices WHERE number LIKE 'INV-%'`).first<{ n: number }>();
  return `INV-${(r?.n ?? 5000) + 1}`;
}

/** $4,287.50 */
export const dollars = (n: number) => cash(n);
/** One draft deposit for a quote. Asking twice gives the same one back, unless it was voided. */
export async function draftDeposit(t: Tenant, q: { id: string; number: string; title: string; customer_id: string; job_id: string | null; po?: string }, pct: number, subtotal: number, tax: Tax) {
  const db = t.db, amount = money(subtotal * pct / 100);
  if (!(pct > 0 && pct <= 100) || amount <= 0) throw new Error('Set a deposit between 1% and 100% first.');
  const had = await db.prepare(`SELECT id, number FROM invoices WHERE quote_id=? AND kind='deposit' AND status<>'void'`).bind(q.id).first<any>();
  if (had) return { id: had.id as string, number: had.number as string, amount, already: true };
  const today = localToday(t.company.timezone);
  for (let tries = 0; tries < 4; tries++) {
    const id = `inv-${crypto.randomUUID().slice(0, 8)}`, number = await nextInvoiceNumber(db), now = nowIso();
    try {
      await db.prepare(`INSERT INTO invoices (id,number,customer_id,status,issue_date,due_date,po,afe,subtotal,gst,total,notes,kind,quote_id,job_id,extra,created_by,created_at,updated_at,tax_name,tax_rate) VALUES (?,?,?,'draft',?,?,?,'',?,0,?,?,'deposit',?,?,?,?,?,?,?,?)`)
        .bind(id, number, q.customer_id, today, today, q.po ?? '', amount, amount, `This deposit comes off the invoice for the work.${tax.rate ? ` ${tax.name} is charged on that invoice.` : ''}`, q.id, q.job_id, JSON.stringify({ label: `Deposit, ${pct}% of quote ${q.number}: ${q.title}`.slice(0, 200) }), t.actor, now, now, tax.name, tax.rate).run();
      await logEvent(db, { kind: 'invoice', actor: t.actor, title: `Draft deposit invoice ${number}: ${dollars(amount)}`, body: `${pct}% of quote ${q.number}. It waits for someone to read it and send it.`, links: [['customer', q.customer_id], ...(q.job_id ? [['job', q.job_id] as ['job', string]] : [])] });
      return { id, number, amount, already: false };
    } catch (e: any) { if (!/unique|duplicate/i.test(e.message)) throw e; }
  }
  throw new Error('Two invoices were made at the same moment. Try again.');
}

/** What each deposit still has left: its amount less what live invoices already took off. */
async function leftOn(db: D1Database, deposits: any[]) {
  if (!deposits.length) return new Map<string, number>();
  const custs = [...new Set(deposits.map(d => d.customer_id))];
  const used = (await db.prepare(`SELECT extra FROM invoices WHERE status<>'void' AND extra LIKE '%"credits"%' AND customer_id IN (${custs.map(() => '?').join(',')})`).bind(...custs).all<any>()).results.flatMap(i => extraOf(i).credits ?? []);
  return new Map(deposits.map(d => [d.id as string, money(d.subtotal - used.filter(u => u.id === d.id).reduce((n, u) => n + u.amount, 0))]));
}
/** Sent or paid deposits on these jobs, to take off an invoice of `sub` before GST. A draft deposit was never asked for, so it isn't taken off. */
export async function depositCredits(db: D1Database, jobIds: string[], sub: number): Promise<{ credits: Credit[]; off: number }> {
  const ids = [...new Set(jobIds.filter(Boolean))]; if (!ids.length) return { credits: [], off: 0 };
  const ds = (await db.prepare(`SELECT * FROM invoices WHERE kind='deposit' AND status IN ('sent','paid') AND job_id IN (${ids.map(() => '?').join(',')}) ORDER BY issue_date, number`).bind(...ids).all<any>()).results;
  const left = await leftOn(db, ds), credits: Credit[] = []; let off = 0;
  for (const d of ds) { const amount = money(Math.min(left.get(d.id) ?? 0, sub - off)); if (amount > 0) { credits.push({ id: d.id, number: d.number, amount }); off = money(off + amount); } }
  return { credits, off };
}
/** Stops the two ways a customer could be charged twice, or given a deposit back that was never taken. */
export async function checkDepositMove(db: D1Database, i: any, status: string) {
  if (i.kind !== 'deposit') return;
  if (['void', 'draft'].includes(status)) {
    const on = (await db.prepare(`SELECT number, extra FROM invoices WHERE status<>'void' AND customer_id=? AND extra LIKE ?`).bind(i.customer_id, `%"${i.id}"%`).all<any>()).results.filter(x => (extraOf(x).credits ?? []).some(c => c.id === i.id));
    if (on.length) throw new Error(`${on[0].number} already takes this deposit off. Void ${on[0].number} first.`);
  }
  if (status === 'sent' && i.status === 'draft' && i.job_id) {
    const done = await db.prepare(`SELECT v.number FROM field_tickets f JOIN invoices v ON v.id=f.invoice_id WHERE f.job_id=? AND v.status<>'void' LIMIT 1`).bind(i.job_id).first<any>();
    if (done) throw new Error(`The work is already invoiced on ${done.number} with no deposit taken off. Void this deposit, or void ${done.number} and make it again after this is sent.`);
  }
}
