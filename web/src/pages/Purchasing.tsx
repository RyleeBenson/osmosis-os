// Purchasing: purchase orders tied to projects, suppliers, what was received or used, rentals on and off rent, and
// what needs a person (rentals out past their date, billable costs not on an approved master work order, drafts waiting).
// Server: worker/src/ops/purchasing.ts.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { toast, toastErr, Skeleton, Link, useRoute } from '../ui';
import { useMeta, can, dayLabel } from '../ops';
import { EditedMark } from '../history';
import { Modal } from './Projects';
import { PartsToOrder } from './PartsToOrder';

const cad = (n: number | null | undefined) => n == null ? '—' : `$${Math.round(n).toLocaleString('en-CA')}`;
const cad2 = (n: number | null | undefined) => n == null ? '—' : `$${n.toLocaleString('en-CA', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const shortDay = (d: string) => d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';
const TONE: Record<string, string> = { draft: '', approved: 'blue', issued: 'blue', closed: 'green', void: '' };
const num = (v: any) => Number(String(v ?? '').replace(/[$,\s%]/g, ''));

export default function Purchasing() {
  const { meta } = useMeta(); const { go } = useRoute();
  const [tab, setTab] = useState<'orders' | 'parts' | 'flags' | 'suppliers'>(() => (new URLSearchParams(location.search).get('tab') as any) || 'orders');
  const [d, setD] = useState<any>(null); const [flags, setFlags] = useState<any>(null); const [adding, setAdding] = useState(false);
  const load = () => { api('/api/ops/purchasing').then(setD).catch(e => toastErr(e.message)); api('/api/ops/purchasing/flags').then(setFlags).catch(() => {}); };
  useEffect(() => { load(); }, []);
  if (!meta) return null;
  if (!d) return <Skeleton rows={6} />;
  const pick = (t: typeof tab) => { history.replaceState(null, '', `/purchasing${t === 'orders' ? '' : `?tab=${t}`}`); setTab(t); };
  const nFlags = flags ? flags.not_returned.length + flags.unbilled.length : 0;
  return <>
    <div className="head">
      <div><h1>Purchasing</h1><p>Purchase orders for rentals, subcontractors, consumables, materials, freight and camp, tied to the project. Rentals are charged by the day until they go back; billable items flow onto the master work order at cost plus markup.</p></div>
      {d.can_write && <div className="row"><button className="btn sm" onClick={() => setAdding(true)}>New purchase order</button></div>}
    </div>
    <div className="kpis">
      <div className="kpi"><b>{cad(d.committed)}</b><span>committed, not spent yet</span></div>
      <div className={`kpi ${flags?.not_returned.length ? 'red' : ''}`}><b>{flags?.not_returned.length ?? '—'}</b><span>rentals out past their date</span></div>
      <div className={`kpi ${flags?.unbilled_total ? 'amber' : ''}`}><b>{flags ? cad(flags.unbilled_total) : '—'}</b><span>billable, not on a master work order</span></div>
      <div className="kpi"><b>{d.purchase_orders.filter((p: any) => p.status === 'draft').length}</b><span>drafts waiting</span></div>
    </div>
    <div className="sheet">
      <div className="sheet-h"><div className="seg" role="tablist" aria-label="Purchasing">
        <button role="tab" aria-selected={tab === 'orders'} className={tab === 'orders' ? 'on' : ''} onClick={() => pick('orders')}>Purchase orders<span className="cnt">{d.purchase_orders.length}</span></button>
        <button role="tab" aria-selected={tab === 'parts'} className={tab === 'parts' ? 'on' : ''} onClick={() => pick('parts')}>Parts to order</button>
        <button role="tab" aria-selected={tab === 'flags'} className={tab === 'flags' ? 'on' : ''} onClick={() => pick('flags')}>Needs a look<span className="cnt">{nFlags}</span></button>
        <button role="tab" aria-selected={tab === 'suppliers'} className={tab === 'suppliers' ? 'on' : ''} onClick={() => pick('suppliers')}>Suppliers</button>
      </div></div>
      {tab === 'parts' && <PartsToOrder onOrders={load} />}
      {tab === 'orders' && (d.purchase_orders.length === 0 ? <div className="empty"><h2 style={{ marginBottom: 6 }}>No purchase orders yet</h2><p>Awarding an estimate drafts them for you, or start one here.</p></div> : <>
        <div className="scroll-x proj-table"><table className="log">
          <thead><tr><th>PO</th><th>Supplier</th><th>Project</th><th>Status</th><th className="n">Planned</th><th className="n">Spent</th><th className="n">Committed</th></tr></thead>
          <tbody>{d.purchase_orders.map((p: any) => <tr key={p.id} className="click" onClick={() => go(`/purchasing/${p.number}`)}>
            <td><span className="mono small">{p.number}</span>{p.division_code && <span className="tiny mute"> {p.division_code}</span>}<div className="small">{p.notes}</div>{p.flags.length > 0 && <ul className="ctl-flags">{p.flags.map((f: string, i: number) => <li key={i}>{f}</li>)}</ul>}</td>
            <td className="small">{p.supplier ?? <span className="mute">Not picked</span>}</td>
            <td className="small">{p.project_number ? <span onClick={e => e.stopPropagation()}><Link to={`/projects/${p.project_number}`}>{p.project_number}</Link></span> : <span className="mute">None</span>}</td>
            <td><span className={`pill ${TONE[p.status] ?? ''}`}>{p.status_label}</span></td>
            <td className="n">{cad(p.total)}</td><td className="n">{cad(p.actual)}</td><td className="n">{p.committed ? cad(p.committed) : <span className="mute">—</span>}</td>
          </tr>)}</tbody>
        </table></div>
        <div className="proj-cards">{d.purchase_orders.map((p: any) => <Link key={p.id} to={`/purchasing/${p.number}`} className="proj-card">
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><span className="mono small">{p.number}</span><span className={`pill ${TONE[p.status] ?? ''}`}>{p.status_label}</span>{p.project_number && <span className="tiny mute">{p.project_number}</span>}</div>
          <b>{p.supplier ?? 'Supplier not picked'}</b><div className="small mute">{p.notes}</div>
          <div className="small">{cad(p.total)} planned · {cad(p.actual)} spent</div>
          {p.flags.length > 0 && <ul className="ctl-flags">{p.flags.map((f: string, i: number) => <li key={i}>{f}</li>)}</ul>}
        </Link>)}</div>
      </>)}
      {tab === 'flags' && (!flags ? <Skeleton rows={3} /> : <div className="sheet-b stack">
        <div><h3 style={{ margin: '0 0 6px' }}>Rentals out past their off-rent date</h3>
          {flags.not_returned.length === 0 ? <p className="small mute">None. Every rental is back or inside its dates.</p> : flags.not_returned.map((r: any, i: number) => <div key={i} className="small" style={{ marginBottom: 6 }}><Link to={`/purchasing/${r.po}`}>{r.po}</Link> {r.item}, {r.supplier}{r.project ? ` on ${r.project}` : ''}: due back {shortDay(r.off_rent_due)}, <b className="err">{r.days_over} days over</b>, {cad(r.cost_per_day)} a day ({cad(r.extra_cost)} so far)</div>)}
        </div>
        <div><h3 style={{ margin: '0 0 6px' }}>Billable, not on an approved master work order</h3>
          {flags.unbilled.length === 0 ? <p className="small mute">Nothing waiting. Every billable purchase used so far is on an approved master work order.</p> : flags.unbilled.map((r: any, i: number) => <div key={i} className="small" style={{ marginBottom: 6 }}><Link to={`/purchasing/${r.po}`}>{r.po}</Link> {r.item}{r.project ? ` on ${r.project}` : ''}: {r.qty} {r.uom}, <b>{cad(r.amount)}</b></div>)}
        </div>
        <div><h3 style={{ margin: '0 0 6px' }}>Drafts waiting</h3>
          {flags.drafts.length === 0 ? <p className="small mute">None.</p> : flags.drafts.map((r: any) => <div key={r.number} className="small"><Link to={`/purchasing/${r.number}`}>{r.number}</Link> {cad(r.total)}{r.project ? ` for ${r.project}` : ''}{r.needed_by ? `, needed ${shortDay(r.needed_by)}` : ''}</div>)}
        </div>
        <p className="tiny mute" style={{ margin: 0 }}>{flags.method}</p>
      </div>)}
      {tab === 'suppliers' && <Suppliers write={d.can_write} />}
    </div>
    {adding && <NewPoDialog onClose={() => setAdding(false)} onDone={n => go(`/purchasing/${n}`)} />}
  </>;
}

function Suppliers({ write }: { write: boolean }) {
  const [d, setD] = useState<any>(null); const [edit, setEdit] = useState<any>(null);
  const load = () => api('/api/ops/purchasing/suppliers').then(setD).catch(e => toastErr(e.message));
  useEffect(() => { load(); }, []);
  if (!d) return <Skeleton rows={3} />;
  return <>
    {write && <div className="sheet-b"><button className="btn ghost sm" onClick={() => setEdit({ kind: 'supplier', active: 1 })}>Add a supplier</button></div>}
    {d.suppliers.length === 0 ? <div className="empty small">No suppliers yet.</div> : d.suppliers.map((s: any) => <div key={s.id} className="sheet-b row" style={{ borderTop: '1px solid var(--rule-2)', gap: 8 }}>
      <div style={{ flex: 1 }}><b>{s.name}</b> <span className="small mute">{s.kind}{s.acct_id ? ` · vendor ${s.acct_id}` : ''}{!s.active ? ' · not in use' : ''}</span><div className="tiny mute">{[s.contact, s.phone, s.email].filter(Boolean).join(' · ')}{s.pos ? ` · ${s.pos} purchase orders` : ''}</div></div>
      {write && <button className="btn ghost sm" onClick={() => setEdit(s)}>Edit</button>}
    </div>)}
    {edit && <SupplierDialog s={edit} kinds={d.kinds} onClose={() => setEdit(null)} onDone={() => { setEdit(null); load(); }} />}
  </>;
}
function SupplierDialog({ s, kinds, onClose, onDone }: { s: any; kinds: string[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<any>({ ...s }); const set = (k: string) => (e: any) => setF((x: any) => ({ ...x, [k]: e.target.value }));
  const save = async () => { try { if (s.id) await api(`/api/ops/purchasing/suppliers/${s.id}`, { method: 'PATCH', json: f }); else await api('/api/ops/purchasing/suppliers', { method: 'POST', json: f }); toast('Saved.'); onDone(); } catch (e: any) { toastErr(e.message); } };
  return <Modal title={s.id ? `Edit ${s.name}` : 'Add a supplier'} onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" onClick={save}>Save</button></>}>
    <div className="field"><label htmlFor="su-name">Name</label><input id="su-name" className="input" value={f.name ?? ''} onChange={set('name')} /></div>
    <div className="two">
      <div className="field"><label htmlFor="su-kind">Kind</label><select id="su-kind" className="select" value={f.kind} onChange={set('kind')}>{kinds.map(k => <option key={k} value={k}>{k}</option>)}</select></div>
      <div className="field"><label htmlFor="su-acct">Vendor ID in accounting</label><input id="su-acct" className="input" value={f.acct_id ?? ''} onChange={set('acct_id')} /></div>
    </div>
    <div className="two">
      <div className="field"><label htmlFor="su-contact">Contact</label><input id="su-contact" className="input" value={f.contact ?? ''} onChange={set('contact')} /></div>
      <div className="field"><label htmlFor="su-phone">Phone</label><input id="su-phone" className="input" value={f.phone ?? ''} onChange={set('phone')} /></div>
    </div>
    <div className="field"><label htmlFor="su-email">Email</label><input id="su-email" className="input" value={f.email ?? ''} onChange={set('email')} /></div>
    {s.id && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={!!f.active} onChange={e => setF((x: any) => ({ ...x, active: e.target.checked ? 1 : 0 }))} /> In use</label>}
  </Modal>;
}

function NewPoDialog({ project, onClose, onDone }: { project?: any; onClose: () => void; onDone: (n: string) => void }) {
  const [sups, setSups] = useState<any[]>([]); const [projs, setProjs] = useState<any[]>([]);
  const [f, setF] = useState<any>({ project_id: project?.id ?? '', supplier_id: '', needed_by: '', notes: '' });
  useEffect(() => { api('/api/ops/purchasing/suppliers').then(r => setSups(r.suppliers.filter((s: any) => s.active))).catch(() => {}); if (!project) api('/api/ops/projects').then(r => setProjs(r.projects.filter((p: any) => p.status !== 'closed'))).catch(() => {}); }, []);
  const set = (k: string) => (e: any) => setF((x: any) => ({ ...x, [k]: e.target.value }));
  const save = async () => { try { const r = await api('/api/ops/purchasing', { method: 'POST', json: f }); toast(`${r.number} started.`); onDone(r.number); } catch (e: any) { toastErr(e.message); } };
  return <Modal title="New purchase order" onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" onClick={save}>Start purchase order</button></>}>
    {!project && <div className="field"><label htmlFor="po-proj">Project</label><select id="po-proj" className="select" value={f.project_id} onChange={set('project_id')}><option value="">No project (company stock)</option>{projs.map(p => <option key={p.id} value={p.id}>{p.number} {p.name}</option>)}</select></div>}
    <div className="field"><label htmlFor="po-sup">Supplier</label><select id="po-sup" className="select" value={f.supplier_id} onChange={set('supplier_id')}><option value="">Pick later</option>{sups.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
    <div className="field"><label htmlFor="po-need">Needed by</label><input id="po-need" type="date" className="input" value={f.needed_by} onChange={set('needed_by')} /></div>
    <div className="field"><label htmlFor="po-notes">What it is for</label><textarea id="po-notes" className="input" rows={2} value={f.notes} onChange={set('notes')} /></div>
  </Modal>;
}
export { NewPoDialog };

export function PoPage({ id }: { id: string }) {
  const { meta } = useMeta();
  const [d, setD] = useState<any>(null); const [err, setErr] = useState('');
  const [dlg, setDlg] = useState<null | { line: any } | { receive: any } | { ret: any } | 'void'>(null);
  const load = () => api(`/api/ops/purchasing/${encodeURIComponent(id)}`).then(x => { setD(x); setErr(''); }).catch(e => setErr(e.message));
  useEffect(() => { load(); }, [id]);
  if (err) return <div className="empty"><h1>{err}</h1><Link to="/purchasing">Back to purchasing</Link></div>;
  if (!d || !meta) return <Skeleton rows={8} />;
  const po = d.purchase_order, st = d.steps;
  const post = async (path: string, json: any, msg: string) => { try { await api(`/api/ops/purchasing/${po.id}/${path}`, { method: 'POST', json }); toast(msg); setDlg(null); load(); } catch (e: any) { toastErr(e.message); } };
  const setSupplier = async (sid: string) => { try { await api(`/api/ops/purchasing/${po.id}`, { method: 'PATCH', json: { supplier_id: sid } }); load(); } catch (e: any) { toastErr(e.message); } };
  const remove = async (l: any) => { if (!confirm(`Remove ${l.label}?`)) return; try { await api(`/api/ops/purchasing/${po.id}/lines/${l.id}`, { method: 'DELETE' }); load(); } catch (e: any) { toastErr(e.message); } };
  return <>
    <div className="ent-head">
      <div style={{ flex: 1, minWidth: 260 }}>
        <div className="crumb"><Link to="/purchasing">Purchasing</Link>{po.project_number && <> / <Link to={`/projects/${po.project_number}`}>{po.project_number}</Link></>}</div>
        <div className="row wrap"><h1>{po.number}</h1><span className={`pill ${TONE[po.status] ?? ''}`}>{po.status_label}</span><EditedMark tbl="purchase_orders" id={po.id} bump={po.updated_at} current={po} /></div>
        <div style={{ marginTop: 4, fontSize: 16 }}>{po.supplier ?? 'Supplier not picked yet'}</div>
        <div className="mute small">{po.project_number ? `${po.project_number} ${po.project_name}` : 'No project'}{po.needed_by ? ` · needed ${dayLabel(po.needed_by, { month: 'short', day: 'numeric' })}` : ''}{po.division_code ? ` · ${po.division_code}` : ''}{po.source ? ` · from ${po.source}` : ''}</div>
      </div>
      <div className="row wrap noprint">
        {st.approve && <button className="btn ghost sm" onClick={() => post('approve', { was: po.updated_at }, `${po.number} approved. It has not been emailed.`)}>Approve only</button>}
        {st.issue && <button className="btn ghost sm" onClick={() => post('issue', {}, 'Marked issued.')}>Mark issued to supplier</button>}
        {st.close && <button className="btn ghost sm" onClick={() => post('close', {}, `${po.number} closed.`)}>Close</button>}
        {st.void && <button className="btn ghost sm" onClick={() => setDlg('void')}>Void</button>}
        <button className="btn ghost sm" onClick={() => print()}>Print</button>
      </div>
    </div>
    {po.notes && <p className="small" style={{ marginTop: 0 }}>{po.notes}</p>}
    {po.status === 'draft' && d.needs_approval && <p className="small mute" style={{ marginTop: 0 }}>Over {cad(d.approve_over)}, so someone other than the person who started it approves it{st.approve ? '' : ''}.</p>}
    {st.edit && <div className="field" style={{ maxWidth: 360, marginBottom: 16 }}><label htmlFor="po-s">Supplier</label><select id="po-s" className="select" value={po.supplier_id} onChange={e => setSupplier(e.target.value)}><option value="">Pick a supplier</option>{d.suppliers.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>}

    {d.email && (po.status === 'draft' || po.status === 'approved' || po.emailed_at) && d.lines.length > 0 && po.supplier_id && <PoEmail po={po} m={d.email} st={st} onDone={load} />}
    <div className="kpis">
      <div className="kpi"><b>{cad(po.total)}</b><span>planned cost</span></div>
      <div className="kpi"><b>{cad(d.actual)}</b><span>spent so far</span></div>
      <div className="kpi"><b>{cad(d.recoverable)}</b><span>billable to the customer so far</span></div>
    </div>
    <div className="sheet" style={{ marginBottom: 14 }}>
      <div className="sheet-h"><h2>Lines</h2><span style={{ flex: 1 }} />{st.edit && <button className="btn ghost sm" onClick={() => setDlg({ line: {} })}>Add a line</button>}</div>
      {d.lines.length === 0 ? <div className="empty small">Nothing on it yet.</div> : <div className="scroll-x"><table className="log">
        <thead><tr><th>Item</th><th className="n">Qty</th><th className="n">Cost</th><th className="n">Planned</th><th>Used</th><th className="n">Spent</th><th>Billed at</th><th /></tr></thead>
        <tbody>{d.lines.map((l: any) => <tr key={l.id}>
          <td>{l.label}<div className="tiny mute">{l.category}{l.rental ? ` · on rent ${shortDay(l.start_date)}${l.end_date ? ` to ${shortDay(l.end_date)}` : ''}` : l.start_date ? ` · needed ${shortDay(l.start_date)}` : ''}</div>{l.flags.length > 0 && <ul className="ctl-flags">{l.flags.map((f: string, i: number) => <li key={i}>{f}</li>)}</ul>}</td>
          <td className="n">{l.qty} {l.uom}</td><td className="n">{cad2(l.unit_cost)}</td><td className="n">{cad(l.planned)}</td>
          <td className="small">{l.rental ? (l.returned_date ? `Back ${shortDay(l.returned_date)}, ${l.days_on} days` : l.days_on ? `Out ${l.days_on} days` : 'Not out yet') : `${l.used} of ${l.qty}${l.received_date ? `, last ${shortDay(l.received_date)}` : ''}`}</td>
          <td className="n">{cad(l.actual)}</td>
          <td className="small">{l.billable ? (l.bill_rate != null ? `${cad2(l.bill_rate)}/${l.uom}` : '') + (l.markup_pct ? ` (cost +${l.markup_pct}%)` : '') : <span className="mute">Not billable</span>}</td>
          <td className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
            {st.edit && <><button className="btn ghost sm" onClick={() => setDlg({ line: l })}>Edit</button><button className="btn ghost sm" aria-label={`Remove ${l.label}`} onClick={() => remove(l)}>Remove</button></>}
            {st.receive && !l.rental && <button className="btn ghost sm" onClick={() => setDlg({ receive: l })}>Receive</button>}
            {(st.receive || po.status === 'closed') && l.rental && can(meta, 'purchasing.receive') && (l.returned_date ? po.status !== 'closed' && <button className="btn ghost sm" onClick={() => post(`lines/${l.id}/return`, { date: '' }, 'Return taken back.')}>Take back return</button> : l.start_date <= d.today && <button className="btn ghost sm" onClick={() => setDlg({ ret: l })}>Returned</button>)}
          </td>
        </tr>)}</tbody>
      </table></div>}
      <p className="tiny mute" style={{ margin: '8px 16px 12px' }}>A rental is charged per day from on-rent until it is returned, or to today while it is still out. Other lines are charged on what was received. Billable lines go onto the project's master work order: rentals each day they are out, other lines the day they are received.</p>
    </div>
    {dlg && typeof dlg === 'object' && 'line' in dlg && <PoLineDialog po={po} l={dlg.line} cats={d.categories} onClose={() => setDlg(null)} onDone={() => { setDlg(null); load(); }} />}
    {dlg && typeof dlg === 'object' && 'receive' in dlg && <QtyDialog title={`Receive ${dlg.receive.label}`} label={`How many ${dlg.receive.uom} came in or were used? (a negative number corrects it)`} today={d.today} onClose={() => setDlg(null)} onSend={(qty, date) => post(`lines/${dlg.receive.id}/receive`, { qty, date }, 'Received.')} />}
    {dlg && typeof dlg === 'object' && 'ret' in dlg && <QtyDialog title={`${dlg.ret.label} returned`} label="" today={d.today} dateOnly onClose={() => setDlg(null)} onSend={(_q, date) => post(`lines/${dlg.ret.id}/return`, { date }, 'Marked returned.')} />}
    {dlg === 'void' && <VoidDialog onClose={() => setDlg(null)} onSend={r => post('void', { reason: r }, `${po.number} void.`)} />}
  </>;
}
/** The email to the supplier, written and waiting. Approving it is what sends it, so the person reads it first. */
function PoEmail({ po, m, st, onDone }: { po: any; m: any; st: any; onDone: () => void }) {
  const [to, setTo] = useState(m.to); const [note, setNote] = useState(po.email_note || m.opening); const [busy, setBusy] = useState(false);
  useEffect(() => { setTo(m.to); setNote(po.email_note || m.opening); }, [po.updated_at]);
  if (po.emailed_at) return <div className="sheet po-mail"><div className="sheet-b"><b>Emailed to {m.to}</b><div className="small mute">{new Date(po.emailed_at).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })} by {po.emailed_by}</div></div></div>;
  const can = st.approve || st.email, dirty = to !== m.to || note !== (po.email_note || m.opening);
  const send = async () => {
    setBusy(true);
    try {
      let was = po.updated_at;
      if (dirty) was = (await api(`/api/ops/purchasing/${po.id}`, { method: 'PATCH', json: { email_to: to.trim(), email_note: note.trim() === m.opening && !po.email_note ? '' : note } })).updated_at;
      const r = await api(`/api/ops/purchasing/${po.id}/${po.status === 'draft' ? 'approve' : 'email'}`, { method: 'POST', json: { email: true, was } });
      if (r.emailed) toast(`${po.number} approved and emailed to ${r.to}.`); else toastErr(`${po.status === 'draft' ? `${po.number} is approved. ` : ''}${r.why}`);
    } catch (e: any) { toastErr(e.message); } finally { setBusy(false); onDone(); }
  };
  return <div className="sheet po-mail noprint"><div className="sheet-h"><h2>Email to {po.supplier}</h2><span className="pill">{can ? 'Not sent: waits for you' : 'Not sent: waits for approval'}</span></div><div className="sheet-b">
    <div className="field"><label htmlFor="pm-to">To</label><input id="pm-to" type="email" className="input" value={to} readOnly={!can} onChange={e => setTo(e.target.value)} placeholder="orders@supplier.ca" /></div>
    <div className="po-letter"><div className="small mute">{m.subject}</div><p>{m.hello}</p>
      {can ? <textarea className="input" aria-label="Your words above the order" rows={2} value={note} onChange={e => setNote(e.target.value)} /> : <p>{note}</p>}
      <table><tbody>{m.rows.map((r: any, i: number) => <tr key={i}><td>{r.what}</td><td className="n">{r.qty}</td><td className="n hide-sm">{r.price}</td><td className="n">{r.total}</td></tr>)}<tr><td colSpan={2}><b>Total before GST</b></td><td className="hide-sm" /><td className="n"><b>{m.total}</b></td></tr></tbody></table>
      {m.needed_by && <p>Needed by {m.needed_by}.</p>}<p>Please put {po.number} on the invoice.</p><p>{m.from}</p></div>
    {can && <div className="row wrap" style={{ gap: 10 }}><button className="btn primary" disabled={busy || !to.trim() || !m.can} onClick={send}>{busy ? 'Sending…' : po.status === 'draft' ? 'Approve and email' : 'Email it'}</button><span className="small mute">{!m.can ? 'Email is not available here, so use Approve only.' : !to.trim() ? `Add ${po.supplier}’s email address first.` : 'Replies come to your own email.'}</span></div>}
  </div></div>;
}
function QtyDialog({ title, label, today, dateOnly, onClose, onSend }: { title: string; label: string; today: string; dateOnly?: boolean; onClose: () => void; onSend: (q: number, d: string) => void }) {
  const [q, setQ] = useState(''); const [d, setD] = useState(today);
  return <Modal title={title} onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" disabled={!dateOnly && !num(q)} onClick={() => onSend(num(q), d)}>Save</button></>}>
    {!dateOnly && <div className="field"><label htmlFor="q-q">{label}</label><input id="q-q" className="input" inputMode="decimal" value={q} onChange={e => setQ(e.target.value)} autoFocus /></div>}
    <div className="field"><label htmlFor="q-d">{dateOnly ? 'Off rent on' : 'Date'}</label><input id="q-d" type="date" className="input" max={today} value={d} onChange={e => setD(e.target.value)} /></div>
  </Modal>;
}
function VoidDialog({ onClose, onSend }: { onClose: () => void; onSend: (r: string) => void }) {
  const [r, setR] = useState('');
  return <Modal title="Void purchase order" onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" disabled={!r.trim()} onClick={() => onSend(r.trim())}>Void</button></>}>
    <div className="field"><label htmlFor="v-r">Why is it void?</label><textarea id="v-r" className="input" rows={2} value={r} onChange={e => setR(e.target.value)} autoFocus /></div>
  </Modal>;
}
function PoLineDialog({ po, l, cats, onClose, onDone }: { po: any; l: any; cats: [string, string][]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<any>(() => l.id ? { ...l, bill_rate: l.bill_rate ?? '', billable: !!l.billable } : { category: 'rental', qty: 1, uom: 'day', unit_cost: '', billable: true, markup_pct: 15, bill_rate: '', start_date: po.needed_by || '', end_date: '' });
  const set = (k: string) => (e: any) => setF((x: any) => ({ ...x, [k]: e.target.value }));
  const rental = f.category === 'rental';
  const save = async () => {
    const json = { ...f, qty: num(f.qty), unit_cost: num(f.unit_cost), markup_pct: num(f.markup_pct) || 0, bill_rate: f.bill_rate === '' ? null : num(f.bill_rate) };
    try { if (l.id) await api(`/api/ops/purchasing/${po.id}/lines/${l.id}`, { method: 'PATCH', json }); else await api(`/api/ops/purchasing/${po.id}/lines`, { method: 'POST', json }); onDone(); } catch (e: any) { toastErr(e.message); }
  };
  return <Modal title={l.id ? `Edit ${l.label}` : 'Add a line'} onClose={onClose} foot={<><button className="btn ghost sm" onClick={onClose}>Cancel</button><button className="btn sm" onClick={save}>{l.id ? 'Save' : 'Add'}</button></>}>
    <div className="two">
      <div className="field"><label htmlFor="pl-cat">Kind</label><select id="pl-cat" className="select" value={f.category} onChange={e => { const c = e.target.value; setF((x: any) => ({ ...x, category: c, uom: c === 'rental' ? 'day' : c === 'accommodation' ? 'night' : 'each' })); }}>{cats.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      {!rental && <div className="field"><label htmlFor="pl-uom">Unit</label><select id="pl-uom" className="select" value={f.uom} onChange={set('uom')}>{['each', 'hr', 'L', 'm3', 'km', 'night', 'lot'].map(u => <option key={u} value={u}>{u}</option>)}</select></div>}
    </div>
    <div className="field"><label htmlFor="pl-label">What it is</label><input id="pl-label" className="input" value={f.label ?? ''} onChange={set('label')} placeholder={rental ? 'Scissor lift, 19 ft' : 'Printer paper, case of 10'} /></div>
    <div className="two">
      <div className="field"><label htmlFor="pl-qty">Quantity</label><input id="pl-qty" className="input" inputMode="decimal" value={f.qty} onChange={set('qty')} /></div>
      <div className="field"><label htmlFor="pl-cost">Cost per {rental ? 'day' : f.uom}</label><input id="pl-cost" className="input" inputMode="decimal" value={f.unit_cost} onChange={set('unit_cost')} placeholder="$0" /></div>
    </div>
    <div className="two">
      <div className="field"><label htmlFor="pl-from">{rental ? 'On rent from' : 'Needed'}</label><input id="pl-from" type="date" className="input" value={f.start_date} onChange={set('start_date')} /></div>
      {rental && <div className="field"><label htmlFor="pl-to">Planned off rent</label><input id="pl-to" type="date" className="input" value={f.end_date} onChange={set('end_date')} /></div>}
    </div>
    <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={!!f.billable} onChange={e => setF((x: any) => ({ ...x, billable: e.target.checked }))} /> Billable to the customer</label>
    {f.billable && <div className="two">
      <div className="field"><label htmlFor="pl-bill">Bill rate</label><input id="pl-bill" className="input" inputMode="decimal" value={f.bill_rate} onChange={set('bill_rate')} placeholder="blank: cost plus markup" /></div>
      {f.bill_rate === '' && <div className="field"><label htmlFor="pl-mk">Markup %</label><input id="pl-mk" className="input" inputMode="decimal" value={f.markup_pct} onChange={set('markup_pct')} /></div>}
    </div>}
  </Modal>;
}
