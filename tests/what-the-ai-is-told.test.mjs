// OSMOSIS began as a dispatch system for oilfield service companies, and for a year its words went to every company's AI
// (2026-12-26: 52 of them in one question from a design studio). This keeps them out. A company in any ordinary trade, or one
// that has not said what it does, is never described to OSMO in those words, and never reads them on a screen. A company that
// picks oilfield service still gets its own words and its own lookups: worker/src/energy/.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fixture, sql } from './harness.mjs';

const OIL = /\b(oil ?field|oil (?:and|&) gas|well ?sites?|lease roads?|hydro-?vacs?|vac trucks?|H2S|LSDs?|AFEs?|AER|Petrinex|spuds?|frac|flow ?back|light towers?|swampers?|rig hands?|drilling|disposal wells?|CVIP|FieldCap|Alberta|Edmonton|Northbound)\b/gi;
const TRADE = /\b(dispatch(?!er\b)\w*|field tickets?|crew sheets?|hot ?shot)\b/gi;   // "dispatcher" is a stored role key

const seen = [];
const srv = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => { const q = JSON.parse(b || '{}'); seen.push(q);
  const name = (q.tools ?? []).some(t => t.name === 'answer') ? 'answer' : q.tools?.[0]?.name ?? 'x';
  res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ content: [{ type: 'tool_use', id: 't', name, input: name === 'answer' ? { headline: 'Ok.', figures: [], next_steps: [] } : { reply: 'Ok.', widget: 'none' } }], stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 } })); }); });
let F, O;
before(async () => { await new Promise(r => srv.listen(0, '127.0.0.1', r)); F = await fixture('aitold', { AI_ENDPOINT: `http://127.0.0.1:${srv.address().port}` }); O = F.roles.owner;
  await sql(F.url, `UPDATE companies SET timezone='America/Chicago' WHERE id='acme'`); });
after(async () => { await F?.close(); srv.closeAllConnections(); srv.close(); });

/** Each find with the words round it, so a failure says where to look. */
const finds = (re, text) => [...text.matchAll(re)].map(m => text.slice(Math.max(0, m.index - 60), m.index + m[0].length + 30).replace(/\s+/g, ' '));
const kind = async industry => industry ? assert.equal((await O.patch('/api/ops/settings', { industry, starterTypes: false })).status, 200, industry)
  : sql(F.url, `UPDATE companies SET settings=(settings::jsonb - 'industry')::text WHERE id='acme'`);
/** Everything the server hands the model while an owner asks, sets up, reads the brief and drafts a view. */
async function told() {
  seen.length = 0;
  await O.post('/api/ask', { question: 'What should I do first today?', run: crypto.randomUUID() });
  await O.post('/api/ops/wizard/choice', { choice: 'assistant' }); await O.post('/api/ops/wizard/message', { text: 'Six of us work here.' });
  await O.post('/api/ops/home/brief', {}); await O.post('/api/ops/custom/views/draft', { ask: 'A board of open projects' });
  assert.ok(seen.length >= 3, `the model was asked ${seen.length} times`);
  return seen.map(q => JSON.stringify([q.system, q.tools])).join('\n');
}

for (const industry of ['', 'agency', 'shop', 'trades', 'media', 'hvac', 'general']) test(`${industry || 'a company that has not said'}: nothing OSMO is told comes from the oilfield`, async () => {
  await kind(industry); const t = await told();
  assert.deepEqual(finds(OIL, t), []); assert.deepEqual(finds(TRADE, t), []);
});

test('an energy company still gets its own words and lookups', async () => {
  await kind('oilfield'); const t = await told();
  assert.match(t, /field ticket/i); assert.match(t, /\bLSD\b/);
});

test('the screens an ordinary company opens carry none of them either', async () => {
  await kind('');
  for (const p of ['/api/ops/meta', '/api/ops/wizard', '/api/ops/home', '/api/ops/people', '/api/ops/customers', '/api/ops/jobs', '/api/ops/safety', '/api/ops/import/template/units', '/api/ops/import/template/people', '/api/ops/import/template/customers']) {
    const r = await O.get(p); assert.equal(r.status, 200, `${p} ${r.text.slice(0, 200)}`);
    // Names of columns and stored values are old and stay; only what a person reads is checked.
    const read = r.text.replace(/"(\w+)":/g, '').replace(/"(swamper|flha|dispatcher|dispatch|ch-dispatch|oilfield|lsd)"/g, '""')
      .replace(/\{"America\/[^}]*\}/g, '');   // the list of time zones names every place
    assert.deepEqual(finds(OIL, read).filter(x => !/Oilfield service/.test(x)), [], p);
  }
});

test('nothing in the code outside worker/src/energy/ names the made-up oilfield company or calls everyone a dispatcher', () => {
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []);
  const bad = [];
  for (const f of [...walk('worker/src'), ...walk('web/src')]) if (!f.includes(`${path.sep}energy${path.sep}`)) fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
    if (l.length < 4000 && /\bNorthbound\b|dispatch and invoicing|oilfield service companies in Alberta|Dispatch has been/.test(l)) bad.push(`${f}:${i + 1}`);
  });
  assert.deepEqual(bad, []);
});
