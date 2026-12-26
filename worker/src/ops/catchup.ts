// "Catch me up" (Mac app review finding 12f): what one person did, or what the whole company did, over a chosen
// period. The page is counted straight from the records (shifts, bookings, the job log, work orders, safety forms,
// photos, load checks), so every line is true without the AI. The AI rundown is optional, reads only those lines,
// and saves nothing. Owner, office and schedulers see the company and anyone; everyone else sees only themselves.
// Dollar figures show only to roles that see billing.
import { cash0 } from './currency';
import { numbersRead, strayAmounts } from './sums.ts';
import { Hono } from 'hono';
import type { Env, User } from '../env';
import { need, can, companyContext, type Tenant } from './tenant';
import { utcToLocal, localToUtc } from './safety';
import { localToday } from './sample';
import { logLine } from './joblog';
import { taxWords } from './tax';
import { companyTax } from './companytax';
import { claude, newMeter } from '../ai';

type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const catchup = new Hono<Ctx>();
const fail = (m: string, status = 400) => Object.assign(new Error(m), { status });
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
const parse = (s: string) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };
const money = (v: number) => cash0(v);
const hrs = (v: number) => `${Math.round(v * 10) / 10} h`;
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const FORM: Record<string, string> = { flha: 'Hazard assessment', tailgate: 'Safety meeting', near_miss: 'Near miss', incident: 'Incident' };

/** A load can be confirmed more than once (it changed, or it was short and then made right): the last one is what stands. */
const lastPerLoad = (rows: any[]) => [...new Map(rows.map(r => [r.booking_id ?? r.at, r])).values()];
type Line = { text: string; when?: string; to?: string; warn?: boolean };
type Section = { title: string; lines: Line[]; more?: number };
const cap = (lines: Line[], n = 40): Pick<Section, 'lines' | 'more'> => ({ lines: lines.slice(0, n), more: Math.max(0, lines.length - n) || undefined });

function range(t: Tenant, q: { from?: string; to?: string; days?: string }) {
  const today = localToday(t.company.timezone);
  let to = DAY.test(q.to ?? '') ? q.to! : today; if (to > today) to = today;
  const days = Math.max(1, Math.min(31, Math.round(Number(q.days) || 7)));
  let from = DAY.test(q.from ?? '') ? q.from! : addDays(to, -(days - 1)); if (from > to) from = to;
  if (addDays(from, 31) < to) from = addDays(to, -31);   // a month at most: past that the page is too long to be a catch-up
  return { from, to, a: localToUtc(from + 'T00:00', t.company.timezone), b: localToUtc(addDays(to, 1) + 'T00:00', t.company.timezone) };
}
const stamp = (t: Tenant, iso: string) => { const l = utcToLocal(iso, t.company.timezone); return `${l.slice(5, 10)} ${l.slice(11, 16)}`; };

