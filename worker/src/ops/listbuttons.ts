// Buttons on a company's own lists (2026-12-16). A button is a saved action with up to six steps, filled from the record it
// is pressed on: "Award" on a bid adds the hauler as a supplier, makes one job and one draft purchase order, and sets the bid
// to Awarded. Nothing new can be done here: each step is one of the changes Ask can prepare (agent-changes.ts), checked
// against the presser's own role, and saved through the route its screen uses with their own sign-in (the loop is in
// ask.ts, POST /api/ask/button). The person sees every step filled in and confirms once. A press can't run twice: the
// database holds one run per record (or per value, e.g. one bid per load), and a run that stopped part way carries on from
// the step that failed. What a record says is only ever a value, never an instruction.
import { members } from './space';
import { permissions } from './tenant';
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { isInternal, INTERNAL_HEADER } from '../internal';
import { need, type Tenant } from './tenant';
import { keepVersion } from './versions';
import { localToday } from './sample';
import type { Field } from './viewspec';
import { byName, withWorkedOut } from './workedout';
import { kindsFor, opensAt, prepare, NEW_JOB, type Lists, type Prepared } from './agent-changes';
import { categoryFor, noGuest, readFields, readValues, recordFor, visibleCategories } from './custom';

type V = Record<string, any>;
/** A record's values with its worked-out fields, so a rule or a step can use a margin. */
const dataOf = (fields: Field[], r: any, t: Tenant): V => withWorkedOut(fields, JSON.parse(r.data || '{}'), localToday(t.company.timezone));
interface Rule { field: string; is?: string; filled?: true; not_expired?: true }
interface Step { do: string; fields: V }
export interface ListButton { id: string; label: string; when: Rule[]; once_for: string; steps: Step[]; by: string }
interface Run { do: string; from: Step;  title: string; lines: Prepared['lines']; state: '' | 'started' | 'done' | 'had'; tries: number; at?: string; method?: string; path?: string; body?: V; saved?: { number: string; opens: string }; why?: string }

const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const now = () => new Date().toISOString(), norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, '');
const STEPS: Record<string, string> = { add_supplier: 'add a supplier', add_job: 'make a job', add_purchase_order: 'make a purchase order', add_record: 'add to a list', set: 'change this record' };
const MAX_BUTTONS = 30, STUCK_MS = 120_000, KEY_MS = 20 * 3600_000;

/** The lists this person can see, for agent-changes. */
export const listsOf = (c: any): Lists => ({
  people: async () => { const t = c.get('tenant') as Tenant; return (await members(c.env, t)).map((m: any) => ({ id: String(m.id), name: String(m.name), holds: permissions(m.role, t.settings).includes('tasks') })); },
  all: async () => (await visibleCategories(c)).rows.map((r: any) => ({ id: r.id, name: r.name, slug: r.slug, fields: JSON.parse(r.fields || '[]') })),
  read: readValues, make: readFields, may: async id => (await recordFor(c, id)).may, button: (id, raw) => checkButton(c, id, raw),
});

// ---------------- making one ----------------
const TAG = /\{([^{}]{1,60})\}/g;
/** Every {Field name} in a step becomes {key}, and must be a field of the list. */
function tags(v: any, l: { name: string; fields: Field[] }, jobMade: boolean): any {
  if (Array.isArray(v)) return v.map(x => tags(x, l, jobMade));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, tags(x, l, jobMade)]));
  if (typeof v !== 'string') return v;
  return v.slice(0, 2000).replace(TAG, (_m, said: string) => {
    if (norm(said) === 'newjob') { if (!jobMade) throw fail('{new job} only works in a step after the one that makes the job.'); return NEW_JOB; }
    const f = keyFor(said, l); return `{${f.key}}`;
  });
}
const keyFor = (said: string, l: { name: string; fields: Field[] }) => { const f = byName(said, l.fields); if (!f) throw fail(`${l.name} has no field called ${said}. It has: ${l.fields.map(x => x.label).join(', ')}.`); return f; };

