// Projects (large-project companies: turnarounds, shutdowns, maintenance programs). The list shows every project with
// today's people and units needed against assigned. A project page shows one day's staffing by shift, the short days
// across the whole project, the budget (baseline as awarded, current, spent, forecast with the method), its jobs, the
// people assigned directly and what it needs. Server: worker/src/ops/projects.ts. Money shows for owner and office only.
import { cash0, sym } from '../../../worker/src/ops/currency';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import { toast, toastErr, Skeleton, Link, NameLink, useRoute } from '../ui';
import { useMeta, can, dayLabel, typeLabel, JOB_STATUS, roleWord } from '../ops';
import { EditedMark } from '../history';
import { ProjectMasterList } from './MasterTickets';
import { ProjectRoster, FillDialog, StretchExtras } from './Roster';
import { NewPoDialog } from './Purchasing';

const cad = (n: number | null | undefined) => n == null ? '—' : cash0(n);
const shortDay = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const ROLE_LABEL: Record<string, string> = { supervisor: 'Supervisors', operator: 'Operators', get swamper() { return roleWord('swamper', true); }, labourer: 'Labourers' };
const PEOPLE_ROLES = ['supervisor', 'operator', 'swamper', 'labourer'];
const STATUS_TONE: Record<string, string> = { planned: 'amber', active: 'blue', closed: '' };
const STATUS_LABEL: Record<string, string> = { planned: 'Planned', active: 'Active', closed: 'Closed' };
const CAT_LABEL: Record<string, string> = { labour: 'Labour', equipment: 'Equipment', rentals: 'Rentals', other: 'Other' };

