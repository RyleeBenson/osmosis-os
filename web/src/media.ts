// Getting what a person adds to a question ready to send (Ask): pictures sized to how many there are, a video as pictures
// taken through it plus the words said in it, a recording as its words, and files as they are. Server side: askfiles.ts, ops/listen.ts.
import { soundOf } from './mp4sound';
import { AGENT } from '../../worker/src/brand';

export const MAX_PICS = 40, MAX_FILES = 10, MAX_CLIPS = 5;
export type Kind = 'pic' | 'video' | 'audio' | 'file';
export interface Clip { name: string; kind: 'video' | 'audio'; seconds: number; text: string; at: number[] }
/** One thing added. `busy` says what is being done to it; `note` is something to tell the person about it. */
export interface Added { id: string; kind: Kind; name: string; size: number; thumb?: string; pics?: string[]; clip?: Clip; data?: string; busy?: string; note?: string }

const VIDEO = /\.(mp4|mov|m4v|webm|mkv|avi|3gp|mpe?g)$/i, AUDIO = /\.(mp3|m4a|wav|aac|ogg|oga|opus|flac|amr|wma|aiff?)$/i, PIC = /\.(jpe?g|png|webp|gif|heic|heif|bmp|avif|tiff?)$/i;
export const kindOf = (f: File): Kind => /^image\//.test(f.type) && !/svg/.test(f.type) || PIC.test(f.name) ? 'pic' : /^video\//.test(f.type) || VIDEO.test(f.name) ? 'video' : /^audio\//.test(f.type) || AUDIO.test(f.name) ? 'audio' : 'file';
export const sizeWords = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`;
export const timeWords = (s: number) => s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min` : s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.max(1, Math.round(s))} s`;

export const readUrl = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('That file could not be read.')); r.readAsDataURL(b); });
const draw = (src: CanvasImageSource, w: number, h: number, max: number, q: number) => { const k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k)); c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q); };
const load = (url: string, bad: string) => new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(bad)); i.src = url; });
async function picture(f: File) { const u = URL.createObjectURL(f); try { const i = await load(u, `${f.name || 'That picture'} could not be opened here. Save it as a JPEG or PNG and add it again.`); return draw(i, i.width, i.height, 2000, 0.85); } finally { URL.revokeObjectURL(u); } }
/** More pictures, each a little smaller, so they all fit in one question and stay readable. */
export async function fit(pics: string[]) {
  const max = pics.length <= 6 ? 2000 : pics.length <= 20 ? 1400 : 1000; if (max === 2000) return pics;
  const out: string[] = []; for (const p of pics) { const i = await load(p, 'One of those pictures could not be read.'); out.push(Math.max(i.width, i.height) > max ? draw(i, i.width, i.height, max, 0.8) : p); } return out;
}

const until = (v: HTMLVideoElement, ev: string, ms: number) => new Promise<void>((res, rej) => { const done = (ok: boolean) => { clearTimeout(t); v.removeEventListener(ev, yes); v.removeEventListener('error', no); ok ? res() : rej(new Error('video')); }, yes = () => done(true), no = () => done(false), t = setTimeout(no, ms); v.addEventListener(ev, yes); v.addEventListener('error', no); });
/** Pictures through a video, evenly spaced, each with its time. */
async function frames(f: File, want: number): Promise<{ pics: string[]; at: number[]; seconds: number }> {
  const v = document.createElement('video'), u = URL.createObjectURL(f); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = u;
  try {
    await until(v, 'loadeddata', 20_000);
    if (!Number.isFinite(v.duration)) { const w = until(v, 'durationchange', 5000).catch(() => {}); v.currentTime = 1e7; await w; }   // a clip recorded in a browser doesn't carry its length
    const seconds = Number.isFinite(v.duration) ? v.duration : 0, n = Math.max(1, Math.min(want, Math.ceil(seconds * 2) || 1)), pics: string[] = [], at: number[] = [];
    for (let i = 0; i < n; i++) {
      const s = seconds * (i + 0.5) / n, w = until(v, 'seeked', 10_000); v.currentTime = s;
      try { await w; } catch { if (pics.length) break; throw new Error('video'); }
      if (v.videoWidth) { pics.push(draw(v, v.videoWidth, v.videoHeight, 1000, 0.8)); at.push(Math.round(s * 10) / 10); }
    }
    return { pics, at, seconds };
  } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(u); }
}

type Listen = (sound: Blob) => Promise<{ text: string; seconds: number; silent?: boolean }>;
/** Read one added file. `room` is how many pictures are left for this question. */
export async function ready(f: File, kind: Kind, room: number, listen: Listen): Promise<Partial<Added>> {
  if (kind === 'pic') { const p = await picture(f); return { pics: [p], thumb: p }; }
  if (kind === 'file') {
    if (f.size > 17_000_000) throw new Error(`${f.name} is ${sizeWords(f.size)}. ${AGENT} reads files up to 17 MB: send the pages you need.`);
    if (!f.size) throw new Error(`${f.name} is empty.`);
    return { data: (await readUrl(f)).replace(/^data:;base64/, 'data:application/octet-stream;base64') };
  }
  const name = f.name || (kind === 'video' ? 'Video' : 'Recording'), own = await soundOf(f).catch(() => null), sound = own === 'silent' ? null : own ?? (f.size <= 300_000_000 ? f : null);
  const hear = sound ? listen(sound) : Promise.resolve({ text: '', seconds: 0, silent: true });
  const [a, b] = await Promise.allSettled([hear, kind === 'video' ? frames(f, Math.min(16, room)) : Promise.resolve(null)]);
  const heard = a.status === 'fulfilled' ? a.value : null, seen = b.status === 'fulfilled' ? b.value : null, why = a.status === 'rejected' ? (a.reason as Error).message : '';
  if (kind === 'audio' && !heard?.text) throw new Error(why || `No speech was heard in ${name}.`);
  if (!heard?.text && !seen?.pics.length) throw new Error(why || `${name} could not be opened here. Save it as an MP4 and add it again.`);
  const notes = [kind === 'video' && !seen?.pics.length ? 'The picture can’t be opened here, so only what was said goes.' : '', kind === 'video' && !heard?.text ? (why ? `Only the picture goes: ${why}` : 'No speech in it, so only the picture goes.') : ''].filter(Boolean);
  return { pics: seen?.pics ?? [], thumb: seen?.pics[Math.floor((seen?.pics.length ?? 0) / 3)], note: notes.join(' ') || undefined, clip: { name, kind, seconds: seen?.seconds || heard?.seconds || 0, text: heard?.text ?? '', at: seen?.at ?? [] } };
}

/** Everything added, in the shape /api/ask takes: plain pictures first, then each video's, in order. */
export async function toSend(list: Added[]) {
  const clips = list.filter(x => x.clip), photos = await fit([...list.filter(x => x.kind === 'pic').flatMap(x => x.pics ?? []), ...clips.flatMap(x => x.pics ?? [])]), files = list.filter(x => x.data).map(x => ({ name: x.name, data: x.data! }));
  if ([...photos, ...files.map(f => f.data)].reduce((n, s) => n + s.length, 0) > 23_900_000) throw new Error('That is too much to send at once (about 18 MB). Send it over two or three questions.');
  return { ...(photos.length ? { photos } : {}), ...(files.length ? { files } : {}), ...(clips.length ? { clips: clips.map(x => x.clip!) } : {}) };
}
/** What a follow-up question should still know about: the words said in a recording. */
export const said = (list?: Added[]) => (list ?? []).filter(x => x.clip?.text).map(x => `\n(Said in "${x.name}", which they sent with this: ${x.clip!.text})`).join('');
