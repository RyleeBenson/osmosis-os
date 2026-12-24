// Retries never repeat a write (audit 2026-12-11, sections 5 and 13). The web app sends an Idempotency-Key with every
// change; a network or ingress retry of that request carries the same key. The first request runs and its answer is
// kept for a day; a repeat gets that same answer (header idempotent-replayed: true) instead of running again. While
// the first is still running, a repeat is told to wait (409) rather than racing it. A server error (5xx) frees the key,
// so a real retry can run once the first attempt has failed and rolled back.
import type { Context, Next } from 'hono';
import type { Env, User } from './env';

type Ctx = { Bindings: Env; Variables: any };
const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const KEY_RE = /^[A-Za-z0-9_-]{8,80}$/;
const STALE_MS = 60_000;        // a first attempt still "running" after this long died with its replica: let a repeat take over
const KEEP_MS = 86400_000;
const MAX_BODY = 512 * 1024;
const iso = (ms = Date.now()) => new Date(ms).toISOString();

/** Same JSON whatever order the keys came in, so a client that re-encodes a queued request still matches. */
const canon = (v: unknown): string => Array.isArray(v) ? `[${v.map(canon).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v as object).sort().map(k => `${JSON.stringify(k)}:${canon((v as any)[k])}`).join(',')}}`
  : JSON.stringify(v) ?? 'null';
/** A fingerprint of the request body, or null when bodies can't be compared fairly (uploads: the multipart boundary is
 *  new on every send; anything over MAX_BODY). Reads a clone, so the route still gets the body. */
async function bodyHash(c: Context<Ctx>): Promise<string | null> {
  const type = c.req.header('content-type') ?? '';
  if (/multipart\/|^(audio|video)\/|octet-stream/i.test(type) || Number(c.req.header('content-length') ?? 0) > MAX_BODY) return null;
  const buf = await c.req.raw.clone().arrayBuffer().catch(() => null);
  if (!buf || buf.byteLength > MAX_BODY) return null;
  let text = new TextDecoder().decode(buf);
  if (/json/i.test(type) && text.trim()) { try { text = canon(JSON.parse(text)); } catch { /* not JSON after all: compare the bytes */ } }
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function idempotency(c: Context<Ctx>, next: Next) {
  // The iPhone sends the key as a structured-field string, "<uuid>" (draft-ietf-httpapi-idempotency-key-header):
  // one pair of surrounding quotes is dropped, so the quoted and plain forms are the same key.
  const raw = c.req.header('idempotency-key'), key = raw && /^"[^"]*"$/.test(raw) ? raw.slice(1, -1) : raw;
  if (!WRITE.has(c.req.method) || !key) return next();
  // What a person types in the live browser (ops/livebrowser.ts) may be a password: not even a fingerprint of it is kept.
  if (/^\/api\/ops\/browser\/[^/]+\/hand$/.test(c.req.path)) return next();
  if (c.req.path.startsWith('/api/me/ai-request/')) return next();   // its answer holds a sign-in code (mcp.ts), never kept in the clear; the request itself is answered once
  if (!KEY_RE.test(key)) return c.json({ error: 'The Idempotency-Key header is 8 to 80 letters, numbers, dashes or underscores.' }, 400);
  const user = c.get('user') as User | undefined; if (!user) return next();
  const db = c.env.DB, path = c.req.path, method = c.req.method;
  if (Math.random() < 0.01) db.prepare('DELETE FROM idempotency_keys WHERE created_at < ?').bind(iso(Date.now() - KEEP_MS)).run().catch(() => 0);

  const hash = await bodyHash(c);
  // A database restored from before migration 0058 has no body_hash column: writes must still work, just without the
  // body check, until 0058 is run on it (it is additive, safe to rerun).
  const noCol = (e: unknown) => /body_hash/.test(String((e as Error)?.message ?? e));
  const claim = await db.prepare('INSERT INTO idempotency_keys (key, user_id, method, path, status, created_at, body_hash) VALUES (?,?,?,?,0,?,?) ON CONFLICT (user_id, key) DO NOTHING')
    .bind(key, user.id, method, path, iso(), hash).run()
    .catch(e => { if (!noCol(e)) throw e; console.error('idempotency: body_hash column missing, run migration 0058');
      return db.prepare('INSERT INTO idempotency_keys (key, user_id, method, path, status, created_at) VALUES (?,?,?,?,0,?) ON CONFLICT (user_id, key) DO NOTHING').bind(key, user.id, method, path, iso()).run(); });
  if (!claim.meta.changes) {
    const row = await db.prepare('SELECT method, path, status, body, content_type, created_at, body_hash FROM idempotency_keys WHERE user_id=? AND key=?').bind(user.id, key).first<any>()
      .catch(e => { if (!noCol(e)) throw e; return db.prepare('SELECT method, path, status, body, content_type, created_at FROM idempotency_keys WHERE user_id=? AND key=?').bind(user.id, key).first<any>(); });
    if (!row) return next();
    if (row.method !== method || row.path !== path) return c.json({ error: 'This Idempotency-Key was already used for a different request.' }, 422);
    // Same key, different body: a client bug, not a retry. Running it would be wrong and replaying would hide it.
    if (row.body_hash && hash && row.body_hash !== hash) return c.json({ error: 'This Idempotency-Key was already used with different details. Send the change with a new key.' }, 422);
    if (Number(row.status) === 0) {
      if (Date.now() - Date.parse(row.created_at) < STALE_MS) return c.json({ error: 'That is still being saved. Wait a moment and look again before trying it a second time.', inProgress: true }, 409, { 'retry-after': '2' });
      // The first attempt never finished (its replica went away): this repeat takes the key over and runs once.
      const took = await db.prepare('UPDATE idempotency_keys SET created_at=? WHERE user_id=? AND key=? AND status=0 AND created_at=?').bind(iso(), user.id, key, row.created_at).run();
      if (!took.meta.changes) return c.json({ error: 'That is still being saved. Wait a moment and look again.', inProgress: true }, 409, { 'retry-after': '2' });
    } else {
      if (row.body == null) return c.json({ error: 'That was already done. Refresh to see it.', alreadyDone: true }, 409);
      return new Response(row.body, { status: Number(row.status), headers: { 'content-type': row.content_type || 'application/json', 'idempotent-replayed': 'true', 'cache-control': 'private, no-store' } });
    }
  }

  await next();
  const status = c.res.status;
  if (status >= 500) { await db.prepare('DELETE FROM idempotency_keys WHERE user_id=? AND key=? AND status=0').bind(user.id, key).run().catch(() => 0); return; }
  const type = c.res.headers.get('content-type') ?? '';
  const len = Number(c.res.headers.get('content-length') ?? 0);
  let body: string | null = null;
  // Only plain answers are kept to replay. Streams (Ask, reports) and files are marked done without a body.
  if (/^(application\/json|text\/plain)/.test(type) && len <= MAX_BODY) { const t = await c.res.clone().text(); if (t.length <= MAX_BODY) body = t; }
  await db.prepare('UPDATE idempotency_keys SET status=?, body=?, content_type=? WHERE user_id=? AND key=?').bind(status, body, type.slice(0, 120), user.id, key).run()
    .catch(e => console.error('idempotency store failed', (e as Error).message));
}
