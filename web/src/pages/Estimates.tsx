// Estimates and bids, built from costs: the list (pipeline, waiting for approval, win rate), one bid with its cost
// build-up by category, assumptions, checks a person reads before approving, versions and the steps (submit, approve,
// mark sent, award, lost), and the customer's proposal (bill rates only) to print or save as PDF.
// Server: worker/src/ops/estimates.ts. Owner, office, sales and managers.
import { HOME, amountsIn, cash0, cur, price } from '../../../worker/src/ops/currency';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { toast, toastErr, Skeleton, Link, NameLink, useRoute } from '../ui';
import { useMeta, dayLabel, typeLabel, roleWord, inCanada, tw } from '../ops';
import { Modal } from './Projects';

const cad = (n: number | null | undefined) => n == null ? '—' : cash0(n);
const cad2 = (n: number | null | undefined) => n == null ? '—' : price(n);
const shortDay = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const TONE: Record<string, string> = { draft: '', submitted: 'amber', approved: 'blue', sent: 'blue', awarded: 'green', lost: 'red', void: '' };
const KIND: Record<string, string> = { service: 'Service', turnaround: 'Turnaround', shutdown: 'Shutdown', maintenance: 'Maintenance', program: 'Program' };
const UOMS = ['hr', 'day', 'night', 'each', 'km', 'L', 'm3'];
const num = (v: any) => Number(String(v ?? '').replace(/[$,\s%]/g, ''));

export default function Estimates() {
  const { meta } = useMeta(); const { go } = useRoute();
  const [d, setD] = useState<any>(null); const [adding, setAdding] = useState(false); const [show, setShow] = useState<'open' | 'all'>('open');
  useEffect(() => { api('/api/ops/estimates').then(setD).catch(e => toastErr(e.message)); }, []);
  if (!meta) return null;
  if (!d) return <Skeleton rows={6} />;
  const rows: any[] = d.estimates.filter((e: any) => show === 'all' || ['draft', 'submitted', 'approved', 'sent'].includes(e.status));
  return <>
    <div className="head">
      <div><h1>Estimates</h1><p>Bids built from costs: labour with overtime, equipment, rentals, subcontractors, camp, travel and mobilization, then overhead, contingency and margin. Approved by a second person, and awarded straight into a project.</p></div>
      {d.can_write && <div className="row"><button className="btn sm" onClick={() => setAdding(true)}>New estimate</button></div>}
    </div>
    <div className="kpis">
      <div className="kpi"><b>{cad(d.pipeline)}</b><span>open bids</span></div>
      <div className={`kpi ${d.counts.submitted ? 'amber' : ''}`}><b>{d.counts.submitted}</b><span>waiting for approval</span></div>
      <div className="kpi"><b>{d.counts.awarded}</b><span>awarded</span></div>
      <div className="kpi"><b>{d.win_rate == null ? '—' : `${d.win_rate}%`}</b><span>won of decided</span></div>
    </div>
    <div className="sheet">
      <div className="sheet-h"><div className="seg" role="tablist" aria-label="Which bids">
        <button role="tab" aria-selected={show === 'open'} className={show === 'open' ? 'on' : ''} onClick={() => setShow('open')}>Open</button>
        <button role="tab" aria-selected={show === 'all'} className={show === 'all' ? 'on' : ''} onClick={() => setShow('all')}>All</button>
      </div></div>
      {rows.length === 0 ? <div className="empty"><h2 style={{ marginBottom: 6 }}>{d.estimates.length ? 'No open bids' : 'No estimates yet'}</h2><p>An estimate lists what the work takes, what it costs you and what you charge for it. Approved, it becomes the customer's proposal; awarded, it sets up the project.</p>{d.can_write && <button className="btn sm" onClick={() => setAdding(true)}>Start an estimate</button>}</div> : <>
        <div className="scroll-x proj-table"><table className="log">
          <thead><tr><th>Bid</th><th>Customer</th><th>Dates</th><th>Status</th><th className="n">Price</th><th className="n">Margin</th></tr></thead>
          <tbody>{rows.map(e => <tr key={e.id} className="click" onClick={() => go(`/estimates/${e.number}`)}>
            <td><div className="row" style={{ gap: 6 }}><span className="mono small">{e.number}</span><span className="tiny mute">v{e.version}</span>{e.division_code && <span className="tiny mute">{e.division_code}</span>}</div><b>{e.name}</b><div className="tiny mute">{KIND[e.kind] ?? e.kind}{e.project_number ? ` · ${e.project_number}` : ''}</div></td>
            <td>{e.customer_id ? <NameLink to={`/customers/${e.customer_id}`}>{e.customer}</NameLink> : <span className="mute">Prospect</span>}</td>
            <td className="small">{shortDay(e.start_date)} to {shortDay(e.end_date)}</td>
            <td><span className={`pill ${TONE[e.status] ?? ''}`}>{e.status_label}</span></td>
            <td className="n">{cad(e.price)}</td><td className="n">{e.margin_pct == null ? '—' : `${e.margin_pct}%`}</td>
          </tr>)}</tbody>
        </table></div>
        <div className="proj-cards">{rows.map(e => <Link key={e.id} to={`/estimates/${e.number}`} className="proj-card">
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><span className="mono small">{e.number} v{e.version}</span><span className={`pill ${TONE[e.status] ?? ''}`}>{e.status_label}</span></div>
          <b>{e.name}</b>
          <div className="small mute">{e.customer ?? 'Prospect'} · {shortDay(e.start_date)} to {shortDay(e.end_date)}</div>
          <div className="small">{cad(e.price)}{e.margin_pct != null && <span className="mute"> · {e.margin_pct}% margin</span>}</div>
        </Link>)}</div>
      </>}
    </div>
    {adding && <HeaderDialog onClose={() => setAdding(false)} onDone={n => { setAdding(false); go(`/estimates/${n}`); }} />}
  </>;
}

