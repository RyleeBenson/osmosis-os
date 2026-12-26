// Whose AI answers for a company. Three cases, kept in company_ai (migration 0095):
//   no row, or no key    Service Road's own AI, as it has always been
//   a key                the company's own OpenAI or Anthropic account answers everything, and that account pays
//   needs_key, no key    a free account before it adds one: no AI at all, and it says so
// On your own server there is a fourth: OLLAMA_MODEL names a model running on your own computer, and it answers for every
// workspace that has no key of its own (localAi below). It never hands anything on to the other three.
// Two rules hold it together:
//  - A company with a key, or that needs one, never falls back to Service Road's AI. A key that is refused or empty is an
//    answer the owner reads, not a reason to spend our money or send their records somewhere they didn't choose.
//  - Every call finds this out for itself (ai.ts claude and terra, builder/model.ts say), from the company the work is for.
//    Requests set that in tenantMiddleware; scheduled jobs and phone lines set it with forCompany before they start.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Env } from './env';
import type { AiModel } from './ai';
import { open } from './seal';
import { CONTEXT, localRequest } from './model-adapter';

export type Provider = 'openai' | 'anthropic';
export type Size = 'small' | 'middle' | 'large';
export const SIZES: Size[] = ['small', 'middle', 'large'];
interface Maker { name: string; url: string; site: string; headers: (key: string) => Record<string, string>; models: Record<Size, { ours: AiModel; id: string; name: string }> }
/**
 * Where each key works and which model does each size. The versions are the ones the app is tested on every day through
 * Azure, so a prompt behaves the same on a company's own account. IDs read from each maker's own pages on 2026-12-23:
 * developers.openai.com/api/docs/models and platform.claude.com/docs/en/about-claude/models/overview.
 */
export const MAKERS: Record<Provider, Maker> = {
  openai: {
    name: 'OpenAI', url: 'https://api.openai.com/v1/responses', site: 'platform.openai.com', headers: key => ({ authorization: `Bearer ${key}` }),
    models: { small: { ours: 'sr-luna', id: 'gpt-6-luna', name: 'GPT-6 Luna' }, middle: { ours: 'sr-sol', id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol' }, large: { ours: 'sr-astra', id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra' } },
  },
  anthropic: {
    name: 'Anthropic', url: 'https://api.anthropic.com/v1/messages', site: 'platform.claude.com', headers: key => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' }),
    models: { small: { ours: 'sr-haiku', id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' }, middle: { ours: 'sr-sonnet', id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' }, large: { ours: 'sr-opus', id: 'claude-opus-5-5', name: 'Claude Opus 5.5' } },
  },
};
/** Where a key is used. On this computer only, a stand-in answers instead (OUTSIDE_TEST_ORIGIN, as for linked tools), so tests never reach the real ones. */
export function makerAt(env: Env, provider: Provider, key: string): { url: string; headers: Record<string, string> } {
  const m = MAKERS[provider], here = /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(String(env.APP_URL ?? '')) ? String((env as any).OUTSIDE_TEST_ORIGIN ?? '') : '';
  return { url: here ? here + new URL(m.url).pathname : m.url, headers: m.headers(key) };
}
export const isProvider = (v: unknown): v is Provider => v === 'openai' || v === 'anthropic';
const SIZE: Record<AiModel, Size> = { 'sr-haiku': 'small', 'sr-luna': 'small', 'sr-sonnet': 'middle', 'sr-sol': 'middle', 'sr-opus': 'large', 'sr-astra': 'large' };

export interface OwnKey { company: string; provider: Provider; key: string; sizes: Size[]; problem: string }
/** The same size of model at the company's own maker, or the next one down when its account can't use that one. */
export function modelAt(own: Pick<OwnKey, 'provider' | 'sizes'>, asked: AiModel): { ours: AiModel; id: string; name: string } {
  const at = SIZES.indexOf(SIZE[asked]), can = SIZES.filter(s => own.sizes.includes(s)), size = [...can].reverse().find(s => SIZES.indexOf(s) <= at) ?? can[0] ?? 'small';
  return MAKERS[own.provider].models[size];
}

// ---------------- which company the work is for ----------------
const scope = new AsyncLocalStorage<{ company: string; at: number; got: Promise<Row | null> | null }>();
/** Everything done inside runs on this company's AI. Work it starts and leaves running keeps it too. */
export const forCompany = <T>(company: string, work: () => T): T => scope.run({ company, at: 0, got: null }, work);

/** The same for the rest of the handler that calls it, where the company is only known part way (ask.ts). It ends with the request. */
export const fromHere = (company: string) => scope.enterWith({ company, at: 0, got: null });

/** The company this work is for, or undefined when nobody has said. */
export const companyHere = () => scope.getStore()?.company;