export function readButton(raw: any, l: { name: string; fields: Field[] }): Omit<ListButton, 'id' | 'by'> {
  const label = String(raw?.label ?? '').trim().slice(0, 30); if (!label) throw fail('Give the button a name, for example Award.');
  const steps = (Array.isArray(raw?.steps) ? raw.steps : []) as any[]; if (!steps.length || steps.length > 30) throw fail('A button needs 1 to 30 steps.');
  let job = false, set: Step | null = null; const out: Step[] = [];
  for (const s of steps) {
    const what = String(s?.do ?? ''), f = s?.fields && typeof s.fields === 'object' && !Array.isArray(s.fields) ? s.fields : {};
    if (!STEPS[what]) throw fail(`A step is one of: ${Object.keys(STEPS).join(', ')}.`);
    if (what === 'add_job' && job) throw fail('One job for each press.');
    if (what === 'set') {
      // An empty set step is the one added below when a button makes a job (it links the record to the job). A saved button
      // is read again on Confirm, so skip it here; it is added back at the end (studio, 2026-12-22: job-only buttons failed).
      if (!Object.keys(f).length) continue;
      if (set) throw fail('Use one set step, with every value in it.');
      const vals: V = {}; for (const [k, v] of Object.entries(f)) { const fl = keyFor(k, l); if (fl.type === 'calc') throw fail(`${fl.label} is worked out from other fields, so a button can't set it.`); const x = tags(String(v ?? ''), l, false); if (!x.includes('{')) readValues([{ ...fl, required: false }], { [fl.key]: x }, true); vals[fl.key] = x; }
      if (!Object.keys(vals).length) throw fail('The set step needs the field and what it becomes.');
      set = { do: what, fields: vals }; continue;
    }
    out.push({ do: what, fields: tags(f, l, job) }); if (what === 'add_job') job = true;
  }
  // The record changes last, once everything it stands for is made. A new job is linked to the record either way.
  if (set || job) out.push(set ?? { do: 'set', fields: {} });
  const when = (Array.isArray(raw?.when) ? raw.when : []).slice(0, 30).map((r: any): Rule => {
    const f = keyFor(String(r?.field ?? ''), l);
    if (r.not_expired) { if (f.type !== 'date') throw fail(`${f.label} is not a date, so it can't be checked for being expired.`); return { field: f.key, not_expired: true }; }
    if (r.is === undefined || r.is === '') return { field: f.key, filled: true };
    const v = f.type === 'choice' ? f.options?.find(o => o.toLowerCase() === String(r.is).trim().toLowerCase()) : f.type === 'yesno' ? (/^(yes|true|y|1)$/i.test(String(r.is)) ? 'yes' : 'no') : String(r.is).trim().slice(0, 120);
    if (!v) throw fail(`${f.label} is one of: ${f.options?.join(', ')}.`); return { field: f.key, is: v };
  });
  return { label, when, once_for: raw?.once_for ? keyFor(String(raw.once_for), l).key : '', steps: out };
}
const labelOf = (fields: Field[], k: string) => fields.find(f => f.key === k)?.label ?? k;
const plain = (v: any, fields: Field[]): string => (v && typeof v === 'object' && 'what' in v && 'unit_cost' in v ? `${v.qty ?? 1} of "${v.what}" at ${v.unit_cost}${v.category === 'rental' ? ` a day from ${v.start_date} to ${v.end_date}` : ''}` : Array.isArray(v) ? v.map(x => plain(x, fields)).join('; ') : v && typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k.replace(/_/g, ' ')} ${plain(x, fields)}`).join(', ') : String(v)).replaceAll(NEW_JOB, 'the new job').replace(TAG, (_m, k) => `[${labelOf(fields, k)}]`);
/** What a button does, in words, for the card and the list's settings. */
export function describe(b: Pick<ListButton, 'when' | 'once_for' | 'steps'>, fields: Field[]) {
  const out = b.steps.map((s, i) => ({ label: `Step ${i + 1}`, to: s.do === 'set' ? [...Object.entries(s.fields).map(([k, v]) => `set ${labelOf(fields, k)} to ${plain(v, fields) || 'blank'}`), ...(b.steps.some(x => x.do === 'add_job') ? ['link this record to the new job'] : [])].join(', ') : `${STEPS[s.do]}: ${plain(s.fields, fields)}` }));
  if (b.when.length) out.push({ label: 'Only when', to: b.when.map(r => `${labelOf(fields, r.field)} ${r.not_expired ? 'has not expired' : r.filled ? 'is filled in' : `is ${r.is}`}`).join(', ') });
  out.push({ label: 'Can be used', to: b.once_for ? `once for each ${labelOf(fields, b.once_for)}` : 'once on each record' });
  return out;
}

/** For Ask: check a drafted button, try it on the newest record it applies to, and say what it does. Saves nothing. */
async function checkButton(c: any, listId: string, raw: any) {
  const { a, cat, fields } = await categoryFor(c, listId);
  if (!(await a.runs(cat))) throw fail('Only the person who made this list, people above them, or an owner can put a button on it.', 403);
  const b = readButton(raw, { name: cat.name, fields }), have = JSON.parse(cat.buttons || '[]') as ListButton[], old = have.find(x => x.label.toLowerCase() === b.label.toLowerCase());
  if (!old && have.length >= MAX_BUTTONS) throw fail(`A list has room for ${MAX_BUTTONS} buttons. Remove one first.`);
  const lines = describe(b, fields); if (old) lines.unshift({ label: 'Replaces', to: `the ${old.label} button there now` });
  const recs = (await a.t.db.prepare('SELECT * FROM custom_records WHERE category_id=? ORDER BY updated_at DESC LIMIT 50').bind(cat.id).all<any>()).results;
  const r = recs.find(x => !whyNot(b, fields, dataOf(fields, x, a.t), localToday(a.t.company.timezone)));
  if (r) { try { await planFor(c, { ...b, id: '', by: '' }, r, fields); } catch (e: any) { lines.push({ label: 'Heads up', to: `On ${r.title} it would stop: ${e.message}` }); } }
  return { button: b, lines, before: cat.buttons || '[]' };
}

// ---------------- pressing one ----------------
/** Why it can't be pressed on this record, or ''. */
export function whyNot(b: Pick<ListButton, 'when' | 'once_for'>, fields: Field[], data: V, today: string) {
  for (const r of b.when) {
    const v = data[r.field] ?? '', n = labelOf(fields, r.field);
    if (r.not_expired) { if (!v) return `${n} is blank, so it can't be checked.`; if (String(v) < today) return `${n}: ${v} has passed.`; }
    else if (r.filled ? v === '' : String(v).toLowerCase() !== String(r.is).toLowerCase()) return r.filled ? `${n} is blank.` : `${n} has to be ${r.is}.`;
  }
  return b.once_for && String(data[b.once_for] ?? '').trim() === '' ? `${labelOf(fields, b.once_for)} is blank.` : '';
}
const onceKey = (b: ListButton, r: any, data: V) => b.once_for ? `v:${String(data[b.once_for]).trim().toLowerCase()}` : `r:${r.id}`;
/** The step's words with the record's values in them. A blank value leaves that part out. */
const fill = (v: any, data: V, job: string): any => {
  if (Array.isArray(v)) return v.map(x => fill(x, data, job));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, data, job)]));
  if (typeof v !== 'string') return v;
  if (v === NEW_JOB) return job;
  const whole = /^\{([^{}]+)\}$/.exec(v); if (whole) return data[whole[1]] ?? '';
  return v.replaceAll(NEW_JOB, job).replace(TAG, (_m, k) => String(data[k] ?? '')).trim();
};
const isThere = async (t: Tenant, name: string) => !!(await t.db.prepare('SELECT 1 x FROM suppliers WHERE LOWER(name)=LOWER(?) AND active=1').bind(name.trim()).first());

