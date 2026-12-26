// Sage Intacct export: AR invoices and the labour job-cost journal as CSV files the accountant imports into Intacct.
// Anything that would make Intacct reject the file is listed first and blocks the download. Every download is a batch,
// so the same invoices or timesheets are never sent twice by accident. Server: worker/src/ops/accounting.ts.
import { HOME, cash, cur, plainName } from '../../../worker/src/ops/currency';
import { useEffect, useState } from 'react';
import { api, newKey } from '../api';
import { toast, toastErr, Skeleton, Link } from '../ui';
import { Modal } from './Projects';
import { supTax } from '../ops';

const cad = (n: number) => cash(n);
const KIND: Record<string, string> = { ar_invoices: 'AR invoices', gl_labour: 'Labour journal' };

export default function Accounting() {
  const [q, setQ] = useState<{ from: string; to: string } | null>(null);
  const [d, setD] = useState<any>(null); const [accts, setAccts] = useState(false);
  const load = (p = q) => api(`/api/ops/accounting${p ? `?from=${p.from}&to=${p.to}` : ''}`).then(r => { setD(r); if (!p) setQ({ from: r.from, to: r.to }); }).catch(e => toastErr(e.message));
  useEffect(() => { load(); }, []);
  if (!d || !q) return <Skeleton rows={6} />;
  const pick = (p: { from: string; to: string }) => { setQ(p); setD({ ...d, loading: true }); load(p); };
  const mapped = !!(d.settings.labourCost && d.settings.wagesAccrual && Object.values(d.settings.revenue ?? {}).some(Boolean));
  return <>
    <div className="head">
      <div><h1>Sage Intacct export</h1><p>Invoices and project labour as files your accountant imports into Sage Intacct. Anything Intacct would reject is listed first, and nothing goes in a file twice unless you say so.</p></div>
      <div className="row wrap"><button className={`btn ${mapped ? 'ghost' : ''} sm`} onClick={() => setAccts(true)}>Accounts</button></div>
    </div>
    <div className="sheet" style={{ marginBottom: 14 }}>
      <div className="sheet-b row wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
        <div className="field" style={{ margin: 0 }}><label htmlFor="ax-per">Pay period</label>
          <select id="ax-per" className="select" style={{ width: 'auto' }} value={`${q.from}|${q.to}`} onChange={e => { const [from, to] = e.target.value.split('|'); if (from) pick({ from, to }); }}>
            {!d.periods.some((p: any) => p.start === q.from && p.end === q.to) && <option value={`${q.from}|${q.to}`}>{q.from} to {q.to}</option>}
            {d.periods.map((p: any) => <option key={p.start} value={`${p.start}|${p.end}`}>{p.start} to {p.end}{p.start <= d.today && d.today <= p.end ? ' (this period)' : ''}</option>)}
          </select></div>
        <div className="field" style={{ margin: 0 }}><label htmlFor="ax-from">From</label><input id="ax-from" type="date" className="input" value={q.from} onChange={e => e.target.value && pick({ ...q, from: e.target.value })} /></div>
        <div className="field" style={{ margin: 0 }}><label htmlFor="ax-to">To</label><input id="ax-to" type="date" className="input" value={q.to} onChange={e => e.target.value && pick({ ...q, to: e.target.value })} /></div>
      </div>
      {!mapped && <div className="sheet-b small" style={{ borderTop: '1px solid var(--rule-2)' }}>Start with <button className="btn ghost sm" onClick={() => setAccts(true)}>Accounts</button>: the revenue, {supTax()} and labour accounts from your Intacct chart of accounts.</div>}
    </div>
    <div className="ax-grid">
      <ExportCard kind="ar_invoices" title="AR invoices" q={q} onDone={() => load()} sub={`Sent and paid invoices issued ${q.from} to ${q.to}: one row per line, ${supTax()} as its own line, department and location from the project's division.`}
        count={`${d.ar.ready.length} invoice${d.ar.ready.length === 1 ? '' : 's'} · ${cad(d.ar.total)}`}
        notes={[d.ar.already.length ? `${d.ar.already.length} already in an earlier batch` : '', d.ar.drafts ? `${d.ar.drafts} draft${d.ar.drafts === 1 ? '' : 's'} left out until marked sent` : ''].filter(Boolean)}
        exceptions={d.ar.exceptions} hasAlready={d.ar.already.length > 0} empty={!d.ar.ready.length}
        changed={d.ar.changed.map((i: any) => ({ key: i.id, what: `${i.number} · ${i.customer}`, batch: i.batch, link: `/invoices/${i.id}` }))}>
        {d.ar.ready.length > 0 && <div className="scroll-x"><table className="log tight"><thead><tr><th>Invoice</th><th>Customer</th><th>Intacct ID</th><th>Issued</th><th className="n">Lines</th><th className="n">Total</th></tr></thead>
          <tbody>{d.ar.ready.slice(0, 40).map((i: any) => <tr key={i.id}><td className="mono small nowrap">{i.number}{i.batch && <span className="tiny mute"> · sent before</span>}</td><td>{i.customer}</td><td className={i.acct_id ? 'mono small nowrap' : 'err small'}>{i.acct_id || 'missing'}</td><td className="small nowrap">{i.issue_date}</td><td className="n">{i.lines}</td><td className="n nowrap">{cad(i.total)}</td></tr>)}</tbody></table>
          {d.ar.ready.length > 40 && <p className="tiny mute" style={{ margin: '6px 12px' }}>And {d.ar.ready.length - 40} more in the file.</p>}</div>}
      </ExportCard>
      <ExportCard kind="gl_labour" title="Labour journal (job cost)" q={q} onDone={() => load()} sub={`Approved timesheet hours on project jobs, ${q.from} to ${q.to}: one balanced entry per project, a debit per person to labour cost (pay, overtime and payroll burden), credited to accrued wages. Project, department, location, customer and employee on every line.`}
        count={`${d.gl.entries} entr${d.gl.entries === 1 ? 'y' : 'ies'} · ${cad(d.gl.total)} · ${d.gl.timesheets} timesheets`}
        notes={[d.gl.waiting ? `${d.gl.waiting} timesheet${d.gl.waiting === 1 ? '' : 's'} on project jobs not approved yet, left out` : '', d.gl.already ? `${d.gl.already} hour line${d.gl.already === 1 ? '' : 's'} already in an earlier batch` : ''].filter(Boolean)}
        exceptions={d.gl.exceptions} hasAlready={d.gl.already > 0} empty={!d.gl.entries}
        changed={(d.gl.changed ?? []).map((x: any) => ({ key: x.id, what: `${x.person} · ${x.work_date}`, batch: x.batch, link: '/timesheets' }))}>
        {d.gl.projects.length > 0 && <div className="scroll-x"><table className="log"><thead><tr><th>Project</th><th className="n">People</th><th className="n">Hours</th><th className="n">Labour cost</th></tr></thead>
          <tbody>{d.gl.projects.map((p: any) => <tr key={p.number}><td><Link to={`/projects/${p.number}`}><span className="mono small">{p.number}</span></Link> <span className="small">{p.name}</span></td><td className="n">{p.people}</td><td className="n">{p.hours.toLocaleString('en-CA')}</td><td className="n">{cad(p.cost)}</td></tr>)}</tbody></table></div>}
      </ExportCard>
    </div>
    <div className="sheet" style={{ marginTop: 14 }}>
      <div className="sheet-h"><h2>Batches</h2><span className="tiny mute">every file made, kept as it was downloaded</span></div>
      {d.batches.length === 0 ? <div className="sheet-b small mute">No files yet.</div> : <div className="scroll-x"><table className="log">
        <thead><tr><th>Made</th><th>File</th><th>Period</th><th className="n">Items</th><th className="n">Total</th><th>In Intacct</th><th></th></tr></thead>
        <tbody>{d.batches.map((b: any) => <tr key={b.id}><td className="small nowrap">{b.created_at.slice(0, 16).replace('T', ' ')} UTC<div className="tiny mute">{b.created_by}</div></td><td>{KIND[b.kind] ?? b.kind}{b.again ? <span className="tiny mute"> · sent again</span> : null}{b.correction ? <span className="tiny mute"> · correction</span> : null}</td><td className="small nowrap">{b.period_from} to {b.period_to}</td><td className="n">{b.items}</td><td className="n">{cad(b.total)}</td><td className="small"><BatchState b={b} onDone={() => load()} /></td><td><a className="btn ghost sm" href={`/api/ops/accounting/batch/${b.id}`} download={b.filename}>Download</a></td></tr>)}</tbody>
      </table></div>}
      <p className="tiny mute" style={{ margin: '8px 16px 12px' }}>{d.source}{cur() !== HOME && ` The files carry no currency, so your Intacct company has to be in ${plainName()}.`} Import in Intacct under Company &gt; Setup &gt; Configuration &gt; Import data, AR invoices or Journal entries.</p>
    </div>
    {accts && <AccountsDialog d={d} onClose={(saved) => { setAccts(false); if (saved) load(); }} />}
  </>;
}

