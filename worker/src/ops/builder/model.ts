// One metered call to the builder's model, or to the one behind it when the first is full. The most it can cost is set aside first (spend.ts) and the real cost replaces
// it after. The answer is streamed because a long one takes minutes and a plain call would time out.
import type { Usage } from '../../ai';
import { BACKUP, cacheable, isGpt, leadOf, olderOf, overflowOf, shapeOf, type AiModel } from '../../ai';
import { filtered, forClaude, gptCall, type GptReply } from '../../gpt';
import type { Env } from '../../env';
import { forMaker, keyless, makerAt, modelAt, note, ownKey, turnedAway } from '../../company-ai';
import { leftFor, realCost, setAside, settle, release, worstCase } from './spend';

// The builder's first model: Astra since 2026-12-20 (ai.ts LEAD), the Astra before it and then Opus behind it; BUILDER_MODEL picks another without a release.
const FIRST: AiModel = 'sr-opus', ROOM = 32_000, LEAST = 3_000, TRIES = 4;
// ROOM was 64,000 until 2026-12-22: one reply ran to the end of it, took eleven minutes, cost US$2.78 and wrote nothing.
/** Tokens the API adds around tools, and pictures (counted by size, not bytes). */
const EXTRA = 3_000, PER_PICTURE = 6_000;
export interface Talk { system: string; tools: any[]; messages: any[]; known: number; counted: number }
export interface Turn { content: any[]; stop: string; usage: Usage; cost: number; /** Tool calls that arrived broken or cut short: never run. */ cut: string[] }
export const newTalk = (system: string, tools: any[], first: any): Talk => ({ system, tools, messages: [{ role: 'user', content: first }], known: 0, counted: 0 });

/** Who looks at a lifted picture and says what is wrong with it. Astra did until 2026-12-24, and it was over a third of a site's bill. Scored on 26 pictures with known
 *  answers, Sol passed and failed the same ones for a quarter of the price; Luna let a face and a second car through, so nothing smaller. */
export const lookerOf = (env: { AI_LEAD?: string }): AiModel => leadOf(env, 'sr-sonnet');
/** Bytes of words. A picture's own bytes are not words: it is counted by PER_PICTURE, or one watched film looks like a novel. */
const size = (x: unknown) => new TextEncoder().encode(JSON.stringify(x, (_, v) => v?.type === 'image' && v.source?.type === 'base64' ? { type: 'image' } : v)).length;
const pictures = (x: unknown) => (JSON.stringify(x).match(/"type":"image"/g) ?? []).length;
/** Azure takes 50 pictures in one request, everything said before included (learn.microsoft.com quotas-limits, read 2026-12-23; a site's build was
 *  stopped by it the same day at its 27th step). Well before that the oldest are let go, many at once, so what is kept between calls is
 *  thrown away rarely (each time costs a whole rereading: a third of the fourth test site's bill). What came first stays, the owner's own photos or files, and so does what it was just shown. */
export const PICTURES_MOST = 44, PICTURES_KEPT = 10;
const GONE = { type: 'text', text: '(A picture from earlier. It isn’t shown any more: look again if you need it.)' };
export function letGo(t: Talk): number {
  const all = pictures(t.messages); if (all <= PICTURES_MOST) return 0; let left = all, n = 0;
  const swap = (b: any): any => b?.type === 'image' && left > PICTURES_KEPT ? (left--, n++, GONE) : b?.type === 'tool_result' && Array.isArray(b.content) ? { ...b, content: b.content.map(swap) } : b;
  for (let i = 1; i < t.messages.length - 1 && left > PICTURES_KEPT; i++) { const m = t.messages[i]; if (m.role === 'user' && Array.isArray(m.content)) t.messages[i] = { ...m, content: m.content.map(swap) }; }
  return n;
}
/** The most tokens the next call can read: what the last one counted, plus every byte added since. */
export function bound(t: Talk) { const fresh = t.messages.slice(t.counted); return t.known + size(fresh) + pictures(fresh) * PER_PICTURE + (t.counted ? 500 : size([t.system, t.tools]) + EXTRA); }

