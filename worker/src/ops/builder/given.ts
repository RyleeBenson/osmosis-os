// Pictures, videos and sounds the owner picks from company folders for a finished video (2026-12-22). They are copied into the
// sealed computer for that build only, and never into the tool's code: the finished video asks Ops for each one by a plain name
// (picture1, video1, sound1), and Ops looks, every time, whether this version was given it and whether the person watching may
// open it in Files. Someone who may not gets no file, no file name and no video.
import type { Context } from 'hono';
import type { Env } from '../../env';
import type { Tenant } from '../tenant';
import type { Computer } from './computer';
import { kindOf, WATCH_MAX } from './media';
import { sourceOf } from '../posting';
import { getFile } from '../../files';
import { Folders, openable } from '../vault';
import { members } from '../space';
import { PRODUCT } from '../../brand.ts';

/** name: what the video calls it. file: its place in Files. ref: the exact stored file, so a file replaced later is not shown unseen. */
export interface Given { name: string; kind: 'picture' | 'video' | 'sound'; file: string; ref: string; title: string; mime: string; size: number; /** What is written beside it in Files, for a page they like the look of (ourlook.ts): its lettering and colours. */ note?: string }
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
/** Twelve is as many as one short film can show long enough to be seen, and as many pictures as the AI is shown at once. */
export const GIVEN_MOST = 12;
/** The person's browser holds all of them while the video plays: the same room one video from a linked tool gets. */
export const GIVEN_MAX = WATCH_MAX;
const PART = 16_000_000;

/** What the bytes are. A name or a label is never believed. */
export function givenKind(b: Uint8Array): { kind: Given['kind']; mime: string } | null {
  const k = kindOf(b); if (k) return { kind: k.mime.startsWith('video/') ? 'video' : 'picture', mime: k.mime };
  const s = (a: number, z: number) => String.fromCharCode(...b.subarray(a, z));
  if (s(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) === 0x02)) return { kind: 'sound', mime: 'audio/mpeg' };
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WAVE') return { kind: 'sound', mime: 'audio/wav' };
  if (s(4, 8) === 'ftyp' && /^M4[AB] $/.test(s(8, 12))) return { kind: 'sound', mime: 'audio/mp4' };
  if (s(0, 4) === 'fLaC') return { kind: 'sound', mime: 'audio/flac' };
  if (s(0, 4) === 'OggS') return { kind: 'sound', mime: 'audio/ogg' };
  return null;
}
/** A stored file in pieces, so a long video never sits in the server's memory whole. */
async function pieces(env: Env, db: D1Database, ref: string, title: string): Promise<{ size: number; part: (from: number, to: number) => Promise<Uint8Array> }> {
  const row = await db.prepare('SELECT blob_key FROM files WHERE id=?').bind(ref).first<any>(), gone = () => fail(`“${title}” can’t be read from Files just now. Try again in a minute, or take it off.`, 409);
  if (!row) throw gone();
  if (!row.blob_key) { const f = await getFile(env, db, ref); if (!f) throw gone(); return { size: f.body.length, part: async (a, z) => f.body.subarray(a, z + 1) }; }
  const s = await sourceOf(env, db, ref, title).catch(() => { throw gone(); });
  return { size: s.size, part: async (a, z) => { const got: Uint8Array[] = []; try { for await (const b of await s.part(a, z)) got.push(b); } catch { throw gone(); } return Buffer.concat(got); } };
}

/** A photo kept on a record rather than in a folder (sitephotos.ts): there still, the same one, on a record they may open. */
const ON_RECORD = 'record:';
async function onRecord(c: Context<any>, g: Given) { const { recordFor } = await import('../custom');   /* loaded here: custom.ts comes round to this file */ const a = await (c.get('tenant') as Tenant).db.prepare("SELECT owner_id, file_id FROM attachments WHERE id=? AND owner='record'").bind(g.file.slice(ON_RECORD.length)).first<any>(); return !!a && a.file_id === g.ref && !!await recordFor(c, String(a.owner_id)).catch(() => null); }
/** What the owner picked, checked: company folders only, theirs to open, really a picture, video or sound. A file that was there
 *  before keeps its name, so the code already written for it still finds it. */
