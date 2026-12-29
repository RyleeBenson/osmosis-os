// Reading a Gmail inbox through Google's own server for AI agents (gmailmcp.googleapis.com). From February 1, 2027 Google wants software that
// collects mail for an AI there instead of on the plain Gmail API (Workspace AI Tools Addendum; tool pages and quotas read 2026-12-25).
//  - Google allows 5,000 requests a day for every company together, and one search counts as 10. So the inbox's own message count is asked
//    every time (it counts as 1), and mail is searched for only when that went up, or every few hours in case one left as another came.
//  - Mail is read forward, a day at a time. The place reached only moves past what was read, so nothing is lost when a read stops half way.
//  - Only lookups are called here: nothing in the mailbox is ever changed.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { InMessage } from './mail';

const HOST = 'https://gmailmcp.googleapis.com', DAY = 86400_000, MIN = 60_000;
export const SWEEP = 3 * 60 * MIN, LAP = 10 * MIN, REST = 30 * MIN;
/** What one read may cost. Google allows 15,000 a minute for one person: a search is 700, a thread 110, a message 60. */
const MOST = 14_000, COST: Record<string, number> = { list_labels: 1, search_threads: 700, get_thread: 110, get_message: 60 };

/** Where reading has got to: t = read up to, n and u = messages and unread in the inbox then, s = last search, w = leave Google alone until. */
export interface Place { t: number; n: number; u: number; s: number; w: number }
export const readPlace = (c: string): Place => { const g = (k: string) => Number(c.match(new RegExp(`(?:^|,)${k}=(-?\\d+)`))?.[1] ?? (k === 'n' || k === 'u' ? -1 : 0)); return { t: g('t'), n: g('n'), u: g('u'), s: g('s'), w: g('w') }; };
export const writePlace = (p: Place) => `t=${p.t},n=${p.n},u=${p.u},s=${p.s},w=${p.w}`;
/** Is a search due? Without a count from Google, one every half hour. */
export const due = (p: Place, n: number, u: number, now: number) => !p.t || p.n < 0 && n >= 0 || now - p.s >= SWEEP || (n >= 0 ? n > p.n || u > p.u : now - p.s >= REST);

class Full extends Error {}
const status = (e: any) => Number(e?.status ?? e?.data?.status ?? (typeof e?.code === 'number' && e.code > 0 ? e.code : 0));
const crowded = (s: string) => /quota|rate limit|too many requests|resource.?exhausted/i.test(s);
const nameIn = (v: string) => v.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/);
const at = (m: any) => Number(m?.internalDate) || Date.parse(String(m?.date ?? '')) || 0;

