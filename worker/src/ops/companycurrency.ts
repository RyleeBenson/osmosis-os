// Changing the currency a company works in (currency.ts has the money itself). It can change only while nothing has gone out to
// a customer or a supplier in the old one: after that, the same numbers under a new sign would be a different price, and totals
// would add two currencies together. So there is no conversion, no rate and no currency on each document. Drafts simply follow.
import type { Tenant } from './tenant';
import { HOME, currencyIn, currencyOf, isCode, plainName } from './currency';
import { countryName, countryOf } from '../country';

/** What went out, by kind: the table, which statuses mean somebody outside has it, and how a person takes it back. */
const OUT: [string, string, string[]][] = [
  ['quotes', 'quote', ['sent', 'accepted']], ['invoices', 'invoice', ['sent', 'paid']], ['field_tickets', 'ticket', ['submitted', 'signed', 'approved', 'disputed', 'invoiced']],
  ['master_tickets', 'daily ticket', ['approved']], ['estimates', 'estimate', ['sent', 'awarded']], ['purchase_orders', 'purchase order', ['issued', 'closed']], ['rentals', 'rental', ['requested', 'confirmed', 'out', 'returned', 'sold']],
];
/** The documents that hold the currency where it is: how many, and the first few by number. Sample records never hold it. */
export async function wentOut(db: D1Database): Promise<{ n: number; some: string[] }> {
  const got = await Promise.all(OUT.map(([table, , st]) => db.prepare(`SELECT number, COUNT(*) OVER () n FROM ${table} WHERE sample=0 AND status IN (${st.map(() => '?').join(',')}) ORDER BY created_at LIMIT 3`).bind(...st).all<any>().then(r => r.results)));
  // A void invoice somebody had already paid on: that money moved in the old currency.
  const paid = (await db.prepare(`SELECT i.number, COUNT(*) OVER () n FROM invoices i WHERE i.status='void' AND EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id=i.id AND p.status IN ('paid','processing')) LIMIT 3`).all<any>()).results;
  const all = [...got, paid];
  return { n: all.reduce((n, r) => n + Number(r[0]?.n ?? 0), 0), some: all.flatMap(r => r.map(x => String(x.number))).slice(0, 3) };
}
const holdsIt = (h: { n: number; some: string[] }, code: string) => {
  const more = h.n - h.some.length, list = more > 0 ? `${h.some.join(', ')} and ${more} more` : h.some.length > 1 ? `${h.some.slice(0, -1).join(', ')} and ${h.some.at(-1)}` : h.some[0];
  return `${list} already went out in ${plainName(code)}, so the currency can’t change now.`;
};

/** For the card in Settings: what it is, what the country suggests, and why it can't change if it can't. */
export async function currencyState(t: Tenant) {
  const code = currencyOf(t.settings), at = countryOf(t.company.timezone), usual = currencyIn(at), held = t.settings.presentation ? { n: 0, some: [] } : await wentOut(t.db);
  return { code, country: countryName(at), usual, held: t.settings.presentation ? 'The demo company stays on Canadian dollars.' : held.n ? holdsIt(held, code) : '' };
}

/** The owner picked one. Returns what to save, or throws with the reason. */
export async function pickCurrency(t: Tenant, to: unknown): Promise<{ currency: string; currencyPicked: true }> {
  if (!isCode(to)) throw new Error('Pick a currency from the list.');
  const was = currencyOf(t.settings);
  if (to !== was) {
    if (t.settings.presentation) throw new Error('The demo company stays on Canadian dollars.');
    const h = await wentOut(t.db); if (h.n) throw new Error(`${holdsIt(h, was)} Void or take back what went out by mistake, and you can change it again.`);
  }
  return { currency: to, currencyPicked: true };
}

/** A new time zone can mean another country. The currency follows only while nobody picked one and nothing went out in it. */
export async function currencyForZone(t: Tenant, zone: string): Promise<string | null> {
  const s = t.settings as any, was = currencyOf(s), now = currencyIn(countryOf(zone));
  if (now === was || s.currencyPicked || s.presentation || s.sandbox || countryOf(zone) === countryOf(t.company.timezone)) return null;
  return (await wentOut(t.db)).n ? null : now;
}

/** A new company's settings with its country's currency in them. Canadian dollars are what no currency means, so nothing is added. */
export const startIn = (settings: string, zone: string) => { const c = currencyIn(countryOf(zone)); return c === HOME ? settings : JSON.stringify({ ...JSON.parse(settings), currency: c }); };
