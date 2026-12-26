// Your own AI key, from pasting it in Settings to an answer in Ask, with no real key and no spending.
//   DATABASE_URL=postgres://… node scripts/own-key.mjs        (an EMPTY database; run "npm run build && npm run build:server" first)
// It starts the server itself, and stands in for OpenAI and Anthropic on this computer: the stand-ins take the requests
// their API pages describe, refuse what those refuse, and answer in the same shapes. A guard inside the server writes down
// every address it tries to reach and lets it reach only this computer, so "nothing goes anywhere else" is seen, not assumed.
// The last part does the same for a model on your own computer (OLLAMA_MODEL), with a stand-in for Ollama.
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import pg from 'pg';
import { chromium } from 'playwright';

const PORT = Number(process.env.PORT ?? 8099), BASE = `http://localhost:${PORT}`, DB = process.env.DATABASE_URL;
if (!DB) { console.error('Set DATABASE_URL to an empty database.'); process.exit(1); }
let failed = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`); if (!cond) failed++; return cond; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'own-key-')), LOG = path.join(dir, 'server.log'), OUT = path.join(dir, 'outgoing.log');

// ---------------- the two stand-ins ----------------
// Made up here, in the shape of a real one. Not keys to anything.
const KEYS = { openai: 'sk-proj-standin' + 'A1b2'.repeat(10) + 'Qx7Z', anthropic: 'sk-ant-api03-standin' + 'C3d4'.repeat(10) + 'Wm9K' };
const MODELS = { openai: ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra'], anthropic: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'] };
const mode = { openai: 'good', anthropic: 'good' }, calls = [], bad = [];
const LOOKUP = 'customers', HEAD = 'The stand-in found';
/** What the answer says: it has to hold a name that was only in this company's records, so the lookup really went there and back. */
const answer = found => { const who = /Harbour Bakery/.test(found) ? 'Harbour Bakery' : 'nobody'; return { headline: `${HEAD} ${who} in your customers [E1].`, table: { columns: ['Customer'], rows: [[who]], cite: 'E1' } }; };

function openai(b, tools) {
  const allowed = ['model', 'store', 'include', 'max_tool_calls', 'max_output_tokens', 'reasoning', 'prompt_cache_key', 'prompt_cache_options', 'tools', 'tool_choice', 'input', 'stream'];
  const odd = Object.keys(b).filter(k => !allowed.includes(k));
  if (odd.length || !Array.isArray(b.input) || b.max_output_tokens < 16 || (tools.length && b.tools.some(t => t.type === 'function' && (!t.name || !t.parameters)))) return { error: `Unknown or missing parameter: ${odd.join(', ') || 'input'}` };
  const result = b.input.find(x => x.type === 'function_call_output'), usage = { input_tokens: 40, output_tokens: 12, input_tokens_details: { cached_tokens: 0 } };
  const say = (name, args) => ({ type: 'function_call', id: `fc_${calls.length}`, call_id: `call_${calls.length}`, name, arguments: JSON.stringify(args), status: 'completed' });
  const output = !tools.includes('answer') ? [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Yes.' }] }] : result || !tools.includes(LOOKUP) ? [say('answer', answer(JSON.stringify(result ?? '')))] : [say(LOOKUP, {})];
  return { id: `resp_${calls.length}`, object: 'response', status: 'completed', model: b.model, output, usage };
}
function anthropic(b, tools) {
  const allowed = ['model', 'max_tokens', 'messages', 'system', 'tools', 'tool_choice', 'thinking', 'output_config', 'stream', 'stop_sequences', 'metadata'];
  const odd = Object.keys(b).filter(k => !allowed.includes(k));
  if (odd.length || !b.max_tokens || !Array.isArray(b.messages) || b.messages[0]?.role !== 'user') return { error: `${odd.join(', ') || 'messages'}: Extra inputs are not permitted` };
  if (b.thinking?.type === 'disabled' && !/haiku/.test(b.model)) return { error: 'thinking.type: "disabled" is not supported on this model' };
  const result = b.messages.flatMap(m => Array.isArray(m.content) ? m.content : []).find(x => x.type === 'tool_result');
  const say = (name, input) => ({ type: 'tool_use', id: `toolu_${calls.length}`, name, input });
  const content = !tools.includes('answer') ? [{ type: 'text', text: 'Yes.' }] : result || !tools.includes(LOOKUP) ? [say('answer', answer(JSON.stringify(result ?? '')))] : [say(LOOKUP, {})];
  return { id: `msg_${calls.length}`, type: 'message', role: 'assistant', model: b.model, content, stop_reason: content[0].type === 'tool_use' ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: 40, output_tokens: 12, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } };
}
/** Ollama, as docs.ollama.com/api describes /api/show and /api/chat. */
const local = { model: 'standin:4b', mode: 'good', asked: [] };
function ollama(url, b) {
  if (local.mode === 'missing' || b.model !== local.model) return [404, { error: `model '${b.model}' not found` }];
  if (url === '/api/show') return [200, { capabilities: ['completion', 'tools'] }];
  const tools = (b.tools ?? []).map(t => t.function?.name), found = b.messages.find(m => m.role === 'tool'); local.asked.push({ tools, size: JSON.stringify(b).length });
  if (b.stream !== false || b.truncate !== false || !b.options?.num_ctx || b.messages[0]?.role !== 'system') return [400, { error: 'not asked the way it should be' }];
  const call = (name, args) => ({ role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: args } }] });
  return [200, { model: b.model, message: found || !tools.includes(LOOKUP) ? call('answer', answer(found?.content ?? '')) : call(LOOKUP, {}), done: true, done_reason: 'stop', prompt_eval_count: 40, eval_count: 12 }];
}
const standin = http.createServer(async (req, res) => {
  let text = ''; for await (const x of req) text += x;
  const who = req.url === '/v1/responses' ? 'openai' : req.url === '/v1/messages' ? 'anthropic' : '';
  const send = (status, j) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
  if (/^\/api\/(show|chat)$/.test(req.url ?? '') && req.method === 'POST') { const [status, j] = ollama(req.url, JSON.parse(text)); if (status === 400) bad.push(`ollama: ${j.error}`); return send(status, j); }
  if (!who || req.method !== 'POST') { bad.push(`${req.method} ${req.url}`); return send(404, {}); }
  const b = JSON.parse(text), key = who === 'openai' ? String(req.headers.authorization ?? '').replace(/^Bearer /, '') : String(req.headers['x-api-key'] ?? ''), tools = (b.tools ?? []).map(t => t.name);
  calls.push({ who, model: b.model, key: key === KEYS[who], ask: tools.includes('answer') });
  const no = (status, type, code, message) => send(status, who === 'openai' ? { error: { message, type, param: null, code } } : { type: 'error', error: { type, message } });
  if (who === 'anthropic' && !req.headers['anthropic-version']) return no(400, 'invalid_request_error', null, 'anthropic-version: header is required');
  // OpenAI's real refusal repeats part of the key, so this one does too: it must not end up on a screen or in a log.
  if (key !== KEYS[who] || mode[who] === 'revoked') return who === 'openai' ? no(401, 'invalid_request_error', 'invalid_api_key', `Incorrect API key provided: ${key}. You can find your API key at https://platform.openai.com/account/api-keys.`) : no(401, 'authentication_error', null, 'invalid x-api-key');
  if (mode[who] === 'empty') return who === 'openai' ? no(429, 'insufficient_quota', 'insufficient_quota', 'You exceeded your current quota, please check your plan and billing details.') : no(400, 'invalid_request_error', null, 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.');
  if (!MODELS[who].includes(b.model)) { bad.push(`${who} model ${b.model}`); return no(404, 'not_found_error', 'model_not_found', `model: ${b.model}`); }
  const j = (who === 'openai' ? openai : anthropic)(b, tools);
  if (j.error) { bad.push(`${who}: ${j.error}`); return no(400, 'invalid_request_error', null, j.error); }
  if (!b.stream) return send(200, j);
  if (who === 'anthropic') { bad.push('anthropic: stream not expected'); return no(400, 'invalid_request_error', null, 'stream'); }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const e of [{ type: 'response.created', response: { ...j, status: 'in_progress', output: [] } }, { type: 'response.completed', response: j }]) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  res.end();
});
await new Promise(r => standin.listen(0, '127.0.0.1', r));
const STANDIN = `http://127.0.0.1:${standin.address().port}`;

