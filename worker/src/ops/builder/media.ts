// Videos and pictures a linked tool's answer points at, for a built tool (2026-12-22). The frame can't reach the web, so Ops
// gets them: only an address that was in an answer (seen.ts), with no key on it, and only when the bytes are a video or a
// picture, whatever the service calls them. They pass through as they arrive, so a long video never sits in the server's memory.
import type { Env, User } from '../../env';
import type { Tenant } from '../tenant';
import { askLinks, testOrigin } from '../outside';
import { safeFetch } from '../../safefetch';
import { PRODUCT } from '../../brand.ts';
import type { Touches } from './agent';
import { sigOf } from './linked';
import { addresses, passOk } from './seen';

const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
/** To watch: the person's browser holds the whole video while it plays. Saving to Files takes what Files takes (uploads.ts FILE_MAX). */
export const WATCH_MAX = 250_000_000;
const GET_MS = 200_000;   // under the 4 minutes the front door gives one request

/** Is this address one the tool was given? Throws in plain words when it isn't. Says which service it came from. */
export async function mediaFrom(env: Env, t: Tenant, u: User, tool: { id: string }, x: Touches, name: unknown, url: string, pass: unknown): Promise<string> {
  const no = () => fail('That address is not in what the service sent.', 403); if (!/^https?:/.test(url)) throw no();
  const f = (x.feeds ?? []).find(y => y.name === name);
  if (f) {
    const r = await t.db.prepare('SELECT data FROM builder_feeds WHERE tool_id=? AND sig=?').bind(tool.id, sigOf(f)).first<{ data: string }>();
    if (!r?.data || !addresses(JSON.parse(r.data)).has(url)) throw no(); return f.from;
  }
  const d = [...(x.looks ?? []), ...(x.sends ?? [])].find(y => y.name === name); if (!d) throw fail('This tool was not given that.', 403);
  if (!passOk(env.MAIL_TOKEN_KEY, { company: t.company.id, user: u.id, link: d.link }, url, pass)) throw fail(`That address is not in what ${d.from} sent just now. Look it up again first.`, 403);
  if (!(await askLinks(env, t.company.id, t.role, u.id)).some(l => l.id === d.link)) throw fail(`${d.from} isn’t linked for you right now.`, 403);
  return d.from;
}

export interface Media { mime: string; ext: string; video: boolean; body: ReadableStream<Uint8Array> }
/** What the bytes are. A page, a script or anything else is refused, however it is labelled. */
export function kindOf(b: Uint8Array): { mime: string; ext: string } | null {
  const s = (a: number, z: number) => String.fromCharCode(...b.subarray(a, z));
  if (s(4, 8) === 'ftyp') { const brand = s(8, 12); return /^(avif|avis|heic|heix|hevc|mif1|msf1|M4A |M4B )$/.test(brand) ? null : brand === 'qt  ' ? { mime: 'video/quicktime', ext: 'mov' } : { mime: 'video/mp4', ext: 'mp4' }; }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { mime: 'video/webm', ext: 'webm' };
  if (b[0] === 0x89 && s(1, 4) === 'PNG') return { mime: 'image/png', ext: 'png' };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  if (s(0, 4) === 'GIF8') return { mime: 'image/gif', ext: 'gif' };
  return null;
}
export async function getMedia(env: Env, url: string, from: string, max: number): Promise<Media> {
  const get = safeFetch({ ms: GET_MS, max, test: testOrigin(env) }); let at = url, res: Response | null = null;
  for (let i = 0; i < 4; i++) {
    res = await get(at, { headers: { accept: 'video/*,image/*;q=0.9' } }).catch(() => null); const to = res && res.status >= 300 && res.status < 400 ? res.headers.get('location') : ''; if (!to) break;
    res!.body?.cancel().catch(() => 0); try { at = new URL(to, at).href; } catch { res = null; break; } res = null;
  }
  if (!res?.ok || !res.body) { res?.body?.cancel().catch(() => 0); throw fail(res && [401, 403, 404, 410].includes(res.status) ? `${from} no longer gives that file out. Links like this stop working after a while: look it up again for a new one.` : `${from}’s file could not be fetched just now. Try again in a minute.`, 502); }
  const r = res.body.getReader(), held: Uint8Array[] = []; let n = 0;
  try { while (n < 16) { const { value, done } = await r.read(); if (done) break; held.push(value); n += value.length; } } catch { throw fail(`${from}’s file could not be fetched just now. Try again in a minute.`, 502); }
  const kind = kindOf(Buffer.concat(held).subarray(0, 16)); if (!kind) { r.cancel().catch(() => 0); throw fail(`What ${from} has at that address is not a video or picture ${PRODUCT} can use.`, 415); }
  const body = new ReadableStream<Uint8Array>({
    async pull(c) { const h = held.shift(); if (h) return c.enqueue(h); const { value, done } = await r.read(); if (done) c.close(); else c.enqueue(value); },
    cancel(why) { return r.cancel(why); },
  });
  return { ...kind, video: kind.mime.startsWith('video/'), body };
}
