// Which tax this company charges today (tax.ts has the words and sums). Missing means one of two things, and they must not be
// mixed up: a company that made quotes, work orders or invoices before owners could choose has always charged GST 5% and still does; a
// company that has made none is asked. Documents made while nobody has said carry no rate (NULL), so they never look like GST.
import { roundTo } from './currency';
import type { Tenant } from './tenant';
import { GST5, NOT_SAID, savedTax, sameTax, taxOn, type CompanyTax } from './tax';

export async function companyTax(t: Pick<Tenant, 'db' | 'settings'>): Promise<CompanyTax> {
  const set = savedTax(t.settings); if (set) return set;
  if ((t.settings as any)?.presentation) return GST5;
  const r = await t.db.prepare(`SELECT 1 x FROM quotes WHERE sample=0 AND tax_rate IS NOT NULL UNION ALL SELECT 1 FROM field_tickets WHERE sample=0 AND tax_rate IS NOT NULL
    UNION ALL SELECT 1 FROM invoices WHERE sample=0 AND tax_rate IS NOT NULL UNION ALL SELECT 1 FROM master_tickets WHERE sample=0 AND tax_rate IS NOT NULL LIMIT 1`).first();
  return r ? GST5 : NOT_SAID;
}

/** The owner has said which tax they charge. Drafts started before that get it now; anything a customer was sent stays as sent. */
export async function fillDrafts(t: Tenant, tax: CompanyTax) {
  const now = new Date().toISOString();
  for (const table of ['quotes', 'field_tickets', 'invoices'] as const) {
    const rows = (await t.db.prepare(`SELECT id, subtotal FROM ${table} WHERE tax_rate IS NULL AND status='draft'`).all<any>()).results;
    for (const r of rows) { const amount = taxOn(Number(r.subtotal) || 0, tax);
      await t.db.prepare(`UPDATE ${table} SET tax_name=?, tax_rate=?, gst=?, total=?, updated_at=? WHERE id=? AND tax_rate IS NULL AND status='draft' AND subtotal=?`).bind(tax.name, tax.rate, amount, roundTo(Number(r.subtotal) + amount), now, r.id, r.subtotal).run(); }
  }
}
export { sameTax };
