// A build carries on by itself after a restart (2026-12-27). Release 0000379 went live while a tool was being built: the build stood
// still until its owner came back and pressed Carry on. Now a server that is told to stop hands its builds over, and any running
// server picks them up as the owner who started them, from the code so far and inside the same spending pause. A server that died
// without a word is noticed when its builds stop saying they are alive.
import type { Env } from '../../env';
import { companyDb } from '../../db/companies';
import { INTERNAL_HEADER, INTERNAL_TOKEN } from '../../internal';
import { requestAs } from '../../textask';
import { PRODUCT } from '../../brand.ts';

export const RESTARTED = `${PRODUCT} restarted while it was working. Nothing is lost: press Carry on.`, NO_PLAN = `${PRODUCT} restarted while it was writing the plan. Ask for it again.`;

/** In builder_builds.stop_at, which otherwise holds the run's own time limit and so also says whose run it is. */
export const HANDED = 'handed over';
/** Five missed signs of life (one every 30 seconds): the server that ran it is gone. */
export const GONE_MS = 150_000;
/** After this many the owner is asked: a build that takes the server down with it must not do so all day. */
export const MOST_RESTARTS = 3;

/** What this server is working on now: how to give each one up. */
const working = new Map<string, () => Promise<unknown>>(); let leaving = false;
export const workingOn = (id: string, giveUp: () => Promise<unknown>) => { working.set(id, giveUp); return () => { if (working.get(id) === giveUp) working.delete(id); }; };
/** This server is about to stop. */
export async function handOver() { leaving = true; const n = working.size; await Promise.all([...working.values()].map(f => f().catch(e => console.error('builder hand over', e)))); working.clear(); return n; }

/** Every build left behind, carried on as the person who started it. Two servers may both try: the builder lets one of them have it. */
export async function carryOn(env: Env): Promise<number> {
  if (leaving) return 0; let n = 0;
  const cos = (await env.DB.prepare('SELECT id, db_binding FROM companies').all<any>()).results;
  for (const binding of new Set(cos.map(c => String(c.db_binding)))) {
    const db = companyDb(env, binding); if (!db) continue;
    try {
      const left = (await db.prepare("SELECT id, created_user FROM builder_builds WHERE status IN ('running','planning') AND (stop_at=? OR updated_at<?)").bind(HANDED, new Date(Date.now() - GONE_MS).toISOString()).all<any>()).results;
      for (const b of left) {
        const co = await env.DB.prepare("SELECT m.company_id FROM memberships m JOIN companies c ON c.id=m.company_id WHERE m.user_id=? AND c.db_binding=? ORDER BY m.role='owner' DESC LIMIT 1").bind(b.created_user, binding).first<any>();
        const r = co && await requestAs(env, b.created_user, co.company_id, `/api/ops/builder/builds/${b.id}/carry`, {}, { [INTERNAL_HEADER]: INTERNAL_TOKEN });
        if (r?.ok) { n++; console.log('builder carried on', b.id); continue; } if (r?.status === 409) continue;   // another server has it
        console.error('builder could not carry on', b.id, r?.status, (await r?.text().catch(() => ''))?.slice(0, 160));
        // Not an owner any more, or building is paused for them: it waits for a person, and is not tried again and again.
        await db.prepare("UPDATE builder_builds SET why=CASE WHEN status='planning' THEN ? ELSE ? END, status='stopped' WHERE id=? AND status IN ('running','planning')").bind(NO_PLAN, RESTARTED, b.id).run();
      }
    } catch (e) { console.error('builder carry on', binding.slice(0, 20), String((e as Error).message).slice(0, 160)); }
  }
  return n;
}
