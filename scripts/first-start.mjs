// Does a brand new copy open? Run against a server that was started on an EMPTY database, with nothing set up by hand:
//   BASE=http://localhost:8080 node scripts/first-start.mjs
// Waits for it to come up, opens the first screen in a real browser, looks around the sample company as its owner, then
// signs in as the first person with the code from the server's log (LOG=path) and saves something.
// A build can pass and still not start, so this opens it.
import fs from 'node:fs';
import { chromium } from 'playwright';

const BASE = process.env.BASE ?? 'http://localhost:8080', LOG = process.env.LOG, WAIT = Number(process.env.WAIT ?? 90);
let failed = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`); if (!cond) failed++; };

const from = Date.now();
let up = false;
while (!up && Date.now() - from < WAIT * 1000) { up = await fetch(`${BASE}/api/health`).then(r => r.ok, () => false); if (!up) await new Promise(r => setTimeout(r, 500)); }
ok('the server answers', up, `${((Date.now() - from) / 1000).toFixed(1)} s`);
if (!up) process.exit(1);

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
const broke = [];
page.on('pageerror', e => broke.push(e.message));
page.on('response', r => { if (r.status() >= 500) broke.push(`${r.status()} ${r.url()}`); });
const sees = (what, text) => page.getByText(text).first().waitFor({ timeout: 30_000 }).then(() => ok(what, true), () => ok(what, false, `never showed ${text}`));

await page.goto(BASE); await sees('first screen: sign in', 'Get a sign-in code');
// The sample loads right after the server starts answering.
let sample = false;
for (let i = 0; !sample && i < 60; i++) { sample = (await fetch(`${BASE}/api/try`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"role":"owner"}' })).ok; if (!sample) await new Promise(r => setTimeout(r, 1000)); }
ok('the sample company is there', sample);
await page.goto(`${BASE}/try`); await page.getByRole('button', { name: /^Owner/ }).click();
await page.waitForURL('**/home'); await sees('look around: the owner’s home', 'Needs a decision today');
const jobs = (await (await page.request.get(`${BASE}/api/ops/jobs`)).json()).jobs ?? [];
ok('look around: it has jobs in it', jobs.length > 5, `${jobs.length}`);
if (!process.env.MAPS_KEY) {
  await page.goto(`${BASE}/sitemap`); await sees('a map with no key says why it is blank', 'No map picture');
  const sat = await page.request.get(`${BASE}/api/sat?lat=45&lon=-75`);
  ok('and asks nobody else for one', sat.status() === 200 && sat.headers()['x-maps'] === 'off', String(sat.status()));
}
await page.request.post(`${BASE}/api/auth/signout`, { headers: { origin: BASE } });

if (LOG) {
  await page.goto(BASE); await page.getByLabel('Work email').fill('first@example.com'); await page.getByRole('button', { name: 'Get a sign-in code' }).click();
  await sees('sign in: says where the code is', 'Your code is in the server log');
  const code = fs.readFileSync(LOG, 'utf8').match(/For first@example\.com:.*?(\d{6})/)?.[1];
  ok('sign in: the code is in the log', !!code);
  if (code) {
    await page.getByLabel('6-digit code').fill(code); await page.getByRole('button', { name: 'Sign in' }).click();
    await sees('sign in: the first person is in', 'Needs a decision today');
    const made = await page.request.post(`${BASE}/api/ops/customers`, { headers: { origin: BASE }, data: { name: 'First start check' } });
    const list = await (await page.request.get(`${BASE}/api/ops/customers`)).text();
    ok('it saves: a new customer is in the list', made.ok() && list.includes('First start check'), String(made.status()));
  }
}
ok('nothing broke on the way', !broke.length, broke.join(' | '));
await browser.close();
console.log(failed ? `\n${failed} failed` : '\nA new copy starts and opens.');
process.exit(failed ? 1 : 0);
