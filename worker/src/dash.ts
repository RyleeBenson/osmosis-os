// Dashboards a person builds: widgets about the company's own vehicles, people and money. Widgets only choose what to
// show: each one reads an API that already checks the role on the server, so adding a widget never widens access.
// Saved in the control plane.
import { Hono, type Context } from 'hono';
import type { Env, User } from './env';
import { access, type Access, LOST } from './plans';
import { can, need, type Role } from './ops/tenant';
import { localToday } from './ops/sample';
import { isGuest } from './guest';
import { keepCopy, versionFor, noteRestore, insertRow } from './ops/versions';
import { isShown, ownerOpens, readGiven, type Given } from './ops/given';

/** Dashboards this person may open (including those shared with their role or granted explicitly). */
export async function dashesFor(env: Env, t: { company: { id: string }; role: string; given?: Given }, me: string): Promise<any[]> {
  if (t.role === 'customer') return [];
  const rows = (await env.DB.prepare(`SELECT d.*, m.role AS maker FROM dashboards d LEFT JOIN memberships m ON m.user_id=d.user_id AND m.company_id=d.company_id WHERE d.company_id=? AND d.mode='team' ORDER BY d.created_at`).bind(t.company.id).all<any>()).results;
  return rows.filter(d => me && d.user_id === me || d.shared_role && d.shared_role === t.role || d.maker === 'owner' && (t.role === 'owner' ? ownerOpens(t.given, `dash:${d.id}`) : t.given?.all) || isShown({ things: t.given?.things }, `dash:${d.id}`));
}

type Ctx = Context<{ Bindings: Env; Variables: any }>;
export const dash = new Hono<{ Bindings: Env; Variables: any }>();
const fail = (status: number, body: any) => Object.assign(new Error(body.error), { status, body });
dash.onError((e: any, c) => c.json(e.body ?? { error: e.message }, (e.status ?? 400) as any));

/** The widget list. `need` is a role permission from CAN. */
export const WIDGETS: { type: string; label: string; need: string; settings: string[] }[] = [  { type: 'fleet_map', label: 'Vehicles on the map', need: 'ops.read', settings: ['yard'] },
  { type: 'fleet', label: 'Every vehicle', need: 'ops.read', settings: ['yard', 'status'] },
  { type: 'people', label: 'Every person', need: 'ops.read', settings: ['yard', 'status'] },
  { type: 'journeys', label: 'Check-ins and trips', need: 'ops.read', settings: [] },
  { type: 'board', label: "Today's jobs", need: 'ops.read', settings: [] },
  { type: 'approvals', label: 'Work orders waiting for approval', need: 'tickets.approve', settings: [] },
  { type: 'safety', label: 'Safety to review', need: 'safety.review', settings: [] },
  { type: 'revenue', label: 'Revenue and money owed', need: 'finance', settings: [] },
  // A saved custom view (custom.ts). The card only names it: the view is read as whoever is looking, so a published
  // dashboard never shows a view or a record the viewer can't open.
  { type: 'own_view', label: 'One of your own views', need: 'custom', settings: ['view'] },
];
const DEFAULTS = ['fleet_map', 'fleet', 'people', 'journeys', 'board'];
const BUILDERS = ['owner', 'dispatcher', 'office', 'sales'];
const MAX = 20;

async function who(c: Ctx) {
  const a = await access(c.env, c.get('user') as User, c.req.header('x-company') ?? '');
  if (a.lost) throw fail(403, LOST);
  if (!a.companyId) throw fail(403, { error: 'A dashboard belongs to a company. You are not in one yet.' });
  return a;
}
const allowedDef = (a: Access, def: { type: string; need: string }) => !!a.role && can(a.role as Role, def.need);
const catalog = (a: Access) => WIDGETS.filter(w => allowedDef(a, w));
const defOf = (type: string) => WIDGETS.find(w => w.type === type);
const SIZES = ['s', 'm', 'l'];

function clean(a: Access, raw: any) {
  const list = Array.isArray(raw) ? raw.slice(0, 16) : [];
  const ok = new Map(catalog(a).map(w => [w.type, w]));
  return list.map((w: any, i: number) => {
    const def = ok.get(String(w?.type));
    if (!def) throw fail(400, { error: `"${String(w?.type ?? '')}" isn't a widget you can add here.` });
    const settings: Record<string, string> = {};
    for (const k of def.settings) if (w.settings?.[k] != null) settings[k] = String(w.settings[k]).slice(0, 80);
    return { id: String(w.id ?? `w${i}`).slice(0, 20), type: def.type, title: String(w.title ?? def.label).slice(0, 60), size: SIZES.includes(w.size) ? w.size : 'm', settings };
  });
}
const row = (r: any) => ({ ...r, widgets: JSON.parse(r.widgets || '[]') });

