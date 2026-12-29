// The address somebody signs in with is for owners (2026-12-28: an office person could read the owner's in Settings, Team). Every
// answer the app's screens ask for, and every tool a person's own AI gets, is read here as each role and searched for a teammate's.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { as, fixture, mintSession, sql } from './harness.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'), CB = 'http://127.0.0.1:7777/callback', now = new Date().toISOString();
const page = {}, site = http.createServer((req, res) => { res.writeHead(page[req.url] ? 200 : 404, { 'content-type': 'application/json' }); res.end(JSON.stringify(page[req.url] ?? {})); });
let F, O, q, base, ID; const ROLES = ['dispatcher', 'office', 'sales', 'field', 'customer'], who = {};
/** The owner, a teammate with a name, one without, and two people invited who haven't come yet. None of them may be read by the rest. */
const SECRET = ['zz-owner@signin.invalid', 'zz-named@signin.invalid', 'zz-bare@signin.invalid', 'zz-coming@signin.invalid', 'zz-later@signin.invalid'];
const ok = (r, status = 200) => { assert.equal(r.status, status, r.text.slice(0, 300)); return r.json; }, told = text => SECRET.filter(e => text.toLowerCase().includes(e) || text.includes(encodeURIComponent(e)));

before(async () => {
  await new Promise(r => site.listen(0, '127.0.0.1', r)); const T = `http://127.0.0.1:${site.address().port}`; ID = `${T}/app.json`; page['/app.json'] = { client_id: ID, client_name: 'Claude', redirect_uris: ['http://127.0.0.1/callback'] };
  F = await fixture('signinmail', { OUTSIDE_TEST_ORIGIN: T, PUBLIC_URL: 'http://localhost:1', OWN_AI_COMPANIES: 'all', BUILDER_COMPANIES: 'acme' }); base = F.server.base; O = F.roles.owner; q = (s, v) => sql(F.url, s, v); Object.assign(who, F.roles);
  await q(`UPDATE users SET is_test=0, email=$1 WHERE id='t-owner'`, [SECRET[0]]);
  for (const [id, email, name] of [['u-named', SECRET[1], 'Nadia Named'], ['u-bare', SECRET[2], '']]) {
    await q(`INSERT INTO users (id,email,name,company,phone,role,created_at,is_test) VALUES ($1,$2,$3,'','','sales',$4,0)`, [id, email, name, now]);
    await q(`INSERT INTO memberships (user_id,company_id,role,created_at) VALUES ($1,'acme','office',$2)`, [id, now]);
  }
  ok(await O.post('/api/ops/members/invite', { email: SECRET[3], name: 'Cora Coming', role: 'sales' })); ok(await O.post('/api/ops/members/invite', { email: SECRET[4], role: 'office' }));
  ok(await O.put('/api/ops/own-ai', { agree: 'own-ai-2026-12-29', on: true, any: true, levels: Object.fromEntries(['owner', 'dispatcher', 'office', 'sales', 'manager', 'supervisor', 'field'].map(r => [r, 'full'])) }));
});
after(async () => { await F?.close(); site.close(); });

test('the team list: an owner reads every address, anyone else only their own, and nobody is a blank line', async () => {
  const all = ok(await O.get('/api/ops/members')); for (const e of SECRET) assert.ok([...all.members, ...all.invites].some(m => m.email === e), `an owner still reads ${e}`);
  for (const role of ['dispatcher', 'office']) {
    const r = await who[role].get('/api/ops/members'), d = ok(r); assert.deepEqual(told(r.text), [], role);
    assert.equal(d.members.length, all.members.length); assert.equal(d.invites.length, all.invites.length); assert.ok([...d.members, ...d.invites].every(m => m.name && m.role));
    assert.equal(d.members.find(m => m.id === 'u-bare').name, 'No name yet'); assert.deepEqual(d.invites.map(i => i.name).sort(), ['Cora Coming', 'Invited, no name yet']);
    const own = d.members.filter(m => m.email); assert.equal(own.length, 1, 'their own'); assert.equal(own[0].role, role);
  }
  const bare = as(base, await mintSession(F.url, 'u-bare')), mine = ok(await bare.get('/api/ops/members')).members.filter(m => m.email); assert.deepEqual(mine.map(m => m.email), [SECRET[2]]);
});