export async function say(env: Env, db: D1Database, month: string, build: string, t: Talk, effort: 'low' | 'medium' | 'high', first: AiModel = env.BUILDER_MODEL && env.BUILDER_MODEL in BACKUP ? env.BUILDER_MODEL as AiModel : leadOf(env, FIRST)): Promise<Turn> {
  // dep: the deployment asked: the model's own, its US data zone copy once the first says it is full (ai.ts OVERFLOW), or the model before it (OLDER).
  // On the company's own key there is no copy and no backup: it answers or says why, and its cost is theirs (settle, mine).
  const own = await ownKey(env), mine = own ? modelAt(own, first) : null, at = own ? makerAt(env, own.provider, own.key) : undefined;
  if (mine) first = mine.ours;
  let model = first, spare: AiModel | null = own ? null : BACKUP[first], dep: string = first, over = own ? null : overflowOf(env, first), older = own ? null : olderOf(env, first);
  const swap = (why: string) => {
    const to = why !== 'filtered' && older || spare!;
    console.warn(JSON.stringify({ level: 'WARN', message: 'ai backup used', model: dep, why, used: to, build }));
    if (to === older) { dep = to; older = over = null; return; }
    model = spare!; spare = null; dep = model; over = overflowOf(env, model); older = olderOf(env, model);
  };
  // When the backup can't answer either, both are having a bad minute: back to the first, three more goes with longer waits. A build
  // that had been going well was stopped 32 seconds after the first hiccup (2026-12-24).
  let again = 0; const back = async () => { if (again >= 3) return false; again++; model = first; spare = older = null; dep = first; over = own ? null : overflowOf(env, first); await wait(again + 1); return true; };
  letGo(t);
  for (let attempt = 0; ; attempt++) {
    const most = bound(t), left = await leftFor(db, build), gpt = isGpt(model);
    let room = ROOM; while (room > LEAST && worstCase(dep, most, 0, room) > left) room = Math.max(LEAST, Math.floor(room * 0.7));
    const hold = await setAside(db, month, build, 'ai', worstCase(dep, most, 0, room));
    const body = { max_tokens: room, stream: true, output_config: { effort }, ...cacheable({ system: t.system, tools: t.tools, messages: t.messages }) };
    let r: Response | null = null, g: GptReply | null = null, status = 200, text = '';
    try {
      if (gpt) { const x = await gptCall(env, shapeOf(model, dep), body, 30_000, 240_000, mine?.id ?? dep, at); if (x.ok) g = x.reply; else { status = x.status; text = x.text; } }
      else {
        r = await fetch(at?.url ?? `${env.AI_ENDPOINT}/anthropic/v1/messages`, { method: 'POST', signal: AbortSignal.timeout(600_000), headers: { 'content-type': 'application/json', ...(at?.headers ?? { 'x-api-key': env.AI_KEY, 'anthropic-version': '2023-06-01' }) },
          body: JSON.stringify({ ...(own ? forMaker(own, model, body) : body), model: mine?.id ?? dep, messages: forClaude(body.messages) }) });
        if (!r.ok) { status = r.status; text = await r.text().catch(() => ''); }
      }
    } catch (e) { if (attempt + 1 >= TRIES) { if (await back()) continue; throw new Error('The AI could not be reached.'); } if (attempt && (older || spare)) swap('no reply'); await wait(attempt); continue; }   // it may have run: what was set aside stays counted
    if (status !== 200) {
      const why = (own ? keyless(text, own.key) : text).slice(0, 300);
      await release(db, hold, `${status}`);             // refused before it ran
      let j: any = null; try { j = JSON.parse(text); } catch { /* not ours to read */ }
      if (own) { const no = await turnedAway(env, own, status, j ?? text); if (no && (no.status !== 503 || attempt + 1 >= TRIES)) throw no; }
      if (gpt && spare && filtered(status, j)) { swap('filtered'); continue; }
      // Full: the same model's data zone copy first, at once. It costs about the same, the backup twice as much.
      if (status === 429 && over) { console.warn(JSON.stringify({ level: 'WARN', message: 'ai overflow used', model, used: over, build })); dep = over; over = null; attempt--; continue; }
      if (status === 404 && dep !== model && (older || spare) && attempt + 1 < TRIES) { swap(`${dep} is not there`); continue; }
      // Another model reads the whole conversation afresh, and it goes on the company's building: one short wait first.
      if ((status === 429 || status >= 500) && attempt + 1 < TRIES) { if (attempt && (older || spare)) swap(`${status}`); else await wait(attempt); continue; }
      if ((status === 429 || status >= 500) && await back()) continue;
      console.warn(JSON.stringify({ level: 'WARN', message: 'ai refused', model: dep, status, why, build })); throw new Error(status === 429 ? 'The AI is busy right now.' : own ? `The AI refused the request (${status}): ${why}` : `The AI could not take the last step (${status}). What is made so far is kept.`);
    }
    const got = g ? { ...g, stop: g.stop_reason } : await read(r!).catch(() => null);
    if (!got) { if (attempt + 1 >= TRIES) throw new Error('The AI stopped part way through.'); await wait(attempt); continue; }   // cut off: stays counted
    const cost = realCost(dep, got.usage), u: Usage = got.usage;
    await settle(db, hold, cost, `${mine ? `own key, ${mine.id}: ` : dep === first && !env.BUILDER_LEAD ? '' : `${dep}: `}in ${u.input_tokens}, kept ${u.cache_creation_input_tokens ?? 0}, reread ${u.cache_read_input_tokens ?? 0}, out ${u.output_tokens}`, !!own);
    if (own) await note(env, own, '');
    t.known = u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + u.output_tokens;
    t.messages.push({ role: 'assistant', content: got.content }); t.counted = t.messages.length;
    return { content: got.content, stop: got.stop, usage: u, cost, cut: got.cut };
  }
}
const wait = (n: number) => new Promise(res => setTimeout(res, 2500 * 2 ** n));

