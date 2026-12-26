// Model access on Azure AI Foundry (billed to Azure credits). Which seat uses which: worker/src/ops/seats.ts.
// Rylee, 2026-12-17: every size has one model that answers and one behind it for when the first is full (BACKUP below).
//   large   sr-opus   claude-opus-5-5   ($4 / $20 per M)     sr-astra  gpt-6.3-astra  ($8 / $40)
//   middle  sr-sonnet claude-sonnet-5-5 ($2 / $10 per M)     sr-sol    gpt-6.2-sol    ($2 / $10)
//   small   sr-haiku  claude-haiku-5-5  ($0.10 / $0.50)      sr-luna   gpt-6-luna     ($0.10 / $0.50)
//   sr-terra gpt-6.1-terra: plain text only ($1 / $5)
// Since 2026-12-20 the right-hand column leads. Since 2026-12-24 the OpenAI model before it is asked next (OLDER) and the left column last.
import { filtered, forClaude, gptCall } from './gpt';
import type { Env } from './env';
import { ollamaCall } from './model-adapter';
import { forMaker, keyless, KeyTrouble, localAi, localTrouble, makerAt, modelAt, note, ownKey, TOO_BIG, turnedAway, type LocalAi, type OwnKey } from './company-ai';

// read: what a cached token costs as a share of the input price (Anthropic's pricing page, checked 2026-12-15; the GPT ones
// from Azure's price list and OpenAI's page, checked 2026-12-17). A cache write is 1.25x for all of them.
// long: a GPT request that reads more than this is billed at double the input price and 1.5x the output price.
const LONG = 272_000;
export const PRICES: Record<string, { in: number; out: number; read?: number; long?: number }> = {
  'sr-sol': { in: 2, out: 10, read: 0.05, long: LONG }, 'sr-astra': { in: 8, out: 40, read: 0.05, long: LONG }, 'sr-luna': { in: 0.10, out: 0.50, long: LONG },
  'sr-haiku': { in: 0.10, out: 0.50 }, 'sr-sonnet': { in: 2, out: 10, read: 0.05 }, 'sr-opus': { in: 4, out: 20, read: 0.05 }, 'sr-terra': { in: 1, out: 5 },
  // The US data zone copies (OVERFLOW below). Azure's retail price list has no Claude rows to read, and Microsoft's 2026 Foundry
  // pricing update puts data zone at about a tenth over Global: counted at 1.1x so a build is never billed under what it cost.
  'sr-opus-dz': { in: 4.4, out: 22, read: 0.05 }, 'sr-haiku-dz': { in: 0.11, out: 0.55 },
  'sr-astra-dz': { in: 8.8, out: 44, read: 0.05, long: LONG }, 'sr-sol-dz': { in: 2.2, out: 11, read: 0.05, long: LONG }, 'sr-luna-dz': { in: 0.11, out: 0.55, long: LONG },
  // The models before (OLDER below): the same prices as the ones they stand behind (Azure's retail price list, read 2026-12-24).
  'sr-astra-62': { in: 8, out: 40, read: 0.05, long: LONG }, 'sr-sol-61': { in: 2, out: 10, read: 0.05, long: LONG },
};
export type AiModel = 'sr-haiku' | 'sr-sonnet' | 'sr-opus' | 'sr-sol' | 'sr-astra' | 'sr-luna';
export const isGpt = (m: string) => m === 'sr-sol' || m === 'sr-astra' || m === 'sr-luna';
/** Who answers when a model is full, down, or won't read the request. Same size, other company, so one can't take both out. */
export const BACKUP: Record<AiModel, AiModel> = { 'sr-opus': 'sr-astra', 'sr-astra': 'sr-opus', 'sr-sol': 'sr-sonnet', 'sr-sonnet': 'sr-sol', 'sr-haiku': 'sr-luna', 'sr-luna': 'sr-haiku' };

/**
 * Same model, more room. Azure counts a Claude deployment's allowance per subscription across every region (sr-opus has the
 * 157,000 a minute Azure gives this subscription, checked 2026-12-20), but the US data zone has an allowance of its own:
 * sr-opus-dz (52,000) and sr-haiku-dz (45,000) on sr-solutions-ai. A request the global one turns away for being full goes there
 * at once, before any wait and before the other company's model (Astra costs twice Opus). Pay per use, nothing monthly.
 * AI_OVERFLOW=off turns it off without a release, e.g. if a data zone deployment is removed.
 */
