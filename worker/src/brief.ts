// The morning brief: one personal report per person, built from their company's own records. Every number is read from the database. No AI writes the facts, so nothing in it can be made up.
// The email is the short version; "Open the full brief" goes to /brief in the app, which rebuilds it live.
import { lockedCompanies } from './ops/billing';
import { Hono } from 'hono';
import type { Env, User } from './env';
import { tenantMiddleware, can, DEFAULT_SETTINGS, type Tenant, type Role, type CompanySettings } from './ops/tenant';
import { companyDb } from './db/companies';
import { homeNumbers } from './ops/home';
import { localToday } from './ops/sample';
import { addDays } from './ops/rules';
import { callsToReturn } from './ops/calls';
import { sendEmail, esc } from './email';
import { isGuest, ipOf } from './guest';
import { hasRoom, once } from './limits';
import { localTime, ZONE_DEFAULT } from './zones';
import { isOilfield } from './ops/words';
import { drilling, loadMarket, type Market } from './energy/brief';
import { pushToUser } from './push';
import { PRODUCT } from './brand.ts';

// ---------- shape ----------
export type Tone = 'urgent' | 'warn' | 'good' | 'info';
export interface BriefItem { title: string; detail?: string; meta?: string; href?: string; ext?: string; tone?: Tone; tag?: string }
export interface BriefSection { id: string; title: string; lead: string; items: BriefItem[]; total: number; more?: { label: string; href: string } }
export interface BriefStat { label: string; value: string; sub?: string; href: string; tone?: Tone }
export interface Area { name: string; licences: number; spuds: number; operators: string[]; rigs: string[]; lat: number | null; lon: number | null; km: number | null; yard: string | null; customers: string[] }
export interface Brief {
  day: string; dayLabel: string; weekday: string; zone: string; company: string; companyId: string; role: Role; roleLabel: string;
  firstName: string; greeting: string; summary: string; stats: BriefStat[]; sections: BriefSection[]; areas: Area[];
  market: { from: string; to: string; licences: number; spuds: number; fileDate: string } | null;
  generatedAt: string; base: string; empty: boolean;
}

const ROLE_LABEL: Record<string, string> = { owner: 'Owner', dispatcher: 'Scheduling', office: 'Office', sales: 'Sales', field: 'Staff', supervisor: 'Supervisor', customer: 'Customer' };
/** People who get the brief. Staff get tomorrow's sheet in the evening instead; customers get nothing. */
export const BRIEF_ROLES: Role[] = ['owner', 'dispatcher', 'office', 'sales'];