export async function pickGiven(c: Context<any>, ids: unknown, had: Given[], site = 0): Promise<Given[]> {
  const t = c.get('tenant') as Tenant, want = [...new Set((Array.isArray(ids) ? ids : []).map(String))], out: Given[] = [];
  if (want.length > (site || GIVEN_MOST)) throw fail(site ? `Pick up to ${site} photos for one website. Start with the best few of each.` : `Pick up to ${GIVEN_MOST} files for one video.`);
  const taken = new Set(had.map(g => g.name)), name = (k: string) => { let n = 1; while (taken.has(`${k}${n}`)) n++; taken.add(`${k}${n}`); return `${k}${n}`; };
  for (const id of want) {
    const kept = id.startsWith(`vault:${ON_RECORD}`) ? had.find(g => `vault:${g.file}` === id) : null; if (kept) { if (!await onRecord(c, kept)) throw fail(`“${kept.title}” isn’t on its record any more. Take it off.`, 409); if (!out.some(g => g.ref === kept.ref)) out.push(kept); continue; }
    const o = id.startsWith('vault:') ? await openable(c, id.slice(6)) : null; if (!o) { const was = had.find(g => `vault:${g.file}` === id); if (was) throw fail(`“${was.title}” isn’t in Files any more, or you can’t open it. Take it off.`, 409); } if (!o) throw fail('Pick files from a company folder that you can open. Others can be filed there first, under Files.', 404);
    const ref = String(o.r.file_id), title = String(o.r.name), p = await pieces(c.env, t.db, ref, title), k = p.size > 0 ? givenKind(await p.part(0, Math.min(63, p.size - 1))) : null;
    if (site && out.some(g => g.ref === ref)) continue;   // the same photo, already there from its record
    if (!k) throw fail(`${title} isn’t a picture, video or sound file a video can use. Pictures: JPEG, PNG, WebP or GIF. Videos: MP4, MOV or WebM. Sounds: MP3, WAV, M4A, FLAC or OGG.`);
    if (site && k.kind === 'video') throw fail(`${title} is a video. A website here uses photos (JPEG, PNG, WebP or GIF) and short recordings (MP3, WAV, M4A, FLAC or OGG).`);
    if (site && p.size > 40_000_000) throw fail(`${title} is over 40 MB. Pick a smaller copy.`);
    const old = had.find(g => g.file === o.r.id && g.kind === k.kind); out.push({ name: old?.name ?? name(k.kind), ...k, file: String(o.r.id), ref, title, size: p.size });
  }
  if (!site && out.reduce((n, g) => n + g.size, 0) > GIVEN_MAX) throw fail(`Those come to more than ${GIVEN_MAX / 1e6} MB together, the most a browser can hold while the video plays. Pick shorter or smaller ones.`);
  return out;
}
/** The company's own photos, or the things it likes the look of (ourlook.ts), for a tool: the newest pictures in that folder, up to
 *  most. What an earlier version was given comes first and keeps its name, while the owner can still open it. One that can't be used
 *  is left out quietly: these are an extra, and a build never waits on them. */
