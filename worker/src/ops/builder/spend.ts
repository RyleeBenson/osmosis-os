// What the builder agent costs, counted step by step (Rylee, 2026-12-16: no monthly stop; the company pays for what it
// uses). builder_months is the usage record a bill is made from. One build still pauses at BUILD_USD, so a build going
// round in circles can't run on unseen; the owner presses Carry on. Before every step the most it could cost is set
// aside, in one statement that refuses when it would pass the build's pause. Afterwards the real cost replaces it, in US
// dollars as Azure charges it and in Canadian at that day's published rate (fx.ts), which is what a company sees and pays.
import type { Usage } from '../../ai';
import { PRICES, tokenCost } from '../../ai';
import { rateNow, toCad } from '../../fx';

export const BUILD_USD = 15;                 // one build, then it pauses; the six test systems cost 1.11 to 2.18, whole websites 2 to 8
export const BUILD_MINUTES = 60;
export const usd = (micro: number) => micro / 1e6;
export const micro = (dollars: number) => Math.ceil(dollars * 1e6 - 1e-6);
const nowIso = () => new Date().toISOString();

type Db = Pick<D1Database, 'prepare'>;
export const PAUSED = 'This build reached the most one build uses before it checks with you, so it paused. Nothing is lost: press Carry on to keep going.';
export class SpendStop extends Error {
  status = 429;
  constructor(public left: number) { super(PAUSED); }
}

/** The most an AI call can cost. A token is never smaller than a byte, so bytes bound what hasn't been counted yet. */
export function worstCase(model: string, known: number, newBytes: number, maxTokens: number) {
  const p = PRICES[model]; if (!p) throw new Error(`No price for ${model}`);
  const long = !!p.long && known + newBytes > p.long;   // a long request costs more on some models
  return Math.ceil((known + newBytes) * p.in * 1.25 * (long ? 2 : 1) + maxTokens * p.out * (long ? 1.5 : 1));   // 1.25: all of it written to the cache
}
export const realCost = (model: string, u: Usage) => Math.ceil(tokenCost(model, u));
/** A sealed computer of this size running this long (Azure's prices, read 2026-12-16). */
export const computerCost = (cores: number, gb: number, seconds: number) => Math.ceil(seconds * (cores * 34 + gb * 4));

/** What this build may still set aside before it pauses. */
export async function leftFor(db: Db, build: string) {
  const b = await db.prepare('SELECT spent, held, cap FROM builder_builds WHERE id=?').bind(build).first<any>();
  return b ? Number(b.cap) - Number(b.spent) - Number(b.held) : 0;
}

/** Set money aside for one step. Throws SpendStop, with nothing written, when it would pass the build's pause. */
export async function setAside(db: Db, month: string, build: string, what: 'ai' | 'computer', amount: number): Promise<string> {
  if (!Number.isSafeInteger(amount) || amount < 1) throw new Error('The amount to set aside must be a whole number above zero.');
  const now = nowIso();
  const b = await db.prepare("UPDATE builder_builds SET held=held+?, updated_at=? WHERE id=? AND status IN ('planning','running','scene') AND spent+held+? <= cap RETURNING id").bind(amount, now, build, amount).first();
  if (!b) throw new SpendStop(await leftFor(db, build));
  await db.prepare(`INSERT INTO builder_months (month, spent, held, updated_at) VALUES (?,0,?,?)
    ON CONFLICT (month) DO UPDATE SET held=builder_months.held+excluded.held, updated_at=excluded.updated_at`).bind(month, amount, now).run();
  const id = crypto.randomUUID();
  await db.prepare('INSERT INTO builder_costs (id, build_id, month, what, held, created_at) VALUES (?,?,?,?,?,?)').bind(id, build, month, what, amount, now).run();
  return id;
}

/** Replace what was set aside with what the step really cost. Counted once, however many times it is called.
 *  mine: it ran on the company's own AI key. It counts toward this build's pause and never toward a bill: they paid their own account. */
export async function settle(db: Db, id: string, cost: number, detail = '', mine = false) {
  const fx = rateNow(), cad = mine ? 0 : toCad(cost, fx);
  const c = await db.prepare("UPDATE builder_costs SET status=?, spent=?, cad=?, rate=?, rate_day=?, detail=?, settled_at=? WHERE id=? AND status='held' RETURNING build_id, month, held")
    .bind(cost > 0 ? 'settled' : 'released', cost, cad, fx.rate, fx.day, detail.slice(0, 300), nowIso(), id).first<any>();
  if (!c) return false;
  const held = Number(c.held);
  await db.prepare('UPDATE builder_months SET held=held-?, spent=spent+?, updated_at=? WHERE month=?').bind(held, mine ? 0 : cost, nowIso(), c.month).run();
  await db.prepare('UPDATE builder_builds SET held=held-?, spent=spent+?, cad=cad+?, updated_at=? WHERE id=?').bind(held, cost, cad, nowIso(), c.build_id).run();
  return true;
}
/** What a finished tool used while someone worked in it (a web lookup, reading a picture). Counted with the month. what: 'card' is a graphics card
 *  drawing a scene's video, which is making something, so it counts in the free days too. */
export async function used(db: Db, month: string, build: string, amount: number, detail: string, what: 'use' | 'card' = 'use') {
  if (!(amount > 0)) return; const now = nowIso(), fx = rateNow();
  await db.prepare("INSERT INTO builder_costs (id, build_id, month, what, held, spent, cad, rate, rate_day, status, detail, created_at, settled_at) VALUES (?,?,?,?,0,?,?,?,?,'settled',?,?,?)").bind(crypto.randomUUID(), build, month, what, amount, toCad(amount, fx), fx.rate, fx.day, detail.slice(0, 300), now, now).run();
  await db.prepare('INSERT INTO builder_months (month, spent, held, updated_at) VALUES (?,?,0,?) ON CONFLICT (month) DO UPDATE SET spent=builder_months.spent+excluded.spent, updated_at=excluded.updated_at').bind(month, amount, now).run();
}
/** Nothing came of a piece of work and nobody stopped it, so the company does not pay for it. What it cost us stays on record in US dollars. */
export async function forgive(db: Db, build: string, why: string) {
  await db.prepare("UPDATE builder_costs SET cad=0 WHERE build_id=? AND what IN ('ai','computer')").bind(build).run();
  await db.prepare('UPDATE builder_builds SET cad=0, why=?, updated_at=? WHERE id=?').bind(why, nowIso(), build).run();
}
/** Only for a step that certainly cost nothing: it was refused before it ran. */
export const release = (db: Db, id: string, detail = '') => settle(db, id, 0, detail);
