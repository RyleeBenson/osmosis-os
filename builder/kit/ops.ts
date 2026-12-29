// The only way a built tool reaches Ops. The tool runs in a walled-off frame with no sign-in and no network; each call
// is a message to the Ops screen around it, which asks the server as the person looking, so their role decides.
export type Row = Record<string, any> & { id?: string };
export interface Me { name: string; role: string; today: string; /** The time there now, 'HH:MM', 24 hours. */ time: string; company: string; timezone?: string; /** The company's own money, as a code such as 'CAD' or 'GBP'. */ currency?: string }
export interface Saved { id: string; data: Row; by: string; at: string; mine: boolean }
export interface Change { kind: string; /** For a change or removal: the record, as people call it. */ record?: string; fields?: Record<string, unknown> }
export interface ScanField { key: string; label: string; type?: 'text' | 'number' | 'date' | 'yesno' | 'choice'; options?: string[] }
export interface Scanned { rows: Record<string, any>[]; /** What could not be made out, in plain words. */ unread: string[]; /** They closed the box without reading anything. */ cancelled: boolean }
export interface Price { symbol: string; price: number | null; currency: string; as_of: string; source: string; url: string; note: string }
export interface Found { answer: string; facts: { label: string; value: string; as_of: string; url: string }[]; sources: { title: string; url: string }[] }
export interface Written { text: string; /** Under your own keys, when you asked for pieces. */ pieces: Record<string, string> }
export interface Fed<T = any> { data: T | null; /** When Ops last got it, or ''. */ at: string; from: string; /** Why the last try failed, or ''. */ problem: string }
export interface Brand { company: string; logo: string; colours: string; fonts: string; tagline: string; describes: string }
let n = 0;
const waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
addEventListener('message', e => {
  if (e.source !== parent || !e.data || e.data.ops !== 2) return;   // 1 asks, 2 answers
  const w = waiting.get(e.data.id); if (!w) return;
  waiting.delete(e.data.id);
  if (e.data.error) w.no(new Error(String(e.data.error))); else w.ok(e.data.value);
});
function call<T>(what: string, args: unknown): Promise<T> {
  return new Promise((ok, no) => { const id = ++n; waiting.set(id, { ok, no }); parent.postMessage({ ops: 1, id, what, args }, '*'); });
}
const films = new Map<string, string>();
let zone: string | undefined;   // the company's own, once known; this device's until then
const clock = (timeZone?: string) => { const o = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const; try { return new Intl.DateTimeFormat('en-GB', { ...o, timeZone }).format(new Date()); } catch { return new Intl.DateTimeFormat('en-GB', o).format(new Date()); } };
export const ops = {
  /** Who is looking. */
  me: () => call<Me>('me', {}).then(m => ({ ...m, time: m.time ?? clock(m.timezone) })),
  /** A moment such as 2026-01-31T15:00:00Z as people say it, in the company's own time: 'Jan 31, 2026, 8:00 a.m.'. A plain day (2026-01-31) stays that day. '' when it isn't one. */
  when: (at: unknown, o: { date?: boolean; time?: boolean } = {}) => { const s = String(at ?? '').trim(), day = /^\d{4}-\d{2}-\d{2}$/.test(s), d = new Date(s); return isNaN(+d) ? '' : d.toLocaleString('en-CA', { timeZone: day ? 'UTC' : zone, ...(o.date === false ? {} : { year: 'numeric', month: 'short', day: 'numeric' }), ...(day || o.time === false ? {} : { hour: 'numeric', minute: '2-digit' }) }); },
  /** Rows from one of the company's lists, e.g. 'core:jobs'. Only lists named in tool.json, only rows this person may see. */
  read: (source: string) => call<Row[]>('read', { source }),
  /** The tool's own records, kept in a named drawer. */
  list: (drawer: string) => call<Saved[]>('list', { drawer }),
  save: (drawer: string, data: Row, id?: string) => call<Saved>('save', { drawer, data, id }),
  remove: (drawer: string, id: string) => call<{ ok: true }>('remove', { drawer, id }),
  /** Ask Ops to make or change a real record. Ops shows the person what will change and saves only if they confirm. */
  propose: (change: Change) => call<{ saved: boolean; opens?: string }>('propose', change),
  /** Ops opens its own box to pick photos or screenshots, reads them and gives back rows to check. Needs "scan" in uses. */
  scan: (ask: { what: string; fields: ScanField[] }) => call<Scanned>('scan', ask),
  /** The latest share prices the web shows, with their time. Needs "prices" in uses. */
  prices: (symbols: { symbol: string; market?: string }[]) => call<Price[]>('prices', { symbols }),
  /** One question looked up on the web, with its sources. Needs "web" in uses. */
  find: (question: string) => call<Found>('find', { question }),
  /** The AI writes text from what you pass it, only right after a press. A draft for the person to read and change. Needs "write" in uses. */
  write: (ask: { ask: string; from?: unknown; pieces?: { key: string; label: string }[] }) => call<Written>('write', ask),
  /** What a linked tool last answered. Ops keeps it fresh; again: true asks for it now. Needs the name under feeds in tool.json. */
  feed: <T = any>(name: string, o?: { again?: boolean }) => call<Fed<T>>('feed', { name, again: !!o?.again }),
  /** A picture whose web address is in that feed's data, as something an <img> can show here. '' when there is none. */
  picture: (feed: string, url: string) => call<string>('picture', { name: feed, url }),
  /** Every web address in an answer, also ones written inside text. (Same rule as the server's seen.ts.) */
  links: (data: unknown): string[] => { const out = new Set<string>(), go = (v: unknown): void => { if (typeof v === 'string') { if (/^https?:\/\/\S+$/.test(v)) out.add(v); for (const m of v.match(/https?:\/\/[^\s"'<>`\\]+/g) ?? []) out.add(m.replace(/[).,;:!?\]}*]+$/, '')); } else if (Array.isArray(v)) v.forEach(go); else if (v && typeof v === 'object') Object.values(v).forEach(go); }; go(data); return [...out]; },
  /** A video whose web address was in what that feed, look or send answered, as an address a <video> can play here. */
  video: async (name: string, url: string) => { const had = films.get(url); if (had) return had; const at = URL.createObjectURL(await call<Blob>('video', { name, url })); films.set(url, at); return at; },
  /** Save such a video or picture to the company's Files. Ops asks which folder first. Needs "files" in uses. */
  keep: (name: string, url: string, title: string) => call<{ saved: boolean; name?: string; folder?: string; opens?: string }>('keep', { name, url, title }),
  /** The company's own look, for a video or picture made in its name. logo is a data: address, '' when they have none; the rest are the owner's own words. */
  brand: () => call<Brand>('brand', {}),
  /** The same video as a file, to put inside a film (film.clips). */
  footage: (name: string, url: string) => call<Blob>('video', { name, url }),
  /** One of the pictures, videos or sounds the owner gave this video, by its plain name. Refused when the person looking may not open it in Files. */
  file: (name: string) => call<Blob>('file', { name }),
  /** One of the company's own photos (tool.json "pictures"), as an address for an <img> or a CSS background. '' when the person
   *  looking may not open it, so always draw something that stands without it. */
  photo: async (name: string) => { const had = films.get(`photo ${name}`); if (had) return had; try { const at = URL.createObjectURL(await call<Blob>('file', { name })); films.set(`photo ${name}`, at); return at; } catch { return ''; } },
  /** Save a video this tool made itself, to this device or to the company's Files: Ops asks which. Needs "film" in uses. */
  keepFilm: (video: Blob, title: string) => call<{ saved: boolean; name?: string; /** '' when it went to this device. */ folder?: string; opens?: string }>('keepFilm', { video, title }),
  /** A lookup in a linked tool with values the person typed. Needs the name under looks in tool.json. */
  look: <T = any>(name: string, send: Row = {}) => call<T>('look', { name, send }),
  /** Ask for a change in a linked tool. Ops shows exactly what goes out and sends it only if they confirm. Needs the name under sends. */
  send: (name: string, send: Row = {}) => call<{ sent: boolean; said: string; /** The service's whole answer, e.g. with the id of a job it started. */ data: any }>('send', { name, send }),
  /** Send a picture, video or sound file from the company's Files to a linked tool that takes uploads. Ops opens its own box to pick it, then asks for Allow. name is under sends. */
  give: (name: string, o: { what?: string; kind?: 'image' | 'video' | 'audio'; send?: Row } = {}) => call<{ sent: boolean; said: string; /** The service's answer about the file, with its link there. */ data: any; /** The one they picked; picture is a small data: address, '' for a video or sound. null when they closed the box. */ file: { name: string; picture: string } | null }>('give', { name, ...o }),
  /** Open a record's page in Ops, e.g. '/jobs/J-1042'. */
  open: (path: string) => call<{ ok: true }>('open', { path }),
};
ops.me().then(m => { try { new Intl.DateTimeFormat('en', { timeZone: m.timezone }); zone = m.timezone || undefined; } catch { /* the device's time, then */ } }, () => {});
