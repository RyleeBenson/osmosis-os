// Fleet, staff and customer import from an Excel or CSV file or a Google Sheet. Columns are matched by name (with synonyms),
// the scheduler can override the mapping, and the preview shows every row's problems before anything is saved.
// Customers (2026-12-15) is the "move over" path from accounting, CRM and field service software: those all export a
// customer or contact list, and no AI reads it, so thousands of rows come in as they are.

export function parseCsv(text: string): string[][] {
  const out: string[][] = []; let row: string[] = [], cell = '', q = false;
  const delim = (text.split('\n')[0].match(/\t/g)?.length ?? 0) > (text.split('\n')[0].match(/,/g)?.length ?? 0) ? '\t' : ',';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true; else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out.map(r => r.map(c => c.trim())).filter(r => r.some(Boolean));
}

/** Some sheets have a title row above the column names: the names are the first row with about as many filled cells as any near it. */
export const headerAt = (rows: string[][]) => Math.max(0, rows.findIndex(r => r.filter(Boolean).length >= Math.min(3, Math.max(...rows.slice(0, 5).map(x => x.filter(Boolean).length)))));

/** Google Sheets link → CSV export URL. Only docs.google.com is fetched (no open proxy). */
export function sheetCsvUrl(url: string) {
  let u: URL; try { u = new URL(url.trim()); } catch { throw new Error('That is not a link.'); }
  if (u.hostname !== 'docs.google.com') throw new Error('Paste a Google Sheets link (docs.google.com), or upload a CSV file.');
  const m = u.pathname.match(/\/spreadsheets\/d\/(e\/)?([\w-]+)/);
  if (!m) throw new Error('That Google link is not a spreadsheet.');
  const gid = u.searchParams.get('gid') ?? (u.hash.match(/gid=(\d+)/)?.[1] ?? '0');
  return m[1] ? `https://docs.google.com/spreadsheets/d/e/${m[2]}/pub?output=csv&gid=${gid}` : `https://docs.google.com/spreadsheets/d/${m[2]}/export?format=csv&gid=${gid}`;
}
export async function fetchSheet(url: string) {
  const r = await fetch(sheetCsvUrl(url), { redirect: 'follow' });
  const text = await r.text();
  if (!r.ok || /^\s*<(!doctype|html)/i.test(text)) throw new Error('Google would not share that sheet. In Google Sheets choose Share → "Anyone with the link can view" (or File → Share → Publish to web → CSV), then paste the link again.');
  return text;
}