async function forPerson(t: Tenant, pid: string, r: ReturnType<typeof range>) {
  const p = await t.db.prepare('SELECT id, name, position FROM people WHERE id=?').bind(pid).first<any>(); if (!p) throw fail('Person not found', 404);
  const [shifts, books, logs, forms, photos, checks] = await Promise.all([
    t.db.prepare('SELECT work_date, hours, status FROM timesheets WHERE person_id=? AND work_date BETWEEN ? AND ? ORDER BY work_date').bind(pid, r.from, r.to).all<any>().then(x => x.results).catch(() => []),
    t.db.prepare(`SELECT b.id, b.start_at, b.end_at, u.unit_no, j.id job_id, j.number, j.title, j.status, c.name customer, s.name site FROM crew cr JOIN bookings b ON b.id=cr.booking_id LEFT JOIN units u ON u.id=b.unit_id LEFT JOIN jobs j ON j.id=b.job_id LEFT JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=j.site_id WHERE cr.person_id=? AND b.start_at<? AND b.end_at>? ORDER BY b.start_at`).bind(pid, r.b, r.a).all<any>().then(x => x.results),
    t.db.prepare('SELECT l.id, l.kind, l.at, l.text, l.data, j.id job_id, j.number FROM job_log l LEFT JOIN jobs j ON j.id=l.job_id WHERE l.person_id=? AND l.at>=? AND l.at<? ORDER BY l.at').bind(pid, r.a, r.b).all<any>().then(x => x.results),
    t.db.prepare('SELECT id, number, kind, status, title, form_date FROM safety_forms WHERE person_id=? AND form_date BETWEEN ? AND ? ORDER BY form_date').bind(pid, r.from, r.to).all<any>().then(x => x.results).catch(() => []),
    t.db.prepare('SELECT j.id job_id, j.number, COUNT(*) n FROM job_photos ph LEFT JOIN jobs j ON j.id=ph.job_id WHERE ph.person_id=? AND ph.taken_at>=? AND ph.taken_at<? GROUP BY j.id, j.number').bind(pid, r.a, r.b).all<any>().then(x => x.results).catch(() => []),
    t.db.prepare(`SELECT lc.at, lc.booking_id, lc.kind, lc.result, lc.note, j.id job_id, j.number FROM load_checks lc LEFT JOIN jobs j ON j.id=lc.job_id WHERE lc.person_id=? AND lc.kind='confirm' AND lc.at>=? AND lc.at<? ORDER BY lc.at`).bind(pid, r.a, r.b).all<any>().then(x => x.results).catch(() => []),
  ]);
  const bookingIds = books.map((b: any) => b.id);
  const tickets = bookingIds.length ? (await t.db.prepare(`SELECT id, number, status, work_date, job_id FROM field_tickets WHERE status<>'void' AND booking_id IN (${bookingIds.map(() => '?').join(',')}) ORDER BY work_date`).bind(...bookingIds).all<any>()).results : [];
  const hours = shifts.reduce((s: number, x: any) => s + (Number(x.hours) || 0), 0);
  const jobs = new Map<string, any>(); for (const b of books) if (b.job_id && !jobs.has(b.job_id)) jobs.set(b.job_id, b);
  const sections: Section[] = [];
  sections.push({ title: 'Jobs', ...cap(books.map((b: any) => ({ when: stamp(t, b.start_at), to: b.job_id ? `/jobs/${b.job_id}` : undefined, text: b.job_id ? `${b.number} ${b.title} for ${b.customer ?? 'no customer'}${b.site ? ` at ${b.site}` : ''} · ${b.unit_no ?? 'no vehicle'} · ${b.status}` : `${b.unit_no ?? 'A vehicle'} booked with no job` }))) });
  sections.push({ title: 'Logged on the job', ...cap(logs.map((l: any) => { const x = logLine(l.kind, l.text, parse(l.data)); return { when: stamp(t, l.at), to: l.job_id ? `/jobs/${l.job_id}` : undefined, text: `${l.number ?? 'Job'}: ${x.title}${x.body ? `. ${x.body}` : ''}`.slice(0, 300) }; })) });
  sections.push({ title: 'Loads confirmed', ...cap(lastPerLoad(checks).map((c: any) => { const x = parse(c.result); return { when: stamp(t, c.at), to: c.job_id ? `/jobs/${c.job_id}` : undefined, warn: !!x.short?.length, text: `${c.number ?? 'Load'}: ${x.short?.length ? `left short${c.note ? ` (${c.note})` : ''}` : 'everything on the vehicle'}` }; })) });
  sections.push({ title: 'Work orders on their bookings', ...cap(tickets.map((k: any) => ({ when: k.work_date.slice(5), to: `/tickets/${k.id}`, warn: k.status === 'draft', text: `${k.number} · ${k.status}` }))) });
  sections.push({ title: 'Safety forms', ...cap(forms.map((f: any) => ({ when: f.form_date.slice(5), to: `/safety/${f.id}`, warn: f.kind === 'incident' || f.kind === 'near_miss', text: `${FORM[f.kind] ?? f.kind} ${f.number ?? ''}${f.title ? `: ${f.title}` : ''} · ${f.status}` }))) });
  sections.push({ title: 'Photos', ...cap(photos.map((x: any) => ({ to: x.job_id ? `/jobs/${x.job_id}` : undefined, text: `${plural(Number(x.n), 'photo')} on ${x.number ?? 'no job'}` }))) });
  sections.push({ title: 'Time', ...cap(shifts.map((s: any) => ({ when: s.work_date.slice(5), text: `${hrs(Number(s.hours) || 0)} · ${s.status}`, warn: s.status === 'draft' }))) });
  const head = [
    { label: 'Jobs', value: String(jobs.size) }, { label: 'Hours on timesheets', value: hrs(hours) }, { label: 'Days worked', value: String(shifts.filter((s: any) => Number(s.hours) > 0).length) },
    { label: 'Log entries', value: String(logs.length) }, { label: 'Safety forms', value: String(forms.length) },
  ];
  return { who: { id: p.id, name: p.name, position: p.position }, head, sections: sections.filter(s => s.lines.length) };
}