/** My dashboards in this company, the ones published to my role, and the widgets I can add. */
dash.get('/', async c => {
  const a = await who(c);
  const build = BUILDERS.includes(a.role ?? '');   // field staff can't build, but they see dashboards an owner published to their role
  const guest = isGuest(c.get('user') as User);   // the demo is read-only: guests look at the suggested layout
  const u = c.get('user') as User;
  const mine = !build ? [] : (await c.env.DB.prepare(`SELECT * FROM dashboards WHERE user_id=? AND company_id=? ORDER BY created_at`).bind(u.id, a.companyId).all<any>()).results;
  const shared = (await c.env.DB.prepare(`SELECT * FROM dashboards WHERE company_id=? AND shared_role=? AND user_id<>? ORDER BY created_at`).bind(a.companyId, a.role, u.id).all<any>()).results;
  // Only the widgets the viewer's role can use (a team member never gets a money widget).
  const seen = (r: any) => { const d = row(r); return { ...d, widgets: d.widgets.filter((w: any) => { const def = defOf(w.type); return !!def && allowedDef(a, def); }) }; };
  return c.json({
    canBuild: build && !guest, canShare: !guest && a.role === 'owner',
    catalog: catalog(a), dashboards: mine.map(seen), max: MAX,
    shared: shared.map(r => ({ ...seen(r), readOnly: true })),
    suggested: !build ? [] : DEFAULTS.filter(t => catalog(a).some(w => w.type === t)).map((type, i) => ({ id: `w${i}`, type, title: defOf(type)!.label, size: type === 'fleet_map' ? 'l' : 'm', settings: {} })),
  });
});

dash.post('/', async c => {
  const a = await who(c);
  const b = await c.req.json<any>().catch(() => ({}));
  if (!BUILDERS.includes(a.role ?? '')) throw fail(403, { error: 'Your role can look at dashboards, not build them.' });
  const u = c.get('user') as User;
  const n = (await c.env.DB.prepare('SELECT COUNT(*) n FROM dashboards WHERE user_id=?').bind(u.id).first<{ n: number }>())?.n ?? 0;
  if (Number(n) >= MAX) throw fail(403, { error: 'That is a lot of dashboards. Remove one first.' });
  const id = crypto.randomUUID(), now = new Date().toISOString();
  await c.env.DB.prepare(`INSERT INTO dashboards (id,user_id,company_id,mode,name,widgets,created_at,updated_at) VALUES (?,?,?,'team',?,?,?,?)`)
    .bind(id, u.id, a.companyId, String(b.name ?? 'My dashboard').slice(0, 60) || 'My dashboard', JSON.stringify(clean(a, b.widgets)), now, now).run();
  return c.json({ id });
});