/** One step as it would be saved now. `soon`: while planning, things an earlier step will have made. */
async function oneStep(c: any, s: Step, r: any, fields: Field[], job: string, soon?: Lists['soon']): Promise<Prepared | null> {
  const t = c.get('tenant') as Tenant, user = c.get('user') as User, data = dataOf(fields, r, c.get('tenant'));
  if (s.do === 'set') {
    const { may } = await recordFor(c, r.id); if (!may) throw fail('Only the person who added this record, the people who run the list, or an owner can change it.', 403);
    const v = readValues(fields, Object.fromEntries(Object.entries(s.fields).map(([k, x]) => [k, fill(x, data, job)])), true), say = (x: any) => x === undefined || x === null ? '' : String(x);
    return { kind: 'set', title: 'Change this record', lines: [...Object.entries(v).map(([k, x]) => ({ label: labelOf(fields, k), from: say(data[k]), to: say(x) || 'blank' })), ...(job && !r.linked_job_id ? [{ label: 'Job', to: job === NEW_JOB ? 'the new job' : job }] : [])], method: 'PATCH', path: `/api/ops/custom/records/${r.id}`, body: { data: v, ...(job && !r.linked_job_id ? { linked_job_id: job } : {}) }, tbl: '', row_id: '', before: {} };
  }
  const f = fill(s.fields, data, job);
  if (s.do === 'add_supplier' && await isThere(t, String(f.name ?? ''))) return null;
  if (!kindsFor(t, 'ask').some(([k]) => k === s.do)) throw fail(`This button has to ${STEPS[s.do]}, and your sign-in can't. Ask someone who can to press it.`, 403);
  return prepare(t, 'ask', user.id, { change: s.do, fields: f }, { ...listsOf(c), soon });
}
async function planFor(c: any, b: ListButton, r: any, fields: Field[]): Promise<Run[]> {
  const out: Run[] = [], soon = { suppliers: [] as string[], job: false }, data = dataOf(fields, r, c.get('tenant'));
  for (const s of b.steps) {
    const p = await oneStep(c, s, r, fields, soon.job ? NEW_JOB : '', soon);
    if (!p) { out.push({ do: s.do, from: s, title: `${String(fill(s.fields, data, '').name)} is already a supplier`, lines: [], state: 'had', tries: 0 }); continue; }
    if (s.do === 'add_job') soon.job = true; if (s.do === 'add_supplier') soon.suppliers.push(String(p.body.name).trim().toLowerCase());
    out.push({ do: s.do, from: s, title: p.title, lines: p.lines, state: '', tries: 0 });
  }
  return out;
}
const same = (a: Run, p: Prepared) => a.title === p.title && JSON.stringify(a.lines.filter(l => l.label !== 'Job')) === JSON.stringify(p.lines.filter(l => l.label !== 'Job'));
const sum = async (x: Run[]) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(x.map(s => [s.title, s.lines])))))].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
const shown = (x: Run[]) => x.map(s => ({ title: s.title, lines: s.lines, state: s.state === 'started' ? '' : s.state, why: s.why ?? '', number: s.saved?.number ?? '', opens: s.saved?.opens ?? '' }));