export const FIELDS = {
  units: [
    { key: 'unit_no', label: 'Unit #', required: true, syn: ['unit', 'unit #', 'unit no', 'unit number', 'truck', 'truck #', 'asset', 'asset #', 'fleet #', 'fleet number', 'equipment #', 'id'] },
    { key: 'type', label: 'Type', required: true, syn: ['type', 'unit type', 'equipment type', 'class', 'category', 'description', 'kind'] },
    { key: 'make', label: 'Make', syn: ['make', 'manufacturer', 'brand'] },
    { key: 'model', label: 'Model', syn: ['model'] },
    { key: 'year', label: 'Year', syn: ['year', 'yr', 'model year'] },
    { key: 'vin', label: 'VIN', syn: ['vin', 'serial', 'serial #', 'serial number'] },
    { key: 'plate', label: 'Plate', syn: ['plate', 'licence plate', 'license plate', 'plate #'] },
    { key: 'yard', label: 'Location', syn: ['yard', 'location', 'base', 'home yard', 'branch', 'shop'] },
    { key: 'status', label: 'Status', syn: ['status', 'state', 'condition'] },
    { key: 'reg_expiry', label: 'Registration expiry', syn: ['registration', 'registration expiry', 'reg expiry', 'reg exp', 'rego'] },
    { key: 'cvip_expiry', label: 'Inspection expiry', syn: ['inspection', 'inspection expiry', 'inspection due', 'annual inspection', 'cvip', 'cvip expiry', 'cvip due', 'cvip exp'] },
    { key: 'odometer_km', label: 'Odometer (km)', syn: ['odometer', 'km', 'kms', 'mileage', 'odo'] },
    { key: 'engine_hours', label: 'Engine hours', syn: ['hours', 'engine hours', 'hrs', 'engine hrs'] },
    { key: 'service_due_date', label: 'Next service', syn: ['next service', 'service due', 'pm due', 'next pm'] },
    { key: 'capacity', label: 'Capacity', syn: ['capacity', 'size', 'tank size'] },
    { key: 'notes', label: 'Notes', syn: ['notes', 'comments', 'remarks'] },
  ],
  people: [
    { key: 'name', label: 'Name', required: true, syn: ['name', 'employee', 'employee name', 'full name', 'worker'] },
    { key: 'first', label: 'First name', syn: ['first', 'first name', 'given name'] },
    { key: 'last', label: 'Last name', syn: ['last', 'last name', 'surname', 'family name'] },
    { key: 'position', label: 'Position', syn: ['position', 'role', 'title', 'job title', 'trade'] },
    { key: 'yard', label: 'Location', syn: ['yard', 'location', 'base', 'home yard', 'branch'] },
    { key: 'phone', label: 'Phone', syn: ['phone', 'cell', 'mobile', 'phone #', 'cell #'] },
    { key: 'email', label: 'Email', syn: ['email', 'e-mail', 'email address'] },
    { key: 'licence', label: 'Licence class', syn: ['licence', 'license', 'licence class', 'license class', 'class', 'dl class', 'drivers licence'] },
    { key: 'air_brake', label: 'Air brake', syn: ['air brake', 'airbrake', 'q endorsement', 'air', 'q'] },
    { key: 'licence_expiry', label: 'Licence expiry', syn: ['licence expiry', 'license expiry', 'dl expiry', 'licence exp', 'license exp'] },
    { key: 'tickets', label: 'Tickets (list)', syn: ['tickets', 'certifications', 'certs', 'training', 'safety tickets'] },
  ],
  // Order matters: the first synonym found wins, so a company column beats a plain "name" column. Column names are the
  // ones accounting, CRM, field service and contact exports use.
  customers: [
    { key: 'name', label: 'Customer or company', syn: ['customer name', 'customer full name', 'client name', 'company name', 'company', 'organization name', 'organisation name', 'organization 1 - name', 'account name', 'business name', 'customer', 'client', 'account', 'organization', 'display name', 'customer display name', 'associated company', 'contactname'] },
    { key: 'contact', label: 'Contact name', syn: ['contact name', 'primary contact', 'main contact', 'contact person', 'contact', 'full name', 'attention', 'attn', 'name'] },
    { key: 'first', label: 'First name', syn: ['first name', 'first', 'given name', 'firstname'] },
    { key: 'last', label: 'Last name', syn: ['last name', 'last', 'surname', 'family name', 'lastname'] },
    { key: 'role', label: 'Contact role', syn: ['job title', 'title', 'role', 'position', 'organization title', 'organization 1 - title'] },
    { key: 'phone', label: 'Phone', syn: ['phone', 'phone number', 'phone numbers', 'main phone', 'primary phone', 'business phone', 'work phone', 'mobile phone', 'mobile phone number', 'mobile', 'cell', 'phone 1 - value', 'home phone', 'telephone', 'phonenumber'] },
    { key: 'email', label: 'Email', syn: ['email', 'e-mail', 'email address', 'e-mail address', 'main email', 'primary email', 'emails', 'e-mails', 'e-mail 1 - value', 'emailaddress'] },
    { key: 'billing_email', label: 'Billing email', syn: ['billing email', 'invoice email', 'ap email', 'accounts payable email', 'accounting email'] },
    { key: 'site', label: 'Site name', syn: ['site name', 'site', 'property name', 'job site', 'location name'] },
    { key: 'address', label: 'Job or service address', syn: ['service address', 'property address', 'site address', 'job address', 'shipping address', 'ship address', 'service street 1', 'service street', 'shipping street', 'lsd', 'legal land description', 'address', 'street address', 'address line 1', 'street 1', 'street', 'address 1 - formatted', 'business street'] },
    { key: 'city', label: 'City', syn: ['service city', 'property city', 'site city', 'shipping city', 'city', 'town', 'business city'] },
    { key: 'province', label: 'Province, state or region', syn: ['service province', 'service state', 'property province', 'shipping state', 'shipping province', 'province', 'state', 'state/region', 'state/province', 'business state', 'region', 'county', 'prefecture', 'emirate'] },
    { key: 'postal', label: 'Postal or ZIP code', syn: ['service postal code', 'service zip code', 'property postal code', 'shipping zip', 'shipping postal code', 'postal code', 'zip', 'zip code', 'postal', 'postcode', 'post code', 'eircode', 'pin code', 'business postal code'] },
    { key: 'country', label: 'Country', syn: ['service country', 'property country', 'shipping country', 'country', 'country/region', 'business country'] },
    { key: 'access', label: 'Site access notes', syn: ['access notes', 'access', 'site access', 'access instructions', 'gate code', 'gate', 'directions', 'site notes', 'property notes'] },
    { key: 'billing_address', label: 'Billing address (kept in notes)', syn: ['billing address', 'bill address', 'mailing address', 'billing street 1', 'billing street', 'billing address line 1'] },
    { key: 'notes', label: 'Notes', syn: ['notes', 'note', 'comments', 'remarks', 'internal notes'] },
  ],
} as const;
export type ImportKind = keyof typeof FIELDS;
export const isKind = (k: unknown): k is ImportKind => k === 'units' || k === 'people' || k === 'customers';

