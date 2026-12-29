// Which web addresses a linked tool's answer held. A built tool may ask Ops for a video or picture only at an address that was
// in an answer it got. A feed's answer is kept, so it is looked in. The answer to a look or a send is not kept: Ops hands the
// page around the tool a signed pass for each address in it (never the tool itself), good for that person, company and link.
import { createHmac, timingSafeEqual } from 'node:crypto';

const PASS_MS = 24 * 3600_000, MOST = 500;   // a day: video services that expire their links do it in about that. 500 addresses is more than a screen of results.
/** Every web address in an answer: a value that is one, or one written inside text (MCP tools often answer in sentences).
 *  builder/kit/ops.ts has the same rule (ops.links), so what a tool finds is what is allowed. */
export function addresses(v: unknown, out = new Set<string>()): Set<string> {
  if (typeof v === 'string') { if (/^https?:\/\/\S+$/.test(v)) out.add(v); for (const m of v.match(/https?:\/\/[^\s"'<>`\\]+/g) ?? []) out.add(m.replace(/[).,;:!?\]}*]+$/, '')); }
  else if (Array.isArray(v)) for (const x of v) addresses(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) addresses(x, out);
  return out;
}
export interface Who { company: string; user: string; link: string }
const mark = (key: string, w: Who, url: string, until: number) => createHmac('sha256', `seen:${key}`).update(JSON.stringify([w.company, w.user, w.link, url, until])).digest('base64url');
export function passes(key: string | undefined, w: Who, data: unknown): Record<string, string> {
  if (!key) return {}; const until = Date.now() + PASS_MS;
  return Object.fromEntries([...addresses(data)].slice(0, MOST).map(u => [u, `${until}.${mark(key, w, u, until)}`]));
}
export function passOk(key: string | undefined, w: Who, url: string, pass: unknown): boolean {
  const [at, sig = ''] = String(pass ?? '').split('.'), until = Number(at); if (!key || !(until > Date.now())) return false;
  const a = Buffer.from(sig), b = Buffer.from(mark(key, w, url, until)); return a.length === b.length && timingSafeEqual(a, b);
}