// ---------- helpers ----------
const money = (n: number) => '$' + Math.round(n).toLocaleString('en-CA');
export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const dayName = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { weekday: 'long', timeZone: 'UTC' });
export const dayShort = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const dayLong = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const time = (hhmm?: string) => { if (!hhmm) return ''; const [h, m] = hhmm.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'a.m.' : 'p.m.'}`; };
export const mapsLink = (lat: number | null, lon: number | null) => lat != null && lon != null ? `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(5)},${lon.toFixed(5)}` : undefined;

/** Where links in this company's brief go: the demo company lives at demo.serviceroad.ca. */
export function baseFor(env: Env, settings: Partial<CompanySettings>) {
  return settings.presentation && /^https:\/\/(solutions|app)\./.test(env.APP_URL) ? 'https://demo.serviceroad.ca' : env.APP_URL.replace(/\/$/, '');
}

// ---------- the brief ----------
interface Who { id: string; name: string; email: string }
export async function buildBrief(env: Env, t: Tenant, who: Who, market?: Market | null): Promise<Brief> {
  const today = localToday(t.company.timezone);
  const base = baseFor(env, t.settings);
  const first = (who.name || '').trim().split(/\s+/)[0] || '';
  const role = t.role;
  const sections: BriefSection[] = [];
  const stats: BriefStat[] = [];
  const opsRole = can(role, 'home');
  const marketOk = !t.settings.teamLock && isOilfield(t.settings) && ['owner', 'sales', 'office', 'dispatcher'].includes(role);

  const n = opsRole || can(role, 'quotes') ? await homeNumbers(t).catch(e => { console.error('brief numbers', e); return null; }) : null;
  const calls = can(role, 'sms') ? await callsToReturn(env, t, false).catch(() => []) : [];

  // Upcoming jobs, next 7 days, with site and address.
  const upcoming = opsRole || role === 'sales' ? (await t.db.prepare(
    `SELECT j.id, j.number, j.title, j.req_date, j.req_start, j.status, j.priority, c.name customer, s.name site, s.lsd
       FROM jobs j JOIN customers c ON c.id=j.customer_id LEFT JOIN sites s ON s.id=j.site_id
      WHERE j.req_date>? AND j.req_date<=? AND j.status NOT IN ('cancelled','complete','ticketed','invoiced')
      ORDER BY j.req_date, j.req_start`).bind(today, addDays(today, 7)).all<any>().catch(() => ({ results: [] as any[] }))).results : [];

  // ---- Today ----
  if (n) {
    const t0 = n.trucks;
    stats.push({ label: 'Jobs today', value: String(n.jobs.today), sub: `${n.jobs.thisWeek} this week`, href: `${base}/board` });
    // Only a company with vehicles on file hears about them.
    if (t0.total) stats.push(
      { label: 'Vehicles working', value: `${t0.busy}/${t0.total}`, sub: `${t0.idle.length} idle`, href: `${base}/fleet` },
      { label: 'Vehicles down', value: String(t0.down.length), sub: t0.down.length ? t0.down.slice(0, 2).map((u: any) => u.unit_no).join(', ') : 'all running', href: `${base}/fleet`, tone: t0.down.length ? 'urgent' : 'good' },
    );
    if (can(role, 'sms')) stats.push({ label: 'Calls to return', value: String(calls.length), sub: calls.length ? 'missed or voicemail' : 'none waiting', href: `${base}/calls`, tone: calls.length ? 'warn' : 'good' });
    else if (n.sales) stats.push({ label: 'Open pipeline', value: money(n.sales.openValue), sub: plural(n.sales.open, 'deal'), href: `${base}/sales/pipeline` });

    // ---- Needs a decision ----
    const act: BriefItem[] = [];
    for (const u of t0.down) for (const x of u.needs ?? []) act.push({ tone: 'urgent', tag: 'Vehicle down', title: `${u.unit_no} is down with ${x.number} booked ${x.date === today ? 'today' : dayShort(x.date)}`, detail: `${u.why}. Pick a replacement vehicle on the board.`, href: `${base}/board` });
    for (const j of n.atRisk) act.push({ tone: j.priority === 'urgent' ? 'urgent' : 'warn', tag: j.open === 1 ? 'Needs a unit' : `Needs ${j.open} units`, title: `${j.number} · ${j.customer}`, detail: `${j.title}, ${j.req_date === today ? 'today' : 'tomorrow'}${j.req_start ? ` at ${time(j.req_start)}` : ''}${j.requested_by_customer_online ? '. Requested online by the customer.' : ''}`.replace(/([^.])$/, '$1.'), href: `${base}/jobs/${encodeURIComponent(j.id)}` });
    for (const c of calls.slice(0, 6)) act.push({ tone: 'warn', tag: c.status === 'voicemail' ? 'Voicemail' : 'Missed call', title: c.who || 'Caller', detail: c.summary || (c.status === 'voicemail' ? `Voicemail left, transcript in ${PRODUCT}.` : 'No message left.'), meta: new Date(c.at).toLocaleString('en-CA', { timeZone: t.company.timezone, weekday: 'short', hour: 'numeric', minute: '2-digit' }), href: `${base}/calls` });
    if (n.rentals) {
      for (const r of n.rentals.requests) act.push({ tone: 'warn', tag: 'Rental request', title: `${r.item} for ${r.who}`, detail: `${dayShort(r.from)} to ${dayShort(r.to)}. Confirm or decline.`, href: `${base}/rentals` });
      for (const r of n.rentals.overdue) act.push({ tone: 'urgent', tag: 'Rental overdue', title: `${r.item} with ${r.who}`, detail: `Was due back ${dayShort(r.to)} (${r.number}).`, href: `${base}/rentals` });
    }
    if (n.quotes) for (const q of n.quotes.acceptedNotBooked) act.push({ tone: 'good', tag: 'Quote accepted', title: `${q.number} · ${q.customer}`, detail: `${q.title}, ${money(q.total)}. Accepted and not booked yet.`, href: `${base}/quotes/${encodeURIComponent(q.id)}` });
    for (const m of n.inbox.urgent) act.push({ tone: 'urgent', tag: 'Urgent email', title: m.subject, detail: [m.from, m.action].filter(Boolean).join(' · '), href: `${base}/inbox` });
    for (const c of n.compliance.expired) act.push({ tone: 'urgent', tag: 'Certificate expired', title: `${c.person}: ${c.name}`, detail: `Expired ${dayShort(c.date)}. Keep them off jobs that need it.`, href: `${base}/people/${encodeURIComponent(c.person_id)}` });
    for (const r of n.reportsAwaiting ?? []) act.push({ tone: 'info', tag: 'Report to approve', title: r.title, detail: r.customer ? `For ${r.customer}` : undefined, href: `${base}/r/${encodeURIComponent(r.id)}` });
    sections.push({ id: 'decide', title: 'Needs a decision', lead: act.length ? `${plural(act.length, 'thing')} for a person to decide. Nothing here has been done for you.` : 'Nothing is waiting on a decision this morning.', items: act, total: act.length, more: act.length ? { label: 'Open the board', href: `${base}/board` } : undefined });
  }

  // ---- On the horizon ----
  if (n || upcoming.length) {
    const items: BriefItem[] = upcoming.map(j => ({
      tone: j.priority === 'urgent' ? 'urgent' : j.status === 'requested' ? 'warn' : 'info',
      tag: j.status === 'requested' ? 'Not scheduled' : undefined,
      title: `${dayShort(j.req_date)}${j.req_start ? ` · ${time(j.req_start)}` : ''} · ${j.customer}`,
      detail: [j.title, j.site, j.lsd].filter(Boolean).join(' · '),
      meta: j.number, href: `${base}/jobs/${encodeURIComponent(j.id)}`,
    }));
    if (n?.rentals) for (const r of [...n.rentals.dueToday, ...n.rentals.dueThisWeek]) items.push({ tone: 'info', tag: 'Rental due back', title: `${dayShort(r.to)} · ${r.item}`, detail: `With ${r.who} (${r.number})`, href: `${base}/rentals` });
    if (n?.quotes) for (const q of n.quotes.expiringSoon) items.push({ tone: 'warn', tag: 'Quote expires', title: `${dayShort(q.valid_until)} · ${q.customer}`, detail: `${q.number} is still waiting on an answer.`, href: `${base}/quotes/${encodeURIComponent(q.id)}` });
    const booked = n?.revenue.next7 ? ` About ${money(n.revenue.next7)} of work is booked over the next 7 days.` : '';
    const util = n?.trucks.total ? ` Vehicles are ${n.utilization.next7}% booked.` : '';
    sections.push({ id: 'horizon', title: 'On the horizon', lead: `${plural(upcoming.length, 'job')} requested for the next 7 days.${booked}${util}`.trim(), items, total: items.length, more: { label: 'Open jobs', href: `${base}/jobs` } });
  }

  // ---- Who is drilling near you: only for an oilfield company (energy/brief.ts) ----
  let areas: Area[] = [];
  let marketInfo: Brief['market'] = null;
  const drill = marketOk ? await drilling(env, t, base, market) : null;
  if (drill) { areas = drill.areas; marketInfo = drill.market; sections.push(drill.section); }

  // ---- Sales (sales role) ----
  if (n?.sales && (role === 'sales' || role === 'owner') && (n.sales.open || n.sales.wonMonth)) {
    const items: BriefItem[] = [];
    if (n.sales.overdue) items.push({ tone: 'warn', tag: 'Follow-ups late', title: `${plural(n.sales.overdue, 'deal')} past the next-step date`, href: `${base}/sales/pipeline` });
    if (n.quotes?.waiting) items.push({ tone: 'info', tag: 'Quotes out', title: `${plural(n.quotes.waiting, 'quote')} waiting on an answer, ${money(Number(n.quotes.waitingValue) || 0)}`, href: `${base}/quotes` });
    items.push({ tone: 'good', tag: 'Won this month', title: money(n.sales.wonMonth), href: `${base}/sales/pipeline` });
    sections.push({ id: 'sales', title: 'Pipeline', lead: `${plural(n.sales.open, 'open deal')} worth ${money(n.sales.openValue)}.`, items, total: items.length, more: { label: 'Open the pipeline', href: `${base}/sales/pipeline` } });
  }

  // ---- Coming due ----
  if (n && opsRole) {
    const items: BriefItem[] = [
      ...n.compliance.expiring.map((c: any) => ({ tone: 'warn' as Tone, tag: 'Certificate expiring', title: `${c.person}: ${c.name}`, detail: `Expires ${dayShort(c.date)}`, href: `${base}/people/${encodeURIComponent(c.person_id)}` })),
      ...n.compliance.cvip.map((u: any) => ({ tone: (u.expired ? 'urgent' : 'warn') as Tone, tag: u.expired ? 'Inspection expired' : 'Inspection due', title: u.unit_no, detail: `${u.expired ? 'Expired' : 'Due'} ${dayShort(u.date)}`, href: `${base}/fleet/${encodeURIComponent(u.id)}` })),
      ...n.compliance.service.map((u: any) => ({ tone: (u.now ? 'urgent' : 'warn') as Tone, tag: 'Service', title: u.unit_no, detail: u.why, href: `${base}/fleet/${encodeURIComponent(u.id)}` })),
    ];
    if (items.length) sections.push({ id: 'due', title: 'Coming due', lead: n.trucks.total ? 'Certificates, inspections and service in the next 30 days.' : 'Certificates in the next 30 days.', items, total: items.length, more: n.trucks.total ? { label: 'Open the fleet', href: `${base}/fleet` } : { label: 'Open people', href: `${base}/people` } });
  }

  // ---- one-paragraph summary, built from the same numbers ----
  const parts: string[] = [];
  if (n) {
    parts.push(`${plural(n.jobs.today, 'job')} on the board today${n.trucks.total ? ` with ${n.trucks.busy} of ${n.trucks.total} vehicles working` : ''}.`);
    const issues = [n.trucks.down.length && plural(n.trucks.down.length, 'vehicle') + ' down', n.atRisk.length && plural(n.atRisk.length, 'job') + (n.trucks.total ? ' short a unit' : ' short of people'), calls.length && plural(calls.length, 'call') + ' to return'].filter(Boolean) as string[];
    if (issues.length) parts.push(`${issues.join(', ').replace(/, ([^,]*)$/, ' and $1')}.`.replace(/^./, c => c.toUpperCase()));
  }
  if (marketInfo) {
    const top = areas.find(a => a.km != null && a.km <= 250) ?? areas[0];
    parts.push(`${marketInfo.licences + marketInfo.spuds} new licences and spuds in the latest AER files${top ? `, busiest around ${top.name}` : ''}.`);
  }
  const empty = !sections.some(s => s.items.length) && !stats.length;
  return {
    day: today, dayLabel: dayLong(today), weekday: dayName(today), zone: t.company.timezone || ZONE_DEFAULT, company: t.company.name, companyId: t.company.id, role, roleLabel: ROLE_LABEL[role] ?? role,
    firstName: first, greeting: `Good morning${first ? `, ${first}` : ''}.`,
    summary: parts.join(' ') || 'A quiet start. Nothing new needs you this morning.',
    stats, sections, areas: areas.slice(0, 8), market: marketInfo, generatedAt: new Date().toISOString(), base, empty,
  };
}

// ---------- email ----------
const C = { canvas: '#F1F3F8', card: '#FFFFFF', ink: '#0C1238', mute: '#4C5479', line: '#DDE2F0', accent: '#1B2FC4', night: '#1B2FC4', nightText: '#FFFFFF', nightMute: '#D3D9FB' };
const TONE: Record<Tone, string> = { urgent: '#D93829', warn: '#D97706', good: '#10B981', info: '#3B82F6' };
const FONT = `-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Helvetica,Arial,sans-serif`;
const EMAIL_LIMIT = 4;

export function briefSubject(b: Brief) {
  const bits: string[] = [];
  const st = (l: string) => b.stats.find(s => s.label === l)?.value;
  if (st('Jobs today')) bits.push(`${st('Jobs today')} jobs today`);
  const down = Number(st('Vehicles down') ?? 0); if (down) bits.push(`${down} vehicle${down === 1 ? '' : 's'} down`);
  const decide = b.sections.find(s => s.id === 'decide')?.total ?? 0; if (decide) bits.push(`${decide} to decide`);
  if (!bits.length && b.market) bits.push(`${b.market.licences + b.market.spuds} new wells`);
  return `${b.firstName ? b.firstName + ', your' : 'Your'} ${b.weekday} brief${bits.length ? ': ' + bits.join(', ') : ''}`;
}

function itemRow(it: BriefItem) {
  const color = TONE[it.tone ?? 'info'];
  const title = it.href ? `<a href="${esc(it.href)}" style="color:${C.ink};text-decoration:none;font-weight:600">${esc(it.title)}</a>` : `<span style="font-weight:600">${esc(it.title)}</span>`;
  const tag = it.tag ? `<span style="display:inline-block;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:${color};font-weight:600;margin-bottom:3px">${esc(it.tag)}</span><br>` : '';
  const meta = [it.meta, it.ext ? `<a href="${esc(it.ext)}" style="color:${C.accent};text-decoration:none">Map</a>` : ''].filter(Boolean);
  return `<tr><td style="padding:0 0 14px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td width="3" style="background:${color};border-radius:2px;font-size:0;line-height:0">&nbsp;</td>
