// The job log (Mac app review finding 12e): the job documents itself. A crew taps what just happened and it is
// saved with the time, who logged it and any photos or files: arrived, started charging, spoke to someone, a
// reading, the tally against the joint count, files sent, and a note for the next crew. Entries show in the job's
// story with everything else, and the handoff reads them back as one page for the next crew and the owner.
// Nothing here changes a ticket or reaches a customer: the handoff only points out what a person should check.
import { keepVersion } from './versions';
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need, can, type Tenant, isCrew } from './tenant';
import { utcToLocal, localToUtc } from './safety';
import { checkAttachments, saveAttachments, attachmentsFor, attachmentFile, filesOf, dropFiles } from './attach';
import { typed, words } from '../asktext';
import { sampleKind } from './sample-service';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const joblog = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const nid = () => `jl-${crypto.randomUUID().slice(0, 10)}`;
const nowIso = () => new Date().toISOString();
const str = typed;
const num = (v: unknown) => v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v);
const FILES = '/api/ops/joblog/file';

export const LOG_KINDS = ['arrived', 'charging', 'spoke', 'reading', 'tally', 'sent', 'handoff', 'note'] as const;
export type LogKind = typeof LOG_KINDS[number];
type Row = { id: string; job_id: string; booking_id: string | null; kind: LogKind; at: string; person_id: string | null; author: string; text: string; data: string; sample: number };

const n = (v: number) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000));
/** The difference between the tally and the joint count, in words. */
export function tallyCheck(tally: number, count: number) {
  const d = Math.round((tally - count) * 1000) / 1000;
  return d === 0 ? 'they match' : `the tally is ${n(Math.abs(d))} ${d > 0 ? 'over' : 'short'}`;
}
/** One line for an entry, the same wording in the story, the handoff and Catch me up. */
export function logLine(kind: string, text: string, x: any): { title: string; body: string } {
  switch (kind) {
    case 'arrived': return { title: 'Arrived on site', body: text };
    case 'charging': return { title: 'Started charging', body: text };
    case 'spoke': return { title: `Spoke to ${x.who}`, body: text };
    case 'reading': return { title: `${x.label}: ${n(x.value)}${x.unit ? ` ${x.unit}` : ''}`, body: text };
    case 'tally': return { title: `Tally ${n(x.tally)} against joint count ${n(x.count)}: ${tallyCheck(x.tally, x.count)}`, body: text };
    case 'sent': return { title: `Sent to ${x.who}`, body: text };
    case 'handoff': return { title: 'For the next crew', body: text };
    default: return { title: text.slice(0, 300), body: text.length > 300 ? text : '' };
  }
}
const parse = (s: string) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

async function jobFor(t: Tenant, id: string) {
  const j = await t.db.prepare(`SELECT j.id, j.number, j.title, j.status, j.req_date, j.req_start, j.scope, j.notes, j.customer_id, j.site_id, c.name customer, s.name site_name, s.lsd, s.access_notes, ct.name contact_name, ct.phone contact_phone
    FROM jobs j JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=j.site_id LEFT JOIN contacts ct ON ct.id=j.contact_id WHERE j.id=? OR j.number=?`).bind(id, id).first<any>();
  if (!j) throw fail('Job not found', 404);
  return j;
}
async function onJob(t: Tenant, jobId: string) {
  if (!t.personId) return false;
  return !!(await t.db.prepare('SELECT 1 FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE cr.person_id=? AND b.job_id=? LIMIT 1').bind(t.personId, jobId).first());
}

/** Every log entry on a job, oldest first, with its line and attachments. */
export async function logFor(t: Tenant, jobId: string) {
  const rows = (await t.db.prepare('SELECT id, job_id, booking_id, kind, at, person_id, author, text, data, sample FROM job_log WHERE job_id=? ORDER BY at, created_at').bind(jobId).all<Row>()).results;
  const att = rows.length ? await attachmentsFor(t, 'log', rows.map(r => r.id), FILES) : {};
  return rows.map(r => { const x = parse(r.data); return { id: r.id, kind: r.kind, at: r.at, local: utcToLocal(r.at, t.company.timezone), person_id: r.person_id, author: r.author, text: r.text, data: x, ...logLine(r.kind, r.text, x), attachments: att[r.id] ?? [], sample: r.sample }; });
}