/** Put a streamed answer back together. Throws when the stream ends before its last event. */
export async function read(r: Response): Promise<{ content: any[]; stop: string; usage: Usage; cut: string[] }> {
  const content: any[] = [], cut: string[] = [], json: string[] = []; let usage: any = {}, stop = '', done = false, rest = '';
  const take = (line: string) => {
    if (!line.startsWith('data:')) return;
    const e = JSON.parse(line.slice(5));
    if (e.type === 'error') throw new Error(e.error?.message ?? 'stream error');
    if (e.type === 'message_start') usage = { ...e.message.usage };
    else if (e.type === 'content_block_start') { content[e.index] = { ...e.content_block }; json[e.index] = ''; }
    else if (e.type === 'content_block_delta') {
      const b = content[e.index], d = e.delta;
      if (d.type === 'text_delta') b.text = (b.text ?? '') + d.text; else if (d.type === 'thinking_delta') b.thinking = (b.thinking ?? '') + d.thinking;
      else if (d.type === 'signature_delta') b.signature = (b.signature ?? '') + d.signature; else if (d.type === 'input_json_delta') json[e.index] += d.partial_json;
    } else if (e.type === 'content_block_stop' && content[e.index]?.type === 'tool_use') { try { content[e.index].input = json[e.index] ? JSON.parse(json[e.index]) : {}; } catch { content[e.index].input = {}; cut.push(content[e.index].id); } }
    else if (e.type === 'message_delta') { stop = e.delta.stop_reason ?? stop; usage = { ...usage, ...Object.fromEntries(Object.entries(e.usage ?? {}).filter(([, v]) => v !== null)) }; }
    else if (e.type === 'message_stop') done = true;
  };
  const dec = new TextDecoder();
  for await (const chunk of r.body as any) { rest += dec.decode(chunk, { stream: true }); const lines = rest.split('\n'); rest = lines.pop()!; lines.forEach(take); }
  if (rest) take(rest);
  if (!done) throw new Error('cut off');
  return { content, stop, usage, cut };
}
