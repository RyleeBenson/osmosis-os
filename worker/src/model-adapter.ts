// Unified translator across model providers (OpenAI Responses API, Anthropic Messages API, and local Ollama /api/chat).
// Everything inside OSMOSIS speaks one internal message shape (text, image, document, tool_use, tool_result).
// This adapter translates requests and replies cleanly for each provider, normalizes thinking effort ('off' | 'low' |
// 'medium' | 'high'), and marks which capabilities require a subscriber plan versus BYOK or local OSS mode.
import http from 'node:http';
import https from 'node:https';
import { forClaude, fromGpt, toGpt, type GptReply } from './gpt';
import type { Usage } from './ai';

export const THINKING_LEVELS = ['off', 'low', 'medium', 'high'] as const;
export type Thinking = (typeof THINKING_LEVELS)[number];
export const isThinking = (v: unknown): v is Thinking => THINKING_LEVELS.includes(v as Thinking);
const applyThinking = (level?: Thinking): Record<string, unknown> => !level ? {} : level === 'off' ? { thinking: { type: 'disabled' } } : { output_config: { effort: level } };
export type ProviderKind = 'openai' | 'anthropic' | 'ollama';
export type FeatureTier = 'oss' | 'byok' | 'local' | 'subscriber';

export interface CapabilityRow {
  feature: string;
  tier: FeatureTier;
  summary: string;
}

/** Single map of what ships in open source / BYOK / local companion versus what requires a paid subscription. */
export const ADAPTER_CAPABILITIES: CapabilityRow[] = [
  { feature: 'Workspace records, board, jobs, tickets, invoices, RBAC', tier: 'oss', summary: 'Core workspace works with zero AI configured.' },
  { feature: 'Local Gemma 4 / Qwen 3.5 via Ollama (/api/chat)', tier: 'local', summary: 'Free on the user’s own machine while it stays on; lower reasoning accuracy than frontier models.' },
  { feature: 'Bring-your-own OpenAI or Anthropic API key', tier: 'byok', summary: 'Calls go directly to the customer’s account with zero fallback to Service Road’s hosted AI.' },
  { feature: 'Hosted OpenAI models (GPT-6 Luna, Sol, Astra)', tier: 'subscriber', summary: 'Managed frontier AI covered by subscription seats and building credits.' },
  { feature: 'Hosted web search (OpenAI Responses web_search)', tier: 'subscriber', summary: 'Isolated search call on OpenAI by default; unavailable on raw local Ollama models.' },
  { feature: 'Live interactive browser & sealed build computers', tier: 'subscriber', summary: 'Ephemeral cloud sandboxes billed to Service Road; paid plans only.' },
  { feature: 'Managed phone line, voice receptionist & transcription', tier: 'subscriber', summary: 'Managed telephony and speech processing; paid plans only.' },
];

export interface AdapterOptions {
  /** Reasoning effort across providers. Defaults to model behavior when omitted. */
  thinking?: Thinking;
  /** Account tag for sealed reasoning isolation ('' for hosted, 'own:' for BYO OpenAI key). */
  account?: string;
  /** Ask Ollama to return strict JSON text (structured setup extraction). */
  jsonMode?: boolean;
  /** Optional temperature passed to Ollama. */
  temperature?: number;
  /** How many tokens the model may hold at once, its reply included. Ollama's own default is 4,096, far less than one question here needs. */
  context?: number;
}

/** Room for one question with its lookups. More needs more memory on that computer (OLLAMA_CONTEXT). */
export const CONTEXT = 32_768;

export interface AdapterReply {
  content: any[];
  stop_reason: string;
  usage: Usage;
  /** Tool calls whose arguments arrived truncated or invalid JSON. */
  cut: string[];
}

export function normalizeThinking(value: unknown): Thinking | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const s = String(value).trim().toLowerCase();
  if (s === 'none' || s === 'off' || s === '0') return 'off';
  if (s === 'med') return 'medium';
  return isThinking(s) ? s : undefined;
}

