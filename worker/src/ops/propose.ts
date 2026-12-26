// Propose-and-confirm scheduling (2026-12-15). Ask proposes a booking (unit, staff, day and time) for a job; a person
// books it with one press, and POST /bookings checks every rule again before it saves. This route only reads: it ranks
// with Suggest (the same deterministic ranking the board uses) and runs checkBooking, so what the AI proposes is what
// the rules allow, with every reason taken from a record. Nothing is booked here.
import type { Env } from '../env';
import type { Tenant } from './tenant';
import { suggest } from './suggest';
import { checkBooking, hoursBetween } from './rules';

export interface Proposal {
  job_id: string; number: string; customer: string; title: string; site: string;
  unit_id: string; unit_no: string; unit_type: string; start_at: string; end_at: string;
  crew: { person_id: string; name: string; role: string }[];
  reasons: string[]; blocks: string[]; warns: string[];
}
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** q: job (id or number), unit (id or unit number), staff ("name or id[:role]" comma list), start/end (YYYY-MM-DDTHH:MM) or date (YYYY-MM-DD, keeps the job's start time and hours). */
export async function propose(env: Env, t: Tenant, q: Record<string, string | undefined>) {
  const db = t.db, key = String(q.job ?? '').trim();
  if (!key) throw fail('Say which job (its number, e.g. J-24210).');
  const job = await db.prepare(`SELECT j.*, c.name customer, s.name site_name FROM jobs j JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=j.site_id WHERE j.id=? OR UPPER(j.number)=UPPER(?)`).bind(key, key).first<any>();
  if (!job) throw fail(`No job ${key}.`, 404);
  if (['cancelled', 'invoiced'].includes(job.status)) throw fail(`${job.number} is ${job.status}: nothing to book.`);
  // The window: the job's own, a day moved, or an exact start and end.
  let start_at = `${job.req_date}T${job.req_start}`, hours = Number(job.hours) || 10;
  if (q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date)) start_at = `${q.date}T${job.req_start}`;
  if (q.start && ISO.test(q.start)) start_at = q.start;
  let end_at = q.end && ISO.test(q.end) ? q.end : new Date(Date.parse(start_at + ':00Z') + hours * 3600_000).toISOString().slice(0, 16);
  if (end_at <= start_at) throw fail('The end is before the start.');
  hours = hoursBetween(start_at, end_at);
  const moved = start_at !== `${job.req_date}T${job.req_start}` || hours !== Number(job.hours);
  const base = { job_id: job.id as string, number: job.number as string, customer: job.customer as string, title: job.title as string, site: (job.site_name ?? '') as string };

  // Who the person named, if anyone: by id, else the one active person whose name matches.
  const named: { person_id: string; name: string; role: string }[] = [];
  for (const raw of String(q.crew ?? '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 4)) {
    const [who, r] = raw.split(':').map(x => x.trim()); const role = ['operator', 'swamper', 'supervisor'].includes(r ?? '') ? r : r === 'helper' ? 'swamper' : named.length ? 'swamper' : 'operator';
    const hits = (await db.prepare(`SELECT id, name FROM people WHERE status='active' AND (id=? OR LOWER(name) LIKE ?) LIMIT 3`).bind(who, `%${who.toLowerCase()}%`).all<any>()).results ?? [];
    if (hits.length !== 1) throw fail(hits.length ? `${who} matches ${hits.map(h => h.name).join(', ')}: say which.` : `No active person called ${who}.`, hits.length ? 400 : 404);
    named.push({ person_id: hits[0].id, name: hits[0].name, role });
  }
  let unit: any = null;
  if (q.unit) {
    unit = await db.prepare(`SELECT u.id, u.unit_no, u.type, COALESCE(ut.label, u.type) label FROM units u LEFT JOIN unit_types ut ON ut.code=u.type WHERE u.id=? OR UPPER(u.unit_no)=UPPER(?)`).bind(q.unit, q.unit).first<any>();
    if (!unit) throw fail(`No unit ${q.unit}.`, 404);
  }

  // The ranking the board's Suggest uses, for this window.
  const s = await suggest(env, t, job.id, undefined, moved ? { start_at, end_at } : undefined);
  const out: Proposal[] = [], none: string[] = [];
  const check = async (p: Omit<Proposal, 'blocks' | 'warns'>): Promise<Proposal> => {
    const cs = await checkBooking(db, t.settings, { unit_id: p.unit_id, job_id: p.job_id, start_at: p.start_at, end_at: p.end_at, crew: p.crew.map(x => ({ person_id: x.person_id, role: x.role })) });
    return { ...p, blocks: cs.filter(x => x.level === 'block').map(x => x.msg), warns: cs.filter(x => x.level === 'warn').map(x => x.msg) };
  };
  if (unit || named.length) {
    // The person named the vehicle or the team: propose exactly that, staff filled in from Suggest where not named.
    const opt = s.slots.flatMap(x => x.options).find(o => !unit || o.unit.id === unit.id);
    const u = unit ?? (opt ? { id: opt.unit.id, unit_no: opt.unit.unit_no, label: s.slots.find(x => x.options.includes(opt))?.label ?? opt.unit.type } : null);
    if (!u && s.filled) throw fail(`${job.number} already has every vehicle it asked for. Name the unit to add.`, 409);
    if (!u) throw fail(`No ${s.slots[0]?.label?.toLowerCase() ?? 'unit'} is free for ${job.number} then; name one, or try another time.`, 409);
    const crew = named.length ? named : (opt && opt.unit.id === u.id ? opt.crew : []);
    out.push(await check({ ...base, unit_id: u.id, unit_no: u.unit_no, unit_type: u.label, start_at, end_at, crew, reasons: opt && opt.unit.id === u.id && !named.length ? opt.reasons : [] }));
  } else {
    for (const slot of s.slots) {
      const o = slot.options.find(x => !x.conflicts.some(c => c.level === 'block')) ?? slot.options[0];
      if (!o) { none.push(slot.none ?? `No ${slot.label.toLowerCase()} is free.`); continue; }
      out.push(await check({ ...base, unit_id: o.unit.id, unit_no: o.unit.unit_no, unit_type: slot.label, start_at: o.start_at, end_at: o.end_at, crew: o.crew, reasons: o.reasons }));
    }
  }
  return { job: { ...base, start_at, end_at, status: job.status }, proposals: out.slice(0, 4), filled: s.filled && !unit && !named.length, none };
}