// Work order columns: a header that names a known work order gets its cells read as an expiry date (or "yes").
export const KNOWN_TICKETS: [string, RegExp][] = [
  ['Standard First Aid', /first aid|\bsfa\b|cpr/i], ['TDG', /\btdg\b|dangerous goods/i], ['WHMIS', /whmis/i],
  ['Confined Space', /confined/i], ['Fall Protection', /fall prot/i],
];

const TYPE_WORDS: [string, RegExp][] = [
  ['excavator', /excavator|\bhoe\b|digger/i], ['skidsteer', /skid\s?-?steer|bobcat/i], ['loader', /loader/i], ['dump', /dump|tipper/i],
  ['tractor', /tractor|semi\b|highway/i], ['trailer', /trailer/i], ['delivery', /delivery|cube|box truck/i], ['straight', /straight truck|flat\s?deck/i],
  ['van', /\bvan\b|transit|sprinter|promaster|express/i], ['pickup', /pick\s?-?up|1 ton|3\/4 ton|crew cab|f-?\d50|silverado|\bram\b/i], ['car', /\bcar\b|sedan|hatchback|\bsuv\b/i],
];
/** The kind a written type means, among the kinds a company has. With an empty list: the standard kind, whoever has it. */
export const typeFromText = (s: string, known: { code: string; label: string }[]) => {
  const t = s.trim(); if (!t) return '';
  const exact = known.find(k => k.code === t.toLowerCase() || k.label.toLowerCase() === t.toLowerCase());
  if (exact) return exact.code;
  return TYPE_WORDS.find(([code, re]) => re.test(t) && (!known.length || known.some(k => k.code === code)))?.[0] ?? '';
};
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);

