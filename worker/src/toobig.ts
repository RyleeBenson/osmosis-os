// How much a request may carry, for everything a stranger can reach (2026-12-23). Without a limit, one sign-in request with
// no end would be read into memory until the one copy of the app ran out, for every company at once.
// A request that says its size is refused before a byte is read. One that doesn't is counted as it is read and cut off at the
// limit; it is never gathered up first, so a route that checks a key before it reads still does.
import type { Context, Next } from 'hono';

const KB = 1024, MB = 1024 * KB;
/** Everything not named below. Codes, names, forms and messages are a few KB. */
const MOST = 100 * KB;
/** Routes that carry more, each with its reason. A route with its own limit has a little room above it, so its own words show. */
const ROOM: [RegExp, number][] = [
  [/^\/api\/(approve|quote)\//, 1 * MB],          // a drawn signature: up to 300,000 characters
  [/^\/api\/book\//, 512 * KB],                   // a rental request with its lines and notes
  [/^\/api\/page\//, 28 * MB],                    // files a company asked for (ops/pages.ts reads 25 MB)
  [/^\/api\/renew\//, 8 * MB],                    // photos of a renewed card (ops/renewals.ts reads 6.5 MB)
  [/^\/api\/mail\//, 1 * MB],                     // an email's words, sent on by our own mail worker
  [/^\/api\/(sms|aircall|stripe)\//, 2 * MB],     // Event Grid sends up to 1 MB; transcripts and Stripe events are smaller
  [/^\/api\/twilio\//, 1 * MB],
  [/^\/api\/inbound\//, 40 * MB],                 // an accounting export attached to an email
  [/^\/api\/computer\//, 64 * MB],                // a file read off a linked computer (40 MB, as text)
  [/^\/api\/ask(\/|$)/, 40 * MB],                 // pictures and files with a question (askfiles.ts takes 24 MB). Demo guests reach this
];
/** Signed in only, and refused before anything is read. Files and lists are big here, and each route has its own limit. */
const INSIDE = /^\/api\/(ops|dash|fieldcap)(\/|$)/;

export const roomFor = (path: string) => INSIDE.test(path) ? Infinity : ROOM.find(([re]) => re.test(path))?.[1] ?? MOST;
const words = (n: number) => n >= MB ? `${n / MB} MB` : `${n / KB} KB`;
const refuse = (c: Context, max: number) => c.json({ error: `That is too big to send. The most this takes is ${words(max)}.` }, 413);

export async function sizeGuard(c: Context, next: Next) {
  const method = c.req.method, max = roomFor(c.req.path);
  if (method === 'GET' || method === 'HEAD' || max === Infinity) return next();
  const said = c.req.header('content-length');
  if (said !== undefined && !c.req.header('transfer-encoding')) return Number(said) > max ? refuse(c, max) : next();
  const body = c.req.raw.body; if (!body) return next();
  let n = 0, over = false;
  const counted = body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, to) { n += chunk.length; if (n > max) { over = true; to.error(new Error('Too big')); } else to.enqueue(chunk); } }));
  c.req.raw = new Request(c.req.raw, { body: counted, duplex: 'half' } as RequestInit);
  await next();
  if (over) { c.res = undefined as any; c.res = refuse(c, max); }
}
