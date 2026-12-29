import { moneySlot } from './ops/currency-scope';
import { freshRate } from './fx';
import { isClosed } from './ops/tenant';
import { syncAllSeats } from './ops/billing';
import { finishPaidSignups, signup } from './signup';
import { billBuilding } from './ops/builder/overage';
import { Hono } from 'hono';
import { smsHooks } from './sms';
import { badPhone, countryOf, e164 } from './country';
import { aircallHooks, syncAircallCalls } from './aircall';
import { mailHooks, syncMailboxes } from './connectors/mailbox';
import { twilioHooks } from './twilio';
import { catchUpCalls, purgeRecordings } from './callnotes';
import type { Env, User } from './env';
import { requestCode, verifyCode, currentUser, signOut, signOutEverywhere } from './auth';
import { changePassword, passwordSignIn, passwordState } from './password';
import { purgePasswords } from './ops/passwords';
import { oldYouTube } from './ops/social-keep';
import { googleStops } from './ops/google-stops';
import { followAll } from './ops/builder/publish';
import { watchBuilding } from './ops/builder/costwatch';
import { registerMcpFileRoutes } from './mcp-extra';
import { tidyLimits } from './limits';
import { startGuest, guestGuard, isGuest, allow, ipOf } from './guest';
import { frameResponse } from './ops/builder/frame';
import { useApp as useBuilderApp } from './ops/builder/routes';
import { freshenAll } from './ops/builder/linked';
import { startSandbox, sandboxGuard, wipeSandboxes } from './sandbox';
import { dash } from './dash';
import { pushToUser } from './push';
import { noMaps, tile, staticSatellite } from './maps';
import { sendEmail, shell } from './email';
import { ops, eveningSheets, mondayReports } from './ops/routes';
import { approveLink } from './ops/tickets';
import { icsFeed } from './ops/calendar';
import { rollDemo } from './ops/demo';
import { runAlerts } from './ops/alerts';
import { outsidePage } from './ops/pages';
import { outsideHooks } from './ops/outside';
import { renewLink, purgeRenewalPhotos } from './ops/renewals';
import { auditorLink } from './ops/auditor';
import { purgeOldPositions } from './ops/field';
import { purgeLive, keepDays as liveKeep } from './ops/live';
import { purgePersonalDocs } from './ops/docs';
import { purgeCustomRetention } from './ops/custom';
import { journeyWatch } from './ops/safety';
import { registerAsk } from './ask';
import { forCompany } from './company-ai';
import { allowAi, useOwnAi } from './mcp';
import { tidyOwnAi } from './ops/own-ai';
import { setTextApp } from './textask';
import { setWizardApp } from './ops/wizard';
import { runDueReports } from './ops/reports';
import { remindTasks } from './ops/accounts';
import { quoteLink } from './ops/quotes';
import { bookLink } from './ops/rentals';
import { inboundWork } from './ops/workimport';
import { companyDb } from './db/companies';
import { device, tidyComputers } from './ops/computers';
import { tidyLives } from './ops/livebrowser';
import { briefRoutes, sendMorningBriefs } from './brief';
import { idempotency } from './idempotency';
import { stripeHooks, payLink } from './ops/payments';
import { anchorAuditChains } from './ops/audit';
import { isPlatformOwner, pickMembership } from './plans';
import { leavingReminder } from './ops/leave';
import { PRODUCT } from './brand.ts';
import { sizeGuard } from './toobig';

type Ctx = { Bindings: Env; Variables: any };
const app = new Hono<Ctx>();

// Nothing a stranger can reach reads a body with no end (toobig.ts).
app.use('/api/*', sizeGuard);
// Whose money amounts are written in, once the company is known (ops/currency-scope.ts).
app.use('*', (_c, next) => moneySlot(next));   // every address: a person's own AI comes in at /mcp, not under /api
app.use('/api/*', async (c, next) => {
  await next();
  c.header('cache-control', c.res.headers.get('cache-control') ?? 'private, no-store');
  c.header('x-content-type-options', 'nosniff');
});