joblog.get('/jobs/:id', async c => {
  const t = need(c, 'ops.read'); const j = await jobFor(t, c.req.param('id'));
  if (t.settings.presentation) await seedSampleJobLog(t).catch(() => 0);
  const mine = !isCrew(t.role) || await onJob(t, j.id);
  return c.json({ job: { id: j.id, number: j.number }, entries: await logFor(t, j.id), canAdd: can(t.role, 'tickets.write') && mine, canRemoveAll: can(t.role, 'jobs.write'), personId: t.personId ?? null, now: utcToLocal(nowIso(), t.company.timezone).slice(0, 16) });
});

joblog.post('/jobs/:id', async c => {
  const t = need(c, 'tickets.write'); const u = c.get('user'); const b = await c.req.json<any>(); const j = await jobFor(t, c.req.param('id'));
  if (isCrew(t.role) && !(await onJob(t, j.id))) throw fail('You can only log on your own jobs.', 403);
  const kind = String(b.kind ?? '') as LogKind; if (!LOG_KINDS.includes(kind)) throw fail('Pick what to log.');
  const text = words(b.text); const x: Record<string, unknown> = {};
  if (kind === 'spoke' || kind === 'sent') { x.who = str(b.who, 120); if (!x.who) throw fail(kind === 'spoke' ? 'Say who you spoke to.' : 'Say who it was sent to.'); }
  if (kind === 'reading') {
    x.label = str(b.label, 80); x.value = num(b.value); x.unit = str(b.unit, 20);
    if (!x.label) throw fail('Say what the reading is, for example casing pressure.'); if (x.value == null) throw fail('Enter the reading as a number.');
  }
  if (kind === 'tally') {
    x.tally = num(b.tally); x.count = num(b.count);
    if (x.tally == null || x.count == null || (x.tally as number) < 0 || (x.count as number) < 0) throw fail('Enter the tally and the joint count as numbers.');
  }
  // The phone's own id for the entry (audit 2026-12-11, section 10): a retry after a lost reply returns the first save.
  const clientId = /^[A-Za-z0-9_-]{8,80}$/.test(String(b.client_id ?? '')) ? String(b.client_id) : null;
  if (clientId) {
    const had = await t.db.prepare('SELECT id, job_id FROM job_log WHERE client_id=?').bind(clientId).first<any>();
    if (had) { if (had.job_id !== j.id) throw fail('That entry id was already used on another job.', 409); return c.json({ ok: true, id: had.id, repeat: true }); }
  }
  const files = checkAttachments(b.attachments);
  if ((kind === 'note' || kind === 'handoff') && !text && !files.length) throw fail(kind === 'handoff' ? 'Write what the next crew needs to know.' : 'Write something or attach something first.');
  // The time defaults to now. A crew can log something after the fact, up to a week back, never ahead of the clock.
  let at = nowIso();
  if (b.at) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(b.at))) throw fail('Enter the time as a date and a time.');
    at = localToUtc(String(b.at), t.company.timezone); const ms = Date.parse(at);
    if (!Number.isFinite(ms)) throw fail('Enter the time as a date and a time.');
    if (ms > Date.now() + 5 * 60_000) throw fail('That time has not happened yet.');
    if (ms < Date.now() - 7 * 86400_000) throw fail('Log entries can go back one week. Add a note for anything older.');
  }
  // The booking this person is on for the job, when there is one, so the entry ties to the truck and crew.
  const bk = t.personId ? await t.db.prepare('SELECT b.id FROM crew cr JOIN bookings b ON b.id=cr.booking_id WHERE cr.person_id=? AND b.job_id=? ORDER BY b.start_at DESC LIMIT 1').bind(t.personId, j.id).first<any>() : null;
  const id = nid();
  try {
    await t.db.prepare('INSERT INTO job_log (id,job_id,booking_id,kind,at,person_id,author,text,data,created_at,client_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id, j.id, bk?.id ?? null, kind, at, t.personId ?? null, t.actor, text || (kind === 'note' ? `Attached ${files.length === 1 ? 'a file' : `${files.length} files`}` : ''), JSON.stringify(x), nowIso(), clientId).run();
  } catch (e: any) {
    // Two copies of the same send arrived together: the second one finds the first.
    if (clientId && e?.code === '23505') { const had = await t.db.prepare('SELECT id FROM job_log WHERE client_id=?').bind(clientId).first<any>(); if (had) return c.json({ ok: true, id: had.id, repeat: true }); }
    throw e;
  }
  try { await saveAttachments(c.env, t, u.id, 'log', id, files); }
  catch (e) { await t.db.prepare(`DELETE FROM attachments WHERE owner='log' AND owner_id=?`).bind(id).run(); await t.db.prepare('DELETE FROM job_log WHERE id=?').bind(id).run(); throw e; }
  return c.json({ ok: true, id });
});

