// Turns the names and numbers inside free text (the AI brief, "Just happened" lines) into links to their own pages
// (Rylee's review, finding 2: "nothing on Home opens"). Only entities that actually appear in the given texts come back,
// so the list stays small and never names a record the reader wasn't already shown.
import type { Tenant } from './tenant';

export interface TextLink { text: string; to: string }

const NUM = /\b[A-Z]{1,5}-\d{2,6}\b/g;

export async function linksFor(t: Tenant, texts: (string | null | undefined)[]): Promise<TextLink[]> {
  const all = texts.filter(Boolean).join('\n');
  if (!all.trim()) return [];
  const nums = [...new Set(all.match(NUM) ?? [])].slice(0, 200);
  const db = t.db;
  const q = async (sql: string, binds: unknown[] = []) => (await db.prepare(sql).bind(...binds).all<any>().catch(() => ({ results: [] as any[] }))).results;
  const marks = nums.map(() => '?').join(',');
  const [people, customers, units, jobs, tickets, invoices, rentals, safety, quotes] = await Promise.all([
    q(`SELECT id, name FROM people WHERE status='active'`),
    q(`SELECT id, name FROM customers`),
    nums.length ? q(`SELECT id, unit_no FROM units WHERE unit_no IN (${marks})`, nums) : [],
    nums.length ? q(`SELECT id, number FROM jobs WHERE number IN (${marks})`, nums) : [],
    nums.length ? q(`SELECT id, number FROM field_tickets WHERE number IN (${marks})`, nums) : [],
    nums.length ? q(`SELECT id, number FROM invoices WHERE number IN (${marks})`, nums) : [],
    nums.length ? q(`SELECT number FROM rentals WHERE number IN (${marks})`, nums) : [],
    nums.length ? q(`SELECT id, number FROM safety_forms WHERE number IN (${marks})`, nums) : [],
    nums.length ? q(`SELECT id, number FROM quotes WHERE number IN (${marks})`, nums) : [],
  ]);
  const out = new Map<string, string>();
  const put = (text: string | null | undefined, to: string) => { if (text && text.length > 2 && !out.has(text) && all.includes(text)) out.set(text, to); };
  // Numbers first: a job number wins over a unit with the same code only if no unit has it (units are what people say).
  for (const u of units) put(u.unit_no, `/fleet/${u.id}`);
  for (const j of jobs) put(j.number, `/jobs/${j.id}`);
  for (const x of tickets) put(x.number, `/tickets/${x.id}`);
  for (const x of invoices) put(x.number, `/invoices/${x.id}`);
  for (const r of rentals) put(r.number, `/rentals?open=${encodeURIComponent(r.number)}`);
  for (const x of safety) put(x.number, `/safety/${x.id}`);
  for (const x of quotes) put(x.number, `/quotes/${x.id}`);
  for (const p of people) put(p.name, `/people/${p.id}`);
  for (const c of customers) put(c.name, `/customers/${c.id}`);
  // Longest first, so "Wolf Willow Energy Ltd" is matched before "Wolf Willow".
  return [...out].map(([text, to]) => ({ text, to })).sort((a, b) => b.text.length - a.text.length);
}