interface Row { needs_key: number; provider: string; key_sealed: string; key_end: string; sizes: string; problem: string; added_by: string; added_at: string; checked_at: string }
/** needs_key counts only while nothing is paid: the day a free account takes a plan, Service Road's AI is in it (ops/billing.ts). */
export const rowOf = (env: Env, company: string) => env.DB.prepare("SELECT a.*, CASE WHEN b.status='free' THEN a.needs_key ELSE 0 END AS needs_key FROM (SELECT * FROM company_ai WHERE company_id=?) a LEFT JOIN company_billing b ON b.company_id=a.company_id").bind(company).first<Row>();
/** A long build picks up a changed key within this. */
const KEEP = 20_000;
async function mineRow(env: Env): Promise<{ company: string; row: Row | null } | null> {
  const s = scope.getStore();
  // Work that never said whose it is would run on our AI even for a company with its own key. The tests refuse it; live says so and goes on.
  if (!s) { if (process.env.NODE_ENV === 'test') throw new Error('AI asked for without saying which company it is for (forCompany)'); console.error(JSON.stringify({ level: 'ERROR', message: 'ai call with no company', at: new Error().stack?.split('\n').slice(3, 6).join(' ').slice(0, 300) })); return null; }
  if (!s.got || Date.now() - s.at > KEEP) { s.at = Date.now(); s.got = rowOf(env, s.company); s.got.catch(() => { s.got = null; }); }
  return { company: s.company, row: await s.got };
}

/** An AI answer that can't come until the owner does something about their key, or until their maker has room. */
export class KeyTrouble extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
export const isKeyTrouble = (e: unknown): e is KeyTrouble => e instanceof KeyTrouble;
export const WHERE = 'Settings, Your AI key';
export const NO_KEY = `This workspace has no AI yet. An owner can add their own OpenAI or Anthropic key in ${WHERE}. Everything else works without it.`;

/** A model on this server's own computer, through Ollama. Set by whoever runs the server, never by a workspace: the address is one this server calls. */
export interface LocalAi { url: string; model: string; context: number }
export function localAi(env: Env): LocalAi | null {
  const model = String(env.OLLAMA_MODEL ?? '').trim(); if (!model) return null;
  return { url: (String(env.OLLAMA_URL ?? '').trim() || 'http://localhost:11434').replace(/\/+$/, ''), model, context: Math.max(8_192, Number(env.OLLAMA_CONTEXT) || CONTEXT) };
}

/** What went wrong on that computer, in words that say what to do about it. */
export function localTrouble(ai: LocalAi, status: number, said: string): string {
  if (status === 0) return `Ollama isn’t answering at ${ai.url}. Start it on that computer, then try again.`;
  if (status === 408) return `${ai.model} took too long to answer. A smaller model, or a computer with a graphics card, is quicker.`;
  if (status === 422) return said;
  if (status === 404) return `${ai.model} isn’t on that computer yet. Run: ollama pull ${ai.model}`;
  if (/context|exceed|too long/i.test(said)) return `That is more than ${ai.model} can read at once. Ask about less at a time, or give it more room with OLLAMA_CONTEXT.`;
  if (/does not support tools/i.test(said)) return `${ai.model} can’t look things up, so it can’t answer from your records. Pick a model with the tools label on ollama.com.`;
  if (/memory/i.test(said)) return `That computer doesn’t have enough free memory for ${ai.model}. Close some apps or pick a smaller model.`;
  return `${ai.model} stopped with an error. Ollama’s own log says why.`;
}
/** Setting up a company, drafting a view or a calculator: refused before it starts, because a small model gets it wrong after minutes of work. */
export const TOO_BIG = `This needs a bigger AI than the one on your computer. An owner can add an OpenAI or Anthropic key in ${WHERE}. Questions still work without one.`;
/** Whether it would answer now, asked for the owner's screen: is Ollama there, has it the model, can the model look things up. '' when all is well. */
export async function localProblem(ai: LocalAi): Promise<string> {
  try {
    const r = await localRequest(`${ai.url}/api/show`, { model: ai.model }, 4_000); if (r.status !== 200) return localTrouble(ai, r.status, r.text);
    const can = JSON.parse(r.text)?.capabilities; return Array.isArray(can) && !can.includes('tools') ? localTrouble(ai, 400, 'does not support tools') : '';
  } catch { return localTrouble(ai, 0, ''); }
}