/** New inbox mail since the place kept in `cursor`. `have` says which of these ids were stored already, so those are not opened again. */
export async function pullGmailAgent(o: { access: string; cursor: string; mailbox: string; from: number; start: number; origin?: string; strip: (html: string) => string; have: (ids: string[]) => Promise<Set<string>>; now?: number }): Promise<{ list: InMessage[]; cursor: string }> {
  const now = o.now ?? Date.now(), p = readPlace(o.cursor), list: InMessage[] = []; let spent = 0;
  if (p.w > now) return { list, cursor: writePlace(p) };
  const client = new Client({ name: 'service-road-ops', version: '1.0.0' }, { capabilities: {}, versionNegotiation: { mode: 'auto' }, inputRequired: { autoFulfill: false } } as any);
  const ask = async (name: string, args: Record<string, unknown>): Promise<any> => {
    if ((spent += COST[name]) > MOST) throw new Full('enough for one read');
    let r: any; try { r = await client.callTool({ name, arguments: args }, { timeout: 30_000 } as any); } catch (e: any) { if (status(e) === 429 || crowded(String(e?.message))) throw new Full('quota'); throw e; }
    const text = (r?.content ?? []).map((x: any) => x?.type === 'text' ? x.text : '').join('');
    if (r?.isError) { if (crowded(text)) throw new Full('quota'); throw new Error(`Google said no: ${text.slice(0, 200) || 'no reason given'}`); }
    if (r?.structuredContent) return r.structuredContent;
    try { return JSON.parse(text); } catch { throw new Error('Google answered in a way that could not be read.'); }
  };
  const rest = () => { p.w = now + REST; };
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${o.origin || HOST}/mcp/v1`), { authProvider: { token: async () => o.access } } as any), { timeout: 20_000 });
    const inbox = ((await ask('list_labels', {})).labels ?? []).find((l: any) => l.labelId === 'INBOX') ?? {}, count = (v: unknown) => v === undefined || v === null || !Number.isFinite(Number(v)) ? -1 : Number(v);
    const n = count(inbox.messagesTotal), u = count(inbox.messagesUnread);
    if (!due(p, n, u, now)) { p.n = n; p.u = u; return { list, cursor: writePlace(p) }; }
    let t = p.t || o.start, span = DAY;
    while (t < now) {
      const end = Math.min(now, t + span), low = Math.max(o.from, t - LAP), found = new Map<string, any>(); let page = '', pages = 0;
      do {
        const r = await ask('search_threads', { query: `in:inbox after:${Math.floor(low / 1000)} before:${Math.ceil(end / 1000) + 1}`, pageSize: 50, view: 'THREAD_VIEW_METADATA_ONLY', ...(page ? { pageToken: page } : {}) });
        for (const th of r.threads ?? []) {
          let ms: any[] = th.messages ?? []; if (Number(th.messageCount ?? 0) > ms.length) ms = (await ask('get_thread', { threadId: th.id, messageFormat: 'METADATA_ONLY' })).messages ?? ms;   // a search shows at most 5 of them
          for (const m of ms) if (m?.id && (!m.labelIds || m.labelIds.includes('INBOX')) && (!at(m) || at(m) >= low && at(m) <= end + 1000)) found.set(String(m.id), { ...m, threadId: m.threadId ?? th.id });
        }
        page = String(r.nextPageToken ?? '');
      } while (page && ++pages < 10);
      if (page && span > 15 * MIN) { span = span / 4; continue; }   // a very full day: take less of it at a time
      const seen = found.size ? await o.have([...found.keys()]) : new Set<string>();
      for (const [id, brief] of found) {
        if (seen.has(id)) continue;
        let m = { ...brief, ...(await ask('get_message', { messageId: id, messageFormat: 'PLAIN_TEXT' })) }; if (at(m) < o.from) continue;
        if (!m.plaintextBody) m = { ...m, ...(await ask('get_message', { messageId: id, messageFormat: 'FULL_CONTENT' })) };
        const s = String(m.sender ?? ''), who = nameIn(s), addr = (who?.[2] ?? s).trim(), named = (m.addressDisplayNames ?? []).find((x: any) => String(x.emailAddress ?? '').toLowerCase() === addr.toLowerCase())?.displayName;
        list.push({ id: `ms-google-${id}`, provider: 'google', received_at: new Date(at(m) || end).toISOString(), mailbox: o.mailbox, from_name: (who?.[1] || named || '').trim(), from_addr: addr, subject: m.subject || '(no subject)', body: String(m.plaintextBody || o.strip(String(m.htmlBody ?? '')) || m.snippet || '').slice(0, 8000), ext_id: id, thread_id: String(m.threadId ?? '') });
      }
      t = end; p.t = t;
    }
    Object.assign(p, { n, u, s: now, w: 0 });
  } catch (e: any) {
    // Out of room: what was read is kept, and the rest is read next time from the same place.
    if (!(e instanceof Full)) { if (!list.length) throw e; console.error(JSON.stringify({ level: 'ERROR', message: 'gmail read stopped part way', error: String(e?.message ?? e).slice(0, 200) })); }
    else if (e.message === 'quota') rest();
    if (!p.t) p.t = o.start;
    p.n = -1;
  } finally { await client.close().catch(() => null); }
  return { list, cursor: writePlace(p) };
}