export function Modal({ title, onClose, children, foot }: { title: string; onClose: () => void; children: React.ReactNode; foot?: React.ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  return createPortal(<div className="modal-back" onClick={onClose}><div className="modal" role="dialog" aria-label={title} onClick={e => e.stopPropagation()}>
    <div className="panel-h"><h2>{title}</h2><span style={{ flex: 1 }} /><button className="x" aria-label="Close" onClick={onClose}>×</button></div>
    <div className="panel-b stack" style={{ overflowY: 'auto' }}>{children}</div>
    {foot && <div className="panel-f">{foot}</div>}
  </div></div>, document.body);
}

/** "12 of 14" with the shortfall called out. */
function Fill({ s, noun }: { s: { needed: number; assigned: number; short: number } | null; noun: string }) {
  if (!s) return <span className="mute">—</span>;
  if (!s.needed && !s.assigned) return <span className="mute">None planned</span>;
  if (!s.needed) return <span><b className="mono">{s.assigned}</b><span className="mute"> on, none planned</span></span>;
  return <span><b className="mono">{s.assigned}</b><span className="mute"> of {s.needed} {noun}</span>{s.short > 0 && <span className="pill red" style={{ marginLeft: 6 }}>{s.short} short</span>}</span>;
}

export default function Projects() {
  const { meta } = useMeta();
  const { go } = useRoute();
  const [d, setD] = useState<any>(null);
  const [adding, setAdding] = useState(false);
  const load = () => api('/api/ops/projects').then(setD).catch(e => toastErr(e.message));
  useEffect(() => { load(); }, []);
  if (!meta) return null;
  if (!d) return <Skeleton rows={6} />;
  const rows: any[] = d.projects;
  const open = rows.filter(p => p.status !== 'closed');
  const sum = (k: 'people' | 'units', f: 'needed' | 'assigned' | 'short') => open.reduce((n, p) => n + (p[k]?.[f] ?? 0), 0);
  return (
    <>
      <div className="head">
        <div><h1>Projects</h1><p>Turnarounds, shutdowns and maintenance programs: many jobs over weeks, with what each day needs against who is on it, and the budget against what is spent.</p></div>
        {can(meta, 'projects.write') && <div className="row"><button className="btn sm" onClick={() => setAdding(true)}>New project</button></div>}
      </div>
      <div className="kpis">
        <div className="kpi"><b>{open.length}</b><span>open projects</span></div>
        <div className={`kpi ${sum('people', 'short') ? 'red' : ''}`}><b>{sum('people', 'assigned')} / {sum('people', 'needed')}</b><span>people on today{sum('people', 'short') ? `, ${sum('people', 'short')} short` : ''}</span></div>
        <div className={`kpi ${sum('units', 'short') ? 'red' : ''}`}><b>{sum('units', 'assigned')} / {sum('units', 'needed')}</b><span>units on today{sum('units', 'short') ? `, ${sum('units', 'short')} short` : ''}</span></div>
      </div>
      <div className="sheet">
        {rows.length === 0 ? <div className="empty">
          <h2 style={{ marginBottom: 6 }}>No projects yet</h2>
          <p>A project groups the jobs for one turnaround, shutdown or program, says how many people and units each shift needs, and keeps its budget.</p>
          {can(meta, 'projects.write') && <button className="btn sm" onClick={() => setAdding(true)}>Set up the first project</button>}
        </div> : <>
          <div className="scroll-x proj-table"><table className="log">
            <thead><tr><th>Project</th><th>Customer</th><th>Dates</th><th>People today</th><th>Units today</th><th className="n">Jobs</th></tr></thead>
            <tbody>{rows.map(p => <tr key={p.id} className="click" onClick={() => go(`/projects/${p.number}`)}>
              <td><div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><span className="mono small">{p.number}</span><span className={`pill ${STATUS_TONE[p.status] ?? ''}`}>{STATUS_LABEL[p.status] ?? p.status}</span></div><b>{p.name}</b><div className="tiny mute">{p.kind_label}{p.shifts === 'day_night' ? ' · days and nights' : ' · days'}</div></td>
              <td><NameLink to={`/customers/${p.customer_id}`}>{p.customer}</NameLink></td>
              <td className="small">{shortDay(p.start_date)} to {shortDay(p.end_date)}{p.staffing_day !== d.today && p.status !== 'closed' && <div className="tiny mute">counts for {shortDay(p.staffing_day)}</div>}</td>
              <td className="small"><Fill s={p.people} noun="" /></td>
              <td className="small"><Fill s={p.units} noun="" /></td>
              <td className="n">{p.jobs}</td>
            </tr>)}</tbody>
          </table></div>
          <div className="proj-cards">{rows.map(p => <Link key={p.id} to={`/projects/${p.number}`} className="proj-card">
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><span className="mono small">{p.number}</span><span className={`pill ${STATUS_TONE[p.status] ?? ''}`}>{STATUS_LABEL[p.status] ?? p.status}</span><span className="tiny mute">{p.kind_label}</span></div>
            <b>{p.name}</b>
            <div className="small mute">{p.customer} · {shortDay(p.start_date)} to {shortDay(p.end_date)}</div>
            {p.status !== 'closed' && <div className="small">People <Fill s={p.people} noun="" /> · Units <Fill s={p.units} noun="" /></div>}
          </Link>)}</div>
        </>}
      </div>
      {adding && <ProjectDialog onClose={() => setAdding(false)} onDone={(num) => { setAdding(false); go(`/projects/${num}`); }} />}
    </>
  );
}

function ProjectDialog({ project, onClose, onDone }: { project?: any; onClose: () => void; onDone: (number: string) => void }) {
  const { meta } = useMeta();
  const [custs, setCusts] = useState<any[]>([]);
  const [f, setF] = useState<any>(() => project ? { ...project } : { kind: 'turnaround', status: 'planned', shifts: 'day', start_date: meta?.today, end_date: meta?.today, budget: {} });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!project) api('/api/ops/customers').then(r => setCusts(r.customers)).catch(() => {}); }, []);
  const set = (k: string) => (e: any) => setF((x: any) => ({ ...x, [k]: e.target.value }));
  const setB = (k: string) => (e: any) => setF((x: any) => ({ ...x, budget: { ...x.budget, [k]: e.target.value } }));
  const save = async () => {
    setBusy(true);
    try {
      const json = { ...f, contract_value: Number(String(f.contract_value ?? '').replace(/[$,\s]/g, '')) || 0, budget: Object.fromEntries(Object.entries(f.budget ?? {}).map(([k, v]) => [k, Number(String(v).replace(/[$,\s]/g, '')) || 0])) };
      if (project) { await api(`/api/ops/projects/${project.id}`, { method: 'PATCH', json }); toast(`${project.number} saved.`); onDone(project.number); }
      else { const r = await api('/api/ops/projects', { method: 'POST', json }); toast(`${r.number} set up.`); onDone(r.number); }
    } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  };
  const money = can(meta, 'billing');
  return <Modal title={project ? `Edit ${project.number}` : 'New project'} onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" disabled={busy} onClick={save}>{project ? 'Save' : 'Set up project'}</button></>}>
    <div className="field"><label htmlFor="pj-name">Name</label><input id="pj-name" className="input" value={f.name ?? ''} onChange={set('name')} placeholder="Spring turnaround, Unit 2" /></div>
    {!project && <div className="field"><label htmlFor="pj-cust">Customer</label><select id="pj-cust" className="select" value={f.customer_id ?? ''} onChange={set('customer_id')}><option value="">Pick a customer</option>{custs.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>}
    <div className="two">
      <div className="field"><label htmlFor="pj-kind">Kind</label><select id="pj-kind" className="select" value={f.kind} onChange={set('kind')}><option value="turnaround">Turnaround</option><option value="shutdown">Shutdown</option><option value="maintenance">Maintenance</option><option value="program">Program</option></select></div>
      <div className="field"><label htmlFor="pj-status">Status</label><select id="pj-status" className="select" value={f.status} onChange={set('status')}><option value="planned">Planned</option><option value="active">Active</option><option value="closed">Closed</option></select></div>
    </div>
    <div className="two">
      <div className="field"><label htmlFor="pj-from">Starts</label><input id="pj-from" type="date" className="input" value={f.start_date ?? ''} onChange={set('start_date')} /></div>
      <div className="field"><label htmlFor="pj-to">Ends</label><input id="pj-to" type="date" className="input" value={f.end_date ?? ''} onChange={set('end_date')} /></div>
    </div>
    <div className="two">
      <div className="field"><label htmlFor="pj-shifts">Shifts</label><select id="pj-shifts" className="select" value={f.shifts} onChange={set('shifts')}><option value="day">Days only</option><option value="day_night">Days and nights</option></select></div>
      <div className="field"><label htmlFor="pj-po">Customer PO</label><input id="pj-po" className="input" value={f.po ?? ''} onChange={set('po')} /></div>
    </div>
    {money && <div className="field"><label htmlFor="pj-cv">Contract value</label><input id="pj-cv" className="input" inputMode="decimal" value={f.contract_value ?? ''} onChange={set('contract_value')} placeholder={cash0(0)} /></div>}
    {money && !project && <><div className="small"><b>Budget as awarded</b> <span className="mute">(kept as the baseline; changes later need a reason)</span></div>
      <div className="two">{['labour', 'equipment', 'rentals', 'other'].map(k => <div key={k} className="field"><label htmlFor={`pj-b-${k}`}>{CAT_LABEL[k]}</label><input id={`pj-b-${k}`} className="input" inputMode="decimal" value={f.budget?.[k] ?? ''} onChange={setB(k)} placeholder={cash0(0)} /></div>)}</div></>}
    <div className="field"><label htmlFor="pj-notes">Notes</label><textarea id="pj-notes" className="input" rows={2} value={f.notes ?? ''} onChange={set('notes')} /></div>
  </Modal>;
}

