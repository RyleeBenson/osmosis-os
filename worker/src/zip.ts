// A plain .zip writer (no outside library): text is deflated, photos and PDFs are stored as they are.
// Builds the archive in memory, so callers keep the total size in check. Classic zip only: up to 65,535 entries and 4 GB.
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b: Uint8Array) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

async function deflate(b: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([b as unknown as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export const MAX_ENTRIES = 65_000;
export const MAX_BYTES = 3_900_000_000;

export class Zip {
  private parts: Uint8Array[] = [];
  private central: Uint8Array[] = [];
  private offset = 0;
  count = 0;
  private enc = new TextEncoder();
  private dos = (() => { const d = new Date(); return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() }; })();

  get size() { return this.offset; }

  /** Add one file. `text` true (or a string body) deflates it. */
  async add(name: string, body: string | Uint8Array, text = typeof body === 'string') {
    if (this.count >= MAX_ENTRIES) throw new Error('The archive has too many files.');
    const raw = typeof body === 'string' ? this.enc.encode(body) : body;
    const data = text ? await deflate(raw) : raw;
    if (this.offset + data.length + 1024 > MAX_BYTES) throw new Error('The archive is too large.');
    const nm = this.enc.encode(name), crc = crc32(raw), method = text ? 8 : 0;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, method, true);
    h.setUint16(10, this.dos.time, true); h.setUint16(12, this.dos.date, true); h.setUint32(14, crc, true);
    h.setUint32(18, data.length, true); h.setUint32(22, raw.length, true); h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, method, true);
    c.setUint16(12, this.dos.time, true); c.setUint16(14, this.dos.date, true); c.setUint32(16, crc, true);
    c.setUint32(20, data.length, true); c.setUint32(24, raw.length, true); c.setUint16(28, nm.length, true);
    c.setUint32(42, this.offset, true);
    this.parts.push(new Uint8Array(h.buffer), nm, data);
    this.central.push(new Uint8Array(c.buffer), nm);
    this.offset += 30 + nm.length + data.length; this.count++;
  }

  /** The finished archive, as parts for a Blob (no single big copy). */
  finish(): Uint8Array[] {
    const cdSize = this.central.reduce((n, p) => n + p.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, this.count, true); e.setUint16(10, this.count, true);
    e.setUint32(12, cdSize, true); e.setUint32(16, this.offset, true);
    return [...this.parts, ...this.central, new Uint8Array(e.buffer)];
  }
}

/** Rows as CSV (RFC 4180): objects and arrays are written as JSON text. */
export function toCsv(rows: Record<string, unknown>[], cols: string[]) {
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    // A cell that a spreadsheet would run as a formula gets a leading apostrophe. Numbers and phone numbers (-5, +1587...) stay as they are.
    const formula = /^[=@\t\r]|^[+\-](?![\d.])/.test(s);
    return formula || /[",\r\n]/.test(s) ? `"${(formula ? "'" : '') + s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [cols.join(','), ...rows.map(r => cols.map(k => cell(r[k])).join(','))].join('\r\n') + '\r\n';
}