function ExportCard({ kind, title, sub, count, notes, exceptions, hasAlready, empty, changed, q, onDone, children }: any) {
  const [again, setAgain] = useState(false); const [busy, setBusy] = useState('');
  // One key per file asked for: pressing again after a lost reply gets the same batch back, never a second file.
  const [keys, setKeys] = useState<Record<string, string>>({});
  const make = async (mode: 'new' | 'corrections') => {
    const want = `${mode}|${again}|${q.from}|${q.to}`; const key = keys[want] ?? newKey(); setKeys({ [want]: key });
    setBusy(mode);
    try {
      const r = await api('/api/ops/accounting/export', { method: 'POST', key, json: { kind, from: q.from, to: q.to, again: mode === 'new' && again, corrections: mode === 'corrections' } });
      const a = document.createElement('a'); a.href = `/api/ops/accounting/batch/${r.id}`; a.download = r.filename; document.body.appendChild(a); a.click(); a.remove();
      toast(`${r.filename}: ${r.items} ${kind === 'ar_invoices' ? 'invoices' : 'entries'}, ${r.lines} rows.${r.repeat ? ' (the file already made for this request)' : ''}`); setAgain(false); setKeys({}); onDone();
    } catch (e: any) { toastErr(e.message); } finally { setBusy(''); }
  };
  const blocked = exceptions.length > 0;
  return <div className="sheet">
    <div className="sheet-h"><h2>{title}</h2><span className="small">{count}</span></div>
    <div className="sheet-b"><p className="small mute" style={{ marginTop: 0 }}>{sub}</p>
      {notes.length > 0 && <ul className="small" style={{ margin: '0 0 8px', paddingLeft: 18 }}>{notes.map((n: string) => <li key={n}>{n}</li>)}</ul>}
      {blocked && <div className="ax-exc" role="alert"><b className="small">Fix before the file can be made ({exceptions.length})</b>
        <ul>{exceptions.map((e: any, i: number) => <li key={i}><span>{e.what}.</span> <span className="mute">{e.fix}</span>{e.link && <> <Link to={e.link}>Open</Link></>}{e.customer_id && <CustomerId id={e.customer_id} onDone={onDone} />}</li>)}</ul></div>}
      {changed.length > 0 && <div className="ax-exc" role="status"><b className="small">Changed after it went to Intacct ({changed.length})</b>
        <ul>{changed.slice(0, 12).map((x: any) => <li key={x.key}><Link to={x.link}>{x.what}</Link> <span className="mute">was in batch {x.batch}</span></li>)}{changed.length > 12 && <li className="mute">And {changed.length - 12} more.</li>}</ul>
        <p className="tiny mute" style={{ margin: '6px 0 8px' }}>Intacct still has the version that was sent. Reverse or delete it there first, then import the correction file, which holds only these {kind === 'ar_invoices' ? 'invoices' : 'timesheets'} as they are now.</p>
        <button className="btn ghost sm" disabled={!!busy || blocked} onClick={() => make('corrections')}>{busy === 'corrections' ? 'Making the file…' : 'Make a correction file'}</button></div>}
    </div>
    {children}
    <div className="sheet-b row wrap" style={{ gap: 10, borderTop: '1px solid var(--rule-2)' }}>
      <button className="btn sm" disabled={!!busy || blocked || (empty && !again)} onClick={() => make('new')}>{busy === 'new' ? 'Making the file…' : 'Download CSV for Intacct'}</button>
      {hasAlready && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={again} onChange={e => setAgain(e.target.checked)} /> Send again what is already in a batch (only if Intacct does not have it)</label>}
    </div>
  </div>;
}

