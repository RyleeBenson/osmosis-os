import { isOilfield } from './ops/words';
import { freshRate } from './fx';
import { isClosed } from './ops/tenant';
import { syncAllSeats } from './ops/billing';
import { finishPaidSignups, signup } from './signup';
import { billBuilding } from './ops/builder/overage';
import { Hono } from 'hono';
import { smsHooks, e164 } from './sms';
import { aircallHooks, syncAircallCalls } from './aircall';
import { mailHooks, syncMailboxes } from './connectors/mailbox';
import { twilioHooks } from './twilio';
import { catchUpCalls, purgeRecordings } from './callnotes';
import type { Env, User } from './env';
import { requestCode, verifyCode, currentUser, signOut, signOutEverywhere } from './auth';
import { tidyLimits } from './limits';
import { startGuest, guestGuard, isGuest, allow, ipOf, isClientHost, DEMO_TRY_URL } from './guest';
import { frameResponse } from './ops/builder/frame';
import { useApp as useBuilderApp } from './ops/builder/routes';
import { freshenAll } from './ops/builder/linked';
import { startSandbox, sandboxGuard, wipeSandboxes } from './sandbox';
import { explore, marketGuard } from './energy/explore';
import { dash } from './dash';
import { pushToUser } from './push';
import { tile, staticSatellite } from './maps';
import { ingestAER } from './energy/aer';
import { ingestNews } from './energy/news';
import { runDispatch } from './energy/office';
import { reportEmail } from './render';
import { sendEmail, shell, esc } from './email';
import { terra, newMeter } from './ai';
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
import { inboundFieldcap } from './ops/fieldcap';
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
app.use('/api/*', async (c, next) => {
  await next();
  c.header('cache-control', c.res.headers.get('cache-control') ?? 'private, no-store');
  c.header('x-content-type-options', 'nosniff');
});

// Writes only from Ops's own pages (audit 2026-12-11, section 7): a browser on another site, including another
// *.serviceroad.ca site that counts as the same site for SameSite=Lax cookies, can't post with someone's sign-in.
// The phone app and server-to-server hooks send no Origin and no Sec-Fetch-Site, so they pass as before.
app.use('/api/*', async (c, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) return next();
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

// A database failure never shows its SQL or driver message to the browser (audit 2026-12-11, section 13).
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
  if (here === app.host.toLowerCase() || !isClientHost(c) || await currentUser(c)) return next();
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
  const b = await c.req.json<{ email: string; code: string; name?: string; company?: string; phone?: string }>();
  try { const user = await verifyCode(c, b.email, b.code, b); return c.json({ user }); } catch (e) { return err(c, e); }
});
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
  const JOBS: [string, string, number][] = [['30 12 * * *', 'aer-ingest', 1560], ['15 13 * * *', 'morning-brief', 1560], ['0 2 * * *', 'crew-sheets', 1560], ['0 14 * * 1', 'monday-reports', 11520], ['0 8 * * *', 'nightly-roll', 1560], ['*/5 * * * *', 'journey-watch', 15], ['*/15 * * * *', 'reports-and-reminders', 40]];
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
  // The public answer is the status code and ok; which job and when is for Service Road staff (audit 2026-12-11, section 7).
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

