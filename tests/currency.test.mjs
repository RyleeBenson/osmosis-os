// The money a company works in (2026-12-25): it was Canadian dollars for everyone. What is held here: a new company starts in its
// country's currency; everything a customer sees says which money it is; the currency can't change once something went out in it;
// people who may not see prices don't see them in any currency; cards are charged in the right units; and nothing is converted.
// That Canadian companies see no change is held by tests/tax.test.mjs, against a record made before either change.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fixture, as, sql } from './harness.mjs';
import * as M from '../worker/src/ops/currency.ts';

const mail = [], stripe = []; let acctCountry = 'gb';
const fake = http.createServer((q, r) => { let b = ''; q.on('data', d => { b += d; }); q.on('end', () => {
  const p = new URL(q.url, 'http://x').pathname, json = (c, x) => { r.writeHead(c, { 'content-type': 'application/json', 'request-id': 'req_t' }); r.end(JSON.stringify(x)); };
  if (p === '/emails:send') { mail.push(JSON.parse(b)); return json(202, { id: 'm' }); }
  stripe.push({ method: q.method, path: p, body: b, form: new URLSearchParams(b), idem: q.headers['idempotency-key'] ?? '' });
  if (p.startsWith('/v2/core/accounts')) return json(200, { id: 'acct_1Test', object: 'v2.core.account', livemode: false, display_name: 'X', dashboard: 'full', identity: { country: acctCountry }, configuration: { merchant: { capabilities: { card_payments: { status: 'active' } } } }, requirements: { entries: [] } });
  if (p === '/v2/core/account_links') return json(200, { object: 'v2.core.account_link', account: 'acct_1Test', url: 'https://connect.stripe.com/setup/s/test', livemode: false });
  if (p === '/v1/checkout/sessions') return json(200, { id: `cs_test_${stripe.length}`, object: 'checkout.session', status: 'open', livemode: false, url: 'https://checkout.stripe.com/c/pay/x' });
  json(404, { error: { type: 'invalid_request_error', message: 'no stand-in' } });
}); });
let F, O, anon, cust; const q = (s, v) => sql(F.url, s, v), ok = r => { assert.equal(r.status, 200, r.text); return r.json; };
const L = [{ code: 'WORK', label: 'Work', kind: 'labour', uom: 'hr', qty: 4, rate: 25.5 }];
const pick = currency => O.patch('/api/ops/settings', { currency });
const mkQuote = async (lines = L) => ok(await O.post('/api/ops/quotes', { customer_id: cust, title: 'Job', est_date: '2027-03-01', valid_until: '2099-01-01', lines })).id;
const send = async id => '/api/quote/' + ok(await O.post(`/api/ops/quotes/${id}/send`, { to: 'buyer@customer.internal' })).link.split('/q/')[1];
/** Puts the company in a country and currency with nothing sent, whatever the test before it did. */
const fresh = async (zone, currency) => {
  for (const t of ['invoice_payments', 'quotes', 'invoices', 'field_tickets']) await q(`DELETE FROM ${t}`);
  await q(`UPDATE companies SET timezone=$1, settings=((settings::jsonb - 'currency' - 'currencyPicked') || $2::jsonb)::text WHERE id='acme'`, [zone, JSON.stringify({ tax: { name: 'VAT', rate: 20, claim: true }, ...(currency ? { currency } : {}) })]);
};
const code = async () => ok(await O.get('/api/ops/meta')).currency;

before(async () => {
  await new Promise(r => fake.listen(0, '127.0.0.1', r)); const at = `http://127.0.0.1:${fake.address().port}`;
  F = await fixture('money', { ACS_ENDPOINT: at, ACS_KEY: Buffer.from('k').toString('base64'), STRIPE_SECRET_KEY: 'rk_test_platform', STRIPE_API_BASE: at, STRIPE_WEBHOOK_CONNECT: 'whsec_a', STRIPE_WEBHOOK_ACCOUNTS: 'whsec_b' }, { company: 'Fresh Co' });
  O = F.roles.owner; anon = as(F.server.base, 'nobody'); cust = ok(await O.post('/api/ops/customers', { name: 'First Customer', billing_email: 'pay@customer.internal' })).id;
});
after(async () => { await F?.close(); fake.close(); });

test('amounts are written with the company’s own sign and decimals', () => {
  assert.equal(M.cash(1234.5, 'CAD'), '$1,234.50'); assert.equal(M.cash(1234.5, 'GBP'), '£1,234.50'); assert.equal(M.cash(1234.5, 'JPY'), '¥1,235'); assert.equal(M.cash(1.2345, 'BHD').replace(/\s/g, ' '), 'BHD 1.235');
  assert.equal(M.signed(-5, 'EUR'), '-€5.00'); assert.equal(M.flat(1234.5, 'GBP'), '£1234.50'); assert.equal(M.cash0(1234.5, 'USD'), '$1,235');
  assert.equal(M.roundTo(10.456, 'GBP'), 10.46); assert.equal(M.roundTo(10.456, 'JPY'), 10); assert.equal(M.roundRate(1.5, 'JPY'), 1.5);
  for (const c of M.CODES) { assert.ok(M.sym(c), c); assert.ok(M.currencyName(c), c); assert.match(M.cash(1, c), /1/, c); }
  assert.equal(M.amountsIn('CAD'), ''); assert.match(M.amountsIn('USD'), /US dollars/); assert.equal(M.currencySays('CAD'), ''); assert.match(M.currencySays('GBP'), /GBP/);
});

