// A page that promises a list has to hold it. Asked to put the customers in a wiki, the AI sometimes saved a page saying only
// "Customer list", without looking anyone up (2026-12-23). Checked before a change to a linked tool is prepared, so it can't reach
// Confirm or go by itself. It goes by the words alone: a page with even one name or number of its own passes.
const texts = (x: unknown, deep = 0): string[] => typeof x === 'string' ? [x] : typeof x === 'number' ? [String(x)] : x && typeof x === 'object' && deep < 12 ? Object.values(x).flatMap(v => texts(v, deep + 1)) : [];
const words = (x: unknown): string[] => texts(x).join('\n').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** Where a tool keeps what a page says. Descriptions are left out: a board or a folder may be named "Supplier list" with none. */
const BODY = /^(body|content|contents|text|markdown|html|children|blocks|page_?content|body_?(html|text|markdown))$/i;
const PROMISE = /\b(lists?|listing|table|directory|summary|report|roster|schedule|breakdown|overview)\b/i;
/** The person wants it empty for now. */
const BLANK = /\b(blank|empty|title only|only (a|the) title|just (a|the) title|placeholder|fill (it|this|that) in|template)\b/i;
/** Words that only say a list is coming, and of what. What the person typed is not in here: a page may be made of their own words. */
const FILLER = new Set('a an the of our your their all every and with for in on to is are this that it here page pages list lists listing table directory summary report roster schedule breakdown overview contains contain shows show below following current added add coming soon type paragraph text content object heading rich_text doc div h1 h2 p ul li br wiki company business customer customers client clients supplier suppliers vendor vendors job jobs people staff team crew employee employees invoice invoices quote quotes rental rentals vehicle vehicles truck trucks equipment part parts stock hours contact contacts site sites price prices rate rates'.split(' '));

/** Each place in what is sent that has room for a page's words, with those words and everything beside them. */
function pages(schema: any, v: any, out: { body: unknown; beside: unknown }[], deep = 0): void {
  if (deep > 6 || !schema || typeof schema !== 'object') return;
  if (Array.isArray(v)) { for (const x of v.slice(0, 50)) pages(schema.items, x, out, deep + 1); return; }
  if (!v || typeof v !== 'object') return;
  const p = schema.properties && typeof schema.properties === 'object' ? schema.properties : {}, room = Object.keys(p).filter(k => BODY.test(k));
  if (room.length) { out.push({ body: room.map(k => v[k]).filter(x => x !== undefined && x !== null), beside: Object.fromEntries(Object.entries(v).filter(([k]) => !room.includes(k))) }); return; }
  for (const k of Object.keys(p)) pages(p[k], v[k], out, deep + 1);
}

/** Why this may not be prepared, or ''. asked: what the person typed. */
export function hollow(part: string, schema: unknown, send: unknown, asked: string): string {
  if (!/(create|add|new|append|write|insert|publish|post|save)/i.test(part) || /comment|message|reply|chat/i.test(part) || BLANK.test(asked)) return '';
  const found: { body: unknown; beside: unknown }[] = []; pages(schema, send, found);
  for (const { body, beside } of found) {
    if (!PROMISE.test([asked, ...texts(beside), ...texts(body)].join('\n'))) continue;
    const title = new Set(words(beside).flatMap(w => [w, w.replace(/s$/, ''), `${w}s`])), own = words(body).filter(w => !FILLER.has(w) && !title.has(w));
    if (!own.length) return 'Not prepared: that page would hold only a title. Look up what belongs on it first, then send this again with every line written out in the page itself. If the records have nothing, make no page and say so.';
  }
  return '';
}