async function mineOr404(c: Ctx) {
  const u = c.get('user') as User;
  const d = await c.env.DB.prepare('SELECT * FROM dashboards WHERE id=? AND user_id=?').bind(c.req.param('id'), u.id).first<any>();
  if (!d) throw fail(404, { error: 'No dashboard of yours with that id.' });
  return d;
}
dash.put('/:id', async c => {
  const a = await who(c); const d = await mineOr404(c);
  const b = await c.req.json<any>().catch(() => ({}));
  // Edits keep history: a dashboard's earlier layout is kept in the control database's record_versions.
  if ((b.name !== undefined && String(b.name) !== d.name) || (b.widgets && JSON.stringify(clean(a, b.widgets)) !== JSON.stringify(JSON.parse(d.widgets)))) await keepCopy(c.env.DB, 'dashboards', d, 'edit', (c.get('user') as User).id, 'Layout or name changed');
  await c.env.DB.prepare('UPDATE dashboards SET name=?, widgets=?, updated_at=? WHERE id=?')
    .bind(String(b.name ?? d.name).slice(0, 60) || d.name, JSON.stringify(b.widgets ? clean(a, b.widgets) : JSON.parse(d.widgets)), new Date().toISOString(), d.id).run();
  return c.json({ ok: true });
});
dash.delete('/:id', async c => {
  const d = await mineOr404(c);
  await keepCopy(c.env.DB, 'dashboards', d, 'remove', (c.get('user') as User).id, 'Removed');
  await c.env.DB.prepare('DELETE FROM dashboards WHERE id=?').bind(d.id).run();
  return c.json({ ok: true });
});
/** A person's own older dashboard layouts and removed dashboards, newest first. Only their own. */
dash.get('/history', async c => {
  const u = c.get('user') as User;
  const rows = (await c.env.DB.prepare(`SELECT id, row_id, action, data, at FROM record_versions WHERE tbl='dashboards' AND data LIKE ? ORDER BY at DESC LIMIT 60`).bind(`%"user_id":${JSON.stringify(u.id)}%`).all<any>()).results;
  const ids = [...new Set(rows.map(r => r.row_id))];
  const live = new Set(ids.length ? (await c.env.DB.prepare(`SELECT id FROM dashboards WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<any>()).results.map(r => r.id) : []);
  return c.json({ versions: rows.filter(r => r.action !== 'restore').map(r => { const d = JSON.parse(r.data || '{}'); if (d.user_id !== u.id) return null; return { id: r.id, row_id: r.row_id, action: r.action, at: r.at, name: d.name, widgets: JSON.parse(d.widgets || '[]').length, exists: live.has(r.row_id) }; }).filter(Boolean) });
});
/** Put back a removed dashboard or an older layout. The layout it replaces is kept first. */
dash.post('/restore/:vid', async c => {
  const u = c.get('user') as User;
  const v = await versionFor(c.env.DB, c.req.param('vid')).catch(() => null);
  if (!v || v.tbl !== 'dashboards' || v.data.user_id !== u.id) throw fail(404, { error: 'No older version of yours with that id.' });
  const cur = await c.env.DB.prepare('SELECT * FROM dashboards WHERE id=?').bind(v.row_id).first<any>();
  if (v.action === 'remove') {
    if (cur) throw fail(400, { error: 'That dashboard is already back.' });
    await insertRow(c.env.DB, 'dashboards', v.data);
  } else {
    if (!cur) throw fail(400, { error: 'That dashboard was removed since. Restore it first.' });
    await keepCopy(c.env.DB, 'dashboards', cur, 'edit', u.id, 'Before restoring an older layout');
    await c.env.DB.prepare('UPDATE dashboards SET name=?, widgets=?, updated_at=? WHERE id=?').bind(v.data.name, v.data.widgets, new Date().toISOString(), v.row_id).run();
  }
  await noteRestore(c.env.DB, v, u.id);
  return c.json({ ok: true, id: v.row_id });
});
/** An owner publishes a dashboard to everyone with one role (or takes it back with role: null). */
dash.post('/:id/share', async c => {
  const a = await who(c); const d = await mineOr404(c);
  if (a.role !== 'owner' || d.company_id !== a.companyId) throw fail(403, { error: 'Only an owner can publish a dashboard to a role.' });
  const { role } = await c.req.json<{ role: string | null }>().catch(() => ({ role: null }));
  if (role != null && !['dispatcher', 'office', 'sales', 'field'].includes(role)) throw fail(400, { error: 'Pick scheduler, office, sales or field.' });
  await c.env.DB.prepare('UPDATE dashboards SET shared_role=? WHERE id=?').bind(role, d.id).run();
  return c.json({ ok: true });
});

// ---------- Team view: every vehicle and every person, for the dashboard (mounted under /api/ops) ----------
export const teamView = new Hono<{ Bindings: Env; Variables: any }>();
teamView.get('/', async c => {
  const t = need(c, 'ops.read'); const db = t.db;
  const today = localToday(t.company.timezone);
  const nowLocal = new Intl.DateTimeFormat('sv-SE', { timeZone: t.company.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()).replace(' ', 'T');
  const next = new Date(Date.parse(today + 'T12:00:00Z') + 86400_000).toISOString().slice(0, 10);
  const [units, pos, people, bookings, crew, clocks, journeys] = await Promise.all([
    db.prepare(`SELECT u.id, u.unit_no, u.type, u.status, u.status_note, y.name yard, u.yard_id FROM units u LEFT JOIN yards y ON y.id=u.yard_id WHERE u.status<>'retired' ORDER BY u.unit_no`).all<any>().then(r => r.results),
    db.prepare(`SELECT unit_id, at, lat, lon, speed_kmh, status, place FROM unit_positions`).all<any>().then(r => r.results),
    db.prepare(`SELECT p.id, p.name, p.position, p.status, p.on_call, y.name yard, p.yard_id FROM people p LEFT JOIN yards y ON y.id=p.yard_id WHERE p.status<>'inactive' ORDER BY p.name`).all<any>().then(r => r.results),
    db.prepare(`SELECT b.id, b.unit_id, b.kind, b.note, b.start_at, b.end_at, b.job_id, j.number, j.title, j.customer_id, c.name customer, s.lsd FROM bookings b LEFT JOIN jobs j ON j.id=b.job_id LEFT JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=j.site_id WHERE b.start_at < ? AND b.end_at > ?`).bind(next + 'T00:00', today + 'T00:00').all<any>().then(r => r.results),
    db.prepare(`SELECT cr.booking_id, cr.person_id, cr.role FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE b.start_at < ? AND b.end_at > ?`).bind(next + 'T00:00', today + 'T00:00').all<any>().then(r => r.results),
    db.prepare(`SELECT person_id, action, at FROM observations WHERE kind='clock' AND work_date=? ORDER BY at`).bind(today).all<any>().then(r => r.results).catch(() => [] as any[]),
    db.prepare(`SELECT person_id, status, to_label, next_due_at, alert_level, last_checkin_at FROM journeys WHERE (closed_at IS NULL OR closed_at='') AND status<>'closed'`).all<any>().then(r => r.results).catch(() => [] as any[]),
  ]);
  const nameOf = new Map(people.map(p => [p.id, p.name]));
  const nowB = (b: any) => b.start_at <= nowLocal && b.end_at > nowLocal;
  const trucks = units.map(u => {
    const p = pos.find(x => x.unit_id === u.id);
    const mine = bookings.filter(b => b.unit_id === u.id).sort((x, y) => x.start_at.localeCompare(y.start_at));
    const cur = mine.find(nowB) ?? mine.find(b => b.start_at > nowLocal) ?? null;
    const crewNow = cur ? crew.filter(x => x.booking_id === cur.id).map(x => ({ id: x.person_id, name: nameOf.get(x.person_id) ?? '', role: x.role })) : [];
    const state = u.status === 'shop' || u.status === 'down' ? 'in the shop' : cur && nowB(cur) ? 'on a job' : cur ? 'booked later' : 'free';
    return { id: u.id, unit_no: u.unit_no, type: u.type, yard: u.yard, yard_id: u.yard_id, status: u.status, note: u.status_note, state, job: cur ? { id: cur.job_id, customer_id: cur.customer_id, number: cur.number, title: cur.title || cur.note || (cur.kind && cur.kind !== 'job' ? cur.kind : ''), customer: cur.customer, kind: cur.kind, lsd: cur.lsd, start: cur.start_at, end: cur.end_at } : null, crew: crewNow, position: p ? { lat: p.lat, lon: p.lon, at: p.at, speed_kmh: p.speed_kmh, place: p.place } : null, jobsToday: mine.length };
  });
  const crewToday = new Map<string, any>(); for (const x of crew) { const b = bookings.find(bb => bb.id === x.booking_id); if (b && (!crewToday.has(x.person_id) || nowB(b))) crewToday.set(x.person_id, { b, unit: units.find(u => u.id === b.unit_id)?.unit_no }); }
  const folks = people.map(p => {
    const taps = clocks.filter(x => x.person_id === p.id); const last = taps[taps.length - 1];
    const j = journeys.find(x => x.person_id === p.id);
    const ct = crewToday.get(p.id);
    const state = j && Number(j.alert_level) > 0 ? 'check-in overdue' : last && last.action !== 'end' ? 'on shift' : last?.action === 'end' ? 'done for the day' : ct ? 'booked today' : p.status === 'off' ? 'off' : 'not booked';
    return { id: p.id, name: p.name, position: p.position, yard: p.yard, yard_id: p.yard_id, on_call: !!p.on_call, state, clock: last ? { action: last.action, at: last.at } : null, journey: j ? { status: j.status, to: j.to_label, next_due_at: j.next_due_at, overdue: Number(j.alert_level) > 0, last_checkin_at: j.last_checkin_at } : null, today: ct ? { unit: ct.unit, unit_id: ct.b.unit_id, job_id: ct.b.job_id, customer_id: ct.b.customer_id, job: ct.b.number, title: ct.b.title, customer: ct.b.customer } : null };
  });
  const count = (xs: any[], k: string) => xs.reduce((m: any, x: any) => (m[x[k]] = (m[x[k]] ?? 0) + 1, m), {});
  return c.json({ today, trucks, people: folks, counts: { trucks: count(trucks, 'state'), people: count(folks, 'state') } });
});
