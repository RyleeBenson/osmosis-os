// Which lookups a small model is offered for a question (worker/src/small-ask.ts), against the app's real list of them.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build as bundle } from 'esbuild';

let S, all;
before(async () => {
  const r = await bundle({ stdin: { contents: `export * from './worker/src/small-ask'; export { lookupsFor, GUIDE } from './worker/src/ask';`, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', logLevel: 'error' });
  const m = { exports: {} }; new Function('module', 'exports', 'require', r.outputFiles[0].text)(m, m.exports, createRequire(import.meta.url)); S = m.exports;
  all = S.lookupsFor('owner', ['fleet', 'people', 'customers', 'business', 'sales', 'market', 'field', 'custom', 'inbox', 'spend', 'billing', 'safety', 'time'], false);
});

for (const [question, want] of [
  ['Who owes us money and how much?', 'receivables'],
  ['What jobs do we have on Monday?', 'jobs'],
  ['Which certificates expire in the next 30 days?', 'expiry_dates'],
  ['What was our revenue last month?', 'finance_summary'],
  ['Which quotes are still waiting for an answer?', 'quotes'],
  ['What is running low in stock?', 'inventory'],
  ['Which equipment is due back this week?', 'due_back'],
  ['How many hours did Dana work last week?', 'timesheets'],
  ['Who is working today?', 'day_sheets'],
  ['Which jobs lost money?', 'profit'],
  ['Who called today?', 'calls'],
  ['What did we pay Northgate Tire in October?', 'supplier_costs'],
  ['Who is our biggest supplier?', 'supplier_costs'],
]) test(`"${question}" is offered ${want}`, () => {
  const got = S.pickLookups(question, all, S.plainly(S.GUIDE), ['business_today', 'search_records']).map(t => t.name);
  assert.ok(got.includes(want), got.join(' ')); assert.ok(got.length <= S.SMALL.lookups);
});

test('a question that fits nothing still gets somewhere to look', () => {
  const pick = q => S.pickLookups(q, all, S.plainly(S.GUIDE), ['business_today', 'search_records']).map(t => t.name);
  for (const q of ['zzqx?', 'How many boxes of nitrile gloves do we have?']) for (const t of ['inventory', 'finance_summary', 'jobs', 'search_records']) assert.ok(pick(q).includes(t), `${q} ${t}`);
  assert.equal(pick('zzqx?').length, S.SMALL.lookups);
  assert.ok(pick('When is ST-22 back in service?').includes('unit')); assert.ok(pick('Who is on job J-31229?').includes('job_story'));
});

test('the days a question names are worked out for it', () => {
  const on = (q, d = '2026-12-26') => S.datesSaid(q, d);   // a Saturday
  assert.match(on('What jobs do we have on Monday?'), /: Monday = 2026-12-28\./);
  assert.match(on('Who worked last Friday?'), /: last Friday = 2026-12-25\./);
  assert.match(on('And on Saturday?'), /: Saturday = 2027-01-02\./);
  assert.match(on('Who worked last Saturday?'), /: last Saturday = 2026-12-19\./);
  assert.match(on('Anything tomorrow or next week?'), /: tomorrow = 2026-12-27; next week = 2026-12-28 to 2027-01-03\./);
  assert.match(on('What is on this week?', '2026-12-27'), /: this week = 2026-12-21 to 2026-12-27\./);
  assert.equal(on('Who owes us money?'), '');
});

test('asked to make something, the app says no itself; a list of records is still a question', () => {
  for (const q of ['Build me a dashboard of overdue invoices', 'Can you make a rental calculator?', 'Create a booking form for customers', 'add a screen for calibrations']) assert.ok(S.asksToMake(q), q);
  for (const q of ['Make a list of who owes us money', 'Which tools are out?', 'What did we make last month?', 'Who makes the load cells we use?', 'Add up the unpaid invoices']) assert.ok(!S.asksToMake(q), q);
});

test('its lines become the table the answer card draws', () => {
  assert.deepEqual(S.linesToTable({ headline: 'Two jobs.', columns: 'Job | Customer', lines: ['J-1 | Acme', '- J-2 | Birch |'] }), { headline: 'Two jobs.', table: { columns: ['Job', 'Customer'], rows: [['J-1', 'Acme'], ['J-2', 'Birch']] } });
  assert.deepEqual(S.linesToTable({ headline: 'x', lines: ['One thing', 'Another | with more'] }).table, { columns: ['What', ' '], rows: [['One thing', ''], ['Another', 'with more']] });
  assert.deepEqual(S.linesToTable({ headline: 'x', lines: [] }), { headline: 'x' });
});

test('a month in the question comes with its first and last day, and how far ahead that is', () => {
  assert.match(S.datesSaid('What expires in January?', '2026-12-26'), /January = 2027-01-01 to 2027-01-31 \(a lookup that takes days ahead needs 37\)/);
  assert.match(S.datesSaid('What was our revenue in October?', '2026-12-26'), /October = 2026-10-01 to 2026-10-31\./);
  assert.match(S.datesSaid('How much did they spend last month?', '2026-12-26'), /November = 2026-11-01 to 2026-11-30/);
});
test('a card written out as text is read as the card', () => {
  const x = S.linesToTable(S.writtenOut('headline: We brought in $55,694 last week.\nlines:\nRidgeview | 11557\nCopperline | 10324\ncolumns: Customer | Amount\nbody: Before tax.'));
  assert.equal(x.headline, 'We brought in $55,694 last week.'); assert.equal(x.body, 'Before tax.');
  assert.deepEqual(x.table, { columns: ['Customer', 'Amount'], rows: [['Ridgeview', '11557'], ['Copperline', '10324']] });
  assert.equal(S.writtenOut('**headline**: Two trucks are free.').headline, 'Two trucks are free.');
  assert.equal(S.writtenOut('Copperline owes $72,680.15.'), null);
});
