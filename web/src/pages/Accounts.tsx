// Follow-ups, and the account cards on a customer page: health, people, follow-ups, activity (with email filed
// automatically) and a cited next step a person can turn into a follow-up.
import { ZONE_DEFAULT } from '../../../worker/src/zones';
import { EditedMark } from '../history';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAttachments, AttachButton, AttachChips, AttachmentList, useDropPaste, toWire } from '../attach';
import { api, fmtInt } from '../api';
import { Link, useRoute, toast, Skeleton, toastErr } from '../ui';
import { useMeta, can, plural, dayLabel } from '../ops';

const SRC: Record<string, string> = { manual: '', email: 'from an email', suggestion: 'suggested', service: 'service due' };
export const HEALTH: Record<string, [string, string]> = { at_risk: ['At risk', 'red'], watch: ['Watch', 'amber'], healthy: ['Healthy', 'green'], new: ['New', ''] };
const $ = (n: number) => `$${fmtInt(Math.round(n))}`;
// ---- follow-up quick picks (Rylee's review, finding 6c; brand Spec A) ----
/** Local wall clock 'YYYY-MM-DDTHH:MM' in the company's time zone. */
const wall = (tz: string, at: number) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at)).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
const Q15 = 15 * 60_000, H = 3600_000, D = 86400_000;
const PICKS: { id: string; label: string; short: string; repeat: string; every: string; at: (tz: string) => string }[] = [
  { id: '12h', label: 'In 12 hours', short: '12 hrs', repeat: '12h', every: 'every 12 hours', at: tz => wall(tz, Math.ceil((Date.now() + 12 * H) / Q15) * Q15) },
  // Tomorrow is 7:00 am the next day in the company's time zone, weekends included.
  { id: 'tomorrow', label: 'Tomorrow', short: 'Tomorrow', repeat: '1d', every: 'every day at 7 am', at: tz => `${new Date(Date.parse(wall(tz, Date.now()).slice(0, 10) + 'T12:00Z') + D).toISOString().slice(0, 10)}T07:00` },
  { id: '24h', label: 'In 24 hours', short: '24 hrs', repeat: '24h', every: 'every 24 hours', at: tz => wall(tz, Math.ceil((Date.now() + 24 * H) / Q15) * Q15) },
  { id: '1w', label: 'In 1 week', short: '1 week', repeat: '7d', every: 'every week', at: tz => wall(tz, Math.ceil((Date.now() + 7 * D) / Q15) * Q15) },
  { id: '2w', label: 'In 2 weeks', short: '2 weeks', repeat: '14d', every: 'every 2 weeks', at: tz => wall(tz, Math.ceil((Date.now() + 14 * D) / Q15) * Q15) },
];
const clock = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
export const dueWords = (date: string, time: string) => `${new Date(date + 'T12:00:00Z').toLocaleDateString('en-CA', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).replace(/\./g, '').replace(/,/g, '')}${time ? `, ${clock(time)}` : ''}`;
const REPEAT_WORDS: Record<string, string> = { '12h': 'every 12 hours', '24h': 'every 24 hours', '1d': 'every day at 7 am', '7d': 'every week', '14d': 'every 2 weeks' };

const dueLabel = (d: string, today: string) => d === today ? 'Today' : d < today ? `${dayLabel(d, { month: 'short', day: 'numeric' })} · late` : dayLabel(d, { weekday: 'short', month: 'short', day: 'numeric' });

