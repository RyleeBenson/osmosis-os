// Lists the owner uploads to the setup assistant (2026-12-15). A team, fleet or customer list already has columns, so its
// rows come from the file itself. The model used to retell each file into notes that later replies rewrote, and one short
// reply ("five people, all at the main shop") lost every name and work order. Here the file's values are read by column, kept apart
// from the conversation notes, and the model may only add to them or change what the owner asked to change.
import { autoMap, customerRows, headerAt, parseDate, typeFromText, yes } from './importer';
import { bare as noSigns } from './currency.ts';
import type { Sheet } from '../xlsx';

export type ListPart = 'people' | 'units' | 'customers';
export type Row = Record<string, any>;
export interface FileList { part: ListPart; rows: Row[]; equipment: string[]; notes: string[] }

const clean = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
const key = (v: unknown) => clean(v).toLowerCase();
const bare = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const blank = (v: unknown) => v == null || (Array.isArray(v) ? !v.length : clean(v) === '');
const numeric = (s: string) => { const n = Number(noSigns(s)); return s.trim() && Number.isFinite(n) ? n : null; };

/** Columns that never come across, whatever else is in the list: pay, banking, identity, health and who to call. */
const PRIVATE = /\bsin\b|\bssn\b|social ins|social sec|bank|transit|\baccount\b|birth|\bdob\b|health|medical|emergency|next of kin|\bwage|salary|\bpay\b|payroll|\brate\b|home address|street|password|\bpin\b/i;
const norm = (h: string) => h.toLowerCase().replace(/[_*]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Towed or stationary things are equipment in Ops, never units. */
const TOWED = /\btrailer|\bgenerator|\bgen-?set|\bheater|light (tower|plant)|\bpump\b|\btank\b|\bwelder\b|compressor|attachment|\bbucket\b/i, DRIVEN = /truck|tractor|\bvan\b|pick-?up|hydro-?vac/i;

/** Which list a sheet is, going only by its column names. Null: not one of these, so the model reads it. */
function partOf(headers: string[]): ListPart | null {
  const h = headers.map(norm), has = (re: RegExp) => h.some(x => re.test(x));
  const person = has(/^(name|employee|employee name|full name|worker|staff|crew member)$/) || (has(/^(first|first name|given name)$/) && has(/^(last|last name|surname|family name)$/));
  const company = has(/^(customer|client|company)( name)?$|^(customer|client) (full|display) name$|^(organi[sz]ation|account|business)( name)?$/);
  const unit = has(/^(unit|truck|vehicle|fleet|equipment|asset)( ?(#|no\.?|number|id))?$/);
  if (has(/^(invoice|job|ticket|work order|order|po)( ?(#|no\.?|number))?$|^(amount|total|qty|quantity|hours)$/)) return null;
  if (unit && !company && (has(/\bvin\b|plate|cvip/) || (has(/type|class|kind|description/) && has(/^(make|model|year|yr|manufacturer)$/)))) return 'units';
  if (person && has(/licen[cs]e|air ?brake|ticket|certif|\bcerts?\b|h2s|first aid|whmis/)) return 'people';
  if (company) return 'customers';
  if (person && has(/position|role|title|trade|training/)) return 'people';
  if (person && has(/billing email|\bmsa\b|\blsd\b|^site( name)?$/)) return 'customers';
  return null;
}

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
const DAY = new RegExp(`\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}[/.]\\d{1,2}[/.]\\d{2,4}|${MONTH}\\.? \\d{1,2},? \\d{4}|\\d{1,2} ${MONTH}\\.? \\d{4}`, 'i');
/** "WHMIS exp 2027-12-22; First Aid (Dec 3, 2027)" as work orders, each named as the file names it. `odd` holds dates with no day. */
export function ticketList(text: string, odd: string[] = []) {
  const parts = /[;|\n]/.test(text) ? text.split(/[;|\n]+/) : text.split(new RegExp(`,(?! ?\\d{4}\\b)`));
  const out: { name: string; expires: string | null }[] = [];
  for (const raw of parts.map(clean).filter(Boolean)) {
    const d = DAY.exec(raw)?.[0] ?? '', expires = d ? parseDate(d) : null;
    const rest = raw.replace(DAY, ' ').replace(/\(\s*\)/g, ' ');
    const name = clean(rest.replace(/[\s,:(-]*\b(exp(ir(es|y|ed|ation))?|valid (to|until|thru|through)|until|due)\b\.?.*$/i, '').replace(/[\s,:(–-]+$/, ''));
    if (!name || /^(none|n\/?a|no|yes)$/i.test(name)) continue;
    if (!expires && /\d{4}|\bexp/i.test(rest.slice(name.length))) odd.push(raw);
    if (!out.some(x => key(x.name) === key(name))) out.push({ name, expires });
  }
  return out;
}

function peopleRows(headers: string[], body: string[][], notes: string[]): Row[] {
  const { map, tickets } = autoMap('people', headers.map(h => PRIVATE.test(h) ? '' : h));
  const get = (r: string[], k: string) => map[k] != null ? clean(r[map[k]]) : '';
  const odd: string[] = []; let expiry = false;
  const rows = body.map(r => {
    const lic = get(r, 'licence'), list = map.tickets != null ? ticketList(r[map.tickets] ?? '', odd) : [];
    for (const [name, col] of Object.entries(tickets)) {
      const v = clean(r[col]); if (!v || /^(n|no|none|-|n\/a)$/i.test(v)) continue;
      const d = DAY.test(v) || /^\d{5}$/.test(v) ? parseDate(v) : null;
      if (!d && !yes(v)) odd.push(`${name} ${v}`);
      if (!list.some(x => key(x.name) === key(name))) list.push({ name, expires: d });
    }
    if (get(r, 'licence_expiry')) expiry = true;
    return { name: get(r, 'name') || [get(r, 'first'), get(r, 'last')].filter(Boolean).join(' ') || null, position: get(r, 'position') || null, phone: get(r, 'phone') || null, email: get(r, 'email') || null,
      licence_class: numeric(lic.match(/[1-7]/)?.[0] ?? ''), air_brake: map.air_brake != null && get(r, 'air_brake') ? yes(get(r, 'air_brake')) : /\bq\b|\dq|air/i.test(lic) ? true : null, yard: get(r, 'yard') || null, tickets: list };
  });
  if (odd.length) notes.push(`Expiry dates to check in the file: ${odd.slice(0, 3).join('; ')}${odd.length > 3 ? ` and ${odd.length - 3} more` : ''}.`);
  if (expiry) notes.push('Licence expiry dates are in the file. Add them on each person after setup.');
  return rows;
}

function unitRows(headers: string[], body: string[][], equipment: string[]): Row[] {
  const safe = headers.map(h => PRIVATE.test(h) ? '' : h), { map } = autoMap('units', safe);
  const get = (r: string[], k: string) => map[k] != null ? clean(r[map[k]]) : '';
  const used = new Set(['unit_no', 'type', 'make', 'model', 'year', 'plate', 'vin', 'yard', 'capacity', 'reg_expiry', 'cvip_expiry', 'notes'].map(k => map[k]).filter(i => i != null));
  const out: Row[] = [];
  for (const r of body) {
    if (TOWED.test(get(r, 'type')) && !DRIVEN.test(get(r, 'type'))) { equipment.push(safe.map((h, i) => h && clean(r[i]) ? `${h}: ${clean(r[i])}` : '').filter(Boolean).join(', ')); continue; }
    const reg = get(r, 'reg_expiry'), cvip = get(r, 'cvip_expiry'), dReg = reg ? parseDate(reg) : null, dCvip = cvip ? parseDate(cvip) : null;
    // A column Ops has no box for here (odometer, status) is kept in the unit's notes, under the file's own heading.
    const more = safe.map((h, i) => h && !used.has(i) && clean(r[i]) ? `${h}: ${clean(r[i])}` : '').filter(Boolean);
    out.push({ unit_no: get(r, 'unit_no') || null, type: get(r, 'type') || null, make: get(r, 'make') || null, model: get(r, 'model') || null, year: numeric(get(r, 'year')), plate: get(r, 'plate') || null, vin: get(r, 'vin') || null, yard: get(r, 'yard') || null, capacity: get(r, 'capacity') || null,
      reg_expiry: dReg, cvip_expiry: dCvip, notes: [get(r, 'notes'), reg && !dReg ? `Registration: ${reg}` : '', cvip && !dCvip ? `inspection: ${cvip}` : '', ...more].filter(Boolean).join('; ') || null });
  }
  return out;
}

function customerList(headers: string[], body: string[][]): Row[] {
  const { map } = autoMap('customers', headers), msa = headers.findIndex(h => /^(msa|msa status|service agreement|agreement)$/.test(norm(h)));
  const state = (v: string) => /pending|progress|waiting|sent/i.test(v) ? 'pending' : /not |un-?signed|^no|^n$/i.test(v) ? 'none' : /sign|active|current/i.test(v) || yes(v) ? 'signed' : 'none';
  return customerRows(headers, body, map).map(({ rec }) => {
    const mine = msa < 0 ? '' : clean(body.find(r => key(r[map.name]) === key(rec.name) && clean(r[msa]))?.[msa]);
    return { name: rec.name || null, billing_email: rec.billing_email || null, msa_status: mine ? state(mine) : null, notes: rec.notes || null, sites: rec.sites.map(x => ({ name: x.name, lsd: x.lsd, access_notes: x.access })), contacts: rec.contacts };
  });
}

/** A sheet of bookings: who, when, and something that is neither (the thing booked). It has a Customer column, so it used to
 *  be read as a customer list and the items and dates were dropped (2026-12-23). Whether the thing booked is one they rent
 *  out is settled later, against their rental items: a job diary has the same columns. */
function bookingLines(headers: string[], body: string[][]): { lines: string[]; customers: string[] } | null {
  const h = headers.map(norm), at = (re: RegExp) => h.findIndex(x => re.test(x));
  const who = at(/^(customer|client|renter|hirer|booked (by|for)|rented (by|to))( name)?$/), when = h.findIndex((x, i) => /\b(date|start|starts|from|out|day|when|pick ?up|drop ?off|deliver(y|ed)?)\b/.test(x) && !/since|birth|expir|invoice|due/.test(x) && body.filter(r => clean(r[i]) && parseDate(clean(r[i]))).length > body.length / 2);
  const what = h.some((x, i) => i !== who && i !== when && x && !PRIVATE.test(x) && !/note|comment|phone|cell|mobile|e-?mail|contact|status|deposit|paid|address|time|date|start|end|return|pick ?up|drop ?off|deliver|city|town|total|amount|price|qty|quantity|days|hours|^(id|no|#)$/.test(x) && body.some(r => clean(r[i])));
  if (who < 0 || when < 0 || !what) return null;
  const rows = body.filter(r => clean(r[who]) || clean(r[when]));
  return { lines: rows.map(r => headers.map((x, i) => x && !PRIVATE.test(x) && clean(r[i]) ? `${clean(x)}: ${clean(r[i])}` : '').filter(Boolean).join(' | ')), customers: [...new Set(rows.map(r => clean(r[who])).filter(Boolean))] };
}

/** The team, fleet and customer lists in an uploaded file, row by row as the file has them, the bookings and who they are for,
 *  and whether that is all it holds. */
export function listsIn(sheets: Sheet[]): { lists: FileList[]; bookings: string[]; bookedBy: string[]; whole: boolean } {
  const lists: FileList[] = [], bookings: string[] = [], bookedBy: string[] = []; let whole = true;
  for (const s of sheets) {
    if (!s.rows.length) continue;
    const h = headerAt(s.rows), headers = s.rows[h] ?? [], body = s.rows.slice(h + 1).filter(r => r.some(Boolean)), part = partOf(headers);
    const booked = part === 'units' || part === 'people' ? null : bookingLines(headers, body);
    // Its customers are only the ones with a booking, never the owner's main list.
    if (booked) { bookings.push(...booked.lines); bookedBy.push(...booked.customers); if (!part) whole = false; continue; }
    if (!part || !body.length) { whole = false; continue; }
    const equipment: string[] = [], notes: string[] = [];
    const rows = part === 'people' ? peopleRows(headers, body, notes) : part === 'units' ? unitRows(headers, body, equipment) : customerList(headers, body);
    const named = part === 'units' ? rows : rows.filter(r => Object.values(r).some(v => !blank(v) && v !== false));
    if (named.length || equipment.length) lists.push({ part, rows: named, equipment, notes }); else whole = false;
  }
  return { lists, bookings, bookedBy, whole: whole && !!(lists.length || bookings.length) };
}

const ID: Record<ListPart, string> = { people: 'name', units: 'unit_no', customers: 'name' };
export const isList = (k: string): k is ListPart => k in ID;

/** One line per record, for the models to read. They see the rows; they are never the copy that gets used. */
export const rowLines = (rows: Row[]) => rows.map(r => Object.entries(r).filter(([, v]) => !blank(v)).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${Array.isArray(v) ? v.map(x => Object.values(x).filter(y => !blank(y)).map(clean).join(' ')).join('; ') : v === true ? 'yes' : v === false ? 'no' : clean(v)}`).join(' | ') || '(blank row)').join('\n');

/** Rows from several files as one list: the same person, unit or customer appears once, and a later file fills what was blank. */
export function joinRows(part: ListPart, files: Row[][]): Row[] {
  const out: Row[] = [];
  for (const r of files.flat()) {
    const had = blank(r[ID[part]]) ? undefined : out.find(x => key(x[ID[part]]) === key(r[ID[part]]));
    if (had) fill(had, r); else out.push(structuredClone(r));
  }
  return out;
}
function fill(to: Row, from: Row, lists = true) {
  for (const [k, v] of Object.entries(from)) {
    if (blank(v)) continue;
    if (Array.isArray(v)) { if (!lists && !blank(to[k])) continue; const list: Row[] = (to[k] = Array.isArray(to[k]) ? to[k] : []); for (const x of v) if (x && !list.some(y => key(y.name) === key(x.name) && key(y.lsd) === key(x.lsd))) list.push(x); }
    else if (blank(to[k])) to[k] = v;
  }
}

/** The file's rows with what the conversation added. A value from the file only changes when the owner, in their own typed
 *  words, named that record; a model that retells, shortens or drops the list changes nothing. */
export function mergeRows(part: ListPart, file: Row[], model: Row[], said: string): { rows: Row[]; notes: string[] } {
  const id = ID[part], rows: Row[] = file.map(r => structuredClone(r)), notes: string[] = [], out = new Set<Row>();
  const words = new Set(said.toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean)), flat = bare(said);
  const named = (r: Row) => part === 'people' ? clean(r.name).toLowerCase().split(' ').some(w => w.length > 2 && words.has(w)) : bare(r[id]).length > 1 && (part === 'units' ? words.has(key(r[id])) || flat.includes(`unit${bare(r[id])}`) || flat.includes(`truck${bare(r[id])}`) : flat.includes(bare(clean(r[id]).split(' ').slice(0, 2).join(''))));
  for (const m of model) {
    const { leave_out, ...rec } = m ?? {}, k = key(rec[id]);
    if (!k) continue; // The list names everyone; a nameless row is the model counting heads.
    if (/\.(csv|tsv|txt|xlsx?|xlsm|pdf|docx?|png|jpe?g|heic|webp)\b/.test(k) || (part === 'people' && /\b(list|spreadsheet|file|roster)\b/.test(k))) continue; // The file the list came from is not a person or a vehicle, however the model words it ("Staff list (staff.csv)").
    let hit = rows.find(r => key(r[id]) === k || bare(r[id]) === bare(k));
    if (!hit && part === 'people' && !k.includes(' ')) {
      const near = rows.filter(r => key(r.name).split(' ').includes(k));
      if (near.length > 1) { notes.push(`${clean(rec.name)} could be ${near.map(r => r.name).join(' or ')}: check both.`); continue; }
      hit = near[0];
    }
    if (!hit) { if (!leave_out) rows.push(rec); continue; }
    const asked = named(hit);
    if (leave_out) { if (asked) { out.add(hit); notes.push(`${hit[id]} is left out, as you said.`); } continue; }
    if (asked) for (const [f, v] of Object.entries(rec)) {
      if (f === id || blank(v) || blank(hit[f])) continue;
      if (Array.isArray(v)) { for (const x of v) { const y = hit[f].find((z: Row) => key(z.name) === key(x?.name)); if (y && x.expires) y.expires = x.expires; } }
      else if (typeof v !== 'string' || flat.includes(bare(v))) hit[f] = v;
    }
    fill(hit, rec, asked);
  }
  return { rows: rows.filter(r => !out.has(r)), notes };
}

/** The kind on file or drafted that a vehicle's written type means: itself, its short name, or the kind named inside it. */
export function matchType(raw: unknown, types: { code: string; label: string }[], drafted: string[], short: (v: unknown) => string): string | null {
  const v = clean(raw); if (!v) return null;
  const all = [...types.map(t => ({ as: t.code, label: t.label })), ...drafted.map(x => ({ as: x, label: x }))];
  const eq = all.find(x => key(x.as) === key(v) || key(x.label) === key(v)) ?? all.find(x => key(x.label) === key(short(v)));
  if (eq) return eq.as;
  const inside = all.filter(x => x.label.length > 2 && ` ${key(v).replace(/[^a-z0-9]+/g, ' ')} `.includes(` ${key(x.label).replace(/[^a-z0-9]+/g, ' ')} `)).sort((a, b) => b.label.length - a.label.length)[0];
  if (inside) return inside.as;
  const guess = typeFromText(v, types);
  return types.some(t => t.code === guess) ? guess : null;
}
/** A drafted unit's type. The model picks from the list and also gives the kind in the notes' words; when the two are
 *  different things (a vac truck filed under Tank because no vac type was listed), the notes' words win. */
export function unitType(type: unknown, kind: unknown, types: { code: string; label: string }[], drafted: string[], short: (v: unknown) => string): string | null {
  const k = key(short(kind)), named = k && (types.find(t => key(t.label) === k || key(t.code) === k)?.code ?? drafted.find(x => key(x) === k));
  if (named) return named;
  const pick = matchType(type, types, drafted, short), label = types.find(t => t.code === pick)?.label ?? pick ?? '';
  const a = typeFromText(clean(kind), []), b = typeFromText(label, []);
  return pick && !(a && b && a !== b) ? pick : matchType(kind, types, drafted, short);
}
/** A vehicle list with no type column (2026-12-20: a calibration shop's Vans.csv had unit, make and plate only, so both vans
 *  came out with no type and Finish setup refused them). The make and model say what kind it is. Nothing to go on: no
 *  guess, and the review asks for the type. */
export function vehicleKind(r: { make?: unknown; model?: unknown; notes?: unknown }): string {
  const v = ` ${[r.make, r.model, r.notes].map(x => clean(x)).join(' ').toLowerCase()} `;
  if (/transit|promaster|sprinter|express|savana|metris|\bnv\s?\d|e-?series|caravan|\bvan\b|cube van|cutaway/.test(v)) return 'Van';
  if (/trailer/.test(v)) return 'Trailer';
  if (/f-?150|f-?250|f-?350|silverado|sierra|\bram\s?(1500|2500|3500)\b|tacoma|tundra|ranger|colorado|canyon|frontier|titan|ridgeline|pick-?up/.test(v)) return 'Pickup';
  if (/truck|kenworth|peterbilt|freightliner|western star|international|mack|volvo vn/.test(v)) return 'Truck';
  return '';
}
/** The location a written place means, by name or by the one location whose name or address has it. */
export function matchYard(raw: unknown, yards: { name: string; address?: string | null }[]): string | null {
  const q = key(raw); if (!q) return null;
  const eq = yards.find(y => key(y.name) === q); if (eq) return eq.name;
  if (q.length < 3) return null;
  // The location called that comes before a location that is only in that town.
  const named = yards.filter(y => key(y.name).includes(q) || q.includes(key(y.name)));
  if (named.length) return named.length === 1 ? named[0].name : null;
  const there = yards.filter(y => key(y.address).includes(q));
  return there.length === 1 ? there[0].name : null;
}
/** Each different value once, as first written. */
/** The one name on the list that is meant: the same name, or the only one that has all its words ("Brenda" for "Brenda the T. rex"). */
export function oneNamed(name: unknown, all: string[]): string | null {
  const w = (v: unknown) => clean(v).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean), q = w(name);
  const same = all.find(x => key(x) === key(name)); if (same) return same;
  const has = (a: string[], b: string[]) => b.length > 0 && b.every(x => a.includes(x));
  const hits = distinct(all).filter(x => has(w(x), q) || has(q, w(x)));
  return q.length && hits.length === 1 ? hits[0] : null;
}
/** How many bookings in a file are already saved: the same item, the same day and the same customer, in whatever columns. */
export function bookedAlready(lines: string[], saved: { item: unknown; customer: unknown; start_date: unknown }[], items: string[]): number {
  return lines.filter(l => {
    const cells = l.split(' | ').map(x => clean(x.slice(x.indexOf(': ') + 1)));
    return saved.some(b => cells.some(x => x && key(x) === key(b.customer)) && cells.some(x => x && parseDate(x) === b.start_date) && cells.some(x => x && key(oneNamed(x, items)) === key(b.item)));
  }).length;
}
export const distinct = (v: unknown[]) => { const seen = new Set<string>(); return v.map(clean).filter(x => x && !seen.has(x.toLowerCase()) && !!seen.add(x.toLowerCase())); };