export const OVERFLOW: Partial<Record<AiModel, string>> = { 'sr-opus': 'sr-opus-dz', 'sr-haiku': 'sr-haiku-dz', 'sr-astra': 'sr-astra-dz', 'sr-sol': 'sr-sol-dz', 'sr-luna': 'sr-luna-dz' };

/**
 * The OpenAI model before the one that leads, with an allowance of its own: gpt-6.2-astra behind Astra, gpt-6.1-sol behind Sol.
 * Asked when the first (and its data zone copy) is full or down, before Claude: Azure's credits pay for OpenAI models, while Claude
 * is billed to us as real money (Rylee, 2026-12-24). A request Azure's filter stopped skips it, since the same filter reads it there.
 * Luna has none: Haiku behind it costs a few dollars a month. AI_OLDER=off skips it without a release.
 */
export const OLDER: Partial<Record<AiModel, string>> = { 'sr-astra': 'sr-astra-62', 'sr-sol': 'sr-sol-61' };
export const olderOf = (env: { AI_OLDER?: string }, model: string): string | null => env.AI_OLDER === 'off' ? null : OLDER[model as AiModel] ?? null;
/** Whose sealed reasoning a reply holds: the older model's own, never passed off as the first one's. A data zone copy is the same model. */
export const shapeOf = (model: AiModel, dep: string) => dep === OLDER[model] ? dep : model;

/**
 * Who leads (Rylee, 2026-12-20): the OpenAI models on Azure answer first at every size, the Claude models are their backups.
 * Code everywhere still names the Claude size it wants (sr-opus for setup and building, sr-haiku for small jobs); this turns
 * that into the OpenAI model of the same size, and BACKUP turns it back when the OpenAI one is full, down or filtered.
 * AI_LEAD=claude puts Claude in front again without a release. Web search follows the same order (searchLead, AI_SEARCH).
 */
export const LEAD: Partial<Record<AiModel, AiModel>> = { 'sr-opus': 'sr-astra', 'sr-sonnet': 'sr-sol', 'sr-haiku': 'sr-luna' };
export const leadOf = (env: { AI_LEAD?: string }, model: AiModel): AiModel => env.AI_LEAD === 'claude' ? model : LEAD[model] ?? model;
/** Room the OpenAI models get at the least: their thinking counts inside the output, so a small cap meant for a short Claude reply cuts them off. */
export const GPT_ROOM = 16_000;
export const overflowOf = (env: { AI_OVERFLOW?: string }, model: string): string | null => env.AI_OVERFLOW === 'off' ? null : OVERFLOW[model as AiModel] ?? null;

// Each web search is billed on top of its tokens: Claude's US$10 per 1,000 (its web search tool page, checked 2026-12-17), Microsoft's
// behind the OpenAI models US$14 per 1,000 (Azure's retail price list, "Grounding with Bing" Search Transactions, checked 2026-12-24).
export const SEARCH_USD = { claude: 0.01, gpt: 0.014 };
/** Who searches the web: the OpenAI models first, Claude behind them for when they are down (Rylee, 2026-12-24). AI_SEARCH=claude turns it back without a release. */
export const searchLead = (env: { AI_LEAD?: string; AI_SEARCH?: string }, model: AiModel): AiModel => env.AI_SEARCH === 'claude' ? model : leadOf(env, model);
export interface Usage { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; server_tool_use?: { web_search_requests?: number } | null }
/** what: which step the call was for, when the caller says (setup keeps its cost by step). */
/** usd is what Service Road pays. A call on the company's own key is listed with its tokens and costs nothing here (own). */
export interface Meter { usd: number; calls: { own?: boolean; model: string; in: number; out: number; cacheWrite?: number; cacheRead?: number; usd?: number; what?: string }[] }
export const newMeter = (): Meter => ({ usd: 0, calls: [] });
/** Millionths of a US dollar for one call's tokens. */
export function tokenCost(model: string, u: Usage) {
  const p = PRICES[model]; if (!p) throw new Error(`No price for ${model}`);
  const wrote = u.cache_creation_input_tokens ?? 0, read = u.cache_read_input_tokens ?? 0, long = !!p.long && u.input_tokens + wrote + read > p.long;
  return (u.input_tokens + wrote * 1.25 + read * (p.read ?? 0.1)) * p.in * (long ? 2 : 1) + u.output_tokens * p.out * (long ? 1.5 : 1);
}
function charge(m: Meter, model: string, u: Usage) {
  const wrote = u.cache_creation_input_tokens ?? 0, read = u.cache_read_input_tokens ?? 0;
  const usd = tokenCost(model, u) / 1e6 + (u.server_tool_use?.web_search_requests ?? 0) * SEARCH_USD[/^sr-(astra|sol|luna)/.test(model) ? 'gpt' : 'claude']; m.usd += usd;
  m.calls.push({ model, usd, in: u.input_tokens, out: u.output_tokens, ...(wrote || read ? { cacheWrite: wrote, cacheRead: read } : {}) });
}

