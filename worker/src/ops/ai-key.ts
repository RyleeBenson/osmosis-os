// The company's own AI key (Rylee, 2026-12-23): an owner adds an OpenAI or Anthropic key and OSMO runs on their account, at
// their cost. Which AI answers is decided in ../company-ai.ts; this is the owner's side of it.
//  - The key is encrypted before it is kept (connectors/mailbox.ts seal, the same as mailbox and tool sign-ins). It is never
//    sent back to a screen, written to a log or put in an export: only its maker and last four characters are.
//  - It is tried before it is kept, one tiny question to each size of model, so a dead or empty key is found out here.
//  - Owners only, never while previewing another role. Adding, replacing, checking and removing are on the record.
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Env, User } from '../env';
import { need, type Tenant } from './tenant';
import { aiState, isProvider, localAi, localProblem, makerAt, MAKERS, modelAt, rowOf, SIZES, trouble, type Provider, type Size } from '../company-ai';
import { open, seal } from '../seal';
import { gptCall } from '../gpt';
import { hasRoom } from '../limits';
import { platformAudit, type PlatformEvent } from '../platform-audit';
import { logEvent } from './timeline';
import { isGuest } from '../guest';
import { isSandbox } from '../sandbox-scope';
import { AGENT } from '../brand.ts';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const aiKey = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nowIso = () => new Date().toISOString();
aiKey.onError((e: any, c) => { if (!e.status) throw e; return c.json({ error: e.message }, e.status); });

/** Who may add one: a free account always, others when AI_KEY_COMPANIES names them ('all' or company ids). A key already added
 *  keeps working whatever this says, because taking it away would move the company onto our AI without asking. */
export const keysOpen = (env: Env, t: Tenant) => { const on = String(env.AI_KEY_COMPANIES ?? '').split(',').map(x => x.trim()); return !!t.free || on.includes('all') || on.includes(t.company.id); };

/** What was pasted, or why it can't be one. A sign-in to someone's Claude plan is not a key: Anthropic only allows those in its own apps. */
export function readKey(provider: Provider, v: unknown): string {
  const key = String(v ?? '').replace(/[\s\u200b-\u200d\ufeff]/g, ''), m = MAKERS[provider];
  if (!key) throw fail(`Paste your ${m.name} key.`);
  if (/^sk-ant-(oat|ort|sid)/.test(key)) throw fail('That is a sign-in to a Claude plan, which Anthropic only allows in its own apps. Make an API key at platform.claude.com and paste that.');
  if (/^sk-(ant-)?admin/.test(key)) throw fail(`That is an admin key, which can change your whole ${m.name} account. Make an ordinary API key and paste that.`);
  if (provider === 'openai' && key.startsWith('sk-ant-')) throw fail('That is an Anthropic key. Pick Anthropic, then paste it again.');
  if (provider === 'anthropic' && /^sk-(?!ant-)/.test(key)) throw fail('That looks like an OpenAI key. Pick OpenAI, then paste it again.');
  if (!(provider === 'anthropic' ? /^sk-ant-[\w-]{20,300}$/ : /^sk-[\w-]{20,300}$/).test(key)) throw fail(`That doesn’t look like a whole ${m.name} key. Copy it again from ${m.site}.`);
  return key;
}

/** One tiny question to each size of model. Which ones answered, and what the maker said when none did. */
export async function tryKey(env: Env, provider: Provider, key: string): Promise<{ sizes: Size[]; says: string }> {
  const m = MAKERS[provider], at = makerAt(env, provider, key), body = { max_tokens: 16, messages: [{ role: 'user', content: 'Say yes.' }] };
  const said = await Promise.all(SIZES.map(async size => {
    const x = m.models[size]; let status = 200, j: any = null;
    try {
      if (provider === 'openai') { const g = await gptCall(env, x.ours, body, 30_000, 30_000, x.id, at); if (!g.ok) { status = g.status; try { j = JSON.parse(g.text); } catch { j = null; } } }
      else { const r = await fetch(at.url, { method: 'POST', signal: AbortSignal.timeout(30_000), headers: { 'content-type': 'application/json', ...at.headers }, body: JSON.stringify({ ...body, model: x.id }) }); status = r.status; if (!r.ok) j = await r.json().catch(() => null); }
    } catch { status = 504; }
    return { size, status, says: status === 200 ? '' : trouble(provider, status, j)?.says ?? `${m.name} turned the key away (${status}).` };
  }));
  // Busy is not the same as not allowed: a key at its limit for the minute still reaches the model.
  const sizes = said.filter(x => x.status === 200 || (x.status === 429 && /limit for the minute/.test(x.says))).map(x => x.size);
  return { sizes, says: said.some(x => x.status === 200) ? '' : said.find(x => x.status !== 404)?.says ?? said[0].says };
}

const owner = (c: Context<Ctx>) => {
  const t = need(c, 'admin') as Tenant, u = c.get('user');
  if (isGuest(u)) throw fail('The demo is read-only.', 403); if (isSandbox(t.settings)) throw fail('A practice workspace can’t take a key.', 403); if (t.viewing) throw fail('Switch back from the role preview to change this.', 403);
  return { t, u };
};
const paced = async (env: Env, t: Tenant) => { if (!await hasRoom(env, `ai-key:${t.company.id}`, 20, 3600e3)) throw fail('That is 20 tries in an hour. Wait a while, then try again.', 429); };
const record = async (env: Env, t: Tenant, u: User, what: PlatformEvent, title: string, detail: string) => { await platformAudit(env, what, { actor: u.id, subject: t.company.id, detail }); await logEvent(t.db, { kind: 'edit', actor: t.actor, title, body: '', links: [] }); };

