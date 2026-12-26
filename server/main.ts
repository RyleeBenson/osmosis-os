// The server: the Hono app on Node with Postgres, static files from dist/client, and the scheduled jobs in-process.
// On start it reads .env, makes its own keys once, and makes or updates the database tables (firstrun.ts).
import { serve } from '@hono/node-server';
import worker from '../worker/src/index';
import { buildEnv } from './env';
import { ensureTables, loadSettings, ownKeys } from './firstrun';
import { JOBS, matches, runCron } from './cron';
import { attachVoice } from './voice';
import { ingressIp, CLIENT_IP_HEADER } from '../worker/src/clientip';
import { PRODUCT } from '../worker/src/brand';
import { openSample } from './sample';

// Last line of defence: one stray error (a dropped database socket, a library emitting 'error' with no listener) must
// not end the process and every request in flight on this replica (audit 2026-12-11, section 13). Log it and keep
// serving; the pool replaces dead connections on its own.
process.on('uncaughtException', e => console.error('uncaught exception (kept serving):', e?.stack ?? e));
process.on('unhandledRejection', e => console.error('unhandled rejection (kept serving):', (e as Error)?.stack ?? e));

let env: any;
const ctx = { waitUntil: (p: Promise<unknown>) => { p.catch(e => console.error('background task failed', e)); }, passThroughOnException() {}, props: {} } as any;

// Security headers on every response (pages, assets and API). The app loads nothing from other sites:
// map tiles come through /api/tiles, fonts are bundled, MapLibre runs its worker from a blob.
const SECURITY: Record<string, string> = {
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; child-src blob:; frame-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()',
  'x-frame-options': 'DENY',
};
// Answered without reading what was sent (too big, a wrong link, not signed in): the server library then drops the connection
// half a second later without a word, and cuts off whatever is on it next (2026-12-23). So the rest is read and thrown away
// before the answer goes out, which keeps the connection good and lets Safari show the answer instead of a network error.
// Over 64 MB, or still arriving after 10 seconds, it isn't waited for: true means say "close", so nothing else is sent on it.
// A request that doesn't state its size may have no end, so nothing more of it is read: it is told "close" too. A front end
// can put another person's request on the same connection, and without that word theirs was the one cut off.
async function leftOver(incoming: any): Promise<boolean> {
  const size = Number(incoming.headers['content-length'] ?? 0);
  if (incoming.readableEnded || incoming.destroyed) return false;
  if (!size) return !!incoming.headers['transfer-encoding'] && !incoming.complete;
  if (size > 64 * 1024 * 1024) return true;
  await new Promise<void>(done => {
    const stop = setTimeout(done, 10_000), end = () => { clearTimeout(stop); done(); };
    incoming.removeAllListeners('data');          // the library's reader, which pauses it once a little is waiting
    incoming.on('data', () => {}); incoming.once('end', end); incoming.once('close', end); incoming.once('error', end);
    incoming.resume();
  });
  return !incoming.complete;
}
/** The answer, then half a second before the connection closes, so whoever is still sending gets to read it. */
const lastWord = (body: ReadableStream<Uint8Array>) => body.pipeThrough(new TransformStream({ flush: () => new Promise<void>(r => { setTimeout(r, 500); }) }));
function secure(res: Response, unread = false) {
  const h = new Headers(res.headers);
  if (unread && !h.has('connection')) h.set('connection', 'close');
  for (const [k, v] of Object.entries(SECURITY)) if (!h.has(k)) h.set(k, v);
  if (!(process.env.APP_URL ?? '').startsWith('https')) h.delete('strict-transport-security');
  return new Response(unread && res.body ? lastWord(res.body) : res.body, { status: res.status, statusText: res.statusText, headers: h });
}

// ---- scheduled jobs (UTC), same as wrangler.jsonc ----
// Today they run here, so the app must stay at one replica. Once each runs as its own Azure Container Apps job
// (server/jobs.ts), set RUN_CRONS=0 on the web app and scale it to two or more replicas.
function startJobs() {
  if (process.env.RUN_CRONS !== '0') {
    let last = '';
    setInterval(() => {
      const d = new Date(); const key = d.toISOString().slice(0, 16);
      if (key === last) return; last = key;
      for (const j of JOBS) if (matches(j.cron, d)) { console.log('cron', j.name); runCron(env, j.cron, 'web').catch(e => console.error('cron failed', e)); }
    }, 15_000);
  }
}

async function start() {
  loadSettings();
  await ownKeys();
  env = buildEnv();
  await ensureTables(process.env.DATABASE_URL!);
  const port = Number(process.env.PORT ?? 8080);
  const server = serve({ port, fetch: (req: Request, { incoming }: any) => {
    // Behind Azure's ingress: the only address to trust is the one it appended (rightmost X-Forwarded-For). Whatever the
    // client sent as cf-connecting-ip or x-sr-client-ip is dropped (audit 2026-12-11: one header bypassed the sign-in limit).
    const h = new Headers(req.headers);
    h.delete('cf-connecting-ip'); h.delete(CLIENT_IP_HEADER);
    const ip = ingressIp(req.headers.get('x-forwarded-for'));
    if (ip) h.set(CLIENT_IP_HEADER, ip);
    req = new Request(req, { headers: h });
    return Promise.resolve(worker.fetch(req, env, ctx)).then(async (res: Response) => secure(res, await leftOver(incoming)));
  } }, () => console.log(`${PRODUCT} listening on :${port}`));
  // A port something else holds is not a stray error to outlive: nobody could reach this copy, and it would never say why.
  server.on('error', (e: any) => { if (e.code !== 'EADDRINUSE') throw e; console.error(`Port ${port} is already in use. Stop what is using it, or start this with another one: PORT=9000`); process.exit(1); });
  // The AI receptionist's call audio (Twilio Media Streams) arrives as a WebSocket upgrade on /api/twilio/stream.
  attachVoice(server as any, env, { skipSignature: process.env.VOICE_SKIP_SIGNATURE === '1' && !(process.env.APP_URL ?? '').startsWith('https') });
  startJobs();
  await openSample(env);
  const at = env.APP_URL;
  console.log(`\n  ${PRODUCT} is ready: ${at}\n${process.env.SAMPLE_COMPANY === 'off' ? '' : `  Look around the sample company, no sign-in: ${at}/try\n`}${env.ACS_KEY ? '' : '  Email is not set up, so sign-in codes are printed here.\n'}`);
}
start().catch(e => { console.error(`${PRODUCT} could not start: ${e?.message ?? e}`); process.exit(1); });
