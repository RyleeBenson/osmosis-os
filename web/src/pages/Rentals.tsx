// Rentals: what the company rents or sells, the requests from its booking page, what's out and what's due back.
// Every request waits for a person here. Confirming is the moment something is promised; nothing is charged in Ops.
import { EditedMark } from '../history';
import { placeTo } from '../place';
const LSD_RE = /^\d{1,2}-\d{1,2}-\d{1,3}-\d{1,2}\s?W\d$/i;
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import { RecordFiles } from '../attach';
import { toast, Skeleton, Link, toastErr } from '../ui';
import { useMeta, can, addDays, isCrew, ow, vw } from '../ops';
import { linkify, type TextLink } from '../ask';

export const cad = (n: number | null | undefined) => n == null ? '' : `$${Number(n).toLocaleString('en-CA', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const ST: Record<string, string> = { requested: 'amber', confirmed: 'blue', out: '', returned: 'green', sold: 'green', declined: 'red', cancelled: '' };
const fmtDay = (d: string) => d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';
export const prices = (i: any) => [i.price_day != null && `${cad(i.price_day)}/day`, i.price_week != null && `${cad(i.price_week)}/week`, i.price_month != null && `${cad(i.price_month)}/month`, i.price_once != null && `${cad(i.price_once)} one-time`].filter(Boolean).join(' · ');

function Modal({ title, onClose, children, foot }: { title: string; onClose: () => void; children: React.ReactNode; foot?: React.ReactNode }) {
  return createPortal(<div className="modal-back" onClick={onClose}><div className="modal" role="dialog" aria-label={title} onClick={e => e.stopPropagation()}>
    <div className="panel-h"><h2>{title}</h2><span style={{ flex: 1 }} /><button className="x" aria-label="Close" onClick={onClose}>×</button></div>
    <div className="panel-b" style={{ overflowY: 'auto' }}>{children}</div>
    {foot && <div className="panel-f">{foot}</div>}
  </div></div>, document.body);
}

export default function Rentals() {
  const { meta } = useMeta();
  const [d, setD] = useState<any>(null);
  const [tab, setTab] = useState<'bookings' | 'items' | 'page'>(() => (new URLSearchParams(location.search).get('tab') as any) || 'bookings');
  const [confirming, setConfirming] = useState<any>(null);
  const [editing, setEditing] = useState<any>(null);
  const [adding, setAdding] = useState(false);
  const [newReq, setNewReq] = useState(false);
  const [filesOn, setFilesOn] = useState<string | null>(null);
  // /rentals?open=R-1001 opens that one rental (links from Home, the brief and Ask).
  const [openNo, setOpenNo] = useState<string | null>(() => new URLSearchParams(location.search).get('open'));
  useEffect(() => { const f = () => setOpenNo(new URLSearchParams(location.search).get('open')); window.addEventListener('popstate', f); return () => window.removeEventListener('popstate', f); }, []);
  const load = () => api('/api/ops/rentals').then(setD).catch(e => toastErr(e.message));
  useEffect(() => { load(); }, []);
  if (!meta) return null;
  if (!can(meta, 'rentals')) return <div className="empty">Rentals are not part of your role.</div>;
  if (!d) return <Skeleton rows={8} />;
  const confirmer = can(meta, 'rentals.confirm'), writer = can(meta, 'rentals.write'), field = isCrew(meta.role);
  const act = async (r: any, what: string, json: any = {}) => {
    try { await api(`/api/ops/rentals/${r.id}/${what}`, { method: 'POST', json }); toast({ out: r.kind === 'buy' ? `${r.number} handed over.` : `${r.number} is out.`, return: `${r.number} is back.`, cancel: `${r.number} cancelled.`, decline: `${r.number} declined.` }[what] ?? 'Done.'); load(); }
    catch (e: any) { toastErr(e.message); }
  };
  const allGroups: [string, any[], string][] = [
    ['Waiting to be confirmed', d.rentals.filter((r: any) => r.status === 'requested'), 'Nothing is promised to these customers until a person confirms.'],
    ['Out', d.rentals.filter((r: any) => r.status === 'out'), ''],
    ['Confirmed, not out yet', d.rentals.filter((r: any) => r.status === 'confirmed'), ''],
    ['Done lately', d.rentals.filter((r: any) => ['returned', 'sold', 'declined', 'cancelled'].includes(r.status)), ''],
  ];
  const opened = openNo ? d.rentals.find((r: any) => r.number === openNo) : null;
  const groups = opened ? allGroups.map(([t, rows, n]) => [t, rows.filter((r: any) => r === opened), n] as [string, any[], string]).filter(g => g[1].length) : allGroups;
  const showAll = () => { history.replaceState(null, '', '/rentals'); setOpenNo(null); };
  return (
    <>
      <div className="head">
        <div><h1>Rentals</h1><p>{field ? 'What is out on rent and when it comes back.' : `${ow('Trucks, trailers, tanks and tools you rent out', 'Everything you rent out')}, and supplies you sell. Customers ask on your booking page; a person confirms before anything is promised. No payment is taken here yet.`}</p></div>
        {confirmer && <div className="row"><button className="btn sm" onClick={() => setNewReq(true)}>Take a request</button></div>}
      </div>
      <div className="kpis">
        <div className={`kpi ${d.counts.waiting ? 'amber' : ''}`}><b>{d.counts.waiting}</b><span>waiting to be confirmed</span></div>
        <div className="kpi"><b>{d.counts.out}</b><span>out now</span></div>
        <div className="kpi"><b>{d.counts.dueToday}</b><span>due back today</span></div>
        <div className={`kpi ${d.counts.overdue ? 'red' : ''}`}><b>{d.counts.overdue}</b><span>overdue</span></div>
      </div>
      <div className="seg tabs" role="tablist" style={{ marginBottom: 12 }}>
        <button role="tab" aria-selected={tab === 'bookings'} className={tab === 'bookings' ? 'on' : ''} onClick={() => setTab('bookings')}>Bookings</button>
        <button role="tab" aria-selected={tab === 'items'} className={tab === 'items' ? 'on' : ''} onClick={() => setTab('items')}>{field ? 'Items' : 'Items and prices'}</button>
        {can(meta, 'admin') && <button role="tab" aria-selected={tab === 'page'} className={tab === 'page' ? 'on' : ''} onClick={() => setTab('page')}>Booking page</button>}
      </div>

      {tab === 'bookings' && openNo && <div className="row small rental-open" style={{ marginBottom: 10 }}>{opened ? <>Showing <b className="mono">{opened.number}</b> only.</> : <>{openNo} isn't in your rentals any more.</>}<button className="btn ghost sm" onClick={showAll}>Show all rentals</button></div>}
      {tab === 'bookings' && groups.map(([title, rows, note]) => rows.length > 0 || (!openNo && title === 'Waiting to be confirmed') ? (
        <div key={title} className="sheet" style={{ marginBottom: 14 }}>
          <div className="sheet-h"><h2>{title}</h2><span className="tiny mute">{rows.length}</span></div>
          {note && rows.length > 0 && <div className="sheet-b" style={{ paddingTop: 0 }}><p className="tiny mute" style={{ margin: 0 }}>{note}</p></div>}
          {rows.length === 0 ? <div className="empty small">No requests waiting.</div> : rows.map((r: any) => (
            <div key={r.id} className="sheet-b rental-row" style={{ borderTop: '1px solid var(--rule-2)' }}>
              <div className="row" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'baseline' }}>
                <span className="mono small">{r.number}</span>
                <span className={`pill ${r.overdue ? 'red' : r.due_today ? 'amber' : ST[r.status] ?? ''}`}>{r.overdue ? 'Overdue' : r.due_today ? 'Due back today' : r.status_label}</span>
                <b>{r.qty > 1 ? `${r.qty} × ` : ''}{r.item}</b>
                <span className="small">{r.kind === 'buy' ? 'to buy' : ''} for {r.customer_id && !field ? <Link to={`/customers/${r.customer_id}`}>{r.who}</Link> : r.who}</span>
                {r.source === 'booking_page' && <span className="tiny mute">from the booking page</span>}
              </div>
              <div className="small" style={{ marginTop: 4 }}>
                {r.kind === 'buy' ? `${r.handoff === 'delivery' ? 'Deliver' : 'Pick up'} ${fmtDay(r.start_date)}` : <>{fmtDay(r.start_date)} to <b className={r.overdue ? 'err' : ''}>{fmtDay(r.end_date)}</b></>}
                {r.handoff === 'delivery' && r.place ? <> · deliver to {LSD_RE.test(r.place.trim()) ? <Link to={placeTo('lsd', r.place.trim(), r.place.trim())}>{r.place}</Link> : r.place}</> : r.kind === 'rent' ? ` · ${r.handoff === 'delivery' ? 'delivery' : `pickup at the ${vw().yard}`}` : ''}
                {!field && r.estimate != null && <span className="mute"> · estimate {cad(r.estimate)} ({r.price_note})</span>}
              </div>
              {!field && (r.contact_name || r.contact_phone || r.contact_email) && <div className="tiny mute" style={{ marginTop: 4 }}>
                {[r.contact_name, r.contact_company && r.contact_company !== r.who ? r.contact_company : '', r.contact_phone, r.contact_email].filter(Boolean).join(' · ')}
              </div>}
              {!field && r.message && <p className="small" style={{ margin: '6px 0 0' }}>“{r.message}”</p>}
              {r.status === 'declined' && r.decline_reason && <p className="tiny mute" style={{ margin: '4px 0 0' }}>Declined: {r.decline_reason}</p>}
              {r.status === 'returned' && <p className="tiny mute" style={{ margin: '4px 0 0' }}>Back {r.returned_at ? new Date(r.returned_at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }) : ''}{r.returned_by ? `, checked in by ${r.returned_by}` : ''}{r.return_note ? `: ${r.return_note}` : ''}</p>}
              {r.status !== 'requested' && r.confirmed_by && !['declined', 'cancelled'].includes(r.status) && <p className="tiny mute" style={{ margin: '4px 0 0' }}>Confirmed by {r.confirmed_by}</p>}
              {(confirmer || r.files > 0) && (filesOn === r.id
                ? <div style={{ marginTop: 8 }}><RecordFiles owner="rental" id={r.id} note="delivery slips, condition photos" /></div>
                : <button type="button" className="linkish tiny" style={{ marginTop: 6 }} aria-label={`Files on ${r.number}`} onClick={() => setFilesOn(r.id)}>{r.files > 0 ? `Files (${r.files})` : 'Attach a file'}</button>)}
              {confirmer && <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                {r.status === 'requested' && <><button className="btn sm" onClick={() => setConfirming(r)}>Check and confirm</button><button className="btn ghost sm" onClick={() => { const why = prompt(`Why can't ${r.who} have it? (kept with ${r.number})`); if (why !== null) act(r, 'decline', { reason: why }); }}>Decline</button></>}
                {r.status === 'confirmed' && <><button className="btn sm" onClick={() => act(r, 'out')}>{r.kind === 'buy' ? 'Mark handed over' : 'Mark out'}</button><button className="btn ghost sm" onClick={() => { const why = prompt(`Cancel ${r.number}? Reason (kept with it):`); if (why !== null) act(r, 'cancel', { reason: why }); }}>Cancel</button></>}
                {r.status === 'out' && <button className="btn sm" onClick={() => { const note = prompt(`${r.item} back from ${r.who}. Anything to note (damage, hours, fuel)?`, ''); if (note !== null) act(r, 'return', { note }); }}>Mark returned</button>}
                {!d.guest && r.contact_phone && ['requested', 'confirmed', 'out'].includes(r.status) && <a className="btn ghost sm" href={`tel:${r.contact_phone.replace(/[^+\d]/g, '')}`}>Call</a>}
                {r.unit_id && r.booking_id && ['confirmed', 'out'].includes(r.status) && <Link to={`/board?d=${r.start_date}`} className="btn ghost sm">On the board</Link>}
              </div>}
            </div>
          ))}
        </div>
      ) : null)}

      {tab === 'items' && <div className="sheet">
        <div className="sheet-h"><h2>{field ? 'Items' : 'Items and prices'}</h2><span style={{ flex: 1 }} />{writer && <button className="btn sm" onClick={() => setAdding(true)}>Add an item</button>}</div>
        {d.items.length === 0 ? <div className="empty small">Nothing listed yet. {writer ? `Add ${ow('a truck, trailer, tank, tool', 'something you rent out')} or a stock item and set its prices.` : ''}</div> : <div className="scroll-x"><table className="log">
          <thead><tr><th>Item</th><th>Offered</th>{!field && <th>Prices</th>}<th>Today</th>{writer && <th />}</tr></thead>
          <tbody>{d.items.map((i: any) => <tr key={i.id} style={i.active ? undefined : { opacity: .55 }}>
            <td><b>{i.name}</b><div className="tiny mute">{[i.category, i.kind === 'unit' ? 'fleet unit' : i.kind === 'item' ? `stock ${i.item_sku ?? ''}` : i.asset_code ? `tag ${i.asset_code}` : 'equipment', i.qty > 1 ? `${i.qty} in the fleet` : ''].filter(Boolean).join(' · ')}</div></td>
            <td className="small">{[i.rent && 'Rent', i.sell && 'Sell'].filter(Boolean).join(', ') || '—'}{!i.listed && <div className="tiny mute">not on the booking page</div>}{!i.active && <div className="tiny mute">no longer offered</div>}</td>
            {!field && <td className="small">{i.rent && prices(i)}{i.sell && i.sale_price != null && <div>{cad(i.sale_price)} each to buy</div>}{!prices(i) && i.sale_price == null && <span className="mute">Price on request</span>}</td>}
            <td className="small">{i.out > 0 ? <span className="pill">{i.qty > 1 ? `${i.out} of ${i.qty} out` : 'Out'}</span> : i.today ? (i.today.ok ? <span className="pill green">Free</span> : <span title={i.today.reasons.join(' ')} className="pill amber">Not available</span>) : <span className="mute">—</span>}
              {i.today && !i.today.ok && <div className="tiny mute" style={{ maxWidth: 260 }}>{i.today.reasons[0]}</div>}</td>
            {writer && <td><button className="btn ghost sm" onClick={() => setEditing(i)}>Edit</button></td>}
          </tr>)}</tbody>
        </table></div>}
      </div>}

      {tab === 'page' && <PageSettings page={d.page} reload={load} />}

      {confirming && <ConfirmDialog r={confirming} customers={d.customers} onClose={() => setConfirming(null)} onDone={() => { setConfirming(null); load(); }} />}
      {editing && <ItemDialog item={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); load(); }} />}
      {adding && <AddDialog onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); setTab('items'); }} />}
      {newReq && <RequestDialog items={d.items.filter((i: any) => i.active)} customers={d.customers} today={d.today} onClose={() => setNewReq(false)} onDone={() => { setNewReq(false); load(); }} />}
    </>
  );
}

