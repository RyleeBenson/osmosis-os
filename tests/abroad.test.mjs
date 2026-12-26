// A company outside Canada (2026-12-25): its people's phone numbers, its addresses, its import file and what its screens are told.
// A Canadian company's numbers and addresses are read exactly as before.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fixture, sql } from './harness.mjs';
import { countryOf, countryIn, e164, badPhone, lessPhones } from '../worker/src/country.ts';
import { zones } from '../worker/src/zones.ts';

const asked = []; const maps = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x'), only = u.searchParams.get('countrySet') ?? '', what = u.searchParams.get('query'); asked.push([only, what]);
  const hit = /nowhere/.test(what) || (/Paris/.test(what) && only === 'GB') ? [] : [{ position: { lat: only === 'CA' ? 53.5 : only === 'AU' ? -33.8 : 51.5, lon: only === 'AU' ? 151.2 : -0.1 }, address: { freeformAddress: what, countryCode: only || 'FR', country: only || 'France' } }];
  r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify({ results: hit }));
});
let F, O; const q = (s, v) => sql(F.url, s, v), zone = z => q(`UPDATE companies SET timezone=$1 WHERE id='acme'`, [z]);
before(async () => { await new Promise(r => maps.listen(0, '127.0.0.1', r)); F = await fixture('abroad', { MAPS_KEY: 'k', MAPS_URL: `http://127.0.0.1:${maps.address().port}` }); O = F.roles.owner; });
after(async () => { await F?.close(); maps.close(); });