// Satellite thumbnails embedded in emails (no cookie in a mail client). Only serves locations that
// appear as stops in a stored report, so it can't be used as a free map proxy.
app.get('/api/sat-public/:ev', async c => {
  const lat = Number(c.req.query('lat')), lon = Number(c.req.query('lon'));
  const ev = c.req.param('ev');
  const hit = await c.env.DB.prepare(`SELECT 1 FROM reports WHERE body LIKE ? LIMIT 1`).bind(`%"evidence":${JSON.stringify(ev)}%`).first();
  if (!hit || !Number.isFinite(lat) || !Number.isFinite(lon)) return c.text('Not found', 404);
  const r = await staticSatellite(c.env, lat, lon);
  return new Response(r.body, { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? 'image/png', 'cache-control': r.ok ? 'public, max-age=2592000' : 'no-store' } });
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
// FieldCap CSV by email: an email relay posts the forwarded message here. The per-company token is the key.
app.post('/api/inbound/fieldcap/:token', async c => { try { const r = await inboundFieldcap(c.env, c.req.param('token'), c.req.raw); return c.json(r.body, r.status as any); } catch (e) { return err(c, e); } });

// The public facility and market tool: works signed out, gates by plan (docs/history/TIERS-PLAN.md).
app.route('/api/explore', explore);
// Company sign-up with manual approval (worker/src/signup.ts).
app.route('/api/signup', signup);
// Map tiles (Azure Maps), proxied so the key stays on the server.
app.get('/api/tiles/:set/:z/:x/:y', async c => {
  // Signed-out visitors (the public explorer) get map tiles too, capped per network: each tile costs us.
  if (!(await currentUser(c)) && !allow(`tiles:${ipOf(c)}`, 1500, 3600_000)) return c.text('Too many map tiles from this network this hour. Create a free account to keep going.', 429);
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

// Customers (and owners previewing as one) can't reach internal data outside the portal: market intel, AI reports, team.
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
  // Field staff: their day, vehicles and jobs live under /api/ops; market data and AI reports are for the office.
  const viewingField = roles.includes('owner') && c.req.header('x-view-as') === 'field';
  if (viewingField || (roles.length > 0 && roles.every(r => r === 'field' || r === 'supervisor'))) return c.json({ error: 'Not available for field staff.' }, 403);
  // Any AI used from here on is the company's they work in (company-ai.ts): the one the page names, or the one that opens by itself.
  // Never one where they are only a customer: that company's key would pay for someone else's question.
  const staff = mem.filter(m => m.role !== 'customer');
  return forCompany((pickMembership(staff, c.req.header('x-company')) ?? pickMembership(staff) ?? staff[0]).id, next);
});

// The control-plane database (DB) also holds the main company's legacy tables (work orders, ingest runs). Only that
// company's own staff may read or write them; demo visitors and other companies never see them.
const mainStaff = (c: any, roles: string[]) => ((c.get('mem') ?? []) as { role: string; db_binding: string }[]).some(m => m.db_binding === 'DB' && roles.includes(m.role));

// Team mode mutes the market side, here too.
app.use('/api/*', async (c, next) => /^\/api\/(overview|operators|geo|dispatch|reports)(\/|$)/.test(c.req.path) ? marketGuard(c, next) : next());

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
  if (b.phone !== undefined && String(b.phone).trim() && !e164(String(b.phone))) return err(c, 'Enter your mobile as a 10-digit phone number, or leave it empty.');
  if (b.phone !== undefined) b.phone = String(b.phone).trim() ? e164(String(b.phone)) : '';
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
  try { await sendEmail(c.env, [u.email], `Test from ${PRODUCT}`, shell('Test', `<p>Email delivery works. Sent from Azure Communication Services on mail.serviceroad.ca.</p>`), 'Email delivery works.'); emailed = true; } catch (e) { return err(c, e, 502); }
  return c.json({ pushed: sent, emailed });
});

app.get('/api/sat', async c => {
  const r = await staticSatellite(c.env, Number(c.req.query('lat')), Number(c.req.query('lon')), Number(c.req.query('z') ?? 16));
  return new Response(r.body, { status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? 'image/png', 'cache-control': r.ok ? 'private, max-age=2592000' : 'no-store' } });
});

// Map data as GeoJSON for the viewport.
function bbox(q: string | undefined) {
  const b = (q ?? '').split(',').map(Number);
  return b.length === 4 && b.every(Number.isFinite) ? b : null;
}
app.get('/api/geo/facilities', async c => {
  const b = bbox(c.req.query('bbox')); if (!b) return err(c, 'bbox required');
  const op = c.req.query('operator');
  const rows = (await c.env.DB.prepare(`SELECT id,name,operator,type,status,lsd,lat,lon FROM facilities WHERE lon BETWEEN ? AND ? AND lat BETWEEN ? AND ? ${op ? 'AND operator LIKE ?' : ''} LIMIT 4000`)
    .bind(b[0], b[2], b[1], b[3], ...(op ? [`%${op.toUpperCase()}%`] : [])).all<any>()).results;
  return c.json({ type: 'FeatureCollection', features: rows.map(r => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [r.lon, r.lat] }, properties: r })) });
});
app.get('/api/geo/activity', async c => {
  const days = Math.min(120, Number(c.req.query('days') ?? 30));
  const since = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
  const lic = (await c.env.DB.prepare('SELECT licence id, well_name name, licensee operator, issued_date date, substance, field, surface_lsd lsd, lat, lon FROM licences WHERE issued_date>=? AND lat IS NOT NULL').bind(since).all<any>()).results;
  const sp = (await c.env.DB.prepare('SELECT uwi id, well_name name, licensee operator, activity_at date, contractor, rig, uwi lsd, lat, lon FROM spuds WHERE activity_at>=? AND lat IS NOT NULL').bind(since).all<any>()).results;
  const f = (rows: any[], kind: string) => rows.map(r => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [r.lon, r.lat] }, properties: { ...r, kind } }));
  return c.json({ type: 'FeatureCollection', features: [...f(lic, 'licence'), ...f(sp, 'spud')] });
});

