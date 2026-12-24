// Ending a person's own-AI connections (ops/own-ai.ts). On its own so sign-in and team changes can use it without a loop of imports.
import type { Env } from './env';
import { platformAudit } from './platform-audit';

/** Their keys stop at once. Give at least one of: the connection, the person, the company. */
export async function endGrants(env: Env, where: { id?: string; user?: string; company?: string }, why: string) {
  const on = ([['id', where.id], ['user_id', where.user], ['company_id', where.company]] as const).filter(x => x[1]); if (!on.length) return 0;
  // A sign-in that is half done goes too: said yes to, but its keys not collected yet (mcp.ts checks this again after making the connection).
  const half = on.filter(x => x[0] !== 'id'); if (half.length && !where.id) await env.DB.prepare(`UPDATE own_ai_requests SET status='declined' WHERE status IN ('allowed','used') AND grant_id='' AND ${half.map(x => `${x[0]}=?`).join(' AND ')}`).bind(...half.map(x => x[1])).run();
  const ended = (await env.DB.prepare(`UPDATE own_ai_grants SET ended_at=?, ended_why=? WHERE ended_at='' AND ${on.map(x => `${x[0]}=?`).join(' AND ')} RETURNING id, user_id, company_id, client_name`)
    .bind(new Date().toISOString(), why, ...on.map(x => x[1])).all<any>()).results;
  for (const g of ended) {
    await env.DB.prepare('DELETE FROM own_ai_tokens WHERE grant_id=?').bind(g.id).run();
    await platformAudit(env, 'own_ai.ended', { actor: g.user_id, subject: `${g.company_id}/${g.id}`, detail: `${g.client_name}: ${why}` });
  }
  return ended.length;
}
