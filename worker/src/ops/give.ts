// A file from Files for a linked tool that takes uploads with a one-time work order (2026-12-22, Kling first). Such a service has a
// part that answers with an address and a work order; the file then goes to that address in a form with the two. Neither the AI nor
// a built tool can send bytes, so Ops does it: the person picks the file, sees its name on the card and presses Confirm.
//
// Rules kept here, on the server:
//  - only a file the person may open, looked at again when it goes (posting.ts);
//  - the address is the one the service gave in this same request, reached through safeFetch (https, never inside a network, no
//    redirects), and it gets the work order and the file: never the key or sign-in of the link;
//  - the work order never reaches the AI, a built tool or the record;
//  - an upload starts nothing and costs nothing by itself, so a failed one is said plainly and can be tried again.
import type { Context } from 'hono';
import type { Env } from '../env';
import type { Offer } from './outside';
import { safeFetch } from '../safefetch';
import { without } from './api-link';
import { fileFor, POST_MS, type Source } from './posting';
import { PRODUCT } from '../brand.ts';

type Args = Record<string, any>;
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status, ours: true, sure: true });
const OURS = ['file', 'file_name', 'file_ref'];

/** The part's own words say it hands out a work order for a form upload. Nothing else is guessed at. */
export const takesFile = (o: Pick<Offer, 'name' | 'about' | 'mode' | 'api'>) => !o.api && o.mode === 'ask' && /upload/i.test(o.name) && /\bupload_?url\b/i.test(o.about) && /\bticket\b/i.test(o.about) && /multipart\/form-data/i.test(o.about);