<td style="padding:2px 0 2px 12px;font-size:15px;line-height:1.45;color:${C.ink}">${tag}${title}
${it.detail ? `<div style="font-size:14px;color:${C.mute};margin-top:2px">${esc(it.detail)}</div>` : ''}
${meta.length ? `<div style="font-size:13px;color:${C.mute};margin-top:2px">${meta.map((m, i) => i === 0 && it.meta ? esc(m) : m).join(' &nbsp;·&nbsp; ')}</div>` : ''}
</td></tr></table></td></tr>`;
}

function statCell(s: BriefStat) {
  const color = s.tone ? TONE[s.tone] : C.ink;
  return `<td width="50%" valign="top" style="padding:6px">
<a href="${esc(s.href)}" style="display:block;text-decoration:none;background:${C.card};border:1px solid ${C.line};border-radius:10px;padding:14px 14px 12px">
<div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:${C.mute}">${esc(s.label)}</div>
<div style="font-size:28px;line-height:1.15;font-weight:700;color:${color};margin-top:4px;font-variant-numeric:tabular-nums">${esc(s.value)}</div>
${s.sub ? `<div style="font-size:13px;color:${C.mute};margin-top:2px">${esc(s.sub)}</div>` : ''}</a></td>`;
}

function areaRow(a: Area, base: string) {
  const counts = [a.licences && plural(a.licences, 'licence'), a.spuds && plural(a.spuds, 'spud')].filter(Boolean).join(', ');
  const where = a.km != null ? `${a.km} km from ${a.yard}` : '';
  const map = mapsLink(a.lat, a.lon);
  return `<tr><td style="padding:10px 0;border-top:1px solid ${C.line}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td style="font-size:15px;line-height:1.4;color:${C.ink}"><b>${esc(a.name)}</b> <span style="color:${C.mute}">· ${esc(counts)}</span>