/** The company's own key when it has one, null when this server's AI answers (localAi, or the shared one). With none of those it says so. */
export async function ownKey(env: Env): Promise<OwnKey | null> {
  const here = localAi(env), m = await mineRow(env); if (!m?.row) { if (!env.AI_KEY && !here) throw new KeyTrouble(NO_KEY); return null; }   // no AI of the server's own either
  const r = m.row;
  if (!isProvider(r.provider) || !r.key_sealed) { if (!here && (Number(r.needs_key) || !env.AI_KEY)) throw new KeyTrouble(NO_KEY); return null; }
  return { company: m.company, provider: r.provider, key: await open(env, r.key_sealed), sizes: r.sizes.split(',').filter((s): s is Size => SIZES.includes(s as Size)), problem: r.problem };
}
/** Whether this company has its own key, or has to: what it may pick and what it is charged go by this. */
export async function ownAccount(env: Env): Promise<boolean> { const r = (await mineRow(env))?.row; return !!r && (!!r.key_sealed || !!Number(r.needs_key)); }
/** What a screen may know. ours: Service Road's AI. own: the company's key. local: the model on this server's computer. none: no AI at all. */
export interface AiState { mode: 'ours' | 'own' | 'local' | 'none'; free: boolean; provider: Provider | ''; problem: string }
export async function aiState(env: Env, company: string): Promise<AiState> {
  const r = await rowOf(env, company), free = !!Number(r?.needs_key ?? 0) || !env.AI_KEY;
  return r && isProvider(r.provider) && r.key_sealed ? { mode: 'own', free, provider: r.provider, problem: r.problem } : { mode: localAi(env) ? 'local' : free ? 'none' : 'ours', free, provider: '', problem: '' };
}
/** Things Service Road pays for by the use, beside the AI models (speech, the phone assistant, sealed computers). */
export async function isFree(env: Env, company: string): Promise<boolean> { return !!Number((await rowOf(env, company))?.needs_key ?? 0); }

// ---------------- when the maker says no ----------------
/** What went wrong in the owner's words, and whether it stays wrong until someone fixes it. The maker's own reply is never
 *  repeated: OpenAI's starts with part of the key. Null: not about the key or the account. */
export function trouble(provider: Provider, status: number, j: any): { says: string; stays: boolean; status: number } | null {
  const m = MAKERS[provider], code = String(j?.error?.code ?? j?.error?.type ?? ''), said = String(j?.error?.message ?? (typeof j === 'string' ? j : '')).toLowerCase();
  if (status === 402 || code === 'insufficient_quota' || code === 'billing_error' || /credit balance|exceeded your current quota|billing/.test(said)) return { says: `Your ${m.name} account is out of credit, so the AI can’t answer. Add credit at ${m.site}, then press Check again in ${WHERE}.`, stays: true, status: 409 };
  if (status === 401) return { says: `${m.name} didn’t accept your key. It may have been deleted or replaced. Add a new one in ${WHERE}.`, stays: true, status: 409 };
  if (status === 403) return { says: `${m.name} won’t let your key do this. Check what the key is allowed to use at ${m.site}, then press Check again in ${WHERE}.`, stays: true, status: 409 };
  if (status === 404 || code === 'model_not_found') return { says: `Your ${m.name} account can’t use this model yet. Press Check again in ${WHERE}, and the AI uses the ones it can.`, stays: true, status: 409 };
  if (status === 429) return { says: `Your ${m.name} account is at its limit for the minute. Try again shortly, or raise the limit at ${m.site}.`, stays: false, status: 503 };
  if (status >= 500) return { says: `${m.name} isn’t answering right now. Try again in a minute.`, stays: false, status: 503 };
  return null;
}
/** Keep what is wrong where the owner will see it, or clear it once the key answers again. */
export async function note(env: Env, own: OwnKey, problem: string) {
  if (own.problem === problem) return; own.problem = problem;
  await env.DB.prepare('UPDATE company_ai SET problem=?, problem_at=? WHERE company_id=?').bind(problem, problem ? new Date().toISOString() : '', own.company).run().catch(e => console.error('ai key note', e));
}
export async function turnedAway(env: Env, own: OwnKey, status: number, j: any): Promise<KeyTrouble | null> {
  const t = trouble(own.provider, status, j); if (!t) return null;
  if (t.stays) await note(env, own, t.says);
  return new KeyTrouble(t.says, t.status);
}
/** A maker's own words with every key taken out, whole or half hidden: a refusal we don't know goes into an error, and from there to a screen and a log. */
export const keyless = (said: string, key: string) => said.replaceAll(key, '(key)').replace(/\bsk-[\w*.\u2022\u2026-]+/g, '(key)');
/** What the larger Claude models refuse and Azure's callers may still send: thinking can't be switched off on them. */
export function forMaker(own: Pick<OwnKey, 'provider'>, ours: AiModel, body: Record<string, any>): Record<string, any> {
  if (own.provider !== 'anthropic' || SIZE[ours] === 'small' || body.thinking?.type !== 'disabled') return body;
  const { thinking: _, ...rest } = body; return { ...rest, output_config: { effort: 'low', ...(body.output_config ?? {}) } };
}
