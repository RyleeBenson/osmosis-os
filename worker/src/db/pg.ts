// Postgres (Azure Database for PostgreSQL, Canada Central) behind the same small interface the app already
// uses (prepare → bind → first / all / run, and batch as one transaction). SQLite-specific SQL is translated
// on the way through, so every query in the app runs unchanged on Azure.
import pg from 'pg';

pg.types.setTypeParser(20, v => Number(v));      // int8 (COUNT, SUM) → number, as SQLite returned
pg.types.setTypeParser(1700, v => Number(v));    // numeric → number
pg.types.setTypeParser(701, v => Number(v));

// Conflict targets for SQLite's INSERT OR REPLACE.
const PK: Record<string, string[]> = {
  push_subscriptions: ['endpoint'], login_codes: ['email'], tickets: ['id'], yards: ['id'], facilities: ['id'],
  licences: ['licence'], spuds: ['uwi', 'activity_at'], memberships: ['user_id', 'company_id'], unit_types: ['code'],
  connector_tokens: ['company_id', 'provider'], event_links: ['event_id', 'entity', 'entity_id'], crew: ['booking_id', 'person_id'], briefs: ['company_id', 'day', 'role'], connectors: ['company_id', 'provider'], card_assignments: ['card'], messages: ['id'], card_transactions: ['id'], unit_positions: ['unit_id'], ai_policy: ['scope', 'key'], email_rules: ['id'], space_reads: ['user_id', 'channel_id'], ai_usage: ['user_id', 'month'], stock_prices: ['symbol', 'day'], news_items: ['id'],
};

