// Opening the company's own files to answer a question (2026-12-23). Asked to go through what came off a dealer's old computer,
// OSMO could name the sales book and not open it, so it knew nothing of what sold or for how much. Ask opens a file through the
// address the person's own screen would use, with their sign-in, so it never reads what they couldn't. Files of passwords and
// keys stay shut whoever asks. A sheet is read whole for sums (sums.ts); what is shown to the AI is as much as fits, and says so.
import { bare } from './currency';
import { readDocx, readXlsx } from '../xlsx';
import { readEml } from '../emltext';
import { FILE_MAX, holdsPasswords, sortFile } from './folderscan';
import { parse } from './siteread';
import { headerAt, parseCsv, parseDate } from './importer';
import type { SumRow } from './sums.ts';
import type { Field } from './viewspec.ts';

export const READ_DEF = { name: 'read_files', description: "Open the company's own files and read what is in them: spreadsheets, Word documents, PDFs, saved emails, notes and photos kept in Files. company_files only finds a file; this reads it. Give files with their names, or in with a folder or place to read everything in it at once. Use it whenever the answer could be inside a file, and before you say a file's contents are not available. For totals, averages, counts or days between dates in a spreadsheet call work_out with file and it reads every row. Files of passwords or keys are never opened.",
  input_schema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string' }, description: 'File names as Files shows them, e.g. ["Sales book.xlsx"].' }, in: { type: 'string', description: 'A folder or place in Files, e.g. "From the old computer". Reads every file in it that can be read.' }, sheet: { type: 'string', description: 'Only this sheet of a workbook.' }, from_row: { type: 'number', description: 'Carry on a long sheet from this row.' } } } };

export interface Table { sheet: string; columns: string[]; rows: string[][] }
export interface Opened { name: string; where: string; link: string; tables?: Table[]; text?: string; media?: { type: string; data: string }; not_read?: string }
type Listed = { name: string; type: string; open: string; where?: { label: string }[] };
type Get = (path: string) => Promise<Response>;

/** About what one question can hold beside its other lookups, in characters. The rest is named, with how to get it. */
export const READ_ROOM = 90_000;
/** Files opened in one go. Past it the rest are named, so nothing is passed over in silence. */
const AT_ONCE = 40;
const flat = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const stem = (n: string) => flat(n.replace(/\.[a-z0-9]{2,5}$/i, ''));
const bad = (m: string) => Object.assign(new Error(m), { status: 400 });

/** What is in one file. `asked`: the person named it themselves, which is what opens a paper about one person. */
export function readBytes(name: string, bytes: Uint8Array, asked = false): Pick<Opened, 'tables' | 'text' | 'media' | 'not_read'> {
  const k = sortFile(name, bytes.length);
  if (k.kind === 'secret') return { not_read: 'It looks like passwords or keys, so it stays shut.' };
  if (k.kind === 'personal' && !asked) return { not_read: 'It looks like a paper about one person. It is opened when they ask for it by name.' };
  if (!['read', 'personal'].includes(k.kind)) return { not_read: k.why };
  const b = Buffer.from(bytes);
  if (b.subarray(0, 1024).includes('%PDF-')) return { media: { type: 'application/pdf', data: b.toString('base64') } };
  if (/\.(jpe?g|png|webp|gif)$/i.test(name)) return { media: { type: /\.png$/i.test(name) ? 'image/png' : /\.webp$/i.test(name) ? 'image/webp' : /\.gif$/i.test(name) ? 'image/gif' : 'image/jpeg', data: b.toString('base64') } };
  if (/\.(heic|heif)$/i.test(name)) return { not_read: 'An iPhone photo in HEIC. Open it on screen, or save it as JPEG.' };
  const table = (sheet: string, rows: string[][]): Table => { const h = headerAt(rows), head = rows[h] ?? [], wide = Math.max(head.length, ...rows.slice(h + 1, h + 200).map(r => r.length), 0), had = new Map<string, number>();
    const columns = Array.from({ length: wide }, (_, i) => { const n = String(head[i] ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || `Column ${i + 1}`, x = (had.get(n) ?? 0) + 1; had.set(n, x); return x > 1 ? `${n} ${x}` : n; });
    return { sheet, columns, rows: rows.slice(h + 1).filter(r => r.some(x => String(x ?? '').trim())) }; };
  if (/\.(xlsx|xlsm)$/i.test(name)) { const t = readXlsx(bytes).filter(s => s.rows.length).map(s => table(s.name, s.rows)); return t.some(x => holdsPasswords([x.columns.join(' '), ...x.rows.slice(0, 500).map(r => r.join(' '))].join('\n')) || x.columns.some(c => /^(password|passcode|passwd|pwd|pin)$/i.test(c))) ? { not_read: 'It holds passwords, so it stays shut.' } : { tables: t }; }
  const raw = /\.docx$/i.test(name) ? readDocx(bytes) : new TextDecoder().decode(bytes); if (holdsPasswords(raw)) return { not_read: 'It holds passwords, so it stays shut.' };
  if (/\.(csv|tsv)$/i.test(name)) return { tables: [table('', /\.tsv$/i.test(name) ? raw.split(/\r?\n/).map(l => l.split('\t')) : parseCsv(raw))] };
  return { text: /\.eml$/i.test(name) ? readEml(raw) : /\.html?$/i.test(name) ? [parse(raw)].map(p => [p.title, p.text].filter(Boolean).join('\n'))[0] : raw };
}

/** The one of these that goes by this name, with or without its ending. */
export const sentAs = (sent: Opened[] | undefined, n: unknown) => { const w = String(n ?? ''); return !flat(w) ? undefined : sent?.find(o => flat(o.name) === flat(w)) ?? sent?.find(o => stem(o.name) === stem(w)); };

/** Find the files by name or place and open each. A name that fits several is read in each place it is, newest first. */
export async function openFiles(find: (q: string) => Promise<{ files?: Listed[] }>, get: Get, want: { files?: unknown; in?: unknown }, said = '', o: { /** Sent with the question itself: found by name before Files is searched. */ sent?: Opened[]; /** What this question opened already. A file is fetched and read once, however many sums are done over it. */ kept?: Map<string, Promise<Opened>> } = {}): Promise<{ opened: Opened[]; missing: string[]; more: string[] }> {
  const named = (Array.isArray(want.files) ? want.files : want.files ? [want.files] : []).map(x => String(x ?? '').trim().slice(0, 160)).filter(Boolean), place = String(want.in ?? '').trim().slice(0, 120);
  if (!named.length && !place) throw bad('Name the files to read, or give in with the folder they are in.');
  const came = new Map(named.map(n => [n, place ? undefined : sentAs(o.sent, n)])), hand = [...new Set([...came.values()].filter(x => !!x))] as Opened[], names = named.filter(n => !came.get(n));
  const picked = new Map<string, Listed>(), missing: string[] = [], within = (f: Listed) => !place || (f.where ?? []).some(w => flat(w.label).includes(flat(place)));
  const looked = await Promise.all(names.map(n => find(n)));
  for (const [i, n] of names.entries()) { const all = looked[i].files ?? [], fit = all.filter(within), exact = fit.filter(f => flat(f.name) === flat(n)), near = exact.length ? exact : fit.filter(f => stem(f.name) === stem(n)); for (const f of (near.length ? near : fit).slice(0, 3)) picked.set(f.open, f); if (!fit.length) missing.push(n); }
  if (!named.length) { const all = ((await find(place)).files ?? []).filter(within); if (!all.length) missing.push(place); for (const f of all) picked.set(f.open, f); }
  const all = [...picked.values()], go = all.slice(0, AT_ONCE), opened: Opened[] = [...hand], asked = flat(said);
  const read = async (f: Listed): Promise<Opened & { again?: true }> => {
    const head = { name: f.name, where: (f.where ?? []).map(w => w.label).join('; '), link: `/files?q=${encodeURIComponent(f.name)}` }, shut = sortFile(f.name, 1000);
    if (shut.kind === 'secret') return { ...head, not_read: 'It looks like passwords or keys, so it stays shut.' };   // never even fetched
    if (!['read', 'personal'].includes(shut.kind)) return { ...head, not_read: shut.why };
    try { const r = await get(f.open); if (!r.ok) return { ...head, not_read: 'It could not be opened.', again: true }; const b = new Uint8Array(await r.arrayBuffer()); if (b.length > FILE_MAX) return { ...head, not_read: 'It is over 20 MB. Save a smaller copy to have it read.' }; return { ...head, ...readBytes(f.name, b, !!stem(f.name) && asked.includes(stem(f.name))) }; }
    catch (e) { return { ...head, not_read: (e as any).status ? (e as Error).message : 'It could not be read.', again: true }; }
  };
  const once = async (f: Listed) => { const had = o.kept?.get(f.open); if (had) return had; const now = read(f); o.kept?.set(f.open, now); const { again, ...got } = await now; if (again) o.kept?.delete(f.open); return got; };   // one that would not open is tried afresh the next time
  for (let i = 0; i < go.length; i += 6) opened.push(...await Promise.all(go.slice(i, i + 6).map(once)));
  return { opened, missing, more: all.slice(AT_ONCE).map(f => f.name) };
}

/** What the AI is given: every file's words and rows, sharing the room there is, each saying when it is not all there. */
export function forAsk(got: { opened: Opened[]; missing: string[]; more: string[] }, want: { sheet?: unknown; from_row?: unknown } = {}, room = READ_ROOM) {
  const sheet = flat(want.sheet), from = Math.max(1, Math.floor(Number(want.from_row) || 1)); let left = room, waiting = got.opened.filter(o => o.text || o.tables).length;
  const files = got.opened.map(o => {
    const head = { file: o.name, ...(o.where ? { where: o.where } : {}) }; if (o.not_read) return { ...head, not_read: o.not_read };
    if (o.media) return { ...head, note: 'It is shown with this result.' };
    const share = Math.max(1500, Math.floor(left / Math.max(1, waiting--))); let used = 0;
    if (o.text !== undefined) { const t = o.text.slice(0, share); left -= t.length; return { ...head, words: t, ...(t.length < o.text.length ? { not_all: `The first ${t.length.toLocaleString('en-US')} of ${o.text.length.toLocaleString('en-US')} characters. Read this file by itself for more.` } : { all: true }) }; }
    const tables = o.tables!.filter(t => !sheet || flat(t.sheet).includes(sheet)).map(t => {
      const rows: string[] = []; let i = from - 1; for (; i < t.rows.length; i++) { const l = t.columns.map((_, k) => String(t.rows[i][k] ?? '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim()).join(' | '); if (used + l.length > share && rows.length) break; used += l.length; rows.push(l); }
      const whole = from === 1 && i >= t.rows.length; return { ...(t.sheet ? { sheet: t.sheet } : {}), columns: t.columns.join(' | '), rows, how_many: whole ? `All ${t.rows.length} rows are here.` : `Rows ${from} to ${i} of ${t.rows.length}. For figures over all of them call work_out with file; to read on give from_row ${i + 1}.` }; });
    left -= used; return { ...head, sheets: tables };
  });
  return { files, ...(got.missing.length ? { not_found: got.missing } : {}), ...(got.more.length ? { not_opened_yet: got.more, note: 'These are in the same place and were not opened. Read them by name if they matter.' } : {}) };
}

/** One sheet as sums.ts reads a list: each column typed by what every filled cell holds, anything mixed kept as words. */
export function sheetRows(o: Opened, sheet?: unknown): { name: string; fields: Field[]; rows: SumRow[] } {
  if (o.not_read) throw bad(`${o.name}: ${o.not_read}`); const all = (o.tables ?? []).filter(t => t.rows.length); if (!all.length) throw bad(`${o.name} is not a spreadsheet with rows in it. Read it with read_files and give math instead.`);
  const want = flat(sheet), fit = want ? all.filter(t => flat(t.sheet) === want || flat(t.sheet).includes(want)) : all; if (fit.length !== 1) throw bad(`${o.name} has ${all.length} sheets: ${all.map(t => t.sheet).join(', ')}. Give sheet with one of them.`);
  const t = fit[0], cell = (r: string[], i: number) => String(r[i] ?? '').replace(/\s+/g, ' ').trim();
  const fields = t.columns.map((label, i): Field => { const v = t.rows.map(r => cell(r, i)).filter(Boolean);
    const type = !v.length ? 'text' : v.every(x => /^-?\d+(\.\d+)?$/.test(bare(x))) ? (v.some(x => /[^\d\s.,-]/.test(x)) ? 'money' : 'number') : v.every(x => /\d/.test(x) && /^\d{4}-\d{1,2}-\d{1,2}|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$|^[a-z]{3,9}\.? \d{1,2},? \d{4}$/i.test(x) && parseDate(x)) ? 'date' : 'text';
    return { key: `c${i + 1}_`, label, type } as Field; });
  // What a row is called: its first two or three columns of words, so a table names the car and not a row number.
  const say = fields.map((f, i) => ({ f, i })).filter(x => x.f.type === 'text' || /year|stock|no\.?$|#|name|model/i.test(x.f.label)).slice(0, 2).map(x => x.i);
  return { name: t.sheet && all.length > 1 ? `${o.name}, ${t.sheet}` : o.name, fields, rows: t.rows.map((r, n) => ({ id: `row${n + 1}`, title: say.map(i => cell(r, i)).filter(Boolean).join(' ') || `Row ${n + 1}`, values: Object.fromEntries(fields.map((f, i) => { const x = cell(r, i); return [f.key, f.type === 'date' ? parseDate(x) ?? '' : f.type === 'number' || f.type === 'money' ? (x ? Number(bare(x)) : '') : x]; })) })) };
}
