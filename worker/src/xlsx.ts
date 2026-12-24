// A small .xlsx reader (no outside library), so a list kept in Excel, or exported from another system as Excel, comes in
// without saving it as CSV first. Reads the visible sheets as text: shared and inline strings, numbers, yes/no values,
// the saved result of formulas, and dates (by the cell's number format) as YYYY-MM-DD. Nothing in the file is run.
//
// The file comes from outside, so every size is bounded before and while it is unpacked: a small zip that claims to
// unpack into gigabytes is refused, not read.
import { inflateRawSync } from 'node:zlib';

export const XLSX_MAX = 25_000_000;            // the file itself
const MAX_PART = 60_000_000, MAX_TOTAL = 120_000_000, MAX_ENTRIES = 2000;
const MAX_SHEETS = 60, MAX_ROWS = 50_000, MAX_COLS = 200, MAX_CELLS = 1_000_000;

export interface Sheet { name: string; rows: string[][] }
const bad = (m: string) => Object.assign(new Error(m), { status: 400 });
const NOT_XLSX = 'That file could not be read as an Excel workbook. Open it in Excel, save it as .xlsx or CSV, and try again.';

/** True for the bytes of any zip (an .xlsx is one). */
export const looksZip = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4;
/** The old .xls format, and password-protected workbooks, share this signature. */
export const looksOldOffice = (b: Uint8Array) => b.length > 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;

function unzip(b: Uint8Array, want: (name: string) => boolean) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = -1;
  for (let i = b.length - 22; i >= 0 && i > b.length - 22 - 65_536; i--) if (v.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw bad(NOT_XLSX);
  const n = v.getUint16(e + 10, true); let p = v.getUint32(e + 16, true);
  if (n > MAX_ENTRIES) throw bad(NOT_XLSX);
  const out = new Map<string, string>(); const dec = new TextDecoder(); let total = 0;
  for (let i = 0; i < n; i++) {
    if (p + 46 > b.length || v.getUint32(p, true) !== 0x02014b50) throw bad(NOT_XLSX);
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), at = v.getUint32(p + 42, true);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nl)).replace(/^\//, ''); p += 46 + nl + xl + cl;
    if (!want(name)) continue;
    if (flags & 1) throw bad('That workbook is password protected. Save a copy without the password and upload that.');
    if (at + 30 > b.length || v.getUint32(at, true) !== 0x04034b50) throw bad(NOT_XLSX);
    const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
    if (from + size > b.length) throw bad(NOT_XLSX);
    const raw = b.subarray(from, from + size); let body: Uint8Array;
    if (method === 0) body = raw;
    else if (method === 8) {
      try { body = inflateRawSync(raw, { maxOutputLength: Math.min(MAX_PART, MAX_TOTAL - total) }); }
      catch (err) { throw bad((err as any)?.code === 'ERR_BUFFER_TOO_LARGE' ? 'That workbook is too large to read here. Keep the one sheet you need and save it as its own file.' : NOT_XLSX); }
    } else throw bad(NOT_XLSX);
    total += body.length;
    if (total >= MAX_TOTAL) throw bad('That workbook is too large to read here. Keep the one sheet you need and save it as its own file.');
    out.set(name, dec.decode(body));
  }
  return out;
}