export function parseDate(s: string): string | null {
  const t = s.trim(); if (!t || /^(n\/?a|none|-|no)$/i.test(t)) return null;
  if (/^\d{4}-\d{1,2}-\d{1,2}/.test(t)) { const [y, m, d] = t.slice(0, 10).split('-').map(Number); return iso(y, m, d); }
  if (/^\d{5}$/.test(t)) { const n = +t; if (n > 30000 && n < 70000) return new Date(Date.UTC(1899, 11, 30) + n * 86400_000).toISOString().slice(0, 10); }
  const sl = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (sl) { let [a, b, y] = [+sl[1], +sl[2], +sl[3]]; if (y < 100) y += 2000; return a > 12 ? iso(y, b, a) : iso(y, a, b); }
  const d = Date.parse(t);
  return Number.isFinite(d) ? new Date(d).toISOString().slice(0, 10) : null;
}
const iso = (y: number, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 && y > 1990 && y < 2100) ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
export const yes = (s: string) => /^(y|yes|true|1|x|✓|q|valid|current)$/i.test(s.trim());

const normHeader = (h: string) => h.toLowerCase().replace(/[_*]+/g, ' ').replace(/\s+/g, ' ').trim();
export function autoMap(kind: ImportKind, headers: string[]): { map: Record<string, number>; tickets: Record<string, number> } {
  const map: Record<string, number> = {};
  const norm = headers.map(normHeader);
  const used = () => new Set(Object.values(map));
  if (kind === 'customers') {
    // Exact names only: "Customer type" or "Email opt-in" must never be read as the customer or the email.
    for (const f of FIELDS.customers) for (const s of f.syn) { const i = norm.findIndex((h, k) => h === s && !used().has(k)); if (i >= 0) { map[f.key] = i; break; } }
    // A list of people with no company column: the person is the customer.
    if (map.name == null && map.contact != null) { map.name = map.contact; delete map.contact; }
    return { map, tickets: {} };
  }
  // Pass 1: exact header matches for every field. Pass 2: partial matches on the columns left over.
  for (const f of FIELDS[kind]) { const i = norm.findIndex(h => (f.syn as readonly string[]).includes(h)); if (i >= 0 && !used().has(i)) map[f.key] = i; }
  for (const f of FIELDS[kind]) {
    if (map[f.key] != null) continue;
    const i = norm.findIndex((h, k) => !used().has(k) && (f.syn as readonly string[]).some(s => s.length > 3 && h.includes(s)));
    if (i >= 0) map[f.key] = i;
  }
  if (kind === 'people' && map.first != null && map.last != null && map.name != null && /first|last|given|surname/.test(norm[map.name])) delete map.name;
  const tickets: Record<string, number> = {};
  if (kind === 'people') norm.forEach((h, i) => { if (Object.values(map).includes(i)) return; const k = KNOWN_TICKETS.find(([, re]) => re.test(h)); if (k && tickets[k[0]] == null) tickets[k[0]] = i; });
  return { map, tickets };
}

export interface CustomerRec { name: string; billing_email: string; notes: string; contacts: { name: string; role: string; phone: string; email: string }[]; sites: { name: string; lsd: string; access: string }[] }
export interface CustomerRow { line: number; rec: CustomerRec; errors: string[]; warns: string[]; exists: boolean; merged: number }
const EMAIL = /[^\s@,;<>"']+@[^\s@,;<>"']+\.[^\s@,;<>"'.]+/;
const low = (s: string) => s.trim().toLowerCase();
/** Lines a report export adds under the list: a total, the print date, the accounting basis. */
const footer = (r: string[]) => { const f = r.filter(Boolean); return f.length === 1 && /^(grand )?total\b|^(accrual|cash) basis|\b(gmt|utc)\s*[-+]?\d/i.test(f[0]); };