// Writes only from Ops's own pages: a browser on another site, including another
// site on the same domain that counts as the same site for SameSite=Lax cookies, can't post with someone's sign-in.
// The phone app and server-to-server hooks send no Origin and no Sec-Fetch-Site, so they pass as before.
app.use('/api/*', async (c, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) return next();
  // Single-use unguessable upload capability ticket used from sandboxed MCP App iframes (Origin: null) and CLI tools; reads no sign-in cookie.
  if (/^\/api\/mcp-upload\/[^/]+$/.test(c.req.path)) return next();
  const origin = c.req.header('origin'), site = c.req.header('sec-fetch-site');
  const host = (c.req.header('host') || '').trim().toLowerCase();
  const allowed = new Set([host, ...[c.env.APP_URL, c.env.PUBLIC_URL].filter(Boolean).map(u => { try { return new URL(String(u)).host.toLowerCase(); } catch { return ''; } })].filter(Boolean));
  let bad = false;
  const local = String(c.env.APP_URL ?? '').startsWith('http://localhost'); // a local build: the Vite dev page on another port
  if (origin && origin !== 'null') { try { const o = new URL(origin); bad = !allowed.has(o.host.toLowerCase()) && !(local && ['localhost', '127.0.0.1'].includes(o.hostname)); } catch { bad = true; } }
  else if (origin === 'null' || site === 'cross-site' || site === 'same-site') bad = true;
  if (bad) return c.json({ error: `This request came from another site. Open ${PRODUCT} and try there.` }, 403);
  return next();
});

// A database failure never shows its SQL or driver message to the browser.
const err = (c: any, e: unknown, status = 400) => {
  const x = e as any;
  if (x?.db) { console.error('route failed', c.req.method, c.req.path, x?.message); return c.json({ error: x.status === 503 ? 'Lost the connection to the database partway. Refresh and try again.' : 'Something went wrong on our side. Try again.' }, x.status ?? 500); }
  return c.json({ error: e instanceof Error ? e.message : String(e) }, x?.status && x.status >= 400 && x.status < 600 ? x.status : status);
};

// Google, Microsoft and linked tools send people back to the address registered with them (PUBLIC_URL). Someone who started on
// APP_URL is signed in there, so the return is passed on, once, with everything it carried.
const passOn = async (c: any, next: () => Promise<void>) => {
  let app: URL; try { app = new URL(c.env.APP_URL); } catch { return next(); }
  const here = (c.req.header('host') || '').trim().toLowerCase();
  let back = ''; try { back = new URL(String(c.env.PUBLIC_URL)).host.toLowerCase(); } catch { /* not set */ }
  if (here === app.host.toLowerCase() || here !== back || await currentUser(c)) return next();
  return c.redirect(`${app.origin}${new URL(c.req.url).pathname}${new URL(c.req.url).search}`, 302);
};
app.get('/api/mail/oauth/:provider', passOn);
app.get('/api/outside/back', passOn);