app.get('/api/overview', async c => {
  const db = c.env.DB;
  const d7 = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
  const d30 = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  const [fac, lic7, sp7, rigs, last, top, contractors, reports] = await Promise.all([
    db.prepare('SELECT COUNT(*) n FROM facilities').first<{ n: number }>(),
    db.prepare('SELECT COUNT(*) n FROM licences WHERE issued_date>=?').bind(d7).first<{ n: number }>(),
    db.prepare('SELECT COUNT(*) n FROM spuds WHERE activity_at>=?').bind(d7).first<{ n: number }>(),
    db.prepare("SELECT COUNT(DISTINCT contractor||'#'||rig) n FROM spuds WHERE activity_at>=?").bind(d7).first<{ n: number }>(),
    db.prepare('SELECT source, MAX(ran_at) at, SUM(rows) rows FROM ingest_runs WHERE ok=1 GROUP BY source').all<any>(),
    db.prepare(`SELECT UPPER(licensee) operator, COUNT(*) spuds, COUNT(DISTINCT contractor||'#'||rig) rigs FROM spuds WHERE activity_at>=? GROUP BY 1 ORDER BY spuds DESC LIMIT 12`).bind(d30).all<any>(),
    db.prepare(`SELECT contractor, COUNT(*) n, COUNT(DISTINCT rig) rigs FROM spuds WHERE activity_at>=? AND contractor<>'' GROUP BY 1 ORDER BY n DESC LIMIT 8`).bind(d30).all<any>(),
    db.prepare('SELECT id,title,created_at,cost_usd FROM reports WHERE user_id=? ORDER BY created_at DESC LIMIT 5').bind((c.get('user') as User).id).all<any>(),
  ]);
  const licTop = (await db.prepare(`SELECT UPPER(licensee) operator, COUNT(*) n FROM licences WHERE issued_date>=? GROUP BY 1`).bind(d30).all<any>()).results;
  const licMap = new Map(licTop.map(r => [r.operator, r.n]));
  return c.json({
    facilities: fac?.n ?? 0, licences7: lic7?.n ?? 0, spuds7: sp7?.n ?? 0, rigs7: rigs?.n ?? 0, ingest: last.results,
    operators: top.results.map(r => ({ ...r, licences: licMap.get(r.operator) ?? 0 })), contractors: contractors.results, reports: reports.results,
  });
});

app.get('/api/operators', async c => {
  const days = Math.min(120, Number(c.req.query('days') ?? 30));
  const since = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
  const db = c.env.DB;
  const sp = (await db.prepare(`SELECT UPPER(licensee) op, COUNT(*) spuds, COUNT(DISTINCT contractor||'#'||rig) rigs, GROUP_CONCAT(DISTINCT field_centre) areas, MAX(activity_at) last FROM spuds WHERE activity_at>=? GROUP BY 1`).bind(since).all<any>()).results;
  const li = (await db.prepare(`SELECT UPPER(licensee) op, COUNT(*) licences, SUM(CASE WHEN drilling LIKE 'HORIZONTAL%' THEN 1 ELSE 0 END) hz, GROUP_CONCAT(DISTINCT field) fields, GROUP_CONCAT(DISTINCT substance) substances FROM licences WHERE issued_date>=? GROUP BY 1`).bind(since).all<any>()).results;
  const m = new Map<string, any>();
  for (const r of sp) m.set(r.op, { operator: r.op, spuds: r.spuds, rigs: r.rigs, areas: r.areas, last: r.last, licences: 0, hz: 0, fields: '', substances: '' });
  for (const r of li) { const o = m.get(r.op) ?? { operator: r.op, spuds: 0, rigs: 0, areas: '', last: '' }; Object.assign(o, { licences: r.licences, hz: r.hz, fields: r.fields, substances: r.substances }); m.set(r.op, o); }
  const list = [...m.values()].map(o => ({ ...o, score: o.licences + o.spuds * 2 + o.rigs * 3 })).sort((a, b) => b.score - a.score).slice(0, 60);
  return c.json({ days, operators: list });
});