test('a country’s currency, and Canadian dollars when nothing or nonsense is saved', () => {
  for (const [a, c] of [['CA', 'CAD'], ['US', 'USD'], ['GB', 'GBP'], ['IE', 'EUR'], ['JP', 'JPY'], ['AU', 'AUD'], ['ZZ', 'CAD']]) assert.equal(M.currencyIn(a), c, a);
  for (const s of [undefined, {}, { currency: 'cad' }, { currency: 'XYZ' }, { currency: '__proto__' }, { currency: 5 }]) assert.equal(M.currencyOf(s), 'CAD');
});

test('what a person types is read in the company’s money, and another country’s sign is never taken for it', () => {
  assert.equal(M.bare('£1,250.00', 'GBP'), '1250.00'); assert.equal(M.bare('$1,250', 'CAD'), '1250'); assert.equal(M.bare('85,50 €', 'EUR'), '85.50'); assert.equal(M.bare('1.250,50', 'EUR'), '1250.50');
  assert.ok(Number.isNaN(Number(M.bare('€500', 'CAD')))); assert.ok(Number.isNaN(Number(M.bare('$500', 'GBP'))));
});

test('amounts are found in a text in any currency, so they can be hidden', () => {
  for (const [t, c] of [['Invoice sent, $1,234.50 owing', 'CAD'], ['Quote accepted £900', 'GBP'], ['Paid kr 500 today', 'NOK'], ['Paid 500 kr today', 'NOK'], ['It was €85.50', 'CAD'], ['CHF 1,200 due', 'CHF']])
    assert.doesNotMatch(t.replace(M.moneyWords(c), '(hidden)'), /\d/, `${t} ${c}`);
  assert.equal('Unit 12 left at 08:30'.replace(M.moneyWords('NOK'), 'X'), 'Unit 12 left at 08:30');
});

test('card units: pence, whole yen, and back', () => {
  assert.equal(M.toCard(12.34, 'GBP'), 1234); assert.equal(M.toCard(1234, 'JPY'), 1234); assert.equal(M.fromCard(1234, 'JPY'), 1234); assert.equal(M.fromCard(1234, 'GBP'), 12.34);
  assert.equal(M.toCard(500, 'ISK'), 50000, 'Stripe counts two decimals in krona'); assert.equal(M.toCard(19.99, 'CAD'), 1999);
  assert.equal(M.cardMoney('BHD'), false); assert.equal(M.cardMoney('GBP'), true); assert.equal(M.cardCountry('GB'), true); assert.equal(M.cardCountry('BR'), false);
  assert.equal(M.big(1500, 'GBP'), 1500); assert.equal(M.big(1500, 'JPY'), 150000);
});

test('an owner picks the currency, the country suggests one, and nobody else can', async () => {
  await fresh('Europe/London'); assert.equal(await code(), 'CAD', 'a company from before keeps Canadian dollars');
  const s = ok(await O.get('/api/ops/currency')); assert.deepEqual([s.code, s.usual, s.held], ['CAD', 'GBP', '']); assert.match(s.country, /United Kingdom/);
  for (const bad of ['gbp', 'XYZ', '', null, 5, { a: 1 }]) assert.notEqual((await pick(bad)).status, 200, JSON.stringify(bad));
  assert.equal(await code(), 'CAD');
  ok(await pick('GBP')); assert.equal(await code(), 'GBP');
  await q(`UPDATE memberships SET role='dispatcher' WHERE user_id='t-owner'`);
  try { assert.equal((await pick('USD')).status, 403); assert.equal((await O.get('/api/ops/currency')).status, 403); } finally { await q(`UPDATE memberships SET role='owner' WHERE user_id='t-owner'`); }
  assert.equal(await code(), 'GBP');
});

test('a quote in pounds: the page, the email and the signature all say pounds', async () => {
  await fresh('Europe/London', 'GBP'); mail.length = 0; const id = await mkQuote(), link = await send(id), page = ok(await anon.get(link));
  assert.equal(page.currency, 'GBP'); assert.equal(page.quote.total, 122.4);
  const m = JSON.stringify(mail[0]); assert.match(m, /£122\.40/); assert.match(m, /Amounts are in British pounds/); assert.doesNotMatch(m, /\$\d/);
  ok(await anon.post(link, { decision: 'accept', name: 'Pat', seal: page.quote.seal, agree: true }));
  const ev = JSON.stringify(await q(`SELECT title, body FROM events WHERE title ~ 'Q-'`)); assert.doesNotMatch(ev, /\$\d/);
});