async function pressOf(c: any) {
  need(c, 'custom');
  const x = await recordFor(c, c.req.param('id')), b = (JSON.parse(x.cat.buttons || '[]') as ListButton[]).find(y => y.id === c.req.param('bid'));
  if (!b) throw fail('That button is not on this list any more.', 404);
  const data = dataOf(x.fields, x.r, x.a.t), t = x.a.t as Tenant;
  const run = await t.db.prepare('SELECT * FROM list_button_runs WHERE category_id=? AND button_id=? AND once_key=?').bind(x.cat.id, b.id, onceKey(b, x.r, data)).first<any>();
  const mine = await t.db.prepare('SELECT * FROM list_button_runs WHERE category_id=? AND button_id=? AND record_id=? ORDER BY created_at LIMIT 1').bind(x.cat.id, b.id, x.r.id).first<any>();
  return { ...x, t, b, data, run: mine ?? run };   // a record whose value was edited after the press still counts as pressed
}
async function stateOf(c: any, x: Awaited<ReturnType<typeof pressOf>>) {
  const { b, run, r, fields, data, t } = x, base = { id: b.id, label: b.label };
  if (run && run.record_id !== r.id) { const o = await t.db.prepare('SELECT title FROM custom_records WHERE id=?').bind(run.record_id).first<any>(); return { ...base, state: 'blocked', why: `Already used for ${data[b.once_for]}${o ? `, on ${o.title}` : ''}, by ${run.by_name}.` }; }
  if (run?.status === 'done') return { ...base, state: 'done', by: run.by_name, at: run.updated_at, steps: shown(JSON.parse(run.steps)) };
  if (run) return { ...base, state: 'part', by: run.by_name, at: run.updated_at, steps: shown(JSON.parse(run.steps)) };
  const why = whyNot(b, fields, data, localToday(t.company.timezone)); return { ...base, state: why ? 'blocked' : 'ready', why };
}