export async function folderGiven(c: Context<any>, folder: string, word: 'picture' | 'example', most: number, had: Given[] = []): Promise<Given[]> {
  const t = c.get('tenant') as Tenant, out: Given[] = [], taken = new Set(had.map(g => g.name)); let room = GIVEN_MAX;
  const add = (g: Given) => { if (out.length < most && g.size <= room && !out.some(x => x.file === g.file)) { out.push(g); room -= g.size; } };
  for (const g of had) if (g.kind === 'picture' && await givenFor(c, g)) add(g);
  const rows = folder ? (await t.db.prepare('SELECT id FROM vault_files WHERE folder_id=? ORDER BY created_at DESC, id LIMIT 40').bind(folder).all<any>()).results : [];
  for (const { id } of rows) {
    if (out.length >= most) break; if (out.some(g => g.file === id)) continue;
    try {
      const o = await openable(c, id); if (!o) continue; const ref = String(o.r.file_id), title = String(o.r.name), p = await pieces(c.env, t.db, ref, title), k = p.size > 0 ? givenKind(await p.part(0, Math.min(63, p.size - 1))) : null; if (k?.kind !== 'picture') continue;
      let n = 1; while (taken.has(`${word}${n}`)) n++; const g: Given = { name: `${word}${n}`, kind: 'picture', mime: k.mime, file: id, ref, title, size: p.size, ...(word === 'example' && o.r.note ? { note: String(o.r.note).slice(0, 400) } : {}) };
      add(g); if (out.includes(g)) taken.add(g.name);
    } catch { /* can't be read just now: without it, then */ }
  }
  return out;
}
/** On a picture of the company's own website among the things it likes the look of. */
export const OWN_SITE = 'Your own website', isOwn = (note: unknown) => String(note ?? '').startsWith(OWN_SITE);
/** For the maker, in front of each picture's facts. */
export const saysKit = (g: Given) => g.name.startsWith('example') ? `${g.name}: ${isOwn(g.note) ? 'their own website as it is today' : 'something the owner likes the look of'}, called ${JSON.stringify(g.title)}.${g.note ? ` ${g.note.replace(`${OWN_SITE}. `, '')}` : ''}` : `${g.name}: a photo of theirs, called ${JSON.stringify(g.title)}.`;
/** Just before a build: each one is still there, still the same, and still theirs to open. */
export async function stillGiven(c: Context<any>, given: Given[] = []) {
  for (const g of given) { if (g.file.startsWith(ON_RECORD)) { if (!await onRecord(c, g)) throw fail(`“${g.title}” was taken off its record since the site was made. Take it off here too, then build.`, 409); continue; } const o = await openable(c, g.file); if (!o || o.r.file_id !== g.ref) throw fail(`“${g.title}” was changed or taken out of Files since you picked it. Pick it again or take it off, then build.`, 409); }
}
/** One file for the person watching. null: they may not open it, or it is no longer the file the video was made with. */
export async function givenFor(c: Context<any>, g: Given) { const o = await openable(c, g.file); return !!o && o.r.file_id === g.ref; }

/** The file in pieces, for the sealed computer. */
export const partsOf = async (env: Env, db: D1Database, g: Given) => { const p = await pieces(env, db, g.ref, g.title); return (async function* () { for (let i = 0; i < p.size; i += PART) yield await p.part(i, Math.min(p.size, i + PART) - 1); })(); };
/** The file itself, a piece at a time. */
export async function openGiven(env: Env, db: D1Database, g: Given) {
  const p = await pieces(env, db, g.ref, g.title); let at = 0;
  return { size: p.size, body: new ReadableStream<Uint8Array>({ async pull(out) { if (at >= p.size) return out.close(); const b = await p.part(at, Math.min(p.size, at + 4_000_000) - 1); at += b.length; if (!b.length) return out.error(new Error('The file ended early.')); out.enqueue(b); } }) };
}

