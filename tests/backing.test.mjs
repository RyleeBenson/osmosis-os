// An answer from a small model is held against what it read (worker/src/backing.ts). Every case here is one a real model
// gave on 2026-12-26, or the right answer to the same question, which has to get through.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { build as bundle } from 'esbuild';

let B;
before(async () => {
  const r = await bundle({ entryPoints: ['worker/src/backing.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'error' });
  const m = { exports: {} }; new Function('module', 'exports', r.outputFiles[0].text)(m, m.exports); B = m.exports;
});
const names = ['Bluestem Grain Co-op', 'Copperline Brewing', 'Tamarack Paper Mill', 'Elena Torres', 'Priya Nair'], today = '2026-12-26';
const why = (question, headline, reads, rest = []) => B.unbacked({ question, names, today }, headline, rest, reads);
const customers = { tool: 'customers', input: {}, data: names.slice(0, 3).map((name, i) => ({ id: `cu-${i}`, name, jobs: 100 + i })) };
const money = { tool: 'finance_summary', input: { month: '2026-11' }, data: { customers: [{ customer: 'Bluestem Grain Co-op', month: '2026-11', revenue: 46393 }, { customer: 'Copperline Brewing', month: '2026-11', revenue: 30110.5 }] } };

test('nothing looked up is never an answer about the records', () => {
  assert.match(why('How many customers do we have?', 'You have 12 customers.', []), /nothing was looked up/);
  assert.match(why('Which invoices are late?', "I couldn't find that in what I looked at.", []), /nothing was looked up/);
  assert.equal(why('hello, what can you do?', 'I answer questions from your company records.', []), '');
});
test('a count has to be a number or a count that was read', () => {
  assert.equal(why('How many customers do we have?', 'We have 3 customers on file.', [customers]), '');
  assert.match(why('How many customers do we have?', 'We have 14 customers on file.', [customers]), /14/);
});
test('a figure has to be on a record of the customer and the month asked about', () => {
  const q = 'How much did Bluestem spend with us last month?';
  assert.equal(why(q, 'Bluestem Grain Co-op spent $46,393 with us in November.', [money]), '');
  assert.match(why(q, 'Bluestem Grain Co-op spent $30,110.50 with us in November.', [money]), /isn't on a record of bluestem/);
  assert.match(why('How much did Bluestem spend with us in October?', 'Bluestem spent $46,393 in October.', [money]), /october 2026/);
  assert.match(why(q, 'Bluestem Grain Co-op spent $51,000 with us.', [money]), /\$51,000/);
});
test('what the company paid out is not what a customer paid in', () => {
  const spend = { tool: 'spend', input: {}, data: { by_customer: [{ customer: 'Bluestem Grain Co-op', month: '2026-11', total: 2113.22 }] } };
  assert.match(why('How much did Bluestem spend with us last month?', 'Bluestem Grain Co-op spent $2,113.22 with us.', [spend]), /paid out/);
  assert.equal(why('What did the Bluestem jobs cost us in fuel last month?', 'Fuel for Bluestem jobs was $2,113.22.', [spend]), '');
});
test('a list for one day names every one on that day, unless the question asks for fewer', () => {
  const board = { tool: 'board', input: { date: '2026-12-30' }, data: { date: '2026-12-30', bookings: ['J-1', 'J-2', 'J-3', 'J-4'].map(job => ({ job, start: '2026-12-30T07:00' })) } };
  assert.match(why('What jobs are on Wednesday?', 'There are 3 jobs: J-1, J-2 and J-3.', [board]), /leaves out J-4.*4 in all/);
  assert.equal(why('What jobs are on Wednesday?', 'There are 4 jobs: J-1, J-2, J-3 and J-4.', [board]), '');
  assert.equal(why('What jobs on Wednesday have no crew?', 'J-1, J-2 and J-3 have no crew.', [board]), '');
});
test('a month asked about has to be covered to its last day', () => {
  const due = days => ({ tool: 'expiry_dates', input: { days }, data: { coming_due: ['CVIP: ST-21, 2027-01-06'] } });
  assert.match(why('What expires in January?', 'ST-21 has its CVIP on January 6.', [due(30)]), /2027-01-31.*2027-01-25/);
  assert.equal(why('What expires in January?', 'ST-21 has its CVIP on January 6.', [due(40)]), '');
});
test('a kind is not one truck, and a job, day or name nobody read is sent back', () => {
  const fleet = { tool: 'finance_summary', input: { month: '2026-11' }, data: { units: [{ unit: 'ST-22', month: '2026-11', revenue: 60000 }] } };
  assert.match(why('Which kind of truck brought in the most money last month?', 'ST-22 brought in the most, $60,000.', [fleet]), /asks for a kind/);
  assert.match(why('Which truck did best last month?', 'ST-99 did best.', [fleet]), /ST-99/);
  assert.match(why('When is ST-22 back?', 'ST-22 is back on December 31.', [fleet]), /12-31/);
  assert.match(why('Who drives ST-22?', 'Elena Torres drives ST-22.', [fleet]), /Elena Torres/);
});
test('a lookup that was cut to fit can still be read, and saying it could not find it is always fine', () => {
  const cut = '{"jobs":[{"job":"J-1","customer":"Copperline Brewing"},{"job":"J-2","cus …(cut here: there is more than this. Say the list is not complete, or look up a narrower part.)';
  assert.deepEqual(B.opened(cut), { jobs: [{ job: 'J-1', customer: 'Copperline Brewing' }] });
  assert.equal(why('When is ST-22 back?', "I couldn't find that in what I looked at.", [customers]), '');
});

test('there are none, when one was read, is sent back; so is a month with one left out', () => {
  const due = { tool: 'expiry_dates', input: { days: 65 }, data: { coming_due: ['Service: SV-13, Service, 2026-12-28 (2 days left)', 'Safety ticket: Priya Nair, WHMIS, 2027-02-04 (40 days left)', 'Service: PU-61, Service, 2027-02-25 (61 days left)', 'Service: PU-62, Service, 2027-02-25 (61 days left)'] } };
  assert.match(why('Which safety tickets expire in February?', 'The lookup did not show any safety tickets expiring in February.', [due]), /none in february.*priya nair/);
  assert.equal(why('Which safety tickets expire in February?', "Priya Nair's WHMIS ticket expires on February 4, 2027.", [due]), '');
  assert.match(why('What expires in February?', 'Two things: Priya Nair on 2027-02-04 and PU-61 on 2027-02-25.', [due]), /leaves out.*pu-62.*3 in all/);
  assert.equal(why('Which safety tickets without a photo expire in February?', 'None of them.', [due]), '');
});
test('the right name beside another record’s date is sent back, in the headline or in a line', () => {
  const due = { tool: 'expiry_dates', input: { days: 65 }, data: { coming_due: ['Safety ticket: Elena Torres, Boom Truck, 2027-01-04 (9 days left)', 'Safety ticket: Priya Nair, WHMIS, 2027-02-04 (40 days left)'] } };
  assert.match(why('Which safety tickets expire in February?', "Elena Torres's Boom Truck ticket expires on 2027-02-04.", [due]), /elena torres and 2027-02-04 together/);
  assert.match(why('Which safety tickets expire soon?', 'Two safety tickets expire.', [due], ['Elena Torres | February 4, 2027', 'Priya Nair | January 4, 2027']), /elena torres and 02-04|elena torres and 2027-02-04/);
  assert.equal(why('Which safety tickets expire soon?', 'Two safety tickets expire.', [due], ['Elena Torres | January 4, 2027', 'Priya Nair | February 4, 2027']), '');
});
test('the biggest has to come first in a list, not only be in it', () => {
  const receipts = { tool: 'supplier_costs', input: {}, data: { receipts: [{ vendor: 'Centex', total: 900 }, { vendor: 'Ironline', total: 800 }, { vendor: 'Ironline', total: 700 }] } };
  const added = { tool: 'supplier_costs', input: {}, data: { by_supplier: [{ vendor: 'Ironline', total: 1500, receipts: 3 }, { vendor: 'Northgate', total: 1200, receipts: 2 }, { vendor: 'Centex', total: 900, receipts: 1 }], ...receipts.data } };
  assert.match(why('Who is our biggest supplier?', 'The biggest supplier is Centex.', [receipts]), /never added up/);
  assert.match(why('Who is our biggest supplier?', 'The biggest supplier is Northgate.', [added]), /isn't the first/);
  assert.equal(why('Who is our biggest supplier?', 'The biggest supplier is Ironline, at $1,500.', [added]), '');
});
test('a sentence about lookups it never made is dropped, and the rest reads as plain words', () => {
  const said = "I checked the `expiry_dates` lookup, and one safety ticket expires in February. I also checked `renewals`, `people` and `search_records`, and none hold it. It is Priya Nair's.";
  assert.equal(B.sansUncalled(said, ['expiry_dates'], ['expiry_dates', 'renewals', 'people', 'search_records']), "I checked the expiry dates lookup, and one safety ticket expires in February. It is Priya Nair's.");
  assert.equal(B.sansUncalled('Three people are free on Monday.', ['availability'], ['availability', 'people']), 'Three people are free on Monday.');
});
test('more than 30 days late leaves out what is 8 days late, and a kind is not one truck', () => {
  const owed = { tool: 'receivables', input: {}, data: { invoices: [{ number: 'INV-1', total: 100, days_late: 39 }, { number: 'INV-2', total: 200, days_late: 8 }] } };
  assert.match(why('Which invoices are more than 30 days late?', '2 invoices are overdue.', [owed], ['INV-1 | 39 days late', 'INV-2 | 8 days late']), /only about more than 30 days.*INV-2/);
  assert.match(why('Which invoices are more than 30 days late?', 'INV-1 and INV-2 are more than 30 days late.', [owed]), /INV-2 \(8 days\)/);
  assert.equal(why('Which invoices are more than 30 days late?', 'Only INV-1, 39 days late.', [owed]), '');
});
