// Limits, and doing one thing at a time, counted in the database (2026-12-23). Live runs two or three copies of the server, and a
// restart empties a copy's memory, so a count kept there lets through two or three times as many. Use these for anything that costs
// money, sends something out, or guards sign-up. guest.ts `allow` stays for what is only looked at often (map tiles, page views),
// where a database write each time would cost more than what it holds back.
import type { Env } from './env';
import { PRODUCT } from './brand.ts';

const hash = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');

/** Counts `cost` more against `max` in any stretch of `ms`, and says whether there was room. The stretch before this one counts for
 *  the part of it still inside the window, so nobody gets twice as many by waiting for the clock to turn over. */
export async function hasRoom(env: Env, key: string, max: number, ms: number, cost = 1): Promise<boolean> {
  const now = Date.now(), slot = Math.floor(now / ms), k = await hash(`${ms}|${key}`);
  // Never counts past the limit: being refused doesn't push back when it opens again.
  const n = Number((await env.DB.prepare('INSERT INTO limit_hits (key,slot,n,gone_at) VALUES (?,?,?,?) ON CONFLICT (key,slot) DO UPDATE SET n=LEAST(limit_hits.n, ?)+excluded.n RETURNING n').bind(k, slot, cost, (slot + 2) * ms, max).first<{ n: number }>())!.n);
  if (n > max) return false;
  const before = Number((await env.DB.prepare('SELECT n FROM limit_hits WHERE key=? AND slot=?').bind(k, slot - 1).first<{ n: number }>())?.n ?? 0);
  if (n + Math.floor(Math.min(before, max) * (1 - (now % ms) / ms)) <= max) return true;
  await env.DB.prepare('UPDATE limit_hits SET n=n-? WHERE key=? AND slot=? AND n>=?').bind(cost, k, slot, cost).run();
  return false;
}
/** Gives back what `hasRoom` just counted, for something that turned out not to be what the limit holds back (a right password). */
export async function giveBack(env: Env, key: string, ms: number, cost = 1) {
  await env.DB.prepare('UPDATE limit_hits SET n=n-? WHERE key=? AND slot=? AND n>=?').bind(cost, await hash(`${ms}|${key}`), Math.floor(Date.now() / ms), cost).run();
}
/** True the first time it is asked for `key`, on any copy of the server, and false after that. Remembered for a week. */
export async function once(env: Env, key: string): Promise<boolean> {
  return !!await env.DB.prepare('INSERT INTO limit_hits (key,slot,n,gone_at) VALUES (?,0,1,?) ON CONFLICT (key,slot) DO NOTHING RETURNING n').bind(await hash(`once|${key}`), Date.now() + 7 * 86400_000).first();
}
/** A ceiling no person reaches by working, only a stuck screen or a script: the AI and the web cost real money each time. */
export async function paced(env: Env, key: string, max: number, what: string, cost = 1) {
  if (!await hasRoom(env, key, max, 3600_000, cost)) throw Object.assign(new Error(`That is ${max.toLocaleString('en-CA')} ${what} in an hour, so ${PRODUCT} paused to be sure it isn't a stuck screen. It opens again within the hour.`), { status: 429 });
}

/** Runs `fn` while nobody else holds `key`, on any copy of the server. Waits up to `wait` for its turn; `busy` is thrown when it
 *  doesn't come. `ms` has to be longer than the work can take: after that somebody else may start. */
export async function oneAtATime<T>(env: Env, key: string, ms: number, busy: Error, fn: () => Promise<T>, wait = 0): Promise<T> {
  const me = crypto.randomUUID(), k = await hash(key), stop = Date.now() + wait;
  for (;;) {
    const now = Date.now();
    if (await env.DB.prepare('INSERT INTO work_locks (key,held_by,until_at) VALUES (?,?,?) ON CONFLICT (key) DO UPDATE SET held_by=excluded.held_by, until_at=excluded.until_at WHERE work_locks.until_at<? RETURNING key').bind(k, me, now + ms, now).first()) break;
    if (now >= stop) throw busy;
    await new Promise(r => setTimeout(r, 150));
  }
  try { return await fn(); } finally { await env.DB.prepare('DELETE FROM work_locks WHERE key=? AND held_by=?').bind(k, me).run().catch(e => console.error('lock not given back', e)); }
}
/** Nightly: counts and turns nobody needs any more. */
export async function tidyLimits(env: Env) {
  await env.DB.prepare('DELETE FROM limit_hits WHERE gone_at<?').bind(Date.now()).run();
  await env.DB.prepare('DELETE FROM work_locks WHERE until_at<?').bind(Date.now()).run();
}
