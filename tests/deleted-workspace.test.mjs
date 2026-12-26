// A workspace its owner deleted (2026-12-25): every link and address that opens without a sign-in stops the same minute, nothing
// new is taken in for it, and all of it works again if Service Road brings the workspace back inside the 30 days.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, sql, as } from './harness.mjs';

let F, O, anon, at = {}; const q = (s, v) => sql(F.url, s, v);
const FC = 'acme.fieldcapkey0123456789';
before(async () => {
  F = await fixture('deleted', { FREE_ACCOUNTS: 'on' }); O = F.roles.owner; anon = as(F.server.base, 'nobody');
  const cust = (await q(`SELECT customer_id FROM memberships WHERE role='customer' AND customer_id IS NOT NULL LIMIT 1`))[0].customer_id;
  const quote = (await O.post('/api/ops/quotes', { customer_id: cust, title: 'Tank clean', est_date: '2027-03-01', valid_until: '2099-01-01', lines: [{ code: 'A', label: 'Truck', kind: 'equipment', uom: 'hr', qty: 2, rate: 100 }] })).json.id;
  at.quote = '/api/quote/' + (await O.post(`/api/ops/quotes/${quote}/send`, { link_only: true })).json.link.split('/q/')[1];
  const tk = (await O.post('/api/ops/tickets', { customer_id: cust, work_date: '2026-12-01', start_at: '2026-12-01T08:00', end_at: '2026-12-01T16:00', description: 'Work' })).json.id;
  await O.put(`/api/ops/tickets/${tk}`, { lines: [{ code: 'A', label: 'Truck', kind: 'equipment', uom: 'hr', qty: 2, rate: 100 }] });
  const sent = await O.post(`/api/ops/tickets/${tk}/submit`, { email: 'boss@customer.internal' }); assert.equal(sent.status, 200, sent.text);
  at.ticket = '/api/approve/' + (await q('SELECT approval_token t FROM field_tickets WHERE id=$1', [tk]))[0].t;
  const cal = await O.post('/api/ops/calendar/feeds', { kind: 'me' }); assert.equal(cal.status, 200, cal.text); at.calendar = new URL(cal.json.url).pathname;
  await q(`INSERT INTO connectors (company_id,provider,status,config,updated_at) VALUES ('acme','fieldcap','connected',$1,'2026-12-25') ON CONFLICT (company_id,provider) DO UPDATE SET config=excluded.config`, [JSON.stringify({ inbound: FC })]);
});
after(async () => { await F?.close(); });
const close = on => q(`UPDATE companies SET settings=(${on ? `settings::jsonb || '{"closed":{"at":"2026-12-25T00:00:00Z","by":"owner"}}'::jsonb` : `settings::jsonb - 'closed'`})::text WHERE id='acme'`);
const mail = () => anon.post(`/api/inbound/fieldcap/${FC}`, { subject: 'Tickets', text: 'none' });

test('links that need no sign-in close with the workspace and open again if it is brought back', async () => {
  for (const [k, p] of Object.entries(at)) assert.equal((await anon.get(p)).status, 200, `${k} works before`);
  assert.notEqual((await mail()).status, 404, 'the FieldCap address works before');
  const seal = (await anon.get(at.quote)).json.quote.seal;
  await close(true);
  for (const [k, p] of Object.entries(at)) { const r = await anon.get(p); assert.equal(r.status, 404, `${k} is closed`); assert.ok(!r.text.includes('Acme'), `${k} names nobody`); }
  assert.equal((await anon.post(at.quote, { decision: 'accept', name: 'Pat', seal, agree: true })).status, 404, 'nobody can sign');
  assert.equal((await anon.post(at.ticket, { decision: 'approve', name: 'Pat', data: 'data:image/png;base64,AAAA' })).status, 404, 'nobody can approve');
  assert.equal((await mail()).status, 404, 'no import by email');
  assert.equal((await q(`SELECT COUNT(*)::int n FROM quotes WHERE status='accepted' AND sample=0`))[0].n, 0);
  await close(false);
  for (const [k, p] of Object.entries(at)) assert.equal((await anon.get(p)).status, 200, `${k} works again`);
});

test('somebody whose only workspace is deleted can start another', async () => {
  await close(true);
  const start = () => O.post('/api/signup/request', { company: 'Second Try', timezone: 'Europe/London', agree: true, free: true });
  const r = await start(); assert.equal(r.status, 200, r.text); assert.ok(r.json.company);
  const again = await start(); assert.equal(again.status, 400); assert.match(again.json.error, /already part of a company/);
  await close(false);
});