export const listButtons = new Hono<{ Bindings: Env; Variables: any }>();
listButtons.get('/record/:id', async c => {
  need(c, 'custom'); const { cat, r } = await recordFor(c, c.req.param('id')), out = [];
  for (const b of JSON.parse(cat.buttons || '[]') as ListButton[]) out.push(await stateOf(c, await pressOf({ get: (k: string) => c.get(k as never), env: c.env, req: { param: (k: string) => k === 'bid' ? b.id : r.id, header: (h: string) => c.req.header(h) } })));
  return c.json({ buttons: out });
});
/** Every step filled in from the record, for the person to read. Saves nothing. */
listButtons.post('/record/:id/:bid/plan', async c => {
  const x = await pressOf(c), s = await stateOf(c, x); if (s.state === 'blocked') throw fail((s as any).why, 409); if (s.state === 'done') throw fail(`${x.b.label} was already pressed by ${x.run.by_name}.`, 409);
  const steps = x.run ? JSON.parse(x.run.steps) as Run[] : await planFor(c, x.b, x.r, x.fields);
  return c.json({ label: x.b.label, steps: shown(steps), check: await sum(steps), part: !!x.run });
});

// Server to server from POST /api/ask/button: begin, then one step at a time.
const inside = (c: any) => isInternal(c.req.header(INTERNAL_HEADER));
const save = (t: Tenant, id: string, steps: Run[], status: string) => t.db.prepare('UPDATE list_button_runs SET steps=?, status=?, updated_at=? WHERE id=?').bind(JSON.stringify(steps), status, now(), id).run();
async function nextStep(c: any, run: any, x: { r: any; fields: Field[]; t: Tenant }) {
  const steps = JSON.parse(run.steps) as Run[], i = steps.findIndex(s => s.state === '' || s.state === 'started');
  if (i < 0) { await save(x.t, run.id, steps, 'done'); return { done: true, steps: shown(steps) }; }
  const s = steps[i];
  if (s.state === 'started') {   // the reply was lost: send the very same thing again, which the repeat protection answers once
    if (Date.now() - Date.parse(s.at ?? '') > KEY_MS) throw fail(`"${s.title}" may already have been saved. Look for it, then finish the rest by hand.`, 409);
  } else {
    const job = steps.find(y => y.do === 'add_job')?.saved?.number ?? '', p = await oneStep(c, s.from, x.r, x.fields, job);
    if (!p) { s.state = 'had'; run.steps = JSON.stringify(steps); await save(x.t, run.id, steps, 'running'); return nextStep(c, run, x); }
    if (!same(s, p)) throw fail('Something changed after this was shown. Look at it again before confirming.', 409);
    Object.assign(s, { state: 'started', at: now(), tries: s.tries + 1, method: p.method, path: p.path, body: p.body }); delete s.why;
  }
  await save(x.t, run.id, steps, 'running');
  return { run: run.id, i, key: `${run.id}-${i}-${s.tries}`, method: s.method, path: s.path, body: s.body };
}
/** A run that stopped with nothing saved is taken away, so the button is as it was. */
async function stop(t: Tenant, run: any, i: number, why: string, unsure = false) {
  const steps = JSON.parse((await t.db.prepare('SELECT steps FROM list_button_runs WHERE id=?').bind(run.id).first<any>())?.steps ?? run.steps) as Run[];
  if (i >= 0 && steps[i]?.state === 'started' && !unsure) steps[i].state = '';
  if (!steps.some(s => s.state === 'done' || s.state === 'started')) { await t.db.prepare('DELETE FROM list_button_runs WHERE id=?').bind(run.id).run(); return { stopped: true, why, part: false }; }
  if (i >= 0 && steps[i]) steps[i].why = why; await save(t, run.id, steps, 'part');
  return { stopped: true, why, part: true, steps: shown(steps) };
}
listButtons.post('/record/:id/:bid/begin', async c => {
  if (!inside(c)) return c.json({ error: 'Not found' }, 404);
  noGuest(c); const x = await pressOf(c), { t, b, r, data } = x, user = c.get('user') as User, { check } = await c.req.json<any>();
  if (t.viewing) throw fail('You are looking at this as someone else, so nothing can be changed.', 403);
  const s = await stateOf(c, x); if (s.state === 'blocked') throw fail((s as any).why, 409); if (s.state === 'done') throw fail(`${b.label} was already pressed by ${x.run.by_name}.`, 409);
  let run = x.run;
  if (run) {
    if (run.status === 'running' && Date.now() - Date.parse(run.updated_at) < STUCK_MS) throw fail(`${run.by_name} is pressing this right now. Look again in a moment.`, 409);
    const took = await t.db.prepare("UPDATE list_button_runs SET status='running', by_id=?, by_name=?, updated_at=? WHERE id=? AND updated_at=? AND status=?").bind(user.id, t.actor, now(), run.id, run.updated_at, run.status).run();
    if (!took.meta.changes) throw fail('Someone else just pressed this. Look again in a moment.', 409);
    // Another person can't repeat a lost save: the repeat protection is per sign-in.
    if (run.by_id !== user.id && (JSON.parse(run.steps) as Run[]).some(y => y.state === 'started')) { await t.db.prepare("UPDATE list_button_runs SET status='part', by_id=?, by_name=? WHERE id=?").bind(run.by_id, run.by_name, run.id).run(); throw fail(`${run.by_name} has to finish this one: a step may already have been saved under their sign-in.`, 409); }
  } else {
    const steps = await planFor(c, b, r, x.fields); if (await sum(steps) !== check) throw fail('Something changed after this was shown. Look at it again before confirming.', 409);
    run = { id: `lb-${crypto.randomUUID().slice(0, 12)}`, steps: JSON.stringify(steps) };
    const put = await t.db.prepare("INSERT INTO list_button_runs (id,category_id,button_id,record_id,once_key,label,status,steps,by_id,by_name,created_at,updated_at) VALUES (?,?,?,?,?,?,'running',?,?,?,?,?) ON CONFLICT (category_id, button_id, once_key) DO NOTHING")
      .bind(run.id, x.cat.id, b.id, r.id, onceKey(b, r, data), b.label, run.steps, user.id, t.actor, now(), now()).run();
    if (!put.meta.changes) throw fail('Someone else just pressed this. Look again in a moment.', 409);
  }
  try { return c.json({ ...await nextStep(c, run, x), company: t.company.id }); } catch (e: any) { return c.json(await stop(t, run, (JSON.parse(run.steps) as Run[]).findIndex(y => y.state === '' || y.state === 'started'), e.message, true)); }
});
listButtons.post('/record/:id/:bid/step', async c => {
  if (!inside(c)) return c.json({ error: 'Not found' }, 404);
  const x = await pressOf(c), { t } = x, user = c.get('user') as User, b = await c.req.json<any>();
  const run = await t.db.prepare("SELECT * FROM list_button_runs WHERE id=? AND by_id=? AND status='running'").bind(String(b.run ?? ''), user.id).first<any>(); if (!run) throw fail('That press is not running.', 404);
  const steps = JSON.parse(run.steps) as Run[], s = steps[Number(b.i)]; if (s?.state !== 'started') throw fail('That step is not running.', 409);
  if (!b.ok) return c.json(await stop(t, run, Number(b.i), String(b.why || 'It could not be saved.').slice(0, 400), b.unsure === true));
  Object.assign(s, { state: 'done', saved: { number: String(b.saved?.number ?? ''), opens: opensAt(s.do, b.saved ?? {}) } }); delete s.body;
  run.steps = JSON.stringify(steps); await save(t, run.id, steps, 'running');
  const fresh = await recordFor(c, x.r.id);
  try { return c.json(await nextStep(c, run, { ...x, r: fresh.r })); } catch (e: any) { return c.json(await stop(t, run, Number(b.i) + 1, e.message)); }
});