test('no answer a screen asks for tells one person what another signs in with', async () => {
  const files = [], walk = d => { for (const f of fs.readdirSync(d, { withFileTypes: true })) if (f.isDirectory()) walk(path.join(d, f.name)); else if (/\.tsx?$/.test(f.name)) files.push(path.join(d, f.name)); }; walk(path.join(ROOT, 'web/src'));
  const paths = [...new Set(files.flatMap(f => [...fs.readFileSync(f, 'utf8').matchAll(/['"`](\/api\/(?:ops|me)[a-z0-9/_-]*(?:\?[a-z0-9=&_.-]*)?)['"`]/gi)].map(m => m[1])))].filter(p => !/[=/]$/.test(p)); assert.ok(paths.length > 120, `${paths.length} addresses`);
  const bad = []; let read = 0;
  for (const role of ROLES) for (const p of paths) { const r = await who[role].get(p); if (r.status === 200) read++; if (told(r.text).length) bad.push(`${role} ${p}`); }
  assert.ok(read > 250, `${read} answers read`); assert.deepEqual(bad, []);
});

test('no tool their own AI gets tells it either', async () => {
  const connect = async me => {
    const v = randomBytes(32).toString('base64url'), about = { client_id: ID, redirect_uri: CB, resource: `${base}/mcp` };
    const r = await fetch(`${base}/oauth/authorize?${new URLSearchParams({ ...about, response_type: 'code', code_challenge: createHash('sha256').update(v).digest('base64url'), code_challenge_method: 'S256', state: 's' })}`, { redirect: 'manual' });
    const jar = /sr_ai=[^;]+/.exec(r.headers.get('set-cookie'))[0], id = new URL(r.headers.get('location'), base).searchParams.get('r'), a = ok(await me.post(`/api/me/ai-request/${id}`, { go: true, company: 'acme', level: 'full' }, { cookie: `sh_session=${me.token}; ${jar}` }));
    return (await (await fetch(`${base}/oauth/token`, { method: 'POST', body: new URLSearchParams({ ...about, grant_type: 'authorization_code', code: new URL(a.to).searchParams.get('code'), code_verifier: v }) })).json()).access_token;
  };
  const rpc = async (token, method, params = {}) => { const x = await (await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).text(); return /^data: (.*)$/m.exec(x)?.[1] ?? x; };
  const day = n => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10), job = (await q('SELECT id FROM jobs ORDER BY id LIMIT 1'))[0].id, cust = (await q('SELECT id FROM customers ORDER BY id LIMIT 1'))[0].id, unit = (await q('SELECT id FROM units ORDER BY id LIMIT 1'))[0].id, person = (await q('SELECT id FROM people ORDER BY id LIMIT 1'))[0].id, IDS = { job_story: job, customer: cust, unit, person };
  for (const role of ['office', 'sales', 'field']) {
    const token = await connect(who[role]), tools = JSON.parse(await rpc(token, 'tools/list')).result.tools.filter(t => !t.name.startsWith('prepare_')), bad = []; let answered = 0;
    for (const t of tools) for (const e of ['', 'zz-']) {
      const need = t.inputSchema.required ?? [], args = Object.fromEntries([...new Set([...need, ...(e && t.inputSchema.properties?.q ? ['q'] : [])])].map(k => [k, k === 'from' ? day(-14) : k === 'to' ? day(14) : k === 'id' ? IDS[t.name] ?? 'none' : e || 'rate'])); if (e && !('q' in args)) continue;
      const text = await rpc(token, 'tools/call', { name: t.name, arguments: args }); if (!/"isError":true/.test(text)) answered++; if (told(text).length) bad.push(t.name);
    }
    assert.ok(answered > (role === 'office' ? 50 : 8), `${role}: ${answered} of ${tools.length} answered`); assert.deepEqual(bad, [], role);
  }
});

test('a test sign-in link says https wherever the app is on https', async () => {
  const office = F.accounts.find(a => a.role === 'office').id; assert.match(ok(await O.post(`/api/ops/test-accounts/${office}/link`)).url, /^http:\/\/localhost:\d+\/api\/auth\/test\/[0-9a-f]{48}$/);
  const { startServer } = await import('./harness.mjs'), live = await startServer(F.url, { APP_URL: 'https://app.example.test' });
  try { const r = await fetch(`${live.base}/api/ops/test-accounts/${office}/link`, { method: 'POST', headers: { cookie: `sh_session=${O.token}`, origin: 'https://app.example.test' } }); assert.equal(r.status, 200); assert.match((await r.json()).url, /^https:\/\//); } finally { await live.stop(); }
});
