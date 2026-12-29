// What the builder is told about one company: the lists and changes the owner's own role allows, by name and field.
// Names of fields and how many rows there are. No record, customer, rate or person is ever put in front of the builder. How they do
// things (skills.ts) is added by routes.ts: words the owner wrote, or gave as a file of how they work.
import { CORE_SOURCES, sourceOpen, type Field } from '../viewspec';
import { kindsFor } from '../agent-changes';
import { companyContext, permissions, type Tenant } from '../tenant';
import { localToday } from '../sample';
import { coreFor } from '../custom';
import { DETAILS } from './site';
import type { World } from './agent';

/** Lists that show pay or prices: named on the publish screen. */
export const PRIVATE_LISTS: Record<string, string> = { 'core:pay_rates': 'pay rates', 'core:pay_month': 'hours and pay', 'core:invoices': 'invoice amounts', 'core:purchase_orders': 'supplier costs', 'core:price_sheets': 'supplier prices', 'core:price_book': 'your prices', 'core:emails': 'company emails' };
const fieldText = (f: Field) => `${f.key} [${f.formula ? f.shows : f.type}${f.options ? ': ' + f.options.join('|') : ''}]${f.label.toLowerCase() === f.key.replace(/_/g, ' ') ? '' : ` "${f.label}"`}`;
export function worldOf(t: Tenant, cats: Map<string, { name: string; fields: Field[]; rows?: number }>, rows: Record<string, number> = {}): World {
  const perms = permissions(t.role, t.settings), open = (n: string) => perms.includes(n), has = (n?: number) => n === undefined ? '' : n ? ` ${n} on file today.` : ' Empty today.';
  return {
    saved: Object.entries(DETAILS).filter(([k]) => String((t.settings.details as Record<string, unknown> | undefined)?.[k] ?? '').trim()).map(([, what]) => what),
    company: t.company.name, today: localToday(t.company.timezone), about: companyContext(t.company.name, t.settings).slice(0, 3000),
    lists: [...[...cats].map(([id, v]) => ({ id, name: v.name, keys: v.fields.map(f => f.key), line: `${v.name}, the company's own list. Fields: id, ${v.fields.map(fieldText).join(', ')}.${has(v.rows)}` })),
      ...Object.entries(CORE_SOURCES).filter(([, v]) => sourceOpen(v.need, t.role, open)).map(([k, v]) => ({ id: `core:${k}`, name: v.label.split(':')[0], keys: v.fields.map(f => f.key), line: `${v.label}${v.hint ? ` (${v.hint})` : ''}. Fields: id, ${v.fields.map(fieldText).join(', ')}${v.link.startsWith('{') ? '' : `. Opens at ${v.link}`}.${has(rows[k])}` }))],
    changes: kindsFor(t, 'ask').map(([kind, k]) => ({ kind, line: `${kind} (${k.verb.toLowerCase()} ${k.noun})${k.by ? `: record = ${k.by}` : ''}. fields: ${Object.entries(k.fields ?? {}).map(([n, f]) => `${n}${f.req ? ' (needed)' : ''} = ${f.d}`).join('; ') || 'none'}${k.says ? `. ${k.says}` : ''}` })),
    screens: [...new Set(coreFor(t.settings).map(([, n]) => n))].join(', '),
  };
}