export function TaskRow({ k, today, onChange, showAccount = true }: { k: any; today: string; onChange: () => void; showAccount?: boolean }) {
  const { go } = useRoute();
  const [busy, setBusy] = useState(false);
  async function done() { setBusy(true); try { await api(`/api/ops/accounts/tasks/${k.id}`, { method: 'PATCH', json: { done: !k.done_at } }); onChange(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } }
  async function snooze(days: number) { const d = new Date(Date.parse(today + 'T12:00:00Z') + days * 86400_000).toISOString().slice(0, 10); try { await api(`/api/ops/accounts/tasks/${k.id}`, { method: 'PATCH', json: { due_date: d } }); onChange(); } catch (e: any) { toastErr(e.message); } }
  return (
    <div className="hrow task-row">
      <input type="checkbox" checked={!!k.done_at} disabled={busy} onChange={done} aria-label="Done" />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="small" style={{ fontWeight: 550, textDecoration: k.done_at ? 'line-through' : undefined }}>{k.title}</div>
        <div className="tiny mute">
          {showAccount && (k.customer || k.opportunity) && <><a className="click" onClick={() => k.customer_id && go(`/customers/${k.customer_id}`)}>{k.customer ?? k.opportunity}</a> · </>}
          {[k.contact, k.owner || 'anyone', SRC[k.source]].filter(Boolean).join(' · ')}
        </div>
        <AttachmentList items={k.attachments} />
      </div>
      <div style={{ textAlign: 'right', flex: 'none' }}>
        <div className="tiny" style={{ color: k.overdue ? 'var(--red)' : k.due_date === today ? 'var(--ink)' : 'var(--mute)', fontWeight: k.overdue || k.due_date === today ? 600 : 400 }}>{dueLabel(k.due_date, today)}{k.due_time ? `, ${clock(k.due_time)}` : ''}</div>{k.repeat_every && <div className="tiny mute">Repeats {REPEAT_WORDS[k.repeat_every] ?? ''}</div>}
        <div className="row" style={{ gap: 10, justifyContent: 'flex-end', marginTop: 2 }}>
        <EditedMark list tbl="tasks" id={k.id} bump={JSON.stringify([k.title, k.due_date, k.due_time, k.done_at, k.notes])} current={k} onRestore={onChange} />
        {!k.done_at && <button className="linkbtn tiny" onClick={() => snooze(k.due_date < today ? 1 : 2)}>later</button>}
        <button className="linkbtn tiny" aria-label={`Remove follow-up: ${k.title}`} onClick={async () => { if (!confirm('Remove this follow-up? Use it for one added by mistake; tick it off instead if it was done.')) return; try { await api(`/api/ops/accounts/tasks/${k.id}`, { method: 'DELETE' }); onChange(); } catch (e: any) { toastErr(e.message); } }}>remove</button></div>
      </div>
    </div>
  );
}

export function NewTask({ customerId, contacts, initial, onDone }: { customerId?: string; contacts?: any[]; initial?: { title?: string; due_date?: string; contact_id?: string | null; notes?: string; source?: string }; onDone: () => void }) {
  const { meta } = useMeta();
  const tz = meta?.company.timezone || ZONE_DEFAULT;
  const [title, setTitle] = useState(initial?.title ?? ''), [contact, setContact] = useState(initial?.contact_id ?? ''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  // Nothing is picked when the panel opens. A pick fixes the due time once, so it does not drift while the panel is open.
  const [pick, setPick] = useState(''), [at, setAt] = useState(''), [repeat, setRepeat] = useState(false);
  const [date, setDate] = useState(initial?.due_date ?? ''), [time, setTime] = useState('07:00');
  const chips = useRef<(HTMLButtonElement | null)[]>([]);
  const files = useAttachments(), drop = useDropPaste(files), titleRef = useRef<HTMLInputElement>(null);
  const choose = (id: string) => { setPick(id); setRepeat(false); setErr(''); const p = PICKS.find(x => x.id === id); if (p) setAt(p.at(tz)); else if (!date) setDate(meta?.today ?? ''); };
  const due = pick === 'date' ? (date ? { due_date: date, due_time: time || '07:00' } : null) : at ? { due_date: at.slice(0, 10), due_time: at.slice(11, 16) } : null;
  const p = PICKS.find(x => x.id === pick);
  async function save() {
    if (!title || !due || busy) return;
    setBusy(true); setErr('');
    try {
      await api('/api/ops/accounts/tasks', { method: 'POST', json: { title, ...due, repeat_every: p && repeat ? p.repeat : '', customer_id: customerId, contact_id: contact || undefined, notes: initial?.notes, source: initial?.source, attachments: await toWire(files.list) } });
      toast(`Added to Follow-ups. Due ${dueWords(due.due_date, due.due_time)}${p && repeat ? `, repeats ${p.every}` : ''}.`); onDone();
    } catch (e: any) { setErr(files.list.length && e?.message ? e.message : "Couldn't save. Check your connection and try again."); } finally { setBusy(false); }
  }
  const order = [...PICKS.map(x => x.id), 'date'];
  const onChipKey = (e: React.KeyboardEvent, i: number) => {
    const n = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (n) { e.preventDefault(); const k = (i + n + order.length) % order.length; chips.current[k]?.focus(); choose(order[k]); }
  };
  const tabStop = pick ? order.indexOf(pick) : 0;
  return (
    <div className="sheet-b fu-panel" {...drop.props} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onDone(); } if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } }}>
      {drop.over && <div className="at-drop">Drop to attach</div>}
      <div className="row wrap" style={{ gap: 6 }}>
        <input ref={titleRef} className="input" style={{ flex: '2 1 200px' }} aria-label="What to follow up on" placeholder="Follow up on…" value={title} autoFocus={!initial?.title} onChange={e => setTitle(e.target.value)} />
        {contacts && contacts.length > 0 && <select className="input" style={{ flex: '1 1 120px' }} aria-label="Contact" value={contact} onChange={e => setContact(e.target.value)}><option value="">No contact</option>{contacts.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
      </div>
      <div className="eyebrow" id="fu-when">When</div>
      <div className="fu-chips" role="radiogroup" aria-labelledby="fu-when">
        {order.map((id, i) => <button key={id} ref={el => { chips.current[i] = el; }} type="button" role="radio" aria-checked={pick === id} tabIndex={i === tabStop ? 0 : -1} className={`fu-chip ${pick === id ? 'on' : ''}`} onClick={() => choose(id)} onKeyDown={e => onChipKey(e, i)}>{id === 'date' ? 'Pick a date' : <><span className="fu-long">{PICKS[i].label}</span><span className="fu-short">{PICKS[i].short}</span></>}</button>)}
      </div>
      {pick === 'date' && <div className="row wrap" style={{ gap: 6 }}>
        <input className="input mono" type="date" aria-label="Date" style={{ flex: '0 0 160px' }} value={date} min={meta?.today} onChange={e => setDate(e.target.value)} />
        <input className="input mono" type="time" aria-label="Time" step={900} style={{ flex: '0 0 120px' }} value={time} onChange={e => setTime(e.target.value)} />
      </div>}
      {due && <div className="small mute" aria-live="polite">Due <span className="mono" style={{ color: 'var(--ink)' }}>{dueWords(due.due_date, due.due_time)}</span></div>}
      {p && <label className="fu-repeat"><button type="button" role="switch" aria-checked={repeat} className={`switch ${repeat ? 'on' : ''}`} onClick={() => setRepeat(!repeat)}><span /></button><span className="small">Repeat {p.every}</span></label>}
      <AttachChips at={files} />
      {err && <div className="small" role="alert" style={{ color: 'var(--red)' }}>{err}</div>}
      <div className="row" style={{ gap: 6 }}>
        <AttachButton at={files} hotkeyRef={titleRef} /><span className="sp" />
        <button type="button" className="btn ghost sm" onClick={onDone}>Cancel</button>
        <button type="button" className="btn sm" onClick={save} disabled={busy || !title || !due}>{busy ? 'Saving' : 'Save follow-up'}</button>
      </div>
    </div>
  );
}