function ConfirmDialog({ r, customers, onClose, onDone }: { r: any; customers: any[]; onClose: () => void; onDone: () => void }) {
  const guess = customers.find(c => r.contact_company && c.name.toLowerCase() === r.contact_company.toLowerCase())?.id ?? '';
  const [customer, setCustomer] = useState<string>(r.customer_id ?? guess);
  const [check, setCheck] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api(`/api/ops/rentals/items/${r.rental_item_id}/check?kind=${r.kind}&qty=${r.qty}&start=${r.start_date}&end=${r.end_date}`).then(setCheck).catch(e => setCheck({ ok: false, reasons: [e.message] })); }, [r.id]);
  async function go() {
    setBusy(true);
    try { await api(`/api/ops/rentals/${r.id}/confirm`, { method: 'POST', json: { customer_id: customer || null } }); toast(`${r.number} confirmed. Let ${r.contact_name || r.who} know.`); onDone(); }
    catch (e: any) { toastErr(e.message); setBusy(false); }
  }
  return <Modal title={`Confirm ${r.number}`} onClose={onClose} foot={<><span className="tiny mute" style={{ flex: 1 }}>Confirming promises it to the customer. Nothing is charged.</span><button className="btn ghost" onClick={onClose}>Not yet</button><button className="btn" disabled={busy || !check?.ok} onClick={go}>{busy ? 'Confirming…' : 'Confirm'}</button></>}>
    <p style={{ marginTop: 0 }}><b>{r.qty > 1 ? `${r.qty} × ` : ''}{r.item}</b> {r.kind === 'buy' ? `to buy, ${r.handoff === 'delivery' ? 'delivered' : 'picked up'} ${fmtDay(r.start_date)}` : `from ${fmtDay(r.start_date)} to ${fmtDay(r.end_date)}`}{r.place ? `, to ${r.place}` : ''}.</p>
    {check == null ? <p className="small mute">Checking the dates…</p> : check.ok
      ? <div className="cf ok" style={{ marginBottom: 12 }}><i>✓</i>Free on those dates.{check.estimate?.total != null ? ` Estimate ${cad(check.estimate.total)} (${check.estimate.note}).` : ''}</div>
      : <div className="cf warn" style={{ marginBottom: 12 }}><i>!</i><div>Can't be confirmed as asked: {check.reasons.join(' ')} Call the customer about other dates or another unit, or decline it.</div></div>}
    <div className="field"><label>Customer</label>
      <select className="select" value={customer} onChange={e => setCustomer(e.target.value)}><option value="">Not a customer on file ({r.contact_company || r.contact_name || 'unnamed'})</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
    </div>
    <p className="tiny mute">Who asked: {[r.contact_name, r.contact_company, r.contact_phone, r.contact_email].filter(Boolean).join(' · ') || 'typed in by the office'}</p>
  </Modal>;
}