/**
 * Mark a tool loop's request for prompt caching: the tool list, the system prompt, and the conversation so far.
 * Each round of a multi-step question then re-reads the earlier part from cache instead of paying for it again.
 * Uses 3 of the 4 breakpoints the API allows. Below the model's minimum prefix the marks are ignored, not an error.
 * Returns a new body; the caller's messages are not changed.
 */
export function cacheable(body: { system?: string; tools?: any[]; messages: any[] } & Record<string, unknown>) {
  const mark = { type: 'ephemeral' };
  const tools = body.tools?.length ? body.tools.map((t, i, a) => i === a.length - 1 ? { ...t, cache_control: mark } : t) : body.tools;
  const system = typeof body.system === 'string' && body.system ? [{ type: 'text', text: body.system, cache_control: mark }] : body.system;
  const messages = body.messages.map((m, i, a) => {
    if (i !== a.length - 1) return m;
    const content = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : [...m.content];
    content[content.length - 1] = { ...content[content.length - 1], cache_control: mark };
    return { ...m, content };
  });
  return { ...body, ...(tools ? { tools } : {}), ...(system ? { system } : {}), messages };
}

/**
 * One call on the company's own OpenAI or Anthropic account. Same words, same size of model, no backup: nothing here ever
 * moves to Service Road's AI. What is wrong with the key or the account comes back in plain words (company-ai.ts trouble).
 */
async function onOwnKey(env: Env, own: OwnKey, meter: Meter, asked: AiModel, body: Record<string, any>) {
  const m = modelAt(own, asked), at = makerAt(env, own.provider, own.key); let last: KeyTrouble | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    let status = 200, retry: string | null = null, j: any = null, out: { content: any[]; stop_reason: string; usage: Usage } | null = null;
    try {
      if (own.provider === 'openai') {
        const g = await gptCall(env, m.ours, { ...body, max_tokens: Math.max(Number(body.max_tokens) || 0, GPT_ROOM) }, 30_000, 60_000, m.id, at);
        if (g.ok) out = g.reply; else { status = g.status; retry = g.retryAfter; try { j = JSON.parse(g.text); } catch { j = g.text; } }
      } else {
        const r = await fetch(at.url, { method: 'POST', headers: { 'content-type': 'application/json', ...at.headers }, body: JSON.stringify({ ...forMaker(own, m.ours, body), model: m.id, messages: forClaude(body.messages) }) });
        status = r.status; retry = r.headers.get('retry-after'); j = await r.json().catch(() => null); if (r.ok) out = j;
      }
    } catch (e) { console.warn(JSON.stringify({ level: 'WARN', message: 'own key: no reply', provider: own.provider, why: String((e as Error)?.name) })); status = 504; }
    if (out) {
      const u = out.usage; meter.calls.push({ own: true, model: m.id, usd: 0, in: u.input_tokens, out: u.output_tokens, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0 });
      await note(env, own, ''); return out;
    }
    last = await turnedAway(env, own, status, j);
    if (!last) throw new Error(`${m.id} ${status}: ${keyless(JSON.stringify(j) ?? '', own.key).slice(0, 300)}`);
    if (last.status !== 503 || attempt === 2) break;   // out of credit, refused: asking again changes nothing
    await new Promise(res => setTimeout(res, Math.min(Number(retry) * 1000 || 1500 * (attempt + 1), 8000)));
  }
  throw last!;
}

/** One call to the model on this server's own computer. Nothing here goes on to a maker or to a shared key: what it can't do, it says. */
async function onThisComputer(ai: LocalAi, meter: Meter, body: Record<string, any>) {
  if ((body.tools ?? []).some((t: any) => /^web_search/.test(t?.type ?? ''))) throw new KeyTrouble('The AI on this computer can’t search the web.', 422);
  const r = await ollamaCall(ai.url, ai.model, body, { context: ai.context, thinking: 'off', temperature: 0.2 });
  if (!r.ok) throw new KeyTrouble(localTrouble(ai, r.status, r.text), r.status === 422 ? 422 : 503);
  const u = r.reply.usage; meter.calls.push({ own: true, model: ai.model, usd: 0, in: u.input_tokens, out: u.output_tokens });
  return r.reply;
}