test('what the customer agreed to includes the currency, and a Canadian quote’s fingerprint has nothing new in it', async () => {
  await fresh('Europe/London', 'GBP'); const link = await send(await mkQuote()), a = ok(await anon.get(link)).quote.seal;
  await q(`UPDATE companies SET settings=(settings::jsonb || '{"currency":"USD"}'::jsonb)::text WHERE id='acme'`); const b = ok(await anon.get(link)).quote.seal;
  assert.notEqual(a, b); assert.notEqual((await anon.post(link, { decision: 'accept', name: 'Pat', seal: a, agree: true })).status, 200, 'a quote that changed money while it was open is not signed');
});

test('once something went out the currency stays, and the reason names it', async () => {
  await fresh('Europe/London', 'GBP'); const draft = await mkQuote(); ok(await pick('USD')); ok(await pick('GBP'));
  await send(draft); const [{ number }] = await q('SELECT number FROM quotes WHERE id=$1', [draft]);
  const r = await pick('USD'); assert.notEqual(r.status, 200); assert.ok(r.json.error.includes(number), r.text); assert.match(r.json.error, /British pounds/); assert.equal(await code(), 'GBP');
  assert.ok(ok(await O.get('/api/ops/currency')).held.includes(number)); ok(await pick('GBP'));
  await q(`UPDATE quotes SET sample=1`); assert.equal(ok(await O.get('/api/ops/currency')).held, '', 'sample records never hold it');
});

test('every kind of document holds it, and a void invoice only when it was paid on', async () => {
  await fresh('Europe/London', 'GBP'); const now = new Date().toISOString(), held = async () => ok(await O.get('/api/ops/currency')).held;
  await q(`INSERT INTO invoices (id,number,customer_id,status,issue_date,due_date,po,afe,subtotal,gst,total,created_by,created_at,updated_at) VALUES ('iv','INV-1',$1,'draft','2026-12-01','2026-12-31','','',100,20,120,'x',$2,$2)`, [cust, now]);
  assert.equal(await held(), ''); for (const s of ['sent', 'paid']) { await q('UPDATE invoices SET status=$1', [s]); assert.match(await held(), /INV-1/, s); }
  await q(`UPDATE invoices SET status='void'`); assert.equal(await held(), '');
  await q(`INSERT INTO invoice_payments (id,invoice_id,livemode,account_id,checkout_session,amount_cents,currency,status,platform_fee_cents,created_at,updated_at) VALUES ('p1','iv',0,'acct_1Test','cs_x',12000,'gbp','paid',60,$1,$1)`, [now]); assert.match(await held(), /INV-1/);
  await fresh('Europe/London', 'GBP');
  const { id } = ok(await O.post('/api/ops/tickets', { customer_id: cust, work_date: '2026-12-01', start_at: '2026-12-01T08:00', end_at: '2026-12-01T12:00', description: 'Work' })); assert.equal(await held(), ''); ok(await O.put(`/api/ops/tickets/${id}`, { lines: L }));
  ok(await O.post(`/api/ops/tickets/${id}/sign`, { name: 'Pat', data: 'data:image/png;base64,AAAA' })); assert.notEqual(await held(), '');
});

test('a time zone in another country brings its currency only while nobody chose and nothing went out', async () => {
  const zone = async z => ok(await O.patch('/api/ops/settings', { timezone: z }));
  await fresh('America/Edmonton'); await zone('America/Vancouver'); assert.equal(await code(), 'CAD'); await zone('Europe/London'); assert.equal(await code(), 'GBP'); await zone('America/Chicago'); assert.equal(await code(), 'USD');
  ok(await pick('EUR')); await zone('Europe/London'); assert.equal(await code(), 'EUR', 'the owner chose');
  await fresh('America/Edmonton'); await send(await mkQuote()); await zone('Europe/London'); assert.equal(await code(), 'CAD', 'something went out');
});

test('yen has no decimals anywhere: lines, tax and totals are whole', async () => {
  await fresh('Asia/Tokyo', 'JPY'); const id = await mkQuote([{ ...L[0], qty: 3, rate: 333.33 }]), x = ok(await O.get(`/api/ops/quotes/${id}`));
  for (const k of ['subtotal', 'gst', 'total']) assert.equal(x[k], Math.round(x[k]), k); assert.equal(x.subtotal, 1000); assert.equal(x.total, 1200);
});

test('screens and files for a company in pounds have no dollar amounts in them', async () => {
  await fresh('Europe/London', 'GBP'); await send(await mkQuote()); await mkQuote();
  for (const p of ['home', 'catchup', 'finance/summary', 'finance/forecast', 'quotes', 'reports', 'events']) { const r = await O.get(`/api/ops/${p}`); if (r.status === 404) continue; assert.equal(r.status, 200, `${p} ${r.text.slice(0, 200)}`); assert.doesNotMatch(r.text, /\$\d/, p); }
});

