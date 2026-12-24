// US dollars into Canadian at the Bank of Canada's published rate. The AI and the computers building runs on are paid for in US
// dollars and customers are billed in Canadian, so every step keeps the rate it was turned at (ops/builder/spend.ts).
// The bank publishes one rate each business day by 16:30 Eastern (https://www.bankofcanada.ca/rates/exchange/daily-exchange-rates/).
// If it can't be reached the last rate we kept is used, and before there is one, START. Building never waits for this.
import type { Env } from './env';

export interface Rate { day: string; rate: number }
const START: Rate = { day: '2026-12-22', rate: 1.4347 };   // read from the bank on 2026-12-22
const URL_ = 'https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=5';
const HOUR = 3600_000, LOOK_EVERY = 6 * HOUR, STALE_DAYS = 7;
let now: Rate = START, readAt = 0, going: Promise<void> | null = null;

/** The rate in use: read and kept by freshRate, never waited for here. */
export const rateNow = (): Rate => now;
/** US millionths to Canadian millionths, at a rate. */
export const toCad = (microUsd: number, r: Rate = now) => Math.round(microUsd * r.rate);

/** The newest rate in the bank's answer, or null when it isn't one we would bill from. */
export function readBank(j: any): Rate | null {
  const got = (Array.isArray(j?.observations) ? j.observations : []).map((o: any) => ({ day: String(o?.d ?? ''), rate: Number(o?.FXUSDCAD?.v) })).filter((x: Rate) => /^\d{4}-\d\d-\d\d$/.test(x.day) && x.rate > 1 && x.rate < 2);
  return got.sort((a: Rate, b: Rate) => a.day < b.day ? 1 : -1)[0] ?? null;
}
/** A move this large in a few days has never happened: more likely a bad answer than a real one. */
export const believable = (was: Rate, next: Rate) => { const days = Math.max(1, (Date.parse(next.day) - Date.parse(was.day)) / 86400_000); return Math.abs(next.rate / was.rate - 1) <= Math.min(0.25, 0.05 + 0.005 * days); };

async function refresh(env: Env) {
  const kept = await env.DB.prepare('SELECT day, usd_cad, fetched_at FROM fx_rates ORDER BY day DESC LIMIT 1').first<any>();
  if (kept) now = { day: String(kept.day), rate: Number(kept.usd_cad) };
  if (!kept || Date.now() - Date.parse(kept.fetched_at) > LOOK_EVERY) {
    try {
      const r = await fetch((env as any).FX_URL || URL_, { signal: AbortSignal.timeout(4000), headers: { accept: 'application/json' } }), next = r.ok ? readBank(await r.json()) : null;
      if (!next) throw new Error(`no usable rate (${r.status})`);
      if (!believable(now, next)) throw new Error(`${next.rate} on ${next.day} is too far from ${now.rate} on ${now.day}`);
      if (next.day >= now.day) {
        await env.DB.prepare(`INSERT INTO fx_rates (day, usd_cad, source, fetched_at) VALUES (?,?,'Bank of Canada',?) ON CONFLICT (day) DO UPDATE SET usd_cad=excluded.usd_cad, fetched_at=excluded.fetched_at`).bind(next.day, next.rate, new Date().toISOString()).run();
        now = next;
      }
    } catch (e: any) { console.warn(JSON.stringify({ level: 'WARN', message: 'exchange rate not refreshed', using: now, why: String(e?.message ?? e).slice(0, 200) })); }
  }
  if (Date.now() - Date.parse(now.day) > STALE_DAYS * 24 * HOUR) console.error(JSON.stringify({ level: 'ERROR', message: 'exchange rate is old', using: now }));
}
/** Look for a newer rate when it is time to. Cheap to call often; never throws. A failed look is tried again in 15 minutes. */
export async function freshRate(env: Env, force = false): Promise<Rate> {
  if (!force && Date.now() - readAt < HOUR / 4) return now;
  const first = !readAt;
  going ??= refresh(env).catch(e => console.error('exchange rate', String(e?.message ?? e))).finally(() => { readAt = Date.now(); going = null; });
  if (first || force) await going;   // after the first look, a page never waits for the bank: the kept rate serves until the new one is in
  return now;
}
