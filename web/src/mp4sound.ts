// The sound of an MP4 or MOV on its own, without loading the video: the index (moov) is read, the sound track's pieces are
// picked out of the file by position, and a small file holding only those is put together with its index at the front. A phone
// writes its index at the end, which the speech service refuses on longer files (tested 2026-12-16), and a 500 MB clip
// has only a few MB of sound, which matters on a vehicle's signal. Works on Blob slices, so size doesn't matter.
type Box = { type: string; at: number; head: number; size: number };
const name = (d: DataView, p: number) => String.fromCharCode(d.getUint8(p), d.getUint8(p + 1), d.getUint8(p + 2), d.getUint8(p + 3));
function boxes(d: DataView, from: number, to: number): Box[] {
  const out: Box[] = [];
  for (let p = from; p + 8 <= to;) {
    let size = d.getUint32(p), head = 8; const type = name(d, p + 4);
    if (size === 1) { size = Number(d.getBigUint64(p + 8)); head = 16; } else if (size === 0) size = to - p;
    if (size < head || p + size > to) break;
    out.push({ type, at: p, head, size }); p += size;
  }
  return out;
}
const inside = (d: DataView, b: Box, type: string) => boxes(d, b.at + b.head, b.at + b.size).find(x => x.type === type);
const box = (type: string, ...parts: Uint8Array[]) => {
  const n = 8 + parts.reduce((s, p) => s + p.length, 0), out = new Uint8Array(n); new DataView(out.buffer).setUint32(0, n);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let p = 8; for (const x of parts) { out.set(x, p); p += x.length; } return out;
};

/** The sound track as its own file, 'silent' when there is none, or null when the file is laid out in a way this doesn't read. */
export async function soundOf(file: Blob): Promise<Blob | 'silent' | null> {
  let ftyp: Blob | null = null, moov: ArrayBuffer | null = null;
  for (let p = 0; p + 8 <= file.size;) {
    const h = new DataView(await file.slice(p, p + 16).arrayBuffer()); let size = h.getUint32(0); const type = name(h, 4);
    if (size === 1 && h.byteLength >= 16) size = Number(h.getBigUint64(8)); else if (size === 0) size = file.size - p;
    if (size < 8) return null;
    if (type === 'ftyp') ftyp = file.slice(p, p + size);
    if (type === 'moov') { if (size > 100_000_000) return null; moov = await file.slice(p, p + size).arrayBuffer(); }
    p += size;
  }
  if (!ftyp || !moov) return null;
  const d = new DataView(moov), bytes = new Uint8Array(moov), root = boxes(d, 0, moov.byteLength)[0]; if (!root) return null;
  const raw = (b: Box) => bytes.subarray(b.at, b.at + b.size);
  const tracks = boxes(d, root.at + root.head, root.at + root.size).filter(x => x.type === 'trak').map(trak => {
    const mdia = inside(d, trak, 'mdia'), hdlr = mdia && inside(d, mdia, 'hdlr'), minf = mdia && inside(d, mdia, 'minf'), stbl = minf && inside(d, minf, 'stbl'), stsd = stbl && inside(d, stbl, 'stsd');
    if (!mdia || !hdlr || !minf || !stbl || !stsd || name(d, hdlr.at + hdlr.head + 8) !== 'soun') return null;
    return { trak, mdia, minf, stbl, format: name(d, stsd.at + stsd.head + 12) };
  }).filter(x => !!x);
  if (!tracks.length) return inside(d, root, 'trak') ? 'silent' : null;
  // A newer phone records a second, spatial track beside the ordinary one: take the ordinary one.
  const t = tracks.find(x => x.format === 'mp4a') ?? tracks[0], mvhd = inside(d, root, 'mvhd'); if (!t || !mvhd) return null;
  const stsc = inside(d, t.stbl, 'stsc'), stsz = inside(d, t.stbl, 'stsz'), stco = inside(d, t.stbl, 'stco') ?? inside(d, t.stbl, 'co64'); if (!stsc || !stsz || !stco) return null;
  const at = (b: Box, n: number) => b.at + b.head + n, chunks = d.getUint32(at(stco, 4)), runs = d.getUint32(at(stsc, 4)), one = d.getUint32(at(stsz, 4)), samples = d.getUint32(at(stsz, 8));
  if (!chunks || !runs || !samples) return null;
  const pieces: Blob[] = [], sizes: number[] = []; let run = 0, sample = 0;
  for (let c = 0; c < chunks; c++) {
    while (run + 1 < runs && d.getUint32(at(stsc, 8 + (run + 1) * 12)) <= c + 1) run++;
    const per = d.getUint32(at(stsc, 8 + run * 12 + 4)), from = stco.type === 'stco' ? d.getUint32(at(stco, 8 + c * 4)) : Number(d.getBigUint64(at(stco, 8 + c * 8)));
    let size = 0; for (let i = 0; i < per && sample < samples; i++, sample++) size += one || d.getUint32(at(stsz, 12 + sample * 4));
    if (from + size > file.size) return null;
    pieces.push(file.slice(from, from + size)); sizes.push(size);
  }
  const build = (start: number) => {
    const table = new Uint8Array(8 + chunks * 4), v = new DataView(table.buffer); v.setUint32(4, chunks);
    let p = start; sizes.forEach((n, i) => { v.setUint32(8 + i * 4, p); p += n; });
    const swap = (b: Box, type: string, to: Uint8Array, drop: string[] = []) => box(b.type, ...boxes(d, b.at + b.head, b.at + b.size).filter(x => !drop.includes(x.type)).map(x => x.type === type ? to : raw(x)));
    const stbl = swap(t.stbl, stco.type, box('stco', table)), minf = swap(t.minf, 'stbl', stbl), mdia = swap(t.mdia, 'minf', minf);
    return box('moov', raw(mvhd), swap(t.trak, 'mdia', mdia, ['tref', 'udta', 'meta']));
  };
  const index = build(0).length, total = sizes.reduce((a, b) => a + b, 0); if (total > 4_000_000_000) return null;
  const head = new Uint8Array(8); new DataView(head.buffer).setUint32(0, total + 8); head.set([109, 100, 97, 116], 4);
  return new Blob([ftyp, build(ftyp.size + index + 8) as BlobPart, head, ...pieces], { type: 'audio/mp4' });
}