function ItemDialog({ item, onClose, onDone }: { item: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<any>({ ...item });
  const fixed = !!(item.unit_id || item.asset_id);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const N = (k: string, label: string) => <div className="field"><label>{label}</label><input className="input" inputMode="decimal" value={f[k] ?? ''} onChange={set(k)} placeholder="—" /></div>;
  async function save() {
    try { await api(`/api/ops/rentals/items/${item.id}`, { method: 'PATCH', json: f }); toast('Saved.'); onDone(); } catch (e: any) { toastErr(e.message); }
  }
  return <Modal title={`Edit ${item.name}`} onClose={onClose} foot={<><span style={{ flex: 1 }} /><button className="btn ghost" onClick={onClose}>Close</button><button className="btn" onClick={save}>Save</button></>}>
    <div className="stack">
      <div className="row"><EditedMark tbl="rental_items" id={item.id} bump={item.updated_at} current={item} onRestore={onDone} /></div>
      <div className="field"><label>Name customers see</label><input className="input" value={f.name ?? ''} onChange={set('name')} /></div>
      <div className="two"><div className="field"><label>Category</label><input className="input" value={f.category ?? ''} onChange={set('category')} placeholder={ow('Trucks, Tanks, Tools…', 'Tents, Cameras, Tools…')} /></div>
        <div className="field"><label>How many {fixed ? '(one unit)' : ''}</label><input className="input" inputMode="numeric" disabled={fixed} value={f.qty ?? 1} onChange={set('qty')} /></div></div>
      <div className="field"><label>Description on the booking page</label><textarea className="input" rows={2} value={f.description ?? ''} onChange={set('description')} /></div>
      <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={!!f.rent} onChange={set('rent')} />Offer for rent</label>
      {f.rent && <><div className="two">{N('price_day', 'Per day')}{N('price_week', 'Per week')}</div><div className="two">{N('price_month', 'Per month')}{N('price_once', 'One-time fee')}</div>
        <p className="tiny mute" style={{ margin: 0 }}>Estimates use the cheapest mix of months, weeks and days, plus the one-time fee. Leave a box empty to not offer that rate.</p></>}
      <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={!!f.sell} onChange={set('sell')} />Offer for sale</label>
      {f.sell && N('sale_price', 'Sale price, each')}
      <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={!!f.listed} onChange={set('listed')} />Show on the booking page</label>
      <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={!!f.active} onChange={set('active')} />Still offered</label>
      <div className="field"><label>Notes (only your team sees these)</label><textarea className="input" rows={2} value={f.notes ?? ''} onChange={set('notes')} /></div>
    </div>
  </Modal>;
}

function AddDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [o, setO] = useState<any>(null);
  const [src, setSrc] = useState<'unit' | 'asset' | 'item' | 'hand'>('unit');
  const [pick, setPick] = useState('');
  const [name, setName] = useState('');
  useEffect(() => { api('/api/ops/rentals/options').then(setO).catch(e => toastErr(e.message)); }, []);
  async function add() {
    const json: any = src === 'unit' ? { unit_id: pick } : src === 'asset' ? { asset_id: pick } : src === 'item' ? { item_id: pick, rent: false, sell: true } : { name, kind: 'equipment' };
    try { const r = await api('/api/ops/rentals/items', { method: 'POST', json }); toast('Added. Set its prices.'); onDone(); void r; } catch (e: any) { toastErr(e.message); }
  }
  const list = !o ? [] : src === 'unit' ? o.units.map((u: any) => [u.id, `${u.unit_no} · ${u.type_label ?? u.type}${u.status !== 'active' ? ` (${u.status.replace(/_/g, ' ')})` : ''}`, u.listed]) : src === 'asset' ? o.assets.map((a: any) => [a.id, `${a.name} · ${a.code}`, a.listed]) : src === 'item' ? o.items.map((i: any) => [i.id, `${i.name}${i.sku ? ` · ${i.sku}` : ''} · ${i.on_hand} on hand`, i.listed]) : [];
  return <Modal title="Add an item to rent or sell" onClose={onClose} foot={<><span style={{ flex: 1 }} /><button className="btn ghost" onClick={onClose}>Close</button><button className="btn" disabled={src === 'hand' ? !name.trim() : !pick} onClick={add}>Add</button></>}>
    <div className="stack">
      <div className="seg" role="tablist">{([['unit', 'Fleet unit'], ['asset', 'Tagged equipment'], ['item', 'Stock item'], ['hand', 'Type it in']] as const).map(([k, l]) => <button key={k} className={src === k ? 'on' : ''} onClick={() => { setSrc(k); setPick(''); }}>{l}</button>)}</div>
      {src === 'hand' ? <div className="field"><label>Name</label><input className="input" value={name} onChange={e => setName(e.target.value)} placeholder={`e.g. ${ow('Indirect-fired heater, 500k BTU', 'Folding table, 6 ft')}`} /></div>
        : !o ? <p className="small mute">Loading…</p> : <div className="field"><label>{src === 'unit' ? ow('Truck, trailer or tank', 'Vehicle or unit') : src === 'asset' ? 'Labelled equipment' : 'Stock item'}</label>
          <select className="select" value={pick} onChange={e => setPick(e.target.value)}><option value="">Pick one</option>{list.map(([id, label, listed]: any) => <option key={id} value={id} disabled={listed && src !== 'item'}>{label}{listed ? ' · already listed' : ''}</option>)}</select></div>}
      <p className="tiny mute" style={{ margin: 0 }}>Units and labelled equipment keep the status they have in Fleet and Equipment: one that is down is never offered as available.</p>
    </div>
  </Modal>;
}