// ---------- public ----------
app.post('/api/auth/code', async c => {
  const { email } = await c.req.json<{ email: string }>();
  try { await requestCode(c.env, email, ipOf(c)); return c.json({ ok: true, inLog: !c.env.ACS_KEY }); } catch (e) { return err(c, e); }
});
app.post('/api/auth/verify', async c => {
  const b = await c.req.json<{ email: string; code: string; name?: string; company?: string; phone?: string; password?: string }>();
  try { const user = await verifyCode(c, b.email, b.code, b); return c.json({ user }); } catch (e) { return err(c, e); }
});
app.post('/api/auth/password', async c => { try { const b = await c.req.json<any>(); return c.json({ user: await passwordSignIn(c, b?.email, b?.password) }); } catch (e) { return err(c, e); } });
app.get('/api/auth/password', async c => { try { return c.json(await passwordState(c)); } catch (e) { return err(c, e); } });
app.put('/api/auth/password', async c => { try { const b = await c.req.json<any>(); await changePassword(c, b?.now, b?.password); return c.json({ ok: true }); } catch (e) { return err(c, e); } });
app.get('/api/health', c => c.json({ ok: true }));
// A company's own sign-in page (/w/<slug>): only its name, and only for companies that turned the page on.
app.get('/api/workspace/:slug', async c => {
  const co = await c.env.DB.prepare('SELECT id, name, settings FROM companies WHERE slug=?').bind(c.req.param('slug').toLowerCase().slice(0, 60)).first<any>();
  let on = false; try { on = JSON.parse(co?.settings || '{}').landing === true && !isClosed(co?.settings); } catch { /* off */ }
  if (!co || !on) return c.json({ error: 'Not found' }, 404);
  return c.json({ id: co.id, name: co.name });
});
// Scheduled jobs: last run of each, and whether any is overdue or failing (for an uptime check to alert on).
const STARTED = Date.now();
app.get('/api/health/jobs', async c => {
  const JOBS: [string, string, number][] = [['15 13 * * *', 'morning-brief', 1560], ['0 2 * * *', 'crew-sheets', 1560], ['0 14 * * 1', 'monday-reports', 11520], ['0 8 * * *', 'nightly-roll', 1560], ['*/5 * * * *', 'journey-watch', 15], ['*/15 * * * *', 'reports-and-reminders', 40]];
  const rows = (await c.env.DB.prepare(`SELECT cron, MAX(finished_at) last, MAX(CASE WHEN ok=1 THEN finished_at END) last_ok FROM job_runs GROUP BY cron`).all<any>().catch(() => ({ results: [] as any[] }))).results;
  const now = Date.now();
  const jobs = JOBS.map(([cron, name, staleMin]) => {
    const r = rows.find(x => x.cron === cron);
    const lastOk = r?.last_ok ? Date.parse(r.last_ok) : 0;
    // A job that has never run is only overdue once this server has been up longer than its interval (after a deploy the weekly report waits for Monday).
    const waiting = !r?.last && now - STARTED <= staleMin * 60_000;
    return { name, lastRun: r?.last ?? null, lastOk: r?.last_ok ?? null, waiting, overdue: !waiting && (!lastOk || now - lastOk > staleMin * 60_000), failing: !!r?.last && r.last !== r.last_ok };
  });
  const ok = jobs.every(j => !j.overdue && !j.failing);
  // The public answer is the status code and ok; which job and when is for whoever runs the server.
  const u = await currentUser(c).catch(() => null);
  return c.json(u && isPlatformOwner(u, c.env) ? { ok, jobs } : { ok }, ok ? 200 : 503);
});
// "Try the demo" with no sign-up: a read-only guest session in the presentation company (worker/src/guest.ts).
app.post('/api/try', c => startGuest(c).catch(e => err(c, e)));
app.post('/api/try/sandbox', c => startSandbox(c).catch(e => err(c, e, 500)));

// Test-account sign-in link (issued by an owner in Settings → Test accounts). Only works for is_test users.
app.get('/api/auth/test/:token', async c => {
  const { sha256: h } = await import('./auth');
  const row = await c.env.DB.prepare('SELECT l.user_id FROM test_links l JOIN users u ON u.id=l.user_id WHERE l.token_hash=? AND l.expires_at>? AND u.is_test=1').bind(await h(c.req.param('token')), Date.now()).first<any>();
  if (!row) return c.text('This test sign-in link has expired or was removed. Ask the owner for a new one.', 410);
  const token = [...crypto.getRandomValues(new Uint8Array(32))].map(x => x.toString(16).padStart(2, '0')).join('');
  await c.env.DB.prepare('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)').bind(await h(token), row.user_id, Date.now() + 7 * 86400_000).run();
  const { setCookie } = await import('hono/cookie');
  setCookie(c, 'sh_session', token, { httpOnly: true, secure: c.env.APP_URL.startsWith('https'), sameSite: 'Lax', path: '/', maxAge: 7 * 86400 });
  return c.redirect('/');
});

