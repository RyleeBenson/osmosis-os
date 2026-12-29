// First-class /mcp plugin tools, batch/auto-approve engine, file upload/download tickets, outside-tool proxy,
// $0 deterministic spec tools, credit-gated builder triggers, and MCP Apps ui:// resources (Rylee, 2026-12-29).
// Leaves /mcp/v1 (directory-tools.ts) completely untouched.
import type { Hono, Context } from 'hono';
import type { McpServer, jsonSchemaValidator } from '@modelcontextprotocol/server';
import { fromJsonSchema } from '@modelcontextprotocol/server';
import type { Env, User } from './env';
import { sha256 } from './auth';
import { INTERNAL_HEADER, INTERNAL_TOKEN } from './internal';
import { companyDb } from './db/companies';
import { putFile } from './files';
import { keepStream, takeUpload, typeOf, FILE_MAX, sizeWords } from './ops/uploads';
import { roomForFile } from './ops/free';
import { openFiles, forAsk } from './ops/askread';
import { restoreVersion, keepVersion } from './ops/versions';
import { brief } from './ops/agent-changes';
import { askLinks, outsideHow, outsideLook, outsidePrepare, takes } from './ops/outside';
import { logEvent } from './ops/timeline';
import { PRODUCT } from './brand.ts';
import { isLowRiskChange, isGoogleOrYouTubeLink, type McpCaps } from './mcp-caps';
import { MCP_APP_MIME, UI_RESOURCES, UI_URIS } from './mcp-ui';
import { plainCheck } from './ops/own-ai-input';
import type { Grant } from './ops/own-ai';
import { hasRoom } from './limits';

type C = Context<{ Bindings: Env; Variables: any }>;
type AskFn = (path: string, init?: { body: unknown }) => Promise<any>;
type NoteFn = (
  tool: string,
  title: string,
  args: unknown,
  kind: 'look' | 'change' | 'direct' | 'upload' | 'outside' | 'build',
  change?: string,
  error?: string,
  needs?: string,
  extra?: { batch_id?: string; link_id?: string; auto?: string; undo_ref?: string },
) => Promise<void>;

