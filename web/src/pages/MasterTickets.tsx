// Master work orders (large-project companies). One per project, day and shift: what was actually on the project (people
// from timesheets, units from work orders, rentals, extras) checked against the plan, with missing items flagged.
// The supervisor checks it, the office reviews it, the office approves the rates. Server: worker/src/ops/master.ts,
// which enforces every step and hides rates from roles without billing.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { toast, toastErr, Skeleton, Link, useRoute } from '../ui';
import { useMeta, can, isCrew, typeLabel, roleWord } from '../ops';

const cad = (n: number | null | undefined) => n == null ? '—' : `$${(Math.round(n * 100) / 100).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-CA');
const longDay = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const ROLE: Record<string, string> = { supervisor: 'Supervisor', operator: 'Operator', get swamper() { return roleWord('swamper'); }, labourer: 'Labourer' };
const ROLE_PL: Record<string, string> = { supervisor: 'Supervisors', operator: 'Operators', get swamper() { return roleWord('swamper', true); }, labourer: 'Labourers' };
const SECTION: Record<string, [string, string]> = {
  people: ['People', 'Hours from timesheets. Staff on a vehicle are billed on its work order; people on the project directly are billed here.'],
  units: ['Units', 'From work orders. The amount is the work order\'s vehicle, standby and staff charges.'],
  rentals: ['Rentals', 'Rentals that belong to this project and were out that day, at the day price.'],
  extras: ['Extras', 'Mileage, materials and fees from the work orders, and anything added here.'],
};
const TONE: Record<string, string> = { open: 'amber', checked: 'blue', reviewed: 'blue', approved: 'green' };
const shiftLabel = (s: string) => s === 'night' ? 'Night shift' : 'Day shift';
const href = (e: string, id: string, label: string) => e === 'job' ? `/jobs/${id}` : e === 'ticket' ? `/tickets/${id}` : e === 'rental' ? `/rentals?open=${id}` : e === 'project' ? `/projects/${label}` : '';

/** Queue across projects: what is waiting on whom. */
export default function MasterTickets() {
  const { meta } = useMeta();
  const { go } = useRoute();
  const [d, setD] = useState<any>(null);
  const [tab, setTab] = useState<'mine' | 'all'>('mine');
  useEffect(() => { api('/api/ops/master').then(setD).catch(e => toastErr(e.message)); }, []);
  if (!meta) return null;
  if (!d) return <Skeleton rows={6} />;
  const waitingOn = (r: any) => r.status === 'open' ? 'master.check' : r.status === 'checked' ? 'master.review' : r.status === 'reviewed' ? 'master.approve' : '';
  const mine = d.rows.filter((r: any) => r.status !== 'approved' && can(meta, waitingOn(r)) && (r.status !== 'open' || r.day < d.today || meta.role === 'supervisor' || meta.role === 'owner'));
  const rows = tab === 'mine' ? mine : d.rows;
  const who = can(meta, 'master.check') && meta.role !== 'owner' ? 'you to check' : can(meta, 'master.review') && meta.role !== 'owner' ? 'the office to review' : can(meta, 'master.approve') && meta.role !== 'owner' ? 'the office to approve' : 'a step';
  return <>
    <div className="head"><div><h1>Master work orders</h1><p>One per project, day and shift: what was on the project, checked against the plan. The supervisor checks it, the office reviews it, the office approves the rates.</p></div></div>
    <div className="kpis">
      <div className={`kpi ${d.counts.open ? 'amber' : ''}`}><b>{d.counts.open}</b><span>not checked yet</span></div>
      <div className="kpi"><b>{d.counts.checked}</b><span>waiting for the office</span></div>
      <div className="kpi"><b>{d.counts.reviewed}</b><span>waiting for the office</span></div>
      <div className="kpi"><b>{d.counts.approved}</b><span>approved</span></div>
    </div>
    <div className="seg" role="tablist" style={{ marginBottom: 10 }}>
      <button role="tab" aria-selected={tab === 'mine'} className={tab === 'mine' ? 'on' : ''} onClick={() => setTab('mine')}>Waiting for {who} ({mine.length})</button>
      <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>Every shift ({d.rows.length})</button>
    </div>
    <div className="sheet">
      {rows.length === 0 ? <div className="empty"><h2 style={{ marginBottom: 6 }}>{d.rows.length ? 'Nothing waiting on you' : 'No project shifts yet'}</h2><p>{d.rows.length ? 'Every master work order that needs your step is done.' : 'Master work orders start on the first day of an active project.'}</p></div> : <>
        <div className="scroll-x proj-table"><table className="log">
          <thead><tr><th>Shift</th><th>Project</th><th>Work order</th><th>Status</th><th className="n">Flagged</th>{d.money && <th className="n">Approved</th>}</tr></thead>
          <tbody>{rows.map((r: any) => <tr key={`${r.project_id}${r.day}${r.shift}`} className="click" onClick={() => go(`/projects/${r.project}/master/${r.day}/${r.shift}`)}>
            <td><b>{longDay(r.day)}</b><div className="tiny mute">{shiftLabel(r.shift)}</div></td>
            <td><span className="mono small">{r.project}</span> {r.project_name}<div className="tiny mute">{r.customer}</div></td>
            <td className="mono small">{r.number ?? '—'}</td>
            <td><span className={`pill ${TONE[r.status] ?? ''}`}>{r.status_label}</span>{r.returned_reason && <div className="tiny" style={{ color: 'var(--red)' }}>Sent back: {r.returned_reason}</div>}</td>
            <td className="n">{r.exceptions == null ? <span className="mute">—</span> : r.exceptions}</td>
            {d.money && <td className="n">{cad(r.subtotal)}</td>}
          </tr>)}</tbody>
        </table></div>
        <div className="proj-cards">{rows.map((r: any) => <Link key={`${r.project_id}${r.day}${r.shift}`} to={`/projects/${r.project}/master/${r.day}/${r.shift}`} className="proj-card">
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><b>{longDay(r.day)}</b><span className="tiny mute">{shiftLabel(r.shift)}</span><span className={`pill ${TONE[r.status] ?? ''}`}>{r.status_label}</span></div>
          <div className="small"><span className="mono">{r.project}</span> {r.project_name}</div>
          <div className="tiny mute">{r.number ?? 'Not started'}{r.exceptions ? ` · ${r.exceptions} flagged` : ''}{d.money && r.subtotal != null ? ` · ${cad(r.subtotal)}` : ''}</div>
          {r.returned_reason && <div className="tiny" style={{ color: 'var(--red)' }}>Sent back: {r.returned_reason}</div>}
        </Link>)}</div>
      </>}
    </div>
  </>;
}

/** The shifts of one project, newest first, for the project page. */
export function ProjectMasterList({ project }: { project: string }) {
  const [d, setD] = useState<any>(null);
  useEffect(() => { api(`/api/ops/master?project=${encodeURIComponent(project)}`).then(setD).catch(() => setD({ rows: [] })); }, [project]);
  if (!d) return <Skeleton rows={2} />;
  if (!d.rows.length) return <p className="small mute" style={{ padding: '10px 16px', margin: 0 }}>Master work orders start on the project's first day.</p>;
  return <div className="mt-days">{d.rows.slice(0, 14).map((r: any) => <Link key={`${r.day}${r.shift}`} to={`/projects/${project}/master/${r.day}/${r.shift}`} className="mt-day">
    <span><b>{longDay(r.day)}</b> <span className="tiny mute">{r.shift === 'night' ? 'night' : 'day'}</span></span>
    <span className={`pill ${TONE[r.status] ?? ''}`}>{r.status_label}</span>
  </Link>)}{d.rows.length > 14 && <Link to="/master-tickets" className="mt-day mute small">All {d.rows.length} shifts</Link>}</div>;
}

function Flags({ f }: { f: string[] }) {
  if (!f.length) return null;
  return <div className="mt-flags">{f.map((x, i) => <span key={i} className="pill red">{x}</span>)}</div>;
}
function Sources({ s }: { s: [string, string, string][] }) {
  return <span className="tiny mute">{s.map(([e, id, label], i) => { const h = href(e, id, label); return <span key={i}>{i ? ' · ' : ''}{h ? <Link to={h}>{label}</Link> : label}</span>; })}</span>;
}

export function MasterTicketPage({ project, day, shift }: { project: string; day: string; shift: string }) {
  const { meta } = useMeta();
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [backing, setBacking] = useState(false);
  const [rates, setRates] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<{ label: string; qty: string; uom: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/api/ops/master/${encodeURIComponent(project)}/${day}/${shift}`;
  const load = () => api(base).then(x => { setD(x); setErr(''); }).catch(e => setErr(e.message));
  useEffect(() => { load(); }, [base]);
  if (err) return <div className="empty"><h1>{err}</h1><Link to="/master-tickets">Back to master work orders</Link></div>;
  if (!d || !meta) return <Skeleton rows={8} />;
  const tk = d.ticket, p = d.project, money = d.money;
  const act = async (path: string, json: any, done: string) => {
    setBusy(true);
    try { await api(`${base}/${path}`, { method: 'POST', json }); toast(done); setNote(''); setReason(''); setBacking(false); setRates({}); await load(); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  };
  const addExtra = async () => {
    if (!extra) return; setBusy(true);
    try { await api(`${base}/extras`, { method: 'POST', json: { label: extra.label, qty: Number(extra.qty), uom: extra.uom } }); toast('Added. The office sets its rate.'); setExtra(null); await load(); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  };
  const removeExtra = async (id: string) => {
    try { await api(`${base}/extras/${id}`, { method: 'DELETE' }); toast('Removed.'); await load(); } catch (e: any) { toastErr(e.message); }
  };
  const flagged = d.lines.filter((l: any) => l.flags.length);
  const short = d.plan.filter((x: any) => x.short > 0);
  // One line per reason, so a shift with 30 unsubmitted timesheets reads as one item, not thirty.
  const byReason = (ls: any[]): [string, string[]][] => { const m = new Map<string, string[]>(); for (const l of ls) for (const f of l.flags) { const ft = f.match(/^(FT-\d+) (.*)$/); const k = ft ? `Work order ${ft[2]}` : f; m.set(k, [...(m.get(k) ?? []), ft ? `${l.label} (${ft[1]})` : l.label]); } return [...m]; };
  const editRate = (l: any) => d.steps.approve && l.rate_editable;
  const rateOf = (l: any) => rates[l.id] != null && rates[l.id] !== '' ? Number(rates[l.id]) : l.rate;
  const amountOf = (l: any) => editRate(l) ? (rateOf(l) ?? 0) * l.qty : l.amount;
  const total = money ? d.lines.reduce((n: number, l: any) => n + (amountOf(l) || 0), 0) : null;
  const stepRow = (label: string, by: string, at: string, on: boolean) => <div className={`mt-step ${on ? 'on' : ''}`}><b>{label}</b><span className="tiny mute">{by ? `${by}${at ? `, ${new Date(at).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}` : 'Not yet'}</span></div>;

  return <>
    <div className="crumbs noprint"><Link to={isCrew(meta.role) ? '/master-tickets' : '/projects'}>{isCrew(meta.role) ? 'Master work orders' : 'Projects'}</Link> / <Link to={`/projects/${p.number}`}>{p.number}</Link> / Master work order</div>
    <div className="head">
      <div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}><span className="mono small">{tk.number ?? 'New'}</span><span className={`pill ${TONE[tk.status] ?? ''}`}>{tk.status_label}</span>{d.live && <span className="tiny mute">Worked out from the records now</span>}{tk.invoice_number && <Link to={`/invoices/${tk.invoice_id}`} className="small">On invoice {tk.invoice_number}</Link>}</div>
        <h1 style={{ marginTop: 4 }}>{longDay(d.day)}, {shiftLabel(d.shift).toLowerCase()}</h1>
        <p>{p.name} · {p.customer}</p>
      </div>
      <div className="row noprint" style={{ gap: 6 }}>
        {p.shifts === 'day_night' && <Link className="btn ghost sm" to={`/projects/${p.number}/master/${d.day}/${d.shift === 'day' ? 'night' : 'day'}`}>{d.shift === 'day' ? 'Night shift' : 'Day shift'}</Link>}
        <button className="btn ghost sm" onClick={() => print()}>Print</button>
      </div>
    </div>

    <div className="mt-steps">
      {stepRow('Supervisor checks', tk.checked_by, tk.checked_at, !!tk.checked_by)}
      {stepRow('The office reviews', tk.reviewed_by, tk.reviewed_at, !!tk.reviewed_by)}
      {stepRow('Office approves rates', tk.approved_by, tk.approved_at, !!tk.approved_by)}
    </div>
    {tk.status === 'open' && tk.returned_reason && <div className="note-box warn" style={{ marginBottom: 12 }}><b>Sent back by {tk.returned_by}:</b> {tk.returned_reason}</div>}
    {tk.note && tk.status !== 'open' && <div className="note-box" style={{ marginBottom: 12 }}><b>Supervisor's note:</b> {tk.note}</div>}

    <div className="kpis">
      <div className={`kpi ${d.exceptions ? 'red' : ''}`}><b>{d.exceptions}</b><span>{d.exceptions === 1 ? 'item flagged' : 'items flagged'}</span></div>
      <div className="kpi"><b>{d.lines.filter((l: any) => l.section === 'people' && l.qty > 0).length}</b><span>people with hours</span></div>
      <div className="kpi"><b>{d.lines.filter((l: any) => l.section === 'units' && l.qty > 0).length}</b><span>units on work orders</span></div>
      {money && <div className="kpi"><b>{cad(total)}</b><span>{tk.status === 'approved' ? 'approved' : 'so far'}</span></div>}
    </div>

    {(short.length > 0 || flagged.length > 0) && <div className="sheet mt-exceptions" style={{ marginBottom: 14 }}>
      <div className="sheet-h"><h2>What's missing or off</h2></div>
      <ul>
        {short.map((x: any, i: number) => <li key={`s${i}`}><b>Short {x.short} {x.kind === 'people' ? (x.short === 1 ? (ROLE[x.what] ?? x.what).toLowerCase() : (ROLE_PL[x.what] ?? x.what).toLowerCase()) : typeLabel(meta.types, x.what).toLowerCase()}</b> against the plan: {x.recorded} recorded of {x.needed} needed</li>)}
        {byReason(flagged).map(([why, names]) => <li key={why}><b>{why}</b>{names.length > 1 ? ` (${names.length})` : ''}: {names.length <= 4 ? names.join(', ')
          : <details className="mt-more"><summary>{names.slice(0, 3).join(', ')} and {names.length - 3} more</summary>{names.slice(3).join(', ')}</details>}</li>)}
      </ul>
    </div>}

    {d.plan.length > 0 && <div className="sheet" style={{ marginBottom: 14 }}>
      <div className="sheet-h"><h2>Against the plan</h2></div>
      <div className="scroll-x"><table className="log">
        <thead><tr><th>Role or unit type</th><th className="n">Needed</th><th className="n">Recorded</th><th className="n">Short</th></tr></thead>
        <tbody>{d.plan.map((x: any, i: number) => <tr key={i}><td>{x.kind === 'people' ? ROLE_PL[x.what] ?? x.what : typeLabel(meta.types, x.what)}</td><td className="n">{x.needed}</td><td className="n">{x.recorded}</td><td className="n">{x.short ? <span className="pill red">{x.short}</span> : <span className="mute">0</span>}</td></tr>)}</tbody>
      </table></div>
    </div>}

    {(['people', 'units', 'rentals', 'extras'] as const).map(sec => {
      const ls = d.lines.filter((l: any) => l.section === sec);
      const canAdd = sec === 'extras' && d.steps.add_extra;
      if (!ls.length && !canAdd) return null;
      const sub = ls.reduce((n: number, l: any) => n + (amountOf(l) || 0), 0);
      return <div key={sec} className="sheet" style={{ marginBottom: 14 }}>
        <div className="sheet-h"><h2>{SECTION[sec][0]}</h2><span className="tiny mute">{ls.length}</span><span style={{ flex: 1 }} />{money && ls.length > 0 && <b className="mono small">{cad(sub)}</b>}</div>
        <p className="tiny mute" style={{ margin: 0, padding: '8px 16px' }}>{SECTION[sec][1]}</p>
        {ls.length > 0 && <div className="mt-lines">
          <div className="mt-line mt-line-h"><span>Item</span><span className="n">Qty</span>{money && <span className="n">Rate</span>}{money && <span className="n">Amount</span>}</div>
          {ls.map((l: any, i: number) => <div key={l.id || `${sec}${i}`} className={`mt-line ${l.flags.length ? 'flag' : ''}`}>
            <span className="mt-item">
              <b>{l.label}</b>{sec === 'people' && <span className="tiny mute"> · {ROLE[l.what] ?? l.what}</span>}{sec === 'units' && l.what && <span className="tiny mute"> · {typeLabel(meta.types, l.what)}</span>}
              <span className="tiny mute" style={{ display: 'block' }}>{l.detail}{l.source.length > 0 && <> · <Sources s={l.source} /></>}</span>
              <Flags f={l.flags} />
              {l.manual && d.steps.add_extra && <button className="linkish tiny" onClick={() => removeExtra(l.id)}>Remove</button>}
            </span>
            <span className="n mono">{num(l.qty)} <span className="tiny mute">{l.uom}</span></span>
            {money && <span className="n">{editRate(l)
              ? <input className="input mt-rate" inputMode="decimal" aria-label={`Rate for ${l.label}`} value={rates[l.id] ?? (l.rate ?? '')} placeholder="Rate" onChange={e => setRates(r => ({ ...r, [l.id]: e.target.value.replace(/[^\d.]/g, '') }))} />
              : l.rate == null ? <span className="tiny mute">{sec === 'people' ? 'On work order' : '—'}</span> : <span className="mono">{cad(l.rate)}</span>}
              {l.book_rate != null && l.rate !== l.book_rate && <span className="tiny mute" style={{ display: 'block' }}>book {cad(l.book_rate)}</span>}</span>}
            {money && <span className="n mono">{cad(amountOf(l))}</span>}
          </div>)}
        </div>}
        {canAdd && (extra ? <div className="row mt-add" style={{ gap: 8, flexWrap: 'wrap', padding: '8px 16px 14px' }}>
          <input className="input" style={{ flex: '2 1 180px' }} placeholder="What it is, e.g. Crane callout" aria-label="Extra" value={extra.label} onChange={e => setExtra({ ...extra, label: e.target.value })} autoFocus />
          <input className="input" style={{ flex: '0 1 90px' }} inputMode="decimal" placeholder="Qty" aria-label="Quantity" value={extra.qty} onChange={e => setExtra({ ...extra, qty: e.target.value.replace(/[^\d.]/g, '') })} />
          <select className="select" style={{ flex: '0 1 100px' }} aria-label="Unit" value={extra.uom} onChange={e => setExtra({ ...extra, uom: e.target.value })}>{['each', 'hr', 'day', 'km', 'm3', 'L'].map(u => <option key={u}>{u}</option>)}</select>
          <button className="btn sm" disabled={busy || !extra.label.trim() || !(Number(extra.qty) > 0)} onClick={addExtra}>Add</button>
          <button className="btn ghost sm" onClick={() => setExtra(null)}>Cancel</button>
        </div> : <div style={{ padding: '4px 16px 14px' }}><button className="btn ghost sm" onClick={() => setExtra({ label: '', qty: '1', uom: 'each' })}>Add an extra the records don't show</button></div>)}
      </div>;
    })}

    <div className="sheet mt-actions noprint">
      {d.steps.check && <div className="stack" style={{ gap: 8 }}>
        <b>Check this shift</b>
        <p className="small mute" style={{ margin: 0 }}>Checking saves the master work order as it stands and sends it to the office. {d.exceptions ? `There ${d.exceptions === 1 ? 'is 1 item' : `are ${d.exceptions} items`} flagged: say what happened.` : 'Nothing is flagged.'}</p>
        {d.exceptions > 0 && <textarea className="input" rows={2} aria-label="What happened" placeholder="For example: Ray went home sick at noon; FT-5521 signed tomorrow morning" value={note} onChange={e => setNote(e.target.value)} />}
        <div><button className="btn" disabled={busy || (d.exceptions > 0 && !note.trim())} onClick={() => act('check', { note }, 'Checked. The office reviews it next.')}>Check and send to the office</button></div>
      </div>}
      {d.steps.review && <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}><button className="btn" disabled={busy} onClick={() => act('review', {}, 'Reviewed. The office approves the rates next.')}>Reviewed, send to the office</button></div>}
      {d.steps.approve && <div className="stack" style={{ gap: 8 }}>
        <p className="small mute" style={{ margin: 0 }}>Set or confirm the rate on each line billed here. Lines billed on work orders keep the work order's amounts.</p>
        <div><button className="btn" disabled={busy} onClick={() => act('approve', { rates }, 'Approved.')}>Approve at {cad(total)}</button></div>
      </div>}
      {d.steps.send_back && (backing ? <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <input className="input" style={{ flex: '1 1 240px' }} aria-label="What needs fixing" placeholder="What needs fixing" value={reason} onChange={e => setReason(e.target.value)} autoFocus />
        <button className="btn ghost sm" disabled={busy || !reason.trim()} onClick={() => act('send-back', { reason }, 'Sent back to the supervisor.')}>Send back</button>
        <button className="btn ghost sm" onClick={() => setBacking(false)}>Cancel</button>
      </div> : <div><button className="btn ghost sm" onClick={() => setBacking(true)}>Send back to the supervisor</button></div>)}
      {!d.steps.check && !d.steps.review && !d.steps.approve && !d.steps.send_back && <p className="small mute" style={{ margin: 0 }}>{tk.status === 'approved' ? 'Approved. Nothing left to do.' : tk.status === 'open' ? (d.day > meta.today ? 'This shift has not happened yet.' : 'Waiting for the supervisor to check it.') : tk.status === 'checked' ? 'Waiting for the office to review it.' : 'Waiting for the office to approve the rates.'}</p>}
    </div>
  </>;
}