/** Take an entry back: the person who logged it, or the owner and dispatch. */
joblog.delete('/:id', async c => {
  const t = need(c, 'tickets.write'); const r = await t.db.prepare('SELECT id, person_id, author FROM job_log WHERE id=?').bind(c.req.param('id')).first<any>();
  if (!r) throw fail('Entry not found', 404);
  const own = (r.person_id && r.person_id === t.personId) || (!r.person_id && r.author === t.actor);
  if (!own && !can(t.role, 'jobs.write')) throw fail('Only the person who logged it, the owner or dispatch can remove an entry.', 403);
  // Edits keep history (Rylee, 2026-12-07): the entry and its attachment rows are copied, and the files stay, so it can be restored.
  const atts = (await t.db.prepare(`SELECT * FROM attachments WHERE owner='log' AND owner_id=?`).bind(r.id).all<any>()).results;
  await keepVersion(t.db, 'job_log', r.id, 'remove', t.actor, 'Removed', { attachments: atts });
  await t.db.prepare(`DELETE FROM attachments WHERE owner='log' AND owner_id=?`).bind(r.id).run();
  await t.db.prepare('DELETE FROM job_log WHERE id=?').bind(r.id).run();
  return c.json({ ok: true });
});

joblog.get('/file/:aid', async c => {
  const t = need(c, 'ops.read'); const a = await t.db.prepare(`SELECT file_id, name FROM attachments WHERE id=? AND owner='log'`).bind(c.req.param('aid')).first<any>();
  return attachmentFile(c.env, t, a, c.req.raw);
});

// ---------------- handoff ----------------
const hm = (local: string) => local.slice(11, 16);
const short = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const mins = (a: string, b: string) => Math.abs((Date.parse(a.slice(0, 16) + ':00Z') - Date.parse(b.slice(0, 16) + ':00Z')) / 60000);

/** The job as the next crew and the owner need it: each day's arrival, charge start, who was spoken to, the latest
 *  readings, the tally, what was sent, the notes left for them, what is still out, and what a person should check.
 *  Built from the records only (no AI), so every line can be found in the job's story. */