function RequestDialog({ items, customers, today, onClose, onDone }: { items: any[]; customers: any[]; today: string; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<any>({ rental_item_id: '', kind: 'rent', qty: 1, start_date: addDays(today, 1), end_date: addDays(today, 3), handoff: 'pickup', place: '', customer_id: '', contact_name: '', contact_phone: '', message: '' });
  const [check, setCheck] = useState<any>(null);
  const it = items.find(i => i.id === f.rental_item_id);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  useEffect(() => {
    if (!f.rental_item_id) { setCheck(null); return; }
    const end = f.kind === 'buy' ? f.start_date : f.end_date;
    api(`/api/ops/rentals/items/${f.rental_item_id}/check?kind=${f.kind}&qty=${f.qty}&start=${f.start_date}&end=${end}`).then(setCheck).catch(e => setCheck({ ok: false, reasons: [e.message] }));
  }, [f.rental_item_id, f.kind, f.qty, f.start_date, f.end_date]);
  async function save() {
    try { const r = await api('/api/ops/rentals', { method: 'POST', json: { ...f, end_date: f.kind === 'buy' ? f.start_date : f.end_date } }); toast(`${r.number} saved. Confirm it when you have checked that it is free.`); onDone(); } catch (e: any) { toastErr(e.message); }
  }
  return <Modal title="Take a request" onClose={onClose} foot={<><span className="tiny mute" style={{ flex: 1 }}>Saved as a request. It still needs a person to confirm it.</span><button className="btn ghost" onClick={onClose}>Close</button><button className="btn" disabled={!f.rental_item_id} onClick={save}>Save request</button></>}>
    <div className="stack">
      <div className="field"><label>Item</label><select className="select" value={f.rental_item_id} onChange={e => { const i = items.find(x => x.id === e.target.value); setF({ ...f, rental_item_id: e.target.value, kind: i && !i.rent ? 'buy' : 'rent' }); }}><option value="">Pick one</option>{items.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select></div>
      {it?.rent && it?.sell && <div className="seg"><button className={f.kind === 'rent' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'rent' })}>Rent</button><button className={f.kind === 'buy' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'buy' })}>Buy</button></div>}
      <div className="two"><div className="field"><label>{f.kind === 'buy' ? 'Pick up or deliver on' : 'Out on'}</label><input className="input" type="date" min={today} value={f.start_date} onChange={set('start_date')} /></div>
        {f.kind === 'rent' ? <div className="field"><label>Back on</label><input className="input" type="date" min={f.start_date} value={f.end_date} onChange={set('end_date')} /></div>
          : <div className="field"><label>How many</label><input className="input" inputMode="numeric" value={f.qty} onChange={set('qty')} /></div>}</div>
      {f.kind === 'rent' && it && it.qty > 1 && <div className="field"><label>How many (of {it.qty})</label><input className="input" inputMode="numeric" value={f.qty} onChange={set('qty')} /></div>}
      {check && (check.ok ? <div className="cf ok"><i>✓</i>Free.{check.estimate?.total != null ? ` Estimate ${cad(check.estimate.total)} (${check.estimate.note}).` : ''}</div> : <div className="cf warn"><i>!</i>{check.reasons.join(' ')}</div>)}
      <div className="field"><label>Customer</label><select className="select" value={f.customer_id} onChange={set('customer_id')}><option value="">Someone new (type below)</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
      <div className="two"><div className="field"><label>Contact name</label><input className="input" value={f.contact_name} onChange={set('contact_name')} /></div><div className="field"><label>Phone</label><input className="input" type="tel" value={f.contact_phone} onChange={set('contact_phone')} /></div></div>
      <div className="seg"><button className={f.handoff === 'pickup' ? 'on' : ''} onClick={() => setF({ ...f, handoff: 'pickup' })}>Pickup at the {vw().yard}</button><button className={f.handoff === 'delivery' ? 'on' : ''} onClick={() => setF({ ...f, handoff: 'delivery' })}>Deliver</button></div>
      {f.handoff === 'delivery' && <div className="field"><label>Deliver to ({ow('site, LSD or address', 'site or address')})</label><input className="input" value={f.place} onChange={set('place')} /></div>}
      <div className="field"><label>Note</label><input className="input" value={f.message} onChange={set('message')} /></div>
    </div>
  </Modal>;
}