/** /tasks: my follow-ups (owner and office can see everyone's). */
export default function Tasks() {
  const { meta } = useMeta();
  const [scope, setScope] = useState('mine'), [d, setD] = useState<any>(null), [showDone, setShowDone] = useState(false), [adding, setAdding] = useState(false);
  const load = () => api(`/api/ops/accounts/tasks?scope=${scope}${showDone ? '&done=1' : ''}`).then(setD).catch(e => toastErr(e.message));
  useEffect(() => { load(); }, [scope, showDone]);
  if (!meta) return null;
  const late = d?.tasks.filter((k: any) => k.overdue) ?? [], today = d?.tasks.filter((k: any) => k.due_date === d.today) ?? [], later = d?.tasks.filter((k: any) => k.due_date > d.today) ?? [];
  const Group = ({ title, list }: { title: string; list: any[] }) => list.length ? <div className="sheet" style={{ marginTop: 14 }}><div className="sheet-h"><h2>{title}</h2><span className="tiny mute">{list.length}</span></div>{list.map(k => <TaskRow key={k.id} k={k} today={d.today} onChange={load} />)}</div> : null;
  return (
    <>
      <div className="head"><div><div className="eyebrow">{meta.company.name}</div><h1 style={{ marginTop: 6 }}>Follow-ups</h1><p>{d ? (d.tasks.length ? `${plural(today.length, 'follow-up')} due today${late.length ? `, ${late.length} late` : ''}.` : 'Nothing to follow up on.') : 'Loading…'} A reminder goes to your phone when each one is due: the morning of the day, or at the time you picked.</p></div><button className="btn" onClick={() => setAdding(!adding)}>New follow-up</button></div>
      <div className="filters">
        {d?.can_all && <div className="seg">{[['mine', 'Mine'], ['all', 'Everyone']].map(([k, l]) => <button key={k} className={scope === k ? 'on' : ''} onClick={() => setScope(k)}>{l}</button>)}</div>}
        <span className="sp" /><label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={showDone} onChange={e => setShowDone(e.target.checked)} />Show done</label>
      </div>
      {adding && <div className="sheet"><NewTask onDone={() => { setAdding(false); load(); }} /></div>}
      {!d ? <Skeleton rows={6} /> : showDone ? <Group title="Done" list={d.tasks} /> : !d.tasks.length ? <div className="sheet empty" style={{ marginTop: 14 }}>All caught up.</div> : <><Group title="Late" list={late} /><Group title="Today" list={today} /><Group title="Coming up" list={later} /></>}
    </>
  );
}