export async function handoffFor(t: Tenant, jobId: string) {
  const j = await jobFor(t, jobId); const tz = t.company.timezone; const loc = (iso: string) => utcToLocal(iso, tz);
  const [entries, clock, photos, out, tickets, forms, crew] = await Promise.all([
    logFor(t, j.id),
    t.db.prepare(`SELECT o.action, o.at, o.distance_m, p.name FROM observations o LEFT JOIN people p ON p.id=o.person_id WHERE o.job_id=? AND o.kind='clock' AND o.action IN ('arrived','leaving') ORDER BY o.at`).bind(j.id).all<any>().then(r => r.results).catch(() => [] as any[]),
    t.db.prepare('SELECT id, file_id, author, taken_at, caption FROM job_photos WHERE job_id=? ORDER BY taken_at').bind(j.id).all<any>().then(r => r.results).catch(() => [] as any[]),
    t.db.prepare(`SELECT l.kind, l.qty, u2.unit_no truck, CASE l.kind WHEN 'unit' THEN u.unit_no WHEN 'asset' THEN a.name ELSE i.name END name, a.code FROM loadout_items l JOIN bookings b ON b.id=l.booking_id JOIN units u2 ON u2.id=b.unit_id
      LEFT JOIN units u ON l.kind='unit' AND u.id=l.ref_id LEFT JOIN assets a ON l.kind='asset' AND a.id=l.ref_id LEFT JOIN items i ON l.kind='item' AND i.id=l.ref_id WHERE b.job_id=? AND l.status='out' ORDER BY l.created_at`).bind(j.id).all<any>().then(r => r.results).catch(() => [] as any[]),
    t.db.prepare(`SELECT id, number, status, work_date, start_at, signed_at FROM field_tickets WHERE job_id=? AND status<>'void' ORDER BY work_date`).bind(j.id).all<any>().then(r => r.results),
    t.db.prepare(`SELECT form_date FROM safety_forms WHERE job_id=? AND kind='flha'`).bind(j.id).all<any>().then(r => r.results).catch(() => [] as any[]),
    t.db.prepare(`SELECT DISTINCT p.id, p.name, u.unit_no, b.start_at FROM bookings b JOIN units u ON u.id=b.unit_id JOIN crew cr ON cr.booking_id=b.id JOIN people p ON p.id=cr.person_id WHERE b.job_id=? ORDER BY b.start_at`).bind(j.id).all<any>().then(r => r.results),
  ]);
  type Day = { date: string; arrived: any[]; charging: any[]; left: any[]; spoke: any[]; readings: any[]; tally: any[]; sent: any[]; notes: any[]; photos: any[] };
  const days = new Map<string, Day>();
  const day = (local: string) => { const d = local.slice(0, 10); if (!days.has(d)) days.set(d, { date: d, arrived: [], charging: [], left: [], spoke: [], readings: [], tally: [], sent: [], notes: [], photos: [] }); return days.get(d)!; };
  for (const o of clock) { const l = loc(o.at); (o.action === 'arrived' ? day(l).arrived : day(l).left).push({ time: hm(l), who: o.name ?? '', far: o.distance_m != null && o.distance_m > 1500 ? `${(o.distance_m / 1000).toFixed(1)} km from the site` : '', from: 'clock' }); }
  const next: any[] = [];
  for (const e of entries) {
    const d = day(e.local); const base = { id: e.id, time: hm(e.local), who: e.author, text: e.text, attachments: e.attachments };
    if (e.kind === 'arrived') d.arrived.push({ ...base, from: 'log' });
    else if (e.kind === 'charging') d.charging.push(base);
    else if (e.kind === 'spoke') d.spoke.push({ ...base, to: e.data.who });
    else if (e.kind === 'reading') d.readings.push({ ...base, label: e.data.label, value: e.data.value, unit: e.data.unit });
    else if (e.kind === 'tally') d.tally.push({ ...base, tally: e.data.tally, count: e.data.count, match: e.data.tally === e.data.count, check: tallyCheck(e.data.tally, e.data.count) });
    else if (e.kind === 'sent') d.sent.push({ ...base, to: e.data.who });
    else if (e.kind === 'handoff') next.push({ ...base, date: e.local.slice(0, 10) });
    else d.notes.push(base);
  }
  for (const p of photos) day(loc(p.taken_at)).photos.push({ id: p.id, file_id: p.file_id, time: hm(loc(p.taken_at)), caption: p.caption ?? '', who: p.author ?? '' });
  for (const d of days.values()) for (const k of ['arrived', 'charging', 'left', 'spoke', 'readings', 'tally', 'sent', 'notes'] as const) d[k].sort((a: any, z: any) => a.time.localeCompare(z.time));
  const list = [...days.values()].sort((a, z) => z.date.localeCompare(a.date));

  // What a person should look at before the next crew relies on this. Each one names the record it came from.
  const check: string[] = [];
  for (const d0 of [...list].reverse()) {
    const d = { ...d0, date: short(d0.date) }; const iso = d0.date;
    const lastTally = d.tally.at(-1); if (lastTally && !lastTally.match) check.push(`${d.date}: the tally (${n(lastTally.tally)}) and the joint count (${n(lastTally.count)}) do not match, ${lastTally.check}.`);
    if (d.arrived.length && !d.charging.length) check.push(`${d.date}: the crew arrived at ${d.arrived[0].time} but nobody logged when charging started.`);
    const tk = tickets.find(x => x.work_date === iso);
    if (tk && d.charging.length && tk.start_at && mins(`${iso}T${d.charging[0].time}`, tk.start_at) > 15) check.push(`${d.date}: charging was logged from ${d.charging[0].time}, and field ticket ${tk.number} starts at ${hm(tk.start_at)}. A person decides which is right.`);
    const far = d.arrived.find((a: any) => a.far); if (far) check.push(`${d.date}: ${far.who || 'someone'} tapped Arrived ${far.far}.`);
    if ((d.arrived.length || d.charging.length) && !forms.some(f => f.form_date === iso)) check.push(`${d.date}: no hazard assessment is on the job for this day.`);
  }
  for (const tk of tickets) if (!tk.signed_at && ['draft', 'submitted'].includes(tk.status)) check.push(`Field ticket ${tk.number} (${short(tk.work_date)}) is not signed yet.`);
  const people = [...new Map(crew.map(p => [p.id, { id: p.id, name: p.name, unit_no: p.unit_no }])).values()];
  return {
    job: { id: j.id, number: j.number, title: j.title, status: j.status, customer: j.customer, customer_id: j.customer_id, site: j.site_name ?? '', lsd: j.lsd ?? '', access: j.access_notes ?? '', contact: j.contact_name ?? '', contact_phone: t.role === 'sales' ? '' : j.contact_phone ?? '', scope: j.scope ?? '', notes: j.notes ?? '' },
    next: next.reverse(), days: list, out: out.map(o => ({ name: `${o.kind === 'item' && o.qty !== 1 ? `${n(o.qty)} x ` : ''}${o.name ?? ''}`, code: o.code ?? '', truck: o.truck })), crew: people, check,
    made: utcToLocal(nowIso(), tz).slice(0, 16),
  };
}
joblog.get('/jobs/:id/handoff', async c => { const t = need(c, 'ops.read'); if (t.settings.presentation) await seedSampleJobLog(t).catch(() => 0); return c.json(await handoffFor(t, c.req.param('id'))); });