app.get('/api/operators/:name', async c => {
  const name = decodeURIComponent(c.req.param('name')).toUpperCase();
  const db = c.env.DB;
  const key = name.split(' ').slice(0, 2).join(' ');
  const [facilities, licences, spuds, tickets] = await Promise.all([
    db.prepare(`SELECT type, status, COUNT(*) n FROM facilities WHERE UPPER(operator) LIKE ? GROUP BY 1,2 ORDER BY n DESC`).bind(key + '%').all<any>(),
    db.prepare(`SELECT * FROM licences WHERE UPPER(licensee)=? ORDER BY issued_date DESC LIMIT 50`).bind(name).all<any>(),
    db.prepare(`SELECT * FROM spuds WHERE UPPER(licensee)=? ORDER BY activity_at DESC LIMIT 50`).bind(name).all<any>(),
    mainStaff(c, ['owner', 'dispatcher', 'office', 'sales']) ? db.prepare(`SELECT * FROM tickets WHERE UPPER(customer) LIKE ? ORDER BY work_date DESC LIMIT 50`).bind('%' + key + '%').all<any>() : Promise.resolve({ results: [] as any[] }),
  ]);
  return c.json({ operator: name, facilities: facilities.results, licences: licences.results, spuds: spuds.results, tickets: tickets.results });
});