export const AI_BUSY = 'The AI is busy right now. Try again in a minute.';
/**
 * One call to a model, in Claude's message shape whichever one it is (gpt.ts turns it around for the GPT ones).
 * The limit on each Claude deployment is fresh (uncached) input tokens a minute, shared by every company (sr-opus 157,000,
 * the most Azure gives this subscription; measured 2026-12-16), and a refusal says how long to wait. A short wait is waited
 * out. When a model is full for longer than that, or down, the older OpenAI model and then its backup finish the job: an owner's build or answer should
 * not fail because another company is busy. A web search goes the same way: each company's models bring their own search tool
 * (gpt.ts searchTool), and a search that moves over starts again there, since neither can read what the other's found.
 * small: never a bigger model than the one asked for, even when it is full (the AI inside a company's built tools).
 */
export async function claude(env: Env, meter: Meter, model: AiModel, body: Record<string, unknown>, o: { small?: boolean } = {}) {
  const own = await ownKey(env); if (own) return onOwnKey(env, own, meter, model, body);
  const here = localAi(env); if (here) return onThisComputer(here, meter, body);
  const searches = ((body.tools as any[]) ?? []).some(t => /^web_search/.test(t?.type ?? ''));
  model = searches ? searchLead(env, model) : leadOf(env, model);
  // Claude searching first (AI_SEARCH=claude) keeps its old backup: the next size up, never an OpenAI model.
  let spare: AiModel | null = searches && !isGpt(model) ? model === 'sr-haiku' && !o.small ? 'sr-sonnet' : null : BACKUP[model];
  // dep: the deployment asked: the model's own, its data zone copy when the first is full (OVERFLOW), or the model before it (OLDER).
  let dep: string = model, over = overflowOf(env, model), older = olderOf(env, model);
  /** On to the next one: the older OpenAI model first, then the other company's. A filtered request goes straight to the other company. */
  const swap = (why: string) => {
    // A search on the small model tries the larger OpenAI one before Claude, which is billed as real money. Never inside a built tool (small).
    if (searches && model === 'sr-luna' && !o.small && why !== 'filtered') {
      console.warn(JSON.stringify({ level: 'WARN', message: 'ai backup used', model: dep, why, used: 'sr-sol' }));
      model = dep = 'sr-sol'; over = overflowOf(env, model); older = olderOf(env, model); return;
    }
    const to = why !== 'filtered' && older || spare!;
    console.warn(JSON.stringify({ level: 'WARN', message: 'ai backup used', model: dep, why, used: to }));
    if (to === older) { dep = to; older = over = null; return; }
    model = spare!; spare = null; dep = model; over = overflowOf(env, model); older = olderOf(env, model);
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    const gpt = isGpt(model);
    let status = 200, retry: string | null = null, j: any = null, out: { content: any[]; stop_reason: string; usage: Usage } | null = null;
    try {
      if (gpt) {
        // The small one stalls now and then, before or part way through a reply (2 of 60 on 2026-12-17): its backup is quick and as cheap, so it is not waited for.
        const roomy = { ...body, max_tokens: Math.max(Number(body.max_tokens) || 0, GPT_ROOM) };
        // A search is quiet while it reads, so it gets longer.
        const g = await (searches ? gptCall(env, shapeOf(model, dep), roomy, 20_000, 45_000, dep) : model === 'sr-luna' ? gptCall(env, model, roomy, 8_000, 10_000, dep) : gptCall(env, shapeOf(model, dep), roomy, dep === OLDER[model] ? 10_000 : 15_000, 60_000, dep));
        if (g.ok) out = g.reply; else { status = g.status; retry = g.retryAfter; try { j = JSON.parse(g.text); } catch { j = g.text; } }
      } else {
        const r = await fetch(`${env.AI_ENDPOINT}/anthropic/v1/messages`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': env.AI_KEY, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ ...body, model: dep, messages: forClaude(body.messages as any[]) }),
        });
        status = r.status; retry = r.headers.get('retry-after'); j = await r.json().catch(() => null); if (r.ok) out = j;
      }
    } catch (e) { if (!older && !spare) throw e; swap('no reply'); attempt = -1; continue; }
    if (out) { charge(meter, dep, out.usage); return out; }
    if (status === 429 && over) {
      console.warn(JSON.stringify({ level: 'WARN', message: 'ai overflow used', model, used: over }));
      dep = over; over = null; attempt = -1; continue;
    }
    if (status === 404 && dep !== model && (older || spare)) { swap(`${dep} is not there`); attempt = -1; continue; }
    if (status === 429 || status >= 500) {
      const wait = Number(retry) * 1000 || 1500 * (attempt + 1);
      if ((older || spare) && (attempt > 0 || (status === 429 && wait > 5000))) { swap(status === 429 ? `full, ${Math.round(wait / 1000)} s` : `error ${status}`); attempt = -1; continue; }
      if (attempt < 2) await new Promise(res => setTimeout(res, Math.min(wait, 8000)));
      continue;
    }
    if (gpt && spare && filtered(status, j)) { swap('filtered'); attempt = -1; continue; }
    throw new Error(`${model} ${status}: ${JSON.stringify(j).slice(0, 300)}`);
  }
  throw Object.assign(new Error(AI_BUSY), { status: 503 });
}