// ---------------- sample data ----------------
/** A day of entries on the demo's most recent worked job, so the log and the handoff are not empty. */
export async function seedSampleJobLog(t: Tenant) {
  if (await t.db.prepare('SELECT 1 FROM job_log WHERE sample=1 LIMIT 1').first()) return 0;
  const b = await t.db.prepare(`SELECT b.id, b.job_id, b.start_at, p.id person_id, p.name FROM bookings b JOIN jobs j ON j.id=b.job_id JOIN crew cr ON cr.booking_id=b.id AND cr.role='operator' JOIN people p ON p.id=cr.person_id
    WHERE b.kind='job' AND b.start_at < ? AND j.status IN ('on_site','dispatched','complete','ticketed') ORDER BY b.start_at DESC LIMIT 1`).bind(utcToLocal(nowIso(), t.company.timezone).slice(0, 16)).first<any>();
  if (!b) return 0;
  const d = String(b.start_at).slice(0, 10); const at = (h: string) => localToUtc(`${d}T${h}`, t.company.timezone);
  const rows: [LogKind, string, string, any][] = sampleKind(t.settings) === 'service' ? [
    ['arrived', '07:10', 'Signed in at the scale house. Traffic stopped over the scale until noon.', {}],
    ['spoke', '07:25', 'Went over the work order. Wants the corner test done twice before we adjust anything.', { who: 'the maintenance lead' }],
    ['charging', '07:40', 'Weights set out and cones up.', {}],
    ['reading', '09:15', 'As found, centre of the deck.', { label: 'Indicated at 10,000 kg', value: 10180, unit: 'kg' }],
    ['reading', '11:30', 'As left after the span adjustment.', { label: 'Indicated at 10,000 kg', value: 10000, unit: 'kg' }],
    ['tally', '13:05', 'Two load cells read high on the corner test. Told the maintenance lead.', { tally: 6, count: 8 }],
    ['sent', '15:40', 'Certificate and the corner test sheet.', { who: 'the maintenance lead' }],
    ['handoff', '16:10', 'The two load cells on the north end are marked in red paint. Next visit: bring two 5,000 kg shear beams to replace them.', {}],
  ] : [
    ['arrived', '07:10', 'Signed in at the gate. Lease road is soft past the cattle guard.', {}],
    ['spoke', '07:25', 'Went over the program. Wants the casing drifted before we run it.', { who: 'the consultant on site' }],
    ['charging', '07:40', 'Rigged in and ready.', {}],
    ['reading', '09:15', 'Steady.', { label: 'Casing pressure', value: 2150, unit: 'kPa' }],
    ['reading', '11:30', '', { label: 'Casing pressure', value: 2180, unit: 'kPa' }],
    ['tally', '13:05', 'Two joints set aside with damaged threads. Told the consultant.', { tally: 148, count: 150 }],
    ['sent', '15:40', 'Tally sheet and the pressure chart.', { who: 'the consultant' }],
    ['handoff', '16:10', 'The two damaged joints are on the rack by the doghouse, tagged red. Night crew: recount before running the last stand.', {}],
  ];
  const st = rows.filter(r => at(r[1]) < nowIso()).map(([kind, h, text, x], i) => t.db.prepare('INSERT INTO job_log (id,job_id,booking_id,kind,at,person_id,author,text,data,sample,created_at) VALUES (?,?,?,?,?,?,?,?,?,1,?)')
    .bind(`jl-sample-${i}`, b.job_id, b.id, kind, at(h), b.person_id, b.name, text, JSON.stringify(x), at(h)));
  if (st.length) await t.db.batch(st);
  return st.length;
}
export async function clearSampleJobLog(db: D1Database) { await db.prepare('DELETE FROM job_log WHERE sample=1').run(); }