test('the country comes from the time zone, and an address can name another', () => {
  for (const [z, c] of [['America/Edmonton', 'CA'], ['America/Toronto', 'CA'], ['America/Chicago', 'US'], ['Europe/London', 'GB'], ['Australia/Sydney', 'AU'], ['Asia/Kolkata', 'IN'], ['Asia/Dubai', 'AE'], ['Pacific/Auckland', 'NZ'], ['America/Mexico_City', 'MX'], ['UTC', 'CA'], ['', 'CA'], [null, 'CA'], ['nonsense', 'CA']]) assert.equal(countryOf(z), c, String(z));
  const lost = zones().map(z => z.value).filter(z => countryOf(z) === 'CA').filter(z => !/^America\//.test(z)); assert.ok(lost.every(z => /^(UTC|Etc|Antarctica|Atlantic\/South_Georgia|Indian\/Kerguelen|Pacific\/(Midway|Wake|Pitcairn))/.test(z)), lost.join(' '));
  for (const [a, c] of [['10 High St, Leeds, UK', 'GB'], ['5 Rue X, Paris, France', 'FR'], ['12 Main St, Atlanta, Georgia', ''], ['Jordan', ''], ['4410 50 Ave, Whitecourt AB', ''], ['1 Oak Rd, Austin, USA', 'US']]) assert.equal(countryIn(a), c, a);
});

test('Canadian and American numbers read exactly as they did', () => {
  const was = raw => { const d = String(raw ?? '').replace(/[^\d+]/g, ''); if (/^\+\d{10,15}$/.test(d)) return d; const n = d.replace(/\D/g, ''); return n.length === 10 ? `+1${n}` : n.length === 11 && n.startsWith('1') ? `+${n}` : ''; };
  for (const x of ['780-555-0100', '(780) 555-0100', '1 780 555 0100', '+17805550100', '+1 (780) 555-0100', '7805550100', '555-0100', '', null, undefined, 'none', '123', '780-555-0100 x12', '780-555-0100 / 780-555-0101', '+447700900123', '911', '1234567890123'])
    for (const c of ['CA', 'US']) assert.equal(e164(x, c), was(x), `${x} ${c}`);
});

test('numbers from other countries, as people there write them', () => {
  for (const [x, c, n] of [['07700 900123', 'GB', '+447700900123'], ['020 7946 0958', 'GB', '+442079460958'], ['+44 (0)7700 900123', 'CA', '+447700900123'], ['0044 7700 900123', 'GB', '+447700900123'], ['0412 345 678', 'AU', '+61412345678'], ['98765 43210', 'IN', '+919876543210'], ['050 123 4567', 'AE', '+971501234567'], ['55 1234 5678', 'MX', '+525512345678'], ['8123 4567', 'SG', '+6581234567'], ['+65 8123 4567', 'CA', '+6581234567'], ['011 44 7700 900123', 'CA', '+447700900123'], ['+1 780 555 0100', 'GB', '+17805550100'], ['12345', 'GB', ''], ['call me', 'GB', ''], ['020 7946 0958 ext 4', 'GB', '']])
    assert.equal(e164(x, c), n, `${x} in ${c}`);
  assert.match(badPhone('your mobile', 'CA'), /10-digit/); assert.match(badPhone('your mobile', 'GB'), /dial it locally/);
});

test('a number from abroad rewritten from the source is not called made up, and a changed digit still is', () => {
  const left = (t, src) => lessPhones(t, src).trim();
  assert.equal(left('+44 7700 900123', 'Call 07700 900123 today'), ''); assert.equal(left('020 7946 0958', 'Tel: +44 (0)20 7946 0958'), ''); assert.equal(left('+61 2 9374 4000', '(02) 9374 4000'), '');
  assert.equal(left('+44 7700 900124', 'Call 07700 900123 today'), '+44 7700 900124'); assert.equal(left('+44 7800 900123', '07700 900123'), '+44 7800 900123');
  assert.equal(left('+1 881 555 0100', '780-555-0100'), '+1 881 555 0100'); assert.equal(left('2027-02-15 0.25', '2027-02-15 0.25'), '2027-02-15 0.25');
});

test('a company in Britain: the mobile is saved, texts go to it, and a caller is recognised', async () => {
  await zone('Europe/London');
  const m = (await O.get('/api/ops/meta')).json; assert.equal(m.company.country, 'GB'); assert.equal(m.company.dial, '44');
  assert.equal((await O.post('/api/me', { phone: '07700 900123' })).status, 200); assert.equal((await q(`SELECT phone FROM users WHERE id='t-owner'`))[0].phone, '+447700900123');
  const bad = await O.post('/api/me', { phone: '12' }); assert.equal(bad.status, 400); assert.match(bad.json.error, /\+ and the country code/);
  await O.post('/api/me', { phone: '' }); assert.equal((await q(`SELECT phone FROM users WHERE id='t-owner'`))[0].phone, '');
  const [p] = await q(`UPDATE people SET phone='07700 900456' WHERE id=(SELECT id FROM people ORDER BY id LIMIT 1) RETURNING id, name`);
  const s = await O.post('/api/ops/sms/send', { person_id: p.id, body: 'Hello' }); assert.equal(s.status, 200, s.text);
  assert.equal((await q(`SELECT phone FROM sms_messages WHERE company_id='acme' ORDER BY created_at DESC LIMIT 1`))[0].phone, '+447700900456');
  const list = await O.get('/api/ops/sms'); assert.ok(list.text.includes(p.name), 'the number is shown with its person');
  await zone('America/Edmonton');
  assert.equal((await O.post('/api/me', { phone: '780 555 0142' })).status, 200); assert.equal((await q(`SELECT phone FROM users WHERE id='t-owner'`))[0].phone, '+17805550142');
  assert.match((await O.post('/api/me', { phone: '555 0142' })).json.error, /10-digit/);
});

test('an address is looked up in the company’s country, the one it names, then anywhere', async () => {
  const yard = async a => { asked.length = 0; const r = await O.post('/api/ops/setup/yards', { name: `Shop ${Math.random()}`, address: a }); assert.equal(r.status, 200, r.text); return r.json; };
  assert.equal((await yard('4410 50 Ave, Whitecourt AB')).lat, 53.5); assert.deepEqual(asked.map(x => x[0]), ['CA']);
  await zone('Australia/Sydney'); const y = await yard('1 George St, Sydney'); assert.equal(y.lat, -33.8); assert.equal(y.located, true); assert.equal(y.found, '1 George St, Sydney'); assert.deepEqual(asked.map(x => x[0]), ['AU']);
  await yard('10 High St, Leeds, UK'); assert.deepEqual(asked.map(x => x[0]), ['GB']);
  await zone('Europe/London'); const p = await O.get('/api/ops/setup/places?q=Paris'); assert.equal(p.json.places[0].label, 'Paris, France');
  assert.equal((await yard('nowhere')).located, false);
  const own = await O.post('/api/ops/setup/yards', { name: 'By hand', address: '', lat: -36.85, lon: 174.76 }); assert.equal(own.json.lat, -36.85);
  await zone('America/Edmonton');
});

test('the customer list to fill in has that country’s columns, and comes back in', async () => {
  const head = async z => { await zone(z); return (await O.get('/api/ops/import/template/customers')).text; };
  assert.match(await head('America/Edmonton'), /City,Province,Postal code,Notes/); assert.match(await head('America/Denver'), /City,State,ZIP code,Notes/);
  const gb = await head('Europe/London'); assert.match(gb, /City,Region,Postal code,Country,Notes/); for (const t of [gb, await head('America/Denver'), await head('America/Edmonton')]) { const [h, r] = t.trim().split('\n'); assert.equal(h.split(',').length, r.split(',').length); }
  await zone('America/Edmonton');
});

test("a customer's site with a street address goes on the map, wherever the company is", async () => {
  await zone('Australia/Sydney');
  const c = await O.post('/api/ops/customers', { name: 'Harbour Bakery' }); assert.equal(c.status, 200, c.text);
  const s = await O.post(`/api/ops/customers/${c.json.id}/sites`, { name: 'Main kitchen', lsd: '12 Harbour Street, Sydney NSW 2000, second floor, ring twice' }); assert.equal(s.status, 200, s.text);
  const [row] = await q('SELECT lsd, lat, lon FROM sites WHERE id=$1', [s.json.id]);
  assert.equal(row.lsd, '12 Harbour Street, Sydney NSW 2000, second floor, ring twice'); assert.equal(Number(row.lat), -33.8); assert.equal(Number(row.lon), 151.2);
  const none = await O.post(`/api/ops/customers/${c.json.id}/sites`, {}); assert.equal(none.json.error, 'Name the site.');
});

test('the weekly sales report says who to call from the deals themselves', async () => {
  const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  for (const [n, d] of [['Late one', -3], ['This week', 2], ['Next month', 30]]) await O.post('/api/ops/crm/opportunities', { name: n, next_step: 'Call', next_date: day(d) });
  const r = await O.get('/api/ops/crm/report'); assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.dueToCall.map(x => x.name).filter(x => ['Late one', 'This week', 'Next month'].includes(x)), ['Late one', 'This week']); assert.equal('topUncontactedProspects' in r.json, false);
});
