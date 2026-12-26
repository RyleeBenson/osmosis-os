// The tax a company charges its customers.
// The choice is settings.tax. Each quote, work order, master work order and invoice keeps the tax it was made with (tax_name and
// tax_rate, migration 0096), so changing the setting never changes what a customer was already sent. Pure data and functions:
// the server and the web app both read this file, so they can't disagree. The company's own choice is looked up in companytax.ts.

import { roundTo } from './currency.ts';

/** rate is a percent. 0: no tax is charged. null: nobody has said yet, so none is added and the page says so. */
export interface Tax { name: string; rate: number | null }
/** claim: the owner gets back the tax they pay on purchases. code: what their accounting software calls this tax. */
export interface CompanyTax extends Tax { claim: boolean; code: string }

export const GST5: CompanyTax = { name: 'GST', rate: 5, claim: true, code: 'GST' };
export const NOT_SAID: CompanyTax = { name: '', rate: null, claim: false, code: '' };
/** What every company was before owners could choose. Its amounts, words and files stay exactly as they were. */
export const isGst5 = (t: Tax) => t.name === 'GST' && t.rate === 5;

/** The tax on a saved quote, work order or invoice. */
export const taxOf = (row: { tax_name?: string | null; tax_rate?: number | null }): Tax => row.tax_rate == null ? { name: '', rate: null } : { name: row.tax_name ?? '', rate: Number(row.tax_rate) };
export const sameTax = (a: Tax, b: Tax) => a.rate === b.rate && (!a.rate || a.name === b.name);
const money = (n: number) => roundTo(n);
export const taxOn = (subtotal: number, t: Tax) => t.rate ? money(subtotal * (t.rate / 100)) : 0;

/** "GST 5%", "Sales tax 8.25%". Nothing when no tax is charged. */
export const taxLabel = (t: Tax) => t.rate ? `${t.name} ${t.rate}%` : '';
/** What follows a total on a quote, work order or invoice: "incl. GST", nothing when no tax is charged, "before tax" when nobody has said. */
export const inclTax = (t: Tax) => t.rate ? `incl. ${t.name}` : t.rate == null ? 'before tax' : '';
/** The same in a sentence: "$105.00 including GST". */
export const includingTax = (t: Tax) => t.rate ? `including ${t.name}` : t.rate == null ? 'before tax' : '';
/** The company's registration number for it: "GST number". */
export const taxNumber = (t: Tax) => t.rate && t.name.toLowerCase() !== 'tax' ? `${t.name} number` : 'Tax number';
/** Under a price a customer sees when the company hasn't said which tax it charges. */
export const TAX_NOT_IN = 'Tax is not included.';

/** Canada's GST and HST, where a deposit is taxed when it is applied to the work (deposits.ts). Elsewhere the rule differs: VAT is
 *  normally due when the deposit is paid. With no tax there is nothing to get wrong. */
export const depositOk = (t: Tax) => t.rate === 0 || t.rate != null && (isGst5(t) || t.name === 'HST' && [13, 14, 15].includes(t.rate));
export const whyNoDeposit = (t: Tax) => t.rate == null ? 'Say which tax you charge first, in Settings under Tax you charge. Then deposit invoices can be made.'
  : `Deposit invoices work with GST and HST for now. In many places ${t.name} is due on the deposit itself, so make this one in your accounting software.`;

/** Totals for a company as a whole, where the parts may carry different taxes: every "GST" we wrote becomes "tax", and goes away for
 *  a company that charges none. A company on GST 5% gets the words back untouched. Only for our own words, never a customer's. */
export function taxWords(t: Tax, s: string): string {
  if (isGst5(t) || !/GST/.test(s)) return s;
  if (t.rate === 0) return s.replace(/ \((?:GST taken out|incl\. GST|before GST|GST included)\)/g, '').replace(/(?:, | · | )?\b(?:before|incl\.|including|with) GST(?: · )?/g, m => m.startsWith(' · ') && m.endsWith(' · ') ? ' · ' : '').replace(/, GST included/g, '').replace(/ ?\bGST extra\./g, '').replace(/\bGST\b/g, 'tax').trim();
  if (t.rate == null) s = s.replace(/\b(?:incl\.|including|with) GST\b/g, 'before tax').replace(/, GST included/g, ' before tax');
  return s.replace(/(^|[.:] )GST\b/g, '$1Tax').replace(/\bGST\b/g, 'tax');
}

/** How much of a card charge at the pump or a till is the price: GST 5% comes back to a company that claims it, so it is taken out.
 *  Anything else is counted as paid, because the tax inside a card charge isn't on file and may not be the one they charge. */
export const cardTax = (t: CompanyTax) => isGst5(t) && t.claim ? 1.05 : 1;
/** What a supplier's bill cost the company: the price when the tax on it comes back, else the whole bill. */
export const billCost = (t: CompanyTax, b: { subtotal?: number | null; total?: number | null }) => t.claim ? Number(b.subtotal) || 0 : Number(b.total) || Number(b.subtotal) || 0;
/** "GST 12345 RT0001" under a company's name. */
export const numbered = (t: Tax, no: string) => t.rate ? `${t.name} ${no}` : `Tax number ${no}`;

/** What the owner typed, checked. */
export function readTax(v: any): CompanyTax {
  if (!v || typeof v !== 'object') throw new Error('Say which tax you charge.');
  const claim = v.claim === true;
  if (v.none === true || Number(v.rate) === 0 && v.rate !== '' && v.rate != null) return { name: '', rate: 0, claim, code: '' };
  const name = String(v.name ?? '').replace(/\s+/g, ' ').trim(), rate = Math.round(Number(String(v.rate ?? '').replace('%', '').trim() || NaN) * 1000) / 1000;
  if (!name) throw new Error('Type the name of the tax, as it should read on an invoice.');
  if (name.length > 24 || !/^[\p{L}\p{M}\p{N} .&/()'’-]+$/u.test(name) || !/\p{L}/u.test(name)) throw new Error('Keep the name of the tax short, in letters: like HST, VAT or Sales tax.');
  // Over 100% is a typing slip: no sales tax is more than the price.
  if (!(rate > 0 && rate <= 100)) throw new Error('Type the rate as a percent, like 13 or 8.25.');
  const code = String(v.code ?? '').replace(/[\r\n"]/g, '').trim().slice(0, 40);
  return { name: /^(gst|hst|vat|pst|qst|tps|tvq|iva)$/i.test(name) ? name.toUpperCase() : name, rate, claim, code };
}
/** The saved choice, or null when there isn't a good one. */
export const savedTax = (settings: any): CompanyTax | null => { const x = settings?.tax; if (!x || typeof x !== 'object') return null; try { return readTax(x.rate === 0 ? { none: true, claim: x.claim } : x); } catch { return null; } };

/** For the AI, after its other rules. Nothing for a company on GST 5%, whose instructions already say it. */
export const taxNote = (t: Tax) => isGst5(t) ? '' : t.rate === 0 ? '\n- This company charges its customers no tax. Where a tool or field says GST, the amounts before and after it are the same: give one amount and leave tax out.'
  : t.rate == null ? '\n- Nobody has said which tax this company charges, so its quotes, work orders and invoices have none added. Where a tool or field says GST, say "before tax". An owner sets it in Settings, under Tax you charge.'
  : `\n- This company charges its customers ${taxLabel(t)}. Where a tool or field says GST it means the tax on that record: write ${t.name}, or "tax" for a total across records, never GST${t.name === 'GST' ? ' at 5%' : ''}.`;