// ---------------- AI help on site (Mac app review finding 12d) ----------------
// A crew member on the job asks a question when dispatch does not pick up. The AI reads this job only (scope, notes,
// site access, the hazard assessments, the job log, the load list) and the company records that person may see, and
// answers from those with the sources named. It saves and sends nothing. The crew can then save the answer to the job
// log or send the question to dispatch, each with their own tap.
async function helpContext(t: Tenant, j: any, q: string) {
  const { searchRecords } = await import('./records');
  // Comments on the job and on its site: where crews and dispatch actually write the gate code and who to ask for
  // (desktop-app finding, 2026-12-06). Only the ones this role may read.
  const seen = (v: string) => { try { const r = JSON.parse(v || '[]'); return Array.isArray(r) && r.includes(t.role); } catch { return false; } };
  const notes = (await t.db.prepare(`SELECT entity, author, body, visibility, created_at FROM comments WHERE deleted=0 AND body<>'' AND ((entity='job' AND entity_id=?) OR (entity='site' AND entity_id=?)) ORDER BY created_at DESC LIMIT 40`).bind(j.id, j.site_id ?? '').all<any>().then(r => r.results).catch(() => [] as any[])).filter(n => seen(n.visibility)).reverse();
  const [log, forms, load, recs] = await Promise.all([
    logFor(t, j.id),
    t.db.prepare(`SELECT number, kind, form_date, title, hazards FROM safety_forms WHERE job_id=? ORDER BY form_date DESC LIMIT 6`).bind(j.id).all<any>().then(r => r.results).catch(() => []),
    t.db.prepare(`SELECT li.name, li.qty, li.status FROM loadout_items li JOIN bookings b ON b.id=li.booking_id WHERE b.job_id=? AND li.status<>'returned' LIMIT 40`).bind(j.id).all<any>().then(r => r.results).catch(() => []),
    searchRecords(t, `${q} ${j.title ?? ''}`, {}, 6).catch(() => [] as any[]),
  ]);
  const src: { id: string; label: string; text: string }[] = [];
  src.push({ id: 'job', label: `${j.number} work order`, text: `Title: ${j.title}\nCustomer: ${j.customer}\nSite: ${j.site_name ?? 'not set'}${j.lsd ? ` (${j.lsd})` : ''}\nScope: ${j.scope || 'not written'}\nNotes: ${j.notes || 'none'}\nSite access: ${j.access_notes || 'none written'}\nSite contact: ${j.contact_name ?? 'none'}${j.contact_phone ? `, ${j.contact_phone}` : ''}` });
  const jn = notes.filter(n => n.entity === 'job'), sn = notes.filter(n => n.entity === 'site');
  if (jn.length) src.push({ id: 'comments', label: `Comments on ${j.number}`, text: jn.map(n => `${utcToLocal(n.created_at, t.company.timezone).replace('T', ' ')} ${n.author}: ${String(n.body).slice(0, 600)}`).join('\n') });
  if (sn.length) src.push({ id: 'site-notes', label: `Notes on ${j.site_name ?? 'the site'}`, text: sn.map(n => `${utcToLocal(n.created_at, t.company.timezone).replace('T', ' ')} ${n.author}: ${String(n.body).slice(0, 600)}`).join('\n') });
  if (log.length) src.push({ id: 'log', label: 'Job log', text: log.slice(-40).map((e: any) => `${e.local.replace('T', ' ')} ${e.author}: ${e.title}${e.body ? `. ${e.body}` : ''}`).join('\n') });
  for (const f of forms) { let hz: any[] = []; try { hz = JSON.parse(f.hazards || '[]'); } catch { /* none */ } if (hz.length) src.push({ id: `form-${f.number}`, label: `Hazard assessment ${f.number} (${f.form_date})`, text: hz.map((h: any) => `${h.hazard}: ${h.controls}${h.risk ? ` (${h.risk} risk)` : ''}`).join('\n') }); }
  if (load.length) src.push({ id: 'load', label: 'Load list', text: load.map((i: any) => `${Number(i.qty) > 1 ? `${i.qty} x ` : ''}${i.name} (${i.status})`).join('\n') });
  for (const r of (recs as any[]).slice(0, 6)) src.push({ id: `rec-${r.id}`, label: `Record: ${r.title}`, text: String(r.snippet ?? r.body ?? '').slice(0, 900) });
  return src;
}