// Customers approving a work order from an emailed link: no sign-in, the unguessable token is the key.
app.route('/api/approve', approveLink);
// Calendar subscriptions (Google / Apple / Outlook poll this with no cookie; the token is the key).
app.route('/api/cal', icsFeed);
// Customers accepting a quote from the emailed link: no sign-in, the token is the key.
app.route('/api/quote', quoteLink);
// A company's public booking page (/book/<slug>): customers ask to rent or buy; a person confirms. No sign-in.
app.route('/api/book', bookLink);
// A company's own pages for people outside it: public (/p/<company>/<page>) or a private link (/l/<key>). No sign-in.
app.route('/api/page', outsidePage);
// One person's renewed card, sent in from a private link; and a read-only page for an auditor. The keys are the access.
app.route('/api/renew', renewLink);
// The empty, walled-off page a company's own built tool runs in (ops/builder/frame.ts). It holds nothing about anyone.
app.get('/api/tool-frame', () => frameResponse());
app.route('/api/auditor', auditorLink);
// Text webhooks: replies and delivery reports from Azure (Event Grid) or the Android phone gateway (no sign-in; each checked).
app.route('/api/sms', smsHooks);
// Aircall: texts, finished calls, voicemails and transcripts on one webhook (no sign-in; the webhook token is the key).
app.route('/api/aircall', aircallHooks);
app.route('/api/mail', mailHooks);
// The way back from another service's sign-in page, and the card that says who Ops is (ops/outside.ts).
app.route('/api/outside', outsideHooks);
// A linked computer asking for work (ops/computers.ts). No sign-in: the key the app made is the sign-in.
app.route('/api/computer', device);
app.route('/api/twilio', twilioHooks);
// Online payments: Stripe's webhooks and the invoice pay link (no sign-in; ops/payments.ts).
app.route('/api/stripe', stripeHooks);
app.route('/api/pay', payLink);
// Work orders from another system by email: an email relay posts the forwarded message here. The per-company token is the key.
app.post('/api/inbound/work-orders/:token', async c => { try { const r = await inboundWork(c.env, c.req.param('token'), c.req.raw); return c.json(r.body, r.status as any); } catch (e) { return err(c, e); } });

// Company sign-up with manual approval (worker/src/signup.ts).
app.route('/api/signup', signup);
// Map tiles (Azure Maps), proxied so the key stays on the server.
app.get('/api/tiles/:set/:z/:x/:y', async c => {
  if (!c.env.MAPS_KEY) return noMaps();
  // Signed-out visitors get map tiles too, capped per network: each tile costs us.
  if (!(await currentUser(c)) && !allow(`tiles:${ipOf(c)}`, 1500, 3600_000)) return c.text('Too many map tiles from this network this hour. Try again later.', 429);
  const set = c.req.param('set') as 'road' | 'satellite' | 'hybrid';
  if (!['road', 'satellite', 'hybrid'].includes(set)) return c.text('bad set', 400);
  const r = await tile(c.env, set, +c.req.param('z'), +c.req.param('x'), +c.req.param('y').replace(/\.\w+$/, ''));
  return new Response(r.body, { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? 'image/png', 'cache-control': r.ok ? 'private, max-age=604800' : 'no-store' } });
});

// ---------- signed in ----------
app.use('/api/*', async (c, next) => {
  const user = await currentUser(c);
  if (!user) return c.json({ error: 'Sign in first.' }, 401);
  // A demo guest is never the platform owner, whatever its stored role says (the owner guest is stored as 'owner').
  if (isGuest(user)) user.role = 'guest';
  c.set('user', user);
  await next();
});
// Guests (the no-sign-up demo) only read, and ask the AI a capped number of times.
app.use('/api/*', guestGuard);
// Practice workspaces (Try the setup assistant): nothing leaves the workspace, AI shares the demo's cap.
app.use('/api/*', sandboxGuard);
// A retried change (lost reply, ingress retry, double tap) runs once: same Idempotency-Key, same answer.
app.use('/api/*', idempotency as any);