/** Map a Thinking level onto the internal request body without altering callers that omit it. */
export function withThinking(body: Record<string, any>, level?: Thinking): Record<string, any> {
  if (!level) return body;
  const { thinking: _t, output_config: oldCfg, ...rest } = body;
  if (level === 'off') return { ...rest, ...applyThinking('off') };
  return { ...rest, output_config: { ...(oldCfg ?? {}), effort: level } };
}

const blocksOf = (c: unknown): any[] => typeof c === 'string' ? (c ? [{ type: 'text', text: c }] : []) : Array.isArray(c) ? c : [];
const isSearchTool = (t: any) => /^web_search/.test(t?.type ?? '');
const stripDataPrefix = (data: string) => String(data ?? '').replace(/^data:[^;]+;base64,/, '');

function stripInlineThink(text: string): string {
  return String(text ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function parseArgs(raw: unknown): { ok: true; value: Record<string, unknown> } | { ok: false } {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return { ok: true, value: raw as Record<string, unknown> };
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: {} };
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { ok: true, value: parsed as Record<string, unknown> };
      return { ok: false };
    } catch { return { ok: false }; }
  }
  return { ok: false };
}

/**
 * Translate internal Claude-shaped request into an Ollama `/api/chat` payload.
 * Verified requirements for Gemma 4 (e4b/12b/26b) and Qwen 3.5 (9b):
 * - Always pass `think: false` when thinking is `'off'` so reasoning tokens do not exhaust output budget.
 * - Pass raw base64 images (no `data:` URL prefix).
 * - Map `tool_use` / `tool_result` cleanly and skip hosted `web_search` tool definitions.
 */
export function toOllama(model: string, body: Record<string, any>, opts: AdapterOptions = {}): Record<string, unknown> {
  const messages: Record<string, unknown>[] = [];
  const callNames = new Map<string, string>();
  const systemText = blocksOf(body.system).filter(b => b?.type === 'text' && b.text).map(b => String(b.text)).join('\n\n');
  if (systemText) messages.push({ role: 'system', content: systemText });

  for (const m of body.messages ?? []) {
    const blocks = blocksOf(m.content);
    if (m.role === 'assistant') {
      const texts: string[] = [];
      const toolCalls: Record<string, unknown>[] = [];
      for (const b of blocks) {
        if (b?.type === 'text' && b.text) texts.push(String(b.text));
        else if (b?.type === 'tool_use') {
          if (b.id && b.name) callNames.set(String(b.id), String(b.name));
          const args = parseArgs(b.input);
          toolCalls.push({ function: { name: String(b.name), arguments: args.ok ? args.value : {} } });
        }
        // GPT sealed reasoning / Claude thinking / web_search_tool_result blocks are skipped for Ollama.
      }
      if (texts.length || toolCalls.length) {
        messages.push({ role: 'assistant', content: texts.join('\n'), ...(toolCalls.length ? { tool_calls: toolCalls } : {}) });
      }
      continue;
    }

    const userTexts: string[] = [];
    const userImages: string[] = [];
    const flushUser = () => {
      if (!userTexts.length && !userImages.length) return;
      messages.push({ role: 'user', content: userTexts.join('\n'), ...(userImages.length ? { images: [...userImages] } : {}) });
      userTexts.length = 0;
      userImages.length = 0;
    };

    for (const b of blocks) {
      if (b?.type === 'text' && b.text) {
        userTexts.push(String(b.text));
      } else if (b?.type === 'image' && b?.source?.type === 'base64' && b.source.data) {
        userImages.push(stripDataPrefix(b.source.data));
      } else if (b?.type === 'document') {
        throw new Error('The AI on this computer can’t read PDFs. Copy the text in instead.');
      } else if (b?.type === 'tool_result') {
        flushUser();
        const inner = blocksOf(b.content);
        const toolTextParts: string[] = [];
        const toolImages: string[] = [];
        for (const p of inner) {
          if (p?.type === 'text' && p.text) toolTextParts.push(String(p.text));
          else if (p?.type === 'image' && p?.source?.type === 'base64' && p.source.data) toolImages.push(stripDataPrefix(p.source.data));
          else if (p?.type === 'document') throw new Error('Local Ollama models cannot read raw PDF tool outputs directly.');
        }
        if (b.is_error) toolTextParts.unshift('This did not work:');
        const name = callNames.get(String(b.tool_use_id ?? ''));
        messages.push({
          role: 'tool',
          content: toolTextParts.join('\n') || 'Done.',
          ...(name ? { tool_name: name } : {}),
          ...(toolImages.length ? { images: toolImages } : {}),
        });
      }
    }
    flushUser();
  }

  const tools = (Array.isArray(body.tools) ? body.tools : [])
    .filter((t: any) => t && !isSearchTool(t) && t.name)
    .map((t: any) => ({
      type: 'function',
      function: {
        name: String(t.name),
        description: String(t.description ?? ''),
        parameters: t.input_schema ?? { type: 'object', properties: {} },
      },
    }));

  const effectiveThink = opts.thinking ?? (body.thinking?.type === 'disabled' ? 'off' : body.output_config?.effort ? normalizeThinking(body.output_config.effort) : 'off');
  // A reply never gets more than a quarter of the room, so a long limit meant for a cloud model doesn't push out the question.
  const maxPredict = Math.min(Number(body.max_tokens) || 0, opts.context ? Math.floor(opts.context / 4) : Infinity);
  const options: Record<string, unknown> = {
    // Some models come set to avoid words they have already used. Here they have to copy names and amounts, so that is off.
    ...(opts.context ? { num_ctx: opts.context, presence_penalty: 0, frequency_penalty: 0, repeat_penalty: 1 } : {}),
    ...(maxPredict > 0 ? { num_predict: maxPredict } : {}),
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
  };

  return {
    model,
    stream: false,
    think: effectiveThink !== 'off',
    messages,
    ...(tools.length ? { tools } : {}),
    ...(opts.jsonMode ? { format: 'json' } : {}),
    ...(Object.keys(options).length ? { options } : {}),
    // Left alone, Ollama drops the start of a question that is too long (the rules, the first lookups) and answers from the rest. Refused is better.
    ...(opts.context ? { truncate: false, shift: false } : {}),
  };
}