// Office: streams progress lines, then the stored report id. Emails + pushes the requester.
app.post('/api/dispatch', async c => {
  const user = (c.get('user') as User);
  const b = await c.req.json<{ question: string; origin?: { lat: number; lon: number; label: string }; send?: boolean }>();
  const question = String(b.question ?? '').trim().slice(0, 1500);
  if (question.length < 4) return err(c, 'Ask a question first.');
  const { readable, writable } = new TransformStream();
  const w = writable.getWriter(); const te = new TextEncoder();
  const emit = (o: unknown) => w.write(te.encode(JSON.stringify(o) + '\n'));
  c.executionCtx.waitUntil((async () => {
    try {
      await emit({ step: 'reading the question' });
      const { report, evidence } = await runDispatch(c.env, user, question, b.origin ?? null, s => { emit({ step: s }); });
      const id = crypto.randomUUID().slice(0, 13).replace('-', '');
      const url = `${c.env.APP_URL}/r/${id}`;
      await c.env.DB.prepare('INSERT INTO reports (id,user_id,question,title,body,evidence,route,cost_usd,created_at,sent_to) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .bind(id, user.id, question, report.title, JSON.stringify(report), JSON.stringify(evidence), JSON.stringify(report.route ?? ''), report.models.usd, report.generated_at, b.send === false ? '' : user.email).run();
      if (b.send !== false) {
        await emit({ step: 'sending email and phone notification' });
        const { html, text } = reportEmail(report, evidence, url, c.env.APP_URL);
        await Promise.allSettled([
          sendEmail(c.env, [user.email], report.title, html, text),
          pushToUser(c.env, user.id, { title: report.title, body: `${report.stops.length} stops${report.route ? ` · ${report.route.totalKm} km` : ''} · tap to open`, url: `/r/${id}` }),
        ]);
      }
      await emit({ done: true, id, cost: report.models.usd });
    } catch (e) {
      await emit({ error: e instanceof Error ? e.message : String(e) });
    } finally { await w.close(); }
  })());
  return new Response(readable, { headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' } });
});

app.get('/api/reports', async c => {
  const u = c.get('user') as User;
  // Service Road's own platform owner sees every report; a test login with the old owner flag does not (audit 2026-12-11).
  const rows = (await c.env.DB.prepare('SELECT id,title,question,created_at,cost_usd FROM reports WHERE user_id=? OR ?=1 ORDER BY created_at DESC LIMIT 100').bind(u.id, isPlatformOwner(u, c.env) ? 1 : 0).all<any>()).results;
  return c.json({ reports: rows });
});
// A report belongs to the person who asked for it (and the platform owner); anyone else gets "not found".
const ownReport = (c: any): Promise<any> => { const u = c.get('user') as User; return (c.env as Env).DB.prepare(`SELECT * FROM reports WHERE id=? AND (user_id=? OR ?=1)`).bind(c.req.param('id'), u.id, isPlatformOwner(u, c.env) ? 1 : 0).first<any>(); };
app.get('/api/reports/:id', async c => {
  const r = await ownReport(c);
  if (!r) return err(c, 'Not found', 404);
  return c.json({ id: r.id, report: JSON.parse(r.body), evidence: JSON.parse(r.evidence), created_at: r.created_at });
});
app.post('/api/reports/:id/send', async c => {
  const r = await ownReport(c);
  if (!r) return err(c, 'Not found', 404);
  const { to } = await c.req.json<{ to: string[] }>();
  // Only send to people who have signed up: no emailing strangers from the app.
  const list = (to ?? []).map(s => String(s).trim().toLowerCase()).slice(0, 10);
  const known = list.length ? (await c.env.DB.prepare(`SELECT id,email FROM users WHERE email IN (${list.map(() => '?').join(',')})`).bind(...list).all<any>()).results : [];
  if (!known.length) return err(c, 'Those people need to sign up first, then you can send them reports.');
  const report = JSON.parse(r.body), evidence = JSON.parse(r.evidence);
  const { html, text } = reportEmail(report, evidence, `${c.env.APP_URL}/r/${r.id}`, c.env.APP_URL);
  await sendEmail(c.env, known.map(k => k.email), report.title, html, text);
  for (const k of known) await pushToUser(c.env, k.id, { title: report.title, body: `From ${(c.get('user') as User).name || (c.get('user') as User).email}`, url: `/r/${r.id}` });
  return c.json({ sent: known.map(k => k.email) });
});

// FieldCap: CSV import until FieldCap grants API access.
app.post('/api/fieldcap/import', async c => {
  if (!mainStaff(c, ['owner', 'office'])) return err(c, 'Only the office can import work orders here.', 403);
  const user = (c.get('user') as User);
  const csv = await c.req.text();
  const rows = parseCsv(csv);
  if (rows.length < 2) return err(c, 'Upload a CSV export with a header row.');
  const h = rows[0].map(x => x.toLowerCase().trim());
  const pick = (r: string[], ...names: string[]) => { for (const n of names) { const i = h.findIndex(x => x.includes(n)); if (i >= 0) return (r[i] ?? '').trim(); } return ''; };
  const now = new Date().toISOString();
  const stmt = c.env.DB.prepare('INSERT OR REPLACE INTO tickets (id,customer,location,facility_id,crew,work_date,hours,amount,status,description,imported_at,imported_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const batch = rows.slice(1).filter(r => r.some(Boolean)).map((r, i) => stmt.bind(
    pick(r, 'ticket', 'number', 'id') || `row-${i + 1}`, pick(r, 'customer', 'client', 'company'), pick(r, 'location', 'lsd', 'site'),
    pick(r, 'facility'), pick(r, 'crew', 'employee', 'tech'), pick(r, 'date'), Number(pick(r, 'hour')) || 0,
    Number(pick(r, 'amount', 'total', 'value').replace(/[$,]/g, '')) || 0, pick(r, 'status'), pick(r, 'description', 'work', 'notes'), now, user.email));
  for (let i = 0; i < batch.length; i += 80) await c.env.DB.batch(batch.slice(i, i + 80));
  return c.json({ imported: batch.length });
});

app.get('/api/connectors', async c => {
  if (!mainStaff(c, ['owner', 'office'])) return c.json({ runs: [], tickets: { n: 0, at: null }, explorer: null });
  const db = c.env.DB;
  const [runs, tickets, explorer] = await Promise.all([
    db.prepare('SELECT source, file, rows, ran_at, ok, note FROM ingest_runs ORDER BY id DESC LIMIT 14').all<any>(),
    db.prepare('SELECT COUNT(*) n, MAX(imported_at) at FROM tickets').first<any>(),
    c.env.EXPLORER.prepare('SELECT (SELECT COUNT(*) FROM contacts)+(SELECT COUNT(*) FROM site_contacts) contacts, (SELECT COUNT(*) FROM site_map_preferences) marks').first<any>(),
  ]);
  return c.json({ runs: runs.results, tickets, explorer });
});

app.post('/api/admin/ingest', async c => {
  if (!isPlatformOwner(c.get('user') as User, c.env)) return err(c, 'Owners only', 403);
  return c.json({ log: [...await ingestAER(c.env.DB), ...await ingestNews(c.env)] });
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
useOwnAi(app);

app.all('/api/*', c => c.json({ error: 'Not found' }, 404));

// SPA: everything else is the React app.
// The app's own addresses: /try goes to the public demo's domain.
app.get('/try', async c => isClientHost(c) ? c.redirect(DEMO_TRY_URL, 302) : await c.env.ASSETS.fetch(c.req.raw));
app.get('*', c => c.env.ASSETS.fetch(c.req.raw));

function parseCsv(text: string): string[][] {
  const out: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out;
}

// ---------- scheduled ----------
// The morning brief, tomorrow's day sheets and Monday's sales report go out by each company's own clock: looked at every quarter
// hour, sent once. Their old daily times stay as a second look.
/** The regulator's drilling files and the news about them: only when a company here works in the oilfield. */
async function energyFiles(env: Env) {
  const cos = (await env.DB.prepare('SELECT settings FROM companies').all<{ settings: string }>()).results;
  if (!cos.some(co => { try { return isOilfield(JSON.parse(co.settings || '{}')); } catch { return false; } })) return;
  await ingestAER(env.DB); await ingestNews(env);
}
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
}

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    if (event.cron === '30 12 * * *') ctx.waitUntil(energyFiles(env));
    const quarter = event.cron === '*/15 * * * *';
    if (quarter || event.cron === '15 13 * * *') ctx.waitUntil(morningBrief(env));
    if (quarter || event.cron === '0 14 * * 1') ctx.waitUntil(mondayReports(env));
    if (quarter || event.cron === '0 2 * * *') ctx.waitUntil(eveningSheets(env));
    if (event.cron === '*/15 * * * *') { ctx.waitUntil(runDueReports(env).then(r => r.length && console.log('reports', JSON.stringify(r)))); ctx.waitUntil(remindTasks(env)); ctx.waitUntil(wipeSandboxes(env)); } // scheduled reports, follow-up reminders
    if (event.cron === '*/15 * * * *') ctx.waitUntil(tidyLives(env).catch(e => console.error('live browsers', (e as Error).message)));
    if (event.cron === '*/15 * * * *') ctx.waitUntil(tidyComputers(env).then(n => n && console.log(`computer requests past 30 days deleted: ${n}`)));
    if (event.cron === '*/15 * * * *') ctx.waitUntil(freshenAll(env).then(n => n && console.log(`linked numbers refreshed for built tools: ${n}`)));
    if (event.cron === '*/5 * * * *') ctx.waitUntil(journeyWatch(env)); // missed trip check-ins
    if (event.cron === '*/5 * * * *') ctx.waitUntil(runAlerts(env).then(n => n && console.log(`alerts: told ${n}`))); // alerts and timed messages people set up
    if (event.cron === '*/5 * * * *') ctx.waitUntil(syncMailboxes(env).then(r => r.added && console.log('mail sync', JSON.stringify(r)))); // connected Microsoft and Google mailboxes
    if (event.cron === '*/5 * * * *') ctx.waitUntil(syncAircallCalls(env).then(r => r.added && console.log('aircall catch-up', JSON.stringify(r)), e => { throw new Error(`aircall catch-up: ${e.message}`); })); // calls the webhook missed
    if (event.cron === '*/5 * * * *') ctx.waitUntil(catchUpCalls(env).then(n => n && console.log(`calls written out late: ${n}`))); // call write-ups that didn't finish
    if (event.cron === '0 8 * * *') ctx.waitUntil(finishPaidSignups(env).then(() => syncAllSeats(env)).then(n => n && console.log(`seat counts checked with Stripe: ${n}`)).finally(() => freshRate(env, true).then(() => billBuilding(env)).then(n => n && console.log(`building added to bills: ${n}`))));
    if (event.cron === '0 8 * * *') ctx.waitUntil(purgeRecordings(env).then(n => n && console.log(`call recordings deleted: ${n}`))); // past the days the owner picked
    if (event.cron === '0 8 * * *') ctx.waitUntil(tidyOwnAi(env)); // people's own AI: spent requests, dead keys, lookups past 90 days
    if (event.cron === '0 8 * * *') ctx.waitUntil(anchorAuditChains(env)); // audit chains checked, heads written to the log (outside the database)
    if (event.cron === '0 8 * * *') ctx.waitUntil(leavingReminder(env).then(r => r.due && console.log('leaving reminder', JSON.stringify(r)))); // privacy promise: removals due within a week or late
    if (event.cron === '0 8 * * *') ctx.waitUntil(tidyLimits(env)); // counts behind the limits that nobody needs any more
    if (event.cron === '0 8 * * *') ctx.waitUntil(purgePositions(env)); // field signals: drop exact positions past the retention period
    if (event.cron === '0 8 * * *') ctx.waitUntil(rollDemo(env).then(r => r.length && console.log('demo rolled', JSON.stringify(r)))); // demo companies move to today
  },
} satisfies ExportedHandler<Env>;