const cache = new Map<string, string>();
export function translate(sqlite: string): string {
  const hit = cache.get(sqlite); if (hit) return hit;
  let s = sqlite;
  // INSERT OR REPLACE INTO t (cols) VALUES (...)  →  upsert on the table's key
  s = s.replace(/INSERT\s+OR\s+REPLACE\s+INTO\s+(\w+)\s*\(([^)]*)\)([\s\S]*)$/i, (_m, t: string, cols: string, rest: string) => {
    const list = cols.split(',').map(c => c.trim());
    const key = PK[t] ?? [list[0]];
    const upd = list.filter(c => !key.includes(c)).map(c => `${c}=EXCLUDED.${c}`).join(', ');
    return `INSERT INTO ${t} (${cols})${rest} ON CONFLICT (${key.join(',')}) ${upd ? `DO UPDATE SET ${upd}` : 'DO NOTHING'}`;
  });
  if (/INSERT\s+OR\s+IGNORE/i.test(s)) s = s.replace(/INSERT\s+OR\s+IGNORE/i, 'INSERT') + ' ON CONFLICT DO NOTHING';
  // GROUP_CONCAT(DISTINCT x) / GROUP_CONCAT(x, 'sep') → string_agg
  s = s.replace(/GROUP_CONCAT\(\s*(DISTINCT\s+)?([^,()]+(?:\([^()]*\))?[^,()]*?)\s*(?:,\s*('[^']*'))?\s*\)/gi, (_m, d, expr, sep) => `string_agg(${d ?? ''}(${expr})::text, ${sep ?? "','"})`);
  // julianday(x) → days since epoch (only differences are used)
  s = s.replace(/julianday\(([^()]+)\)/gi, (_m, x) => `(EXTRACT(EPOCH FROM (${x})::timestamp)/86400.0)`);
  // SQLite LIKE is case-insensitive
  s = s.replace(/\bNOT\s+LIKE\b/gi, 'NOT ILIKE').replace(/(?<!NOT\s)\bLIKE\b/gi, 'ILIKE');
  // ? → $1, $2 … (skipping ? inside string literals)
  let n = 0, out = '', q = false;
  for (const ch of s) { if (ch === "'") q = !q; out += ch === '?' && !q ? `$${++n}` : ch; }
  s = out;
  // events.id is a serial: hand back the new id like D1's meta.last_row_id
  if (/^\s*INSERT\s+INTO\s+events\s*\(\s*at\b/i.test(s) && !/RETURNING/i.test(s)) s += ' RETURNING id';
  cache.set(sqlite, s);
  return s;
}

type Q = { text: string; values: unknown[] };
class Stmt {
  constructor(private db: PgD1, private sql: string, private values: unknown[] = []) {}
  bind(...v: unknown[]) { return new Stmt(this.db, this.sql, v.map(x => x === undefined ? null : typeof x === 'boolean' ? (x ? 1 : 0) : x)); }
  q(): Q { return { text: translate(this.sql), values: this.values }; }
  async all<T = any>() { const r = await this.db.query(this.q()); return { results: r.rows as T[], success: true, meta: { changes: r.rowCount ?? 0 } }; }
  async first<T = any>(col?: string): Promise<T | null> { const r = await this.db.query(this.q()); const row = r.rows[0] ?? null; return (col && row ? row[col] : row) as T | null; }
  async run() { const r = await this.db.query(this.q()); return { success: true, results: r.rows, meta: { changes: r.rowCount ?? 0, last_row_id: r.rows[0]?.id ?? 0 } }; }
  async raw() { const r = await this.db.query({ ...this.q(), rowMode: 'array' } as any); return r.rows; }
}

/** True for errors that mean the connection itself is gone, so the client must not go back into the pool. */
export const isConnectionError = (e: unknown) => /Connection terminated|terminating connection|ECONNRESET|EPIPE|server closed the connection|Client has encountered a connection error/i.test(String((e as Error)?.message ?? e));

/** A database error the app can classify: 503 when the connection went away (try again), 500 otherwise. The SQL
 *  stays in the message for the server log; route error handlers show people a plain sentence instead. */
export function dbError(e: any, sql?: string) {
  const out: any = new Error(`${e?.message ?? e}${sql ? ` [${sql.slice(0, 160)}]` : ''}`);
  out.db = true; out.code = e?.code; out.constraint = e?.constraint; out.status = isConnectionError(e) ? 503 : 500;
  return out;
}

/** Schema names for companies created by sign-up approval: co_ + lowercase letters, digits, underscores. */
export const SCHEMA_RE = /^co_[a-z0-9_]{4,40}$/;

/** TLS for a database on another machine, checked against its certificate. Off on this machine, on a private container
 *  network (a name with no dot, such as "db"), and when the address says sslmode=disable. */
export function sslFor(url: string): false | { rejectUnauthorized: true } {
  let host = '', mode = '';
  try { const u = new URL(url); host = u.hostname; mode = u.searchParams.get('sslmode') ?? ''; } catch { /* a socket path */ }
  return mode === 'disable' || !host.includes('.') || host === '127.0.0.1' ? false : { rejectUnauthorized: true };
}

export class PgD1 {
  pool: pg.Pool;
  /** `schema`: a company that lives in its own schema of the main database (search_path pinned to it, nothing else). */
  constructor(url: string, opts: { schema?: string; max?: number } = {}) {
    if (opts.schema && !SCHEMA_RE.test(opts.schema)) throw new Error(`Not a company schema: ${opts.schema}`);
    this.pool = new pg.Pool({
      connectionString: url, max: opts.max ?? 10, idleTimeoutMillis: 30_000,
      ssl: sslFor(url),
      ...(opts.schema ? { options: `-c search_path=${opts.schema}` } : {}),
    });
    // An idle client whose connection dies (server restart, maintenance, a terminated backend) emits 'error' on the
    // pool. Without a listener Node treats it as uncaught and the whole process exits (audit 2026-12-11, section 13).
    // The pool already drops that client; log it and keep serving.
    this.pool.on('error', e => console.error(`database connection lost (idle${opts.schema ? ', ' + opts.schema : ''}): ${e.message}`));
  }
  async query(q: Q | (Q & { rowMode: string })) {
    try { return await this.pool.query(q as any); }
    catch (e: any) { throw dbError(e, q.text); }
  }
  prepare(sql: string) { return new Stmt(this, sql); }
  /** All statements in one transaction, like D1's batch. */
  async batch(stmts: Stmt[]) {
    const c = await this.pool.connect();
    // A checked-out client has no pool listener: a dropped connection would emit an unhandled 'error' and end the
    // process. The query in flight rejects on its own, so this only logs, and the client is thrown away below.
    let broken: Error | undefined;
    const onError = (e: Error) => { broken = e; console.error(`database connection lost (in a transaction): ${e.message}`); };
    c.on('error', onError);
    try {
      await c.query('BEGIN');
      const out = [];
      let eventsWithId = false;
      for (const s of stmts) {
        const q = s.q();
        if (/^\s*INSERT\s+INTO\s+events\s*\(\s*id\b/i.test(q.text)) eventsWithId = true;
        const r = await c.query(q as any);
        out.push({ success: true, results: r.rows, meta: { changes: r.rowCount ?? 0, last_row_id: r.rows[0]?.id ?? 0 } });
      }
      // Bulk event inserts choose their own ids: keep the serial ahead of them.
      if (eventsWithId) await c.query(`SELECT setval(pg_get_serial_sequence('events','id'), (SELECT COALESCE(MAX(id),1) FROM events))`);
      await c.query('COMMIT');
      return out;
    } catch (e: any) { broken ??= e; await c.query('ROLLBACK').catch(() => {}); throw dbError(e); }
    finally { c.off('error', onError); c.release(broken && isConnectionError(broken) ? broken : undefined); }
  }
  /** Run `fn` inside one transaction on one connection; commits when it returns, rolls back when it throws. */
  async tx<T>(fn: (q: (sql: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount: number }>) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    let broken: Error | undefined;
    const onError = (e: Error) => { broken = e; console.error(`database connection lost (in a transaction): ${e.message}`); };
    c.on('error', onError);
    try {
      await c.query('BEGIN');
      const out = await fn(async (sql, values = []) => { const r = await c.query(translate(sql), values.map(x => x === undefined ? null : typeof x === 'boolean' ? (x ? 1 : 0) : x)); return { rows: r.rows, rowCount: r.rowCount ?? 0 }; });
      await c.query('COMMIT');
      return out;
    } catch (e: any) { broken ??= e; await c.query('ROLLBACK').catch(() => {}); throw e?.status && !e?.severity ? e : dbError(e); }
    finally { c.off('error', onError); c.release(broken && isConnectionError(broken) ? broken : undefined); }
  }
  async exec(sql: string) { await this.pool.query(sql); }
}

/** The facility-explorer database stays on Cloudflare; until a read token is set up the agent works without it. */
export const emptyDb = { prepare: () => { const s: any = { bind: () => s, all: async () => ({ results: [] }), first: async () => null, run: async () => ({ meta: {} }) }; return s; }, batch: async () => [] };
