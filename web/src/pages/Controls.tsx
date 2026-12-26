// Project controls across the company: contract, budget as awarded and now, spent, committed, forecast at completion,
// margin, earned and billed, per project and in total, by division, with what needs a look. CSV for the accountant.
// Divisions and cost centres are set up here (owner and office). Server: worker/src/ops/controls.ts, divisions.ts.
import { cash0, sym } from '../../../worker/src/ops/currency';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { toast, toastErr, Skeleton, Link, useRoute } from '../ui';
import { useMeta, can } from '../ops';
import { Modal } from './Projects';

const cad = (n: number | null | undefined) => n == null ? '—' : cash0(n);
const k = (n: number) => Math.abs(n) >= 1e6 ? `${sym()}${(n / 1e6).toFixed(2)}M` : `${cash0(n / 1000)}k`;
const STATUS_LABEL: Record<string, string> = { planned: 'Planned', active: 'Active', closed: 'Closed' };

export default function Controls() {
  const { meta } = useMeta(); const { go } = useRoute();
  const [div, setDiv] = useState(() => new URLSearchParams(location.search).get('division') ?? '');
  const [d, setD] = useState<any>(null); const [divs, setDivs] = useState(false);
  const load = () => api(`/api/ops/controls${div ? `?division=${encodeURIComponent(div)}` : ''}`).then(setD).catch(e => toastErr(e.message));
  useEffect(() => { load(); }, [div]);
  if (!meta) return null;
  if (!d) return <Skeleton rows={6} />;
  const T = d.totals;
  const pickDiv = (v: string) => { history.replaceState(null, '', `/controls${v ? `?division=${v}` : ''}`); setDiv(v); };
  const flagged = d.projects.filter((p: any) => p.flags.length);
  return <>
    <div className="head">
      <div><h1>Project controls</h1><p>Every project's money in one place: budget as awarded and now, spent, committed, forecast at completion and margin, with earned and billed. The same numbers as each project page.</p></div>
      <div className="row wrap">
        {d.divisions.length > 0 && !d.scoped && <select className="select" aria-label="Division" style={{ width: 'auto' }} value={div} onChange={e => pickDiv(e.target.value)}><option value="">All divisions</option>{d.divisions.map((x: any) => <option key={x.id} value={x.id}>{x.code} {x.name}</option>)}</select>}
        {d.scoped && <span className="pill">{d.divisions[0]?.code} {d.divisions[0]?.name}</span>}
        <a className="btn ghost sm" href={`/api/ops/controls?format=csv${div ? `&division=${div}` : ''}`} download>CSV</a>
        {can(meta, 'divisions') && <button className="btn ghost sm" onClick={() => setDivs(true)}>Divisions</button>}
      </div>
    </div>
    <div className="kpis">
      <div className="kpi"><b>{k(T.contract)}</b><span>contract value</span></div>
      <div className="kpi"><b>{k(T.forecast)}</b><span>forecast cost at completion</span></div>
      <div className={`kpi ${T.margin_forecast != null && T.margin_forecast < 10 ? 'amber' : ''}`}><b>{T.margin_forecast == null ? '—' : `${T.margin_forecast}%`}</b><span>forecast margin</span></div>
      <div className="kpi"><b>{k(T.committed)}</b><span>committed on purchase orders</span></div>
      <div className={`kpi ${T.earned - T.billed > 50000 ? 'amber' : ''}`}><b>{k(T.earned - T.billed)}</b><span>earned, not billed</span></div>
    </div>
    {flagged.length > 0 && <div className="sheet" style={{ marginBottom: 14 }}>
      <div className="sheet-h"><h2>Needs a look</h2><span className="tiny mute">{flagged.length} of {d.projects.length} projects</span></div>
      {flagged.map((p: any) => <div key={p.id} className="sheet-b" style={{ borderTop: '1px solid var(--rule-2)' }}>
        <Link to={`/projects/${p.number}`}><b>{p.number}</b></Link> <span className="small">{p.name}</span>
        <ul className="ctl-flags">{p.flags.map((f: string, i: number) => <li key={i}>{f}</li>)}</ul>
      </div>)}
    </div>}
    <div className="sheet">
      {d.projects.length === 0 ? <div className="empty"><h2 style={{ marginBottom: 6 }}>No projects{div ? ' in this division' : ''}</h2><p>Projects appear here once they are set up, or when an estimate is awarded.</p></div> : <>
        <div className="scroll-x proj-table"><table className="log">
          <thead><tr><th>Project</th><th className="n">Contract</th><th className="n">Budget</th><th className="n">Spent</th><th className="n">Committed</th><th className="n">Forecast</th><th className="n">Margin</th><th className="n">Earned</th></tr></thead>
          <tbody>{d.projects.map((p: any) => <tr key={p.id} className="click" onClick={() => go(`/projects/${p.number}`)}>
            <td style={{ minWidth: 210 }}><span className="mono small">{p.number}</span> <span className="tiny mute">{p.division} · {STATUS_LABEL[p.status] ?? p.status}</span><div><b>{p.name}</b></div><div className="tiny mute">{p.customer}{p.changes.pending ? ` · ${p.changes.pending} change order waiting` : ''}</div></td>
            <td className="n">{cad(p.contract)}</td><td className="n">{cad(p.current)}{p.current !== p.baseline && <div className="tiny mute nowrap">{cad(p.baseline)} awarded</div>}</td><td className="n">{cad(p.spent)}<div className="ctl-bar" style={{ marginTop: 4 }} role="img" aria-label={`${p.progress}% of forecast cost spent`}><i style={{ width: `${p.progress}%` }} /></div><div className="tiny mute nowrap">{p.progress}% · day {p.days.elapsed} of {p.days.total}</div></td><td className="n">{p.committed ? cad(p.committed) : <span className="mute">—</span>}</td>
            <td className="n"><b className={p.forecast > p.current ? 'err' : ''}>{cad(p.forecast)}</b></td>
            <td className="n small">{p.margin_forecast ?? '—'}%<div className="tiny mute nowrap">{p.margin_baseline ?? '—'}% at award</div></td>
            <td className="n">{cad(p.earned)}<div className="tiny mute nowrap">{cad(p.billed)} billed</div></td>

          </tr>)}</tbody>
          <tfoot><tr><td><b>Total</b></td><td className="n"><b>{cad(T.contract)}</b></td><td className="n">{cad(T.current)}{T.current !== T.baseline && <div className="tiny mute nowrap">{cad(T.baseline)} awarded</div>}</td><td className="n">{cad(T.spent)}</td><td className="n">{cad(T.committed)}</td><td className="n"><b>{cad(T.forecast)}</b></td><td className="n">{T.margin_forecast ?? '—'}%</td><td className="n">{cad(T.earned)}<div className="tiny mute nowrap">{cad(T.billed)} billed</div></td></tr></tfoot>
        </table></div>
        <div className="proj-cards">{d.projects.map((p: any) => <Link key={p.id} to={`/projects/${p.number}`} className="proj-card">
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><span className="mono small">{p.number}</span><span className="tiny mute">{p.division} · {STATUS_LABEL[p.status]}</span></div>
          <b>{p.name}</b>
          <div className="proj-nums small"><span><i>Contract</i>{k(p.contract)}</span><span><i>Forecast</i>{k(p.forecast)}</span><span><i>Margin</i>{p.margin_forecast ?? '—'}%</span><span><i>Spent</i>{k(p.spent)}</span></div>
          <div className="ctl-bar"><i style={{ width: `${p.progress}%` }} /></div>
          {p.flags.length > 0 && <ul className="ctl-flags">{p.flags.map((f: string, i: number) => <li key={i}>{f}</li>)}</ul>}
        </Link>)}</div>
      </>}
      <p className="tiny mute" style={{ margin: '8px 16px 12px' }}>{d.method}</p>
    </div>
    {divs && <DivisionsDialog onClose={() => { setDivs(false); load(); }} />}
  </>;
}