// Customers (and owners previewing as one) can't reach internal data outside the portal.
app.use('/api/*', async (c, next) => {
  const p = c.req.path;
  if (/^\/api\/(ops|me|auth|push|notify|tiles|sat|ask|dash)\b/.test(p)) return next();
  const u = c.get('user') as User;
  const mem = (await c.env.DB.prepare('SELECT co.id, m.role, co.db_binding, co.settings FROM memberships m JOIN companies co ON co.id=m.company_id WHERE m.user_id=? ORDER BY m.created_at').bind(u.id).all<{ id: string; role: string; db_binding: string; settings: string }>()).results.filter(r => !isClosed(r.settings));
  c.set('mem', mem);
  const roles = mem.map(r => r.role);
  // Someone who signed up but isn't part of a company yet gets nothing outside /api/ops (which handles their pending state).
  if (!roles.length) return c.json({ error: 'Your account is not part of a company yet.' }, 403);
  const viewingCustomer = roles.includes('owner') && c.req.header('x-view-as') === 'customer';
  if (viewingCustomer || (roles.length > 0 && roles.every(r => r === 'customer'))) return c.json({ error: 'Not available in the customer portal.' }, 403);
  // Field staff: their day, vehicles and jobs live under /api/ops.
  const viewingField = roles.includes('owner') && c.req.header('x-view-as') === 'field';
  if (viewingField || (roles.length > 0 && roles.every(r => r === 'field' || r === 'supervisor'))) return c.json({ error: 'Not available for field staff.' }, 403);
  // Any AI used from here on is the company's they work in (company-ai.ts): the one the page names, or the one that opens by itself.
  // Never one where they are only a customer: that company's key would pay for someone else's question.
  const staff = mem.filter(m => m.role !== 'customer');
  return forCompany((pickMembership(staff, c.req.header('x-company')) ?? pickMembership(staff) ?? staff[0]).id, next);
});

app.get('/api/me', c => c.json({ user: (c.get('user') as User), vapidPublicKey: c.env.VAPID_PUBLIC_KEY }));
// The companies this person belongs to, for the Workspaces card (only shown when there is more than one).
app.get('/api/me/companies', async c => {
  const u = c.get('user') as User;
  const rows = (await c.env.DB.prepare('SELECT co.id, co.name, co.settings, m.role FROM memberships m JOIN companies co ON co.id=m.company_id WHERE m.user_id=? ORDER BY co.name').bind(u.id).all<any>()).results;
  return c.json({ companies: rows.filter((r: any) => !isClosed(r.settings)).map(({ settings: _s, ...r }: any) => r) });
});
app.post('/api/auth/signout', async c => { await signOut(c); return c.json({ ok: true }); });
app.post('/api/auth/signout-everywhere', async c => {
  const u = await currentUser(c);
  if (!u || isGuest(u)) return c.json({ error: 'Sign in first.' }, 401);
  await signOutEverywhere(c, u.id); return c.json({ ok: true });
});
app.post('/api/me', async c => {
  const b = await c.req.json<{ name?: string; company?: string; phone?: string }>();
  const u = (c.get('user') as User);
  // The phone is how a company line recognises this person's texts (Ask by text), so it must be a real number.
  if (b.phone !== undefined && String(b.phone).trim()) {
    const cos = (await c.env.DB.prepare('SELECT co.id, co.timezone FROM memberships m JOIN companies co ON co.id=m.company_id WHERE m.user_id=? ORDER BY m.created_at').bind(u.id).all<any>()).results;
    const country = countryOf((cos.find(x => x.id === c.req.header('x-company')) ?? cos[0])?.timezone), phone = e164(b.phone, country);
    if (!phone) return err(c, `${badPhone('your mobile', country)} Or leave it empty.`); b.phone = phone;
  } else if (b.phone !== undefined) b.phone = '';
  if (u.id.startsWith('guest-')) return err(c, 'The demo logins can’t be changed.');
  await c.env.DB.prepare('UPDATE users SET name=?, company=?, phone=? WHERE id=?').bind((b.name ?? u.name).slice(0, 80), (b.company ?? u.company).slice(0, 80), (b.phone ?? u.phone).slice(0, 30), u.id).run();
  return c.json({ ok: true });
});