<div style="font-size:13px;color:${C.mute};margin-top:2px">${esc([where, a.operators.slice(0, 3).join(', ')].filter(Boolean).join(' · '))}${a.customers.length ? ` · <span style="color:${TONE.good};font-weight:600">${esc(a.customers.join(', '))}</span>` : ''}</div></td>
<td align="right" valign="middle" style="white-space:nowrap;padding-left:10px;font-size:13px">${map ? `<a href="${esc(map)}" style="color:${C.accent};text-decoration:none;font-weight:600">Map</a>` : ''}</td>
</tr></table></td></tr>`;
}

export function briefEmail(b: Brief) {
  const full = `${b.base}/brief`;
  const pre = b.summary.slice(0, 140);
  const stats = b.stats.length ? `<tr><td style="padding:0 18px 8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${b.stats.reduce((rows: BriefStat[][], s, i) => { if (i % 2 === 0) rows.push([s]); else rows[rows.length - 1].push(s); return rows; }, []).map(r => `<tr>${r.map(statCell).join('')}${r.length === 1 ? '<td width="50%"></td>' : ''}</tr>`).join('')}
</table></td></tr>` : '';
  const sections = b.sections.filter(s => s.items.length || s.id === 'decide').map(s => {
    const shown = s.items.slice(0, EMAIL_LIMIT);
    const rest = s.items.length - shown.length;
    const areas = s.id === 'drilling' && b.areas.length ? `<tr><td style="padding:2px 0 14px"><div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:${C.mute};margin-bottom:2px">Busiest areas</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${b.areas.slice(0, 4).map(a => areaRow(a, b.base)).join('')}</table></td></tr>` : '';
    return `<tr><td style="padding:8px 24px 6px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.card};border:1px solid ${C.line};border-radius:12px"><tr><td style="padding:20px 20px 8px">
<div style="font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:${C.accent};font-weight:700">${esc(s.title)}</div>
<div style="font-size:15px;line-height:1.5;color:${C.ink};margin:6px 0 16px">${esc(s.lead)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${areas}${shown.map(itemRow).join('')}</table>
${s.more ? `<div style="padding:2px 0 14px;font-size:14px"><a href="${esc(rest > 0 ? `${full}#${s.id}` : s.more.href)}" style="color:${C.accent};text-decoration:none;font-weight:600">${rest > 0 ? `See all ${s.items.length} in the full brief` : esc(s.more.label)} &rarr;</a></div>` : ''}
</td></tr></table></td></tr>`;
  }).join('');
  const sources = b.market ? `AER ST1 licence and ST49 spud files for ${dayShort(b.market.from)} and ${dayShort(b.market.to)}, and ${esc(b.company)}'s own records in ${PRODUCT}.` : `${esc(b.company)}'s own records in ${PRODUCT}.`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"><title>${esc(briefSubject(b))}</title></head>