/** Everyone on the staff may know whose AI answers. Only an owner sees which key, and what it can use. */
async function shown(c: Context<Ctx>) {
  const t = c.get('tenant'), s = await aiState(c.env, t.company.id), mine = t.role === 'owner' && !t.viewing && !isGuest(c.get('user')) && !isSandbox(t.settings), can = mine && (keysOpen(c.env, t) || s.mode === 'own' || s.mode === 'local'), here = can ? localAi(c.env) : null;
  const r = can && s.mode === 'own' ? await rowOf(c.env, t.company.id) : null, sizes = (r?.sizes ?? '').split(',').filter(Boolean) as Size[];
  return c.json({
    ...s, can, agent: AGENT, ...(here ? s.mode === 'local' ? { model: here.model, where: here.url, problem: await localProblem(here) } : { back: here.model } : {}), makers: Object.entries(MAKERS).map(([id, m]) => ({ id, name: m.name, site: m.site, models: SIZES.map(z => m.models[z].name) })),
    ...(r && isProvider(r.provider) ? { end: r.key_end, by: r.added_by, at: r.added_at, checked: r.checked_at, uses: [...new Set(SIZES.map(z => modelAt({ provider: r.provider as Provider, sizes }, MAKERS[r.provider as Provider].models[z].ours).name))], missing: SIZES.filter(z => !sizes.includes(z)).map(z => MAKERS[r.provider as Provider].models[z].name) } : {}),
  });
}
aiKey.get('/', c => { if (c.get('tenant').role === 'customer') throw fail('This is for the company’s own staff.', 403); return shown(c); });
aiKey.put('/', async c => {
  const { t, u } = owner(c); if (!keysOpen(c.env, t)) throw fail('Using your own AI key isn’t open for this company yet.', 403);
  const b = await c.req.json<any>().catch(() => ({})); if (!isProvider(b.provider)) throw fail('Pick OpenAI or Anthropic.');
  const key = readKey(b.provider, b.key), m = MAKERS[b.provider as Provider]; await paced(c.env, t);
  const got = await tryKey(c.env, b.provider, key); if (got.says || !got.sizes.length) throw fail(got.says.replace(/ Add a new one in .*$| Add credit at (\S+), then.*$/, (x, site) => site ? ` Add credit at ${site}, then add the key again.` : ' Copy it again and check it is the whole key.'));
  const at = nowIso(), had = await rowOf(c.env, t.company.id);
  await c.env.DB.prepare(`INSERT INTO company_ai (company_id,provider,key_sealed,key_end,sizes,added_by,added_at,checked_at) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT (company_id) DO UPDATE SET provider=excluded.provider, key_sealed=excluded.key_sealed, key_end=excluded.key_end, sizes=excluded.sizes, added_by=excluded.added_by, added_at=excluded.added_at, checked_at=excluded.checked_at, problem='', problem_at=''`)
    .bind(t.company.id, b.provider, await seal(c.env, key), key.slice(-4), got.sizes.join(','), t.actor, at, at).run();
  await record(c.env, t, u, had?.key_sealed ? 'ai_key.replaced' : 'ai_key.added', `${had?.key_sealed ? 'Replaced' : 'Added'} the company’s own ${m.name} key: ${AGENT} runs on it`, `${b.provider}, ends ${key.slice(-4)}, ${got.sizes.join(',')}`);
  return shown(c);
});
/** Try the key that is kept, after adding credit or changing what it may use. */
aiKey.post('/check', async c => {
  const { t } = owner(c), r = await rowOf(c.env, t.company.id); if (!r?.key_sealed && localAi(c.env)) return shown(c);   // shown() asks that computer each time
  if (!r || !isProvider(r.provider) || !r.key_sealed) throw fail('There is no key to check.', 404); await paced(c.env, t);
  const got = await tryKey(c.env, r.provider, await open(c.env, r.key_sealed)), ok = !got.says && got.sizes.length > 0, at = nowIso();
  // The key may have been replaced while this one was being tried: what was learned is about this one only.
  await c.env.DB.prepare(`UPDATE company_ai SET checked_at=?, problem=?, problem_at=?${ok ? ', sizes=?' : ''} WHERE company_id=? AND key_sealed=?`).bind(at, got.says, got.says ? at : '', ...(ok ? [got.sizes.join(',')] : []), t.company.id, r.key_sealed).run();
  return shown(c);
});
/** The key is gone at once. A free account then has no AI until it adds another; anyone else is back on Service Road's. */
aiKey.delete('/', async c => {
  const { t, u } = owner(c), r = await rowOf(c.env, t.company.id); if (!r?.key_sealed) throw fail('There is no key to remove.', 404);
  await c.env.DB.prepare("UPDATE company_ai SET provider='', key_sealed='', key_end='', sizes='', problem='', problem_at='' WHERE company_id=?").bind(t.company.id).run();
  await record(c.env, t, u, 'ai_key.removed', `Removed the company’s own ${isProvider(r.provider) ? MAKERS[r.provider].name : 'AI'} key`, `${r.provider}, ended ${r.key_end}`);
  return shown(c);
});