app.post('/api/push/subscribe', async c => {
  const sub = await c.req.json<{ endpoint: string }>();
  if (!sub?.endpoint?.startsWith('https://')) return err(c, 'Bad subscription');
  await c.env.DB.prepare('INSERT OR REPLACE INTO push_subscriptions (endpoint,user_id,subscription,created_at) VALUES (?,?,?,?)')
    .bind(sub.endpoint, (c.get('user') as User).id, JSON.stringify(sub), new Date().toISOString()).run();
  const sent = await pushToUser(c.env, (c.get('user') as User).id, { title: `${PRODUCT} is connected`, body: 'Alerts and the morning brief will land here.', url: '/' });
  return c.json({ ok: true, sent });
});
app.post('/api/notify/test', async c => {
  const u = (c.get('user') as User);
  const sent = await pushToUser(c.env, u.id, { title: `Test from ${PRODUCT}`, body: 'Notifications work on this device.', url: '/' });
  let emailed = false;
  try { await sendEmail(c.env, [u.email], `Test from ${PRODUCT}`, shell('Test', `<p>Email delivery works.</p>`), 'Email delivery works.'); emailed = true; } catch (e) { return err(c, e, 502); }
  return c.json({ pushed: sent, emailed });
});

app.get('/api/sat', async c => {
  if (!c.env.MAPS_KEY) return noMaps();
  const r = await staticSatellite(c.env, Number(c.req.query('lat')), Number(c.req.query('lon')), Number(c.req.query('z') ?? 16));
  return new Response(r.body, { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? 'image/png', 'cache-control': r.ok ? 'private, max-age=2592000' : 'no-store' } });
});

app.route('/api/dash', dash);
app.route('/api/ops', ops);
app.route('/api/brief', briefRoutes);
registerAsk(app);
useBuilderApp(app);
setTextApp(app);
setWizardApp(app);
// People's own AI: the Allow page's data, then the sign-in and the server their AI talks to.
app.route('/api/me/ai-request', allowAi);
registerMcpFileRoutes(app);
useOwnAi(app);

app.all('/api/*', c => c.json({ error: 'Not found' }, 404));

// SPA: everything else is the React app.
app.get('*', c => c.env.ASSETS.fetch(c.req.raw));

// ---------- scheduled ----------
// The morning brief, tomorrow's day sheets and Monday's sales report go out by each company's own clock: looked at every quarter
// hour, sent once. Their old daily times stay as a second look.
async function morningBrief(env: Env) {
  // One personal brief per person (worker/src/brief.ts): their company's own records.
  const r = await sendMorningBriefs(env);
  if (r.length) console.log('morning brief', JSON.stringify({ sent: r.filter(x => x.ok).length, failed: r.filter(x => !x.ok) }));
}

