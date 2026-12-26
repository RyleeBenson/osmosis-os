// fetch() for an address somebody typed in or another server handed us (outside tools, ops/outside.ts). The same rules as
// the website reader (ops/siteread.ts): https only, standard port, by name, and the connection goes to the address that was
// checked, so a name that points inside our own network is refused every time, not only the first. Redirects are never
// followed here. Time and size are capped, and the body streams, because these servers answer with event streams.
import https from 'node:https';
import http from 'node:http';
import { Readable, Transform } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { safeLookup, siteUrl } from './ops/siteread';
import { PRODUCT } from './brand.ts';

const say = (m: string) => Object.assign(new Error(m), { plain: true });
/** Checked address, or a plain reason it can't be used. `test` is one local address, for the automated tests only. */
export function safeUrl(raw: string | URL, test = ''): URL {
  if (test) { try { const t = new URL(String(raw)); if (t.origin === test) return t; } catch { /* said below */ } }
  const u = siteUrl(String(raw), 8000);   // sign-in pages put a lot in their address
  if (u.protocol !== 'https:') throw say('The address has to start with https.');
  return u;
}

export function safeFetch(o: { ms: number; max: number; test?: string; /** Set once a request has left, so a caller knows whether a failure could have gone through. */ sent?: () => void }) {
  return async (raw: string | URL, init: RequestInit & { /** A long body passed along as it is read (a video), instead of `body`. */ stream?: { size: number; from: AsyncIterable<Uint8Array> } } = {}): Promise<Response> => {
    const u = safeUrl(raw, o.test), headers = new Headers(init.headers as any);
    headers.delete('host'); headers.set('accept-encoding', 'gzip, deflate, br'); if (!headers.has('user-agent')) headers.set('user-agent', 'OSMOSIS/1.0 (+https://github.com/RyleeBenson/osmosis-os)');
    const body = init.body == null ? undefined : typeof init.body === 'string' ? Buffer.from(init.body) : init.body instanceof URLSearchParams ? Buffer.from(init.body.toString()) : Buffer.from(await new Response(init.body as any).arrayBuffer());
    if (init.body instanceof URLSearchParams && !headers.has('content-type')) headers.set('content-type', 'application/x-www-form-urlencoded');
    if (body) headers.set('content-length', String(body.length)); else if (init.stream) headers.set('content-length', String(init.stream.size));
    const signal = init.signal as AbortSignal | null | undefined;
    if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
    return new Promise<Response>((res, rej) => {
      const local = u.protocol === 'http:';   // only ever the test address
      const q = (local ? http : https).request(u, { method: init.method ?? 'GET', agent: false, headers: Object.fromEntries(headers), ...(local ? {} : { lookup: safeLookup as any }) }, r => {
        const status = r.statusCode ?? 502, enc = String(r.headers['content-encoding'] ?? '').toLowerCase(), h = new Headers();
        for (const [k, v] of Object.entries(r.headers)) { if (v === undefined || ['set-cookie', 'content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(k)) continue; try { h.set(k, Array.isArray(v) ? v.join(', ') : v); } catch { /* a header that isn't valid is left out */ } }
        if ([101, 204, 205, 304].includes(status) || (init.method ?? 'GET') === 'HEAD') { r.resume(); clearTimeout(timer); return res(new Response(null, { status: status === 101 ? 502 : status, headers: h })); }
        let n = 0;
        const cap = new Transform({ transform(d: Buffer, _e, cb) { n += d.length; if (n > o.max) cb(Object.assign(say(`It sent back more than ${PRODUCT} can read. Ask it for less at a time.`), { big: true })); else cb(null, d); } });
        const un = /\bbr\b/.test(enc) ? createBrotliDecompress() : /gzip/.test(enc) ? createGunzip() : /deflate/.test(enc) ? createInflate() : null;
        const stop = (e?: Error) => { clearTimeout(timer); q.destroy(); if (e && !cap.destroyed) cap.destroy(e); };
        r.on('error', stop); r.on('aborted', () => stop(say('The connection was cut off.'))); un?.on('error', stop); cap.on('error', () => stop()); cap.on('close', () => stop());
        (un ? r.pipe(un) : r).pipe(cap); fail = stop;
        res(new Response(Readable.toWeb(cap) as any, { status, headers: h }));
      });
      let fail = (e: Error) => { q.destroy(); rej(e); };
      const timer = setTimeout(() => fail(say('It took too long to answer.')), o.ms);
      signal?.addEventListener('abort', () => { clearTimeout(timer); fail((signal.reason as Error) ?? new DOMException('Aborted', 'AbortError')); }, { once: true });
      q.on('error', e => { clearTimeout(timer); rej(e); });
      q.on('socket', s => { const go = () => o.sent?.(); if (local) s.once('connect', go); else s.once('secureConnect', go); });
      if (init.stream && !body) { const from = Readable.from(init.stream.from); from.on('error', e => { clearTimeout(timer); fail(e as Error); }); q.on('close', () => from.destroy()); from.pipe(q); } else q.end(body);
    });
  };
}