/**
 * Normalize an Ollama `/api/chat` response into OSMOSIS's canonical shape.
 * Handles both dict and JSON-string tool arguments (varies across Ollama versions and Gemma/Qwen templates).
 */
export function fromOllama(model: string, j: any): AdapterReply {
  const msg = j?.message ?? {};
  const content: any[] = [];
  const cut: string[] = [];
  const cleanedText = stripInlineThink(String(msg.content ?? ''));
  if (cleanedText) content.push({ type: 'text', text: cleanedText });

  const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
  calls.forEach((tc: any, idx: number) => {
    const fn = tc?.function ?? tc ?? {};
    const name = String(fn.name ?? '').trim();
    if (!name) return;
    const id = String(tc?.id || `ollama_${model.replace(/[^a-z0-9]/gi, '_')}_${idx + 1}`);
    const parsed = parseArgs(fn.arguments);
    if (!parsed.ok) cut.push(id);
    content.push({ type: 'tool_use', id, name, input: parsed.ok ? parsed.value : {} });
  });

  const doneReason = String(j?.done_reason ?? '').toLowerCase();
  const hitLimit = doneReason === 'length';
  return {
    content,
    cut,
    stop_reason: hitLimit || cut.length ? 'max_tokens' : content.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
    usage: {
      input_tokens: Math.max(0, Number(j?.prompt_eval_count) || 0),
      output_tokens: Math.max(0, Number(j?.eval_count) || 0),
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
  };
}

/** Translate a canonical request into the target provider's JSON wire format. */
export function translateRequest(provider: ProviderKind, model: string, body: Record<string, any>, opts: AdapterOptions = {}): Record<string, unknown> {
  const normalized = withThinking(body, opts.thinking);
  if (provider === 'openai') return toGpt(model, normalized, opts.account ?? '');
  if (provider === 'ollama') return toOllama(model, normalized, opts);
  const { max_tokens, ...rest } = normalized;
  const cleanMsgs = forClaude(rest.messages ?? []);
  const isSmall = /haiku/i.test(model);
  // Larger Claude models reject thinking.type='disabled'; map 'off' to effort:'low' safely.
  if (!isSmall && rest.thinking?.type === 'disabled') {
    const { thinking: _t, ...without } = rest;
    return { model, ...(max_tokens ? { max_tokens } : {}), ...without, output_config: { effort: 'low', ...(without.output_config ?? {}) }, messages: cleanMsgs };
  }
  return { model, ...(max_tokens ? { max_tokens } : {}), ...rest, messages: cleanMsgs };
}

/** Normalize a provider response back into OSMOSIS's canonical shape. */
export function translateResponse(provider: ProviderKind, model: string, raw: any, account = ''): AdapterReply {
  if (provider === 'openai') {
    const r: GptReply = fromGpt(model, raw, account);
    return { content: r.content, stop_reason: r.stop_reason, usage: r.usage, cut: r.cut };
  }
  if (provider === 'ollama') return fromOllama(model, raw);
  const u = raw?.usage ?? {};
  return {
    content: Array.isArray(raw?.content) ? raw.content : [],
    stop_reason: String(raw?.stop_reason ?? 'end_turn'),
    cut: [],
    usage: {
      input_tokens: Number(u.input_tokens) || 0,
      output_tokens: Number(u.output_tokens) || 0,
      cache_creation_input_tokens: Number(u.cache_creation_input_tokens) || 0,
      cache_read_input_tokens: Number(u.cache_read_input_tokens) || 0,
      ...(u.server_tool_use ? { server_tool_use: u.server_tool_use } : {}),
    },
  };
}

/** A request with no limit on the wait for the first byte except ours: fetch gives up after five minutes, and a computer with no graphics card can take longer than that to read a question. */
export function localRequest(url: string, body: unknown, timeoutMs: number): Promise<{ status: number; text: string }> {
  return new Promise((done, fail) => {
    const u = new URL(url), data = body === undefined ? '' : JSON.stringify(body);
    const req = (u.protocol === 'https:' ? https : http).request(u, { method: data ? 'POST' : 'GET', signal: AbortSignal.timeout(timeoutMs), headers: data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {} }, res => {
      let text = ''; res.setEncoding('utf8'); res.on('data', d => { text += d; }); res.on('end', () => done({ status: res.statusCode ?? 502, text })); res.on('error', fail);
    });
    req.on('error', fail); req.end(data);
  });
}

/** Call an Ollama `/api/chat` server on this computer. status 0: nothing answered at that address; 408: it ran out of time. */
export async function ollamaCall(
  endpoint: string,
  model: string,
  body: Record<string, any>,
  opts: AdapterOptions & { timeoutMs?: number } = {},
): Promise<{ ok: true; reply: AdapterReply } | { ok: false; status: number; text: string }> {
  let payload: Record<string, unknown>;
  try { payload = toOllama(model, body, opts); } catch (e) { return { ok: false, status: 422, text: (e as Error).message }; }
  try {
    const send = (what: unknown) => localRequest(`${endpoint.replace(/\/+$/, '')}/api/chat`, what, opts.timeoutMs ?? 15 * 60_000);
    let r = await send(payload);
    // A small model now and then leaves a bracket out of a long answer, and Ollama turns the whole reply down. Once more, in plain words.
    if (r.status === 500 && /call to tool|tool call|JSON arguments/i.test(r.text)) r = await send({ ...payload, messages: [...(payload.messages as unknown[]), { role: 'user', content: 'That call could not be read. Write the finished answer as plain text now, one short line for each thing, without calling a tool.' }] });
    if (r.status !== 200) return { ok: false, status: r.status, text: r.text };
    return { ok: true, reply: fromOllama(model, JSON.parse(r.text)) };
  } catch (e) {
    return { ok: false, status: ['TimeoutError', 'AbortError'].includes((e as Error)?.name) ? 408 : 0, text: (e as Error)?.message || 'Ollama did not answer.' };
  }
}
