// Keeps a presentation (demo) company current: every night, every date in its own database moves forward by the
// days since the last run, so the board, crew sheets, tickets, calendar and inbox always look like "today".
// Only companies with settings.presentation = true are touched; a real company's records never move.
import type { Env } from '../env';
import { localToday } from './sample';
import { companyDb } from '../db/companies';
import { summaryOf } from '../voice/receptionist';
import { ensureSampleSops } from './records';
import { ensureSampleParts } from './parts';
import { ensureSampleAlerts } from './alerts';
import { ensureSamplePage } from './pages';
import { sampleKind } from './sample-service';
import { guestCompany } from './guestco';

// table → date columns. Each value keeps its own format (YYYY-MM-DD, YYYY-MM-DDTHH:MM local, or full ISO).
const COLUMNS: Record<string, string[]> = {
  jobs: ['req_date', 'created_at', 'updated_at'], bookings: ['start_at', 'end_at', 'created_at'],
  time_off: ['start_date', 'end_date'], certifications: ['issued', 'expires'],
  units: ['reg_expiry', 'cvip_expiry', 'last_service_date', 'service_due_date'], people: ['licence_expiry'],
  events: ['at'], meter_readings: ['at'], inspections: ['at'],
  opportunities: ['next_date', 'closed_at', 'created_at'], sales_activities: ['at'],
  messages: ['received_at', 'sorted_at'], card_transactions: ['posted_at'],
  field_tickets: ['work_date', 'start_at', 'end_at', 'signed_at', 'approved_at', 'created_at', 'updated_at'],
  ticket_log: ['at'], ticket_photos: ['created_at'], invoices: ['issue_date', 'due_date', 'paid_at', 'created_at', 'updated_at'], invoice_payments: ['paid_at', 'created_at', 'updated_at'],
  costs: ['cost_date', 'created_at'], captures: ['created_at'], posts: ['created_at'], comments: ['created_at'], attachments: ['created_at'],
  safety_forms: ['form_date', 'happened_at', 'reviewed_at', 'created_at', 'updated_at'], safety_actions: ['due_date', 'done_at', 'created_at'],
  timesheets: ['work_date', 'start_at', 'end_at', 'submitted_at', 'approved_at', 'exported_at', 'created_at', 'updated_at'], pay_exports: ['period_start', 'period_end', 'created_at'],
  tickets: ['work_date', 'imported_at'], import_batches: ['created_at'],
  // report_schedules.next_run_at is real clock time and must not move with the demo, or it never comes due.
  report_schedules: ['created_at'], quotes: ['est_date', 'valid_until', 'sent_at', 'accepted_at', 'created_at', 'updated_at'], quote_views: ['first_at', 'last_at'], renewals: ['old_date', 'sent_at', 'token_expires', 'received_at', 'new_date', 'done_at', 'drop_file_on', 'created_at', 'updated_at'], auditor_links: ['expires_at', 'last_open_at', 'created_at'], tasks: ['due_date', 'done_at', 'reminded_at', 'created_at'], contacts: ['last_touch', 'created_at'], report_runs: ['period_from', 'period_to', 'approved_at', 'created_at', 'sent_at'],
  observations: ['at', 'work_date', 'created_at'], job_photos: ['taken_at', 'work_date', 'created_at'], job_reports: ['work_date', 'approved_at', 'shared_at', 'created_at', 'updated_at'], job_summaries: ['created_at'], documents: ['created_at', 'expires_on', 'retain_until'], route_stops: ['day', 'created_at'],
  job_log: ['at', 'created_at'], load_checks: ['at', 'created_at'],
  loadout_items: ['created_at', 'updated_at', 'checked_at'], dispatch_offers: ['sent_at', 'responded_at', 'created_at'], person_kit: ['created_at'],
  assets: ['out_at', 'created_at', 'updated_at'], items: ['created_at', 'updated_at'], stock: ['counted_at'], stock_moves: ['at'], usual_parts: ['created_at', 'updated_at'], files: ['created_at'],
  projects: ['start_date', 'end_date', 'created_at', 'updated_at'], project_budget: ['updated_at'], project_needs: ['start_date', 'end_date', 'created_at'], project_crew: ['start_date', 'end_date', 'created_at'], master_tickets: ['work_date', 'created_at', 'updated_at'], master_ticket_lines: ['created_at'],
  rental_items: ['created_at', 'updated_at'], rentals: ['start_date', 'end_date', 'confirmed_at', 'out_at', 'returned_at', 'created_at', 'updated_at'],
};
const DAY = 86400_000;
export function shiftValue(v: unknown, days: number): string | null {
  if (typeof v !== 'string' || !v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(Date.parse(v + 'T12:00:00Z') + days * DAY).toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return new Date(Date.parse(v + ':00Z') + days * DAY).toISOString().slice(0, 16);
  const t = Date.parse(v); if (!Number.isFinite(t)) return null;
  return new Date(t + days * DAY).toISOString();
}

/** Moves every YYYY-MM-DD inside free text by `days`. Leaves anything else (null, no dates) as it was. */
export function shiftText<T>(v: T, days: number): T {
  if (typeof v !== 'string' || !days) return v;
  return v.replace(/(?<!\d)(\d{4}-\d{2}-\d{2})(?!\d)/g, d => shiftValue(d, days) ?? d) as T;
}

// Clock taps someone really made in the demo stay on the day they made them. Rolled forward, yesterday's noon taps sit in
// today's future and the crew member can't start their day until then (found 2026-12-16).
const STAYS: Record<string, string> = { observations: "NOT (sample=0 AND kind IN ('clock','vehicle'))" };
async function shiftDb(db: D1Database, days: number) {
  const out: Record<string, number> = {};
  for (const [table, cols] of Object.entries(COLUMNS)) {
    let rows: any[];
    try { rows = (await db.prepare(`SELECT id, ${cols.join(', ')} FROM ${table}${STAYS[table] ? ` WHERE ${STAYS[table]}` : ''}`).all<any>()).results; } catch { continue; }   // table or column not in this database
    const st: D1PreparedStatement[] = [];
    for (const r of rows) {
      const set: string[] = [], vals: unknown[] = [];
      for (const c of cols) { const nv = shiftValue(r[c], days); if (nv !== null) { set.push(`${c}=?`); vals.push(nv); } }
      if (set.length) st.push(db.prepare(`UPDATE ${table} SET ${set.join(', ')} WHERE id=?`).bind(...vals, r.id));
    }
    for (let i = 0; i < st.length; i += 100) await db.batch(st.slice(i, i + 100));
    out[table] = st.length;
  }
  // Signature times live inside the crew JSON on safety forms.
  const forms = (await db.prepare('SELECT id, crew FROM safety_forms').all<any>().catch(() => ({ results: [] as any[] }))).results;
  const fs: D1PreparedStatement[] = [];
  for (const f of forms) { let crew: any[] = []; try { crew = JSON.parse(f.crew || '[]'); } catch { continue; } if (!crew.some(c => c.signed_at)) continue; fs.push(db.prepare('UPDATE safety_forms SET crew=? WHERE id=?').bind(JSON.stringify(crew.map(c => ({ ...c, signed_at: shiftValue(c.signed_at, days) ?? c.signed_at }))), f.id)); }
  for (let i = 0; i < fs.length; i += 100) await db.batch(fs.slice(i, i + 100));
  // Dates written into the job log's text ("2026-11-27 06:30 → 14:30") move with the rest, or the log and the AI
  // summary built from it disagree with the job's own dates.
  const evs = (await db.prepare('SELECT id, title, body FROM events').all<any>().catch(() => ({ results: [] as any[] }))).results;
  const es: D1PreparedStatement[] = [];
  for (const e of evs) { const t = shiftText(e.title, days), b = shiftText(e.body, days); if (t !== e.title || b !== e.body) es.push(db.prepare('UPDATE events SET title=?, body=? WHERE id=?').bind(t, b, e.id)); }
  for (let i = 0; i < es.length; i += 100) await db.batch(es.slice(i, i + 100));
  out.events_text = es.length;
  await db.prepare('DELETE FROM briefs').run().catch(() => {});   // written fresh for the new day
  // Tidy: an inbox forward logged more than once (rules re-run over the same email) shows once on the job.
  await db.prepare(`DELETE FROM event_links WHERE event_id IN (SELECT e.id FROM events e WHERE e.kind='email' AND e.actor='Inbox rules' AND e.id > (SELECT MIN(e2.id) FROM events e2 WHERE e2.kind='email' AND e2.actor='Inbox rules' AND e2.title=e.title AND e2.at=e.at))`).run().catch(() => {});
  await db.prepare(`DELETE FROM events WHERE kind='email' AND actor='Inbox rules' AND id NOT IN (SELECT event_id FROM event_links)`).run().catch(() => {});
  // Tidy: a scheduled report written on a real day rolls forward with the rest, onto the period the next run covers.
  // Keep the newest run for each schedule and period, and one "sent" line per report and minute.
  await db.prepare(`DELETE FROM report_runs WHERE schedule_id IS NOT NULL AND EXISTS (SELECT 1 FROM report_runs r2 WHERE r2.schedule_id=report_runs.schedule_id AND r2.period_from=report_runs.period_from AND r2.period_to=report_runs.period_to AND (r2.created_at > report_runs.created_at OR (r2.created_at = report_runs.created_at AND r2.id > report_runs.id)))`).run().catch(() => {});
  const dupReport = `SELECT e.id FROM events e WHERE e.kind='report' AND e.actor='Scheduled reports' AND EXISTS (SELECT 1 FROM events e2 WHERE e2.kind='report' AND e2.actor='Scheduled reports' AND e2.title=e.title AND substr(e2.at,1,16)=substr(e.at,1,16) AND e2.id > e.id)`;
  await db.prepare(`DELETE FROM event_links WHERE event_id IN (${dupReport})`).run().catch(() => {});
  await db.prepare(`DELETE FROM events WHERE id IN (${dupReport})`).run().catch(() => {});
  return out;
}

/** A local wall time in a zone as a UTC instant ("2026-12-12T18:42" in America/Edmonton -> ISO). */
function localInstant(local: string, tz: string) {
  const guess = Date.parse(local + ':00Z');
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(guess)).map(p => [p.type, p.value]));
  const shown = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`);
  return new Date(guess - (shown - guess)).toISOString();
}

/** The demo's sample missed call (Rylee's Calls claim, marketing 2026-12-07 step 5): one made-up after-hours call
 *  from yesterday evening that nobody picked up, with the message the assistant took. Calls live in the control
 *  database, outside the company's own dates, so the roll writes it fresh each day. Made-up caller and number (555). */
export async function sampleMissedCall(env: Env, companyId: string, tz: string, today: string, svc = false, coName = 'Fairmeasure Instruments') {
  const yday = new Date(Date.parse(today + 'T12:00:00Z') - DAY).toISOString().slice(0, 10);
  const at = localInstant(`${yday}T18:42`, tz);
  const m = svc ? { caller_name: 'Corey Lindgren', caller_company: 'Kestrel Ready-Mix', need: 'Someone to check the truck scale; it is reading about 200 kg heavy and loads go out at 6', lsd: '', when: 'first thing tomorrow', callback: '7805550142', category: 'customer' } as any
    : { caller_name: 'Corey Lindgren', caller_company: 'Kestrel Point Oil', need: 'A vac truck to clean out a flooded well cellar before the rig moves', lsd: '08-14-062-22W5', when: 'first thing tomorrow', callback: '7805550142', category: 'customer' } as any;
  const transcript = (svc ? [
    `Assistant: Thanks for calling ${coName}. Nobody could get to the phone. This is an automated assistant, and this call is recorded and written out. I’ll take a message. Who’s calling?`,
    'Caller: Corey Lindgren with Kestrel Ready-Mix.',
    'Assistant: Thanks. What do you need?',
    'Caller: Our truck scale is reading about 200 kilos heavy on every load. Trucks start going out at 6 tomorrow.',
    'Assistant: Where is the scale?',
    'Caller: Our batch plant on 114 Avenue Southeast in Calgary, the scale at the main gate.',
    'Assistant: When do you need someone there?',
    'Caller: First thing tomorrow.',
    'Assistant: What number should we call you back on?',
    'Caller: 780 555 0142.',
    'Assistant: Got it: a truck scale check at the Kestrel Ready-Mix batch plant in Calgary first thing tomorrow, call back 780 555 0142. Someone will call you back. Goodbye.',
  ] : [
    'Assistant: Thanks for calling Fairmeasure Instruments. Nobody could get to the phone. This is an automated assistant, and this call is recorded and written out. I’ll take a message. Who’s calling?',
    'Caller: Corey Lindgren with Kestrel Point Oil.',
    'Assistant: Thanks. What do you need?',
    'Caller: The well cellar flooded and the rig moves off tomorrow. Need a vac truck to clean it out.',
    'Assistant: Where is it?',
    'Caller: 8-14-62-22 west of the fifth.',
    'Assistant: When do you need the truck?',
    'Caller: First thing tomorrow.',
    'Assistant: What number should we call you back on?',
    'Caller: 780 555 0142.',
    'Assistant: Got it: a vac truck at 08-14-062-22W5 first thing tomorrow, call back 780 555 0142. Someone will call you back. Goodbye.',
  ]).join('\n');
  const id = `call-sample-${companyId}`; const now = new Date().toISOString();
  await env.DB.prepare('DELETE FROM calls WHERE id=?').bind(id).run();
  await env.DB.prepare(`INSERT INTO calls (id,company_id,provider_call_id,direction,phone,status,missed_reason,answered_by,duration,transcript,summary,action_items,provider_link,handled_by,handled_at,started_at,created_at,updated_at,handled_by_ai,message,urgent)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?,?,?,?,?)`)
    .bind(id, companyId, `sample:${companyId}`, 'in', '+17805550142', 'voicemail', 'Nobody picked up', 'Automated assistant', 74, transcript, summaryOf(m), '[]', '', '', at, at, now, 'own', JSON.stringify(m), 0).run();
  return id;
}

/** A Northbound sample work request by email, sent yesterday evening, so the demo shows Inbox -> Capture job draft.
 *  Redrafted on every roll (one small model read) so "Thursday" and the draft's day stay true. Made-up sender. */
export async function sampleWorkRequestEmail(env: Env, companyId: string, tz: string, today: string, svc = false) {
  const { tenantFor } = await import('../brief');
  const { draftWorkOrders } = await import('../connectors/mail');
  const co = await env.DB.prepare('SELECT id company_id, name, timezone, db_binding, settings FROM companies WHERE id=?').bind(companyId).first<any>();
  const t = co && await tenantFor(env, { ...co, role: 'owner' }, 'Inbox'); if (!t) return null;
  const [c1, c2] = svc ? ['Tamarack Paper Mill', 'Bluestem Grain Co-op'] : ['Silverberry Resources', 'Bluestem Petroleum'];
  const cu = await t.db.prepare(`SELECT id, name FROM customers WHERE name=? OR name=? ORDER BY name=? DESC LIMIT 1`).bind(c1, c2, c1).first() as any;
  if (!cu) return null;
  const yday = new Date(Date.parse(today + 'T12:00:00Z') - DAY).toISOString().slice(0, 10);
  const at = localInstant(`${yday}T19:05`, tz);
  const id = 'ms-sample-workorder'; const now = new Date().toISOString();
  const body = svc ? `Hi,\n\nCan you send the scale truck out Thursday morning to test and calibrate both truck scales at our receiving yard? The provincial inspector is booked for Friday, so they have to be done and certified by then. Probably a full day with two of your techs.\n\nSign in at the scale house window. Call me on 780 555 0177 if anything changes.\n\nJen Bouchard\nMaintenance planner, ${cu.name}`
    : `Hi,\n\nCan you send a hydrovac out Thursday morning to daylight two pipeline crossings at 04-22-061-23W5? Locates are done and our tie-in crew starts Friday, so it has to be open by then. Probably a full day with two on the crew.\n\nGate code is with the lease operator. Call me on 780 555 0177 if anything changes.\n\nJen Bouchard\nConstruction coordinator, ${cu.name}`;
  await t.db.batch([
    t.db.prepare(`DELETE FROM captures WHERE id=?`).bind(`cap-mail-${id}`),
    t.db.prepare(`DELETE FROM messages WHERE id=?`).bind(id),
    t.db.prepare('INSERT INTO messages (id,provider,received_at,mailbox,from_name,from_addr,subject,body,sample) VALUES (?,?,?,?,?,?,?,?,1)')
      .bind(id, 'sample', at, 'office@', 'Jen Bouchard (sample)', 'jen.bouchard@sample.example', svc ? 'Truck scales Thursday, before the inspector' : 'Hydrovac Thursday, two crossings at 04-22', body),
    t.db.prepare('UPDATE messages SET customer_id=?, category=?, urgency=?, needs_reply=1, summary=?, action=?, sorted_at=? WHERE id=?')
      .bind(cu.id, 'request', 'normal', svc ? `${cu.name} wants both truck scales tested and calibrated Thursday, before the provincial inspector comes Friday.` : `${cu.name} wants a hydrovac Thursday morning to daylight two pipeline crossings at 04-22-061-23W5 before their tie-in crew starts Friday.`, svc ? 'Book the scale truck and two techs for Thursday and confirm with Jen.' : 'Book a hydrovac and two crew for Thursday and confirm with Jen.', now, id),
  ]);
  await draftWorkOrders(env, t);
  return id;
}

/** Move every presentation company forward to today. Safe to run any number of times a day. */
export async function rollDemo(env: Env, onlyCompany?: string) {
  const cos = (await env.DB.prepare('SELECT id, name, timezone, db_binding, settings FROM companies').all<any>()).results;
  const done: any[] = [];
  const guestCo = guestCompany(cos)?.id;
  for (const co of cos) {
    if (onlyCompany && co.id !== onlyCompany) continue;
    let s: any = {}; try { s = JSON.parse(co.settings || '{}'); } catch { /* */ }
    if (!s.presentation) continue;
    const db = companyDb(env, co.db_binding); if (!db) continue;
    const today = localToday(co.timezone || 'America/Edmonton');
    // First run: the sample's "today" is the local day it was loaded.
    let anchor: string = s.demoAnchor ?? '';
    if (!anchor) {
      const r = await db.prepare(`SELECT MAX(created_at) at FROM jobs WHERE sample=1`).first<any>();
      anchor = r?.at ? new Intl.DateTimeFormat('en-CA', { timeZone: co.timezone || 'America/Edmonton', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(r.at)) : today;
    }
    const days = Math.round((Date.parse(today) - Date.parse(anchor)) / DAY);
    // The guest demo (the first presentation company, as /try picks it) gets its sample missed call for the new day.
    const svc = sampleKind(s) === 'service';
    if (co.id === guestCo) await sampleMissedCall(env, co.id, co.timezone || 'America/Edmonton', today, svc, co.name).catch(e => console.error('sample missed call', e));
    if (co.id === guestCo) await ensureSampleAlerts(db, co.id, svc).catch(e => console.error('sample alerts', e));
    if (co.id === guestCo) await ensureSamplePage(db, co.id, co.name).catch(e => console.error('sample page', e));
    if (co.id === guestCo) await ensureSampleParts(db).catch(e => console.error('sample parts', e));
    if (co.id === guestCo) await ensureSampleSops(db, sampleKind(s)).catch(e => console.error('sample procedures', e));
    if (co.id === guestCo) await sampleWorkRequestEmail(env, co.id, co.timezone || 'America/Edmonton', today, svc).catch(e => console.error('sample work request email', e));   // Inbox -> Capture job draft   // Photo-to-Ask has procedures to find
    if (days > 0) {
      const counts = await shiftDb(db, days);
      done.push({ company: co.id, days, counts });
    }
    // Pay periods move with the dates, so exported and approved days stay inside their periods.
    const pay = s.pay && days > 0 ? { ...s.pay, anchor: shiftValue(s.pay.anchor, days) ?? s.pay.anchor } : s.pay;
    await env.DB.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify({ ...s, ...(pay ? { pay } : {}), demoAnchor: today }), co.id).run();
  }
  return done;
}