// ---------------- who may see it ----------------
const all = (a: { view: string[]; edit: string[] }) => [...a.view, ...a.edit];
/** What the owner reads before publishing: which files, where they are, and which roles can't open all of them. */
export async function saysGiven(c: Context<any>, given: Given[]) {
  const t = c.get('tenant') as Tenant, folders = await Folders.load(t.db), files: { title: string; kind: string; where: string }[] = [], shut = new Set<string>();
  for (const g of given) {
    const r = await t.db.prepare('SELECT folder_id, file_id FROM vault_files WHERE id=?').bind(g.file).first<any>(), there = !!r && r.file_id === g.ref && folders.byId.has(r.folder_id), a = there ? all(folders.access(r.folder_id)) : [];
    files.push({ title: g.title, kind: g.kind, where: there ? folders.path(r.folder_id).map(f => f.name).join(' / ') : '' });
    for (const role of ['manager', 'dispatcher', 'office', 'sales', 'supervisor', 'field']) if (!a.includes('all') && !a.includes(`role:${role}`)) shut.add(role);
  }
  return { files, shut: [...shut] };
}
/** Would putting the finished video in this folder show the files to somebody who can't open them? Unsure counts as yes. */
export async function widerThan(c: Context<any>, given: Given[], folder: string): Promise<boolean> {
  const t = c.get('tenant') as Tenant, folders = await Folders.load(t.db); let to = ['all'];
  if (folder !== 'new') { if (!folders.canView(t, c.get('user').id, folder)) throw fail('That folder is not there, or it is not shared with you.', 404); to = all(folders.access(folder)); }
  const role = new Map((await members(c.env, t)).map((m: any) => [`user:${m.id}`, `role:${m.role}`]));
  for (const g of given) {
    const r = await t.db.prepare('SELECT folder_id FROM vault_files WHERE id=?').bind(g.file).first<any>(); if (!r || !folders.byId.has(r.folder_id)) return true;
    const from = all(folders.access(r.folder_id)); if (from.includes('all')) continue;
    if (to.some(x => x !== 'role:owner' && role.get(x) !== 'role:owner' && !from.includes(x) && !(role.has(x) && from.includes(role.get(x)!)))) return true;
  }
  return false;
}

// ---------------- in the sealed computer ----------------
/** Copies for this build: the files themselves outside the code's folder, and small ones the test pages can open. Returns what
 *  the maker is shown of each. */
export async function putGiven(pc: Computer, env: Env, db: D1Database, given: Given[], says = (g: Given) => `${g.name}, a ${g.kind} from their Files called ${JSON.stringify(g.title)}.`, must = true): Promise<any[]> {
  const out: any[] = [];
  for (const g of given) {
    try { const p = await pieces(env, db, g.ref, g.title); await pc.give(g.name, (async function* () { for (let i = 0; i < p.size; i += PART) yield await p.part(i, Math.min(p.size, i + PART) - 1); })()); }
    catch (e) { if (must) throw e; console.error('given', e); continue; }
    const r = await pc.run(`node /kit/given.mjs ${g.name} ${g.kind}`, 178), x = (() => { try { return JSON.parse(r.out.slice(r.out.lastIndexOf('\n{') + 1)); } catch { return null; } })();
    if ((!x || x.error) && !must) continue;
    if (!x || x.error) throw fail(`“${g.title}” could not be opened, so nothing was built.${x?.error ? ` ${x.error}` : ''} Take it off or pick another, then build.`, 409);
    out.push({ type: 'text', text: `${says(g)} ${JSON.stringify(x.facts)}` });
    if (x.sheet) out.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await pc.bytes(`out/given/${g.name}.jpg`) } });
  }
  return out;
}
export const givenList = (given: Given[] = []) => given.map(g => `- ${g.name}: a ${g.kind} called ${JSON.stringify(g.title)}`).join('\n');
/** Said to a person who can't be shown one. An owner may know which; nobody else is told a name. */
export const shutSays = (owner: boolean, g: Given, film = true) => owner ? `“${g.title}” was changed or taken out of Files since this ${film ? 'video' : 'tool'} was made. Ask for a change here${film ? ' and pick it again' : ' to have it made without it'}.` : film ? `This video uses a file from Files that you can’t open, so it won’t play for you. Ask an owner in ${PRODUCT} to share it.` : 'That picture is not shared with you.';