function HeaderDialog({ e, onClose, onDone }: { e?: any; onClose: () => void; onDone: (number: string) => void }) {
  const { meta } = useMeta();
  const [custs, setCusts] = useState<any[]>([]); const [divs, setDivs] = useState<any[]>([]);
  const [f, setF] = useState<any>(() => e ? { ...e } : { kind: 'turnaround', shifts: 'day', start_date: meta?.today, end_date: meta?.today, hours_per_shift: 12, burden_pct: 22, ot_after: 8, dt_after: 0, ot_cost: 1.5, dt_cost: 2, ot_bill: 1.5, dt_bill: 2, overhead_pct: 8, contingency_pct: 5, target_margin: 20 });
  const [busy, setBusy] = useState(false); const [more, setMore] = useState(!!e);
  useEffect(() => { api('/api/ops/customers').then(r => setCusts(r.customers)).catch(() => {}); api('/api/ops/divisions').then(r => setDivs(r.divisions)).catch(() => {}); }, []);
  const set = (k: string) => (ev: any) => setF((x: any) => ({ ...x, [k]: ev.target.value }));
  const save = async () => {
    setBusy(true);
    try {
      if (e) { await api(`/api/ops/estimates/${e.id}`, { method: 'PATCH', json: f }); toast('Saved.'); onDone(e.number); }
      else { const r = await api('/api/ops/estimates', { method: 'POST', json: f }); toast(`${r.number} started.`); onDone(r.number); }
    } catch (x: any) { toastErr(x.message); } finally { setBusy(false); }
  };
  const nf = (k: string, label: string, hint?: string) => <div className="field"><label htmlFor={`es-${k}`}>{label}</label><input id={`es-${k}`} className="input" inputMode="decimal" value={f[k] ?? ''} onChange={set(k)} />{hint && <div className="tiny mute">{hint}</div>}</div>;
  return <Modal title={e ? `Edit ${e.number} v${e.version}` : 'New estimate'} onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" disabled={busy} onClick={save}>{e ? 'Save' : 'Start estimate'}</button></>}>
    <div className="field"><label htmlFor="es-name">Name</label><input id="es-name" className="input" value={f.name ?? ''} onChange={set('name')} placeholder="Spring turnaround, Unit 4" /></div>
    <div className="two">
      <div className="field"><label htmlFor="es-cust">Customer</label><select id="es-cust" className="select" value={f.customer_id ?? ''} onChange={set('customer_id')}><option value="">Pick a customer</option>{custs.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
      <div className="field"><label htmlFor="es-kind">Kind</label><select id="es-kind" className="select" value={f.kind} onChange={set('kind')}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
    </div>
    <div className="two">
      <div className="field"><label htmlFor="es-from">Starts</label><input id="es-from" type="date" className="input" value={f.start_date ?? ''} onChange={set('start_date')} /></div>
      <div className="field"><label htmlFor="es-to">Ends</label><input id="es-to" type="date" className="input" value={f.end_date ?? ''} onChange={set('end_date')} /></div>
    </div>
    <div className="two">
      <div className="field"><label htmlFor="es-shifts">Shifts</label><select id="es-shifts" className="select" value={f.shifts} onChange={set('shifts')}><option value="day">Days only</option><option value="day_night">Days and nights</option></select></div>
      {divs.length > 0 && <div className="field"><label htmlFor="es-div">Division</label><select id="es-div" className="select" value={f.division_id ?? ''} onChange={set('division_id')}><option value="">None</option>{divs.map(x => <option key={x.id} value={x.id}>{x.code} {x.name}</option>)}</select></div>}
    </div>
    <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start' }} aria-expanded={more} onClick={() => setMore(m => !m)}>{more ? 'Hide' : 'Show'} cost assumptions</button>
    {more && <>
      <div className="two">{nf('hours_per_shift', 'Hours per shift')}{nf('burden_pct', 'Payroll burden %', inCanada() ? 'On top of pay: CPP, EI, workers’ compensation, benefits' : 'On top of pay: payroll taxes, insurance, benefits')}</div>
      <div className="two">{nf('ot_after', 'Overtime after (hours a day)')}{nf('dt_after', 'Double time after', '0 for none')}</div>
      <div className="two">{nf('ot_cost', 'Overtime pay ×')}{nf('ot_bill', 'Overtime billed ×')}</div>
      <div className="two">{nf('dt_cost', 'Double time pay ×')}{nf('dt_bill', 'Double time billed ×')}</div>
      <div className="two">{nf('overhead_pct', 'Company overhead %')}{nf('contingency_pct', 'Contingency %')}</div>
      {nf('target_margin', 'Target margin %', 'A bid under this needs a reason to approve')}
    </>}
    <div className="field"><label htmlFor="es-scope">Scope, as the customer will read it</label><textarea id="es-scope" className="input" rows={3} value={f.scope ?? ''} onChange={set('scope')} /></div>
    <div className="field"><label htmlFor="es-notes">Internal notes</label><textarea id="es-notes" className="input" rows={2} value={f.notes ?? ''} onChange={set('notes')} /></div>
  </Modal>;
}

export function EstimatePage({ id }: { id: string }) {
  const { meta } = useMeta(); const { go } = useRoute();
  const [vid, setVid] = useState<string | null>(null);
  const [d, setD] = useState<any>(null); const [err, setErr] = useState('');
  const [dlg, setDlg] = useState<null | 'head' | 'award' | { line: any } | { ask: string }>(null);
  const load = () => api(`/api/ops/estimates/${encodeURIComponent(vid ?? id)}${vid ? '?exact=1' : ''}`).then(x => { setD(x); setErr(''); }).catch(e => setErr(e.message));
  useEffect(() => { load(); }, [id, vid]);
  if (err) return <div className="empty"><h1>{err}</h1><Link to="/estimates">Back to estimates</Link></div>;
  if (!d || !meta) return <Skeleton rows={8} />;
  const e = d.estimate, s = d.totals, st = d.steps;
  const post = async (path: string, json: any, msg: string) => { try { await api(`/api/ops/estimates/${e.id}/${path}`, { method: 'POST', json }); toast(msg); setDlg(null); load(); return true; } catch (x: any) { toastErr(x.message); return false; } };
  const remove = async (l: any) => { if (!confirm(`Remove ${l.label}?`)) return; try { await api(`/api/ops/estimates/${e.id}/lines/${l.id}`, { method: 'DELETE' }); load(); } catch (x: any) { toastErr(x.message); } };
  const cats: [string, string][] = d.categories;
  const warn = d.checks.filter((c: any) => c.level === 'warn');
  return <>
    <div className="ent-head">
      <div style={{ flex: 1, minWidth: 260 }}>
        <div className="crumb"><Link to="/estimates">Estimates</Link>{e.customer_id && <> / <Link to={`/customers/${e.customer_id}`}>{e.customer}</Link></>}</div>
        <div className="row wrap"><h1>{e.number}</h1><span className="mute">version {e.version}</span><span className={`pill ${TONE[e.status] ?? ''}`}>{e.status_label}</span>{!d.latest && <span className="pill amber">Older version</span>}</div>
        <div style={{ marginTop: 4, fontSize: 16 }}>{e.name}</div>
        <div className="mute small">{KIND[e.kind] ?? e.kind} · {dayLabel(e.start_date, { month: 'short', day: 'numeric' })} to {dayLabel(e.end_date, { month: 'short', day: 'numeric', year: 'numeric' })} · {e.shifts === 'day_night' ? 'day and night shifts' : 'day shift only'} · {e.hours_per_shift} h shifts{e.division_code ? ` · ${e.division_code} ${e.division_name}` : ''}</div>
        {d.project && <div className="small" style={{ marginTop: 4 }}>Awarded as <Link to={`/projects/${d.project.number}`}>{d.project.number} {d.project.name}</Link></div>}
      </div>
      <div className="row wrap noprint">
        {st.edit && <button className="btn ghost sm" onClick={() => setDlg('head')}>Edit</button>}
        <Link className="btn ghost sm" to={`/estimates/${e.number}/proposal${d.latest ? '' : `?v=${e.id}`}`}>Customer proposal</Link>
        {st.new_version && <button className="btn ghost sm" onClick={() => setDlg({ ask: 'version' })}>New version</button>}
        {st.submit && <button className="btn sm" onClick={() => post('submit', {}, 'Submitted for approval.')}>Submit for approval</button>}
        {st.send_back && <button className="btn ghost sm" onClick={() => setDlg({ ask: 'send-back' })}>Send back</button>}
        {st.approve && <button className="btn sm" onClick={() => setDlg({ ask: 'approve' })}>Approve</button>}
        {st.sent && <button className="btn sm" onClick={() => post('sent', {}, 'Marked sent.')}>Mark sent to customer</button>}
        {st.award && <button className="btn sm" onClick={() => setDlg('award')}>Award</button>}
        {st.lost && <button className="btn ghost sm" onClick={() => setDlg({ ask: 'lost' })}>Lost</button>}
      </div>
    </div>
    {e.status === 'submitted' && !st.approve && <p className="small mute" style={{ marginTop: 0 }}>Submitted by {e.submitted_by}. An owner or manager other than the person who submitted it approves it.</p>}
    {e.approve_note && <p className="small" style={{ marginTop: 0 }}><b>{e.status === 'draft' ? 'Sent back:' : 'Approval note:'}</b> {e.approve_note}</p>}
    {e.lost_reason && <p className="small" style={{ marginTop: 0 }}><b>Lost:</b> {e.lost_reason}</p>}

    <div className="kpis">
      <div className="kpi"><b>{cad(s.price)}</b><span>price</span></div>
      <div className="kpi"><b>{cad(s.cost)}</b><span>cost with overhead and contingency</span></div>
      <div className={`kpi ${s.margin_pct != null && s.margin_pct < e.target_margin ? 'amber' : ''}`}><b>{s.margin_pct == null ? '—' : `${s.margin_pct}%`}</b><span>margin, target {e.target_margin}%</span></div>
      <div className="kpi"><b>{cad(s.margin)}</b><span>{cur() === HOME ? 'margin dollars' : 'margin'}</span></div>
    </div>

    {d.checks.length > 0 && <div className="sheet" style={{ marginBottom: 14 }}>
      <div className="sheet-h"><h2>Before approving</h2><span className="tiny mute">{warn.length ? `${warn.length} to look at` : 'notes'}</span></div>
      <ul className="small" style={{ margin: '0 16px 12px', paddingLeft: 18 }}>{d.checks.map((c: any, i: number) => <li key={i} className={c.level === 'warn' ? '' : 'mute'} style={{ marginBottom: 4 }}>{c.level === 'warn' && <span className="pill amber" style={{ marginRight: 6 }}>Check</span>}{c.text}</li>)}</ul>
    </div>}

    <div className="sheet" style={{ marginBottom: 14 }}>
      <div className="sheet-h"><h2>Cost build-up</h2><span className="tiny mute">{d.lines.length} lines</span><span style={{ flex: 1 }} />{st.edit && <button className="btn ghost sm" onClick={() => setDlg({ line: {} })}>Add a line</button>}</div>
      {d.lines.length === 0 ? <div className="empty small">No costs yet. Add the teams by role and shift, the equipment, then rentals, camp, travel and mobilization.</div> :
        <div className="scroll-x"><table className="log est-lines">
          <thead><tr><th>Line</th><th className="n">Qty</th><th className="n">Days</th><th className="n">Units</th><th className="n">Cost rate</th><th className="n">Bill</th><th className="n">Cost</th><th className="n">Price</th>{st.edit && <th />}</tr></thead>
          <tbody>{cats.flatMap(([cat, label]) => {
            const ls = d.lines.filter((l: any) => l.category === cat); if (!ls.length) return [];
            const c = s.categories.find((x: any) => x.category === cat);
            return [<tr key={cat} className="grp"><td colSpan={6}><b>{label}</b></td><td className="n"><b>{cad(c?.cost)}</b></td><td className="n"><b>{cad(c?.price)}</b></td>{st.edit && <td />}</tr>,
              ...ls.map((l: any) => <tr key={l.id}>
                <td>{l.label}{l.unit_type && <span className="tiny mute"> · {typeLabel(meta.types, l.unit_type)}</span>}{(l.ot > 0 || l.dt > 0) && <div className="tiny mute">{l.reg} h straight, {l.ot} h overtime{l.dt > 0 ? `, ${l.dt} h double` : ''} a shift</div>}</td>
                <td className="n">{l.qty}</td><td className="n">{l.days}</td><td className="n small">{l.units.toLocaleString('en-CA')} {l.uom}</td>
                <td className="n">{cad2(l.cost_rate)}</td>
                <td className="n">{l.bill_rate != null ? cad2(l.bill_rate) : l.markup_pct > 0 ? `+${l.markup_pct}%` : <span className="mute">{l.category === 'labour' && l.role === 'operator' ? 'in vehicle rates' : 'at cost'}</span>}</td>
                <td className="n">{cad(l.cost)}</td><td className="n">{cad(l.price)}</td>
                {st.edit && <td className="row" style={{ gap: 4, justifyContent: 'flex-end' }}><button className="btn ghost sm" onClick={() => setDlg({ line: l })}>Edit</button><button className="btn ghost sm" aria-label={`Remove ${l.label}`} onClick={() => remove(l)}>Remove</button></td>}
              </tr>)];
          })}</tbody>
          <tfoot>
            <tr><td colSpan={6}>Direct cost</td><td className="n">{cad(s.direct)}</td><td className="n" />{st.edit && <td />}</tr>
            <tr><td colSpan={6}>Company overhead {e.overhead_pct}%</td><td className="n">{cad(s.overhead)}</td><td className="n" />{st.edit && <td />}</tr>
            <tr><td colSpan={6}>Contingency {e.contingency_pct}%</td><td className="n">{cad(s.contingency)}</td><td className="n" />{st.edit && <td />}</tr>
            <tr><td colSpan={6}><b>Total</b></td><td className="n"><b>{cad(s.cost)}</b></td><td className="n"><b>{cad(s.price)}</b></td>{st.edit && <td />}</tr>
          </tfoot>
        </table></div>}
      <p className="tiny mute" style={{ margin: '8px 16px 12px' }}>Labour by the hour: straight time up to {e.ot_after} h a shift{e.dt_after > 0 ? `, double time after ${e.dt_after} h` : ''}, overtime paid at {e.ot_cost}× and billed at {e.ot_bill}×, plus {e.burden_pct}% payroll burden on cost. A line with no bill rate is priced at cost plus its markup; operators with no bill rate are billed inside the vehicle rate. Overhead stays out of the project budget; contingency goes into it.</p>
    </div>

    <div className="proj-two">
      <div className="sheet" style={{ marginBottom: 14 }}>
        <div className="sheet-h"><h2>Scope</h2></div>
        <div className="sheet-b small" style={{ whiteSpace: 'pre-wrap' }}>{e.scope || <span className="mute">No scope written yet. It goes on the customer's proposal.</span>}</div>
        {e.notes && <div className="sheet-b small"><b>Internal notes</b><div style={{ whiteSpace: 'pre-wrap' }}>{e.notes}</div></div>}
        <div className="sheet-b small"><b>Budget it sets up when awarded</b><div className="proj-nums small" style={{ marginTop: 4 }}>{Object.entries(s.budget).map(([k, v]: any) => <span key={k}><i>{k[0].toUpperCase() + k.slice(1)}</i>{cad(v)}</span>)}</div></div>
      </div>
      <div className="sheet" style={{ marginBottom: 14 }}>
        <div className="sheet-h"><h2>Versions</h2><span className="tiny mute">{d.versions.length}</span></div>
        {d.versions.map((v: any) => <div key={v.id} className="sheet-b row" style={{ borderTop: '1px solid var(--rule-2)', gap: 8 }}>
          <button className="linkish" style={{ flex: 1, textAlign: 'left' }} aria-current={v.id === e.id} onClick={() => setVid(v.id === d.versions[0].id ? null : v.id)}><b>Version {v.version}</b> <span className="small mute">{v.status} · {cad(v.price)}{v.price > 0 ? ` · ${Math.round((v.price - v.cost) / v.price * 1000) / 10}%` : ''}</span></button>
          {v.id === e.id && <span className="tiny mute">showing</span>}
        </div>)}
        {d.history.projects.length > 0 && <div className="sheet-b small"><b>Past {e.kind} projects</b>{d.history.projects.map((p: any) => <div key={p.number} className="tiny"><Link to={`/projects/${p.number}`}>{p.number}</Link> {p.name}: {p.margin_baseline ?? '—'}% at award, heading for {p.margin_forecast ?? '—'}%</div>)}</div>}
      </div>
    </div>

    {dlg === 'head' && <HeaderDialog e={e} onClose={() => setDlg(null)} onDone={() => { setDlg(null); load(); }} />}
    {dlg && typeof dlg === 'object' && 'line' in dlg && <LineDialog e={e} l={dlg.line} cats={cats} onClose={() => setDlg(null)} onDone={() => { setDlg(null); load(); }} />}
    {dlg && typeof dlg === 'object' && 'ask' in dlg && <AskDialog kind={dlg.ask} e={e} s={s} onClose={() => setDlg(null)} onSend={async (txt) => {
      if (dlg.ask === 'approve') return post('approve', { note: txt }, `${e.number} approved.`);
      if (dlg.ask === 'send-back') return post('send-back', { reason: txt }, 'Sent back to draft.');
      if (dlg.ask === 'lost') return post('lost', { reason: txt }, 'Marked lost.');
      try { const r = await api(`/api/ops/estimates/${e.id}/version`, { method: 'POST', json: { reason: txt } }); toast(`Version ${r.version} started.`); setDlg(null); setVid(null); load(); return true; } catch (x: any) { toastErr(x.message); return false; }
    }} />}
    {dlg === 'award' && <AwardDialog e={e} s={s} onClose={() => setDlg(null)} onDone={(n) => go(`/projects/${n}`)} />}
  </>;
}

function AskDialog({ kind, e, s, onClose, onSend }: { kind: string; e: any; s: any; onClose: () => void; onSend: (t: string) => Promise<boolean> }) {
  const [t, setT] = useState(''); const [busy, setBusy] = useState(false);
  const under = s.margin_pct != null && s.margin_pct < e.target_margin;
  const cfg: Record<string, [string, string, string, boolean]> = {
    approve: [`Approve ${e.number} v${e.version}`, under ? `Margin is ${s.margin_pct}%, under the ${e.target_margin}% target. Say why it is approved anyway.` : 'A note for the file (optional).', 'Approve', under],
    'send-back': ['Send back to draft', 'Say what needs changing.', 'Send back', true],
    lost: [`${e.number} lost`, 'Why was it lost? Price, schedule, scope, went elsewhere. It feeds the next bid.', 'Mark lost', true],
    version: [`New version of ${e.number}`, `Version ${e.version} stays exactly as it is. What is changing? (optional)`, 'Start version ' + (e.version + 1), false],
  };
  const [title, hint, btn, req] = cfg[kind];
  return <Modal title={title} onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" disabled={busy || (req && !t.trim())} onClick={async () => { setBusy(true); await onSend(t.trim()); setBusy(false); }}>{btn}</button></>}>
    <div className="field"><label htmlFor="ask-t">{hint}</label><textarea id="ask-t" className="input" rows={3} value={t} onChange={ev => setT(ev.target.value)} autoFocus /></div>
  </Modal>;
}

function AwardDialog({ e, s, onClose, onDone }: { e: any; s: any; onClose: () => void; onDone: (n: string) => void }) {
  const [po, setPo] = useState(''); const [busy, setBusy] = useState(false); const [r, setR] = useState<any>(null);
  const award = async () => { setBusy(true); try { setR(await api(`/api/ops/estimates/${e.id}/award`, { method: 'POST', json: { po } })); toast(`${e.number} awarded.`); } catch (x: any) { toastErr(x.message); } finally { setBusy(false); } };
  if (r) return <Modal title={`${r.project} set up`} onClose={() => onDone(r.project)} foot={<button className="btn sm" onClick={() => onDone(r.project)}>Open {r.project}</button>}>
    <p className="small">Budget as awarded: {Object.entries(r.budget).map(([k, v]: any) => `${k} ${cad(v)}`).join(', ')}.</p>
    {r.needs.length > 0 && <p className="small"><b>What each shift needs:</b> {r.needs.join('; ')}.</p>}
    {r.rates.length > 0 ? <p className="small"><b>Customer rates for the project's dates:</b> {r.rates.join('; ')}.</p> : <p className="small mute">The bid's bill rates match the price book, so no customer rates were added.</p>}
    {r.purchase_orders.length > 0 && <p className="small"><b>Draft purchase orders:</b> {r.purchase_orders.join('; ')}. Pick the suppliers and confirm the costs.</p>}
  </Modal>;
  return <Modal title={`Award ${e.number} v${e.version}`} onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" disabled={busy} onClick={award}>Award and set up the project</button></>}>
    <p className="small">This sets up a project for {e.customer} at {cad(s.price)}, {e.start_date} to {e.end_date}, with:</p>
    <ul className="small" style={{ paddingLeft: 18, margin: 0 }}>
      <li>the budget as awarded from this cost build-up ({cad(s.cost - s.overhead)}, kept as the baseline)</li>
      <li>what each shift needs, from the labour and equipment lines</li>
      <li>this bid's bill rates in the customer's price book where they differ, for the project's dates only; the rate in force now comes back the day after it ends</li>
      <li>draft purchase orders for rentals, subcontractors, consumables and camp</li>
    </ul>
    <div className="field"><label htmlFor="aw-po">Customer PO or contract number (optional)</label><input id="aw-po" className="input" value={po} onChange={ev => setPo(ev.target.value)} /></div>
  </Modal>;
}

function LineDialog({ e, l, cats, onClose, onDone }: { e: any; l: any; cats: [string, string][]; onClose: () => void; onDone: () => void }) {
  const { meta } = useMeta();
  const [f, setF] = useState<any>(() => l.id ? { ...l, bill_rate: l.bill_rate ?? '' } : { category: 'labour', role: 'operator', shift: 'day', qty: 1, days: Math.max(1, Math.round((Date.parse(e.end_date) - Date.parse(e.start_date)) / 864e5) + 1), uom: 'hr', cost_rate: '', bill_rate: '', markup_pct: 0, hours: 0 });
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (ev: any) => setF((x: any) => ({ ...x, [k]: ev.target.value }));
  const lab = f.category === 'labour' || f.category === 'supervision';
  const save = async () => {
    setBusy(true);
    try {
      const json = { ...f, qty: num(f.qty), days: num(f.days), hours: num(f.hours) || 0, cost_rate: num(f.cost_rate), bill_rate: f.bill_rate === '' ? null : num(f.bill_rate), markup_pct: num(f.markup_pct) || 0 };
      if (l.id) await api(`/api/ops/estimates/${e.id}/lines/${l.id}`, { method: 'PATCH', json }); else await api(`/api/ops/estimates/${e.id}/lines`, { method: 'POST', json });
      onDone();
    } catch (x: any) { toastErr(x.message); } finally { setBusy(false); }
  };
  return <Modal title={l.id ? `Edit ${l.label}` : 'Add a line'} onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" disabled={busy} onClick={save}>{l.id ? 'Save' : 'Add'}</button></>}>
    <div className="two">
      <div className="field"><label htmlFor="el-cat">Category</label><select id="el-cat" className="select" value={f.category} onChange={ev => { const c = ev.target.value; setF((x: any) => ({ ...x, category: c, uom: c === 'labour' || c === 'supervision' || c === 'equipment' ? 'hr' : c === 'rentals' ? 'day' : c === 'accommodation' ? 'night' : 'each', role: c === 'supervision' ? 'supervisor' : x.role })); }}>{cats.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      {e.shifts === 'day_night' && <div className="field"><label htmlFor="el-shift">Shift</label><select id="el-shift" className="select" value={f.shift} onChange={set('shift')}><option value="day">Day</option><option value="night">Night</option></select></div>}
    </div>
    <div className="field"><label htmlFor="el-label">What it is</label><input id="el-label" className="input" value={f.label ?? ''} onChange={set('label')} placeholder={lab ? 'Operators, day shift' : f.category === 'equipment' ? 'Vehicles, day shift' : 'Travel and lodging'} /></div>
    {lab && <div className="field"><label htmlFor="el-role">Role</label><select id="el-role" className="select" value={f.role} onChange={set('role')}><option value="operator">Operator</option><option value="swamper">{roleWord('swamper')}</option><option value="labourer">Labourer</option><option value="supervisor">Supervisor</option></select></div>}
    {f.category === 'equipment' && <div className="field"><label htmlFor="el-type">Unit type</label><select id="el-type" className="select" value={f.unit_type ?? ''} onChange={set('unit_type')}><option value="">Not a fleet type</option>{(meta?.types ?? []).map((t: any) => <option key={t.code} value={t.code}>{t.label}</option>)}</select></div>}
    <div className="two">
      <div className="field"><label htmlFor="el-qty">{lab ? 'People' : 'Quantity'}</label><input id="el-qty" className="input" inputMode="decimal" value={f.qty} onChange={set('qty')} /></div>
      <div className="field"><label htmlFor="el-days">Days</label><input id="el-days" className="input" inputMode="decimal" value={f.days} onChange={set('days')} /></div>
    </div>
    <div className="two">
      <div className="field"><label htmlFor="el-uom">Charged by</label><select id="el-uom" className="select" value={f.uom} onChange={set('uom')}>{UOMS.map(u => <option key={u} value={u}>{u}</option>)}</select></div>
      {f.uom === 'hr' && <div className="field"><label htmlFor="el-hrs">Hours a shift</label><input id="el-hrs" className="input" inputMode="decimal" value={f.hours || ''} onChange={set('hours')} placeholder={`${e.hours_per_shift} (the estimate's)`} /></div>}
    </div>
    <div className="two">
      <div className="field"><label htmlFor="el-cost">{lab ? 'Pay rate' : 'Cost rate'} per {f.uom}</label><input id="el-cost" className="input" inputMode="decimal" value={f.cost_rate} onChange={set('cost_rate')} placeholder={cash0(0)} /></div>
      <div className="field"><label htmlFor="el-bill">Bill rate per {f.uom}</label><input id="el-bill" className="input" inputMode="decimal" value={f.bill_rate} onChange={set('bill_rate')} placeholder="blank: cost plus markup" /></div>
    </div>
    {f.bill_rate === '' && <div className="field"><label htmlFor="el-mk">Markup on cost %</label><input id="el-mk" className="input" inputMode="decimal" value={f.markup_pct} onChange={set('markup_pct')} /></div>}
  </Modal>;
}

/** The customer's proposal: scope, dates, price by section at bill rates. Print or save as PDF; a person sends it. */
export function ProposalPage({ id }: { id: string }) {
  const [d, setD] = useState<any>(null); const [err, setErr] = useState('');
  const v = new URLSearchParams(location.search).get('v');
  useEffect(() => { api(`/api/ops/estimates/${encodeURIComponent(v ?? id)}/proposal${v ? '?exact=1' : ''}`).then(setD).catch(e => setErr(e.message)); }, [id]);
  if (err) return <div className="empty"><h1>{err}</h1><Link to="/estimates">Back to estimates</Link></div>;
  if (!d) return <Skeleton rows={8} />;
  const e = d.estimate;
  return <>
    <div className="row noprint" style={{ marginBottom: 12, gap: 8 }}><Link to={`/estimates/${e.number}`}>Back to {e.number}</Link><span style={{ flex: 1 }} /><button className="btn sm" onClick={() => print()}>Print or save as PDF</button></div>
    {!['approved', 'sent', 'awarded'].includes(e.status) && <p className="small noprint" style={{ marginTop: 0 }}><span className="pill amber">Draft</span> This bid is not approved yet. The proposal shows what the customer would see.</p>}
    <article className="sheet proposal">
      <div className="sheet-b">
        <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
          <div style={{ flex: 1 }}><h1 style={{ margin: 0 }}>{d.company.name}</h1>{d.company.address && <div className="small mute">{d.company.address}</div>}{d.company.phone && <div className="small mute">{d.company.phone}</div>}</div>
          <div style={{ textAlign: 'right' }}><div className="small mute">Proposal</div><b className="mono">{e.number}-{e.version}</b><div className="small mute">Valid {d.valid_days} days</div></div>
        </div>
        <h2 style={{ marginTop: 20 }}>{e.name}</h2>
        <div className="small">For {e.customer} · {dayLabel(e.start_date, { month: 'long', day: 'numeric' })} to {dayLabel(e.end_date, { month: 'long', day: 'numeric', year: 'numeric' })} · {e.shifts === 'day_night' ? 'day and night shifts' : 'day shift'}, {e.hours_per_shift} hours</div>
        {e.scope && <p style={{ whiteSpace: 'pre-wrap' }}>{e.scope}</p>}
      </div>
      <table className="log">
        <thead><tr><th>Item</th><th className="n">Qty</th><th className="n">Days</th><th className="n">Rate</th><th className="n">Amount</th></tr></thead>
        <tbody>{d.sections.flatMap((sec: any) => [
          <tr key={sec.category} className="grp"><td colSpan={4}><b>{sec.label}</b></td><td className="n"><b>{cad(sec.price)}</b></td></tr>,
          ...sec.rows.map((r: any, i: number) => <tr key={sec.category + i}><td>{r.label}</td><td className="n">{Number(r.qty).toLocaleString("en-CA")}</td><td className="n">{r.days}</td><td className="n">{r.rate != null ? `${cad2(r.rate)}/${r.uom}` : '—'}</td><td className="n">{cad(r.price)}</td></tr>)])}</tbody>
        <tfoot>{amountsIn() && <tr><td colSpan={5} className="tiny mute">{amountsIn()}</td></tr>}<tr><td colSpan={4}><b>Total{tw(' before GST') && `,${tw(' before GST')}`}</b></td><td className="n"><b>{cad(d.price)}</b></td></tr></tfoot>
      </table>
      <div className="sheet-b tiny mute">Hourly rates are for straight time up to {e.ot_after} hours a shift; hours past that are billed at {e.ot_bill} times{e.dt_after > 0 ? `, and past ${e.dt_after} hours at ${e.dt_bill} times` : ''}. Quantities are the plan; the work is billed on approved work orders at these rates.{tw(' GST extra.')}</div>
    </article>
  </>;
}