/** The account cards on a customer page. */
const KIND: Record<string, string> = { call: 'Call', visit: 'Site visit', meeting: 'Meeting', email: 'Email', note: 'Note' };
const stamp = (iso: string) => new Date(iso).toLocaleString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/\./g, '');
/** One sales activity entry, opened. An entry filed from an email shows the email; a logged call, visit or meeting shows what was written down. */
export function ActivityPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const [d, setD] = useState<any>(null), [err, setErr] = useState('');
  useEffect(() => { setD(null); setErr(''); api(`/api/ops/accounts/activities/${id}`).then(setD).catch(e => setErr(e.message)); }, [id]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, []);
  const a = d?.activity, m = d?.email;
  // Drawn on the page itself, not inside the card that opened it, so it always sits on top and at full height.
  return createPortal(<>
    <div className="panel-back" onClick={onClose} />
    <div className="panel act-panel" role="dialog" aria-label="Sales activity entry">
      <div className="panel-h"><div style={{ minWidth: 0 }}><div className="eyebrow">{a ? `${KIND[a.kind] ?? a.kind}${m?.sample ? ' · sample' : ''}` : 'Sales activity'}</div><h2>{m ? m.subject || 'No subject' : a ? a.summary : err ? 'Could not open this' : 'Opening…'}</h2>{a?.customer_id && <Link to={`/customers/${a.customer_id}`} className="small" onClick={onClose}>{a.customer}</Link>}{a && !a.customer_id && a.opportunity && <span className="small mute">{a.opportunity}</span>}</div><span className="sp" /><button className="x" aria-label="Close" onClick={onClose}>×</button></div>
      <div className="panel-b">
        {err ? <div className="small" role="alert">{err}</div> : !d ? <Skeleton rows={5} /> : m ? <>
          {m.sample && <div className="act-note small">Sample email. The people and the company are made up. Connect a mailbox under Connections and real email files itself here.</div>}
          <dl className="act-head small">
            <dt>From</dt><dd><b>{m.from_name || m.from_addr}</b>{m.from_name && m.from_addr ? <span className="mute"> · {m.from_addr}</span> : null}</dd>
            {m.to && <><dt>To</dt><dd>{m.to}</dd></>}
            <dt>Received</dt><dd>{stamp(m.received_at)}</dd>
            {a.contact && <><dt>Contact</dt><dd>{a.contact}</dd></>}
          </dl>
          {m.full ? <div className="act-body">{m.body}</div> : <>
            {m.summary && <div className="act-body">{m.summary}</div>}
            <div className="act-note small">The full email is in the Inbox, which the owner, office and schedulers can open.</div>
          </>}
          {(m.summary && m.full || m.action) && <div className="act-ai small">{m.full && m.summary && <div><span className="mute">Summary by the AI:</span> {m.summary}</div>}{m.action && <div><span className="mute">Suggested next step:</span> {m.action}</div>}</div>}
          {m.inbox && !m.sample && <Link to="/inbox" className="small" onClick={onClose}>Open the Inbox</Link>}
        </> : <>
          {d.gone && <div className="act-note small">This entry was filed from an email that is no longer in the Inbox. What was noted at the time is below.</div>}
          <dl className="act-head small">
            <dt>When</dt><dd>{stamp(a.at)}</dd>
            <dt>Logged by</dt><dd>{a.auto ? 'Filed automatically' : a.by || 'Not recorded'}</dd>
            {a.contact && <><dt>Contact</dt><dd>{a.contact}</dd></>}
          </dl>
          <div className="act-body">{a.summary}</div>
          {a.outcome && <div className="act-ai small"><span className="mute">Outcome:</span> {a.outcome}</div>}
          {a.kind !== 'email' && <div className="tiny mute">Logged by hand. No email is attached to this entry.</div>}
        </>}
      </div>
    </div>
  </>, document.body);
}