// ---------------- the server, with the guard inside it ----------------
const GUARD = path.join(dir, 'guard.cjs');
fs.writeFileSync(GUARD, `const net = require('node:net'), fs = require('node:fs'), was = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...a) {
  const x = Array.isArray(a[0]) ? a[0][0] : a[0], o = typeof x === 'object' && x ? x : { port: x, host: typeof a[1] === 'string' ? a[1] : 'localhost' };
  if (o.path) return was.apply(this, a);
  const host = o.host || 'localhost'; fs.appendFileSync(${JSON.stringify(OUT)}, host + ':' + o.port + '\\n');
  if (['localhost', '127.0.0.1', '::1', ${JSON.stringify(new URL(DB).hostname)}].includes(host)) return was.apply(this, a);
  process.nextTick(() => this.destroy(Object.assign(new Error('kept on this computer'), { code: 'ECONNREFUSED' }))); return this;
};`);
let server;
process.on('exit', () => server?.kill());
async function start(more) {
  fs.writeFileSync(OUT, '');
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(PORT), DATABASE_URL: DB, DATA_DIR: dir, SAMPLE_COMPANY: 'off', NODE_OPTIONS: `--require ${GUARD}`, ...more }, log = fs.openSync(LOG, 'a');
  server = spawn(process.execPath, ['dist/server.cjs'], { env, stdio: ['ignore', log, log] });
  for (let i = 0; i < 120; i++) { if (await fetch(`${BASE}/api/health`).then(r => r.ok, () => false)) return; await new Promise(r => setTimeout(r, 250)); }
  console.log(fs.readFileSync(LOG, 'utf8').slice(-3000)); throw new Error('The server did not start.');
}
const stop = () => new Promise(r => { server.once('exit', r); server.kill(); });
/** Every address the server reached for since it started, apart from its database. */
const went = () => { const db = new URL(DB); return [...new Set(fs.readFileSync(OUT, 'utf8').split('\n').filter(x => x && x !== `${db.hostname}:${db.port || 5432}`))]; };