function DivisionsDialog({ onClose }: { onClose: () => void }) {
  const [d, setD] = useState<any>(null); const [f, setF] = useState<any>(null);
  const load = () => api('/api/ops/divisions').then(setD).catch(e => toastErr(e.message));
  useEffect(() => { load(); }, []);
  const set = (k: string) => (e: any) => setF((x: any) => ({ ...x, [k]: e.target.value }));
  const save = async () => { try { if (f.id) await api(`/api/ops/divisions/${f.id}`, { method: 'PATCH', json: f }); else await api('/api/ops/divisions', { method: 'POST', json: f }); toast('Saved.'); setF(null); load(); } catch (e: any) { toastErr(e.message); } };
  return <Modal title="Divisions and cost centres" onClose={onClose} foot={f ? <><button className="btn ghost sm" onClick={() => setF(null)}>Back</button><button className="btn sm" onClick={save}>Save</button></> : <><button className="btn ghost sm" onClick={() => setF({ active: 1 })}>Add a division</button><button className="btn sm" onClick={onClose}>Done</button></>}>
    {f ? <>
      <div className="two">
        <div className="field"><label htmlFor="dv-code">Code</label><input id="dv-code" className="input" value={f.code ?? ''} onChange={set('code')} placeholder="NOR" /></div>
        <div className="field"><label htmlFor="dv-name">Name</label><input id="dv-name" className="input" value={f.name ?? ''} onChange={set('name')} placeholder="North field services" /></div>
      </div>
      <div className="two">
        <div className="field"><label htmlFor="dv-cc">Cost centre (department in accounting)</label><input id="dv-cc" className="input" value={f.cost_centre ?? ''} onChange={set('cost_centre')} /></div>
        <div className="field"><label htmlFor="dv-loc">Location ID in accounting</label><input id="dv-loc" className="input" value={f.location ?? ''} onChange={set('location')} /></div>
      </div>
      {f.id && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={!!f.active} onChange={e => setF((x: any) => ({ ...x, active: e.target.checked ? 1 : 0 }))} /> In use</label>}
      <p className="tiny mute">A division manager sees only their division's projects, bids, purchase orders and controls.</p>
    </> : !d ? <Skeleton rows={3} /> : d.divisions.length === 0 ? <p className="small mute">No divisions yet. Add one for each part of the company that keeps its own numbers.</p> :
      d.divisions.map((x: any) => <div key={x.id} className="row" style={{ gap: 8, padding: '6px 0', borderTop: '1px solid var(--rule-2)' }}>
        <div style={{ flex: 1 }}><b>{x.code}</b> {x.name}{!x.active && <span className="tiny mute"> · not in use</span>}<div className="tiny mute">Cost centre {x.cost_centre || '—'} · location {x.location || '—'} · {x.projects} projects, {x.people} people, {x.units} units</div></div>
        <button className="btn ghost sm" onClick={() => setF(x)}>Edit</button>
      </div>)}
  </Modal>;
}