async function purgePositions(env: Env) {
  const cos = (await env.DB.prepare('SELECT db_binding, settings FROM companies').all<any>()).results;
  for (const b of new Set(cos.map(c => c.db_binding))) { const db = companyDb(env, b); if (db) await purgeOldPositions(db).catch(e => console.error('purge positions', b, String(e))); }
  // Live location: each database keeps points for the shortest period any company in it has set.
  const keep = new Map<string, number>();
  for (const co of cos) { let s: any = {}; try { s = JSON.parse(co.settings || '{}'); } catch { /* defaults */ } const d = liveKeep({ settings: s } as any); keep.set(co.db_binding, Math.min(keep.get(co.db_binding) ?? d, d)); }
  for (const [b, d] of keep) { const db = companyDb(env, b); if (db) await purgeLive(db, d).catch(e => console.error('purge live', b, String(e))); }
  // Personal documents (licence, abstract, insurance) past their keep date are deleted, file and all.
  const today = new Date().toISOString().slice(0, 10);
  for (const b of new Set(cos.map(c => c.db_binding))) { const db = companyDb(env, b); if (db) await purgePersonalDocs(env, db, today).then(n => n && console.log('purged personal documents', b, n)).catch(e => console.error('purge documents', b, String(e))); }
  for (const b of new Set(cos.map(c => c.db_binding))) { const db = companyDb(env, b); if (db) await purgeRenewalPhotos(env, db, today).then(n => n && console.log('purged renewal photos', b, n)).catch(e => console.error('purge renewals', b, String(e))); }
  // Own-category records past their category's keep period (resumes and other personal details), versions included.
  for (const b of new Set(cos.map(c => c.db_binding))) { const db = companyDb(env, b); if (db) await purgeCustomRetention(db, env).then(n => n && console.log('purged own-category records', b, n)).catch(e => console.error('purge custom', b, String(e))); }
  for (const b of new Set(cos.map(c => c.db_binding))) { const db = companyDb(env, b); if (db) await purgePasswords(db).then(n => n && console.log('purged removed sign-ins', b, n)).catch(e => console.error('purge sign-ins', b, String(e))); }
}

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const later = (work: () => Promise<unknown>) => ctx.waitUntil(moneySlot(work));   // each task goes through companies on its own
    const quarter = event.cron === '*/15 * * * *';
    if (quarter || event.cron === '15 13 * * *') later(() => morningBrief(env));
    if (quarter || event.cron === '0 14 * * 1') later(() => mondayReports(env));
    if (quarter || event.cron === '0 2 * * *') later(() => eveningSheets(env));
    if (event.cron === '*/15 * * * *') { later(() => runDueReports(env).then(r => r.length && console.log('reports', JSON.stringify(r)))); later(() => remindTasks(env)); later(() => wipeSandboxes(env)); } // scheduled reports, follow-up reminders
    if (event.cron === '*/15 * * * *') later(() => tidyLives(env).catch(e => console.error('live browsers', (e as Error).message)));
    if (event.cron === '*/15 * * * *') later(() => tidyComputers(env).then(n => n && console.log(`computer requests past 30 days deleted: ${n}`)));
    if (event.cron === '*/15 * * * *') later(() => freshenAll(env).then(n => n && console.log(`linked numbers refreshed for built tools: ${n}`)));
    if (event.cron === '*/15 * * * *') later(() => followAll(env).then(n => n && console.log(`websites brought up to date: ${n}`)));
    if (event.cron === '*/15 * * * *') later(() => oldYouTube(env).then(n => n && console.log(`Google answers near 30 days cleared: ${n}`)));
    if (event.cron === '*/15 * * * *') later(() => googleStops(env).then(r => (r.warned || r.ended) && console.log('google sign-ins', JSON.stringify(r))));
    if (event.cron === '*/5 * * * *') later(() => journeyWatch(env)); // missed trip check-ins
    if (event.cron === '*/5 * * * *') later(() => runAlerts(env).then(n => n && console.log(`alerts: told ${n}`))); // alerts and timed messages people set up
    if (event.cron === '*/5 * * * *') later(() => syncMailboxes(env).then(r => r.added && console.log('mail sync', JSON.stringify(r)))); // connected Microsoft and Google mailboxes
    if (event.cron === '*/5 * * * *') later(() => syncAircallCalls(env).then(r => r.added && console.log('aircall catch-up', JSON.stringify(r)), e => { throw new Error(`aircall catch-up: ${e.message}`); })); // calls the webhook missed
    if (event.cron === '*/5 * * * *') later(() => catchUpCalls(env).then(n => n && console.log(`calls written out late: ${n}`))); // call write-ups that didn't finish
    if (event.cron === '0 8 * * *') later(() => finishPaidSignups(env).then(() => syncAllSeats(env)).then(n => n && console.log(`seat counts checked with Stripe: ${n}`)).finally(() => freshRate(env, true).then(() => billBuilding(env)).then(n => n && console.log(`building added to bills: ${n}`))));
    if (event.cron === '0 8 * * *') later(() => purgeRecordings(env).then(n => n && console.log(`call recordings deleted: ${n}`))); // past the days the owner picked
    if (event.cron === '0 8 * * *') later(() => tidyOwnAi(env)); // people's own AI: spent requests, dead keys, lookups past 90 days
    if (event.cron === '0 8 * * *') later(() => anchorAuditChains(env)); // audit chains checked, heads written to the log (outside the database)
    if (event.cron === '0 8 * * *') later(() => leavingReminder(env).then(r => r.due && console.log('leaving reminder', JSON.stringify(r)))); // privacy promise: removals due within a week or late
    if (event.cron === '0 8 * * *') later(() => tidyLimits(env)); // counts behind the limits that nobody needs any more
    if (event.cron === '0 8 * * *') later(() => purgePositions(env)); // field signals: drop exact positions past the retention period
    if (event.cron === '0 8 * * *') later(() => rollDemo(env).then(r => r.length && console.log('demo rolled', JSON.stringify(r)))); // demo companies move to today
    if (event.cron === '0 8 * * *') later(() => watchBuilding(env));
  },
} satisfies ExportedHandler<Env>;
