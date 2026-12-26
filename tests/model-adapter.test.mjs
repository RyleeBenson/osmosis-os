// Standalone unit tests for worker/src/model-adapter.ts (OpenAI, Anthropic, and local Ollama /api/chat).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { build as bundle } from 'esbuild';

let M, srv, ollamaUrl, lastReq, mode = 'dict';

before(async () => {
  const r = await bundle({
    stdin: {
      contents: `export * from './worker/src/model-adapter';`,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    logLevel: 'error',
  });
  const m = { exports: {} };
  new Function('module', 'exports', 'require', r.outputFiles[0].text)(m, m.exports, createRequire(import.meta.url));
  M = m.exports;

  srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', d => { body += d; });
    req.on('end', () => {
      lastReq = { url: req.url, body: JSON.parse(body || '{}') };
      if (mode === 'error') {
        res.writeHead(500, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: 'boom' }));
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        message: {
          role: 'assistant',
          content: '<think>scratch</think>Checking now.',
          tool_calls: mode === 'string'
            ? [{ function: { name: 'lookup_job', arguments: '{"id":"J-100"}' } }]
            : [{ id: 'tc1', function: { name: 'lookup_job', arguments: { id: 'J-100' } } }],
        },
        done_reason: 'stop',
        prompt_eval_count: 140,
        eval_count: 28,
      }));
    });
  });
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  ollamaUrl = `http://127.0.0.1:${srv.address().port}`;
});

after(() => srv?.close());

test('toOllama handles system, base64 images, tool history, skips web_search, and sets think/jsonMode', () => {
  const req = M.toOllama('qwen3.5:9b', {
    max_tokens: 1200,
    system: [{ type: 'text', text: 'You are OSMO.' }],
    tools: [
      { type: 'web_search_20250305', name: 'web_search' },
      { name: 'board', description: 'Read board', input_schema: { type: 'object', properties: {} } },
    ],
    messages: [
      { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'data:image/png;base64,AAAA' } }, { type: 'text', text: 'Read this.' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'u1', name: 'board', input: { date: '2026-12-24' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: '{"jobs":4}' }] },
    ],
  }, { thinking: 'off', jsonMode: true });

  assert.equal(req.think, false);
  assert.equal(req.format, 'json');
  assert.equal(req.tools.length, 1);
  assert.deepEqual(req.messages[1].images, ['AAAA']);
  assert.deepEqual(req.messages[3], { role: 'tool', content: '{"jobs":4}', tool_name: 'board' });
});

test('toOllama rejects raw PDF documents cleanly', () => {
  assert.throws(() => M.toOllama('gemma4:12b', {
    messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0=' } }] }],
  }), /can’t read PDFs/);
});

test('fromOllama normalizes dict and JSON-string tool args and flags broken JSON', () => {
  const dictReply = M.fromOllama('gemma4:12b', {
    message: { content: '<think>x</think>Ready.', tool_calls: [{ function: { name: 'add_job', arguments: { customer: 'Fairmeasure' } } }] },
    done_reason: 'stop', prompt_eval_count: 80, eval_count: 15,
  });
  assert.equal(dictReply.content[0].text, 'Ready.');
  assert.deepEqual(dictReply.content[1].input, { customer: 'Fairmeasure' });
  const strReply = M.fromOllama('qwen3.5:9b', {
    message: { content: '', tool_calls: [{ id: 'c9', function: { name: 'add_job', arguments: '{"customer":"ACME"}' } }] },
    done_reason: 'stop',
  });
  assert.deepEqual(strReply.content[0].input, { customer: 'ACME' });
  const broken = M.fromOllama('gemma4:e4b', {
    message: { content: '', tool_calls: [{ id: 'bad1', function: { name: 'add_job', arguments: '{"cut' } }] },
    done_reason: 'stop',
  });
  assert.equal(broken.stop_reason, 'max_tokens');
  assert.deepEqual(broken.cut, ['bad1']);
});

test('ollamaCall works end-to-end against /api/chat', async () => {
  mode = 'dict';
  let r = await M.ollamaCall(ollamaUrl, 'qwen3.5:9b', { messages: [{ role: 'user', content: 'hi' }] }, { thinking: 'off' });
  assert.equal(r.ok, true);
  assert.equal(lastReq.url, '/api/chat');
  assert.equal(lastReq.body.think, false);
  mode = 'string';
  r = await M.ollamaCall(ollamaUrl, 'gemma4:12b', { messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(r.ok, true);
  mode = 'error';
  r = await M.ollamaCall(ollamaUrl, 'gemma4:e4b', { messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(r.ok, false);
});

test('a set context is sent whole: never cut short by Ollama, never pushed out by a long reply', () => {
  const r = M.toOllama('qwen3.5:4b', { max_tokens: 12_000, messages: [{ role: 'user', content: 'hi' }] }, { context: 16_384 });
  assert.equal(r.options.num_ctx, 16_384);
  assert.equal(r.options.num_predict, 4_096);
  assert.equal(r.options.presence_penalty, 0);
  assert.equal(r.truncate, false);
  assert.equal(r.shift, false);
});

test('ollamaCall says what went wrong: nobody there, too slow, a PDF', async () => {
  const ask = { messages: [{ role: 'user', content: 'hi' }] };
  assert.equal((await M.ollamaCall('http://127.0.0.1:9', 'x', ask)).status, 0);
  const slow = http.createServer(() => {}); await new Promise(r => slow.listen(0, '127.0.0.1', r));
  assert.equal((await M.ollamaCall(`http://127.0.0.1:${slow.address().port}`, 'x', ask, { timeoutMs: 150 })).status, 408);
  slow.closeAllConnections(); slow.close();
  const pdf = await M.ollamaCall('http://127.0.0.1:9', 'x', { messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'base64', data: 'AA' } }] }] });
  assert.equal(pdf.status, 422); assert.match(pdf.text, /PDF/);
});

test('a call Ollama could not read is asked for once more, as plain text; other failures are not', async () => {
  const asked = []; let says = [];
  const broken = http.createServer((req, res) => { let b = ''; req.on('data', x => b += x); req.on('end', () => { asked.push(JSON.parse(b)); const [status, body] = says.shift(); res.statusCode = status; res.end(JSON.stringify(body)); }); });
  await new Promise(r => broken.listen(0, '127.0.0.1', r)); const at = `http://127.0.0.1:${broken.address().port}`, ask = { messages: [{ role: 'user', content: 'hi' }] };
  says = [[500, { error: 'error parsing tool call: invalid JSON' }], [200, { message: { content: 'Three trucks are free.' }, done_reason: 'stop' }]];
  const r = await M.ollamaCall(at, 'gemma4:e4b', ask);
  assert.equal(r.ok, true); assert.equal(asked.length, 2); assert.match(asked[1].messages.at(-1).content, /plain text/);
  says = [[500, { error: 'out of memory' }]];
  assert.equal((await M.ollamaCall(at, 'gemma4:e4b', ask)).status, 500); assert.equal(asked.length, 3);
  broken.closeAllConnections(); broken.close();
});