const unesc = (s: string) => s.indexOf('&') < 0 ? s : s.replace(/&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/g, (m, h, d, n) => {
  if (n) return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[n];
  const c = h ? parseInt(h, 16) : Number(d); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m;
});
const attr = (tag: string, k: string) => { const m = new RegExp(`(?:^|\\s)${k}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag); return m ? unesc(m[1] ?? m[2]) : undefined; };
/** The text of a string item: every <t>, without the phonetic guide (<rPh>) some Asian-language files carry. */
const textOf = (xml: string) => { let out = ''; const x = xml.indexOf('<rPh') < 0 && xml.indexOf(':rPh') < 0 ? xml : xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, ''); for (const m of x.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([^<]*)<\/(?:\w+:)?t>/g)) out += m[1]; return unesc(out).replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16))); };

const DATE_IDS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
/** Which cell styles show a date, from the workbook's number formats. */
function dateStyles(styles: string) {
  const custom = new Map<number, boolean>();
  for (const m of styles.matchAll(/<(?:\w+:)?numFmt\s([^>]*)>/g)) {
    const code = (attr(m[1], 'formatCode') ?? '').replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '');
    custom.set(Number(attr(m[1], 'numFmtId')), /[yd]/i.test(code) && !/General/i.test(code));
  }
  const xfs = /<(?:\w+:)?cellXfs\b[\s\S]*?<\/(?:\w+:)?cellXfs>/.exec(styles)?.[0] ?? '';
  return [...xfs.matchAll(/<(?:\w+:)?xf\s([^>]*)>/g)].map(m => { const id = Number(attr(m[1], 'numFmtId') ?? 0); return custom.get(id) ?? DATE_IDS.has(id); });
}
const serialDate = (n: number, d1904: boolean) => { const day = Math.floor(n) + (d1904 ? 1462 : 0); return day > 0 && day < 2_958_466 ? new Date(Date.UTC(1899, 11, 30) + day * 86400_000).toISOString().slice(0, 10) : String(n); };
const colOf = (ref: string) => { let n = 0; for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + c - 64; } return n - 1; };
/** Excel keeps 17 digits: 0.1+0.2 noise goes, a long id or phone number stays whole. */
const numText = (s: string) => { const n = Number(s); return !Number.isFinite(n) ? s : Number.isInteger(n) && Math.abs(n) < 1e15 ? n.toFixed(0) : String(Number(n.toPrecision(15))); };

export function readXlsx(bytes: Uint8Array): Sheet[] {
  if (looksOldOffice(bytes)) throw bad('That is an older Excel file (.xls) or one with a password. Open it in Excel and save it as .xlsx without a password.');
  if (!looksZip(bytes)) throw bad(NOT_XLSX);
  if (bytes.length > XLSX_MAX) throw bad('That workbook is over 25 MB. Keep the one sheet you need and save it as its own file.');
  const parts = unzip(bytes, n => /^xl\/(workbook\.xml|sharedStrings\.xml|styles\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/i.test(n));
  const wb = parts.get('xl/workbook.xml'); if (!wb) throw bad(NOT_XLSX);
  const rels = new Map([...(parts.get('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<(?:\w+:)?Relationship\s([^>]*)>/g)].map(m => [attr(m[1], 'Id') ?? '', (attr(m[1], 'Target') ?? '').replace(/^\/?(xl\/)?/, 'xl/')] as const));
  const strings = [...(parts.get('xl/sharedStrings.xml') ?? '').matchAll(/<(?:\w+:)?si(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map(m => textOf(m[1] ?? ''));
  const dates = dateStyles(parts.get('xl/styles.xml') ?? ''), d1904 = /date1904\s*=\s*["'](1|true)["']/.test(wb);
  const out: Sheet[] = []; let cells = 0;
  for (const m of wb.matchAll(/<(?:\w+:)?sheet\s([^>]*)>/g)) {
    if (out.length >= MAX_SHEETS) break;
    if (/hidden/i.test(attr(m[1], 'state') ?? '')) continue;
    const xml = parts.get(rels.get(attr(m[1], 'r:id') ?? attr(m[1], '\\w+:id') ?? '') ?? ''); if (!xml) continue;
    const rows: string[][] = [];
    for (const r of xml.matchAll(/<(?:\w+:)?row(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
      if (rows.length >= MAX_ROWS) break;
      const row: string[] = []; let next = 0;
      for (const c of (r[1] ?? '').matchAll(/<(?:\w+:)?c(?:\s([^>]*?))?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const a = c[1] ?? '', ref = attr(a, 'r'), i = ref ? colOf(ref) : next; next = i + 1;
        if (i < 0 || i >= MAX_COLS || !c[2]) continue;
        if (++cells > MAX_CELLS) throw bad('That workbook is too large to read here. Keep the one sheet you need and save it as its own file.');
        const type = attr(a, 't') ?? 'n', v = /<(?:\w+:)?v(?:\s[^>]*)?>([^<]*)<\/(?:\w+:)?v>/.exec(c[2])?.[1];
        let s = '';
        if (type === 's') s = strings[Number(v)] ?? '';
        else if (type === 'inlineStr') s = textOf(c[2]);
        else if (type === 'b') s = v === '1' ? 'Yes' : 'No';
        else if (type === 'e' || v == null) s = '';
        else if (type === 'n') s = dates[Number(attr(a, 's') ?? 0)] && Number.isFinite(Number(v)) ? serialDate(Number(v), d1904) : numText(v);
        else s = type === 'd' ? v.slice(0, 10) : unesc(v);
        while (row.length < i) row.push('');
        row[i] = s.replace(/\s+/g, ' ').trim();
      }
      if (row.some(Boolean)) rows.push(row);
    }
    if (rows.length) out.push({ name: (attr(m[1], 'name') ?? `Sheet ${out.length + 1}`).slice(0, 80), rows });
  }
  if (!out.length) throw bad('That workbook has no rows in it.');
  return out;
}

const q = (s: string) => /[",\n\r\t]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
export const toCsv = (rows: string[][]) => { const w = rows.reduce((n, r) => Math.max(n, r.length), 0); return rows.map(r => Array.from({ length: w }, (_, i) => q(r[i] ?? '')).join(',')).join('\n'); };

/** The words in a Word file (.docx): one line a paragraph, table cells separated by tabs. Headers and comments are left out. */
export function readDocx(bytes: Uint8Array): string {
  const no = 'That file could not be read as a Word document. Open it in Word, save it as .docx or PDF, and try again.';
  if (!looksZip(bytes)) throw bad(no);
  let xml = ''; try { xml = unzip(bytes, n => n === 'word/document.xml').get('word/document.xml') ?? ''; } catch { throw bad(no); }
  if (!xml) throw bad(no);
  return xml.replace(/<w:p(?=[\s>])[^>]*\/>/g, '\n').replace(/<\/w:p>\s*<\/w:tc>/g, '\t').replace(/<w:(?:br|cr)\b[^>]*>|<\/w:p>|<\/w:tr>/g, '\n').replace(/<w:tab\b[^>]*>/g, '\t')
    .replace(/<w:(?:instrText|delText)\b[^>]*>[\s\S]*?<\/w:(?:instrText|delText)>/g, '').replace(/<[^>]+>/g, '').split('\n').map(x => unesc(x).trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