async function forCompany(t: Tenant, r: ReturnType<typeof range>) {
  const seeMoney = can(t.role, 'billing');
  const [books, newJobs, tickets, invSent, invPaid, forms, logs, checks, hours, pendingTime] = await Promise.all([
    t.db.prepare(`SELECT b.start_at, u.unit_no, j.id job_id, j.number, j.title, j.status, c.name customer FROM bookings b LEFT JOIN units u ON u.id=b.unit_id JOIN jobs j ON j.id=b.job_id LEFT JOIN customers c ON c.id=j.customer_id WHERE b.start_at<? AND b.end_at>? ORDER BY b.start_at`).bind(r.b, r.a).all<any>().then(x => x.results),
    t.db.prepare(`SELECT j.id, j.number, j.title, j.status, j.created_at, c.name customer FROM jobs j LEFT JOIN customers c ON c.id=j.customer_id WHERE j.created_at>=? AND j.created_at<? ORDER BY j.created_at`).bind(r.a, r.b).all<any>().then(x => x.results),
    t.db.prepare(`SELECT id, number, status, work_date, total FROM field_tickets WHERE status<>'void' AND work_date BETWEEN ? AND ? ORDER BY work_date`).bind(r.from, r.to).all<any>().then(x => x.results).catch(() => []),
    seeMoney ? t.db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(total),0) total FROM invoices WHERE issue_date BETWEEN ? AND ? AND status<>'void'`).bind(r.from, r.to).first<any>().catch(() => null) : null,
    seeMoney ? t.db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(total),0) total FROM invoices WHERE paid_at>=? AND paid_at<?`).bind(r.a, r.b).first<any>().catch(() => null) : null,
    t.db.prepare('SELECT id, number, kind, status, title, form_date, author FROM safety_forms WHERE form_date BETWEEN ? AND ? ORDER BY form_date').bind(r.from, r.to).all<any>().then(x => x.results).catch(() => []),
    t.db.prepare('SELECT l.id, l.kind, l.at, l.author, l.text, l.data, j.id job_id, j.number FROM job_log l LEFT JOIN jobs j ON j.id=l.job_id WHERE l.at>=? AND l.at<? ORDER BY l.at').bind(r.a, r.b).all<any>().then(x => x.results),
    t.db.prepare(`SELECT lc.at, lc.booking_id, lc.author, lc.result, lc.note, j.id job_id, j.number FROM load_checks lc LEFT JOIN jobs j ON j.id=lc.job_id WHERE lc.kind='confirm' AND lc.at>=? AND lc.at<? ORDER BY lc.at`).bind(r.a, r.b).all<any>().then(x => x.results).catch(() => []),
    t.db.prepare(`SELECT p.id, p.name, COALESCE(SUM(ts.hours),0) hours, COUNT(*) days FROM timesheets ts JOIN people p ON p.id=ts.person_id WHERE ts.work_date BETWEEN ? AND ? GROUP BY p.id, p.name ORDER BY hours DESC`).bind(r.from, r.to).all<any>().then(x => x.results).catch(() => []),
    t.db.prepare(`SELECT COUNT(*) n FROM timesheets WHERE status='submitted' AND work_date BETWEEN ? AND ?`).bind(r.from, r.to).first<any>().catch(() => null),
  ]);
  const jobs = new Map<string, any>(); for (const b of books) { const j = jobs.get(b.job_id) ?? { ...b, units: new Set<string>() }; if (b.unit_no) j.units.add(b.unit_no); jobs.set(b.job_id, j); }
  const byStatus = new Map<string, number>(); for (const j of jobs.values()) byStatus.set(j.status, (byStatus.get(j.status) ?? 0) + 1);
  const tkStatus = new Map<string, number>(); for (const k of tickets) tkStatus.set(k.status, (tkStatus.get(k.status) ?? 0) + 1);
  const tkTotal = tickets.reduce((s: number, k: any) => s + (Number(k.total) || 0), 0);
  const unsigned = tickets.filter((k: any) => k.status === 'draft' || k.status === 'submitted');
  const handoffs = logs.filter((l: any) => l.kind === 'handoff');
  const tallies = logs.filter((l: any) => { if (l.kind !== 'tally') return false; const x = parse(l.data); return Number.isFinite(Number(x.tally)) && Number.isFinite(Number(x.count)) && Number(x.tally) !== Number(x.count); });
  const short = lastPerLoad(checks).filter((c: any) => parse(c.result).short?.length);
  const serious = forms.filter((f: any) => (f.kind === 'incident' || f.kind === 'near_miss') && f.status !== 'closed' && f.status !== 'reviewed');
  const unreviewed = forms.filter((f: any) => f.status === 'submitted' || f.status === 'open' || f.status === 'investigating');

  const needs: Line[] = [
    ...serious.map((f: any) => ({ when: f.form_date.slice(5), to: `/safety/${f.id}`, warn: true, text: `${FORM[f.kind]} ${f.number ?? ''}${f.title ? `: ${f.title}` : ''} · ${f.status}` })),
    ...short.map((c: any) => ({ when: stamp(t, c.at), to: c.job_id ? `/jobs/${c.job_id}` : undefined, warn: true, text: `${c.number ?? 'A load'} left short${c.note ? `: ${c.note}` : ''} (${c.author})` })),
    ...tallies.map((l: any) => ({ when: stamp(t, l.at), to: l.job_id ? `/jobs/${l.job_id}` : undefined, warn: true, text: `${l.number ?? 'Job'}: ${logLine(l.kind, l.text, parse(l.data)).body || 'tally and joint count do not match'}`.slice(0, 260) })),
    ...(unsigned.length ? [{ to: '/tickets', warn: true, text: `${plural(unsigned.length, 'work order')} from this period not signed by the customer yet` }] : []),
    ...(Number(pendingTime?.n) ? [{ to: '/timesheets', warn: true, text: `${plural(Number(pendingTime.n), 'timesheet day')} waiting for approval` }] : []),
    ...(unreviewed.filter((f: any) => !serious.includes(f)).length ? [{ to: '/safety', warn: true, text: `${plural(unreviewed.filter((f: any) => !serious.includes(f)).length, 'safety form')} not reviewed yet` }] : []),
  ];
  const tax = await companyTax(t);
  const sections: Section[] = [
    { title: 'Needs a person', ...cap(needs, 30) },
    { title: 'For the next shift', ...cap(handoffs.map((l: any) => ({ when: stamp(t, l.at), to: l.job_id ? `/jobs/${l.job_id}` : undefined, text: `${l.number ?? 'Job'} (${l.author}): ${l.text}`.slice(0, 300) })), 20) },
    { title: 'Jobs worked', ...cap([...jobs.values()].map((j: any) => ({ when: stamp(t, j.start_at), to: `/jobs/${j.job_id}`, text: `${j.number} ${j.title} for ${j.customer ?? 'no customer'} · ${[...j.units].join(', ') || 'no vehicle'} · ${j.status}` })), 40) },
    { title: 'New jobs', ...cap(newJobs.map((j: any) => ({ when: stamp(t, j.created_at), to: `/jobs/${j.id}`, text: `${j.number} ${j.title} for ${j.customer ?? 'no customer'} · ${j.status}` })), 25) },
    { title: 'Work orders', lines: [...tkStatus].map(([s, n]) => ({ to: '/tickets', text: `${n} ${s}` })).concat(seeMoney && tickets.length ? [{ to: '/tickets', text: `${money(tkTotal)} ticketed${taxWords(tax, ', GST included')}` }] : []) },
    ...(seeMoney ? [{ title: 'Invoices', lines: [...(Number(invSent?.n) ? [{ to: '/invoices', text: `${plural(Number(invSent.n), 'invoice')} issued, ${money(Number(invSent.total))}` }] : []), ...(Number(invPaid?.n) ? [{ to: '/invoices', text: `${plural(Number(invPaid.n), 'invoice')} paid, ${money(Number(invPaid.total))}` }] : [])] }] : []),
    { title: 'Safety', lines: [...new Set(forms.map((f: any) => f.kind))].map(k => ({ to: '/safety', text: plural(forms.filter((f: any) => f.kind === k).length, (FORM[k as string] ?? String(k)).toLowerCase(), k === 'near_miss' ? 'near misses' : undefined) })) },
    { title: 'People', ...cap(hours.map((h: any) => ({ to: `/catch-up?person=${h.id}&from=${r.from}&to=${r.to}`, text: `${h.name}: ${hrs(Number(h.hours))} over ${plural(Number(h.days), 'day')}` })), 40) },
  ];
  const head = [
    { label: 'Jobs worked', value: String(jobs.size) }, { label: 'New jobs', value: String(newJobs.length) }, { label: 'Work orders', value: String(tickets.length) },
    ...(seeMoney ? [{ label: 'Ticketed', value: money(tkTotal) }] : []),
    { label: 'Log entries', value: String(logs.length) }, { label: 'Hours on timesheets', value: hrs(hours.reduce((s: number, h: any) => s + Number(h.hours), 0)) },
  ];
  return { who: null, head, sections: sections.filter(s => s.lines.length), statuses: Object.fromEntries(byStatus) };
}