export function AccountCards({ customerId, contacts, sites, onChange }: { customerId: string; contacts: any[]; sites: any[]; onChange: () => void }) {
  const { meta } = useMeta();
  const [h, setH] = useState<any>(null), [tasks, setTasks] = useState<any>(null), [next, setNext] = useState<any>(null), [busy, setBusy] = useState(false), [openAct, setOpenAct] = useState(''), [adding, setAdding] = useState<any>(null);
  const crm = can(meta, 'crm'), canTasks = can(meta, 'tasks');
  const load = () => {
    if (crm) api(`/api/ops/accounts/health/${customerId}`).then(setH).catch(() => {});
    if (canTasks) api(`/api/ops/accounts/tasks?scope=all&customer=${customerId}`).then(setTasks).catch(() => api(`/api/ops/accounts/tasks?customer=${customerId}`).then(setTasks).catch(() => {}));
  };
  useEffect(() => { load(); }, [customerId]);
  async function suggest() { setBusy(true); try { setNext(await api(`/api/ops/accounts/health/${customerId}/next`, { method: 'POST' })); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } }
  if (!crm && !canTasks) return null;
  const x = h?.health;
  // The reason reads as plain text; the records it came from sit on their own line after it, not mid-sentence.
  const why = (s: string) => {
    const refs = [...new Set([...s.matchAll(/\[(S\d+)\]/g)].map(m => m[1]))];
    const srcs = refs.map(r => next?.sources.find((q: any) => q.ref === r)).filter(Boolean) as any[];
    const text = s.replace(/\s*\[S\d+\]/g, '').replace(/\s+([.,;:])/g, '$1').trim();
    return <>{text}{srcs.length > 0 && <span className="cite-row"> From {srcs.map((src, i) => <Link key={i} to={src.url} className="cite">{src.label}</Link>)}</span>}</>;
  };
  return (
    <>
      {crm && <div className="sheet">
        <div className="sheet-h"><h2>Account health</h2>{x && <span className={`pill ${HEALTH[x.status][1]}`}>{HEALTH[x.status][0]}</span>}</div>
        {!x ? <div className="sheet-b"><Skeleton rows={3} /></div> : <div className="sheet-b stack" style={{ gap: 8 }}>
          <div className="grid g3" style={{ gap: 8 }}>
            <div><div className="eyebrow">Revenue · 90 days</div><div className="v" style={{ fontSize: 18 }}>{$(x.revenue90)}</div><div className="tiny mute">{x.trend == null ? 'no earlier work' : `${x.trend >= 0 ? 'up' : 'down'} ${Math.abs(x.trend)}% on the 90 before`}</div></div>
            <div><div className="eyebrow">Last / next job</div><div className="small" style={{ marginTop: 4 }}>{x.lastJob ?? '–'} / {x.nextJob ?? 'nothing booked'}</div><div className="tiny mute">{x.jobsNext30} in the next 30 days</div></div>
            <div><div className="eyebrow">Owed, overdue</div><div className="v" style={{ fontSize: 18, color: x.overdueOldestDays > 60 ? 'var(--red)' : x.overdue ? 'var(--amber)' : undefined }}>{$(x.overdue)}</div><div className="tiny mute">{x.avgDaysLate != null ? `usually pays ${x.avgDaysLate} days late` : 'no paid invoices yet'}</div></div>
          </div>
          {x.reasons.length > 0 && <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{x.reasons.map((r: string, i: number) => <li key={i}>{r}</li>)}</ul>}
          {x.serviceDue.map((s: any) => <div key={s.site_id} className="hrow" style={{ padding: '8px 0' }}><div className="small"><b>{s.site}</b> is usually serviced every {s.every} days; it has been {s.since}.</div><button className="btn ghost sm" onClick={() => setAdding({ title: `Offer to book the next service at ${s.site}`, source: 'service' })}>Follow up</button></div>)}
          <div className="tiny mute">Last sales contact {x.lastTouch ? dayLabel(x.lastTouch.slice(0, 10), { month: 'short', day: 'numeric' }) : 'never'} · {plural(x.openTasks, 'open follow-up')} · {plural(x.openDeals, 'open deal')}</div>
          <div className="next-step">
            {!next ? <button className="btn ghost sm" onClick={suggest} disabled={busy}>{busy ? 'Thinking…' : 'Suggest a next step'}</button> : <div className="stack" style={{ gap: 6 }}>
              <div className="small"><b>{next.action}</b></div>
              <div className="tiny ink-2">{why(next.why)}</div>
              <div className="fu-row"><button className="btn ghost sm fu-btn" onClick={() => setAdding({ title: next.action, due_date: next.due_date, contact_id: next.contact_id, source: 'suggestion', notes: next.why.replace(/\[S\d+\]/g, '') })}><span className="fu-l">Make it a follow-up</span><span className="fu-s">Follow up</span></button><button className="btn ghost sm" onClick={() => setNext(null)}>Dismiss</button><span className="tiny mute">{next.ai ? 'Suggested by AI from the records linked' : 'From the records linked'}</span></div>
            </div>}
          </div>
        </div>}
      </div>}
      {canTasks && <div className="sheet">
        <div className="sheet-h"><h2>Follow-ups</h2><button className="btn ghost sm" onClick={() => setAdding(adding ? null : {})}>{adding ? 'Close' : 'Add'}</button></div>
        {adding && <NewTask key={JSON.stringify(adding)} customerId={customerId} contacts={contacts} initial={adding} onDone={() => { setAdding(null); setNext(null); load(); onChange(); }} />}
        {!tasks ? <div className="sheet-b"><Skeleton rows={2} /></div> : !tasks.tasks.length ? <div className="sheet-b small mute">Nothing open.</div> : tasks.tasks.map((k: any) => <TaskRow key={k.id} k={k} today={tasks.today} onChange={load} showAccount={false} />)}
      </div>}
      {crm && h && <div className="sheet">
        <div className="sheet-h"><h2>Sales activity</h2></div>
        {!h.activities.length ? <div className="sheet-b small mute">Nothing logged yet.</div> : <div style={{ maxHeight: 340, overflowY: 'auto' }}>{h.activities.map((a: any) => <button type="button" key={a.id} className="hrow act-row" onClick={() => setOpenAct(a.id)} aria-label={`Open: ${a.summary}`}><div style={{ minWidth: 0 }}><div className="small">{a.message_id && <span className="act-tag">Email</span>}{a.summary}</div><div className="tiny mute">{a.kind}{a.contact ? ` · ${a.contact}` : ''}{a.auto ? '' : ` · ${a.by}`}{a.outcome ? ` · ${a.outcome}` : ''}</div></div><div className="tiny mute" style={{ flex: 'none' }}>{dayLabel(a.at.slice(0, 10), { month: 'short', day: 'numeric' })}</div></button>)}</div>}
        {openAct && <ActivityPanel id={openAct} onClose={() => setOpenAct('')} />}
      </div>}
      <People customerId={customerId} contacts={contacts} sites={sites} onChange={onChange} />
    </>
  );
}