joblog.post('/jobs/:id/help', async c => {
  const t = need(c, 'tickets.write'); if (t.viewing) throw fail('Previewing another role: switch back to ask the AI.', 403);
  const b = await c.req.json<any>().catch(() => ({})); const q = words(b.q); if (q.length < 5) throw fail('Type what you need help with.');
  const j = await jobFor(t, c.req.param('id')); if (isCrew(t.role) && !(await onJob(t, j.id))) throw fail('You can only ask about your own jobs.', 403);
  const { claude, newMeter } = await import('../ai'); const { companyContext } = await import('./tenant');
  const src = await helpContext(t, j, q); const meter = newMeter();
  const r = await claude(c.env, meter, 'sr-haiku', {
    max_tokens: 800,
    system: `You help someone out on a job for ${companyContext(t.company.name, t.settings)}\nThey are asking because the office has not answered. Plain everyday words, short, no emoji, no markdown. Never guess whether someone is a man or a woman: use the name, or \"they\".\nRules:\n- Answer only from the sources given. Name the source ids you used. If the sources do not answer it, say so plainly and set found to false. If they do answer it, set found to true and do not tell them to ask dispatch as well. Comments and notes count as sources: read them for gate codes, contacts and directions. Never invent a pressure, torque, volume, rate, procedure, phone number or permission.\n- You cannot approve anything: extra charges, scope changes, leaving site, skipping a step. Those wait for dispatch or the customer's representative.\n- If anyone could be hurt (gas, pressure, a leak or spill, a line strike, a rollover, an injury, working alone in trouble), the first line says to stop work, get clear and call 911 or the site emergency number, then dispatch. Set urgent to true.`,
    tools: [{ name: 'answer', description: 'The answer for them', input_schema: { type: 'object', properties: { answer: { type: 'string', description: '1 to 5 short lines' }, sources: { type: 'array', items: { type: 'string' }, description: 'The ids in square brackets of every source the answer used, e.g. job, comments, log' }, found: { type: 'boolean' }, urgent: { type: 'boolean' } }, required: ['answer', 'sources', 'found', 'urgent'] } }],
    tool_choice: { type: 'tool', name: 'answer' },
    messages: [{ role: 'user', content: `Question from ${t.actor}: ${q}\n\nSources:\n${src.map(s => `[${s.id}] ${s.label}\n${s.text}`).join('\n\n')}` }],
  });
  const x = r.content.find((p: any) => p.type === 'tool_use')?.input ?? {};
  const answer = str(x.answer, 1500); if (!answer) throw fail('The answer came back empty. Try again, or call dispatch.');
  const used = (Array.isArray(x.sources) ? x.sources : []).map(String); const sources = src.filter(s => used.includes(s.id)).map(s => s.label);
  return c.json({ answer, sources, found: x.found !== false, urgent: !!x.urgent, cost: Math.round(meter.usd * 10000) / 10000 });
});

// The crew sends the question on to dispatch themselves: a notice to the people who dispatch, with a link to the job.
joblog.post('/jobs/:id/help/dispatch', async c => {
  const t = need(c, 'tickets.write'); if (t.viewing) throw fail('Previewing another role: switch back to send this.', 403);
  const b = await c.req.json<any>().catch(() => ({})); const q = words(b.q); if (q.length < 5) throw fail('Type what you need help with.');
  const j = await jobFor(t, c.req.param('id')); if (isCrew(t.role) && !(await onJob(t, j.id))) throw fail('You can only ask about your own jobs.', 403);
  const { notifyDispatch } = await import('../sms');
  await notifyDispatch(c.env, t.company.id, `${t.actor} needs help on ${j.number}`, q, `/jobs/${j.id}`);
  return c.json({ ok: true });
});
