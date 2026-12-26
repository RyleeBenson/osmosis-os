// Each owner sets the tax they charge, instead of everyone getting GST 5%. Three promises are held here:
// a company on GST sees no change at all (against a record made by the version before, tests/fixtures/gst-before.json);
// a document keeps the tax it was made with, whatever the setting says later; and nobody is given a tax they didn't choose.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { fixture, as, sql } from './harness.mjs';
import { gstCompany, steady, lasting } from './gst-company.mjs';
import { readTax, taxWords, taxOn, depositOk, cardTax, billCost, taxNumber, NOT_SAID, GST5 } from '../worker/src/ops/tax.ts';

const HST = { name: 'HST', rate: 13, claim: true }, NONE = { none: true }, VAT = { name: 'VAT', rate: 20, claim: true };
const mail = [], post = http.createServer((q, r) => { let b = ''; q.on('data', d => { b += d; }); q.on('end', () => { if (q.url.startsWith('/emails')) mail.push(JSON.parse(b)); r.writeHead(202, { 'content-type': 'application/json' }); r.end('{"id":"m"}'); }); });
let F, O, anon, cust; const q = (s, v) => sql(F.url, s, v), L = [{ code: 'WORK', label: 'Work', kind: 'labour', uom: 'hr', qty: 4, rate: 25 }];
const ok = r => { assert.equal(r.status, 200, r.text); return r.json; };
const say = async tax => ok(await O.patch('/api/ops/settings', { tax }));
const mkQuote = async (b = {}) => ok(await O.post('/api/ops/quotes', { customer_id: cust, title: 'Job', est_date: '2027-03-01', valid_until: '2099-01-01', lines: L, ...b })).id;
const quote = async id => ok(await O.get(`/api/ops/quotes/${id}`));
const send = async id => '/api/quote/' + ok(await O.post(`/api/ops/quotes/${id}/send`, { to: 'buyer@customer.internal' })).link.split('/q/')[1];
const ticket = async (b = {}) => { const { id } = ok(await O.post('/api/ops/tickets', { customer_id: cust, work_date: '2026-12-01', start_at: '2026-12-01T08:00', end_at: '2026-12-01T12:00', description: 'Work', ...b })); ok(await O.put(`/api/ops/tickets/${id}`, { lines: L })); return id; };
const bill = async id => { ok(await O.post(`/api/ops/tickets/${id}/sign`, { name: 'Pat', data: 'data:image/png;base64,AAAA' })); ok(await O.post(`/api/ops/tickets/${id}/approve`)); return ok(await O.post('/api/ops/invoices', { ticket_ids: [id] })).invoices[0].id; };
const invoice = async id => ok(await O.get(`/api/ops/invoices/${id}`)), money = x => [x.subtotal, x.gst, x.total];

before(async () => {
  await new Promise(r => post.listen(0, '127.0.0.1', r));
  F = await fixture('tax', { ACS_ENDPOINT: `http://127.0.0.1:${post.address().port}`, ACS_KEY: Buffer.from('k').toString('base64') }, { company: 'Fresh Co' });
  O = F.roles.owner; anon = as(F.server.base, 'nobody'); cust = ok(await O.post('/api/ops/customers', { name: 'First Customer' })).id;
});
after(async () => { await F?.close(); post.close(); });

test('a company on GST gets the same quotes, tickets, invoices, emails and files as before owners could choose', async () => {
  const want = JSON.parse(fs.readFileSync(new URL('./fixtures/gst-before.json', import.meta.url))), got = lasting(steady(await gstCompany()));
  // Since 2026-12-25 the pages for people outside also carry which money it is, in their data and not on the page. For this company: CAD.
  delete want['payment page'];   // card payments are not in this edition
  for (const k of ['signing page', 'signing page with options', 'approval page']) { assert.equal(got[k].body.currency, 'CAD', k); delete got[k].body.currency; }
  for (const k of Object.keys(want)) assert.deepEqual(got[k], want[k], k);
});

test('a new company is given no tax until the owner says, and the customer is told', async () => {
  const m = ok(await O.get('/api/ops/meta')); assert.equal(m.tax.rate, null);
  const id = await mkQuote(), x = await quote(id); assert.deepEqual(money(x), [100, 0, 100]); assert.equal(x.tax.rate, null); assert.match(x.no_deposit, /Say which tax you charge/);
  mail.length = 0; const link = await send(id), seen = ok(await anon.get(link)).quote; assert.equal(seen.tax.rate, null); assert.equal(seen.total, 100);
  assert.match(mail[0].content.html, /Tax is not included/); assert.doesNotMatch(JSON.stringify(mail[0]), /GST/);
  assert.notEqual((await O.post(`/api/ops/quotes/${id}/deposit`, { pct: 25 })).status, 200);
});

