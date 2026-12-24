// Parts to order: what booked jobs will run short of, who has enough of it and at what price, and one press to draft the
// orders. Each draft waits on its own page for Approve. Server: worker/src/ops/parts.ts.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { toast, toastErr, Skeleton, Link, useRoute } from '../ui';
import { dayLabel } from '../ops';

const cad = (n: number) => `$${n.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: string) => dayLabel(d, { weekday: 'short', month: 'short', day: 'numeric' });
export function PartsToOrder({ onOrders }: { onOrders: () => void }) {
  const { go } = useRoute();
  const [d, setD] = useState<any>(null); const [err, setErr] = useState(''); const [win, setWin] = useState({ from: '', to: '' });
  const [pick, setPick] = useState<Record<string, { off?: boolean; supplier?: string; qty?: string }>>({}); const [busy, setBusy] = useState(false); const [made, setMade] = useState<any>(null);
  const load = (w = win) => api(`/api/ops/parts/needs${w.from ? `?from=${w.from}&to=${w.to}` : ''}`).then(x => { setD(x); setErr(''); setWin({ from: x.from, to: x.to }); }).catch(e => setErr(e.message));
  useEffect(() => { load(); }, []);
  if (err && !d) return <div className="empty"><h2>{err}</h2></div>;
  if (!d) return <div style={{ padding: 16 }}><Skeleton rows={5} /></div>;
  const set = (id: string, v: any) => setPick(p => ({ ...p, [id]: { ...p[id], ...v } }));
  const chosen = (r: any) => { const p = pick[r.id] ?? {}; return r.choices.find((c: any) => c.supplier === (p.supplier ?? r.pick?.supplier)) ?? r.pick; };
  const qtyOf = (r: any) => Number(pick[r.id]?.qty ?? r.order), going = d.short.filter((r: any) => r.order > 0 && chosen(r) && !pick[r.id]?.off && qtyOf(r) > 0);
  const sups = new Set(going.map((r: any) => chosen(r).supplier)), total = going.reduce((n: number, r: any) => n + qtyOf(r) * chosen(r).price, 0);
  const draft = async () => {
    setBusy(true);
    try { const r = await api('/api/ops/parts/orders', { method: 'POST', json: { from: d.from, to: d.to, items: going.map((x: any) => ({ item_id: x.id, supplier: chosen(x).supplier, qty: qtyOf(x) })) } }); onOrders(); if (r.orders.length === 1) return go(`/purchasing/${r.orders[0].number}`); setMade(r); setPick({}); toast(`${r.orders.length} draft orders, ready to approve.`); await load(); }
    catch (e: any) { toastErr(e.message); load(); } finally { setBusy(false); }
  };
  const range = (k: 'from' | 'to') => (e: any) => { const w = { ...win, [k]: e.target.value }; if (w.to < w.from) w[k === 'from' ? 'to' : 'from'] = e.target.value; setWin(w); if (w.from && w.to) load(w); };
  return <div className="parts">
    <div className="parts-top">
      <p>Worked out from the jobs booked {day(d.from)} to {day(d.to)}: what is on their load lists, the usual parts for each type of unit, and the minimums you keep.</p>
      <div className="row" style={{ gap: 8 }}><label className="small">From<input type="date" className="input" value={win.from} onChange={range('from')} /></label><label className="small">To<input type="date" className="input" value={win.to} min={win.from} onChange={range('to')} /></label></div>
    </div>
    {made && <div className="parts-made" role="status"><b>Ready to approve:</b> {made.orders.map((o: any, i: number) => <span key={o.id}>{i > 0 && ', '}<Link to={`/purchasing/${o.number}`}>{o.number} {o.supplier}</Link> {cad(o.total)}</span>)}</div>}
    {d.short.length === 0 ? <div className="empty"><h2 style={{ marginBottom: 6 }}>Nothing runs short</h2><p>{d.jobs ? `The ${d.jobs} ${d.jobs === 1 ? 'job' : 'jobs'} booked in those days leave every part above its minimum.` : 'No jobs are booked in those days, and every part is above its minimum.'}</p></div>
      : <div className="parts-list">{d.short.map((r: any) => { const c = chosen(r), p = pick[r.id] ?? {}; return <article key={r.id} className={p.off ? 'off' : ''}>
        <header><div><h3>{r.name}</h3><span className="tiny mute">{r.sku}</span></div>{r.order > 0 && d.can_order && c && <label className="small row" style={{ gap: 6 }}><input type="checkbox" checked={!p.off} onChange={e => set(r.id, { off: !e.target.checked })} aria-label={`Order ${r.name}`} />Order</label>}</header>
        <dl><div><dt>On hand</dt><dd>{r.on_hand}</dd></div>{r.before > 0 && <div><dt>Used before then</dt><dd>{r.before}</dd></div>}<div><dt>Jobs will use</dt><dd>{r.needed}</dd></div><div className={r.left < 0 ? 'bad' : 'low'}><dt>Left after</dt><dd>{r.left}</dd></div><div><dt>Minimum</dt><dd>{r.min_qty}</dd></div>{r.on_order > 0 && <div><dt>On order</dt><dd>{r.on_order}</dd></div>}</dl>
        {(r.runs_out || r.jobs.length > 0) && <p className="small">{r.runs_out && <b className="parts-out">Runs out {day(r.runs_out)}. </b>}{r.jobs.map((j: any, i: number) => <span key={i}>{i > 0 && ', '}<Link to={`/jobs/${j.job_id}`}>{j.job}</Link> {j.unit} uses {j.qty}</span>)}</p>}
        {r.order === 0 ? <p className="small mute">Enough is already on order.</p> : <>
          {r.choices.length > 0 && <div className="parts-sup" role="radiogroup" aria-label={`Supplier for ${r.name}`}>{r.choices.map((x: any) => <label key={x.supplier} className={c?.supplier === x.supplier ? 'on' : ''}><input type="radio" name={`s-${r.id}`} checked={c?.supplier === x.supplier} disabled={!d.can_order} onChange={() => set(r.id, { supplier: x.supplier })} /><b>{x.supplier}</b><span className="num">{cad(x.price)}</span><span className={`tiny ${x.enough ? 'mute' : 'parts-out'}`}>{x.in_stock === null ? 'stock not shown' : `${x.in_stock} in stock`}{x.lead_days !== null ? ` · ${x.lead_days} ${x.lead_days === 1 ? 'day' : 'days'}` : ''}</span></label>)}</div>}
          <p className="small mute">{!p.supplier || p.supplier === r.pick?.supplier ? r.why : `You picked ${p.supplier}.${c && !c.enough ? ' Its sheet does not show enough for this order.' : ''}`}</p>
          {c && d.can_order && <div className="row" style={{ gap: 10 }}><label className="small row" style={{ gap: 6 }}>Order<input className="input" style={{ width: 84 }} inputMode="decimal" value={p.qty ?? String(r.order)} onChange={e => set(r.id, { qty: e.target.value })} aria-label={`How many ${r.name} to order`} /></label><span className="small num">{cad((qtyOf(r) || 0) * c.price)}</span></div>}
        </>}
      </article>; })}</div>}
    {d.jobs_without_parts.length > 0 && <div className="parts-bare"><b>{d.jobs_without_parts.length} booked {d.jobs_without_parts.length === 1 ? 'job lists' : 'jobs list'} no parts, so nothing is counted for {d.jobs_without_parts.length === 1 ? 'it' : 'them'}:</b> {d.jobs_without_parts.map((j: any, i: number) => <span key={j.id}>{i > 0 && ', '}<Link to={`/jobs/${j.id}`}>{j.number}</Link> {j.customer}</span>)}. Set the usual parts for that type of unit below, or add parts to the job’s load list.</div>}
    {going.length > 0 && d.can_order && <div className="parts-go"><span>{going.length} {going.length === 1 ? 'part' : 'parts'} from {sups.size} {sups.size === 1 ? 'supplier' : 'suppliers'}, <b className="num">{cad(total)}</b> before GST</span><button className="btn primary" disabled={busy} onClick={draft}>{busy ? 'Drafting…' : sups.size === 1 ? 'Draft the order' : `Draft ${sups.size} orders`}</button><span className="tiny mute">Nothing is sent. Each order waits for Approve.</span></div>}
    <Usual onChange={() => load()} />
  </div>;
}

/** What one unit of a type goes through, so a booked day turns into parts. */
function Usual({ onChange }: { onChange: () => void }) {
  const [d, setD] = useState<any>(null); const [items, setItems] = useState<any[]>([]); const [f, setF] = useState({ unit_type: '', item_id: '', qty: '1', per: 'day' });
  const load = () => api('/api/ops/parts/usual').then(setD).catch(() => {});
  useEffect(() => { load(); api('/api/ops/field/items').then(r => setItems(r.items)).catch(() => {}); }, []);
  if (!d) return null;
  const put = async (json: any, msg: string) => { try { await api('/api/ops/parts/usual', { method: 'PUT', json }); toast(msg); await load(); onChange(); return true; } catch (e: any) { toastErr(e.message); return false; } };
  const types = [...new Map(d.usual.map((u: any) => [u.unit_type, u.type_label ?? u.unit_type])).entries()] as [string, string][];
  return <section className="parts-usual"><h3>Usual parts by type of unit</h3><p className="small mute">What one unit normally goes through. It is used for any booked job whose load list does not name the part.</p>
    {types.map(([k, l]) => <div key={k} className="parts-type"><b>{l}</b>{d.usual.filter((u: any) => u.unit_type === k).map((u: any) => <span key={u.id} className="parts-use">{u.qty} {u.item} a {u.per}{d.can_edit && <button type="button" className="linkish" aria-label={`Remove ${u.item} from ${l}`} onClick={() => put({ unit_type: k, item_id: u.item_id, qty: 0 }, 'Taken off.')}>Remove</button>}</span>)}</div>)}
    {!types.length && <p className="small">None set yet.</p>}
    {d.can_edit && <form className="parts-add" onSubmit={async e => { e.preventDefault(); if (await put(f, 'Saved.')) setF(x => ({ ...x, item_id: '', qty: '1' })); }}>
      <select className="select" aria-label="Type of unit" value={f.unit_type} onChange={e => setF({ ...f, unit_type: e.target.value })}><option value="">Type of unit</option>{d.types.map((t: any) => <option key={t.code} value={t.code}>{t.label}</option>)}</select>
      <select className="select" aria-label="Part" value={f.item_id} onChange={e => setF({ ...f, item_id: e.target.value })}><option value="">Part</option>{items.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
      <input className="input" aria-label="How many" inputMode="decimal" value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} />
      <select className="select" aria-label="How often" value={f.per} onChange={e => setF({ ...f, per: e.target.value })}><option value="day">a day</option><option value="job">a job</option></select>
      <button className="btn ghost" disabled={!f.unit_type || !f.item_id || !(Number(f.qty) > 0)}>Add</button></form>}
  </section>;
}