function People({ customerId, contacts, sites, onChange }: { customerId: string; contacts: any[]; sites: any[]; onChange: () => void }) {
  const { meta } = useMeta();
  const write = can(meta, 'customers.write');
  const blank = { name: '', role: '', phone: '', email: '' };
  const [f, setF] = useState(blank), [edit, setEdit] = useState<string | null>(null);
  async function add() { try { await api('/api/ops/accounts/contacts', { method: 'POST', json: { ...f, customer_id: customerId } }); setF(blank); onChange(); } catch (e: any) { toastErr(e.message); } }
  async function save(id: string, v: any) { try { await api(`/api/ops/accounts/contacts/${id}`, { method: 'PATCH', json: v }); setEdit(null); onChange(); } catch (e: any) { toastErr(e.message); } }
  const siteName = (id: string) => sites.find(s => s.id === id)?.name ?? id;
  return (
    <div className="sheet">
      <div className="sheet-h"><h2>People</h2><span className="tiny mute">{contacts.length}</span></div>
      {!contacts.length ? <div className="sheet-b small mute">No contacts yet.</div> : contacts.map(x => edit === x.id ? <ContactEdit key={x.id} x={x} sites={sites} onSave={v => save(x.id, v)} onCancel={() => setEdit(null)} /> : (
        <div key={x.id} className={`hrow ${write ? 'click' : ''}`} onClick={() => write && setEdit(x.id)}>
          <div style={{ minWidth: 0 }}><b className="small">{x.name}</b> <span onClick={e => e.stopPropagation()}><EditedMark list tbl="contacts" id={x.id} bump={JSON.stringify([x.name, x.role, x.phone, x.email, x.notes, x.site_ids])} current={x} onRestore={onChange} /></span><div className="tiny mute">{x.role || 'No role'}{JSON.parse(x.site_ids || '[]').length ? ` · looks after ${JSON.parse(x.site_ids).map(siteName).join(', ')}` : ''}{x.last_touch ? ` · last contact ${x.last_touch.slice(0, 10)}` : ''}</div></div>
          <div className="small" style={{ textAlign: 'right', flex: 'none' }} onClick={e => e.stopPropagation()}>{x.phone && <a href={`tel:${x.phone}`}>{x.phone}</a>}{x.email && <div className="tiny"><a href={`mailto:${x.email}`}>{x.email}</a></div>}</div>
        </div>))}
      {write && <div className="sheet-b row wrap" style={{ gap: 6, borderTop: '1px solid var(--rule-2)' }}>
        <input className="input" style={{ flex: '1 1 120px' }} placeholder="Name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} />
        <input className="input" style={{ flex: '1 1 110px' }} placeholder="Role" value={f.role} onChange={e => setF({ ...f, role: e.target.value })} />
        <input className="input" style={{ flex: '1 1 110px' }} placeholder="Phone" value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} />
        <input className="input" style={{ flex: '1 1 150px' }} placeholder="Email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} />
        <button className="btn sm" onClick={add} disabled={!f.name}>Add</button>
      </div>}
    </div>
  );
}
function ContactEdit({ x, sites, onSave, onCancel }: { x: any; sites: any[]; onSave: (v: any) => void; onCancel: () => void }) {
  const [v, setV] = useState({ name: x.name, role: x.role, phone: x.phone, email: x.email, notes: x.notes ?? '', site_ids: JSON.parse(x.site_ids || '[]') as string[] });
  return (
    <div className="sheet-b stack" style={{ gap: 6, background: 'var(--paper)' }}>
      <div className="row wrap" style={{ gap: 6 }}>{(['name', 'role', 'phone', 'email'] as const).map(k => <input key={k} className="input" style={{ flex: '1 1 120px' }} placeholder={k} value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })} />)}</div>
      {sites.length > 0 && <div className="chips">{sites.map(s => <button key={s.id} className={`chip ${v.site_ids.includes(s.id) ? 'on' : ''}`} onClick={() => setV({ ...v, site_ids: v.site_ids.includes(s.id) ? v.site_ids.filter(i => i !== s.id) : [...v.site_ids, s.id] })}>{s.name}</button>)}</div>}
      <input className="input" placeholder="Notes" value={v.notes} onChange={e => setV({ ...v, notes: e.target.value })} />
      <div className="row" style={{ gap: 6 }}><button className="btn sm" onClick={() => onSave(v)}>Save</button><button className="btn ghost sm" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}

/** Home: today's follow-ups. */
export function FollowUpsCard() {
  const { go } = useRoute();
  const [d, setD] = useState<any>(null);
  const load = () => api('/api/ops/accounts/tasks').then(setD).catch(() => setD({ tasks: [] }));
  useEffect(() => { load(); }, []);
  const list = d?.tasks.filter((k: any) => k.due_date <= d.today) ?? [];
  if (!d || !list.length) return null;
  return <div className="sheet"><div className="sheet-h"><h2>Your follow-ups today</h2><button className="linkbtn tiny" onClick={() => go('/tasks')}>All</button></div>{list.slice(0, 6).map((k: any) => <TaskRow key={k.id} k={k} today={d.today} onChange={load} />)}</div>;
}