function PageSettings({ page, reload }: { page: any; reload: () => void }) {
  const [slug, setSlug] = useState(page.slug);
  const [busy, setBusy] = useState(false);
  async function save(json: any) {
    setBusy(true);
    try { await api('/api/ops/rentals/page', { method: 'PUT', json }); toast('Saved.'); reload(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  return <div className="sheet">
    <div className="sheet-h"><h2>Your booking page</h2><span className={`pill ${page.on ? 'green' : ''}`}>{page.on ? 'On' : 'Off'}</span></div>
    <div className="sheet-b stack">
      <p className="small" style={{ margin: 0 }}>Customers see what you list here with your prices and whether it is free on their dates, and send a request. Every request waits for a person on the Bookings tab. Nothing is charged online yet.</p>
      <div className="field"><label>Address</label>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}><input className="input" style={{ maxWidth: 240 }} value={slug} onChange={e => setSlug(e.target.value.toLowerCase())} aria-label="Booking page address" /><span className="small mute">.book.serviceroad.ca</span>
          <button className="btn ghost sm" disabled={busy || slug === page.slug} onClick={() => save({ slug })}>Change</button></div>
      </div>
      {page.slug && <p className="small" style={{ margin: 0 }}>Works now at <a href={page.url} target="_blank" rel="noreferrer">{page.url.replace(/^https?:\/\//, '')}</a>. <span className="mute">{page.hostname} is not connected yet.</span></p>}
      <div className="row" style={{ gap: 8 }}>{page.on ? <button className="btn ghost sm" disabled={busy} onClick={() => save({ on: false })}>Turn the page off</button> : <button className="btn sm" disabled={busy} onClick={() => save({ on: true })}>Turn the page on</button>}</div>
    </div>
  </div>;
}

/** Home and the board: rentals due back, overdue and waiting. */
export function RentalsCard({ r, links }: { r: any; links?: TextLink[] }) {
  if (!r || (!r.waiting && !r.overdue.length && !r.dueToday.length && !r.out)) return null;
  // Each line opens that rental, not the list (review finding 2).
  const line = (x: any) => <li key={x.number}><Link to={`/rentals?open=${encodeURIComponent(x.number)}`}><span className="mono tiny">{x.number}</span> {x.item}</Link> · {linkify(x.who, links, x.number)}{x.kind === 'buy' ? ' (to buy)' : ` · ${fmtDay(x.from)} to ${fmtDay(x.to)}`}</li>;
  return <div className="sheet">
    <div className="sheet-h"><h2>Rentals</h2><span style={{ flex: 1 }} /><Link to="/rentals" className="btn ghost sm">Open</Link></div>
    <div className="sheet-b small">
      {r.waiting > 0 && <><div><span className="pill amber">{r.waiting} waiting to be confirmed</span></div><ul style={{ margin: '6px 0 10px 18px' }}>{r.requests.slice(0, 3).map(line)}</ul></>}
      {r.overdue.length > 0 && <><div><span className="pill red">{r.overdue.length} overdue</span></div><ul style={{ margin: '6px 0 10px 18px' }}>{r.overdue.map(line)}</ul></>}
      {r.dueToday.length > 0 && <><div><b>Due back today</b></div><ul style={{ margin: '6px 0 10px 18px' }}>{r.dueToday.map(line)}</ul></>}
      <div className="tiny mute">{r.out} out now{r.dueThisWeek.length ? ` · ${r.dueThisWeek.length} more due back this week` : ''}</div>
    </div>
  </div>;
}