await start({ OUTSIDE_TEST_ORIGIN: STANDIN });
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }), seen = [];
page.on('response', async r => { if (r.url().includes('/api/')) seen.push(await r.text().catch(() => '')); });
const db = new pg.Client({ connectionString: DB }); await db.connect();
const row = async () => (await db.query('SELECT provider, key_sealed, key_end, problem FROM company_ai')).rows[0];
/** Every table in every schema, looked through for these words. */
async function inDatabase(words) {
  const t = (await db.query(`SELECT format('%I.%I', table_schema, table_name) AS t FROM information_schema.tables WHERE table_type='BASE TABLE' AND table_schema NOT IN ('pg_catalog','information_schema')`)).rows, hits = [];
  for (const x of t) for (const w of words) if ((await db.query(`SELECT 1 FROM ${x.t} r WHERE position($1 in r::text) > 0 LIMIT 1`, [w])).rowCount) hits.push(x.t);
  return { tables: t.length, hits };
}
const card = page.locator('#ai-key'), panel = page.getByRole('dialog', { name: /^Ask / });
const shot = async n => { if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.SHOTS, `${n}.png`) }); } };
const settings = async () => { await page.goto(`${BASE}/settings#ai-key`); await card.waitFor({ timeout: 20_000 }); };
async function paste(name, key) {
  const again = card.getByRole('button', { name: /^(Replace key|Use your own key)$/ }); if (await again.count()) await again.click();
  await card.getByRole('radio', { name }).click(); await card.getByLabel('Key', { exact: true }).fill(key); await card.getByRole('button', { name: 'Add key' }).click();
  await card.getByRole('button', { name: 'Trying the key…' }).waitFor({ state: 'detached', timeout: 40_000 });
}
async function ask(q) {
  await page.goto(`${BASE}/home`); await page.getByRole('button', { name: /^Ask / }).last().click();
  await panel.getByLabel('Your question').fill(q); const back = page.waitForResponse(r => r.url().endsWith('/api/ask'), { timeout: 60_000 }); await panel.getByLabel('Your question').press('Enter'); await back;
  const end = panel.locator('.ask-a, .cf.block').filter({ hasNotText: 'Reading your question' }).last(); await end.waitFor({ timeout: 10_000 }); return (await end.innerText()).replace(/\s+/g, ' ');
}