/**
 * Ask for one tool call and only take it when it is finished. The large model always thinks first and its thinking
 * counts inside max_tokens, so a small cap ends the reply part way: the tool input then parses, but with whole parts
 * missing (a view with no blocks, 2026-12-16). A reply that stopped at the cap is never used; it is asked again with
 * twice the room, unless the first one took so long that a second would outlast the request (the ingress gives up at 240 s).
 */
export async function toolAnswer(env: Env, meter: Meter, model: AiModel, p: { system: string; tool: { name: string } & Record<string, unknown>; ask: string | any[]; maxTokens?: number; effort?: 'low' | 'medium' | 'high' }) {
  if (!await ownKey(env) && localAi(env)) throw new KeyTrouble(TOO_BIG, 422);   // these ask for more writing, in a stricter shape, than a small model gets right
  const t0 = Date.now(), again = `Call the ${p.tool.name} tool with your answer.`; let max = p.maxTokens ?? 8000, stop = '';
  // The instructions and the tool are the same for every ask of a kind: cached, they stop counting against the limit.
  const system = [{ type: 'text', text: p.system, cache_control: { type: 'ephemeral' } }];
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt && Date.now() - t0 > 100_000) break;
    const r = await claude(env, meter, model, { max_tokens: max, system, tools: [p.tool], tool_choice: { type: 'auto' }, ...(p.effort ? { output_config: { effort: p.effort } } : {}), messages: [{ role: 'user', content: attempt ? typeof p.ask === 'string' ? `${p.ask}\n\n${again}` : [...p.ask, { type: 'text', text: again }] : p.ask }] });
    stop = r.stop_reason;
    if (stop === 'max_tokens') { max *= 2; continue; }
    const d = r.content.find((x: any) => x.type === 'tool_use')?.input ?? null;
    if (d) return { d: d as any, stop };
  }
  return { d: null as any, stop };
}
/** A build that failed, in the log where Service Road can find it: what, whose, why. Never the person's words or names. */
export function logBuildFailed(p: { what: string; company: string; why: string; ms: number; usd: number }) {
  console.error(JSON.stringify({ level: 'ERROR', message: 'build failed', ...p, why: p.why.replace(/"[^"]*"/g, '"…"').slice(0, 300), usd: +p.usd.toFixed(4) }));
}

/** Plain-text completion on gpt-6.1-terra; used for the short daily brief and as a fallback. */
export async function terra(env: Env, meter: Meter, instructions: string, input: string, maxTokens = 800) {
  if (await ownKey(env) || localAi(env)) { const r = await claude(env, meter, 'sr-sonnet', { max_tokens: Math.max(maxTokens, 4000), system: instructions, messages: [{ role: 'user', content: input }] }); return r.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join(''); }
  const r = await fetch(`${env.AI_OPENAI_ENDPOINT}/openai/v1/responses`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'api-key': env.AI_KEY },
    body: JSON.stringify({ model: 'sr-terra', instructions, input, max_output_tokens: maxTokens }),
  });
  const j = await r.json() as any;
  if (!r.ok) throw new Error(`terra ${r.status}: ${JSON.stringify(j).slice(0, 300)}`);
  charge(meter, 'sr-terra', { input_tokens: j.usage?.input_tokens ?? 0, output_tokens: j.usage?.output_tokens ?? 0 });
  return (j.output ?? []).flatMap((o: any) => o.content ?? []).filter((c: any) => c.type === 'output_text').map((c: any) => c.text).join('');
}
