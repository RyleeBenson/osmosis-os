// Audit log: who changed what and when, people and AI alike, kept in each company's own database.
// Every POST/PUT/PATCH/DELETE under /api/ops is written after it runs (with its status), plus one row per Ask
// question. Owners can read it and export it as CSV. Reads aren't logged; request bodies aren't stored.
import { Hono, type Context, type Next } from 'hono';
import type { Env, User } from '../env';
import { need, type Tenant } from './tenant';
import { isInternal, INTERNAL_HEADER } from '../internal';
import { clientIp } from '../clientip';
import { companyDb } from '../db/companies';

type Ctx = { Bindings: Env; Variables: any };
const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const VERB: Record<string, string> = { POST: 'Saved', PUT: 'Updated', PATCH: 'Updated', DELETE: 'Deleted' };
const ipOf = (c: Context) => clientIp(c) ?? '';

interface Row { via: string; method: string; path: string; status: number; area: string; record: string; summary: string; ip: string }
// The table is append-only and hash-chained in the database (migration 0056): UPDATE, DELETE and TRUNCATE are refused
// for every connection, and each row's hash covers the one before it (GET /audit/verify).
async function write(t: Tenant, u: User | undefined, r: Row) {
  const vals = [new Date().toISOString(), u?.id ?? '', t.actor, t.role, t.viewing ?? '', r.via, r.method, r.path.slice(0, 300), r.status, r.area, r.record.slice(0, 120), r.summary.slice(0, 500), r.ip.slice(0, 64)] as const;
  const once = () => t.db.prepare('INSERT INTO audit (at,user_id,actor,role,viewing,via,method,path,status,area,record,summary,ip) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(...vals).run();
  try { await once(); }
  catch {
    try { await once(); }
    catch (e) {
      // Never silent: the whole row goes to the server log (Log Analytics), marked so an alert can find it.
      console.error(`AUDIT_WRITE_FAILED ${JSON.stringify({ company: t.company.id, row: vals, error: (e as Error).message })}`);
    }
  }
}

/** What the app did on a linked computer (computers.ts): names and answers, never what was in a file. */
export const logComputer = (db: D1Database, who: { id: string; name: string; role: string }, computer: string, summary: string, status = 200) =>
  write({ db, actor: who.name, role: who.role, viewing: null, company: { id: '' } } as unknown as Tenant, { id: who.id } as User, { via: 'computer', method: 'POST', path: '/api/computer', status, area: 'computers', record: computer, summary, ip: '' });

/** Middleware for /api/ops: log every change after it runs. */
export async function auditWrites(c: Context<Ctx>, next: Next) {
  await next();
  if (!WRITE.has(c.req.method)) return;
  const path = c.req.path.replace(/^\/api\/ops/, '');
  if (path.startsWith('/audit')) return;
  // The server's own counting around a question (seats.ts, agents.ts) is not a change a person made.
  if (isInternal(c.req.header(INTERNAL_HEADER)) && /^\/(seats\/(use|settle)|agents\/changes(\/tool|\/[^/]+\/finish)?)$/.test(path)) return;
  // Every move of the mouse in the live browser: taking it over and giving it back are what is written down.
  if (/^\/browser\/[^/]+\/hand$/.test(path)) return;
  const t = c.get('tenant') as Tenant | undefined; if (!t) return;
  const parts = path.split('/'), area = parts[1] ?? '', rec = parts[2] ?? '';
  const record = /^[\w.:-]+$/.test(rec) ? rec : '';
  const note = c.res.status < 400 ? String(c.get('auditNote') ?? '') : '';
  const summary = `${VERB[c.req.method]} ${area}${record ? ' ' + record : ''}${c.res.status >= 400 ? ' (refused)' : ''}${note ? ` · ${note}` : ''}`;
  await write(t, c.get('user'), { via: 'person', method: c.req.method, path, status: c.res.status, area, record, summary, ip: ipOf(c) });
}

export const audit = new Hono<Ctx>();

/** Ask posts here after it answers: the question, the tools it used and what it cost (not the answer). Server only:
 *  a browser can't write an "Asked:" row (audit 2026-12-11 forged one as a field login). */
audit.post('/ai', async c => {
  if (!isInternal(c.req.header(INTERNAL_HEADER))) return c.json({ error: 'Not found' }, 404);
  const t = c.get('tenant') as Tenant;
  const b = await c.req.json<{ question?: string; tools?: string[]; cost?: number }>().catch(() => ({} as { question?: string; tools?: string[]; cost?: number }));
  const used = b.tools?.length ? ` · used ${b.tools.slice(0, 8).join(', ')}` : '';
  const cost = b.cost ? ` · $${Number(b.cost).toFixed(4)}` : '';
  await write(t, c.get('user'), { via: 'ai', method: 'POST', path: '/api/ask', status: 200, area: 'ask', record: '', summary: `Asked: ${String(b.question ?? '').slice(0, 300)}${used}${cost}`, ip: ipOf(c) });
  return c.json({ ok: true });
});

async function rows(c: Context<Ctx>) {
  const t = need(c, 'admin');
  const from = c.req.query('from') || new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  const to = c.req.query('to') || '9999';
  const who = c.req.query('who') || '', area = c.req.query('area') || '';
  return (await t.db.prepare(`SELECT id,at,actor,role,viewing,via,method,path,status,area,record,summary FROM audit WHERE at >= ? AND at < ? AND (? = '' OR actor = ?) AND (? = '' OR area = ?) ORDER BY id DESC LIMIT 5000`)
    .bind(from, to + 'T99', who, who, area, area).all<any>()).results;
}
audit.get('/', async c => c.json({ rows: await rows(c) }));
/** Walk the chain: every row's hash recomputed from its fields and the row before it. Owner only. */
audit.get('/verify', async c => { const t = need(c, 'admin'); return c.json(await verifyChain(t.db, 'audit')); });

export async function verifyChain(db: D1Database, table: 'audit' | 'platform_audit') {
  const expr = table === 'audit'
    ? `audit_row_hash(prev_hash, chain_seq, at, user_id, actor, role, viewing, via, method, path, status, area, record, summary, ip)`
    : `encode(sha256(convert_to(concat_ws(chr(31), coalesce(prev_hash, 'genesis'), chain_seq::text, at, event, actor_id, subject, detail, ip), 'UTF8')), 'hex')`;
  const r = await db.prepare(`SELECT COUNT(*) AS rows, MIN(chain_seq) AS first, MAX(chain_seq) AS last,
      SUM(CASE WHEN chain_seq IS NULL THEN 1 ELSE 0 END) AS before_chain FROM ${table}`).first<any>();
  // First row whose own hash is wrong, whose link to the row before is wrong, or where a number is missing.
  const first = await db.prepare(`SELECT chain_seq, problem FROM (SELECT chain_seq, CASE WHEN hash IS DISTINCT FROM ${expr} THEN 'its contents changed'
        WHEN prev_hash IS DISTINCT FROM lag(hash) OVER (ORDER BY chain_seq) AND chain_seq > 1 THEN 'the row before it was changed or removed'
        WHEN chain_seq - lag(chain_seq, 1, 0::bigint) OVER (ORDER BY chain_seq) <> 1 THEN 'rows are missing before it' END AS problem
      FROM ${table} WHERE chain_seq IS NOT NULL) x WHERE problem IS NOT NULL ORDER BY chain_seq LIMIT 1`).first<any>();
  const head = await db.prepare(`SELECT chain_seq, hash FROM ${table} WHERE chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1`).first<any>();
  return { ok: !first, rows: Number(r?.rows ?? 0), chained: Number(r?.rows ?? 0) - Number(r?.before_chain ?? 0), beforeChain: Number(r?.before_chain ?? 0),
    head: head ? { seq: Number(head.chain_seq), hash: head.hash } : null, broken: first ? { seq: Number(first.chain_seq), problem: first.problem } : null };
}
audit.get('/csv', async c => {
  const list = await rows(c);
  const cell = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['time', 'who', 'role', 'viewing as', 'by', 'action', 'area', 'record', 'status', 'path'];
  const body = list.map(r => [r.at, r.actor, r.role, r.viewing, r.via, r.summary, r.area, r.record, r.status, r.path].map(cell).join(',')).join('\n');
  return new Response(`${head.join(',')}\n${body}\n`, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="audit-${new Date().toISOString().slice(0, 10)}.csv"` } });
});

/** Nightly (0 8 * * *): every chain is checked and its head written to the server log, which lives in Log Analytics,
 *  outside the database. A later rewrite of the whole chain from some row on would no longer match the head logged
 *  that night. A broken chain is logged as AUDIT_CHAIN_BROKEN for an alert to find. */
export async function anchorAuditChains(env: Env) {
  const out: any[] = [];
  const one = async (scope: string, db: D1Database | undefined, table: 'audit' | 'platform_audit') => {
    if (!db) return;
    try {
      const v = await verifyChain(db, table);
      const line = { scope, table, ok: v.ok, rows: v.rows, head: v.head, broken: v.broken, at: new Date().toISOString() };
      (v.ok ? console.log : console.error)(`${v.ok ? 'AUDIT_CHAIN_HEAD' : 'AUDIT_CHAIN_BROKEN'} ${JSON.stringify(line)}`);
      out.push(line);
    } catch (e) { console.error(`AUDIT_CHAIN_CHECK_FAILED ${JSON.stringify({ scope, table, error: (e as Error).message })}`); }
  };
  await one('platform', env.DB, 'platform_audit');
  const cos = (await env.DB.prepare('SELECT id, db_binding FROM companies').all<{ id: string; db_binding: string }>()).results;
  for (const co of cos) await one(co.id, companyDb(env, co.db_binding), 'audit');
  return out;
}