// ---------------- on the list ----------------
listButtons.post('/list/:id', async c => {
  need(c, 'custom.build'); noGuest(c);
  const body = await c.req.json<any>(), { a, cat, fields } = await categoryFor(c, c.req.param('id')), x = await checkButton(c, cat.id, body), have = JSON.parse(cat.buttons || '[]') as ListButton[];
  const old = have.find(b => b.label.toLowerCase() === x.button.label.toLowerCase()), b: ListButton = { ...x.button, id: old?.id ?? `b-${crypto.randomUUID().slice(0, 8)}`, by: a.t.actor };
  await keepVersion(a.t.db, 'custom_categories', cat.id, 'edit', a.t.actor);
  await a.t.db.prepare('UPDATE custom_categories SET buttons=?, updated_at=? WHERE id=?').bind(JSON.stringify(old ? have.map(y => y.id === old.id ? b : y) : [...have, b]), now(), cat.id).run();
  return c.json({ id: cat.id, number: b.label, slug: cat.slug, does: describe(b, fields) });
});
listButtons.get('/list/:id', async c => { need(c, 'custom'); const { cat, fields } = await categoryFor(c, c.req.param('id')); return c.json({ buttons: (JSON.parse(cat.buttons || '[]') as ListButton[]).map(b => ({ id: b.id, label: b.label, by: b.by, does: describe(b, fields) })) }); });
listButtons.delete('/list/:id/:bid', async c => {
  need(c, 'custom'); noGuest(c); const { a, cat } = await categoryFor(c, c.req.param('id'));
  if (!(await a.runs(cat))) throw fail('Only the person who made this list, people above them, or an owner can take a button off it.', 403);
  const have = JSON.parse(cat.buttons || '[]') as ListButton[]; if (!have.some(b => b.id === c.req.param('bid'))) throw fail('That button is not on this list any more.', 404);
  await keepVersion(a.t.db, 'custom_categories', cat.id, 'edit', a.t.actor);
  await a.t.db.prepare('UPDATE custom_categories SET buttons=?, updated_at=? WHERE id=?').bind(JSON.stringify(have.filter(b => b.id !== c.req.param('bid'))), now(), cat.id).run();
  return c.json({ ok: true });
});