/** What a service asks about the file itself is read from the file, not asked of anyone. undefined: not one of those. */
export function about(field: string, schema: any, f: { name: string; mime: string; size: number }): unknown {
  const k = field.toLowerCase().replace(/[^a-z]/g, ''), kind = f.mime.split('/')[0], ext = (/\.([a-z0-9]{2,5})$/i.exec(f.name)?.[1] ?? '').toLowerCase();
  if (Array.isArray(schema?.enum)) return /type|kind|format|ext/.test(k) ? schema.enum.find((e: unknown) => [f.mime, kind, ext, ext === 'jpg' ? 'jpeg' : ext].includes(String(e).toLowerCase())) : undefined;
  if (/^(file)?name$|^originalname$/.test(k)) return f.name;
  if (/^(file)?(mime|content)(type)?$/.test(k) && k !== 'content' && k !== 'filecontent') return f.mime;
  if (/^(file|media)?type$/.test(k)) return f.mime;
  if (/^(file|content)?(size|length)(in)?(bytes)?$|^bytes$/.test(k)) return schema?.type === 'string' ? String(f.size) : f.size;
  if (/^(file)?ext(ension)?$/.test(k)) return ext;
  return undefined;
}
const SAMPLE = { name: 'a.png', mime: 'image/png', size: 1 };
/** The part as Ask and the builder see it: they name a file, and Ops does the rest. */
export function withFile(o: Offer): Offer {
  if (!takesFile(o) || o.schema?.properties?.file) return o;
  const props = Object.entries((o.schema?.properties ?? {}) as Record<string, any>).filter(([k, s]) => !(about(k, s, SAMPLE) !== undefined || (Array.isArray(s?.enum) && /type|kind|format/i.test(k)))), left = new Set(props.map(([k]) => k));
  return { ...o, gives: true, about: `Sends one picture, video or sound file from the company's Files to this service and answers with what it calls the file there, usually a link to use in its other parts. ${PRODUCT} gets the ticket and uploads the bytes itself, after the person confirms: give only which file.`,
    schema: { type: 'object', properties: { file: { type: 'string', description: 'The file in Files: its exact name or its open link.' }, ...Object.fromEntries(props) }, required: ['file', ...((o.schema?.required ?? []) as string[]).filter(k => left.has(k))] } };
}
/** What the card shows and what is kept. */
export async function prepareGive(c: Context<any>, raw: Args): Promise<Args> {
  const { file, file_name, file_ref, ...rest } = raw, f = await fileFor(c, file, true); return { file: f.id, file_name: f.name, file_ref: f.ref, ...rest };
}
/** What the service itself is asked: the person's values, and the facts of the file. */
export function askFor(o: Offer, args: Args, f: Source): Args {
  const out: Args = Object.fromEntries(Object.entries(args).filter(([k]) => !OURS.includes(k)));
  for (const [k, s] of Object.entries((o.schema?.properties ?? {}) as Record<string, any>)) { if (out[k] !== undefined) continue; const v = about(k, s, f); if (v !== undefined) out[k] = v; }
  const miss = ((o.schema?.required ?? []) as string[]).filter(k => out[k] === undefined); if (miss.length) throw fail(`It also needs: ${miss.join(', ')}.`, 409); return out;
}
/** The address and work order in an answer, wherever they sit, and also when the answer is words. */
export function ticketIn(data: unknown): { url: string; ticket: string } | null {
  if (typeof data === 'string') { const url = /upload_?url\W+(https?:\/\/[^\s"'<>`\\]+)/i.exec(data)?.[1], ticket = /\bticket\W+([\w.~+/=-]{8,4000})/i.exec(data)?.[1]; return url && ticket ? { url, ticket } : null; }
  if (!data || typeof data !== 'object') return null;
  const e = Object.entries(data as Args), g = (n: string) => e.find(([k, v]) => k.toLowerCase().replace(/_/g, '') === n && typeof v === 'string' && v)?.[1] as string | undefined, url = g('uploadurl'), ticket = g('ticket');
  if (url && ticket) return { url, ticket }; for (const [, v] of e) { const x = ticketIn(typeof v === 'string' ? null : v); if (x) return x; } return null;
}
/** Send the bytes. What comes back is the service's own answer about the file. */
export async function give(env: Env, name: string, answer: unknown, f: Source, test: string, ms: number): Promise<unknown> {
  const t = ticketIn(answer); if (!t) throw fail(`${name} didn’t give ${PRODUCT} a place to send the file, so nothing was sent.`, 502);
  const mark = `----ops${crypto.randomUUID().replace(/-/g, '')}`, safe = f.name.replace(/[\u0000-\u001f\u007f"\\]/g, '_');
  const head = Buffer.from(`--${mark}\r\nContent-Disposition: form-data; name="ticket"\r\n\r\n${t.ticket}\r\n--${mark}\r\nContent-Disposition: form-data; name="file"; filename="${safe}"\r\nContent-Type: ${f.mime}\r\n\r\n`), foot = Buffer.from(`\r\n--${mark}--\r\n`);
  const body = async function* () { yield head; yield* await f.part(0, f.size - 1); yield foot; };
  let r: Response; try { r = await safeFetch({ ms: Math.min(ms, POST_MS), max: 1_000_000, test })(t.url, { method: 'POST', headers: { accept: 'application/json', 'content-type': `multipart/form-data; boundary=${mark}` }, stream: { size: head.length + f.size + foot.length, from: body() } }); }
  catch (e: any) { throw e?.ours ? e : fail(`${f.name} didn’t reach ${name}. ${e?.plain ? e.message : 'The connection was cut off.'} Nothing was started there. Try again.`, 502); }
  const text = without(t.ticket, await r.text().catch(() => '')), data = (() => { try { return JSON.parse(text); } catch { return null; } })();
  if (!r.ok) { const said = String(data?.message ?? data?.error?.message ?? data?.error ?? (/^\s*</.test(text) ? '' : text)).replace(/\s+/g, ' ').trim().slice(0, 200); throw fail(`${name} wouldn’t take ${f.name}.${said ? ` It said: ${said}` : ''}`, 409); }
  return data && typeof data === 'object' ? data : { answer: text.slice(0, 20_000) };
}