async function build(t: Tenant, q: Record<string, string>) {
  const wide = can(t.role, 'home'); const r = range(t, q);
  let person = (q.person ?? '').trim();
  if (!wide) { if (!t.personId) throw fail('Your sign-in is not linked to a person yet, so there is nothing to catch up on. Ask the office to link it.', 403); if (person && person !== t.personId) throw fail('You can only catch up on your own work.', 403); person = t.personId; }
  const body = person ? await forPerson(t, person, r) : await forCompany(t, r);
  const people = wide ? (await t.db.prepare(`SELECT id, name FROM people WHERE status='active' ORDER BY name`).all<any>()).results : [];
  return { from: r.from, to: r.to, company: t.company.name, wide, people, ...body };
}

catchup.get('/', async c => c.json(await build(need(c, 'ops.read'), c.req.query())));

// The AI reads the lines above and nothing else, and says where things stand. Nothing is saved or sent.
catchup.post('/rundown', async c => {
  const t = need(c, 'ops.read'); if (t.viewing) throw fail('Previewing another role: switch back to ask the AI.', 403);
  const b = await c.req.json<any>().catch(() => ({})); const d = await build(t, { person: b.person ?? '', from: b.from ?? '', to: b.to ?? '', days: String(b.days ?? '') });
  if (!d.sections.length) throw fail('Nothing is recorded for this period, so there is nothing to sum up.');
  const facts = [`Totals: ${d.head.map(h => `${h.label} ${h.value}`).join(', ')}`, ...d.sections.map(s => `${s.title}:\n${s.lines.slice(0, 30).map(l => `- ${l.when ? l.when + ' ' : ''}${l.text}`).join('\n')}${s.more ? `\n- and ${s.more} more` : ''}`)].join('\n\n');
  const meter = newMeter();
  const r = await claude(c.env, meter, 'sr-haiku', {
    max_tokens: 700,
    system: `You catch someone up at ${companyContext(t.company.name, t.settings)}\nPlain everyday words, no emoji. Use only the facts given: never add a number, name, cause or opinion that is not in them. 3 to 6 short lines: what got done, then anything that needs a person. If something is not in the facts, leave it out. Never guess whether someone is a man or a woman: use the person's name, or "they".`,
    tools: [{ name: 'rundown', description: 'The catch-up', input_schema: { type: 'object', properties: { lines: { type: 'array', items: { type: 'string' } } }, required: ['lines'] } }],
    tool_choice: { type: 'tool', name: 'rundown' },
    messages: [{ role: 'user', content: `${d.who ? `What ${d.who.name} did` : `What ${t.company.name} did`} from ${d.from} to ${d.to}.\n\n${facts}` }],
  });
  const x = r.content.find((p: any) => p.type === 'tool_use')?.input;
  const read = numbersRead(facts);
  const lines = (Array.isArray(x?.lines) ? x.lines : []).map((l: any) => String(l).trim().slice(0, 500)).filter((l: string) => l && !strayAmounts(l, read).length).slice(0, 8);
  if (!lines.length) throw fail('The rundown came back empty. Try again.');
  return c.json({ lines, cost: Math.round(meter.usd * 10000) / 10000 });
});
