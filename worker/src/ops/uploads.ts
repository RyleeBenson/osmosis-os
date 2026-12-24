// Files of any ordinary kind on records and messages (Rylee, 2026-12-16: photos, video, audio and the rest). The app sends a
// file in pieces and each piece goes straight on to file storage, so a 400 MB video never sits in the server's memory.
// An upload belongs to the person who made it until they attach it to something; one that never is gets emptied a day later.
import { roomForFile } from './free';
import { Hono } from 'hono';
import type { Env, User } from '../env';
import type { Tenant } from './tenant';
import { blobUrl, dropFile } from '../files';
import { isGuest } from '../guest';
import { hasRoom } from '../limits';
import { isSandbox } from '../sandbox-scope';
import { PRODUCT } from '../brand.ts';

const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
export const FILE_MAX = 500_000_000, PART = 8_000_000;
// Programs and scripts are refused: a customer or a stolen sign-in could use Ops to hand one to the office.
const PROGRAM = /\.(exe|msi|msix|bat|cmd|com|scr|pif|cpl|vbs?|vbe|jse?|mjs|wsf|wsh|hta|ps1|psm1|jar|app|dmg|pkg|deb|rpm|apk|ipa|sh|command|reg|lnk|iso|img|html?|xhtml)$/i;
const TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac' };
const ext = (name: string) => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase() ?? '';
/** The type a file is served as. Only these kinds open in the browser; everything else downloads. */
export const typeOf = (name: string) => TYPES[ext(name)] ?? 'application/octet-stream';
export const sizeWords = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`;
export const fileDetail = (name: string, mime: string, bytes: number) => { const e = ext(name) || (mime === 'application/pdf' ? 'pdf' : ''); return `${e && !mime.startsWith('image/') ? `${e.toUpperCase()} · ` : ''}${sizeWords(bytes)}`; };
const blockId = (n: number) => encodeURIComponent(btoa(String(n).padStart(6, '0'))), rawId = (n: number) => btoa(String(n).padStart(6, '0'));
const readNote = (s: unknown): { by?: string; name?: string; size?: number; done?: boolean } => { try { return String(s).startsWith('{') ? JSON.parse(String(s)) : {}; } catch { return {}; } };

/** An upload this person finished and has not used yet. Used once: attaching it clears the note that says whose it is. */
export async function takeUpload(db: D1Database, userId: string, id: string) {
  const f = await db.prepare('SELECT id, mime, bytes, data FROM files WHERE id=?').bind(id).first<any>(), n = readNote(f?.data);
  if (!f || n.by !== userId || !n.done) throw fail('One of those files is no longer waiting here. Take it off and add it again.');
  const took: any = await db.prepare(`UPDATE files SET data='' WHERE id=? AND data=?`).bind(id, f.data).run(); if (!took.meta?.changes) throw fail('That file was already attached.');
  return { id, name: String(n.name ?? 'File'), mime: String(f.mime), bytes: Number(f.bytes) };
}

/** Keep something that arrives as a stream (a video from a linked tool), a piece at a time, straight on to file storage.
 *  Nothing is listed until all of it is there: pieces of one that stopped part way are dropped by storage itself. */
export async function keepStream(env: Env, t: Tenant, mime: string, body: ReadableStream<Uint8Array>): Promise<{ id: string; bytes: number }> {
  const id = `f-${crypto.randomUUID()}`, now = new Date().toISOString(), key = `co/${t.company.id.replace(/[^\w-]/g, '')}/${now.slice(0, 7)}/${id}`, url = blobUrl(env, key);
  if (!url) { await body.cancel().catch(() => 0); throw fail('This server has no file storage set up, so it can’t keep that.', 503); }
  const r = body.getReader(), buf = new Uint8Array(PART); let at = 0, parts = 0, bytes = 0;
  const put = async () => { const x = await fetch(`${url}&comp=block&blockid=${blockId(parts)}`, { method: 'PUT', body: buf.slice(0, at), signal: AbortSignal.timeout(120_000) }).catch(() => null); if (!x?.ok) { console.error('keep block', x?.status); throw fail('File storage did not answer. Try again in a minute.', 503); } parts++; at = 0; };
  try {
    for (;;) {
      const { value, done } = await r.read().catch((e: any) => { throw fail(e?.big ? 'That is over 500 MB, the most Files keeps.' : 'It stopped arriving part way, so nothing was kept. Try again.', e?.big ? 413 : 502); });
      if (done) break; bytes += value.length;
      for (let i = 0; i < value.length;) { const n = Math.min(PART - at, value.length - i); buf.set(value.subarray(i, i + n), at); at += n; i += n; if (at === PART) await put(); }
    }
    if (at) await put();
  } catch (e) { r.cancel().catch(() => 0); throw e; }
  const x = await fetch(`${url}&comp=blocklist`, { method: 'PUT', headers: { 'x-ms-blob-content-type': mime }, body: `<?xml version="1.0" encoding="utf-8"?><BlockList>${Array.from({ length: parts }, (_, i) => `<Latest>${rawId(i)}</Latest>`).join('')}</BlockList>` }).catch(() => null);
  if (!x?.ok) { console.error('keep finish', x?.status); throw fail('File storage did not answer. Try again in a minute.', 503); }
  await t.db.prepare("INSERT INTO files (id,mime,bytes,data,blob_key,sample,created_at) VALUES (?,?,?,'',?,0,?)").bind(id, mime, bytes, key, now).run();
  return { id, bytes };
}

export const uploads = new Hono<{ Bindings: Env; Variables: { user: User; tenant: Tenant } }>();
uploads.onError((e: any, c) => { if (!e.status) throw e; return c.json({ error: e.message }, e.status); });
async function mine(c: any) {
  const t: Tenant = c.get('tenant'), f = await t.db.prepare('SELECT id, blob_key, data FROM files WHERE id=?').bind(c.req.param('id')).first<any>(), n = readNote(f?.data);
  if (!f?.blob_key || n.by !== c.get('user').id || n.done) throw fail('That upload is not open any more. Add the file again.', 404);
  return { t, f, n, url: blobUrl(c.env, f.blob_key)! };
}
uploads.post('/', async c => {
  const t = c.get('tenant'), u = c.get('user'), b = await c.req.json<any>().catch(() => ({}));
  const name = String(b.name ?? '').replace(/[\u0000-\u001f<>"\\/]/g, ' ').trim().slice(-200) || 'File', size = Math.floor(Number(b.size) || 0);
  if (isGuest(u) || isSandbox(t.settings)) throw fail('The demo keeps photos and small PDFs. Bigger files and video can be kept in your own company.', 403);
  if (t.viewing) throw fail('You are looking at someone else\'s view. Go back to your own to add files.', 403);
  if (PROGRAM.test(name)) throw fail(`${name} is a program or a web page, and those aren't kept because they can carry a virus. Put it in a .zip if someone really needs it.`, 415);
  if (size < 1) throw fail(`${name} is empty.`); if (size > FILE_MAX) throw fail(`${name} is ${sizeWords(size)}. Files up to 500 MB are kept.`, 413);
  if (!await hasRoom(c.env, `upload:${u.id}`, 300, 3600e3)) throw fail(`That is 300 files in an hour from one sign-in, so ${PRODUCT} paused to be sure it isn\'t a stuck screen. It opens again within the hour.`, 429);
  await roomForFile(c.env, t.db, t.company.id, size);
  const id = `f-${crypto.randomUUID()}`, now = new Date().toISOString(), key = `co/${t.company.id.replace(/[^\w-]/g, '')}/${now.slice(0, 7)}/${id}`;
  if (!blobUrl(c.env, key)) throw fail('This server has no file storage set up, so it keeps photos and small PDFs only.', 503);
  const old = (await t.db.prepare(`SELECT id FROM files WHERE data LIKE '{"by":%' AND created_at<? LIMIT 20`).bind(new Date(Date.now() - 86400e3).toISOString()).all<any>()).results;
  for (const o of old) await dropFile(c.env, t.db, o.id).catch(() => 0);
  await t.db.prepare('INSERT INTO files (id,mime,bytes,data,blob_key,sample,created_at) VALUES (?,?,0,?,?,0,?)').bind(id, typeOf(name), JSON.stringify({ by: u.id, name, size }), key, now).run();
  return c.json({ id, part: PART, parts: Math.ceil(size / PART) });
});
uploads.put('/:id/:n', async c => {
  const { n, url } = await mine(c), i = Number(c.req.param('n')), parts = Math.ceil(n.size! / PART); if (!Number.isInteger(i) || i < 0 || i >= parts) throw fail('That piece is not part of this file.');
  if (Number(c.req.header('content-length') ?? 0) > PART) throw fail('That piece is too big.', 413);
  const body = new Uint8Array(await c.req.arrayBuffer()); if (body.length !== (i === parts - 1 ? n.size! - i * PART : PART)) throw fail('That piece came through short. Try again.');
  const r = await fetch(`${url}&comp=block&blockid=${blockId(i)}`, { method: 'PUT', body, signal: AbortSignal.timeout(120_000) }).catch(() => null);
  if (!r?.ok) { console.error('upload block', r?.status); throw fail('File storage did not answer. Try again in a minute.', 503); }
  return c.json({ ok: true });
});
uploads.post('/:id/done', async c => {
  const { t, f, n, url } = await mine(c), parts = Math.ceil(n.size! / PART), mime = typeOf(n.name!);
  const r = await fetch(`${url}&comp=blocklist`, { method: 'PUT', headers: { 'x-ms-blob-content-type': mime }, body: `<?xml version="1.0" encoding="utf-8"?><BlockList>${Array.from({ length: parts }, (_, i) => `<Latest>${rawId(i)}</Latest>`).join('')}</BlockList>` }).catch(() => null);
  if (!r?.ok) { console.error('upload finish', r?.status); throw fail(r?.status === 400 ? `${n.name} did not come through whole. Add it again.` : 'File storage did not answer. Try again in a minute.', r?.status === 400 ? 400 : 503); }
  await t.db.prepare('UPDATE files SET bytes=?, data=? WHERE id=?').bind(n.size, JSON.stringify({ by: n.by, name: n.name, done: true }), f.id).run();
  return c.json({ id: f.id, name: n.name, detail: fileDetail(n.name!, mime, n.size!), mime });
});