/** Rows of a customer or contact export as customers. Several people at one company become one customer with contacts. */
export function customerRows(headers: string[], body: string[][], map: Record<string, number>, firstLine = 2): CustomerRow[] {
  const get = (r: string[], k: string) => map[k] != null && map[k] >= 0 ? (r[map[k]] ?? '').replace(/\s+/g, ' ').trim() : '';
  // A billing address split over columns (street, city, province, postal code) is put back together.
  const bill = map.billing_address != null && /street|line 1/.test(normHeader(headers[map.billing_address] ?? '')) ? headers.map((h, i) => [normHeader(h), i] as const).filter(([h]) => /^bill(ing)? (street 2|address line 2|city|town|province|state|region|county|postal code|post ?code|zip( code)?|country)$/.test(h)).map(x => x[1]) : [];
  const by = new Map<string, CustomerRow>(); const out: CustomerRow[] = [];
  const mails = new Map<string, string>();
  // The country is worth writing on each address only when the list has more than one.
  const abroad = new Set(body.map(r => low(get(r, 'country'))).filter(Boolean)).size > 1;
  body.forEach((r, i) => {
    if (footer(r)) return;
    const company = get(r, 'name').slice(0, 120), person = (get(r, 'contact') || [get(r, 'first'), get(r, 'last')].filter(Boolean).join(' ')).slice(0, 80);
    const name = company || person, errors: string[] = [], warns: string[] = [];
    const raw = get(r, 'email'), email = (EMAIL.exec(raw)?.[0] ?? '').toLowerCase().slice(0, 120), rawBill = get(r, 'billing_email'), billTo = (EMAIL.exec(rawBill)?.[0] ?? '').toLowerCase().slice(0, 120);
    const phone = get(r, 'phone').slice(0, 60);
    if (raw && !email) warns.push(`Email "${raw.slice(0, 60)}" not understood`);
    if (rawBill && !billTo) warns.push(`Billing email "${rawBill.slice(0, 60)}" not understood`);
    const cell = get(r, 'address'), rest = [get(r, 'city'), get(r, 'province'), get(r, 'postal'), abroad ? get(r, 'country') : ''].filter(x => x && !low(cell).includes(low(x)));
    const address = (cell ? [cell, ...rest].join(', ') : '').slice(0, 160), site = get(r, 'site').slice(0, 120);
    const billing = [get(r, 'billing_address'), ...bill.map(k => (r[k] ?? '').trim())].filter(Boolean).join(', ');
    const access = get(r, 'access').slice(0, 500), hasSite = !!(address || site);
    const notes = [get(r, 'notes'), access && !hasSite ? `Access: ${access}` : '', billing && low(billing) !== low(address) ? `Billing address: ${billing}` : ''].filter(Boolean).join('\n').slice(0, 2000);
    if (!name) errors.push('No customer name');
    const contact = email || phone || (person && person !== name) ? [{ name: person || (company ? 'Main contact' : name), role: get(r, 'role').slice(0, 80), phone, email }] : [];
    const sites = address || site ? [{ name: site || cell.split(',')[0].slice(0, 120) || 'Main address', lsd: address, access }] : [];
    const had = name ? by.get(low(name)) : undefined;
    if (had) {
      had.merged++; had.warns.push(...warns);
      for (const x of contact) if (!had.rec.contacts.some(y => low(y.name) === low(x.name) && (low(y.email) === low(x.email) || !x.email))) had.rec.contacts.push(x);
      for (const x of sites) { const y = had.rec.sites.find(z => low(z.lsd) === low(x.lsd) && low(z.name) === low(x.name)); if (y) y.access ||= x.access; else had.rec.sites.push(x); }
      had.rec.billing_email ||= billTo;
      if (notes && !had.rec.notes.includes(notes)) had.rec.notes = [had.rec.notes, notes].filter(Boolean).join('\n').slice(0, 2000);
      return;
    }
    const row: CustomerRow = { line: i + firstLine, rec: { name, billing_email: billTo, notes, contacts: contact, sites }, errors, warns, exists: false, merged: 1 };
    out.push(row); if (name) { by.set(low(name), row); mails.set(low(name), email); }
  });
  // One line for the company: its email is where bills go. Several people there: nobody is guessed to be the payer.
  for (const r of out) if (!r.rec.billing_email && r.merged === 1) r.rec.billing_email = mails.get(low(r.rec.name)) ?? '';
  return out;
}
