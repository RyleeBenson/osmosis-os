// Recordings the website maker can find (2026-12-23), such as the engine of a kind of car: only ones their maker shared for anybody to
// use, businesses included. They come from Wikimedia Commons through its public API, made for programs (mediawiki.org API:Etiquette, read
// 2026-12-24: no key and no daily limit for reading, one request at a time, say who you are, keep what you got). The title, the maker, the
// licence and the page come from there and are put on the site by Ops, so a credit is never the AI's word.
// Commons' search is often too busy to answer (four of six tries on 2026-12-24), so it is asked again, waiting longer each time and for as long
// as it says to. Two others are left out on purpose. Openverse: its terms keep the right to charge businesses and ask for a credit on the
// product itself (docs.openverse.org/terms_of_service.html, read 2026-12-25). Freesound: its robots.txt turns AI tools away (read 2026-12-23).
import { safeFetch } from '../../safefetch';

export interface Recording { id: string; title: string; by: string; licence: string; licence_url: string; page: string; url: string; seconds: number }
const API = 'https://commons.wikimedia.org/w/api.php';
const HOLDS = /^https:\/\/upload\.wikimedia\.org\//, PAGE = /^https:\/\/commons\.wikimedia\.org\/w(iki\/|\/index\.php\?)/, LICENCE = /^https?:\/\/creativecommons\.org\/(licenses\/by\/\d\.\d|publicdomain\/(zero|mark)\/1\.0)(\/[a-z]{2})?\/?$/;
const MOST = 30_000_000, DAY = 86_400_000, one = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
/** The same words are never asked twice in a day. */
const known = new Map<string, { until: number; got: Recording[] }>();
export type Get = (url: string, init?: any) => Promise<Response>;
const get = (max: number): Get => safeFetch({ ms: 25_000, max }) as Get;
const AWAY = 'The place recordings are looked up can’t be reached just now, which is not the same as finding none. Go on with something else and ask again later. If it still can’t, say in left_out that this one wasn’t looked up and that the owner can record their own.';

/** Commons adds where a recording came from, "(YouTube 2m56Th1DQ1g)": the page linked beside it says that. */
const tidy = (x: string) => x.replace(/\s*\(YouTube(?: [\w-]{11})?\)$/, '');
const words = (v: unknown) => one(String(v ?? '').replace(/<[^>]*>/g, ' ').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&'), 200);
/** One file from the API, or null when not everybody may use it, or it isn't where it should be. */
export function recording(x: any): Recording | null {
  const i = x?.imageinfo?.[0] ?? {}, m = i.extmetadata ?? {}, v = (k: string) => String(m[k]?.value ?? ''), url = String(i.url ?? '').replace(/\?.*$/, ''), page = String(i.descriptionurl ?? ''), at = v('LicenseUrl').trim(), seconds = Math.round(Number(i.duration ?? 0) * 10) / 10;
  if (!HOLDS.test(url) || !PAGE.test(page) || !LICENCE.test(at) || v('Restrictions').trim() || !(seconds >= 2 && seconds <= 900) || !/^(audio\/|application\/ogg$)/.test(String(i.mime ?? ''))) return null;
  const by = /\/licenses\/by\/(\d\.\d)/.exec(at)?.[1];
  return { id: `commons${Number(x.pageid)}`, title: one(tidy(words(m.ObjectName?.value) || words(String(x.title ?? '').replace(/^File:|\.[a-z0-9]{2,5}$/gi, ''))), 160) || 'Untitled', by: one(tidy(words(m.Artist?.value)), 100) || 'an unnamed maker', licence: by ? `CC BY ${by}` : /\/zero\//.test(at) ? 'CC0' : 'Public domain', licence_url: at.replace(/^http:/, 'https:'), page, url, seconds };
}
const INFO = { action: 'query', format: 'json', formatversion: '2', prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiextmetadatafilter: 'ObjectName|Artist|LicenseUrl|Restrictions' };
/** What it answered, or how many seconds it asked to be left alone for (0: it didn't say). */
const ask = async (f: Get, p: Record<string, string>): Promise<{ j?: any; wait: number }> => {
  const r = await f(`${API}?${new URLSearchParams(p)}`).catch(() => null), j = r?.ok ? await r.json<any>().catch(() => null) : null, wait = Number(r?.headers.get('retry-after'));
  return j && !j.error ? { j, wait: 0 } : { wait: wait > 0 ? wait : 0 };
};
/** One at a time, as they ask, and again a little later when it can't answer. */
const WAITS = [3_000, 9_000, 20_000, 45_000], LONGEST = 60_000, AFTER = 120_000;
let turn: Promise<unknown> = Promise.resolve(), away = 0;
export function findSounds(say: string, f: Get = get(3_000_000), later = WAITS): Promise<Recording[]> { const mine = turn.then(() => search(say, f, later)); turn = mine.catch(() => 0); return mine; }
async function search(say: string, f: Get, later: number[]): Promise<Recording[]> {
  const q = one(String(say ?? '').replace(/[^\p{L}\p{N}'. -]+/gu, ' '), 80).toLowerCase(); if (q.length < 3) throw new Error('Say what was recorded, like "Corvette engine".');
  const had = known.get(q); if (had && had.until > Date.now()) return had.got;
  // It gave no answer to the last words either, a moment ago: one more try, so a dealer with a dozen cars isn't kept waiting for each.
  const waits = Date.now() - away < AFTER ? later.slice(0, 1) : later; let j: any = null;
  for (let i = 0; !j; i++) { const got = await ask(f, { ...INFO, generator: 'search', gsrnamespace: '6', gsrlimit: '20', gsrsearch: `filetype:audio ${q}` }); j = got.j; if (j || i >= waits.length || got.wait * 1000 > LONGEST) break; await new Promise(res => setTimeout(res, Math.max(waits[i], got.wait * 1000))); }
  away = j ? 0 : Date.now();
  if (!j) throw new Error(AWAY);
  const got = (Array.isArray(j.query?.pages) ? j.query.pages : []).sort((a: any, b: any) => (a.index ?? 0) - (b.index ?? 0)).map(recording).filter(Boolean).slice(0, 12) as Recording[];
  for (const [k, v] of known) if (v.until < Date.now()) known.delete(k); known.set(q, { until: Date.now() + DAY, got }); return got;
}
/** The recording itself, once its own page still says the same licence. */
export async function fetchSound(r: Recording, f: Get = get(MOST)): Promise<Uint8Array> {
  const p = await f(r.page).catch(() => null); if (!p?.ok) throw new Error('Its page could not be read to check the licence, so it was left. Take another one or go without.');
  const want = r.licence_url.replace(/^https?:\/\//, '').replace(/\/$/, ''); if (!(await p.text()).includes(want)) throw new Error('Its own page doesn’t give the licence the index does, so it can’t be used. Take another one or go without.');
  const b = await f(r.url).catch(() => null); if (!b?.ok) throw new Error('It could not be fetched just now. Take another one or go without.');
  return new Uint8Array(await b.arrayBuffer());
}