<body style="margin:0;padding:0;background:${C.canvas};font-family:${FONT};color:${C.ink};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(pre)}${'&#8199;&#65279;&#847; '.repeat(40)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.canvas}"><tr><td align="center" style="padding:20px 10px 32px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px">
<tr><td style="background:${C.night};border-radius:14px 14px 0 0;padding:18px 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td style="font-size:13px;letter-spacing:.16em;text-transform:uppercase;color:${C.nightText};font-weight:700"><span style="display:inline-block;width:9px;height:9px;background:#FFFFFF;border-radius:2px;margin-right:8px;vertical-align:1px"></span>${PRODUCT}</td>
<td align="right" style="font-size:13px;color:${C.nightMute}">${esc(b.dayLabel)}</td></tr></table></td></tr>
<tr><td style="background:${C.night};padding:6px 24px 26px">
<div style="font-size:28px;line-height:1.2;font-weight:700;color:${C.nightText};letter-spacing:-.01em">${esc(b.greeting)}</div>
<div style="font-size:16px;line-height:1.55;color:#E6E9FC;margin-top:10px">${esc(b.summary)}</div>
<div style="font-size:13px;color:${C.nightMute};margin-top:12px">${esc(b.roleLabel)} · ${esc(b.company)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:20px"><tr><td style="background:#FFFFFF;border-radius:8px">
<a href="${esc(full)}" style="display:inline-block;padding:13px 22px;font-size:15px;font-weight:700;color:#1B2FC4;text-decoration:none">Open the full brief &rarr;</a></td></tr></table>
</td></tr>
<tr><td style="background:${C.canvas};border-left:1px solid ${C.line};border-right:1px solid ${C.line};padding-top:18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${stats}${sections}
<tr><td align="center" style="padding:18px 24px 26px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border:1px solid ${C.accent};border-radius:8px"><a href="${esc(full)}" style="display:inline-block;padding:12px 22px;font-size:15px;font-weight:700;color:${C.accent};text-decoration:none">Read the full brief in ${PRODUCT}</a></td></tr></table>
</td></tr></table></td></tr>
<tr><td style="background:${C.card};border:1px solid ${C.line};border-radius:0 0 14px 14px;padding:20px 24px;font-size:12px;line-height:1.6;color:${C.mute}">
<b style="color:${C.ink}">Where this comes from.</b> ${sources} Counts were read at ${new Date(b.generatedAt).toLocaleTimeString('en-CA', { timeZone: b.zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}. The full brief rebuilds them live.<br><br>
You get this as ${esc(b.roleLabel.toLowerCase())} at ${esc(b.company)}. <a href="${esc(full)}#email" style="color:${C.accent}">Change or stop the morning email</a> &nbsp;·&nbsp; <a href="${esc(b.base)}" style="color:${C.accent}">Open ${PRODUCT}</a><br>
Service Road</td></tr>
</table></td></tr></table></body></html>`;
  return { subject: briefSubject(b), html, text: briefText(b) };
}

export function briefText(b: Brief) {
  const L: string[] = [`${PRODUCT} · ${b.dayLabel}`, '', b.greeting, b.summary, `${b.roleLabel} · ${b.company}`, '', `Full brief: ${b.base}/brief`, ''];
  if (b.stats.length) { L.push(b.stats.map(s => `${s.label}: ${s.value}`).join('  |  '), ''); }
  for (const s of b.sections) {
    if (!s.items.length && s.id !== 'decide') continue;
    L.push(s.title.toUpperCase(), s.lead);
    for (const it of s.items.slice(0, EMAIL_LIMIT)) L.push(`- ${it.tag ? `[${it.tag}] ` : ''}${it.title}${it.detail ? ` — ${it.detail}` : ''}${it.meta ? ` (${it.meta})` : ''}${it.href ? `\n  ${it.href}` : ''}`);
    if (s.items.length > EMAIL_LIMIT) L.push(`  See all ${s.items.length}: ${b.base}/brief#${s.id}`);
    L.push('');
  }
  L.push(`Change or stop the morning email: ${b.base}/brief#email`, 'Service Road');
  return L.join('\n');
}

// ---------- who gets it, and the scheduled run ----------
export function emailOff(settings: any, userId: string) { return Array.isArray(settings?.briefOff) && settings.briefOff.includes(userId); }
const realEmail = (e: string) => !!e && !/\.invalid$|\.example$|@example\.com$/i.test(e);

export async function tenantFor(env: Env, row: { company_id: string; name: string; timezone: string; db_binding: string; settings: string; role: Role; person_id?: string | null }, actor: string): Promise<Tenant | null> {
  const db = companyDb(env, row.db_binding); if (!db) return null;
  let settings = DEFAULT_SETTINGS; try { settings = { ...DEFAULT_SETTINGS, ...JSON.parse(row.settings || '{}') }; } catch { /* defaults */ }
  return { company: { id: row.company_id, name: row.name, timezone: row.timezone }, role: row.role, personId: row.person_id ?? null, customerId: null, viewing: null, db, settings, actor };
}

/** One brief per person per company, for the roles that get one, unless they turned it off. Sent once a day, from a quarter past six
 *  where the company is; `only` sends it now. */
export async function sendMorningBriefs(env: Env, only?: { userId?: string; companyId?: string; to?: string }) {
  const rows = (await env.DB.prepare(
    `SELECT u.id user_id, u.email, u.name, u.is_test, m.role, m.person_id, co.id company_id, co.name, co.timezone, co.db_binding, co.settings
       FROM memberships m JOIN users u ON u.id=m.user_id JOIN companies co ON co.id=m.company_id`).all<any>()).results;
  const locked = await lockedCompanies(env); let market: Market | null | undefined;   // the drilling files are read once, and only if a company uses them
  const out: { user: string; company: string; ok: boolean; error?: string }[] = [];
  for (const r of rows) {
    if (locked.has(r.company_id)) continue;
    if (only?.userId && r.user_id !== only.userId) continue;
    if (only?.companyId && r.company_id !== only.companyId) continue;
    if (r.user_id.startsWith('guest-') || !realEmail(r.email) || !BRIEF_ROLES.includes(r.role)) continue;
    let settings: any = {}; try { settings = JSON.parse(r.settings || '{}'); } catch { /* none */ }
    if (!only && (emailOff(settings, r.user_id) || settings.presentation)) continue; // the demo company's sample people get none
    const now = localTime(r.timezone);
    if (!only && !(now.time >= '06:15' && now.time < '11:00' && await once(env, `brief:${r.company_id}:${r.user_id}:${now.day}`))) continue;
    try {
      const t = await tenantFor(env, r, r.name || r.email); if (!t) continue;
      if (market === undefined && isOilfield(t.settings)) market = await loadMarket(env).catch(() => null);
      const b = await buildBrief(env, t, { id: r.user_id, name: r.name, email: r.email }, market);
      if (b.empty && !only) continue;
      const e = briefEmail(b);
      await sendEmail(env, [only?.to || r.email], e.subject, e.html, e.text);
      await pushToUser(env, r.user_id, { title: `${b.weekday} brief`, body: b.summary.slice(0, 140), url: '/brief' }).catch(() => {});
      out.push({ user: r.user_id, company: r.company_id, ok: true });
    } catch (e: any) { console.error('brief', r.company_id, String(e?.message ?? e)); out.push({ user: r.user_id, company: r.company_id, ok: false, error: String(e?.message ?? e).slice(0, 200) }); }
  }
  return out;
}

// ---------- routes: /api/brief ----------
type Ctx = { Bindings: Env; Variables: { user: User; tenant: Tenant } };
export const briefRoutes = new Hono<Ctx>();
briefRoutes.use('*', tenantMiddleware as any);

briefRoutes.get('/', async c => {
  const t = c.get('tenant'), u = c.get('user');
  if (!BRIEF_ROLES.includes(t.role)) return c.json({ forRole: false, role: t.role });
  const b = await buildBrief(c.env, t, { id: u.id, name: isGuest(u) ? '' : u.name, email: u.email });
  return c.json({ ...b, forRole: true, emailOff: emailOff(t.settings, u.id), guest: isGuest(u), email: isGuest(u) ? '' : u.email.replace(/^(.).*(@.*)$/, '$1…$2') });
});

/** Email me this brief now. Guests in the demo type an address; three an hour per network. */
briefRoutes.post('/email', async c => {
  const t = c.get('tenant'), u = c.get('user');
  if (!BRIEF_ROLES.includes(t.role)) return c.json({ error: 'The morning brief is for owners, schedulers, office and sales.' }, 403);
  const body = await c.req.json<{ to?: string }>().catch(() => ({} as { to?: string }));
  let to = u.email;
  if (isGuest(u)) {
    to = String(body.to ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(to)) return c.json({ error: 'Type the email address to send it to.' }, 400);
    if (!await hasRoom(c.env, `brief:${ipOf(c)}`, 3, 3600_000) || !await hasRoom(c.env, 'brief:guests', 60, 86400_000)) return c.json({ error: 'That is enough sample briefs from this network for now. Try again in an hour.' }, 429);
  } else if (!realEmail(to)) return c.json({ error: 'This sign-in has no email address to send to.' }, 400);
  const b = await buildBrief(c.env, t, { id: u.id, name: isGuest(u) ? '' : u.name, email: to });
  const e = briefEmail(b);
  await sendEmail(c.env, [to], isGuest(u) ? `Sample: ${e.subject}` : e.subject, e.html, e.text);
  return c.json({ ok: true, sentTo: to.replace(/^(.).*(@.*)$/, '$1…$2') });
});

/** Turn my morning email on or off for this company. */
briefRoutes.post('/email-setting', async c => {
  const t = c.get('tenant'), u = c.get('user');
  if (isGuest(u)) return c.json({ error: 'This is a shared demo, so the setting is read-only.' }, 403);
  const { off } = await c.req.json<{ off: boolean }>().catch(() => ({ off: false }));
  const row = await c.env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first<{ settings: string }>();
  let s: any = {}; try { s = JSON.parse(row?.settings || '{}'); } catch { /* none */ }
  const list = new Set<string>(Array.isArray(s.briefOff) ? s.briefOff : []);
  if (off) list.add(u.id); else list.delete(u.id);
  s.briefOff = [...list];
  await c.env.DB.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify(s), t.company.id).run();
  return c.json({ ok: true, emailOff: !!off });
});