test('saying it fills what is still a draft, and leaves what a customer has', async () => {
  const sent = await mkQuote(); await send(sent); const draft = await mkQuote(), t = await ticket(), open = await ticket();
  ok(await O.post(`/api/ops/tickets/${t}/sign`, { name: 'Pat', data: 'data:image/png;base64,AAAA' })); ok(await O.post(`/api/ops/tickets/${t}/approve`));
  await say(HST);
  assert.deepEqual(money(await quote(draft)), [100, 13, 113]); assert.deepEqual(money(await quote(sent)), [100, 0, 100]);
  assert.deepEqual(money(ok(await O.get(`/api/ops/tickets/${open}`))), [100, 13, 113]);
  // Work approved before the tax was said: the list shows what the invoice will be, and the invoice carries the tax.
  const r = ok(await O.get('/api/ops/invoices')).ready.find(x => x.id === t); assert.equal(r.total, 113); assert.equal('subtotal' in r, false);
  const { invoices } = ok(await O.post('/api/ops/invoices', { ticket_ids: [t] })), i = await invoice(invoices[0].id); assert.deepEqual(money(i), [100, 13, 113]); assert.deepEqual(i.tax, { name: 'HST', rate: 13 });
});

test('a document keeps the tax it was made with; a draft can take the new one', async () => {
  await say(HST); const id = await mkQuote(), draft = await mkQuote(), t = await ticket(), link = await send(id), inv = await bill(await ticket());
  const first = ok(await anon.get(link)).quote;
  await say({ name: 'HST', rate: 15, claim: true });
  assert.deepEqual(money(await quote(id)), [100, 13, 113]); assert.deepEqual(money(await invoice(inv)), [100, 13, 113]);
  assert.equal(ok(await anon.get(link)).quote.seal, first.seal, 'the page the customer has open can still be signed');
  assert.equal(ok(await anon.post(link, { decision: 'accept', name: 'Pat', seal: first.seal, agree: true })).quote.total, 113);
  const d = await quote(draft); assert.deepEqual(money(d), [100, 13, 113]); assert.equal(d.tax_now.rate, 15);
  ok(await O.patch(`/api/ops/quotes/${draft}`, { tax: 'current' })); assert.deepEqual(money(await quote(draft)), [100, 15, 115]); assert.equal((await quote(draft)).tax_now, null);
  ok(await O.put(`/api/ops/tickets/${t}`, { lines: L })); assert.deepEqual(money(ok(await O.get(`/api/ops/tickets/${t}`))), [100, 13, 113], 'saving a ticket does not move its tax');
  ok(await O.put(`/api/ops/tickets/${t}`, { lines: L, tax: 'current' })); assert.deepEqual(money(ok(await O.get(`/api/ops/tickets/${t}`))), [100, 15, 115]);
});

test('two taxes never share an invoice', async () => {
  await say(HST); const a = await ticket({ po: 'P1' }); await say(VAT); const b = await ticket({ po: 'P1' });
  for (const id of [a, b]) { ok(await O.post(`/api/ops/tickets/${id}/sign`, { name: 'Pat', data: 'data:image/png;base64,AAAA' })); ok(await O.post(`/api/ops/tickets/${id}/approve`)); }
  const { invoices } = ok(await O.post('/api/ops/invoices', { ticket_ids: [a, b] })); assert.equal(invoices.length, 2);
  assert.deepEqual((await Promise.all(invoices.map(i => invoice(i.id)))).map(i => `${i.tax.name} ${i.total}`).sort(), ['HST 113', 'VAT 120']);
});

test('deposits: HST and no tax yes, VAT not yet, and the quote says why', async () => {
  await say(VAT); const v = await quote(await mkQuote({ on_sign: { deposit_pct: 25 } })); assert.match(v.no_deposit, /VAT is due on the deposit/);
  const link = await send(v.id), page = ok(await anon.get(link)).quote; assert.equal(page.deposit_pct, 0, 'the customer is not told of a deposit we will not make');
  ok(await anon.post(link, { decision: 'accept', name: 'Pat', seal: page.seal, agree: true })); assert.equal((await quote(v.id)).deposit, null);
  for (const [t, name] of [[HST, 'HST'], [NONE, '']]) { await say(t); const id = await mkQuote({ on_sign: { deposit_pct: 25 } }), l = await send(id), p = ok(await anon.get(l)).quote; assert.equal(p.deposit_pct, 25);
    ok(await anon.post(l, { decision: 'accept', name: 'Pat', seal: p.seal, agree: true })); const dep = await invoice((await quote(id)).deposit.id); assert.deepEqual([...money(dep), dep.tax.name], [25, 0, 25, name]); }
});