export function ProjectPage({ id }: { id: string }) {
  const { meta } = useMeta();
  const [day, setDay] = useState<string | null>(() => new URLSearchParams(location.search).get('day'));
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [dlg, setDlg] = useState<null | 'edit' | 'need' | 'crew' | 'job' | 'change' | 'po' | { budget: any } | { fill: any } | { stretch: any } | { decide: any }>(null);
  const [bump, setBump] = useState(0);
  const load = () => { setBump(n => n + 1); return api(`/api/ops/projects/${encodeURIComponent(id)}${day ? `?day=${day}` : ''}`).then(x => { setD(x); setErr(''); }).catch(e => setErr(e.message)); };
  useEffect(() => { load(); }, [id, day]);
  const pick = (x: string) => { history.replaceState(null, '', `/projects/${id}?day=${x}`); setDay(x); };
  if (err) return <div className="empty"><h1>{err}</h1><Link to="/projects">Back to projects</Link></div>;
  if (!d || !meta) return <Skeleton rows={8} />;
  const p = d.project, s = d.staffing, m = d.money;
  const w = can(meta, 'projects.write');
  const del = async (url: string, msg: string) => { try { await api(url, { method: 'DELETE' }); toast(msg); load(); } catch (e: any) { toastErr(e.message); } };
  const offJob = async (j: any) => { if (!confirm(`Take ${j.number} off ${p.number}? The job itself stays.`)) return; try { await api(`/api/ops/projects/${p.id}/jobs`, { method: 'POST', json: { job_id: j.id, remove: true } }); toast(`${j.number} taken off the project.`); load(); } catch (e: any) { toastErr(e.message); } };
  const shortDays = d.days.filter((x: any) => x.people_short || x.units_short);
  const what = (r: any) => r.kind === 'units' ? typeLabel(meta.types, r.what) : ROLE_LABEL[r.what] ?? r.what;
  const shifts = p.shifts === 'day_night' ? ['day', 'night'] : ['day'];
  const needText = (n: any) => n.kind === 'units' ? `${n.qty} × ${typeLabel(meta.types, n.what)}` : `${n.qty} ${n.qty === 1 ? n.what : (ROLE_LABEL[n.what] ?? n.what).toLowerCase()}`;
  return (
    <>
      <div className="ent-head">
        <div style={{ flex: 1, minWidth: 260 }}>
          <div className="crumb"><Link to="/projects">Projects</Link> / <Link to={`/customers/${p.customer_id}`}>{p.customer}</Link></div>
          <div className="row wrap"><h1>{p.number}</h1><span className={`pill ${STATUS_TONE[p.status] ?? ''}`}>{STATUS_LABEL[p.status] ?? p.status}</span><EditedMark tbl="projects" id={p.id} bump={p.updated_at} current={p} /></div>
          <div style={{ marginTop: 4, fontSize: 16 }}>{p.name}</div>
          <div className="mute small">{p.kind_label} · {dayLabel(p.start_date, { month: 'short', day: 'numeric' })} to {dayLabel(p.end_date, { month: 'short', day: 'numeric', year: 'numeric' })} · {p.shifts === 'day_night' ? 'days and nights' : 'days'}{p.po ? ` · PO ${p.po}` : ''}{p.site_name ? ` · ${p.site_name}` : ''}</div>
          {(d.division || d.estimate) && <div className="mute small">{d.division ? `${d.division.code} ${d.division.name}${d.division.cost_centre ? `, cost centre ${d.division.cost_centre}` : ''}` : ''}{d.division && d.estimate ? ' · ' : ''}{d.estimate && <>awarded from <Link to={`/estimates/${d.estimate.number}`}>{d.estimate.number} v{d.estimate.version}</Link></>}</div>}
        </div>
        {w && <div className="row wrap noprint"><button className="btn ghost sm" onClick={() => setDlg('edit')}>Edit project</button></div>}
      </div>
      {p.notes && <p className="small" style={{ marginTop: 0 }}>{p.notes}</p>}

      <div className="sheet" style={{ marginBottom: 14 }}>
        <div className="sheet-h"><h2>Staffing</h2><span style={{ flex: 1 }} />
          <label className="row small" style={{ gap: 6 }}>Day <input type="date" className="input" style={{ width: 'auto' }} min={p.start_date} max={p.end_date} value={s.day} onChange={e => e.target.value && pick(e.target.value)} /></label>
        </div>
        <div className="sheet-b" style={{ paddingTop: 0 }}>
          <div className="row small" style={{ gap: 16, flexWrap: 'wrap' }}><span>People <Fill s={s.people} noun="" /></span><span>Units <Fill s={s.units} noun="" /></span><span className="mute">{dayLabel(s.day)}</span></div>
          <div className="proj-strip" role="list" aria-label="Short days across the project">
            {d.days.map((x: any) => { const short = x.people_short + x.units_short; return <button key={x.day} role="listitem" className={`${short ? 'short' : 'ok'} ${x.day === s.day ? 'on' : ''} ${x.day === d.today ? 'today' : ''}`} title={`${shortDay(x.day)}: ${short ? `${x.people_short} people and ${x.units_short} units short` : 'fully staffed'}`} aria-label={`${shortDay(x.day)}, ${short ? `${short} short` : 'fully staffed'}`} onClick={() => pick(x.day)} />; })}
          </div>
          <div className="tiny mute">{shortDays.length ? `${shortDays.length} of ${d.days.length} days are short. Red days are short; tap one to see it.` : `Every day of ${d.days.length} is fully staffed for what is planned.`}</div>
        </div>
        {s.rows.length === 0 ? <div className="empty small">Nothing planned for this day yet. {w ? 'Add what the project needs below.' : ''}</div> :
          <div className="scroll-x"><table className="log">
            <thead><tr><th>What</th>{shifts.map(sh => <th key={sh} className="n">{sh === 'day' ? 'Day shift' : 'Night shift'}</th>)}</tr></thead>
            <tbody>{['people', 'units'].flatMap(kind => {
              const names = [...new Set(s.rows.filter((r: any) => r.kind === kind).map((r: any) => r.what))] as string[];
              return names.map(n => <tr key={kind + n}><td>{what({ kind, what: n })}</td>{shifts.map(sh => { const r = s.rows.find((x: any) => x.kind === kind && x.what === n && x.shift === sh); return <td key={sh} className="n">{r ? <><b>{r.assigned}</b><span className="mute">{r.needed ? ` of ${r.needed}` : ' extra'}</span>{r.short > 0 && <span className="pill red" style={{ marginLeft: 6 }}>{r.short} short</span>}</> : <span className="mute">—</span>}</td>; })}</tr>);
            })}</tbody>
          </table></div>}
      </div>

      <div className="sheet" style={{ marginBottom: 14 }}>
        <div className="sheet-h"><h2>Roster</h2><span style={{ flex: 1 }} />{w && <button className="btn ghost sm" onClick={() => setDlg({ fill: { role: 'operator', shift: 'day', from: p.start_date, to: p.end_date, short: 0 } })}>Fill from the bench</button>}</div>
        <ProjectRoster p={p} write={w} bump={bump} typeName={c => typeLabel(meta.types, c)} onFill={x => setDlg({ fill: x })} />
      </div>

      {m && <div className="sheet" style={{ marginBottom: 14 }}>
        <div className="sheet-h"><h2>Budget</h2><span style={{ flex: 1 }} /><span className="tiny mute">day {m.days.elapsed} of {m.days.total}</span></div>
        <div className="scroll-x proj-desk"><table className="log">
          <thead><tr><th>Category</th><th className="n">As awarded</th><th className="n">Current</th><th className="n">Spent to date</th><th className="n">Committed</th><th className="n">Forecast</th><th className="n">Against current</th>{can(meta, 'billing') && w && <th />}</tr></thead>
          <tbody>
            {m.categories.map((c: any) => <tr key={c.category}>
              <td>{CAT_LABEL[c.category]}{c.note && <div className="tiny mute">{c.note}</div>}</td>
              <td className="n">{cad(c.baseline)}</td><td className="n">{cad(c.current)}</td><td className="n">{cad(c.spent)}</td><td className="n">{c.committed ? cad(c.committed) : <span className="mute">—</span>}</td><td className="n">{cad(c.forecast)}</td>
              <td className="n">{c.over > 0 ? <span className="err">{cad(c.over)} over</span> : <span className="mute">{cad(-c.over)} under</span>}</td>
              {can(meta, 'billing') && w && <td><button className="btn ghost sm" onClick={() => setDlg({ budget: c })}>Change</button></td>}
            </tr>)}
            <tr><td><b>Total</b></td><td className="n"><b>{cad(m.total.baseline)}</b></td><td className="n"><b>{cad(m.total.current)}</b></td><td className="n"><b>{cad(m.total.spent)}</b></td><td className="n"><b>{cad(m.total.committed)}</b></td><td className="n"><b>{cad(m.total.forecast)}</b></td><td className="n">{m.total.forecast > m.total.current ? <b className="err">{cad(m.total.forecast - m.total.current)} over</b> : <span className="mute">{cad(m.total.current - m.total.forecast)} under</span>}</td>{can(meta, 'billing') && w && <td />}</tr>
          </tbody>
        </table></div>
        <div className="proj-phone">{[...m.categories, { category: 'total', ...m.total, over: m.total.forecast - m.total.current }].map((c: any) => <div key={c.category} className="sheet-b" style={{ borderTop: '1px solid var(--rule-2)' }}>
          <div className="row" style={{ gap: 8 }}><b style={{ flex: 1 }}>{c.category === 'total' ? 'Total' : CAT_LABEL[c.category]}</b>{c.over > 0 ? <span className="err small">{cad(c.over)} over</span> : <span className="mute small">{cad(-c.over)} under</span>}{c.category !== 'total' && can(meta, 'billing') && w && <button className="btn ghost sm" onClick={() => setDlg({ budget: c })}>Change</button>}</div>
          <div className="proj-nums small"><span><i>As awarded</i>{cad(c.baseline)}</span><span><i>Current</i>{cad(c.current)}</span><span><i>Spent</i>{cad(c.spent)}</span><span><i>Forecast</i>{cad(c.forecast)}</span>{c.committed > 0 && <span><i>Committed</i>{cad(c.committed)}</span>}</div>
          {c.note && <div className="tiny mute">{c.note}</div>}
        </div>)}</div>
        <div className="sheet-b small">
          {m.contract_value > 0 && <div>Contract {cad(m.contract_value)}{m.changes?.approved ? ` (with ${m.changes.approved} approved change order${m.changes.approved === 1 ? '' : 's'})` : ''} · margin as awarded {m.margin_baseline ?? '—'}% · margin at forecast <b className={m.margin_forecast != null && m.margin_baseline != null && m.margin_forecast < m.margin_baseline ? 'err' : ''}>{m.margin_forecast ?? '—'}%</b></div>}
          <div>Earned so far {cad(m.earned)} from {m.tickets} work orders · billed {cad(m.billed)} · {m.progress}% of forecast cost spent{m.purchasing?.unbilled > 0.5 ? <> · <span className="err">{cad(m.purchasing.unbilled)} billable purchases not on a master work order</span></> : null}</div>
          <p className="tiny mute" style={{ margin: '6px 0 0' }}>{m.method}</p>
        </div>
      </div>}

      {d.changes && <div className="sheet" style={{ marginBottom: 14 }}>
        <div className="sheet-h"><h2>Change orders</h2><span className="tiny mute">{d.changes.length}</span><span style={{ flex: 1 }} />{d.can?.change && <button className="btn ghost sm" onClick={() => setDlg('change')}>Request a change</button>}</div>
        {d.changes.length === 0 ? <div className="empty small">No changes since award. Scope the customer adds or takes away goes here; approved, it moves the current budget and the contract value, and the baseline stays as awarded.</div> :
          d.changes.map((co: any) => <div key={co.id} className="sheet-b row" style={{ borderTop: '1px solid var(--rule-2)', gap: 8, alignItems: 'flex-start' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><b>{co.number}</b><span>{co.title}</span><span className={`pill ${co.status === 'approved' ? 'green' : co.status === 'pending' ? 'amber' : ''}`}>{co.status === 'pending' ? 'Waiting for a decision' : co.status === 'approved' ? 'Approved' : 'Turned down'}</span></div>
              <div className="tiny mute">Price {co.price >= 0 ? '+' : '−'}{cad(Math.abs(co.price))} · cost {Object.entries(co.amounts).map(([k2, v]: any) => `${CAT_LABEL[k2] ?? k2} ${v >= 0 ? '+' : '−'}${cad(Math.abs(v))}`).join(', ') || 'no change'}{co.customer_ref ? ` · customer ref ${co.customer_ref}` : ''} · asked by {co.requested_by}{co.decided_by ? `, decided by ${co.decided_by}` : ''}</div>
              {(co.reason || co.decide_note) && <div className="tiny">{co.reason}{co.decide_note ? ` Decision: ${co.decide_note}` : ''}</div>}
            </div>
            {co.status === 'pending' && d.can?.decide && <button className="btn ghost sm" onClick={() => setDlg({ decide: co })}>Decide</button>}
          </div>)}
      </div>}

      {d.purchase_orders && <div className="sheet" style={{ marginBottom: 14 }}>
        <div className="sheet-h"><h2>Purchase orders</h2><span className="tiny mute">{d.purchase_orders.length}</span><span style={{ flex: 1 }} />{d.can?.purchase && <button className="btn ghost sm" onClick={() => setDlg('po')}>New purchase order</button>}</div>
        {d.purchase_orders.length === 0 ? <div className="empty small">No purchase orders for this project.</div> :
          d.purchase_orders.map((po: any) => <div key={po.id} className="sheet-b row" style={{ borderTop: '1px solid var(--rule-2)', gap: 8 }}>
            <div style={{ flex: 1 }}><Link to={`/purchasing/${po.number}`}>{po.number}</Link> <span className="small">{po.supplier ?? 'supplier not picked'}</span> <span className="tiny mute">{po.status} · {cad(po.total)}</span></div>
          </div>)}
        {m?.purchasing?.flags?.length > 0 && <ul className="ctl-flags" style={{ margin: '0 16px 10px' }}>{m.purchasing.flags.map((f: any, i: number) => <li key={i}>{f.po} {f.text}</li>)}</ul>}
      </div>}

      {can(meta, 'master') && <div className="sheet" style={{ marginBottom: 14 }}>
        <div className="sheet-h"><h2>Master work orders</h2><span style={{ flex: 1 }} /><span className="tiny mute">one per day and shift</span></div>
        <ProjectMasterList project={p.number} />
      </div>}

      <div className="sheet" style={{ marginBottom: 14 }}>
        <div className="sheet-h"><h2>Jobs</h2><span className="tiny mute">{d.jobs.length}</span><span style={{ flex: 1 }} />{w && can(meta, 'jobs.write') && <button className="btn ghost sm" onClick={() => setDlg('job')}>Add a job</button>}</div>
        {d.jobs.length === 0 ? <div className="empty small">No jobs on this project yet. Put the customer's jobs inside these dates on it.</div> :
          <><div className="scroll-x proj-desk"><table className="log">
            <thead><tr><th>Job</th><th>Date</th><th>Units</th><th>Status</th>{w && <th />}</tr></thead>
            <tbody>{d.jobs.map((j: any) => { const st = JOB_STATUS[j.status] ?? { label: j.status, tone: '' }; return <tr key={j.id}>
              <td><Link to={`/jobs/${j.number}`}>{j.number}</Link><div className="small">{j.title}</div></td>
              <td className="small">{shortDay(j.req_date)}</td><td className="small">{j.units || <span className="mute">none booked</span>}</td>
              <td><span className={`pill ${st.tone}`}>{st.label}</span></td>
              {w && <td><button className="btn ghost sm" onClick={() => offJob(j)}>Take off</button></td>}
            </tr>; })}</tbody>
          </table></div>
          <div className="proj-phone">{d.jobs.map((j: any) => { const st = JOB_STATUS[j.status] ?? { label: j.status, tone: '' }; return <div key={j.id} className="sheet-b row" style={{ borderTop: '1px solid var(--rule-2)', gap: 8, alignItems: 'flex-start' }}>
            <div style={{ flex: 1, minWidth: 0 }}><div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><Link to={`/jobs/${j.number}`}>{j.number}</Link><span className={`pill ${st.tone}`}>{st.label}</span></div><div className="small">{j.title}</div><div className="tiny mute">{shortDay(j.req_date)} · {j.units || 'no units booked'}</div></div>
            {w && <button className="btn ghost sm" onClick={() => offJob(j)}>Take off</button>}
          </div>; })}</div></>}
      </div>

      <div className="proj-two">
        <div className="sheet" style={{ marginBottom: 14 }}>
          <div className="sheet-h"><h2>What it needs</h2><span style={{ flex: 1 }} />{w && <button className="btn ghost sm" onClick={() => setDlg('need')}>Add a need</button>}</div>
          {d.needs.length === 0 ? <div className="empty small">Nothing planned. Say how many people by role and units by type each shift needs.</div> :
            d.needs.map((n: any) => <div key={n.id} className="sheet-b row" style={{ borderTop: '1px solid var(--rule-2)', gap: 8 }}>
              <div style={{ flex: 1 }}><b>{needText(n)}</b> <span className="small mute">{n.shift === 'night' ? 'nights' : 'days'}</span><div className="tiny mute">{shortDay(n.start_date)} to {shortDay(n.end_date)}</div></div>
              {w && <button className="btn ghost sm" aria-label={`Remove ${needText(n)}`} onClick={() => del(`/api/ops/projects/${p.id}/needs/${n.id}`, 'Need removed.')}>Remove</button>}
            </div>)}
        </div>
        <div className="sheet" style={{ marginBottom: 14 }}>
          <div className="sheet-h"><h2>People on the project</h2><span className="tiny mute">{d.crew.length}</span><span style={{ flex: 1 }} />{w && <button className="btn ghost sm" onClick={() => setDlg('crew')}>Assign a person</button>}</div>
          <p className="tiny mute" style={{ margin: '0 16px 8px' }}>Supervisors and hands who are not on a vehicle. Teams on vehicles count from the board.</p>
          {d.crew.length === 0 ? <div className="empty small">No one assigned directly.</div> :
            d.crew.map((c: any) => <div key={c.id} className="sheet-b row" style={{ borderTop: '1px solid var(--rule-2)', gap: 8 }}>
              <div style={{ flex: 1 }}><Link to={`/people/${c.person_id}`}>{c.name}</Link> <span className="small mute">{c.role}, {c.shift === 'night' ? 'nights' : 'days'}</span><div className="tiny mute">{shortDay(c.start_date)} to {shortDay(c.end_date)}{c.rot_on ? ` · ${c.rot_on} on, ${c.rot_off} off` : ''}{c.mob_days || c.demob_days ? ` · travel ${c.mob_days} in, ${c.demob_days} out` : ''}{c.note ? ` · ${c.note}` : ''}</div></div>
              {w && <button className="btn ghost sm" aria-label={`Change ${c.name}'s dates`} onClick={() => setDlg({ stretch: c })}>Change</button>}
              {w && <button className="btn ghost sm" aria-label={`Take ${c.name} off`} onClick={() => del(`/api/ops/projects/${p.id}/crew/${c.id}`, `${c.name} taken off the project.`)}>Take off</button>}
            </div>)}
        </div>
      </div>

      {dlg === 'edit' && <ProjectDialog project={p} onClose={() => setDlg(null)} onDone={() => { setDlg(null); load(); }} />}
      {dlg === 'need' && <NeedDialog p={p} onClose={() => setDlg(null)} onDone={() => { setDlg(null); load(); }} />}
      {dlg === 'crew' && <CrewDialog p={p} onClose={() => setDlg(null)} onDone={() => { setDlg(null); load(); }} />}
      {dlg === 'job' && <JobDialog p={p} have={d.jobs} onClose={() => setDlg(null)} onDone={() => { setDlg(null); load(); }} />}
      {dlg && typeof dlg === 'object' && 'fill' in dlg && <FillDialog p={p} init={dlg.fill} Modal={Modal} onClose={() => setDlg(null)} onDone={() => { setDlg(null); load(); }} />}
      {dlg && typeof dlg === 'object' && 'stretch' in dlg && <CrewDialog p={p} row={dlg.stretch} onClose={() => setDlg(null)} onDone={() => { setDlg(null); load(); }} />}
      {dlg === 'change' && <ChangeDialog p={p} onClose={() => setDlg(null)} onDone={() => { setDlg(null); load(); }} />}
      {dlg === 'po' && <NewPoDialog project={p} onClose={() => setDlg(null)} onDone={(n) => { location.href = `/purchasing/${n}`; }} />}
      {dlg && typeof dlg === 'object' && 'decide' in dlg && <DecideDialog p={p} co={dlg.decide} onClose={() => setDlg(null)} onDone={() => { setDlg(null); load(); }} />}
      {dlg && typeof dlg === 'object' && 'budget' in dlg && <BudgetDialog p={p} c={dlg.budget} onClose={() => setDlg(null)} onDone={() => { setDlg(null); load(); }} />}
    </>
  );
}

function Dates({ p, f, set }: { p: any; f: any; set: (k: string) => (e: any) => void }) {
  return <div className="two">
    <div className="field"><label htmlFor="dl-from">From</label><input id="dl-from" type="date" className="input" min={p.start_date} max={p.end_date} value={f.start_date} onChange={set('start_date')} /></div>
    <div className="field"><label htmlFor="dl-to">To</label><input id="dl-to" type="date" className="input" min={p.start_date} max={p.end_date} value={f.end_date} onChange={set('end_date')} /></div>
  </div>;
}
function useForm(init: any) { const [f, setF] = useState<any>(init); return { f, set: (k: string) => (e: any) => setF((x: any) => ({ ...x, [k]: e.target.value })), setF }; }
async function post(url: string, json: any, ok: string, done: () => void) { try { await api(url, { method: 'POST', json }); toast(ok); done(); } catch (e: any) { toastErr(e.message); } }

function NeedDialog({ p, onClose, onDone }: { p: any; onClose: () => void; onDone: () => void }) {
  const { meta } = useMeta();
  const { f, set } = useForm({ kind: 'people', what: 'operator', shift: 'day', qty: '1', start_date: p.start_date, end_date: p.end_date });
  const opts = f.kind === 'units' ? (meta?.types ?? []).map(t => [t.code, t.label]) : PEOPLE_ROLES.map(r => [r, ROLE_LABEL[r]]);
  const what = opts.some(o => o[0] === f.what) ? f.what : opts[0]?.[0] ?? '';
  return <Modal title="Add a need" onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" onClick={() => post(`/api/ops/projects/${p.id}/needs`, { ...f, what }, 'Need added.', onDone)}>Add</button></>}>
    <div className="two">
      <div className="field"><label htmlFor="nd-kind">Kind</label><select id="nd-kind" className="select" value={f.kind} onChange={set('kind')}><option value="people">People</option><option value="units">Units</option></select></div>
      <div className="field"><label htmlFor="nd-what">{f.kind === 'units' ? 'Unit type' : 'Role'}</label><select id="nd-what" className="select" value={what} onChange={set('what')}>{opts.map(o => <option key={o[0]} value={o[0]}>{o[1]}</option>)}</select></div>
    </div>
    <div className="two">
      <div className="field"><label htmlFor="nd-qty">How many</label><input id="nd-qty" className="input" inputMode="numeric" value={f.qty} onChange={set('qty')} /></div>
      <div className="field"><label htmlFor="nd-shift">Shift</label><select id="nd-shift" className="select" value={f.shift} onChange={set('shift')}><option value="day">Day</option>{p.shifts === 'day_night' && <option value="night">Night</option>}</select></div>
    </div>
    <Dates p={p} f={f} set={set} />
  </Modal>;
}

function CrewDialog({ p, row, onClose, onDone }: { p: any; row?: any; onClose: () => void; onDone: () => void }) {
  const [people, setPeople] = useState<any[] | null>(null);
  const { f, set } = useForm(row ? { person_id: row.person_id, role: row.role, shift: row.shift, start_date: row.start_date, end_date: row.end_date, rot_on: row.rot_on || '', rot_off: row.rot_off || '', mob_days: row.mob_days ?? 0, demob_days: row.demob_days ?? 0, reason: row.note ?? '' }
    : { person_id: '', role: 'supervisor', shift: 'day', start_date: p.start_date, end_date: p.end_date, rot_on: '', rot_off: '', mob_days: 0, demob_days: 0, reason: '' });
  useEffect(() => { if (!row) api('/api/ops/people').then(r => setPeople(r.people.filter((x: any) => x.status !== 'inactive'))).catch(e => toastErr(e.message)); }, []);
  const save = async () => {
    try {
      const r = row ? await api(`/api/ops/projects/${p.id}/crew/${row.id}`, { method: 'PATCH', json: f }) : await api(`/api/ops/projects/${p.id}/crew`, { method: 'POST', json: f });
      toast(r.warnings?.length ? r.warnings.join(' ') : row ? 'Changed.' : 'Assigned.'); onDone();
    } catch (e: any) { toastErr(e.message); }
  };
  return <Modal title={row ? `Change ${row.name} on ${p.number}` : `Assign a person to ${p.number}`} onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" disabled={!f.person_id} onClick={save}>{row ? 'Save' : 'Assign'}</button></>}>
    {!row && <div className="field"><label htmlFor="cr-person">Person</label><select id="cr-person" className="select" value={f.person_id} onChange={set('person_id')}><option value="">{people ? 'Pick a person' : 'Loading…'}</option>{(people ?? []).map(x => <option key={x.id} value={x.id}>{x.name}{x.position ? `, ${x.position}` : ''}</option>)}</select></div>}
    <div className="two">
      <div className="field"><label htmlFor="cr-role">Role on the project</label><select id="cr-role" className="select" value={f.role} onChange={set('role')}>{PEOPLE_ROLES.map(r => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}</select></div>
      <div className="field"><label htmlFor="cr-shift">Shift</label><select id="cr-shift" className="select" value={f.shift} onChange={set('shift')}><option value="day">Day</option>{p.shifts === 'day_night' && <option value="night">Night</option>}</select></div>
    </div>
    <Dates p={p} f={f} set={set} />
    <StretchExtras f={f} set={set} />
    <p className="tiny mute" style={{ margin: 0 }}>Refused if they are off work, or on another project or job on any working day. Rest days on a rotation are free for other work.</p>
  </Modal>;
}

function JobDialog({ p, have, onClose, onDone }: { p: any; have: any[]; onClose: () => void; onDone: () => void }) {
  const [jobs, setJobs] = useState<any[] | null>(null);
  const [pick, setPick] = useState('');
  useEffect(() => { api(`/api/ops/jobs?from=${p.start_date}&to=${p.end_date}`).then(r => setJobs((r.jobs ?? []).filter((j: any) => j.customer_id === p.customer_id && j.req_date >= p.start_date && j.req_date <= p.end_date && !have.some(h => h.id === j.id)))).catch(e => toastErr(e.message)); }, []);
  return <Modal title={`Add a job to ${p.number}`} onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" disabled={!pick} onClick={() => post(`/api/ops/projects/${p.id}/jobs`, { job_id: pick }, 'Job added to the project.', onDone)}>Add</button></>}>
    <div className="field"><label htmlFor="jb-pick">{p.customer} jobs from {shortDay(p.start_date)} to {shortDay(p.end_date)}</label>
      <select id="jb-pick" className="select" value={pick} onChange={e => setPick(e.target.value)}><option value="">{jobs == null ? 'Loading…' : jobs.length ? 'Pick a job' : 'No other jobs in these dates'}</option>{(jobs ?? []).map(j => <option key={j.id} value={j.id}>{j.number} · {shortDay(j.req_date)} · {j.title}</option>)}</select></div>
    <p className="tiny mute" style={{ margin: 0 }}>Only jobs for this customer inside the project's dates can go on it. A job on another project has to come off that one first.</p>
  </Modal>;
}

function BudgetDialog({ p, c, onClose, onDone }: { p: any; c: any; onClose: () => void; onDone: () => void }) {
  const { f, set } = useForm({ current: String(c.current), note: '' });
  const save = async () => { try { await api(`/api/ops/projects/${p.id}/budget/${c.category}`, { method: 'PUT', json: { current: Number(String(f.current).replace(/[$,\s]/g, '')), note: f.note } }); toast(`${CAT_LABEL[c.category]} budget changed.`); onDone(); } catch (e: any) { toastErr(e.message); } };
  return <Modal title={`Change the ${CAT_LABEL[c.category].toLowerCase()} budget`} onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" onClick={save}>Save change</button></>}>
    <p className="small" style={{ margin: 0 }}>As awarded: <b>{cad(c.baseline)}</b>. That figure stays; this changes the current budget, and the earlier figure is kept.</p>
    <div className="field"><label htmlFor="bg-cur">Current budget</label><input id="bg-cur" className="input" inputMode="decimal" value={f.current} onChange={set('current')} /></div>
    <div className="field"><label htmlFor="bg-note">Why it changed</label><input id="bg-note" className="input" value={f.note} onChange={set('note')} placeholder="Change order 4, extra night staff approved" /></div>
  </Modal>;
}

function ChangeDialog({ p, onClose, onDone }: { p: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<any>({ title: '', reason: '', price: '', customer_ref: '', amounts: {} });
  const set = (k: string) => (e: any) => setF((x: any) => ({ ...x, [k]: e.target.value }));
  const setA = (k: string) => (e: any) => setF((x: any) => ({ ...x, amounts: { ...x.amounts, [k]: e.target.value } }));
  const save = async () => { try { const r = await api(`/api/ops/projects/${p.id}/changes`, { method: 'POST', json: f }); toast(`${r.number} requested.`); onDone(); } catch (e: any) { toastErr(e.message); } };
  return <Modal title={`Change order on ${p.number}`} onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" onClick={save}>Request</button></>}>
    <div className="field"><label htmlFor="co-t">What changed</label><input id="co-t" className="input" value={f.title} onChange={set('title')} placeholder="Extra staff for the second site" /></div>
    <div className="field"><label htmlFor="co-r">Why</label><textarea id="co-r" className="input" rows={2} value={f.reason} onChange={set('reason')} /></div>
    <div className="two">
      <div className="field"><label htmlFor="co-p">Price change (contract)</label><input id="co-p" className="input" inputMode="decimal" value={f.price} onChange={set('price')} placeholder={`+${cash0(0)}, or -${sym().trim()} for scope taken away`} /></div>
      <div className="field"><label htmlFor="co-ref">Customer's change or work order number</label><input id="co-ref" className="input" value={f.customer_ref} onChange={set('customer_ref')} /></div>
    </div>
    <div className="small"><b>Cost budget change</b> <span className="mute">by category</span></div>
    <div className="two">{['labour', 'equipment', 'rentals', 'other'].map(k => <div key={k} className="field"><label htmlFor={`co-${k}`}>{CAT_LABEL[k]}</label><input id={`co-${k}`} className="input" inputMode="decimal" value={f.amounts[k] ?? ''} onChange={setA(k)} placeholder={cash0(0)} /></div>)}</div>
    <p className="tiny mute" style={{ margin: 0 }}>Someone other than you approves it. Approved, the current budget and the contract value move; the baseline stays as awarded.</p>
  </Modal>;
}
function DecideDialog({ p, co, onClose, onDone }: { p: any; co: any; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('');
  const go = async (decision: string) => { try { await api(`/api/ops/projects/${p.id}/changes/${co.id}/decide`, { method: 'POST', json: { decision, note } }); toast(decision === 'approve' ? `${co.number} approved.` : `${co.number} turned down.`); onDone(); } catch (e: any) { toastErr(e.message); } };
  return <Modal title={`${co.number}: ${co.title}`} onClose={onClose} foot={<><button className="btn ghost sm" onClick={() => go('reject')}>Turn down</button><button className="btn sm" onClick={() => go('approve')}>Approve</button></>}>
    <p className="small">Price {co.price >= 0 ? '+' : '−'}{cad(Math.abs(co.price))}. Cost: {Object.entries(co.amounts).map(([k, v]: any) => `${CAT_LABEL[k] ?? k} ${v >= 0 ? '+' : '−'}${cad(Math.abs(v))}`).join(', ') || 'no change'}.</p>
    {co.reason && <p className="small">{co.reason}</p>}
    <div className="field"><label htmlFor="dc-n">Note (needed to turn it down)</label><textarea id="dc-n" className="input" rows={2} value={note} onChange={e => setNote(e.target.value)} /></div>
  </Modal>;
}
