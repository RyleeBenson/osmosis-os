// The GPT deployments (sr-sol, sr-astra, sr-luna) behind the same shape as the Claude ones. Everything in Ops writes and
// reads Claude-style messages (text, image, document, tool_use and tool_result blocks); this turns a request into
// Azure's Responses API and the reply back, so a question can move from one model to its backup part way through.
// Azure takes tools on these models only through the Responses API. Checked against the live deployments 2026-12-17.
import { createHash } from 'node:crypto';

export interface GptUsage { input_tokens: number; output_tokens: number; cache_creation_input_tokens: number; cache_read_input_tokens: number; server_tool_use?: { web_search_requests: number } }
export interface GptReply { content: any[]; stop_reason: string; usage: GptUsage; /** Tool calls that arrived broken or cut short. */ cut: string[] }

/** What only a GPT model can read back: its own reasoning, sealed, and which part of a reply was an aside. The pages its search found are for our own check of the sources: Claude won't take a result of a search it didn't run. */
const SEALED = 'gpt_reasoning', GPT_SEARCH = 'web_search';
const blocksOf = (c: unknown): any[] => typeof c === 'string' ? (c ? [{ type: 'text', text: c }] : []) : Array.isArray(c) ? c : [];

/** Messages a Claude model will take: without anything a GPT turn left in them. */
export function forClaude(messages: any[]): any[] {
  return messages.flatMap(m => {
    if (!Array.isArray(m.content) || !m.content.some((b: any) => b?.type === SEALED || b?.phase !== undefined || b?.tool_use_id === GPT_SEARCH)) return [m];
    const content = m.content.filter((b: any) => b?.type !== SEALED && b?.tool_use_id !== GPT_SEARCH).map((b: any) => { if (b?.phase === undefined) return b; const { phase: _, ...rest } = b; return rest; });
    return content.length ? [{ ...m, content }] : [];
  });
}

const mark = (b: any) => b?.cache_control ? { prompt_cache_breakpoint: { mode: 'explicit' } } : {};
/** One block a person, a tool or the instructions can carry. */
function inputPart(b: any): any[] {
  if (b?.type === 'text') return b.text ? [{ type: 'input_text', text: b.text, ...mark(b) }] : [];
  const s = b?.source;
  if (b?.type === 'image' && s?.type === 'base64') return [{ type: 'input_image', detail: 'high', image_url: `data:${s.media_type};base64,${s.data}`, ...mark(b) }];
  if (b?.type === 'document' && s?.type === 'base64') return [{ type: 'input_file', filename: 'file.pdf', file_data: `data:${s.media_type};base64,${s.data}`, ...mark(b) }];
  throw new Error(`Nothing here can send a ${b?.type} block to a GPT model.`);
}
function inputItems(model: string, messages: any[], account: string): any[] {
  const out: any[] = [];
  for (const m of messages) {
    const blocks = blocksOf(m.content);
    if (m.role === 'assistant') {
      for (const b of blocks) {
        if (b.type === 'text' && b.text) out.push({ role: 'assistant', content: [{ type: 'output_text', text: b.text }], ...(b.phase ? { phase: b.phase } : {}) });
        else if (b.type === 'tool_use') out.push({ type: 'function_call', call_id: b.id, name: b.name, arguments: JSON.stringify(b.input ?? {}) });
        else if (b.type === SEALED && b.model === account + model) out.push(b.item);   // another model's reasoning, or another account's, can't be opened: left out
      }
      continue;
    }
    let said: any[] = [];
    const flush = () => { if (said.length) out.push({ role: 'user', content: said }); said = []; };
    for (const b of blocks) {
      if (b.type !== 'tool_result') { said.push(...inputPart(b)); continue; }
      flush();
      const parts = blocksOf(b.content).flatMap(inputPart);
      if (b.is_error) parts.unshift({ type: 'input_text', text: 'This did not work:' });
      if (!parts.length) parts.push({ type: 'input_text', text: 'Done.' });
      if (b.cache_control) Object.assign(parts[parts.length - 1], mark(b));
      out.push({ type: 'function_call_output', call_id: b.tool_use_id, output: parts });
    }
    flush();
  }
  return out;
}

/** How hard it thinks when the caller doesn't say. Luna is the only one that can be told not to. */
const effortOf = (model: string, body: any) => body.output_config?.effort ?? (body.thinking?.type === 'disabled' ? model === 'sr-luna' ? 'none' : 'low' : 'low');

/**
 * A request can only pick up what an earlier one stored at a place it marks itself (OpenAI's prompt caching guide, read
 * 2026-12-22: the first 2 and latest 50 marks are looked at). With only the newest message marked, a long conversation was
 * paid for in full at every step. So the places the last few requests ended are marked again; what is already stored is read.
 */
