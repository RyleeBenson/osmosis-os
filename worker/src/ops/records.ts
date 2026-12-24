// Company records: files and notes saved once, linked to what they're about, read by the AI so they can be found
// and cited. Search covers saved records and the inbox, and every result is filtered by role on the server.
// Today search matches words; once an embeddings deployment exists (Canada East), meaning-based search slots in here.
import { Hono } from 'hono';
import type { Env } from '../env';
import { need, can, type Tenant } from './tenant';
import { putFile, isImageDataUrl, fileBase64 } from '../files';
import { claude, newMeter } from '../ai';
import { parseCsv, headerAt } from './importer';
import { sampleKind, SVC_NAME, type SampleKind } from './sample-service';

type Ctx = { Bindings: Env; Variables: any };
export const records = new Hono<Ctx>();
const ROLES = ['owner', 'dispatcher', 'office', 'field', 'supervisor', 'sales', 'customer', 'manager'];
const KINDS = ['document', 'photo', 'rate_sheet', 'msa', 'permit', 'certificate', 'procedure', 'note'];

/** Save a record. Photos are stored (blob storage when configured) and read by the AI into text. */
export async function saveRecord(env: Env, t: Tenant, r: { title: string; kind?: string; source?: string; body?: string; image?: string; job_id?: string; unit_id?: string; person_id?: string; customer_id?: string; roles?: string[]; sample?: boolean }) {
  let fileId: string | null = null, body = (r.body ?? '').slice(0, 20000);
  if (r.image) {
    if (!isImageDataUrl(r.image)) throw new Error('Send a JPEG, PNG or WebP photo under about 4 MB.');
    fileId = await putFile(env, t.db, r.image, !!r.sample, t.company.id);
    if (!body.trim() && !r.sample) body = await readImage(env, t, fileId).catch(() => '');
  }
  const roles = (r.roles?.length ? r.roles : ['owner', 'dispatcher', 'office']).filter(x => ROLES.includes(x));
  if (!roles.includes('owner')) roles.unshift('owner');
  const id = `doc-${crypto.randomUUID()}`;
  await t.db.prepare('INSERT INTO documents (id,title,kind,source,file_id,body,job_id,unit_id,person_id,customer_id,roles,created_by,sample,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, r.title.slice(0, 200), KINDS.includes(r.kind ?? '') ? r.kind : (fileId ? 'photo' : 'note'), r.source ?? 'upload', fileId, body, r.job_id || null, r.unit_id || null, r.person_id || null, r.customer_id || null, roles.join(','), t.actor, r.sample ? 1 : 0, new Date().toISOString()).run();
  return { id, fileId, body };
}

async function readImage(env: Env, t: Tenant, fileId: string) {
  const f = await fileBase64(env, t.db, fileId); if (!f) return '';
  const r = await claude(env, newMeter(), 'sr-haiku', { max_tokens: 1200, messages: [{ role: 'user', content: [
    { type: 'image', source: { type: 'base64', media_type: f.mime, data: f.data } },
    { type: 'text', text: 'Write out the text in this image exactly, then one plain line saying what it is (for example "Rate sheet for Fireweed Oil & Gas, 2026"). No commentary.' }] }] });
  return (r.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n').slice(0, 20000);
}

records.post('/', async c => {
  const t = need(c, 'jobs.write');
  const b = await c.req.json<any>();
  if (!String(b.title ?? '').trim()) return c.json({ error: 'Give it a title.' }, 400);
  try { return c.json(await saveRecord(c.env, t, b)); } catch (e) { return c.json({ error: (e as Error).message }, 400); }
});

/** Search records and the inbox. q = words; job/unit/person/customer narrow it. */
export async function searchRecords(t: Tenant, q: string, f: { job?: string; unit?: string; person?: string; customer?: string } = {}, limit = 20) {
  const words = q.toLowerCase().split(/[^a-z0-9$.-]+/).filter(w => w.length > 1).slice(0, 8);
  const like = words.map(() => `(LOWER(title) LIKE ? OR LOWER(body) LIKE ?)`).join(' OR ');
  const args = words.flatMap(w => [`%${w}%`, `%${w}%`]);
  const where: string[] = [`(',' || roles || ',') LIKE ?`]; const wargs: unknown[] = [`%,${t.role},%`];
  if (like) { where.push(`(${like})`); wargs.push(...args); }
  for (const [k, col] of [['job', 'job_id'], ['unit', 'unit_id'], ['person', 'person_id'], ['customer', 'customer_id']] as const) if (f[k]) { where.push(`${col} = ?`); wargs.push(f[k]); }
  if (t.role === 'customer') { where.push('customer_id = ?'); wargs.push(t.customerId); }
  const docs = (await t.db.prepare(`SELECT id,title,kind,source,file_id,body,job_id,unit_id,person_id,customer_id,created_by,created_at FROM documents WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 200`).bind(...wargs).all<any>()).results;
  let mail: any[] = [];
  if (can(t.role, 'inbox') && (like || f.job || f.customer)) {
    const mw: string[] = []; const ma: unknown[] = [];
    if (like) { mw.push(`(${words.map(() => '(LOWER(subject) LIKE ? OR LOWER(body) LIKE ?)').join(' OR ')})`); ma.push(...args); }
    if (f.job) { mw.push('job_id = ?'); ma.push(f.job); }
    if (f.customer) { mw.push('customer_id = ?'); ma.push(f.customer); }
    mail = (await t.db.prepare(`SELECT id, subject AS title, 'email' AS kind, 'email' AS source, body, job_id, customer_id, from_name AS created_by, received_at AS created_at FROM messages WHERE ${mw.join(' AND ')} ORDER BY received_at DESC LIMIT 100`).bind(...ma).all<any>().catch(() => ({ results: [] as any[] }))).results;
  }
  // Paperwork the company already has, filed here on its own: signed field tickets, invoices and supplier receipts.
  // Each opens its own page. Money stays with the roles that already see it.
  const filed: any[] = [];
  if (!f.unit && !f.person && t.role !== 'customer') {
    const lw = (cols: string[]) => words.length ? ` AND (${words.map(() => `(${cols.map(c => `LOWER(COALESCE(${c},'')) LIKE ?`).join(' OR ')})`).join(' OR ')})` : '';
    const la = (n: number) => words.flatMap(w => Array(n).fill(`%${w}%`));
    const fj = (col: string) => (f.job ? ` AND ${col}.job_id = ?` : '') + (f.customer ? ` AND ${col}.customer_id = ?` : '');
    const fa = [...(f.job ? [f.job] : []), ...(f.customer ? [f.customer] : [])];
    if (can(t.role, 'tickets.approve')) filed.push(...(await t.db.prepare(`SELECT ft.id, 'Signed field ticket ' || ft.number || ' · ' || COALESCE(cu.name,'') AS title, 'ticket' AS kind, ft.description AS body, ft.job_id, ft.customer_id, ft.signed_name AS created_by, ft.signed_at AS created_at FROM field_tickets ft LEFT JOIN customers cu ON cu.id=ft.customer_id WHERE ft.signed_at IS NOT NULL AND ft.status NOT IN ('draft','void')${lw(['ft.number', 'ft.description', 'cu.name', 'ft.po', 'ft.afe'])}${fj('ft')} ORDER BY ft.signed_at DESC LIMIT 60`).bind(...la(5), ...fa).all<any>().catch(() => ({ results: [] as any[] }))).results);
    if (can(t.role, 'billing')) filed.push(...(await t.db.prepare(`SELECT i.id, 'Invoice ' || i.number || ' · ' || COALESCE(cu.name,'') AS title, 'invoice' AS kind, COALESCE(i.notes,'') || ' Total $' || i.total AS body, NULL AS job_id, i.customer_id, i.created_by, COALESCE(i.issue_date, i.created_at) AS created_at FROM invoices i LEFT JOIN customers cu ON cu.id=i.customer_id WHERE i.status <> 'void'${lw(['i.number', 'cu.name', 'i.po', 'i.afe', 'i.notes'])}${f.job ? ' AND 1=0' : ''}${f.customer ? ' AND i.customer_id = ?' : ''} ORDER BY created_at DESC LIMIT 60`).bind(...la(5), ...(f.customer ? [f.customer] : [])).all<any>().catch(() => ({ results: [] as any[] }))).results);
    if (can(t.role, 'spend')) filed.push(...(await t.db.prepare(`SELECT c.id, 'Receipt · ' || c.vendor || CASE WHEN c.ref <> '' THEN ' ' || c.ref ELSE '' END AS title, 'receipt' AS kind, c.description || ' · ' || c.category || ' · $' || c.total AS body, c.job_id, NULL AS customer_id, c.created_by, c.cost_date AS created_at FROM costs c WHERE 1=1${lw(['c.vendor', 'c.ref', 'c.description', 'c.category'])}${f.job ? ' AND c.job_id = ?' : ''}${f.customer ? ' AND 1=0' : ''} ORDER BY c.cost_date DESC LIMIT 60`).bind(...la(4), ...(f.job ? [f.job] : [])).all<any>().catch(() => ({ results: [] as any[] }))).results);
  }
  const score = (r: any) => words.reduce((s, w) => s + (String(r.title).toLowerCase().includes(w) ? 3 : 0) + (String(r.body).toLowerCase().split(w).length - 1), 0);
  return [...docs, ...mail, ...filed].map(r => ({ ...r, score: score(r), snippet: snip(r.body, words) }))
    .sort((a, b) => b.score - a.score || String(b.created_at).localeCompare(String(a.created_at))).slice(0, limit)
    // A procedure is read as a whole (Photo-to-Ask follows every step), and so is a short saved record. A price sheet or
    // other table gives its header and the whole rows that match, never part of a row. The rest stays a snippet.
    .map(({ body, ...r }, i) => {
      const s = String(body ?? '');
      if (r.kind === 'procedure') return { ...r, full_text: atLine(s, 2500) };
      if (r.source === 'email' || !r.title || i > 7) return r;
      const tb = tableOf(s);
      if (tb) { const hit = tb.body.filter(x => words.some(w => x.join(' ').toLowerCase().includes(w))), rows = hit.length ? hit : tb.body; return { ...r, columns: tb.headers, rows: rows.slice(0, 60), rows_matching: hit.length, rows_in_sheet: tb.body.length, ...(rows.length > 60 || tb.cut ? { more: 'There are more rows than shown here. Read the record for all of it.' } : {}) }; }
      return s.length > 240 && s.length <= 1500 ? { ...r, full_text: s } : r;
    });
}
function snip(body: string, words: string[]) {
  const s = String(body ?? ''); const low = s.toLowerCase();
  const hits = words.map(w => low.indexOf(w)).filter(x => x >= 0);
  const i = hits.length ? Math.max(0, Math.min(...hits) - 60) : 0;
  // Start and stop between words: half a number reads as another number ("30" once came through as "3").
  let a = i, b = Math.min(s.length, i + 240);
  while (a > 0 && a > i - 40 && !/\s/.test(s[a - 1])) a--;
  while (b < s.length && b > i + 120 && !/\s/.test(s[b])) b--;
  return `${a > 0 ? '… ' : ''}${s.slice(a, b).replace(/\s+/g, ' ').trim()}${b < s.length ? ' …' : ''}`;
}
/** Text cut at the end of a line (or a word), never inside a number, and marked when there is more. */
export function atLine(s: string, n: number) {
  if (s.length <= n) return s;
  const head = s.slice(0, n), nl = head.lastIndexOf('\n'), sp = head.search(/\s\S*$/), at = nl > n * 0.6 ? nl : sp > 0 ? sp : n;
  return `${head.slice(0, at).trimEnd()}\n(There is more: this is the first part of the record.)`;
}
/** A saved record that is a table (a price sheet as CSV or tab-separated): its headers and rows, or null. A record is kept
 *  up to 20,000 characters, so the last row of a longer one may be broken off and is left out. */
export function tableOf(body: string): { headers: string[]; body: string[][]; cut: boolean } | null {
  const first = body.split('\n').slice(0, 6).filter(l => (l.match(/,|\t/g)?.length ?? 0) >= 1).length;
  if (first < 3) return null;
  const rows = parseCsv(body); if (rows.length < 3) return null;
  const h = headerAt(rows), headers = rows[h]; if (headers.length < 2 || headers.some(x => x.length > 60)) return null;
  let out = rows.slice(h + 1); const fits = out.filter(r => r.length === headers.length).length;
  if (fits < out.length * 0.8) return null;   // a letter with commas in it is not a table
  const cut = body.length >= 20000; if (cut) out = out.slice(0, -1);
  return { headers, body: out, cut };
}
const num = (v: unknown) => { const m = String(v ?? '').replace(/[$,\s]/g, ''); return /^-?\d+(\.\d+)?$/.test(m) ? Number(m) : null; };
const COLS: [string, RegExp][] = [['code', /^(sku|code|part ?(no|num|number|#)?|item ?(no|num|number|code|#)|product (code|no|number)|catalog(ue)? ?(no|number)?)$/], ['name', /^(name|item|description|desc|product|part (name|description)|item (name|description))$/],
  ['price', /^(price|unit price|cost|unit cost|net|net price|price each|each|your price)( \(?(cad|\$)\)?)?$/], ['in_stock', /^(in stock|stock|qty|quantity|available|on hand|qty (on hand|available)|availability)$/], ['lead_days', /^(lead|lead days|lead time|lead time \(?days\)?|days)$/]];

/** Supplier price lists saved in Records, as rows. Only tables with a price column and a part; rate sheets are the
 *  company's own prices and stay out. A record the asker's role can't open is not read. */
export async function readPriceSheets(t: Tenant) {
  if (['customer', 'field', 'supervisor'].includes(t.role)) return { sheets: [] as any[], rows: [] as any[] };
  const docs = (await t.db.prepare(`SELECT id, title, body, created_at FROM documents WHERE (',' || roles || ',') LIKE ? AND kind<>'rate_sheet' AND kind<>'procedure' AND LENGTH(body) > 40 ORDER BY created_at DESC LIMIT 400`).bind(`%,${t.role},%`).all<any>()).results;
  const sup = (await t.db.prepare('SELECT name FROM suppliers').all<any>().catch(() => ({ results: [] as any[] }))).results.map(s => String(s.name)).sort((a, b) => b.length - a.length);
  const rows: any[] = [], sheets: any[] = [];
  for (const d of docs) {
    const tb = tableOf(String(d.body)); if (!tb) continue;
    const at: Record<string, number> = {};
    tb.headers.forEach((h, i) => { const k = h.toLowerCase().replace(/[_\s]+/g, ' ').trim(), m = COLS.find(([key, re]) => at[key] === undefined && re.test(k)); if (m) at[m[0]] = i; });
    if (at.price === undefined || (at.code === undefined && at.name === undefined)) continue;
    const supplier = sup.find(s => String(d.title).toLowerCase().includes(s.toLowerCase())) ?? (/^(.{2,60}?)\s+(price|rates?)\b/i.exec(d.title)?.[1] ?? String(d.title));
    sheets.push({ id: d.id, title: d.title, supplier, saved: String(d.created_at).slice(0, 10), rows: tb.body.length, ...(tb.cut ? { cut: true } : {}) });
    tb.body.forEach((r, i) => { const price = num(r[at.price]); if (price === null) return;
      rows.push({ id: `${d.id}-${i}`, code: at.code !== undefined ? r[at.code] : '', name: at.name !== undefined ? r[at.name] : '', supplier, price, in_stock: at.in_stock !== undefined ? num(r[at.in_stock]) : null, lead_days: at.lead_days !== undefined ? num(r[at.lead_days]) : null, sheet: d.title, saved: String(d.created_at).slice(0, 10) }); });
  }
  return { sheets, rows };
}
/** Every row, newest sheet first. */
export const priceRows = async (t: Tenant) => (await readPriceSheets(t)).rows;
records.get('/price-sheets', async c => {
  const t = need(c, 'ops.read'); if (['customer', 'field', 'supervisor'].includes(t.role)) return c.json({ error: 'Not available for your role.' }, 403);
  const q = String(c.req.query('q') ?? '').toLowerCase().split(/\s+/).filter(w => w.length > 1);
  const { sheets, rows } = await readPriceSheets(t);
  const key = (r: any) => String(r.code || r.name).toLowerCase(), low = new Map<string, number>();
  for (const r of rows) if (r.in_stock > 0 && r.price < (low.get(key(r)) ?? Infinity)) low.set(key(r), r.price);
  for (const r of rows) r.cheapest_in_stock = r.in_stock > 0 && r.price === low.get(key(r));
  const out = q.length ? rows.filter(r => q.some(w => `${r.code} ${r.name} ${r.supplier}`.toLowerCase().includes(w))) : rows;
  return c.json({ sheets, rows: out.sort((a, b) => key(a).localeCompare(key(b)) || a.price - b.price).slice(0, 2000) });
});

records.get('/', async c => {
  const t = need(c, 'ops.read');
  const q = c.req.query();
  return c.json({ results: await searchRecords(t, q.q ?? '', { job: q.job, unit: q.unit, person: q.person, customer: q.customer }, 50) });
});
records.get('/:id', async c => {
  const t = need(c, 'ops.read');
  const d = await t.db.prepare(`SELECT * FROM documents WHERE id=? AND (',' || roles || ',') LIKE ?`).bind(c.req.param('id'), `%,${t.role},%`).first<any>();
  return d ? c.json(d) : c.json({ error: 'Not found or not available for your role.' }, 404);
});

/** Demo company: the company's own procedures (SOPs), so a crew member can photograph what's in front of them and ask
 *  "what's our procedure here?" (Photo-to-Ask). Made up for Northbound; every crew role can read them. Added once each,
 *  by id, so a demo loaded before they existed gets them too. */
const SAMPLE_SOPS: [string, string, string][] = [
  ['doc-sample-sop-1', 'SOP: Vac truck hose and valve check before you pump', 'Procedure VT-02. Before connecting to any tank or cellar: 1. Walk the hose run and look for cuts, soft spots and cracked camlocks; replace a damaged length, do not tape it. 2. Check every camlock is seated and its arms are locked and pinned. 3. Confirm the tank valve is closed and tagged before you connect, and that the customer\'s operator knows you are connecting. 4. Open the truck valve first, then the tank valve slowly. 5. If a camlock or valve leaks while pumping: stop the pump, close the tank valve, then fix it. Note it on the job log with a photo.'],
  ['doc-sample-sop-2', 'SOP: H2S alarm on site', 'Procedure SAF-01. If your personal H2S monitor or the site alarm goes off: 1. Stop work and shut down your equipment if you can do it in seconds. 2. Move upwind or crosswind, away from the source, to the muster point named in the site orientation. 3. Do not go back in to help anyone unless you are trained and wearing supplied-air breathing equipment. 4. Call the site supervisor and dispatch. 5. Nobody goes back in until the site supervisor clears the area. Write it up on a hazard report the same day.'],
  ['doc-sample-sop-3', 'SOP: Hydrovac near a buried line', 'Procedure HV-04. 1. No digging until the locate ticket is confirmed for this job and the locator\'s marks are on site. Check the ticket number against the job. 2. Hand-expose with the hydrovac wand at the pressure set on the truck for line exposure; never use a backhoe inside the area the line owner marked. 3. If the marks are missing, faded or do not match the drawing, stop and call dispatch for a re-locate. 4. Photograph the exposed line with a tape for depth and add it to the job log.'],
  ['doc-sample-sop-4', 'SOP: Gauge or pressure reading that looks wrong', 'Procedure VT-05. If a tank gauge, pressure gauge or level reading on a customer site does not match what the work order says: 1. Do not open anything or start pumping. 2. Take a clear photo of the gauge and its tag. 3. Call the customer\'s operator named on the work order, then dispatch. 4. Write the reading and who you spoke to on the job log. Only continue when the operator tells you to.'],
];
const SVC_SOPS: [string, string, string][] = [
  ['doc-sample-sop-1', 'SOP: Truck scale test with the weight cart', 'Procedure SC-02. Before any test weight goes on a customer scale: 1. Sign in with the scale house and ask them to stop traffic over the scale; put cones at both ends. 2. Check the weight cart straps, wheels and brake before it leaves the truck. 3. Nobody stands under or beside a weight on the boom; use a tag line. 4. Run the corner test, then the build-up test, writing the as-found reading for each step before adjusting anything. 5. Leave the scale clear and tell the scale house it is back in service.'],
  ['doc-sample-sop-2', 'SOP: Lockout before you open an instrument', 'Procedure SAF-01. Before opening any indicator, transmitter or junction box on a customer site: 1. Ask the customer who owns the lockout and get their permit if they use one. 2. Isolate power and put your own lock and tag on. 3. Test for dead with your meter before you touch anything. 4. For pressure instruments, isolate, vent to zero and confirm on the gauge. 5. Remove your lock only when your work is done and the customer knows it is going back on.'],
  ['doc-sample-sop-3', 'SOP: Food plant and lab visits', 'Procedure SC-04. In any food, dairy, brewing or medical lab customer: 1. Follow their hygiene rules at the door: hairnet, beard net, lab coat, no jewellery. 2. Clean every reference weight and probe with the alcohol wipes before it touches their equipment. 3. Never set tools on a food contact surface. 4. Use their sign-out sheet for any part you take away. 5. Note anything you changed on the certificate before you leave.'],
  ['doc-sample-sop-4', 'SOP: A reading that is out of tolerance', 'Procedure SC-05. If an instrument reads outside the customer\'s tolerance: 1. Do not adjust it yet. Write down the as-found reading. 2. Take a clear photo of the display and the asset tag. 3. Tell the customer contact named on the work order right away, because product made since the last good check may need review. 4. Adjust or repair only after they agree, then record the as-left reading. 5. Mark the certificate As found out of tolerance.'],
];
export async function ensureSampleSops(db: D1Database, kind: SampleKind = 'oilfield') {
  const now = new Date().toISOString();
  for (const [id, title, body] of kind === 'service' ? SVC_SOPS : SAMPLE_SOPS) await db.prepare(`INSERT INTO documents (id,title,kind,source,file_id,body,job_id,unit_id,person_id,customer_id,roles,created_by,sample,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?) ON CONFLICT DO NOTHING`)
    .bind(id, title, 'procedure', 'upload', null, body, null, null, null, null, 'owner,dispatcher,office,field,sales,supervisor,manager', 'Office', now).run();
}

/** Demo company: a handful of the paperwork a real company keeps, so search and Ask have something to find. */
export async function seedSampleRecords(t: Tenant) {
  if (((await t.db.prepare('SELECT COUNT(*) n FROM documents WHERE sample=1').first<{ n: number }>())?.n ?? 0) > 0) { await ensureSampleSops(t.db, sampleKind(t.settings)); return; }
  const R: [string, string, string, Partial<Record<'customer_id' | 'unit_id' | 'job_id', string>>, string[]][] = sampleKind(t.settings) === 'service' ? [
    ['Bluestem Grain Co-op rate sheet 2026', 'rate_sheet', 'Agreed rates, effective January 1, 2026. Scale test truck with two technicians $275/h. On-site calibration $125/h. Calibration certificate $25 each. Travel $1.15/km past 50 km. Minimum 2 hours per call-out. Invoices need the PO number and the work order number.', { customer_id: 'cu-bluestem-grain-co-op' }, ['owner', 'office', 'dispatcher']],
    ['Larkspur Medical Labs service agreement', 'msa', `Service agreement between Larkspur Medical Labs and ${SVC_NAME}. Term to December 31, 2027. Payment terms net 30. Every balance and pipette checked twice a year; certificates within one business day. Technicians follow the lab\'s hygiene rules. Insurance: $2M general liability. Disputes on invoices raised within 30 days.`, { customer_id: 'cu-larkspur-medical-labs' }, ['owner', 'office']],
    ['Tamarack Paper Mill rate sheet 2026', 'rate_sheet', 'On-site calibration $130/h. Truck scale test $295/h. Load cell replacement priced per cell at $640 plus labour. Overtime after 8 hours at time and a half. Shutdown work booked 3 weeks ahead.', { customer_id: 'cu-tamarack-paper-mill' }, ['owner', 'office', 'dispatcher', 'sales']],
    ['ST-21 CVIP inspection certificate', 'certificate', 'Commercial Vehicle Inspection Program. Unit ST-21, Freightliner M2 with boom. Passed. Inspection date 2026-03-14. Next due 2027-03-14. Note: boom swivel seal weeping, monitor.', { unit_id: 'u-st-21' }, ['owner', 'office', 'dispatcher', 'field']],
    ['Test weight certificates 2026', 'certificate', 'Certificates for the 10 x 500 kg test weights on TW-31, traceable to the national standard. Issued 2026-02-02. Next due 2027-02-02. Keep copies in ST-21, ST-22 and ST-23.', { unit_id: 'u-tw-31' }, ['owner', 'office', 'dispatcher', 'field']],
  ] : [
    ['Fireweed Oil & Gas rate sheet 2026', 'rate_sheet', 'Agreed rates, effective January 1, 2026. Vac truck $165/h. Hydrovac $245/h. Pressure truck $185/h. Pickup with operator $95/h. Standby billed at 50% after the first hour. Mileage $2.40/km round trip. H2S monitor $45/day. Minimum 4 hours per call-out. Invoices need the AFE and the field ticket number.', { customer_id: 'cu-fireweed-oil-gas' }, ['owner', 'office', 'dispatcher']],
    ['Coldwater Ridge Energy master service agreement', 'msa', 'MSA between Coldwater Ridge Energy and Fairmeasure Instruments. Term to December 31, 2027. Payment terms net 45. Field tickets must be signed by the Coldwater representative on site. Contractor keeps COR in good standing and WCB clearance current. Insurance: $5M general liability. Disputes on invoices raised within 30 days.', { customer_id: 'cu-coldwater-ridge-energy' }, ['owner', 'office']],
    ['Larch Hill Energy rate sheet 2026', 'rate_sheet', 'Vac truck $160/h. Hydrovac daylighting $250/h, crossings priced per crossing at $1,150. Pressure test $190/h. Standby after 1 hour at $95/h. Fuel surcharge 4%.', { customer_id: 'cu-larch-hill-energy' }, ['owner', 'office', 'dispatcher', 'sales']],
    ['HV-203 CVIP inspection certificate', 'certificate', 'Commercial Vehicle Inspection Program. Unit HV-203, Peterbilt 567. Passed. Inspection date 2026-03-14. Next due 2027-03-14. Note: boom cylinder seal weeping, monitor.', { unit_id: 'u-hv-203' }, ['owner', 'office', 'dispatcher', 'field']],
    ['Road use agreement, county road 721', 'permit', 'Road use permit for heavy loads on county road 721 between Range Road 50 and the Coldwater battery access. Valid November 1, 2026 to March 31, 2027. Road bans override this permit. Call the county 24 hours before moving over-dimensional loads.', { customer_id: 'cu-coldwater-ridge-energy' }, ['owner', 'office', 'dispatcher', 'field']],
  ];
  const now = new Date().toISOString();
  await t.db.batch(R.map(([title, kind, body, l, roles], i) => t.db.prepare('INSERT INTO documents (id,title,kind,source,file_id,body,job_id,unit_id,person_id,customer_id,roles,created_by,sample,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?)')
    .bind(`doc-sample-${i + 1}`, title, kind, 'upload', null, body, l.job_id ?? null, l.unit_id ?? null, null, l.customer_id ?? null, roles.join(','), 'Office', now)));
  await ensureSampleSops(t.db);
}
