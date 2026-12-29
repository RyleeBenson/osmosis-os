// Files (photos and uploads) live in one table, out of the records that point at them.
// With BLOB_SAS_URL set (an Azure Blob container URL with a SAS token, Canada Central), the bytes go to blob
// storage (under co/<company>/) and the row only keeps the key. Without it they stay in the row as a data URL, as before.
// Each row says where its bytes are, so rows saved before blob storage was switched on keep reading from the row.
import type { Env } from './env';
import { roomForFile } from './ops/free';

const MAX = 6_000_000, DOC_MAX = 20_000_000;   // characters of base64: a photo (the app shrinks them) about 4 MB, a PDF about 14 MB. Bigger files: ops/uploads.ts
const DATA = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;
// Files that came in by text (MMS) may also be GIFs and PDFs. Only putFile(..., { docs: true }) accepts them.
const DOCS = /^data:(image\/(?:png|jpeg|webp|gif)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/;

// A short recording for a website, made by our own sealed computer. Only putFile(..., { sound: true }) accepts it.
const SOUND = /^data:(audio\/mpeg);base64,([A-Za-z0-9+/=]+)$/;
// Safe general files uploaded through /mcp (text, CSV, Office docs, JSON, etc.); HTML/SVG/JS are always refused and non-OPENS types download as attachments.
const ANY_DATA = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i;
const BLOCKED_MIME = /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/javascript|application\/javascript|application\/x-msdownload)/i;

export function isImageDataUrl(v: unknown): v is string { return typeof v === 'string' && v.length < MAX && DATA.test(v); }

export function blobUrl(env: Env, key: string) {
  const base = (env as any).BLOB_SAS_URL as string | undefined; if (!base) return null;
  const [u, q] = base.split('?'); return `${u.replace(/\/$/, '')}/${key}?${q ?? ''}`;
}

/** Store a photo. `companyId` puts it in that company's folder in blob storage, so one company's files can be listed, exported or deleted on their own. */
export async function putFile(env: Env, db: D1Database, dataUrl: string, sample = false, companyId = '', opts: { docs?: boolean; sound?: boolean; anyFile?: boolean } = {}): Promise<string> {
  const m = (opts.sound ? SOUND : opts.anyFile ? ANY_DATA : opts.docs ? DOCS : DATA).exec(dataUrl);
  const maxLen = opts.anyFile || m?.[1] === 'application/pdf' ? DOC_MAX : MAX;
  if (!m || dataUrl.length > maxLen || (opts.anyFile && BLOCKED_MIME.test(m[1]))) throw new Error(opts.anyFile ? 'Send a safe file under about 14 MB (no HTML, SVG, or script files).' : opts.docs ? 'Send a photo under about 4 MB or a PDF under about 14 MB.' : 'Send a JPEG, PNG or WebP photo under about 4 MB.');
  const [, mime, b64] = m; const bytes = Math.floor(b64.replace(/=+$/, '').length * 3 / 4);   // without the padding: a size one byte too big makes a browser refuse the file
  if (!sample) await roomForFile(env, db, companyId, bytes);
  const id = `f-${crypto.randomUUID()}`; const now = new Date().toISOString();
  const key = `${companyId ? `co/${companyId.replace(/[^\w-]/g, '')}/` : ''}${now.slice(0, 7)}/${id}`; const url = sample ? null : blobUrl(env, key);
  if (url) {
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const r = await fetch(url, { method: 'PUT', headers: { 'x-ms-blob-type': 'BlockBlob', 'content-type': mime }, body: bin });
    if (!r.ok) throw new Error(`Couldn't store the photo (${r.status}).`);
    await db.prepare('INSERT INTO files (id,mime,bytes,data,blob_key,sample,created_at) VALUES (?,?,?,?,?,?,?)').bind(id, mime, bytes, '', key, 0, now).run();
  } else {
    await db.prepare('INSERT INTO files (id,mime,bytes,data,blob_key,sample,created_at) VALUES (?,?,?,?,?,?,?)').bind(id, mime, bytes, dataUrl, '', sample ? 1 : 0, now).run();
  }
  return id;
}