const AGAIN = 3;
function markAgain(messages: any[]): any[] {
  const last = messages[messages.length - 1], ends = Array.isArray(last?.content) && last.content[last.content.length - 1]?.cache_control;
  if (!ends) return messages;
  let left = AGAIN; const out = [...messages];
  for (let i = out.length - 2; i >= 0 && left > 0; i--) {
    if (out[i].role !== 'user') continue;
    const c = typeof out[i].content === 'string' ? [{ type: 'text', text: out[i].content }] : [...out[i].content]; if (!c.length) continue;
    c[c.length - 1] = { ...c[c.length - 1], cache_control: ends }; out[i] = { ...out[i], content: c }; left--;
  }
  return out;
}

/** OpenAI's search ends the addresses it gives with its own tag; without it, a page has one address wherever it is named. In plain text or JSON. */
export const plainUrl = (s: string) => s.replace(/[?&]utm_source=openai(?=["#]|$)/g, '');
/** Claude's web search tool as OpenAI's own. */
const isSearch = (t: any) => /^web_search/.test(t?.type ?? '');
/** Its filter takes a whole site only, never one part of it (alberta.ca, not alberta.ca/labour): web.ts look() holds the answer to the part. */
const wholeSites = (l: string[]) => [...new Set(l.map(s => s.split('/')[0]))];
const searchTool = (t: any) => ({ type: 'web_search', ...(t.allowed_domains?.length || t.blocked_domains?.length ? { filters: { ...(t.allowed_domains?.length ? { allowed_domains: wholeSites(t.allowed_domains) } : { blocked_domains: wholeSites(t.blocked_domains) }) } } : {}), ...(t.user_location ? { user_location: t.user_location } : {}) });

/** account: '' for Service Road's, 'own:' for a company's own key, so sealed reasoning never goes to an account that can't open it. */
export function toGpt(model: string, body: any, account = ''): Record<string, unknown> {
  const search = (body.tools ?? []).find(isSearch);
  const system = blocksOf(body.system), choice = body.tool_choice;
  // Only the part that stays the same names the machine: text after the last mark changes from one request to the next.
  const end = system.findLastIndex(b => b.cache_control), same = end < 0 ? system : system.slice(0, end + 1);
  // Same instructions and tools, same machine: without this the cached part is often missed. A hash, so it says nothing.
  const key = createHash('sha256').update(JSON.stringify([model, same.map(b => b.text), (body.tools ?? []).map((t: any) => t.name)])).digest('hex').slice(0, 40);
  return {
    model, store: false, include: ['reasoning.encrypted_content', ...(search ? ['web_search_call.action.sources'] : [])], ...(search?.max_uses ? { max_tool_calls: search.max_uses } : {}),
    max_output_tokens: body.max_tokens, reasoning: { effort: effortOf(model, body) },
    prompt_cache_key: key, prompt_cache_options: { mode: 'explicit' },
    ...(body.tools?.length ? { tools: body.tools.map((t: any) => isSearch(t) ? searchTool(t) : ({ type: 'function', name: t.name, description: t.description ?? '', parameters: t.input_schema, strict: false })) } : {}),
    ...(choice ? { tool_choice: choice.type === 'tool' ? { type: 'function', name: choice.name } : choice.type === 'any' ? 'required' : choice.type } : {}),
    input: [...(system.length ? [{ role: 'developer', content: system.flatMap(inputPart) }] : []), ...inputItems(model, markAgain(body.messages), account)],
  };
}

export function fromGpt(model: string, j: any, account = ''): GptReply {
  const content: any[] = [], cut: string[] = []; let refused = false;
  // The pages a search opened, in the shape Claude's search gives them (web.ts look): the ones the answer names first, with their titles.
  const pages = new Map<string, string>(), searched = (j.output ?? []).some((o: any) => o.type === 'web_search_call');
  if (searched) {
    for (const o of j.output) for (const c of o.type === 'message' ? o.content ?? [] : []) for (const a of c.annotations ?? []) if (a.type === 'url_citation' && a.url) pages.set(plainUrl(a.url), a.title ?? '');
    for (const o of j.output) for (const x of o.type === 'web_search_call' ? o.action?.sources ?? [] : []) if (x?.url && !pages.has(plainUrl(x.url))) pages.set(plainUrl(x.url), x.title ?? '');
    content.push({ type: 'web_search_tool_result', tool_use_id: GPT_SEARCH, content: [...pages].map(([url, title]) => ({ type: 'web_search_result', url, title })) });
  }
  for (const o of j.output ?? []) {
    // Reasoning has to go back with the search it led to, which we don't keep: left out of a reply that searched.
    if (o.type === 'reasoning' && o.encrypted_content && !searched) content.push({ type: SEALED, model: account + model, item: { type: 'reasoning', id: o.id, summary: o.summary ?? [], encrypted_content: o.encrypted_content } });
    else if (o.type === 'message') for (const c of o.content ?? []) {
      if (c.type === 'refusal') { refused = true; content.push({ type: 'text', text: c.refusal }); }
      else if (c.type === 'output_text' && c.text) content.push({ type: 'text', text: c.text, ...(o.phase ? { phase: o.phase } : {}) });
    } else if (o.type === 'function_call') {
      let input: any = {}; try { input = o.arguments ? JSON.parse(o.arguments) : {}; } catch { cut.push(o.call_id); }
      content.push({ type: 'tool_use', id: o.call_id, name: o.name, input });
    }
  }
  const why = j.status === 'incomplete' ? j.incomplete_details?.reason : '';
  const u = j.usage ?? {}, read = u.input_tokens_details?.cached_tokens ?? 0, wrote = u.input_tokens_details?.cache_write_tokens ?? 0;
  return {
    content, cut,
    stop_reason: why === 'content_filter' || refused ? 'refusal' : why || cut.length ? 'max_tokens' : content.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
    // Their input count includes what was cached; ours never does. Searches are billed by the number they report, not by the steps shown (Microsoft's web search page, read 2026-12-24).
    usage: { input_tokens: Math.max(0, (u.input_tokens ?? 0) - read - wrote), output_tokens: u.output_tokens ?? 0, cache_creation_input_tokens: wrote, cache_read_input_tokens: read, ...(searched ? { server_tool_use: { web_search_requests: j.tool_usage?.web_search?.num_requests ?? j.output.filter((o: any) => o.type === 'web_search_call' && (o.action?.type ?? 'search') === 'search').length } } : {}) },
  };
}

/**
 * One request (own: a company's own OpenAI account, company-ai.ts; without it, ours on Azure. dep: the deployment, the model's own or its data zone copy; model decides the shape). Always streamed, so a stalled one shows itself: a healthy reply starts within a second or two, and on
 * 2026-12-17 a run of calls to sr-luna sat for two minutes and never said a word. Nothing at all for `start` ms, or a gap
 * of `gap` ms part way, and it throws; the caller goes to the backup. A refusal (429, 400, 5xx) comes back as it is.
 */
export async function gptCall(env: { AI_OPENAI_ENDPOINT: string; AI_KEY: string }, model: string, body: any, start = 15_000, gap = 60_000, dep = model, own?: { url: string; headers: Record<string, string> }): Promise<{ ok: true; reply: GptReply } | { ok: false; status: number; retryAfter: string | null; text: string }> {
  const at = own ?? { url: `${env.AI_OPENAI_ENDPOINT}/openai/v1/responses`, headers: { 'api-key': env.AI_KEY } }, account = own ? 'own:' : '';
  const stop = new AbortController(); let timer = setTimeout(() => stop.abort(), start);
  const wait = (ms: number) => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), ms); };
  try {
    const r = await fetch(at.url, { method: 'POST', signal: stop.signal, headers: { 'content-type': 'application/json', ...at.headers }, body: JSON.stringify({ ...toGpt(model, body, account), model: dep, stream: true }) });
    if (!r.ok) return { ok: false, status: r.status, retryAfter: r.headers.get('retry-after'), text: await r.text() };
    if (!/event-stream/.test(r.headers.get('content-type') ?? '')) return { ok: true, reply: fromGpt(model, await r.json(), account) };
    let rest = '', last: any = null;
    const take = (line: string) => {
      if (!line.startsWith('data:')) return;
      const e = JSON.parse(line.slice(5));
      if (e.type === 'error' || e.type === 'response.failed') throw new Error(e.response?.error?.message ?? e.message ?? 'stream error');
      if (e.type === 'response.completed' || e.type === 'response.incomplete') last = e.response;   // the whole reply, in one event at the end
    };
    const dec = new TextDecoder();
    for await (const chunk of r.body as any) { wait(gap); rest += dec.decode(chunk, { stream: true }); const lines = rest.split('\n'); rest = lines.pop()!; lines.forEach(take); }
    if (rest) take(rest);
    if (!last) throw new Error('cut off');
    return { ok: true, reply: fromGpt(model, last, account) };
  } finally { clearTimeout(timer); }
}
/** Azure's own filter stopped the request. Field words (a kill line, an injury report) can set it off, so the other family answers. */
export const filtered = (status: number, j: any) => status === 400 && (j?.error?.code === 'content_filter' || j?.error?.innererror?.code === 'ResponsibleAIPolicyViolation');