/** Each file is waiting until someone says Intacct took it (then it can't be voided), or voided with a reason, which
 *  frees its invoices or timesheets to go in a new file. */
function BatchState({ b, onDone }: { b: any; onDone: () => void }) {
  const [voiding, setVoiding] = useState(false); const [why, setWhy] = useState(''); const [busy, setBusy] = useState(false);
  const post = async (path: string, json?: any) => { setBusy(true); try { await api(`/api/ops/accounting/batch/${b.id}/${path}`, { method: 'POST', json: json ?? {} }); toast(path === 'confirm' ? 'Marked imported in Intacct.' : 'Batch voided. Its records can go in a new file.'); setVoiding(false); onDone(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } };
  if (b.state === 'imported') return <span>Imported<div className="tiny mute">{b.confirmed_by}</div></span>;
  if (b.state === 'voided') return <span className="mute">Voided<div className="tiny">{b.void_reason}</div></span>;
  return <span className="row wrap" style={{ gap: 6 }}>
    <span className="mute">Waiting</span>
    <button className="btn ghost sm" disabled={busy} onClick={() => post('confirm')}>Mark imported</button>
    <button className="btn ghost sm" disabled={busy} onClick={() => setVoiding(true)}>Void</button>
    {voiding && <Modal title={`Void ${b.filename}`} onClose={() => setVoiding(false)} foot={<><button className="btn ghost sm" onClick={() => setVoiding(false)}>Cancel</button><button className="btn sm" disabled={busy || !why.trim()} onClick={() => post('void', { reason: why })}>Void the batch</button></>}>
      <p className="small" style={{ marginTop: 0 }}>Only when Intacct does not have this file, for example it rejected it or it was never uploaded. Its {b.records} records go back to ready and can be sent in a new file.</p>
      <div className="field"><label htmlFor={`void-${b.id}`}>Why</label><input id={`void-${b.id}`} className="input" value={why} onChange={e => setWhy(e.target.value)} placeholder="Intacct rejected the file" /></div>
    </Modal>}
  </span>;
}

function CustomerId({ id, onDone }: { id: string; onDone: () => void }) {
  const [v, setV] = useState('');
  const save = async () => { try { await api(`/api/ops/divisions/customer/${id}/acct`, { method: 'PUT', json: { acct_id: v } }); toast('Customer ID saved.'); onDone(); } catch (e: any) { toastErr(e.message); } };
  return <span className="row" style={{ gap: 6, marginTop: 4 }}><input className="input sm" style={{ width: 150 }} aria-label="Intacct customer ID" placeholder="Intacct customer ID" value={v} onChange={e => setV(e.target.value)} /><button className="btn ghost sm" disabled={!v.trim()} onClick={save}>Save</button></span>;
}

function AccountsDialog({ d, onClose }: { d: any; onClose: (saved: boolean) => void }) {
  const [f, setF] = useState<any>(() => ({ ...d.settings, revenue: { ...d.settings.revenue } }));
  const set = (k: string) => (e: any) => setF((x: any) => ({ ...x, [k]: e.target.value }));
  const save = async () => { try { await api('/api/ops/accounting/settings', { method: 'PUT', json: f }); toast('Accounts saved.'); onClose(true); } catch (e: any) { toastErr(e.message); } };
  return <Modal title="Intacct accounts" onClose={() => onClose(false)} foot={<><button className="btn ghost sm" onClick={() => onClose(false)}>Cancel</button><button className="btn sm" onClick={save}>Save</button></>}>
        <p className="small mute" style={{ marginTop: 0 }}>Account numbers exactly as they are in your Intacct chart of accounts. Customer IDs, divisions (department and location) and employee numbers come from each customer, project controls and pay rates.</p>
        <h3 className="small">Revenue by kind of line</h3>
        <div className="two">{d.revenueKeys.map((k: any) => <div className="field" key={k.key}><label htmlFor={`ax-r-${k.key}`}>{k.label}</label><input id={`ax-r-${k.key}`} className="input" value={f.revenue[k.key] ?? ''} onChange={e => setF((x: any) => ({ ...x, revenue: { ...x.revenue, [k.key]: e.target.value } }))} /></div>)}</div>
        <div className="two"><div className="field"><label htmlFor="ax-gst">{supTax() === 'GST' ? 'GST' : 'Tax'} collected</label><input id="ax-gst" className="input" value={f.gst} onChange={set('gst')} /></div><div /></div>
        <h3 className="small">Labour journal</h3>
        <div className="two">
          <div className="field"><label htmlFor="ax-lc">Labour cost (debit)</label><input id="ax-lc" className="input" value={f.labourCost} onChange={set('labourCost')} /></div>
          <div className="field"><label htmlFor="ax-wa">Accrued wages (credit)</label><input id="ax-wa" className="input" value={f.wagesAccrual} onChange={set('wagesAccrual')} /></div>
          <div className="field"><label htmlFor="ax-ba">Accrued payroll burden (credit, optional)</label><input id="ax-ba" className="input" value={f.burdenAccrual} onChange={set('burdenAccrual')} /></div>
          <div className="field"><label htmlFor="ax-j">Journal symbol</label><input id="ax-j" className="input" maxLength={4} value={f.journal} onChange={set('journal')} /></div>
        </div>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={f.employeeDim} onChange={e => setF((x: any) => ({ ...x, employeeDim: e.target.checked }))} /> Employee on each labour line (GLENTRY_EMPLOYEEID)</label>
        <h3 className="small">Match your Intacct template</h3>
        <div className="two">
          <div className="field"><label htmlFor="ax-df">Dates in the file</label><select id="ax-df" className="select" value={f.dateFormat} onChange={set('dateFormat')}><option>MM/DD/YYYY</option><option>YYYY-MM-DD</option><option>DD/MM/YYYY</option></select></div>
          <div className="field"><label htmlFor="ax-pc">Project column on invoice lines (optional)</label><input id="ax-pc" className="input" placeholder="as in your template" value={f.arProjectColumn} onChange={set('arProjectColumn')} /></div>
        </div>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={f.repeatHeader} onChange={e => setF((x: any) => ({ ...x, repeatHeader: e.target.checked }))} /> Repeat invoice number, customer, dates and total on every line</label>
        <p className="tiny mute">Pick the same date format when you upload in Intacct. Before the first real import, compare the headers with the template your Intacct company downloads and import a small test file.</p>
  </Modal>;
}