try {
  // The first person signs in with the code from the log, names their workspace, and has one customer.
  await page.goto(BASE); await page.getByLabel('Work email').fill('first@example.com'); await page.getByRole('button', { name: 'Get a sign-in code' }).click();
  await page.getByText('Your code is in the server log').first().waitFor();
  await page.getByLabel('6-digit code').fill(fs.readFileSync(LOG, 'utf8').match(/For first@example\.com:.*?(\d{6})/)[1]); await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Company name').fill('Own Key Check'); await page.getByLabel('Your name').fill('First Person'); await page.getByRole('button', { name: 'Create my workspace' }).click();
  await page.waitForURL(u => !/^\/$|setup|start/.test(u.pathname), { timeout: 30_000 }).catch(() => {});
  ok('a customer to ask about is saved', (await page.request.post(`${BASE}/api/ops/customers`, { headers: { origin: BASE }, data: { name: 'Harbour Bakery' } })).ok());
  await page.goto(`${BASE}/home`); ok('before a key: Home says the AI is off', await page.getByText('Add your own OpenAI or Anthropic key').first().waitFor({ timeout: 15_000 }).then(() => true, () => false));

  for (const [who, name] of [['openai', 'OpenAI'], ['anthropic', 'Anthropic']]) {
    const good = KEYS[who], wrong = good.slice(0, -4) + 'nope';
    mode[who] = 'good'; await settings();
    const before = await row();
    await paste(name, wrong); const said = await card.getByRole('alert').first().innerText().catch(() => '');
    ok(`${name}: a wrong key says so`, said.includes(`${name} didn’t accept your key`), said);
    ok(`${name}: a wrong key is not kept`, (await row())?.key_sealed === before?.key_sealed);
    await shot(`${who}-wrong`); await settings();
    await paste(name, good); await card.getByText(`runs on your ${name} account`).waitFor({ timeout: 15_000 }).catch(() => {});
    const text = (await card.innerText()).replace(/\s+/g, ' ');
    ok(`${name}: the right key switches it on`, /\bOn\b/.test(text) && text.includes(`key ending ${good.slice(-4)}`), text.slice(0, 150));
    await shot(`${who}-on`);
    const r = await row(); ok(`${name}: it is kept sealed`, r.provider === who && r.key_sealed.length > good.length && !r.key_sealed.includes(good.slice(8, 24)) && r.key_end === good.slice(-4));

    const from = calls.length, a = await ask('Which customers do we have?');
    ok(`${name}: Ask answers from the company’s own records`, a.includes(HEAD) && a.includes('Harbour Bakery'), a.slice(0, 120));
    await shot(`${who}-answer`);
    ok(`${name}: with that key and that maker only`, calls.length > from + 1 && calls.slice(from).every(x => x.who === who && x.key), `${calls.length - from} calls, ${[...new Set(calls.slice(from).map(x => x.model))]}`);

    for (const [how, want, status] of [['empty', `Your ${name} account is out of credit`, 'out of credit'], ['revoked', `${name} didn’t accept your key`, 'a key deleted later']]) {
      mode[who] = how; const n = calls.length, e = await ask('Which customers do we have now?');
      ok(`${name}: ${status}, Ask says what to do`, e.includes(want), e); await shot(`${who}-${how}`);
      ok(`${name}: ${status}, nobody else is asked`, calls.slice(n).length > 0 && calls.slice(n).every(x => x.who === who));
      await settings(); ok(`${name}: ${status}, Settings says so too`, (await card.innerText()).includes(want));
    }
    mode[who] = 'good'; await card.getByRole('button', { name: 'Check again' }).click();
    ok(`${name}: Check again brings it back`, await card.locator('.pill', { hasText: 'On' }).waitFor({ timeout: 15_000 }).then(() => true, () => false));
  }

  const tries = Object.values(KEYS).flatMap(k => [k, k.slice(0, -4) + 'nope']), found = await inDatabase(tries);
  ok('no key is anywhere in the database in plain text', !found.hits.length, `${found.tables} tables${found.hits.length ? `: ${found.hits}` : ''}`);
  ok('no key is in the server’s log', !tries.some(k => fs.readFileSync(LOG, 'utf8').includes(k)));
  ok('no key is ever sent back to the browser', seen.length > 20 && !seen.some(t => tries.some(k => t.includes(k))), `${seen.length} replies read`);
  ok('the stand-ins were sent nothing they refuse', !bad.length, bad.join(' | '));
  ok('the server reached for nothing but the stand-ins', went().every(x => x === new URL(STANDIN).host), went().join(', '));

  // Again as on a real server: no stand-in, and a shared AI key of the server's own set, which must stay out of it.
  await stop(); await start({ AI_KEY: 'shared-key-of-this-server', AI_ENDPOINT: 'https://shared.example.com', AI_OPENAI_ENDPOINT: 'https://shared-openai.example.com' });
  const e = await ask('Which customers do we have?'), to = went();
  ok('after a restart the kept key still opens, and goes to Anthropic itself', to.length === 1 && to[0] === 'api.anthropic.com:443', to.join(', '));
  ok('when Anthropic can’t be reached, Ask says so instead of using the server’s shared AI', e.includes('Anthropic isn’t answering right now'), e);
  await settings(); await paste('OpenAI', KEYS.openai);
  ok('an OpenAI key goes to OpenAI itself', went().sort().join() === 'api.anthropic.com:443,api.openai.com:443', went().join(', '));
  await card.getByRole('button', { name: 'Cancel' }).click(); await card.getByRole('button', { name: 'Remove key' }).click(); await card.getByRole('group').getByRole('button', { name: 'Remove key' }).click();
  await card.getByText('Off', { exact: true }).waitFor({ timeout: 15_000 }).catch(() => {});
  ok('Remove key takes it out of the database', (await row()).key_sealed === '');

  // A model on your own computer. The shared key is set as well, and must stay out of it.
  await stop(); await start({ OLLAMA_MODEL: local.model, OLLAMA_URL: STANDIN, AI_KEY: 'shared-key-of-this-server', AI_ENDPOINT: 'https://shared.example.com', AI_OPENAI_ENDPOINT: 'https://shared-openai.example.com' });
  await page.goto(`${BASE}/home`); await settings(); const text = (await card.innerText()).replace(/\s+/g, ' ');
  ok('your own computer: Settings says which model, and what it can’t do', /\bOn\b/.test(text) && text.includes(local.model) && text.includes('wrong more often') && text.includes('can’t go online'), text.slice(0, 160)); await shot('local-on');
  const n = calls.length, a = await ask('Which customers do we have?');
  ok('your own computer: Ask answers from the company’s own records', a.includes(HEAD) && a.includes('Harbour Bakery'), a.slice(0, 120)); await shot('local-answer');
  ok('your own computer: the answer says which model wrote it', a.includes('Harbour Bakery') && (await panel.innerText()).includes(`Answered by ${local.model}`));
  ok('your own computer: it is given a few lookups and nothing that changes, builds or goes online', local.asked.length > 1 && local.asked.every(x => x.tools.length <= 10 && !x.tools.some(t => /^(propose|plan|web|look_at|use|outside|show|suggest|check)_/.test(t))), local.asked[0]?.tools.join(' '));
  ok('your own computer: the question is small enough for one', local.asked[0]?.size < 20_000, `${local.asked[0]?.size} letters`);
  local.mode = 'missing'; const gone = await ask('Which customers do we have now?');
  ok('your own computer: a model that isn’t there says how to get it', gone.includes(`ollama pull ${local.model}`), gone);
  await settings(); ok('your own computer: Settings says so too', (await card.innerText()).includes(`ollama pull ${local.model}`)); await shot('local-missing'); local.mode = 'good';
  ok('your own computer: nothing went anywhere else, or to a maker', went().join() === new URL(STANDIN).host && calls.length === n, went().join(', '));
  ok('your own computer: it was asked the way Ollama’s pages say', !bad.length, bad.join(' | '));
} catch (e) { ok('ran to the end', false, e.message.split('\n')[0]); await shot('stopped-here'); console.log(fs.readFileSync(LOG, 'utf8').slice(-2000)); }
await browser.close(); await db.end(); await stop(); standin.close();
if (!failed) fs.rmSync(dir, { recursive: true, force: true }); else console.log(`Kept: ${dir}`);
console.log(failed ? `\n${failed} failed` : '\nYour own key works, and stays between you and its maker. So does a model on your own computer.');
process.exit(failed ? 1 : 0);