test('no tax: nothing a customer or accountant gets names one', async () => {
  await say(NONE); mail.length = 0; const id = await mkQuote(); await send(id); const t = await ticket(); ok(await O.post(`/api/ops/tickets/${t}/submit`, { email: 'boss@customer.internal' })); const inv = await bill(t);
  assert.deepEqual(money(await invoice(inv)), [100, 0, 100]); assert.equal(mail.length, 2); assert.doesNotMatch(JSON.stringify(mail), /\bGST\b|\btax\b/i);
  assert.doesNotMatch((await O.get(`/api/ops/invoices/export.csv?ids=${inv}`)).text, /GST/);
});

test('the file for accounting carries the owner’s own tax code, or the tax’s name', async () => {
  await say({ ...HST, code: 'HST ON' }); const a = await bill(await ticket()); assert.match((await O.get(`/api/ops/invoices/export.csv?ids=${a}`)).text, /,HST ON,/);
  await say(VAT); const b = await bill(await ticket()); assert.match((await O.get(`/api/ops/invoices/export.csv?ids=${b}`)).text, /,VAT,/);
});

test('a browser cannot put its own tax on a ticket, and only an admin sets it', async () => {
  await say(HST); const id = await ticket({ tax: { name: 'Nothing', rate: 0 }, tax_rate: 0 }); assert.equal(ok(await O.get(`/api/ops/tickets/${id}`)).tax.rate, 13);
  for (const bad of [{ name: '', rate: 5 }, { name: 'VAT', rate: 'lots' }, { name: 'VAT', rate: '' }, { name: 'VAT', rate: -1 }, { name: 'VAT', rate: 250 }, { name: '<b>x</b>', rate: 5 }, 'VAT', null]) { const r = await O.patch('/api/ops/settings', { tax: bad }); assert.equal(r.status, 400, JSON.stringify(bad)); }
  assert.equal(ok(await O.get('/api/ops/meta')).tax.rate, 13);
  await q(`UPDATE memberships SET role='dispatcher' WHERE user_id='t-owner'`); try { assert.equal((await O.patch('/api/ops/settings', { tax: NONE })).status, 403); } finally { await q(`UPDATE memberships SET role='owner' WHERE user_id='t-owner'`); }
});

test('finance and the reports speak of the tax this company charges', async () => {
  await say(VAT); for (const p of ['finance/summary', 'finance/profit?by=customer', 'finance/forecast', 'catchup', 'home']) { const r = await O.get(`/api/ops/${p}`); if (r.status === 404) continue; assert.equal(r.status, 200, p); assert.doesNotMatch(r.text, /\bGST\b/, p); }
});

test('the words and sums', () => {
  assert.equal(taxOn(19.99, { name: 'Sales tax', rate: 8.25 }), 1.65); assert.equal(taxOn(100, NOT_SAID), 0);
  assert.deepEqual(readTax({ name: ' hst ', rate: '13%', claim: true }), { name: 'HST', rate: 13, claim: true, code: '' }); assert.equal(readTax({ name: 'Any', rate: 0 }).rate, 0);
  for (const s of ['before GST', 'Total incl. GST', 'Revenue · before GST']) assert.equal(taxWords(GST5, s), s);
  assert.equal(taxWords(readTax(HST), 'before GST'), 'before tax'); assert.equal(taxWords(readTax(NONE), 'Revenue · before GST'), 'Revenue'); assert.equal(taxWords(NOT_SAID, 'incl. GST'), 'before tax');
  assert.ok(depositOk(readTax(HST)) && depositOk(GST5) && depositOk(readTax(NONE)) && !depositOk(readTax(VAT)) && !depositOk(NOT_SAID) && !depositOk({ name: 'GST', rate: 10 }));
  assert.equal(cardTax(GST5), 1.05); assert.equal(cardTax(readTax(HST)), 1); assert.equal(taxNumber(readTax(VAT)), 'VAT number');
  assert.equal(billCost(GST5, { subtotal: 100, total: 105 }), 100); assert.equal(billCost(readTax({ name: 'Sales tax', rate: 8 }), { subtotal: 100, total: 108 }), 108);
});