const HOUR = 3600_000;
const TICKET_MS = 15 * 60_000;
const DOWNLOAD_MS = 10 * 60_000;
const INLINE_MAX = 1_200_000; // ~1.2 MB base64 (~900 KB raw file)
const PROGRAM = /\.(exe|msi|msix|bat|cmd|com|scr|pif|cpl|vbs?|vbe|jse?|mjs|wsf|wsh|hta|ps1|psm1|jar|app|dmg|pkg|deb|rpm|apk|ipa|sh|command|reg|lnk|iso|img|html?|xhtml)$/i;
/** Friendly MIME type shown on upload ticket metadata (browser serving stays restricted by uploads.ts + nosniff). */
const TICKET_MIME: Record<string, string> = {
  csv: 'text/csv', txt: 'text/plain', md: 'text/markdown', json: 'application/json', xml: 'application/xml',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip', svg: 'image/svg+xml',
};
const ticketMime = (name: string) => {
  const m = typeOf(name);
  if (m !== 'application/octet-stream') return m;
  const e = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  return TICKET_MIME[e] ?? m;
};
const nowIso = () => new Date().toISOString();
const secret = () => {
  let s = '';
  for (const b of crypto.getRandomValues(new Uint8Array(32))) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const home = (env: Env) => env.APP_URL.replace(/\/$/, '');

const FALLBACK_HMAC = secret();
async function hmacKey(env: Env) {
  const raw = env.MAIL_TOKEN_KEY || env.VAPID_PRIVATE_JWK || FALLBACK_HMAC;
  return crypto.subtle.importKey('raw', new TextEncoder().encode(`mcp-inline:${raw}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
function b64u(buf: ArrayBuffer | Uint8Array) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function signInlineToken(env: Env, p: { c: string; u: string; g: string; b?: string; ch?: string; exp: number }): Promise<string> {
  const body = b64u(new TextEncoder().encode(JSON.stringify(p)));
  const sig = b64u(await crypto.subtle.sign('HMAC', await hmacKey(env), new TextEncoder().encode(body)));
  return `${body}.${sig}`;
}
export async function verifyInlineToken(env: Env, token: string): Promise<{ c: string; u: string; g: string; b?: string; ch?: string; exp: number } | null> {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = b64u(await crypto.subtle.sign('HMAC', await hmacKey(env), new TextEncoder().encode(body)));
  if (sig.length !== expected.length) return null;
  let diff = 0; for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  try {
    const pad = body.replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(pad + '==='.slice((pad.length + 3) % 4));
    const p = JSON.parse(json);
    if (!p || typeof p.exp !== 'number' || p.exp < Date.now()) return null;
    return p;
  } catch { return null; }
}

/** Loose validator for tools accepting flexible nested objects (ViewSpec, CalcSpec, PageDef, records, arrays). */
const openCheck = (): jsonSchemaValidator => ({ getValidator: () => (input: unknown) => ({ valid: true as const, data: (input ?? {}) as any, errorMessage: undefined }) });

const textOut = (data: unknown, bad = false, structured?: Record<string, unknown>) => ({
  content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data) }],
  ...(structured ? { structuredContent: structured } : {}),
  ...(bad ? { isError: true } : {}),
});

/** Cleanly execute one prepared change (through the real /api/ask/change/:id route with the user's own session). */
async function executePreparedChange(app: Hono<any>, env: Env, executionCtx: any, headers: Record<string, string>, changeId: string, approve: boolean) {
  const r = await app.request(`/api/ask/change/${encodeURIComponent(changeId)}`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ go: approve }),
  }, env, executionCtx);
  const d = await r.json().catch(() => ({})) as any;
  if (!r.ok) throw new Error(d.error ?? `Could not confirm (${r.status}).`);
  return d;
}

/** Build a reversible undo snapshot reference for a newly applied change (auto-approved or inline-approved). */
async function buildUndoRef(db: D1Database | null | undefined, beforeAt: string, method: unknown, path: unknown, resId: unknown): Promise<string> {
  if (!db || !resId) return '';
  const id = String(resId);
  const vRow = await db.prepare('SELECT id FROM record_versions WHERE row_id=? AND at>=? ORDER BY at DESC LIMIT 1').bind(id, beforeAt).first<any>().catch(() => null);
  if (vRow?.id) return JSON.stringify({ kind: 'version', id: vRow.id });
  if (String(method || '') !== 'POST') return '';
  const p = String(path || ''), rid = encodeURIComponent(id);
  const delPath = /^\/api\/ops\/custom\/categories\/[^/]+\/records$/.test(p) ? `/api/ops/custom/records/${rid}`
    : p === '/api/ops/files/folders' ? `/api/ops/files/folders/${rid}`
    : /^\/api\/ops\/comments\/[^/]+\/[^/]+$/.test(p) ? `/api/ops/comments/${rid}`
    : p === '/api/ops/prices' ? `/api/ops/prices/${rid}`
    : p === '/api/ops/customers' ? `/api/ops/customers/${rid}`
    : p === '/api/ops/sites' ? `/api/ops/sites/${rid}`
    : p === '/api/ops/units' ? `/api/ops/units/${rid}`
    : p === '/api/ops/people' ? `/api/ops/people/${rid}`
    : p === '/api/ops/tasks' ? `/api/ops/tasks/${rid}` : '';
  return delPath ? JSON.stringify({ kind: 'delete', path: delPath }) : '';
}

/** Register MCP Apps ui:// HTML resources on the /mcp server. */
export function registerUiResources(s: McpServer) {
  for (const r of UI_RESOURCES) {
    s.registerResource(
      r.name,
      r.uri,
      { title: r.title, description: r.description, mimeType: MCP_APP_MIME },
      async () => ({ contents: [{ uri: r.uri, mimeType: MCP_APP_MIME, text: r.html }] }),
    );
  }
}

export interface ExtraCtx {
  app: Hono<any>;
  c: C;
  g: Grant;
  st: { role: string; company: string; binding: string; who: string };
  headers: Record<string, string>;
  ask: AskFn;
  note: NoteFn;
  today: string;
  caps: McpCaps;
  areas: string[];
}

/** Register all Phase 0-3 first-class tools on /mcp. */
export function registerExtraMcpTools(s: McpServer, ctx: ExtraCtx) {
  const { app, c, g, st, headers, ask, note, today, caps } = ctx;
  const env = c.env, at = home(env);

  const reqJson = async (method: string, path: string, body?: unknown) => {
    const r = await app.request(path, {
      method,
      headers: { ...headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), [INTERNAL_HEADER]: INTERNAL_TOKEN },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }, env, c.executionCtx);
    const d = await r.json().catch(() => ({})) as any;
    if (!r.ok) throw new Error(d.error ?? `${PRODUCT} answered ${r.status}.`);
    return d;
  };

  // ---------------- App-only inline approval tool (hidden from the LLM) ----------------
  s.registerTool(
    'osmosis_apply_decision',
    {
      title: 'Apply human approval decision',
      description: 'Internal UI callback triggered only when a person presses Approve or Not now inside an OSMOSIS inline approval card.',
      inputSchema: fromJsonSchema({
        type: 'object',
        properties: {
          token: { type: 'string' },
          batch_id: { type: 'string' },
          change_id: { type: 'string' },
          approve: { type: 'boolean' },
        },
        required: ['token', 'approve'],
      }, openCheck()),
      annotations: { title: 'Apply human approval', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { visibility: ['app'] } },
    } as any,
    async (a: any) => {
      try {
        const p = await verifyInlineToken(env, String(a?.token ?? ''));
        if (!p || p.c !== g.company_id || p.u !== g.user_id || p.g !== g.id) {
          throw new Error('This approval card expired or belongs to another session. Open the link in OSMOSIS instead.');
        }
        const approve = a?.approve === true;
        const db = companyDb(env, st.binding);
        if (!db) throw new Error('Workspace database unavailable.');
        let rows: { id: string; title?: string; method?: string; path?: string }[] = [];
        if (p.b) {
          rows = (await db.prepare("SELECT id, title, method, path FROM agent_changes WHERE batch_id=? AND user_id=? AND status='waiting' ORDER BY created_at").bind(p.b, g.user_id).all<any>()).results.map(x => ({ id: String(x.id), title: String(x.title || ''), method: String(x.method || ''), path: String(x.path || '') }));
        } else if (p.ch) {
          const one = await db.prepare('SELECT id, title, method, path FROM agent_changes WHERE id=? AND user_id=?').bind(p.ch, g.user_id).first<any>().catch(() => null);
          rows = [{ id: p.ch, title: String(one?.title || ''), method: String(one?.method || ''), path: String(one?.path || '') }];
        }
        if (!rows.length) return textOut({ saved: false, status: 'done', result_note: 'Already answered.' }, false, { saved: false, status: 'done', result_note: 'Already answered.' });
        const done: any[] = [], errs: string[] = [];
        for (const ch of rows) {
          try {
            const beforeAt = nowIso();
            const res = await executePreparedChange(app, env, c.executionCtx, headers, ch.id, approve);
            const undoRef = approve ? await buildUndoRef(db, beforeAt, ch.method, ch.path, res.id) : '';
            done.push({ id: ch.id, ok: true, opens: res.opens || '', undo: !!undoRef });
            if (approve && undoRef && p.b) {
              await note('osmosis_apply_decision', ch.title || `Inline approved ${ch.id}`, { batch_id: p.b, change_id: ch.id }, 'change', ch.id, '', '', { batch_id: p.b, undo_ref: undoRef });
            }
          } catch (e: any) { errs.push(e.message); }
        }
        if (!approve || !p.b || !done.some(x => x.undo) || errs.length) {
          await note('osmosis_apply_decision', approve ? `Inline approved ${done.length} item(s)` : `Inline declined ${done.length} item(s)`, { batch_id: p.b || '', change_id: p.ch || '', errs }, 'change', p.ch || '', errs.join('; '), '', { batch_id: p.b || '' });
        }
        const payload = {
          saved: approve && done.length > 0 && errs.length === 0,
          status: approve ? (errs.length ? 'partial' : 'done') : 'dropped',
          applied: done.length,
          errors: errs,
          result_note: errs.length ? errs.join(' ') : (approve ? `${done.length} saved.` : 'Nothing changed.'),
        };
        return textOut(payload, errs.length > 0 && done.length === 0, payload);
      } catch (e: any) {
        return textOut(`Not applied: ${e.message}`, true);
      }
    },
  );

  // ---------------- Phase 0: Capabilities, Pagination, Exact Math, File Read, Schemas, Built Apps ----------------
  s.registerTool(
    'get_plugin_capabilities',
    {
      title: 'Plugin capabilities',
      description: 'What this connection can do right now (low-risk auto-approve, files, connected tools, $0 direct specs, AI drafting, custom app builder) and why anything is off.',
      inputSchema: fromJsonSchema({ type: 'object', properties: {} }, plainCheck()),
      annotations: { title: 'Plugin capabilities', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => textOut({
      company: st.company,
      signed_in_as: st.who,
      role: st.role,
      today,
      capabilities: caps,
      google_youtube_note: caps.googleOutside
        ? 'Google Drive/Sheets/Calendar and YouTube are enabled on /mcp.'
        : 'Google Drive/Sheets/Calendar and YouTube stay off on /mcp until Google OAuth verification completes (set OWN_AI_GOOGLE_TOOLS=on with your own approved app). Other connected tools work normally.',
    }),
  );

  s.registerTool(
    'query_company_list',
    {
      title: 'Browse company list (paged)',
      description: 'Page through any custom list (such as Project Hub or Marketing Hub) with exact total counts, filters, sorting, offset, and limit (up to 200 rows per page). Use this instead of own_categories for large lists.',
      inputSchema: fromJsonSchema({
        type: 'object',
        properties: {
          list: { type: 'string', description: 'List name or slug.' },
          q: { type: 'string', description: 'Optional search words.' },
          where: { type: 'array', items: { type: 'object' }, description: 'Optional filters: [{field, is|not|has|blank|min|max|from|to|within}].' },
          sort: { type: 'string', description: 'Optional field name to sort by.' },
          desc: { type: 'boolean', description: 'true for highest/latest/Z first.' },
          offset: { type: 'integer', minimum: 0, maximum: 100000, description: 'Row offset (0-based).' },
          limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Rows per page (default 50, max 200).' },
        },
        required: ['list'],
      }, openCheck()),
      annotations: { title: 'Browse company list', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: UI_URIS.table, visibility: ['model', 'app'] } },
    } as any,
    async (a: any) => {
      try {
        const list = String(a?.list ?? '').trim();
        const offset = Math.max(0, Math.floor(Number(a?.offset) || 0));
        const limit = Math.max(1, Math.min(200, Math.floor(Number(a?.limit) || 50)));
        const qs = new URLSearchParams({
          category: list,
          offset: String(offset),
          limit: String(limit),
          ...(a?.q ? { q: String(a.q) } : {}),
          ...(a?.where?.length || a?.sort ? { pick: JSON.stringify({ where: a.where, sort: a.sort, desc: a.desc === true }) } : {}),
        });
        const d = await ask(`/api/ops/custom/search?${qs}`);
        const cat = d.categories?.[0];
        const out = {
          list: cat?.name ?? list,
          slug: cat?.slug ?? '',
          fields: cat?.fields ?? [],
          q: a?.q ?? '',
          offset: d.offset ?? offset,
          limit: d.limit ?? limit,
          total: d.total ?? d.found ?? (d.results?.length ?? 0),
          has_more: !!d.has_more,
          next_offset: d.next_offset ?? null,
          records: d.results ?? [],
          open_in_osmosis: cat?.slug ? `${at}/custom/${encodeURIComponent(cat.slug)}` : `${at}/custom`,
        };
        await note('query_company_list', `Paged ${out.list}`, a, 'look');
        return textOut(out, false, out);
      } catch (e: any) {
        await note('query_company_list', 'Browse company list', a, 'look', '', e.message);
        return textOut(`Not available: ${e.message}`, true);
      }
    },
  );

  s.registerTool(
    'work_out',
    {
      title: 'Exact totals and math',
      description: 'Run exact server-side totals, counts, averages, min/max, median, and group-by over every row of a custom list (never count rows by eye). Supports where filters and calculated expressions.',
      inputSchema: fromJsonSchema({
        type: 'object',
        properties: {
          list: { type: 'string', description: 'List name or slug.' },
          where: { type: 'array', items: { type: 'object' }, description: 'Optional filter conditions.' },
          sums: { type: 'array', items: { type: 'object' }, description: 'List of calculations: [{op: sum|average|count|smallest|largest|middle, of, label?}]. "of" is the column name or math expression, e.g. "[Sold price] - [Cost]".' },
          by: { type: 'string', description: 'Optional field name to group by.' },
          sort: { type: 'string', description: 'Optional field to sort grouped/listed rows.' },
          desc: { type: 'boolean', description: 'true for highest first.' },
          rows: { type: 'boolean', description: 'true to include matching rows.' },
        },
        required: ['list'],
      }, openCheck()),
      annotations: { title: 'Exact totals and math', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (a: any) => {
      try {
        const d = await ask(`/api/ops/custom/work-out?${new URLSearchParams({ ask: JSON.stringify(a ?? {}) })}`);
        await note('work_out', `Worked out ${a?.list ?? 'list'}`, a, 'look');
        return textOut({ ...d, open_in_osmosis: d.link ? `${at}${d.link}` : undefined });
      } catch (e: any) {
        await note('work_out', 'Exact totals', a, 'look', '', e.message);
        return textOut(`Not available: ${e.message}`, true);
      }
    },
  );

  if (caps.files) {
    s.registerTool(
      'read_files',
      {
        title: 'Read workspace files',
        description: 'Open and read actual contents of files stored in Files: Excel/CSV spreadsheets, Word docs, PDFs, saved emails, notes, and images. Password/key files always stay shut.',
        inputSchema: fromJsonSchema({
          type: 'object',
          properties: {
            files: { type: 'array', items: { type: 'string' }, description: 'Exact or partial file names from company_files.' },
            in: { type: 'string', description: 'Optional folder or place name to read all readable files inside.' },
            sheet: { type: 'string', description: 'Optional spreadsheet tab name.' },
            from_row: { type: 'integer', minimum: 1, description: 'Continue reading a long spreadsheet from this row.' },
          },
        }, openCheck()),
        annotations: { title: 'Read workspace files', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async (a: any) => {
        try {
          const findFiles = (q: string) => ask(`/api/ops/files?q=${encodeURIComponent(q)}`);
          const getFileRes = async (path: string) => app.request(path, { headers }, env, c.executionCtx);
          const got = await openFiles(findFiles, getFileRes, a ?? {});
          if (!got.opened.length) throw new Error(`No matching files found (${got.missing.join(', ')}).`);
          const formatted = forAsk(got, a ?? {});
          await note('read_files', `Read ${got.opened.length} file(s)`, a, 'look');
          const content: any[] = [{ type: 'text', text: JSON.stringify(formatted) }];
          for (const o of got.opened) {
            if (o.media && o.media.type !== 'application/pdf') {
              content.push({ type: 'image', data: o.media.data, mimeType: o.media.type });
            }
          }
          return { content };
        } catch (e: any) {
          await note('read_files', 'Read files', a, 'look', '', e.message);
          return textOut(`Not available: ${e.message}`, true);
        }
      },
    );
  }

  s.registerTool(
    'look_over',
    {
      title: 'Cross-check custom lists',
      description: 'Compare custom lists against each other and records to spot mismatches, duplicates, items sold elsewhere, missing details, and price differences.',
      inputSchema: fromJsonSchema({
        type: 'object',
        properties: { list: { type: 'string', description: 'Optional single list name to check.' } },
      }, openCheck()),
      annotations: { title: 'Cross-check custom lists', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (a: any) => {
      try {
        const d = await ask(`/api/ops/builder/look-over${a?.list ? `?list=${encodeURIComponent(String(a.list))}` : ''}`);
        await note('look_over', 'Cross-check lists', a, 'look');
        return textOut(d);
      } catch (e: any) {
        return textOut(`Not available: ${e.message}`, true);
      }
    },
  );

  s.registerTool(
    'get_workspace_schemas',
    {
      title: 'Workspace schemas & metadata',
      description: 'Returns exact field keys, types, and options for every custom list, unit types, vault folders, price book items, built apps, and calculators so edits and direct specs match cleanly.',
      inputSchema: fromJsonSchema({ type: 'object', properties: {} }, plainCheck()),
      annotations: { title: 'Workspace schemas', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const [nav, vault, apps, calcs, prices, meta] = await Promise.all([
          ask('/api/ops/custom/nav?fields=1').catch(() => ({ categories: [] })),
          ask('/api/ops/files/folders/mine').catch(() => ({ folders: [] })),
          ask('/api/ops/builder').catch(() => ({ tools: [] })),
          ask('/api/ops/calculators').catch(() => ({ calculators: [] })),
          ask('/api/ops/prices').catch(() => ({ items: [] })),
          ask('/api/ops/meta').catch(() => ({})),
        ]);
        await note('get_workspace_schemas', 'Workspace schemas', {}, 'look');
        return textOut({
          custom_lists: nav.categories ?? [],
          vault_folders: vault.folders ?? [],
          unit_types: meta.types ?? [],
          built_apps: apps.tools ?? [],
          calculators: (calcs.calculators ?? []).map((x: any) => ({ id: x.id, title: x.title })),
          price_book_count: (prices.items ?? []).length,
        });
      } catch (e: any) {
        return textOut(`Not available: ${e.message}`, true);
      }
    },
  );

  // Detail getters
  const getters: Array<[string, string, string, string, (a: any) => string]> = [
    ['get_job', 'One job', 'Full details for one job by id or job number.', 'job_id', a => `/api/ops/jobs/${encodeURIComponent(String(a.job_id))}`],
    ['get_quote', 'One quote', 'Full details, lines, options, and view history for one quote by id.', 'quote_id', a => `/api/ops/quotes/${encodeURIComponent(String(a.quote_id))}`],
    ['get_invoice', 'One invoice', 'Full invoice details and line items by id.', 'invoice_id', a => `/api/ops/invoices/${encodeURIComponent(String(a.invoice_id))}`],
    ['get_work_order', 'One work order', 'Full work order details and status by id.', 'ticket_id', a => `/api/ops/tickets/${encodeURIComponent(String(a.ticket_id))}`],
    ['get_page', 'One outside page', 'Full draft and published definition for an outside page by id.', 'page_id', a => `/api/ops/pages/${encodeURIComponent(String(a.page_id))}`],
  ];
  for (const [name, title, desc, arg, pathFn] of getters) {
    s.registerTool(name, {
      title,
      description: desc,
      inputSchema: fromJsonSchema({ type: 'object', properties: { [arg]: { type: 'string', description: `The ${arg}.` } }, required: [arg] }, openCheck()),
      annotations: { title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async (a: any) => {
      try {
        const d = await ask(pathFn(a ?? {}));
        await note(name, title, a, 'look');
        return textOut(d);
      } catch (e: any) {
        return textOut(`Not available: ${e.message}`, true);
      }
    });
  }

  for (const [name, title, desc, path] of [
    ['list_calculators', 'Calculators', 'List all calculators saved in the workspace.', '/api/ops/calculators'],
    ['list_ad_drafts', 'Ad drafts', 'List ad drafts, approved claims, and supported ad platforms.', '/api/ops/ads'],
    ['list_custom_apps', 'Custom apps & websites', 'List custom apps, dashboards, websites, and recent builds.', '/api/ops/builder'],
    ['list_vault_folders', 'Company folders', 'List company folders in Files that this person can see.', '/api/ops/files/folders/mine'],
  ] as const) {
    s.registerTool(name, {
      title,
      description: desc,
      inputSchema: fromJsonSchema({ type: 'object', properties: {} }, plainCheck()),
      annotations: { title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async () => {
      try {
        const d = await ask(path);
        await note(name, title, {}, 'look');
        return textOut(d);
      } catch (e: any) {
        return textOut(`Not available: ${e.message}`, true);
      }
    });
  }

  s.registerTool('get_build_status', {
    title: 'Custom app build status',
    description: 'Check the live status, plan, and log of a custom app or website build.',
    inputSchema: fromJsonSchema({ type: 'object', properties: { build_id: { type: 'string' } }, required: ['build_id'] }, openCheck()),
    annotations: { title: 'Custom app build status', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (a: any) => {
    try { return textOut(await ask(`/api/ops/builder/builds/${encodeURIComponent(String(a.build_id))}`)); }
    catch (e: any) { return textOut(`Not available: ${e.message}`, true); }
  });

  s.registerTool('query_custom_app_records', {
    title: 'Read custom app records',
    description: 'Read records saved inside one of the company’s built custom apps.',
    inputSchema: fromJsonSchema({
      type: 'object',
      properties: {
        tool_id: { type: 'string', description: 'Built app id from list_custom_apps.' },
        drawer: { type: 'string', description: 'Optional drawer name inside the app.' },
      },
      required: ['tool_id'],
    }, openCheck()),
    annotations: { title: 'Read custom app records', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (a: any) => {
    try {
      const d = await ask(`/api/ops/builder/tools/${encodeURIComponent(String(a.tool_id))}/records${a.drawer ? `?drawer=${encodeURIComponent(String(a.drawer))}` : ''}`);
      await note('query_custom_app_records', `App records ${a.tool_id}`, a, 'look');
      return textOut(d);
    } catch (e: any) { return textOut(`Not available: ${e.message}`, true); }
  });

  if (caps.level !== 'look') {
    s.registerTool('save_custom_app_records', {
      title: 'Save custom app record',
      description: 'Add or update a record inside one of the company’s built custom apps. Runs straight away when low-risk auto-approve is on, otherwise returns an approval card.',
      inputSchema: fromJsonSchema({
        type: 'object',
        properties: {
          tool_id: { type: 'string' },
          drawer: { type: 'string' },
          id: { type: 'string', description: 'Existing record id to update; omit to create.' },
          data: { type: 'object', description: 'Record JSON fields.' },
        },
        required: ['tool_id', 'data'],
      }, openCheck()),
      annotations: { title: 'Save custom app record', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async (a: any) => {
      try {
        const d = await reqJson('POST', `/api/ops/builder/tools/${encodeURIComponent(String(a.tool_id))}/records`, {
          ...(a.drawer ? { drawer: a.drawer } : {}),
          ...(a.id ? { id: a.id } : {}),
          data: a.data,
        });
        await note('save_custom_app_records', `Saved record in app ${a.tool_id}`, a, 'direct', '', '', '', { auto: 'direct' });
        return textOut({ saved: true, row: d.row });
      } catch (e: any) { return textOut(`Not saved: ${e.message}`, true); }
    });
  }

  // ---------------- Phase 1: File Uploads & Signed Downloads ----------------
  if (caps.files) {
    s.registerTool('get_file_download_link', {
      title: 'Temporary file download link',
      description: 'Create a short-lived (10-minute) download link for a file in Files that this person can open. Never exposes storage credentials.',
      inputSchema: fromJsonSchema({
        type: 'object',
        properties: { file_id: { type: 'string', description: 'File id or open path from company_files.' } },
        required: ['file_id'],
      }, openCheck()),
      annotations: { title: 'File download link', readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async (a: any) => {
      try {
        const want = String(a?.file_id ?? '').trim();
        const found = await ask(`/api/ops/files?q=${encodeURIComponent(want)}`);
        const all = [...(found.files ?? []), ...(found.recent ?? [])];
        const hit = all.find((f: any) => f.id === want || f.open === want) ?? all.find((f: any) => String(f.name).toLowerCase() === want.toLowerCase());
        if (!hit) throw new Error('That file was not found or you do not have access to it.');
        const token = secret(), id = `dl-${crypto.randomUUID()}`;
        await env.DB.prepare('INSERT INTO own_ai_downloads (id,token_hash,company_id,user_id,grant_id,open_path,name,mime,expires_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .bind(id, await sha256(token), g.company_id, g.user_id, g.id, String(hit.open), String(hit.name), typeOf(String(hit.name)), Date.now() + DOWNLOAD_MS, nowIso()).run();
        await note('get_file_download_link', `Download link for ${hit.name}`, { file_id: want }, 'look');
        return textOut({ name: hit.name, download_url: `${at}/api/mcp-file/${token}`, expires_in_seconds: DOWNLOAD_MS / 1000 });
      } catch (e: any) { return textOut(`Not available: ${e.message}`, true); }
    });

    if (caps.level !== 'look') {
      s.registerTool('prepare_file_upload', {
        title: 'Prepare file upload',
        description: 'Creates a single-use upload ticket (up to 500 MB) and returns both a PUT upload URL (for CLI/desktop/scripts) and a browser dropzone URL (for web chat). Optionally attaches straight to a folder or record once uploaded.',
        inputSchema: fromJsonSchema({
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Filename including extension.' },
            size: { type: 'integer', minimum: 1, maximum: FILE_MAX, description: 'Expected size in bytes.' },
            folder_id: { type: 'string', description: 'Optional company folder id in Files.' },
            attach_owner: { type: 'string', enum: ['job', 'ticket', 'customer', 'invoice', 'quote', 'rental', 'safety', 'asset', 'item', 'record'], description: 'Optional record type to attach to.' },
            attach_id: { type: 'string', description: 'Optional record id to attach to.' },
            note: { type: 'string' },
          },
          required: ['name', 'size'],
        }, openCheck()),
        annotations: { title: 'Prepare file upload', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        _meta: { ui: { resourceUri: UI_URIS.upload, visibility: ['model', 'app'] } },
      } as any, async (a: any) => {
        try {
          if (!await hasRoom(env, `upload:${g.user_id}`, 300, HOUR)) throw new Error('Too many uploads in the last hour.');
          const name = String(a.name ?? '').replace(/[\u0000-\u001f<>"\\/]/g, ' ').trim().slice(-200) || 'file';
          const size = Math.floor(Number(a.size) || 0);
          if (PROGRAM.test(name)) throw new Error(`${name} is an executable or web page and cannot be uploaded.`);
          if (size < 1 || size > FILE_MAX) throw new Error(`Size must be between 1 byte and ${sizeWords(FILE_MAX)}.`);
          const db = companyDb(env, st.binding);
          if (!db) throw new Error('Workspace database unavailable.');
          await roomForFile(env, db, g.company_id, size);
          const token = secret(), id = `up-${crypto.randomUUID()}`;
          const target = { folder_id: a.folder_id || '', attach_owner: a.attach_owner || '', attach_id: a.attach_id || '', note: String(a.note ?? '').slice(0, 1000) };
          await env.DB.prepare('INSERT INTO own_ai_uploads (id,token_hash,company_id,user_id,grant_id,name,mime,size,target_json,upload_id,status,expires_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
            .bind(id, await sha256(token), g.company_id, g.user_id, g.id, name, typeOf(name), size, JSON.stringify(target), '', 'waiting', Date.now() + TICKET_MS, nowIso()).run();
          await note('prepare_file_upload', `Upload ticket: ${name}`, { name, size, target }, 'upload');
          const out = {
            upload_id: id,
            name,
            size,
            mime: ticketMime(name),
            upload_url: `${at}/api/mcp-upload/${token}`,
            browser_upload_url: `${at}/upload/${token}`,
            target_label: target.folder_id ? `Folder ${target.folder_id}` : target.attach_owner ? `${target.attach_owner} ${target.attach_id}` : 'Files',
            expires_in_seconds: TICKET_MS / 1000,
          };
          return textOut(out, false, out);
        } catch (e: any) { return textOut(`Not prepared: ${e.message}`, true); }
      });

      s.registerTool('upload_small_file', {
        title: 'Upload small file inline',
        description: 'Upload a small image, PDF, CSV, or text file (under 900 KB raw) directly inside the tool call and file it in a company folder or attach it to a record.',
        inputSchema: fromJsonSchema({
          type: 'object',
          properties: {
            name: { type: 'string' },
            data_url: { type: 'string', description: 'Base64 data URL (data:<mime>;base64,...).' },
            folder_id: { type: 'string' },
            attach_owner: { type: 'string' },
            attach_id: { type: 'string' },
            note: { type: 'string' },
          },
          required: ['name', 'data_url'],
        }, openCheck()),
        annotations: { title: 'Upload small file', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      }, async (a: any) => {
        try {
          const name = String(a.name ?? '').replace(/[\u0000-\u001f<>"\\/]/g, ' ').trim().slice(-200) || 'file';
          if (PROGRAM.test(name)) throw new Error(`${name} is an executable or web page and cannot be uploaded.`);
          const dataUrl = String(a.data_url ?? '');
          if (dataUrl.length > INLINE_MAX) throw new Error('Too big for inline upload. Use prepare_file_upload instead.');
          const db = companyDb(env, st.binding);
          if (!db) throw new Error('Workspace database unavailable.');
          const target = { folder_id: a.folder_id || '', attach_owner: a.attach_owner || '', attach_id: a.attach_id || '', note: String(a.note ?? '').slice(0, 1000) };
          let fileId = '';
          if (target.folder_id) {
            const added = await reqJson('POST', `/api/ops/files/folders/${encodeURIComponent(target.folder_id)}/files`, { files: [{ kind: 'file', data: dataUrl, name }], note: target.note });
            fileId = String(added.ids?.[0] ?? '');
          } else {
            fileId = await putFile(env, db, dataUrl, false, g.company_id, { anyFile: true });
            if (target.attach_owner && target.attach_id) {
              await db.prepare('INSERT INTO attachments (id,owner,owner_id,kind,file_id,name,detail,created_at) VALUES (?,?,?,?,?,?,?,?)')
                .bind(`at-${crypto.randomUUID().slice(0, 12)}`, target.attach_owner, target.attach_id, typeOf(name).startsWith('image/') ? 'photo' : 'file', fileId, name, 'Uploaded via AI', nowIso()).run();
            }
          }
          await note('upload_small_file', `Uploaded ${name}`, { name, target }, 'upload');
          return textOut({ uploaded: true, file_id: fileId, name });
        } catch (e: any) { return textOut(`Not uploaded: ${e.message}`, true); }
      });

      s.registerTool('finalize_file_upload', {
        title: 'Attach uploaded file',
        description: 'Attach a file previously uploaded through prepare_file_upload to a company folder or workspace record.',
        inputSchema: fromJsonSchema({
          type: 'object',
          properties: {
            upload_id: { type: 'string' },
            folder_id: { type: 'string' },
            attach_owner: { type: 'string' },
            attach_id: { type: 'string' },
            note: { type: 'string' },
          },
          required: ['upload_id'],
        }, openCheck()),
        annotations: { title: 'Attach uploaded file', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      }, async (a: any) => {
        try {
          const row = await env.DB.prepare('SELECT * FROM own_ai_uploads WHERE id=? AND company_id=? AND user_id=?').bind(String(a.upload_id), g.company_id, g.user_id).first<any>();
          if (!row) throw new Error('Upload ticket not found.');
          if (row.status !== 'uploaded' || !row.upload_id) throw new Error(`Upload is not finished yet (status: ${row.status}).`);
          const db = companyDb(env, st.binding);
          if (!db) throw new Error('Workspace database unavailable.');
          const t0 = (() => { try { return JSON.parse(row.target_json || '{}'); } catch { return {}; } })();
          const folder = String(a.folder_id || t0.folder_id || '');
          const owner = String(a.attach_owner || t0.attach_owner || '');
          const ownerId = String(a.attach_id || t0.attach_id || '');
          const noteText = String(a.note ?? t0.note ?? '').slice(0, 1000);
          if (folder) {
            await reqJson('POST', `/api/ops/files/folders/${encodeURIComponent(folder)}/files`, { files: [{ kind: 'file', upload: row.upload_id, name: row.name }], note: noteText });
          } else if (owner && ownerId) {
            const fRow = await db.prepare('SELECT id, mime, bytes, data FROM files WHERE id=?').bind(row.upload_id).first<any>();
            const took = String(fRow?.data ?? '').startsWith('data:')
              ? { id: row.upload_id, name: String(row.name), mime: String(fRow.mime), bytes: Number(fRow.bytes) }
              : await takeUpload(db, g.user_id, row.upload_id);
            await db.prepare('INSERT INTO attachments (id,owner,owner_id,kind,file_id,name,detail,created_at) VALUES (?,?,?,?,?,?,?,?)')
              .bind(`at-${crypto.randomUUID().slice(0, 12)}`, owner, ownerId, took.mime.startsWith('image/') ? 'photo' : 'file', took.id, took.name, sizeWords(took.bytes), nowIso()).run();
          } else {
            throw new Error('Specify folder_id or attach_owner + attach_id.');
          }
          await env.DB.prepare("UPDATE own_ai_uploads SET status='attached' WHERE id=?").bind(row.id).run();
          await note('finalize_file_upload', `Attached ${row.name}`, a, 'upload');
          return textOut({ attached: true, name: row.name, folder: folder || undefined, owner: owner || undefined, owner_id: ownerId || undefined });
        } catch (e: any) { return textOut(`Not attached: ${e.message}`, true); }
      });
    }
  }

  // ---------------- Phase 1: Connected Outside Tools Proxy (Google/YouTube gated by OWN_AI_GOOGLE_TOOLS) ----------------
  if (caps.outside) {
    const allowedLinks = async () => (await askLinks(env, g.company_id, st.role, g.user_id)).filter(l => caps.googleOutside || !isGoogleOrYouTubeLink(l));
    const userObj = { id: g.user_id, name: st.who, email: '' } as User;

    s.registerTool('list_connected_tools', {
      title: 'Connected outside tools',
      description: 'List live outside tools linked by this company (such as Cloudflare, GitHub, Linear, Notion) that this person may use, with their read/action parts.',
      inputSchema: fromJsonSchema({ type: 'object', properties: {} }, plainCheck()),
      annotations: { title: 'Connected outside tools', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    }, async () => {
      try {
        const list = await allowedLinks();
        await note('list_connected_tools', `Listed ${list.length} connected tool(s)`, {}, 'outside');
        return textOut({
          tools: list.map(l => ({
            id: l.id,
            name: l.name,
            host: l.host,
            access: l.access,
            auto: !!l.auto,
            parts: l.offers.map(o => ({ name: o.name, title: o.title, mode: o.mode, takes: takes(o) })),
          })),
          google_youtube_enabled: caps.googleOutside,
        });
      } catch (e: any) { return textOut(`Not available: ${e.message}`, true); }
    });

    s.registerTool('describe_connected_tool_parts', {
      title: 'Describe connected tool parts',
      description: 'Get full argument schemas for up to 8 parts of a connected outside tool before calling them.',
      inputSchema: fromJsonSchema({
        type: 'object',
        properties: { tool: { type: 'string' }, parts: { type: 'array', items: { type: 'string' } } },
        required: ['tool', 'parts'],
      }, openCheck()),
      annotations: { title: 'Describe connected tool parts', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    }, async (a: any) => {
      try {
        const list = await allowedLinks();
        const hit = list.find(l => l.id === a.tool || l.name.toLowerCase() === String(a.tool ?? '').toLowerCase());
        if (!hit) throw new Error('That connected tool is not available on this connection.');
        return textOut(await outsideHow(env, g.company_id, st.role, hit.id, a.parts, g.user_id));
      } catch (e: any) { return textOut(`Not available: ${e.message}`, true); }
    });

    s.registerTool('read_connected_tool', {
      title: 'Read connected outside tool',
      description: 'Run a read-only lookup on a connected outside tool right now (no Allow click required).',
      inputSchema: fromJsonSchema({
        type: 'object',
        properties: { tool: { type: 'string' }, part: { type: 'string' }, send: { type: 'object' } },
        required: ['tool', 'part'],
      }, openCheck()),
      annotations: { title: 'Read connected outside tool', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    }, async (a: any) => {
      try {
        const list = await allowedLinks();
        const hit = list.find(l => l.id === a.tool || l.name.toLowerCase() === String(a.tool ?? '').toLowerCase());
        if (!hit) throw new Error('That connected tool is not available on this connection.');
        const res = await outsideLook(env, g.company_id, st.role, userObj, hit.id, a.part, a.send ?? {});
        await note('read_connected_tool', `${hit.name}: ${a.part}`, a.send ?? {}, 'outside', '', '', '', { link_id: hit.id });
        const content: any[] = [{ type: 'text', text: JSON.stringify(res) }];
        if (Array.isArray((res as any).pictures)) {
          for (const pic of (res as any).pictures.slice(0, 4)) content.push({ type: 'image', data: pic.data, mimeType: pic.type });
        }
        return { content };
      } catch (e: any) {
        await note('read_connected_tool', `${a.tool}: ${a.part}`, a.send ?? {}, 'outside', '', e.message);
        return textOut(`Not available: ${e.message}`, true);
      }
    });

    if (caps.level !== 'look') {
      s.registerTool('run_connected_tool_action', {
        title: 'Run or prepare connected tool action',
        description: 'Run a non-destructive action automatically when the tool has auto-approve on, or prepare it for human approval.',
        inputSchema: fromJsonSchema({
          type: 'object',
          properties: { tool: { type: 'string' }, part: { type: 'string' }, send: { type: 'object' }, run: { type: 'string' } },
          required: ['tool', 'part'],
        }, openCheck()),
        annotations: { title: 'Connected tool action', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      }, async (a: any) => {
        try {
          const list = await allowedLinks();
          const hit = list.find(l => l.id === a.tool || l.name.toLowerCase() === String(a.tool ?? '').toLowerCase());
          if (!hit) throw new Error('That connected tool is not available on this connection.');
          if (hit.auto && a.run) {
            const d = await reqJson('POST', '/api/ops/outside/auto', { tool: hit.id, part: a.part, send: a.send ?? {}, run: a.run });
            await note('run_connected_tool_action', `${hit.name}: ${a.part}`, a.send ?? {}, 'outside', d.id || '', d.error || '', '', { link_id: hit.id, auto: d.auto ? 'auto' : '' });
            return textOut(d);
          }
          const d = await outsidePrepare(env, g.company_id, st.role, userObj, hit.id, a.part, a.send ?? {}, false, g.user_id, c);
          await note('run_connected_tool_action', `${hit.name}: ${a.part}`, a.send ?? {}, 'outside', d.id, '', '', { link_id: hit.id });
          return textOut({ ...d, saved: false, open_in_osmosis: `${at}/connections` });
        } catch (e: any) { return textOut(`Not prepared: ${e.message}`, true); }
      });
    }
  }

  // ---------------- Phase 2: Batch Prepare, Opt-in Low-Risk Auto-Approve, Undo ----------------
  if (caps.level !== 'look') {
    s.registerTool('prepare_batch', {
      title: 'Prepare or run batch changes',
      description: `Bundle up to ${caps.batchLimit} workspace changes in one call. Low-risk reversible edits run immediately with undo snapshots when auto-approve is on; everything else opens one combined Approve popup card (and /confirm-batch link fallback).`,
      inputSchema: fromJsonSchema({
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short label for the batch.' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                change: { type: 'string' },
                record: { type: 'string' },
                fields: { type: 'object' },
              },
              required: ['change'],
            },
          },
          auto_apply: { type: 'boolean', description: 'true to run eligible low-risk items straight away when auto-approve is on.' },
        },
        required: ['items'],
      }, openCheck()),
      annotations: { title: 'Batch changes', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: UI_URIS.review, visibility: ['model', 'app'] } },
    } as any, async (a: any) => {
      try {
        const items = Array.isArray(a?.items) ? a.items : [];
        if (!items.length || items.length > caps.batchLimit) throw new Error(`Send between 1 and ${caps.batchLimit} items in one batch.`);
        if (!await hasRoom(env, `ai-change:${g.company_id}:${g.user_id}`, 300, HOUR)) throw new Error('Too many changes prepared this hour.');
        const batchId = `mb-${crypto.randomUUID()}`;
        const db = companyDb(env, st.binding);
        const applied: any[] = [], waiting: any[] = [], errors: string[] = [];
        const wantAuto = caps.autoLowRisk && a?.auto_apply !== false;

        for (const item of items) {
          try {
            const ch = await reqJson('POST', '/api/ops/agents/changes', { team: 'ask', input: item, level: caps.level, batch_id: batchId });
            const lowRisk = isLowRiskChange(String(ch.kind || item.change), ch.body);
            if (wantAuto && lowRisk) {
              const beforeAt = nowIso();
              const res = await executePreparedChange(app, env, c.executionCtx, headers, ch.id, true);
              const undoRef = await buildUndoRef(db, beforeAt, ch.method, ch.path, res.id);
              await note('prepare_batch', ch.title, item, 'direct', ch.id, '', ch.needs || '', { batch_id: batchId, auto: 'low_risk', undo_ref: undoRef });
              applied.push({ id: ch.id, title: ch.title, saved: true, undo: !!undoRef });
            } else {
              await note('prepare_batch', ch.title, item, 'change', ch.id, '', ch.needs || '', { batch_id: batchId });
              waiting.push({ id: ch.id, title: ch.title, lines: brief(ch.lines), needs: ch.needs || '', risk: lowRisk ? 'low' : 'high' });
            }
          } catch (e: any) {
            errors.push(`${String(item?.change ?? 'item')}: ${e.message}`);
          }
        }

        const inlineToken = waiting.length ? await signInlineToken(env, { c: g.company_id, u: g.user_id, g: g.id, b: batchId, exp: Date.now() + TICKET_MS }) : '';
        const risk = waiting.some(x => x.risk === 'high') ? 'high' : 'low';
        const confirmBatch = waiting.length ? `${at}/confirm-batch/${encodeURIComponent(g.company_id)}/${encodeURIComponent(batchId)}` : '';
        const out = {
          batch_id: batchId,
          company: st.company,
          prepared: a?.title || `Batch of ${items.length} change(s)`,
          applied_count: applied.length,
          waiting_count: waiting.length,
          applied,
          items: waiting,
          errors,
          risk,
          saved: waiting.length === 0 && applied.length > 0 && errors.length === 0,
          confirm_batch: confirmBatch,
          inline_allowed: waiting.length > 0,
        };
        return textOut(out, errors.length > 0 && applied.length === 0 && waiting.length === 0, { ...out, inline_token: inlineToken });
      } catch (e: any) { return textOut(`Batch failed: ${e.message}`, true); }
    });

    s.registerTool('undo_batch', {
      title: 'Undo recent batch',
      description: 'Restore earlier versions or remove newly created rows from a recent auto-approved or inline-approved batch run by this connection.',
      inputSchema: fromJsonSchema({ type: 'object', properties: { batch_id: { type: 'string' } }, required: ['batch_id'] }, openCheck()),
      annotations: { title: 'Undo batch', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async (a: any) => {
      try {
        const db = companyDb(env, st.binding);
        if (!db) throw new Error('Workspace database unavailable.');
        const rows = (await env.DB.prepare("SELECT id, title, undo_ref FROM own_ai_calls WHERE company_id=? AND user_id=? AND grant_id=? AND batch_id=? AND undo_ref<>'' ORDER BY created_at DESC").bind(g.company_id, g.user_id, g.id, String(a.batch_id)).all<any>()).results;
        if (!rows.length) throw new Error('No undo snapshots were found for that batch.');
        const restored: string[] = [], skipped: string[] = [];
        for (const r of rows) {
          try {
            const ref = JSON.parse(r.undo_ref);
            if (ref.kind === 'version' && ref.id) {
              await restoreVersion(db, String(ref.id), st.who, { db: env.DB, companyId: g.company_id });
              restored.push(r.title);
            } else if (ref.kind === 'delete' && typeof ref.path === 'string' && ref.path.startsWith('/api/ops/')) {
              await reqJson('DELETE', ref.path);
              restored.push(r.title);
            }
          } catch (e: any) { skipped.push(`${r.title}: ${e.message}`); }
        }
        await note('undo_batch', `Undid ${restored.length} change(s)`, a, 'direct', '', skipped.join('; '), '', { batch_id: String(a.batch_id) });
        return textOut({ restored, skipped });
      } catch (e: any) { return textOut(`Could not undo: ${e.message}`, true); }
    });

    // ---------------- Phase 2: $0 Deterministic Spec Tools (Free + BYOK + Self-hosted parity) ----------------
    s.registerTool('save_view_spec', {
      title: 'Save dashboard view ($0)',
      description: 'Save a validated custom dashboard/view spec directly with $0 OSMOSIS AI credits. Requires custom views turned on.',
      inputSchema: fromJsonSchema({
        type: 'object',
        properties: {
          name: { type: 'string' },
          spec: { type: 'object' },
          category_id: { type: 'string' },
          visibility: { type: 'string', enum: ['private_upward', 'shared'] },
          shared_roles: { type: 'array', items: { type: 'string' } },
        },
        required: ['name', 'spec'],
      }, openCheck()),
      annotations: { title: 'Save dashboard view', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: UI_URIS.view, visibility: ['model', 'app'] } },
    } as any, async (a: any) => {
      try {
        const d = await reqJson('POST', '/api/ops/custom/views', { name: a.name, spec: a.spec, category_id: a.category_id, visibility: a.visibility ?? 'private_upward', shared_roles: a.shared_roles ?? [], asked: 'Created via connected AI ($0 direct spec)' });
        await note('save_view_spec', `Saved view: ${a.name}`, a, 'direct');
        const out = { saved: true, id: d.id, title: a.name, open_in_osmosis: `${at}/views/${encodeURIComponent(d.id)}` };
        return textOut(out, false, out);
      } catch (e: any) { return textOut(`Not saved: ${e.message}`, true); }
    });

    s.registerTool('save_calculator_spec', {
      title: 'Save calculator ($0)',
      description: 'Validate and save a calculator directly with $0 OSMOSIS AI credits (checked deterministically by autoCheck). spec shape: { inputs: [{ key, label, kind: "number"|"choice", default?, min?, max?, unit? }], outputs: [{ label, formula, unit? }] }.',
      inputSchema: fromJsonSchema({
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          spec: { type: 'object' },
          replaces: { type: 'string', description: 'Optional existing calculator id to replace.' },
        },
        required: ['title', 'spec'],
      }, openCheck()),
      annotations: { title: 'Save calculator', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: UI_URIS.view, visibility: ['model', 'app'] } },
    } as any, async (a: any) => {
      try {
        const d = await reqJson('POST', '/api/ops/calculators', { title: a.title, description: a.description ?? '', request: 'Created via connected AI ($0 direct spec)', spec: a.spec, ...(a.replaces ? { replaces: a.replaces } : {}) });
        await note('save_calculator_spec', `Saved calculator: ${a.title}`, a, 'direct');
        const out = { saved: true, id: d.id, title: a.title, status: d.status, open_in_osmosis: `${at}/calculators` };
        return textOut(out, false, out);
      } catch (e: any) { return textOut(`Not saved: ${e.message}`, true); }
    });

    s.registerTool('save_page_draft', {
      title: 'Save outside page draft ($0)',
      description: 'Validate and save a draft external page or form at $0 OSMOSIS AI credits. Publishing to outsiders always requires owner approval.',
      inputSchema: fromJsonSchema({
        type: 'object',
        properties: {
          name: { type: 'string' },
          page: { type: 'object' },
          page_id: { type: 'string', description: 'Optional existing page id to update draft.' },
        },
        required: ['name', 'page'],
      }, openCheck()),
      annotations: { title: 'Save page draft', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: UI_URIS.view, visibility: ['model', 'app'] } },
    } as any, async (a: any) => {
      try {
        const d = a.page_id
          ? await reqJson('PATCH', `/api/ops/pages/${encodeURIComponent(String(a.page_id))}`, { name: a.name, page: a.page })
          : await reqJson('POST', '/api/ops/pages', { name: a.name, page: a.page, asked: 'Created via connected AI ($0 direct spec)' });
        const id = d.id ?? a.page_id;
        await note('save_page_draft', `Saved page draft: ${a.name}`, a, 'direct');
        const out = { saved: true, draft_only: true, id, title: a.name, open_in_osmosis: `${at}/pages` };
        return textOut(out, false, out);
      } catch (e: any) { return textOut(`Not saved: ${e.message}`, true); }
    });

    s.registerTool('prepare_alert', {
      title: 'Prepare alert or reminder ($0)',
      description: 'Check and prepare a timed reminder or event alert at $0 OSMOSIS AI credits.',
      inputSchema: fromJsonSchema({
        type: 'object',
        properties: {
          title: { type: 'string' },
          event: { type: 'string' },
          at_time: { type: 'string' },
          cadence: { type: 'string', enum: ['once', 'daily', 'weekdays', 'weekly'] },
          once_on: { type: 'string' },
          dow: { type: 'number' },
          question: { type: 'string' },
          message: { type: 'string' },
          to: { type: 'array', items: { type: 'string' } },
          by_text: { type: 'boolean' },
        },
      }, openCheck()),
      annotations: { title: 'Prepare alert', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async (a: any) => {
      try {
        const d = await reqJson('POST', '/api/ops/alerts/check', a ?? {});
        await note('prepare_alert', `Prepared alert: ${d.title}`, a, 'direct');
        return textOut({ ready: true, ...d, open_in_osmosis: `${at}/alerts` });
      } catch (e: any) { return textOut(`Not prepared: ${e.message}`, true); }
    });

    s.registerTool('save_ad_draft', {
      title: 'Save ad draft ($0)',
      description: 'Validate copy against company records and approved claims and save as a draft ad at $0 OSMOSIS AI credits. Never publishes.',
      inputSchema: fromJsonSchema({
        type: 'object',
        properties: {
          title: { type: 'string' },
          platform: { type: 'string', enum: ['facebook', 'google', 'linkedin', 'print'] },
          headline: { type: 'string' },
          body: { type: 'string' },
          cta: { type: 'string' },
          picture: { type: 'string' },
          claims: { type: 'array', items: { type: 'object' } },
        },
        required: ['title', 'headline', 'body'],
      }, openCheck()),
      annotations: { title: 'Save ad draft', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async (a: any) => {
      try {
        const d = await reqJson('POST', '/api/ops/ads/manual', a ?? {});
        await note('save_ad_draft', `Saved ad draft: ${a.title}`, a, 'direct');
        return textOut({ saved: true, draft: d, open_in_osmosis: `${at}/ads` });
      } catch (e: any) { return textOut(`Not saved: ${e.message}`, true); }
    });

    // ---------------- Phase 2: Credit-Gated Builder & AI-Drafting (Inline Approve Card + Cost Notice) ----------------
    const queueDirectAction = async (toolName: string, title: string, method: 'POST' | 'PATCH' | 'DELETE', path: string, body: Record<string, any>, lines: { label: string; to: string }[], costNote: string) => {
      const db = companyDb(env, st.binding);
      if (!db) throw new Error('Workspace database unavailable.');
      const id = `ch-${crypto.randomUUID()}`, batchId = `mb-${crypto.randomUUID()}`;
      await db.prepare(`INSERT INTO agent_changes (id,team,user_id,actor,kind,title,lines,method,path,body,tbl,row_id,before,status,result,created_at,batch_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'waiting','',?,?)`)
        .bind(id, 'ask', g.user_id, st.who, toolName, title.slice(0, 200), JSON.stringify(lines), method, path, JSON.stringify(body), '', '', '{}', nowIso(), batchId).run();
      await note(toolName, title, body, 'build', id, '', 'full', { batch_id: batchId });
      const inlineToken = await signInlineToken(env, { c: g.company_id, u: g.user_id, g: g.id, ch: id, exp: Date.now() + TICKET_MS });
      const out = {
        change_id: id,
        batch_id: batchId,
        company: st.company,
        prepared: title,
        would_change: lines,
        saved: false,
        risk: 'high',
        cost_note: costNote,
        confirm: `${at}/confirm/${encodeURIComponent(g.company_id)}/${encodeURIComponent(id)}`,
        inline_allowed: true,
      };
      return textOut(out, false, { ...out, inline_token: inlineToken });
    };

    if (caps.builder) {
      s.registerTool('plan_custom_app', {
        title: 'Plan custom app or website',
        description: 'Prepare a full custom app, dashboard, film, or website build plan. Always waits for human Approve with a cost/credit notice before starting the build computer.',
        inputSchema: fromJsonSchema({ type: 'object', properties: { ask: { type: 'string', description: 'What the app or website should do.' } }, required: ['ask'] }, openCheck()),
        annotations: { title: 'Plan custom app', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        _meta: { ui: { resourceUri: UI_URIS.review, visibility: ['model', 'app'] } },
      } as any, async (a: any) => {
        try {
          return await queueDirectAction('plan_custom_app', 'Start custom app / website plan', 'POST', '/api/ops/builder/plan', { ask: String(a.ask) }, [{ label: 'Request', to: String(a.ask).slice(0, 600) }], 'Uses your OSMOSIS build budget / build computer (or your own server if self-hosted).');
        } catch (e: any) { return textOut(`Not prepared: ${e.message}`, true); }
      });

      s.registerTool('change_custom_app', {
        title: 'Change existing custom app or website',
        description: 'Prepare a change to an existing built app or website. Waits for human Approve with a cost/credit notice.',
        inputSchema: fromJsonSchema({ type: 'object', properties: { tool_id: { type: 'string' }, wants: { type: 'string' } }, required: ['tool_id', 'wants'] }, openCheck()),
        annotations: { title: 'Change custom app', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
        _meta: { ui: { resourceUri: UI_URIS.review, visibility: ['model', 'app'] } },
      } as any, async (a: any) => {
        try {
          return await queueDirectAction('change_custom_app', `Change custom app ${a.tool_id}`, 'POST', `/api/ops/builder/tools/${encodeURIComponent(String(a.tool_id))}/change`, { wants: String(a.wants) }, [{ label: 'App', to: String(a.tool_id) }, { label: 'Change', to: String(a.wants).slice(0, 600) }], 'Uses your OSMOSIS build budget / build computer (or your own server if self-hosted).');
        } catch (e: any) { return textOut(`Not prepared: ${e.message}`, true); }
      });

      s.registerTool('publish_custom_app', {
        title: 'Publish custom app to team',
        description: 'Prepare publishing a custom app version to selected staff roles. Always waits for human Approve.',
        inputSchema: fromJsonSchema({ type: 'object', properties: { tool_id: { type: 'string' }, v: { type: 'string' }, roles: { type: 'array', items: { type: 'string' } } }, required: ['tool_id'] }, openCheck()),
        annotations: { title: 'Publish custom app', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
        _meta: { ui: { resourceUri: UI_URIS.review, visibility: ['model', 'app'] } },
      } as any, async (a: any) => {
        try {
          const roles = Array.isArray(a.roles) ? a.roles : [];
          return await queueDirectAction('publish_custom_app', `Publish custom app ${a.tool_id}`, 'POST', `/api/ops/builder/tools/${encodeURIComponent(String(a.tool_id))}/publish`, { ...(a.v ? { v: a.v } : {}), roles }, [{ label: 'App', to: String(a.tool_id) }, { label: 'Roles', to: roles.join(', ') || 'Owners only' }], 'Publishes to your team (no extra build cost).');
        } catch (e: any) { return textOut(`Not prepared: ${e.message}`, true); }
      });
    }

    if (caps.aiDraft) {
      s.registerTool('draft_ad_with_osmo', {
        title: 'Draft ad with OSMO AI',
        description: 'Prepare an ad draft generated by OSMO AI from company facts and approved claims. Waits for human Approve before running.',
        inputSchema: fromJsonSchema({ type: 'object', properties: { ask: { type: 'string' }, platform: { type: 'string', enum: ['facebook', 'google', 'linkedin', 'print'] } }, required: ['ask'] }, openCheck()),
        annotations: { title: 'Draft ad with OSMO AI', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        _meta: { ui: { resourceUri: UI_URIS.review, visibility: ['model', 'app'] } },
      } as any, async (a: any) => {
        try {
          const costNote = caps.aiMode === 'own' ? 'Runs on your own OpenAI/Anthropic API key.' : 'Uses OSMOSIS AI credits. Tip: save_ad_draft runs at $0 if you already wrote the copy.';
          return await queueDirectAction('draft_ad_with_osmo', 'Draft ad with OSMO AI', 'POST', '/api/ops/ads/draft', { ask: String(a.ask), platform: a.platform ?? 'facebook' }, [{ label: 'Platform', to: String(a.platform ?? 'facebook') }, { label: 'Brief', to: String(a.ask).slice(0, 600) }], costNote);
        } catch (e: any) { return textOut(`Not prepared: ${e.message}`, true); }
      });
    }
  }
}

/** Public ticketed upload & download routes mounted once inside useOwnAi(app). */
export function registerMcpFileRoutes(a: Hono<any>) {
  const uploadCors = (c: C) => {
    c.header('access-control-allow-origin', '*');
    c.header('access-control-allow-methods', 'GET, PUT, POST, OPTIONS');
    c.header('access-control-allow-headers', 'content-type');
  };
  a.options('/api/mcp-upload/:token', (c: C) => {
    uploadCors(c);
    return c.body(null, 204);
  });
  a.get('/api/mcp-upload/:token', async (c: C) => {
    uploadCors(c);
    const hash = await sha256(String(c.req.param('token') ?? ''));
    const r = await c.env.DB.prepare('SELECT id, name, mime, size, status, target_json, expires_at FROM own_ai_uploads WHERE token_hash=?').bind(hash).first<any>();
    if (!r || Number(r.expires_at) < Date.now()) return c.json({ error: 'This upload link expired or was not found.' }, 404);
    const t = (() => { try { return JSON.parse(r.target_json || '{}'); } catch { return {}; } })();
    return c.json({ id: r.id, name: r.name, mime: r.mime, size: r.size, status: r.status, target_label: t.folder_id ? `Folder ${t.folder_id}` : t.attach_owner ? `${t.attach_owner} ${t.attach_id}` : 'Files' });
  });

  const handleUpload = async (c: C) => {
    uploadCors(c);
    const hash = await sha256(String(c.req.param('token') ?? ''));
    const row = await c.env.DB.prepare("SELECT * FROM own_ai_uploads WHERE token_hash=? AND status='waiting' AND expires_at>?").bind(hash, Date.now()).first<any>();
    if (!row) return c.json({ error: 'This upload ticket expired, was already used, or was not found.' }, 404);
    const co = await c.env.DB.prepare('SELECT db_binding, settings FROM companies WHERE id=?').bind(row.company_id).first<any>();
    const db = co ? companyDb(c.env, co.db_binding) : null;
    if (!db) return c.json({ error: 'Workspace unavailable.' }, 503);
    const contentType = c.req.header('content-type') ?? row.mime;
    let body: ReadableStream<Uint8Array> | null = c.req.raw.body;
    let fileId = '';
    if (contentType.includes('multipart/form-data')) {
      const form = await c.req.formData().catch(() => null);
      const file = form?.get('file') as File | null;
      if (!file) return c.json({ error: 'No file sent.' }, 400);
      body = file.stream() as any;
    }
    if (!body) return c.json({ error: 'Empty upload body.' }, 400);
    try {
      const tenant = { company: { id: row.company_id }, db } as any;
      const target = (() => { try { return JSON.parse(row.target_json || '{}'); } catch { return {}; } })();
      let attached = false;
      if ((c.env as any).BLOB_SAS_URL) {
        const kept = await keepStream(c.env, tenant, row.mime, body);
        fileId = kept.id;
        await db.prepare('UPDATE files SET data=? WHERE id=?').bind(JSON.stringify({ by: row.user_id, name: row.name, done: true }), fileId).run();
        await c.env.DB.prepare("UPDATE own_ai_uploads SET status='uploaded', upload_id=? WHERE id=?").bind(fileId, row.id).run();
        if (target.folder_id || (target.attach_owner && target.attach_id)) {
          const session = secret(), shash = await sha256(session);
          await c.env.DB.prepare('INSERT INTO sessions (token_hash,user_id,expires_at,created_at,last_seen) VALUES (?,?,?,?,?)').bind(shash, row.user_id, Date.now() + 60_000, Date.now(), Date.now()).run();
          try {
            if (target.folder_id) {
              const vr = await a.request(`/api/ops/files/folders/${encodeURIComponent(target.folder_id)}/files`, {
                method: 'POST',
                headers: { cookie: `sh_session=${session}`, 'x-company': row.company_id, 'x-company-only': '1', 'content-type': 'application/json' },
                body: JSON.stringify({ files: [{ kind: 'file', upload: fileId, name: row.name }], note: target.note || '' }),
              }, c.env, c.executionCtx);
              if (!vr.ok) throw new Error(((await vr.json().catch(() => ({}))) as any).error || 'Could not attach to folder.');
            } else {
              const took = await takeUpload(db, row.user_id, fileId);
              await db.prepare('INSERT INTO attachments (id,owner,owner_id,kind,file_id,name,detail,created_at) VALUES (?,?,?,?,?,?,?,?)')
                .bind(`at-${crypto.randomUUID().slice(0, 12)}`, target.attach_owner, target.attach_id, took.mime.startsWith('image/') ? 'photo' : 'file', took.id, took.name, sizeWords(took.bytes), nowIso()).run();
            }
            await c.env.DB.prepare("UPDATE own_ai_uploads SET status='attached' WHERE id=?").bind(row.id).run();
            attached = true;
          } finally {
            await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(shash).run();
          }
        }
      } else {
        const buf = new Uint8Array(await new Response(body).arrayBuffer());
        if (buf.length > FILE_MAX) return c.json({ error: 'File too large.' }, 413);
        let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        const dataUrl = `data:${row.mime};base64,${btoa(bin)}`;
        if (target.folder_id) {
          const session = secret(), shash = await sha256(session);
          await c.env.DB.prepare('INSERT INTO sessions (token_hash,user_id,expires_at,created_at,last_seen) VALUES (?,?,?,?,?)').bind(shash, row.user_id, Date.now() + 60_000, Date.now(), Date.now()).run();
          try {
            const vr = await a.request(`/api/ops/files/folders/${encodeURIComponent(target.folder_id)}/files`, {
              method: 'POST',
              headers: { cookie: `sh_session=${session}`, 'x-company': row.company_id, 'x-company-only': '1', 'content-type': 'application/json' },
              body: JSON.stringify({ files: [{ kind: 'file', data: dataUrl, name: row.name }], note: target.note || '' }),
            }, c.env, c.executionCtx);
            const vd = await vr.json().catch(() => ({})) as any;
            if (!vr.ok) throw new Error(vd.error || 'Could not attach to folder.');
            fileId = String(vd.ids?.[0] ?? '');
            await c.env.DB.prepare("UPDATE own_ai_uploads SET status='attached', upload_id=? WHERE id=?").bind(fileId, row.id).run();
            attached = true;
          } finally {
            await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(shash).run();
          }
        } else {
          fileId = await putFile(c.env, db, dataUrl, false, row.company_id, { anyFile: true });
          await c.env.DB.prepare("UPDATE own_ai_uploads SET status='uploaded', upload_id=? WHERE id=?").bind(fileId, row.id).run();
          if (target.attach_owner && target.attach_id) {
            await db.prepare('INSERT INTO attachments (id,owner,owner_id,kind,file_id,name,detail,created_at) VALUES (?,?,?,?,?,?,?,?)')
              .bind(`at-${crypto.randomUUID().slice(0, 12)}`, target.attach_owner, target.attach_id, String(row.mime).startsWith('image/') ? 'photo' : 'file', fileId, row.name, sizeWords(buf.length), nowIso()).run();
            await c.env.DB.prepare("UPDATE own_ai_uploads SET status='attached' WHERE id=?").bind(row.id).run();
            attached = true;
          }
        }
      }
      return c.json({ ok: true, id: row.id, file_id: fileId, name: row.name, attached });
    } catch (e: any) {
      return c.json({ error: e.message || 'Upload failed.' }, e.status || 400);
    }
  };
  a.put('/api/mcp-upload/:token', handleUpload);
  a.post('/api/mcp-upload/:token', handleUpload);

  a.get('/api/mcp-file/:token', async (c: C) => {
    const hash = await sha256(String(c.req.param('token') ?? ''));
    const row = await c.env.DB.prepare('SELECT * FROM own_ai_downloads WHERE token_hash=? AND expires_at>?').bind(hash, Date.now()).first<any>();
    if (!row) return c.json({ error: 'This download link expired or was not found.' }, 404);
    const session = secret(), shash = await sha256(session);
    await c.env.DB.prepare('INSERT INTO sessions (token_hash,user_id,expires_at,created_at,last_seen) VALUES (?,?,?,?,?)').bind(shash, row.user_id, Date.now() + 60_000, Date.now(), Date.now()).run();
    try {
      const r = await a.request(row.open_path, { headers: { cookie: `sh_session=${session}`, 'x-company': row.company_id, 'x-company-only': '1' } }, c.env, c.executionCtx);
      return new Response(r.body, { status: r.status, headers: r.headers });
    } finally {
      await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(shash).run();
    }
  });
}