export async function getFile(env: Env, db: D1Database, id: string): Promise<{ mime: string; body: Uint8Array } | null> {
  const f = await db.prepare('SELECT mime, data, blob_key FROM files WHERE id=?').bind(id).first<any>(); if (!f) return null;
  if (f.blob_key) {
    const url = blobUrl(env, f.blob_key); if (!url) return null;
    const r = await fetch(url); if (!r.ok) return null;
    return { mime: f.mime, body: new Uint8Array(await r.arrayBuffer()) };
  }
  const m = DOCS.exec(f.data) ?? SOUND.exec(f.data) ?? ANY_DATA.exec(f.data); if (!m || BLOCKED_MIME.test(m[1])) return null;
  return { mime: m[1], body: Uint8Array.from(atob(m[2]), c => c.charCodeAt(0)) };
}

/** Types that open in the browser. Anything else is handed over as a download, whatever it calls itself. */
const OPENS = /^(image\/(png|jpeg|webp|gif)|application\/pdf|video\/(mp4|quicktime|webm)|audio\/(mpeg|mp4|aac|wav|ogg|flac))$/;
/** A stored file on its way to a browser, passed along as it arrives (a long video never sits in memory), with the part
 *  asked for when the player jumps ahead. Safari plays nothing without that. */
export async function streamFile(env: Env, db: D1Database, id: string, name: string, req?: Request): Promise<Response | null> {
  const f = await db.prepare('SELECT mime, data, blob_key FROM files WHERE id=?').bind(id).first<any>(); if (!f || String(f.data).startsWith('{')) return null;
  const opens = OPENS.test(f.mime), clean = name.replace(/[^\w .-]/g, '').trim().slice(-80) || 'file';
  const headers = new Headers({ 'content-type': opens ? f.mime : 'application/octet-stream', 'content-disposition': `${opens ? 'inline' : 'attachment'}; filename="${clean}"; filename*=UTF-8''${encodeURIComponent(name.slice(-200) || 'file').replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`, 'cache-control': 'private, max-age=600', 'x-content-type-options': 'nosniff' });
  if (!f.blob_key) { const got = await getFile(env, db, id); return got ? new Response(got.body as unknown as BodyInit, { headers }) : null; }
  const url = blobUrl(env, f.blob_key); if (!url) return null;
  const range = /^bytes=\d*-\d*$/.exec(req?.headers.get('range') ?? '')?.[0], r = await fetch(url, { headers: range ? { range } : {}, signal: req?.signal });
  if (r.status !== 200 && r.status !== 206 && r.status !== 416) { r.body?.cancel().catch(() => 0); return null; }
  headers.set('accept-ranges', 'bytes'); for (const h of ['content-length', 'content-range']) { const v = r.headers.get(h); if (v) headers.set(h, v); }
  return new Response(r.status === 416 ? null : r.body, { status: r.status, headers });
}
/** Base64 of a file, for sending to the AI. */
/** Remove a stored file for good: the bytes and its row. Where the storage key may not delete, the bytes are overwritten with nothing, so the content is gone either way. */
export async function dropFile(env: Env, db: D1Database, id: string) {
  const f = await db.prepare('SELECT blob_key FROM files WHERE id=?').bind(id).first<any>(); if (!f) return;
  const url = f.blob_key ? blobUrl(env, f.blob_key) : null;
  if (url) {
    try { const r = await fetch(url, { method: 'DELETE' }); if (!r.ok && r.status !== 404) await fetch(url, { method: 'PUT', headers: { 'x-ms-blob-type': 'BlockBlob', 'content-type': 'application/octet-stream' }, body: new Uint8Array(0) }); }
    catch { /* storage unreachable: the row still goes, so nothing can open the file */ }
  }
  await db.prepare('DELETE FROM files WHERE id=?').bind(id).run();
}
export async function fileBase64(env: Env, db: D1Database, id: string) {
  const f = await getFile(env, db, id); if (!f) return null;
  let s = ''; for (let i = 0; i < f.body.length; i += 0x8000) s += String.fromCharCode(...f.body.subarray(i, i + 0x8000));
  return { mime: f.mime, data: btoa(s) };
}

export const fileResponse = (f: { mime: string; body: Uint8Array }) => new Response(f.body as unknown as BodyInit, { headers: { 'content-type': f.mime, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' } });
