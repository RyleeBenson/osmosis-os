// Work orders → customer approval → invoices. The team fills the work order in on the phone (with or without
// signal), the customer signs on the screen or approves from an emailed link or the portal, the office reviews
// what the checks flagged, then rolls approved work orders into invoices and exports them to accounting.
import { HOME, cash, cur, plainName, roundTo, sym } from '../../../worker/src/ops/currency';
import { EditedMark } from '../history';
import { RecordFiles } from '../attach';
import { placeTo } from '../place';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, openCompany, waitingHere } from '../api';
import { Link, useRoute, toast, Skeleton, NameLink, toastErr } from '../ui';
import { useMeta, can, dayLabel, hm, isCrew, ow, say, vw, cap, coTax, setMoney } from '../ops';
import { NotIn, TaxAsk, TaxMoved, TaxRow } from '../tax';
import { numbered, taxLabel, taxNumber, taxOn, type Tax } from '../../../worker/src/ops/tax';
import { Comments } from './Team';
import { InvoicePayments, PrintPayLine, useInvoicePay } from '../payments';
import { PRODUCT } from '../../../worker/src/brand';

export const TONE: Record<string, string> = { draft: '', submitted: 'amber', signed: 'blue', approved: 'green', disputed: 'red', invoiced: '', void: '' };
export const LABEL: Record<string, string> = { draft: 'Draft', submitted: 'Waiting on customer', signed: 'Customer approved', approved: 'Ready to invoice', disputed: 'Disputed', invoiced: 'Invoiced', void: 'Void' };
export const $ = (n: number) => cash(n ?? 0);
const busyLabel = (b: boolean, idle: ReactNode, busy: string) => b ? <><span className="spinner light" style={{ marginRight: 6 }} />{busy}</> : idle;

// ---------------- offline: cached drafts and an outbox ----------------
const OUT = 'ft-outbox';
type Outgoing = { client_id: string; booking_id: string | null; ticket: any; lines: any[]; photos: string[]; signature: { name: string; data: string } | null; saved_at: string; label: string; co?: string };
export const outbox = (): Record<string, Outgoing> => { try { return JSON.parse(localStorage.getItem(OUT) || '{}'); } catch { return {}; } };
const setOutbox = (o: Record<string, Outgoing>) => { localStorage.setItem(OUT, JSON.stringify(o)); window.dispatchEvent(new Event('ft-outbox')); };
/** Keep a pre-filled draft for each of today's stops, so a work order can be written with no signal. */
export function cacheDrafts(bookingIds: string[]) {
  if (!navigator.onLine) return;
  for (const b of bookingIds) api(`/api/ops/tickets/draft/${b}`).then(d => localStorage.setItem(`ft-draft:${b}`, JSON.stringify(d))).catch(() => {});
}
let syncing = false;
export async function syncOutbox() {
  const o = outbox(); const ids = waitingHere(o).map(([id]) => id);
  if (!ids.length || syncing || !navigator.onLine) return;
  syncing = true; let n = 0;
  try {
    for (const id of ids) {
      try { const r = await api('/api/ops/tickets/sync', { method: 'POST', json: { ...o[id], co: undefined } }); const cur = outbox(); delete cur[id]; setOutbox(cur); n++; if (r.skipped) toast(`${r.number}: ${r.skipped}`); }
      catch (e: any) { if (e.data?.lostCompany) break; if (e.status && e.status < 500) { const cur = outbox(); delete cur[id]; setOutbox(cur); toast(`Couldn’t upload a work order: ${e.message}`); } }
    }
  } finally { syncing = false; }
  if (n) toast(`${n} ticket${n > 1 ? 's' : ''} written offline ${n > 1 ? 'are' : 'is'} now uploaded.`);
}
if (typeof window !== 'undefined') { window.addEventListener('online', () => syncOutbox()); window.addEventListener('sr:company', () => setTimeout(syncOutbox, 500)); }
export function OutboxBar() {
  const [n, setN] = useState(waitingHere(outbox()).length);
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => { const f = () => { setN(waitingHere(outbox()).length); setOn(navigator.onLine); }; window.addEventListener('ft-outbox', f); window.addEventListener('online', f); window.addEventListener('offline', f); return () => { window.removeEventListener('ft-outbox', f); window.removeEventListener('online', f); window.removeEventListener('offline', f); }; }, []);
  if (on && !n) return null;
  return <div className={`banner ${on ? 'note' : 'offline'}`}><span>{on ? `Uploading ${n} ticket${n > 1 ? 's' : ''} written offline…` : `No signal. You can still fill in and sign work orders${n ? `; ${n} waiting to upload` : ''}. They upload when you’re back in range.`}</span></div>;
}

/** Start (or open) the work order for one booking. Online: on the server. Offline: from the cached draft. */
export async function openTicket(bookingId: string, go: (to: string) => void) {
  if (navigator.onLine) {
    try { const r = await api('/api/ops/tickets/from-booking', { method: 'POST', json: { booking_id: bookingId } }); go(`/tickets/${r.id}`); return; }
    catch (e: any) { if (e.status) { toastErr(e.message); return; } }
  }
  if (localStorage.getItem(`ft-draft:${bookingId}`)) go(`/tickets/new/${bookingId}`);
  else toast('No signal, and this work order wasn’t saved to the phone yet. Open My day once with signal.');
}

// ---------------- signature ----------------
export function SignaturePad({ onChange }: { onChange: (data: string) => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false); const dirty = useRef(false);
  useEffect(() => {
    const c = cv.current!; const r = c.getBoundingClientRect(); const k = window.devicePixelRatio || 1;
    c.width = r.width * k; c.height = r.height * k; const g = c.getContext('2d')!; g.scale(k, k); g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#17171a';
  }, []);
  const pt = (e: React.PointerEvent) => { const r = cv.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  return (
    <div className="sigwrap">
      <canvas ref={cv} className="sigpad" onPointerDown={e => { drawing.current = true; (e.target as Element).setPointerCapture(e.pointerId); const g = cv.current!.getContext('2d')!; const [x, y] = pt(e); g.beginPath(); g.moveTo(x, y); }}
        onPointerMove={e => { if (!drawing.current) return; const g = cv.current!.getContext('2d')!; const [x, y] = pt(e); g.lineTo(x, y); g.stroke(); dirty.current = true; }}
        onPointerUp={() => { drawing.current = false; if (dirty.current) onChange(cv.current!.toDataURL('image/png')); }} />
      <div className="sigline"><span>Sign here</span><button type="button" className="btn ghost sm" onClick={() => { const c = cv.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); dirty.current = false; onChange(''); }}>Clear</button></div>
    </div>
  );
}

function shrink(file: File, max = 1400, q = 0.66): Promise<string> {
  return new Promise((res, rej) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => { const k = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k; c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', q)); };
    img.onerror = rej; img.src = url;
  });
}

// ---------------- line items ----------------
const totals = (lines: any[], tax: Tax) => { const sub = roundTo(lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0)); const gst = taxOn(sub, tax); return { sub, gst, total: roundTo(sub + gst) }; };
const KIND_LABEL: Record<string, string> = { equipment: 'Equipment', labour: 'Labour', mileage: 'Mileage', standby: 'Standby', material: 'Materials', fee: 'Fees' };

function Lines({ lines, setLines, prices, editable, hours, tax }: { tax: Tax; lines: any[]; setLines: (l: any[]) => void; prices: any[]; editable: boolean; hours: number }) {
  const set = (i: number, k: string, v: any) => setLines(lines.map((l, j) => j === i ? { ...l, [k]: v } : l));
  const t = totals(lines, tax);
  function add(id: string) {
    const p = prices.find(x => x.id === id); if (!p) return;
    const qty = p.uom === 'hr' && ['equipment', 'labour', 'standby'].includes(p.kind) ? hours || 1 : 1;
    setLines([...lines, { price_item_id: p.id, code: p.code, label: p.label, kind: p.kind, uom: p.uom, qty, rate: p.rate, book_rate: p.rate }]);
  }
  return (
    <div className="tlines">
      <div className="tl-head"><span>Item</span><span className="n">Qty</span><span className="n">Rate</span><span className="n">Amount</span><span /></div>
      {lines.length === 0 && <div className="empty small" style={{ padding: 18 }}>No lines yet. Add the vehicle, labour and anything used.</div>}
      {lines.map((l, i) => {
        const changed = l.book_rate != null && Math.abs(Number(l.rate) - l.book_rate) > 0.009;
        return (
          <div key={i} className="tl-line">
            <div className="tl-item">{editable ? <input className="input sm" value={l.label} onChange={e => set(i, 'label', e.target.value)} aria-label="Item" /> : <b>{l.label}</b>}<div className="tiny mute">{l.code ? `${l.code} · ` : ''}per {l.uom}{changed && <span className="rate-chg"> · price book {$(l.book_rate)}</span>}</div></div>
            <div className="n">{editable ? <input className="input sm num" inputMode="decimal" value={l.qty} onChange={e => set(i, 'qty', e.target.value)} aria-label="Quantity" /> : <span>{l.qty}</span>}<span className="tiny mute uom">{l.uom}</span></div>
            <div className="n">{editable ? <input className={`input sm num ${changed ? 'chg' : ''}`} inputMode="decimal" value={l.rate} onChange={e => set(i, 'rate', e.target.value)} aria-label="Rate" /> : <span>{$(l.rate)}</span>}</div>
            <div className="n amt">{$((Number(l.qty) || 0) * (Number(l.rate) || 0))}</div>
            <div>{editable && <button className="x" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</button>}</div>
          </div>
        );
      })}
      {editable && <div className="tl-add"><select className="select sm" value="" onChange={e => add(e.target.value)}><option value="">+ Add from price book…</option>{Object.keys(KIND_LABEL).map(k => { const ps = prices.filter(p => p.kind === k); return ps.length ? <optgroup key={k} label={KIND_LABEL[k]}>{ps.map(p => <option key={p.id} value={p.id}>{p.label} · {$(p.rate)}/{p.uom}{p.special ? ' (customer rate)' : ''}</option>)}</optgroup> : null; })}</select>
        <button className="btn ghost sm" onClick={() => setLines([...lines, { label: '', kind: 'material', uom: 'each', qty: 1, rate: 0, book_rate: null }])}>Other item</button></div>}
      <div className="tl-tot"><div><span>Subtotal</span><b>{$(t.sub)}</b></div><TaxRow tax={tax} amount={$(t.gst)} /><div className="grand"><span>Total</span><b>{$(t.total)}</b></div><NotIn tax={tax} /></div>
    </div>
  );
}

// ---------------- the office list ----------------
const TABS: [string, string, string[]][] = [['review', 'Needs review', ['signed', 'submitted', 'disputed']], ['draft', 'With the team', ['draft']], ['submitted', 'Waiting on customer', ['submitted']], ['signed', 'Customer approved', ['signed']], ['disputed', 'Disputed', ['disputed']], ['approved', 'Ready to invoice', ['approved']], ['invoiced', 'Invoiced', ['invoiced']], ['all', 'All', []]];

export default function Tickets() {
  const { meta } = useMeta();
  const { go } = useRoute();
  const field = isCrew(meta?.role);
  const [tab, setTab] = useState(() => new URLSearchParams(location.search).get('status') ?? (field ? 'all' : 'review'));
  const [d, setD] = useState<any>(null);
  const [un, setUn] = useState<any>(null);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState('');
  const load = () => { api('/api/ops/tickets').then(setD).catch(e => toastErr(e.message)); if (can(meta, 'tickets.approve')) api('/api/ops/tickets/unbilled').then(setUn).catch(() => {}); };
  useEffect(() => { if (meta) load(); }, [meta?.role]);
  useEffect(() => { history.replaceState(null, '', `/tickets${tab !== (field ? 'all' : 'review') ? `?status=${tab}` : ''}`); setSel(new Set()); }, [tab]);
  if (!meta) return null;
  const want = TABS.find(x => x[0] === tab)?.[2] ?? [];
  const rows = (d?.tickets ?? []).filter((t: any) => (!want.length || want.includes(t.status)) && (!q || `${t.number} ${t.customer} ${t.job_number ?? ''} ${t.unit_no ?? ''} ${t.po}`.toLowerCase().includes(q.toLowerCase())));
  const count = (st: string[]) => st.length ? st.reduce((s, k) => s + (d?.counts?.[k]?.n ?? 0), 0) : Object.entries(d?.counts ?? {}).filter(([k]) => k !== 'void').reduce((s, [, v]: any) => s + v.n, 0);
  const approvable = rows.filter((t: any) => ['signed', 'submitted'].includes(t.status) && !t.flags.includes('No line items'));
  async function batch() {
    setBusy('batch');
    try { const r = await api('/api/ops/tickets/batch-approve', { method: 'POST', json: { ids: [...sel] } }); toast(`${r.approved} approved for invoicing${r.skipped.length ? ` · ${r.skipped.length} skipped (${r.skipped.slice(0, 3).join(', ')}) need attention` : ''}`); setSel(new Set()); load(); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(''); }
  }
  async function start(bk: string) { setBusy(bk); await openTicket(bk, go); setBusy(''); }
  const v = (st: string[]) => st.reduce((s, k) => s + (d?.counts?.[k]?.v ?? 0), 0);
  return (
    <>
      <OutboxBar />
      <TaxAsk onSaved={load} />
      <div className="head">
        <div><h1>{field ? 'My work orders' : say('Work orders')}</h1>{!field && <p>Filled in on the phone from the board, approved by the customer, checked here, then invoiced.</p>}</div>
        <div className="row">{can(meta, 'billing') && <a className="btn ghost sm" href={`/api/ops/tickets/export.csv${tab !== 'all' && want.length === 1 ? `?status=${want[0]}` : ''}`}>Export CSV</a>}{can(meta, 'billing') && <Link to="/invoices" className="btn sm">Invoices</Link>}</div>
      </div>
      {!field && d && (
        <div className="grid g4" style={{ marginBottom: 14 }}>
          <button className="sheet stat tap" onClick={() => setTab('review')}><div className="eyebrow">Needs review</div><div className="v">{count(['signed', 'submitted', 'disputed'])}</div><div className="d">{$(v(['signed', 'submitted', 'disputed']))}</div></button>
          <button className="sheet stat tap" onClick={() => setTab('approved')}><div className="eyebrow">Ready to invoice</div><div className="v">{count(['approved'])}</div><div className="d">{$(v(['approved']))}</div></button>
          <button className="sheet stat tap" onClick={() => setTab('draft')}><div className="eyebrow">With the team</div><div className="v">{count(['draft'])}</div><div className="d">{$(v(['draft']))} not sent yet</div></button>
          <div className={`sheet stat ${un?.rows.length ? 'leak' : ''}`}><div className="eyebrow">{`No ${vw().workOrder}`}</div><div className="v">{un ? un.rows.length : '–'}</div><div className="d">{un ? `about ${$(un.total)} of finished work` : 'checking…'}</div></div>
        </div>
      )}
      {!field && un?.rows.length > 0 && (tab === 'review' || tab === 'all') && (
        <div className="sheet" style={{ marginBottom: 14 }}>
          <div className="sheet-h"><div><h2>Finished work with no {vw().workOrder}</h2><div className="tiny mute">{`${cap(vw().vehicles)} that were on a job but nobody wrote a ${vw().workOrder}. Start one and the tech or office can finish it.`}</div></div></div>
          <table className="log dense cards"><thead><tr><th>Job</th><th>Customer</th><th>{cap(vw().vehicle)}</th><th>Day</th><th className="n">Est.</th><th /></tr></thead>
            <tbody>{un.rows.slice(0, 8).map((r: any) => <tr key={r.booking_id}><td><NameLink to={`/jobs/${r.job_id}`}><b className="mono">{r.number}</b></NameLink><div className="tiny mute">{r.title}</div></td><td><NameLink to={`/customers/${r.customer_id}`}>{r.customer}</NameLink></td><td className="mono">{r.unit_no}</td><td className="small">{dayLabel(r.start_at.slice(0, 10), { weekday: 'short', month: 'short', day: 'numeric' })} · {r.hours} h</td><td className="n">{$(r.est)}</td><td className="n"><button className="btn ghost sm" disabled={busy === r.booking_id} onClick={() => start(r.booking_id)}>{busy === r.booking_id ? '…' : `Start ${vw().workOrder}`}</button></td></tr>)}</tbody></table>
        </div>
      )}
      <div className="filters">
        <div className="seg">{TABS.filter(x => !field || ['all', 'draft', 'submitted', 'signed', 'disputed'].includes(x[0])).map(([k, label, st]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}{d && <span className="cnt">{count(st)}</span>}</button>)}</div>
        <span className="sp" />
        <input className="input sm find" type="search" aria-label="Search work orders" placeholder="Search work order, customer, job, PO…" value={q} onChange={e => setQ(e.target.value)} />
      </div>
      {sel.size > 0 && <div className="banner place"><span><b>{sel.size}</b> selected · {$(rows.filter((t: any) => sel.has(t.id)).reduce((s: number, t: any) => s + t.total, 0))}</span><span className="sp" /><button className="btn ghost sm" onClick={() => setSel(new Set())}>Clear</button><button className="btn sm light" disabled={!!busy} onClick={batch}>{busyLabel(busy === 'batch', `Approve ${sel.size} for invoicing`, 'Approving')}</button></div>}
      <div className="sheet scroll-x">
        {!d ? <Skeleton rows={10} /> : rows.length === 0 ? <div className="empty">{field ? 'No work orders yet. Start one from a job on My day.' : tab === 'review' ? 'Nothing waiting on you. Every work order is either with the team, the customer, or invoiced.' : 'No work orders here.'}</div> : (
          <table className="log cards">
            <thead><tr>{!field && <th className="ck" style={{ width: 28 }}><input type="checkbox" aria-label="Select all" checked={approvable.length > 0 && approvable.every((t: any) => sel.has(t.id))} onChange={e => setSel(e.target.checked ? new Set(approvable.map((t: any) => t.id)) : new Set())} /></th>}<th>{cap(vw().workOrder)}</th><th>Customer · job</th><th>{cap(vw().vehicle)}</th><th>Day</th><th className="n">Total</th><th>Status</th></tr></thead>
            <tbody>{rows.map((t: any) => (
              <tr key={t.id} className="click" onClick={() => go(`/tickets/${t.id}`)}>
                {!field && <td className="ck" onClick={e => e.stopPropagation()}>{['signed', 'submitted'].includes(t.status) && <input type="checkbox" aria-label={`Select ${t.number}`} checked={sel.has(t.id)} onChange={e => { const s = new Set(sel); e.target.checked ? s.add(t.id) : s.delete(t.id); setSel(s); }} />}</td>}
                <td><b className="mono">{t.number}</b>{t.flags.length > 0 && <div className="tflags">{t.flags.map((f: string) => <span key={f} className="pill amber">{f}</span>)}</div>}</td>
                <td><NameLink to={`/customers/${t.customer_id}`}><span>{t.customer}</span></NameLink><div className="tiny mute">{t.job_number && <NameLink to={`/jobs/${t.job_id}`}><span className="mono">{t.job_number}</span></NameLink>}{t.po ? ` · ${t.po}` : ''}</div></td>
                <td className="mono small">{t.unit_no ? <NameLink to={`/fleet/${t.unit_id}`}><span>{t.unit_no}</span></NameLink> : <span className="faint">—</span>}</td>
                <td className="small">{dayLabel(t.work_date, { weekday: 'short', month: 'short', day: 'numeric' })}</td>
                <td className="n">{$(t.total)}</td>
                <td><span className={`pill ${TONE[t.status]}`}>{t.status_label}</span>{t.signed_name && ['signed', 'approved', 'invoiced'].includes(t.status) && <div className="tiny mute">{t.signed_name}</div>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </>
  );
}

// ---------------- one work order ----------------
export function TicketPage({ id, offlineBooking }: { id?: string; offlineBooking?: string }) {
  const { meta } = useMeta();
  const { go } = useRoute();
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [f, setF] = useState<any>(null);
  const [lines, setLines] = useState<any[]>([]);
  const [busy, setBusy] = useState('');
  const [sign, setSign] = useState(false);
  const [send, setSend] = useState(false);
  const [photos, setPhotos] = useState<string[]>([]);   // offline only
  const offline = !!offlineBooking;
  const clientId = useRef(offlineBooking ? (Object.values(outbox()).find(o => o.booking_id === offlineBooking)?.client_id ?? `c-${crypto.randomUUID()}`) : '');
  const load = () => {
    if (offline) {
      const pending = outbox()[clientId.current]; const draft = JSON.parse(localStorage.getItem(`ft-draft:${offlineBooking}`) || 'null');
      if (!draft) { setErr('This work order wasn’t saved to the phone. Open My day once with signal.'); return; }
      const base = { ...draft, number: 'New work order', status: pending?.signature ? 'signed' : 'draft', status_label: pending?.signature ? 'Signed, waiting to upload' : 'Not uploaded yet', job_number: draft.number, history: [], checks: [], photos: [], can: { edit: !pending?.signature, approve: false, bill: false } };
      setD(base); setF({ ...draft, ...(pending?.ticket ?? {}) }); setLines(pending?.lines ?? draft.lines); setPhotos(pending?.photos ?? []); return;
    }
    api(`/api/ops/tickets/${id}`).then(x => { setD(x); setF({ po: x.po, afe: x.afe, cost_code: x.cost_code, description: x.description, start_at: x.start_at, end_at: x.end_at, km: x.km }); setLines(x.lines); }).catch(e => setErr(e.message));
  };
  useEffect(() => { setD(null); load(); }, [id, offlineBooking]);
  if (err) return <div className="empty"><h1>{err}</h1><p><Link to="/tickets">All work orders</Link></p></div>;
  if (!d || !f || !meta) return <Skeleton rows={10} />;
  const editable = !!d.can?.edit;
  const hours = f.start_at && f.end_at ? Math.max(0, (Date.parse(f.end_at + ':00Z') - Date.parse(f.start_at + ':00Z')) / 3600_000) : 0;
  const dirty = !offline && (JSON.stringify(lines.map(l => [l.label, +l.qty, +l.rate])) !== JSON.stringify(d.lines.map((l: any) => [l.label, l.qty, l.rate])) || ['po', 'afe', 'cost_code', 'description', 'start_at', 'end_at'].some(k => (f[k] ?? '') !== (d[k] ?? '')) || +f.km !== d.km);
  const tax: Tax = d.tax ?? coTax(), t = totals(lines, tax);

  function saveOffline(signature: Outgoing['signature'] = outbox()[clientId.current]?.signature ?? null) {
    const o = outbox(); o[clientId.current] = { co: openCompany(), client_id: clientId.current, booking_id: offlineBooking!, ticket: { po: f.po, afe: f.afe, cost_code: f.cost_code, description: f.description, start_at: f.start_at, end_at: f.end_at, km: +f.km || 0 }, lines: lines.map(l => ({ ...l, qty: +l.qty || 0, rate: +l.rate || 0 })), photos, signature, saved_at: new Date().toISOString(), label: `${d.job_number ?? ''} ${d.unit_no ?? ''}`.trim() };
    setOutbox(o);
  }
  async function save(quiet = false, now = false) {
    if (offline) { saveOffline(); if (!quiet) toast('Saved on this phone. It uploads when you have signal.'); return true; }
    setBusy('save');
    try { const r = await api(`/api/ops/tickets/${d.id}`, { method: 'PUT', json: { ...f, km: +f.km || 0, lines: lines.map(l => ({ ...l, qty: +l.qty || 0, rate: +l.rate || 0 })), ...(now ? { tax: 'current' } : {}) } }); if (!quiet) toast(r.changed ? 'Saved. The change is in the work order’s history.' : 'No changes.'); load(); return true; }
    catch (e: any) { toastErr(e.message); return false; } finally { setBusy(''); }
  }
  async function act(path: string, json: any = {}, msg = '') {
    setBusy(path);
    try { const r = await api(`/api/ops/tickets/${d.id}/${path}`, { method: 'POST', json }); if (msg) toast(msg); load(); return r; }
    catch (e: any) { toastErr(e.message); } finally { setBusy(''); }
  }
  async function addPhoto(file: File) {
    const data = await shrink(file);
    if (offline) { setPhotos([...photos, data]); return; }
    setBusy('photo'); try { await api(`/api/ops/tickets/${d.id}/photos`, { method: 'POST', json: { data } }); load(); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); }
  }
  const office = !!d.can?.approve;
  const S = d.status;
  return (
    <>
      <OutboxBar />
      <div className="crumbs noprint"><Link to="/tickets">{isCrew(meta.role) ? 'My work orders' : say('Work orders')}</Link> / {d.number}</div>
      <div className="head ticket-head">
        <div>
          <div className="row" style={{ gap: 10 }}><h1 className="mono">{d.number}</h1><span className={`pill ${offline ? 'amber' : TONE[S]}`}>{d.status_label}</span>{d.id && <EditedMark tbl="field_tickets" id={d.id} bump={d.updated_at} current={d} />}</div>
          <p><NameLink to={`/customers/${d.customer_id}`}><span>{d.customer}</span></NameLink>{d.job_number && <> · <Link to={`/jobs/${d.job_id}`}><span className="mono">{d.job_number}</span></Link></>}{d.site_id && (d.site_name || d.lsd) && <> · <Link to={placeTo('site', d.site_id)}>{d.site_name || d.lsd}</Link></>}{d.unit_no && <> · <NameLink to={`/fleet/${d.unit_id}`}><span className="mono">{d.unit_no}</span></NameLink></>} · {dayLabel(d.work_date)}{d.invoice_number && <> · on <Link to={`/invoices/${d.invoice_id}`}>{d.invoice_number}</Link></>}</p>
        </div>
        <div className="row noprint tk-acts">
          {!offline && <button className="btn ghost sm" onClick={() => print()}>Print</button>}
          {!offline && editable && <button className="btn ghost sm" disabled={!!busy} onClick={async () => { const r = await act('copy', {}, ''); if (r) { toast(`Copied to ${r.number} for the next day.`); go(`/tickets/${r.id}`); } }}>Copy to next day</button>}
          {editable && <button className={`btn sm ${dirty || offline ? '' : 'ghost'}`} disabled={!!busy || (!dirty && !offline)} onClick={() => save()}>{busyLabel(busy === 'save', offline ? 'Save on phone' : 'Save', 'Saving')}</button>}
        </div>
      </div>

      {!offline && editable && <TaxAsk onSaved={() => { dirty ? save(true) : load(); }} />}
      {S === 'disputed' && d.dispute_reason && <div className="cf block" style={{ marginBottom: 12 }}><i>!</i><div><b>Customer disputed this work order:</b> {d.dispute_reason}<div className="tiny">Fix what they flagged, save, and send it again.</div></div></div>}
      {office && d.checks?.length > 0 && !['invoiced', 'void'].includes(S) && <div className="stack noprint" style={{ gap: 6, marginBottom: 12 }}>{d.checks.map((c: any, i: number) => <div key={i} className={`cf ${c.level}`}><i>!</i>{c.msg}</div>)}</div>}
      {office && d.checks?.length === 0 && ['signed', 'submitted'].includes(S) && <div className="cf ok noprint" style={{ marginBottom: 12 }}><i>✓</i>Hours match the board, rates match the price book, nothing missing.</div>}

      <div className="grid g-ticket">
        <div className="stack" style={{ gap: 14 }}>
          <div className="sheet">
            <div className="sheet-h"><h2>Work</h2></div>
            <div className="sheet-b tk-form">
              <div className="field"><label>Start</label>{editable ? <input className="input" type="datetime-local" value={f.start_at} onChange={e => setF({ ...f, start_at: e.target.value })} /> : <div>{f.start_at ? hm(f.start_at) : '—'}</div>}</div>
              <div className="field"><label>Finish</label>{editable ? <input className="input" type="datetime-local" value={f.end_at} onChange={e => setF({ ...f, end_at: e.target.value })} /> : <div>{f.end_at ? hm(f.end_at) : '—'}</div>}</div>
              <div className="field"><label>Hours</label><div className="tk-hrs">{hours ? `${Math.round(hours * 100) / 100} h` : '—'}</div></div>
              <div className="field"><label>Round trip km</label>{editable ? <input className="input" inputMode="numeric" value={f.km} onChange={e => setF({ ...f, km: e.target.value })} /> : <div>{f.km}</div>}</div>
              <div className="field"><label>PO</label>{editable ? <input className="input" value={f.po} onChange={e => setF({ ...f, po: e.target.value })} placeholder={d.requires_po ? 'Required by this customer' : ''} /> : <div>{f.po || '—'}</div>}</div>
              <div className="field"><label>{ow('AFE', 'Reference')}</label>{editable ? <input className="input" value={f.afe} onChange={e => setF({ ...f, afe: e.target.value })} /> : <div>{f.afe || '—'}</div>}</div>
              <div className="field"><label>Cost code</label>{editable ? <input className="input" value={f.cost_code} onChange={e => setF({ ...f, cost_code: e.target.value })} /> : <div>{f.cost_code || '—'}</div>}</div>
              <div className="field wide"><label>Work done</label>{editable ? <textarea className="input" rows={3} value={f.description} onChange={e => setF({ ...f, description: e.target.value })} placeholder="What was done, volumes hauled, anything unusual" /> : <div className="small" style={{ whiteSpace: 'pre-wrap' }}>{f.description || '—'}</div>}</div>
            </div>
          </div>
          <div className="sheet">
            <div className="sheet-h"><h2>Charges</h2>{editable && hours > 0 && <span className="tiny mute">{Math.round(hours * 100) / 100} h on site</span>}</div>
            <Lines lines={lines} setLines={setLines} prices={d.prices ?? []} editable={editable} hours={Math.round(hours * 4) / 4} tax={tax} />
            {editable && d.tax_now && <div className="sheet-b noprint"><TaxMoved was={tax} now={d.tax_now} onUse={() => save(true, true)} /></div>}
          </div>
        </div>

        <div className="stack" style={{ gap: 14 }}>
          <div className="sheet">
            <div className="sheet-h"><h2>Customer approval</h2></div>
            <div className="sheet-b stack" style={{ gap: 10 }}>
              {d.has_signature || (offline && outbox()[clientId.current]?.signature) ? <>
                <img className="sigimg" src={offline ? outbox()[clientId.current]!.signature!.data : d.signature} alt="Customer signature" />
                <div className="small"><b>{offline ? outbox()[clientId.current]!.signature!.name : d.signed_name}</b>{!offline && <span className="mute"> · {new Date(d.signed_at).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}</span>}</div>
              </> : d.signed_name ? <div className="small"><b>{d.signed_name}</b> approved {d.signed_via === 'email' ? 'from the emailed link' : 'in the customer portal'}<span className="mute"> · {new Date(d.signed_at).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}</span></div>
                : S === 'submitted' ? <div className="small">Sent to the customer{d.approval_email ? <> at <b>{d.approval_email}</b></> : ' (their portal)'}. Waiting on them.{d.approval_link && <div style={{ marginTop: 6 }}><button className="btn ghost sm" onClick={() => { navigator.clipboard.writeText(location.origin + d.approval_link); toast('Approval link copied. Text or email it to the customer.'); }}>Copy approval link</button></div>}</div>
                : <div className="small mute">Not approved yet. Have the customer sign on this screen, or send it to them.</div>}
              {editable && !['signed'].includes(S) && <div className="row noprint" style={{ flexWrap: 'wrap' }}>
                <button className="btn" disabled={!!busy || !lines.length} onClick={async () => { if (offline || await save(true)) setSign(true); }}>Customer signs now</button>
                {!offline && <button className="btn ghost" disabled={!!busy || !lines.length} onClick={async () => { if (await save(true)) setSend(true); }}>{S === 'submitted' ? 'Send again' : 'Send for approval'}</button>}
              </div>}
            </div>
          </div>
          {office && !offline && !['invoiced', 'void'].includes(S) && (
            <div className="sheet noprint">
              <div className="sheet-h"><h2>Office</h2></div>
              <div className="sheet-b row" style={{ flexWrap: 'wrap' }}>
                {['signed', 'submitted', 'draft', 'disputed'].includes(S) && <button className="btn" disabled={!!busy || dirty || d.checks.some((c: any) => c.level === 'block')} onClick={() => { if (S !== 'signed' && !confirm('The customer hasn’t approved this work order. Approve it for invoicing anyway?')) return; act('approve', {}, `${d.number} is ready to invoice.`); }}>{busyLabel(busy === 'approve', 'Approve for invoicing', 'Approving')}</button>}
                {S !== 'disputed' && <button className="btn ghost" disabled={!!busy} onClick={() => { const reason = prompt('What’s wrong with it? The team sees this.'); if (reason) act('dispute', { reason }, 'Marked disputed.'); }}>Flag a problem</button>}
                {['approved', 'signed', 'disputed'].includes(S) && <button className="btn ghost" disabled={!!busy} onClick={() => act('reopen', {}, 'Back to draft.')}>Reopen</button>}
                <button className="btn ghost danger-t" disabled={!!busy} onClick={() => { const reason = prompt('Void this work order? Say why (kept in the history).'); if (reason !== null) act('void', { reason }, 'Voided.'); }}>Void</button>
                {dirty && <div className="tiny mute" style={{ width: '100%' }}>Save your changes first.</div>}
              </div>
            </div>
          )}
          <div className="sheet">
            <div className="sheet-h"><h2>Photos</h2>{editable && <label className="btn ghost sm noprint">{busy === 'photo' ? 'Adding…' : 'Add photo'}<input type="file" accept="image/*" capture="environment" hidden onChange={e => { const fl = e.target.files?.[0]; if (fl) addPhoto(fl); e.target.value = ''; }} /></label>}</div>
            <div className="sheet-b">
              {(offline ? photos.length : d.photos.length) === 0 ? <div className="small mute">Site before and after, tank levels, disposal receipts.</div> : (
                <div className="tphotos">{offline ? photos.map((p, i) => <img key={i} src={p} alt="" />) : d.photos.map((p: any) => <a key={p.id} href={`/api/ops/tickets/${d.id}/photos/${p.id}`} target="_blank" rel="noreferrer"><img src={`/api/ops/tickets/${d.id}/photos/${p.id}`} alt={p.caption || 'Work order photo'} loading="lazy" /></a>)}</div>
              )}
            </div>
          </div>
          {d.crew?.length > 0 && <div className="sheet"><div className="sheet-h"><h2>Staff</h2></div><div className="sheet-b small">{d.crew.map((c: any) => <div key={c.person_id}><NameLink to={`/people/${c.person_id}`}><span>{c.name}</span></NameLink> <span className="mute">· {c.role}</span></div>)}</div></div>}
          {!offline && <Comments entity="ticket" id={d.id} />}
          {!offline && <div className="sheet noprint">
            <div className="sheet-h"><h2>History</h2><span className="tiny mute">Every change, who made it</span></div>
            <div className="tlog">{d.history.map((h: any) => <div key={h.id}><div className="row" style={{ gap: 6 }}><b className="small">{h.action[0].toUpperCase() + h.action.slice(1)}</b><span className="tiny mute">{h.actor} · {new Date(h.at).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span></div>{h.detail && <div className="tiny mute" style={{ whiteSpace: 'pre-wrap' }}>{h.detail}</div>}</div>)}</div>
          </div>}
        </div>
      </div>
      <div className="print-only tk-print-foot">Subtotal {$(t.sub)}{tax.rate ? <> · {tax.name} {$(t.gst)}</> : ''} · Total {$(t.total)} · {meta.company.name}</div>

      {sign && <SignPanel number={d.number} total={t.total} tax={tax} lines={lines} onClose={() => setSign(false)} onSign={async (name, data) => {
        if (offline) { saveOffline({ name, data }); setSign(false); toast('Signed and saved on this phone. It uploads when you have signal.'); syncOutbox(); load(); return; }
        const r = await act('sign', { name, data }, 'Signed. The office has been told.'); if (r) setSign(false);
      }} />}
      {send && <SendPanel d={d} onClose={() => setSend(false)} onSent={() => { setSend(false); load(); }} />}
    </>
  );
}

function SignPanel({ number, total, tax, lines, onClose, onSign }: { tax: Tax; number: string; total: number; lines: any[]; onClose: () => void; onSign: (name: string, data: string) => Promise<void> }) {
  const [name, setName] = useState(''); const [data, setData] = useState(''); const [busy, setBusy] = useState(false);
  return (
    <>
      <div className="panel-back" onClick={onClose} />
      <div className="panel sign-panel" role="dialog" aria-label="Customer signature">
        <div className="panel-h"><div><div className="eyebrow">Hand the phone to the customer</div><h2>Approve work order {number}</h2></div><button className="x" onClick={onClose}>×</button></div>
        <div className="panel-b">
          <div className="sign-sum">{lines.map((l, i) => <div key={i}><span>{l.label}</span><span className="mute">{l.qty} {l.uom}</span><b>{$((+l.qty || 0) * (+l.rate || 0))}</b></div>)}<div className="grand"><span>{tax.rate ? `Total with ${tax.name}` : tax.rate == null ? 'Total before tax' : 'Total'}</span><span /><b>{$(total)}</b></div></div>
          <div className="field"><label>Your name</label><input className="input" autoComplete="name" value={name} onChange={e => setName(e.target.value)} placeholder="First and last name" /></div>
          <SignaturePad onChange={setData} />
          <div className="tiny mute">By signing you confirm the work and charges above.</div>
        </div>
        <div className="panel-f"><span className="sp" /><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy || !name.trim() || !data} onClick={async () => { setBusy(true); await onSign(name.trim(), data); setBusy(false); }}>{busyLabel(busy, 'Approve and sign', 'Saving')}</button></div>
      </div>
    </>
  );
}

function SendPanel({ d, onClose, onSent }: { d: any; onClose: () => void; onSent: () => void }) {
  const [email, setEmail] = useState(d.approval_email || d.billing_email || ''); const [busy, setBusy] = useState(false); const [link, setLink] = useState('');
  async function go() {
    setBusy(true);
    try { const r = await api(`/api/ops/tickets/${d.id}/submit`, { method: 'POST', json: { email } }); setLink(r.link); toast(r.emailed ? `Emailed to ${email}.` : email ? `Couldn’t email it${r.emailError ? '' : ' from here'}. Copy the link below and send it.` : 'Sent to their portal.'); if (r.emailed || !email) onSent(); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  return (
    <>
      <div className="panel-back" onClick={onClose} />
      <div className="panel" role="dialog" aria-label="Send for approval">
        <div className="panel-h"><div><div className="eyebrow">Send for approval</div><h2>{d.number} · {$(d.total)}</h2><div className="tiny mute">The customer gets a link to review, approve or dispute it. No sign-in needed. It also shows in their portal.</div></div><button className="x" onClick={onClose}>×</button></div>
        <div className="panel-b">
          <div className="field"><label>Customer email (leave blank for portal only)</label><input className="input" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@customer.com" /></div>
          {link && <div className="field"><label>Approval link</label><div className="row"><input className="input" readOnly value={link} onFocus={e => e.target.select()} /><button className="btn ghost sm" onClick={() => { navigator.clipboard.writeText(link); toast('Copied.'); }}>Copy</button></div></div>}
        </div>
        <div className="panel-f"><span className="sp" /><button className="btn ghost" onClick={link ? onSent : onClose}>{link ? 'Done' : 'Cancel'}</button>{!link && <button className="btn" disabled={busy} onClick={go}>{busyLabel(busy, email ? 'Send' : 'Send to portal', 'Sending')}</button>}</div>
      </div>
    </>
  );
}

// ---------------- invoices ----------------
/** Invoices split by tax too, as on the server: one invoice never carries two. */
const taxed = (r: any) => `${r.tax_name ?? ''}|${r.tax_rate ?? ''}`;
export function Invoices() {
  const { go } = useRoute();
  const [d, setD] = useState<any>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [msel, setMsel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // Stricter comb (2026-12-07): the invoice list had no way to find one. Search, status and sort.
  const [iq, setIq] = useState(''); const [ist, setIst] = useState(''); const [isort, setIsort] = useState('new');
  const load = () => api('/api/ops/invoices').then(x => { setD(x); setSel(new Set(x.ready.map((r: any) => r.id))); setMsel(new Set((x.masters ?? []).filter((r: any) => !r.held).map((r: any) => r.id))); }).catch(e => toastErr(e.message));
  useEffect(() => { load(); }, []);
  if (!d) return <Skeleton rows={10} />;
  const groups = new Map<string, any[]>(); for (const r of d.ready) { const k = `${r.customer}|${r.po}|${r.afe}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
  const picked = d.ready.filter((r: any) => sel.has(r.id));
  const nInv = new Set(picked.map((r: any) => `${r.customer_id}|${r.po}|${r.afe}|${taxed(r)}`)).size;
  const sum = (st: string) => d.invoices.filter((i: any) => i.status === st).reduce((s: number, i: any) => s + i.total, 0);
  const masters: any[] = d.masters ?? [];
  const mgroups = new Map<string, any[]>(); for (const m of masters) mgroups.set(m.project_id, [...(mgroups.get(m.project_id) ?? []), m]);
  const mpicked = masters.filter(m => msel.has(m.id));
  const nmInv = new Set(mpicked.map(m => `${m.project_id}|${m.po}|${taxed(m)}`)).size;
  const readyTotal = d.ready.reduce((s: number, r: any) => s + r.total, 0) + masters.reduce((s, m) => s + m.total, 0);
  async function createMasters() {
    setBusy(true);
    try { const r = await api('/api/ops/invoices/masters', { method: 'POST', json: { master_ids: [...msel] } }); toast(`${r.invoices.length} invoice${r.invoices.length > 1 ? 's' : ''} created: ${r.invoices.map((i: any) => i.number).join(', ')}${r.held?.length ? `. ${r.held.length} master work order${r.held.length > 1 ? 's' : ''} held back: work orders to fix first.` : ''}`); load(); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  async function create() {
    setBusy(true);
    try { const r = await api('/api/ops/invoices', { method: 'POST', json: { ticket_ids: [...sel] } }); toast(`${r.invoices.length} invoice${r.invoices.length > 1 ? 's' : ''} created: ${r.invoices.map((i: any) => i.number).join(', ')}`); load(); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  return (
    <>
      <div className="head"><div><h1>Invoices</h1><p>Approved work orders roll up into one invoice per customer per {'PO'}. Export to QuickBooks, Sage or any accounting system as CSV.{cur() !== HOME && ` The file carries no currency, so your accounting company has to be in ${plainName()}.`}</p></div><div className="row"><Link to="/prices" className="btn ghost sm">Price book</Link><a className="btn ghost sm" href="/api/ops/invoices/export.csv">Export all CSV</a><Link to="/accounting" className="btn ghost sm">Sage Intacct</Link></div></div>
      <TaxAsk onSaved={load} />
      <div className="grid g4" style={{ marginBottom: 14 }}>
        <div className="sheet stat"><div className="eyebrow">Ready to invoice</div><div className="v">{$(readyTotal)}</div><div className="d">{d.ready.length} approved work order{d.ready.length === 1 ? '' : 's'}{masters.length > 0 && `, ${masters.length} master work order${masters.length === 1 ? '' : 's'}`}</div></div>
        <div className="sheet stat"><div className="eyebrow">Draft</div><div className="v">{$(sum('draft'))}</div><div className="d">not sent yet</div></div>
        <div className="sheet stat"><div className="eyebrow">Outstanding</div><div className="v">{$(sum('sent'))}</div><div className="d">{d.invoices.filter((i: any) => i.overdue).length} overdue</div></div>
        <div className="sheet stat"><div className="eyebrow">Paid</div><div className="v">{$(sum('paid'))}</div><div className="d">all time</div></div>
      </div>
      {masters.length > 0 && (
        <div className="sheet" style={{ marginBottom: 14 }}>
          <div className="sheet-h inv-mh"><div><h2>Approved master work orders</h2><div className="tiny mute">One invoice per project. The work orders each one rolled up go on it too, so nothing is billed twice. {mpicked.length} selected → {nmInv} invoice{nmInv === 1 ? '' : 's'}</div></div><button className="btn sm" disabled={busy || !mpicked.length} onClick={createMasters}>{busyLabel(busy, `Create ${nmInv || ''} invoice${nmInv === 1 ? '' : 's'}`, 'Creating')}</button></div>
          <table className="log dense cards"><tbody>{[...mgroups.entries()].map(([k, ms]) => [
            <tr key={k}><td colSpan={5} className="grp"><label className="row" style={{ gap: 8, display: 'inline-flex' }}><input type="checkbox" aria-label={`Include every master work order on ${ms[0].project}`} checked={ms.some(m => !m.held) && ms.filter(m => !m.held).every(m => msel.has(m.id))} disabled={ms.every(m => m.held)} onChange={e => { const s = new Set(msel); for (const m of ms) e.target.checked && !m.held ? s.add(m.id) : s.delete(m.id); setMsel(s); }} /><b>{ms[0].customer}</b></label><span className="mute"> · <Link to={`/projects/${ms[0].project_id}`}>{ms[0].project} {ms[0].project_name}</Link>{ms[0].po && ` · ${ms[0].po}`} · {ms.length} shift{ms.length === 1 ? '' : 's'} · {$(ms.reduce((s, m) => s + m.total, 0))}</span></td></tr>,
            ...ms.map(m => <tr key={m.id}><td style={{ width: 28 }}><input type="checkbox" aria-label={`Include ${m.number}`} checked={msel.has(m.id)} disabled={!!m.held} onChange={e => { const s = new Set(msel); e.target.checked ? s.add(m.id) : s.delete(m.id); setMsel(s); }} /></td><td><Link to={`/projects/${m.project}/master/${m.work_date}/${m.shift}`}><b className="mono">{m.number}</b></Link></td><td className="small" style={{ minWidth: 0, whiteSpace: 'normal' }}>{m.shift === 'night' ? 'Night' : 'Day'} shift{m.approved_by && <span className="mute"> · approved by {m.approved_by}</span>}{m.held && <div className="tiny" style={{ color: 'var(--amber)' }}>Held: {m.held}</div>}</td><td className="small">{dayLabel(m.work_date, { month: 'short', day: 'numeric' })}</td><td className="n">{$(m.total)}</td></tr>),
          ])}</tbody></table>
        </div>
      )}
      {d.ready.length > 0 && (
        <div className="sheet" style={{ marginBottom: 14 }}>
          <div className="sheet-h"><div><h2>Ready to invoice</h2><div className="tiny mute">{picked.length} work order{picked.length === 1 ? '' : 's'} selected → {nInv} invoice{nInv === 1 ? '' : 's'}</div></div><button className="btn sm" disabled={busy || !picked.length} onClick={create}>{busyLabel(busy, `Create ${nInv || ''} invoice${nInv === 1 ? '' : 's'}`, 'Creating')}</button></div>
          <table className="log dense cards"><tbody>{[...groups.entries()].map(([k, rs]) => [
            <tr key={k}><td colSpan={5} className="grp"><b>{rs[0].customer}</b>{rs[0].po && <span className="mute"> · {rs[0].po}</span>}{rs[0].afe && <span className="mute"> · reference {rs[0].afe}</span>}<span className="mute"> · {$(rs.reduce((s, r) => s + r.total, 0))}</span></td></tr>,
            ...rs.map(r => <tr key={r.id}><td style={{ width: 28 }}><input type="checkbox" aria-label={`Include ${r.number}`} checked={sel.has(r.id)} onChange={e => { const s = new Set(sel); e.target.checked ? s.add(r.id) : s.delete(r.id); setSel(s); }} /></td><td><Link to={`/tickets/${r.id}`}><b className="mono">{r.number}</b></Link></td><td className="small">{r.job_number && <span className="mono">{r.job_number}</span>} {r.unit_no && <span className="mono mute">· {r.unit_no}</span>}</td><td className="small">{dayLabel(r.work_date, { month: 'short', day: 'numeric' })}</td><td className="n">{$(r.total)}</td></tr>),
          ])}</tbody></table>
        </div>
      )}
      <div className="sheet scroll-x">
        {d.invoices.length > 0 && <div className="row wrap list-tools" style={{ gap: 8, padding: '12px 16px' }}>
          <input className="input sm" type="search" value={iq} onChange={e => setIq(e.target.value)} placeholder="Find an invoice: number, customer, PO" aria-label="Find an invoice" style={{ flex: '1 1 240px' }} />
          <select className="select sm" value={ist} onChange={e => setIst(e.target.value)} aria-label="Status" style={{ width: 'auto' }}><option value="">Any status</option><option value="overdue">Overdue</option><option value="sent">Sent</option><option value="draft">Draft</option><option value="paid">Paid</option><option value="void">Void</option></select>
          <select className="select sm" value={isort} onChange={e => setIsort(e.target.value)} aria-label="Sort by" style={{ width: 'auto' }}><option value="new">Newest first</option><option value="old">Oldest first</option><option value="due">Due soonest</option><option value="big">Largest first</option><option value="cust">Customer name</option></select>
        </div>}
        {d.invoices.length === 0 ? <div className="empty">No invoices yet. Approve work orders, then create invoices above.</div> : (
          <table className="log cards">
            <thead><tr><th>Invoice</th><th>Customer</th><th>Issued</th><th>Due</th><th className="n">Work orders</th><th className="n">Total</th><th>Status</th></tr></thead>
            <tbody>{d.invoices.filter((i: any) => (!iq.trim() || `${i.number} ${i.customer} ${i.po ?? ''} ${i.afe ?? ''}`.toLowerCase().includes(iq.trim().toLowerCase())) && (!ist || (ist === 'overdue' ? i.overdue : i.status === ist && !(ist === 'sent' && i.overdue)))).sort((a: any, b: any) => isort === 'old' ? String(a.issue_date).localeCompare(b.issue_date) : isort === 'due' ? String(a.due_date).localeCompare(b.due_date) : isort === 'big' ? b.total - a.total : isort === 'cust' ? String(a.customer).localeCompare(b.customer) : String(b.issue_date).localeCompare(a.issue_date)).map((i: any) => <tr key={i.id} className="click" onClick={() => go(`/invoices/${i.id}`)}><td><b className="mono">{i.number}</b>{i.po && <div className="tiny mute">{i.po}</div>}</td><td><NameLink to={`/customers/${i.customer_id}`}>{i.customer}</NameLink></td><td className="small">{i.issue_date}</td><td className="small">{i.due_date}</td><td className="n">{i.nmasters ? <span title={`${i.nmasters} master work order${i.nmasters === 1 ? '' : 's'}, ${i.ntickets} work orders`}>{i.nmasters} M</span> : i.ntickets}</td><td className="n">{$(i.total)}</td><td><span className={`pill ${i.status === 'paid' ? 'green' : i.overdue ? 'red' : i.status === 'sent' ? 'blue' : ''}`}>{i.overdue ? 'Overdue' : i.status[0].toUpperCase() + i.status.slice(1)}</span>{i.exported_at && <div className="tiny mute">Exported</div>}</td></tr>)}</tbody>
          </table>
        )}
      </div>
    </>
  );
}

export function InvoicePage({ id }: { id: string }) {
  const { meta } = useMeta();
  const [d, setD] = useState<any>(null); const [busy, setBusy] = useState(''); const [ed, setEd] = useState<any>(null);
  const load = () => api(`/api/ops/invoices/${id}`).then(setD).catch(e => toastErr(e.message));
  useEffect(() => { load(); }, [id]);
  const { pay, reload: reloadPay } = useInvoicePay(id, `${d?.status}|${d?.updated_at}`);
  if (!d || !meta) return <Skeleton rows={10} />;
  async function set(status: string) {
    if (status === 'void' && !confirm(`Void ${d.number}? ${d.own_line ? 'No deposit will be taken off the final invoice.' : `Its ${d.masters?.length ? 'master work orders' : 'tickets'} go back to Ready to invoice.`}`)) return;
    setBusy(status); try { await api(`/api/ops/invoices/${d.id}/status`, { method: 'POST', json: { status } }); toast(`Marked ${status}.`); load(); } catch (e: any) { toastErr(e.message); } finally { setBusy(''); }
  }
  async function saveEdit() { try { const r = await api(`/api/ops/invoices/${d.id}`, { method: 'PATCH', json: ed }); toast(r.changed ? `Saved. The ${d.status === 'draft' ? 'earlier' : 'sent'} version is kept.` : 'Nothing changed.'); setEd(null); load(); } catch (e: any) { toastErr(e.message); } }
  return (
    <>
      <div className="crumbs noprint"><Link to="/invoices">Invoices</Link> / {d.number}{d.from_quote && <> · Deposit from quote <Link to={`/quotes/${d.from_quote.id}`}>{d.from_quote.number}</Link>{d.from_quote.job_id && <> for <Link to={`/jobs/${d.from_quote.job_id}`}>{d.from_quote.job_number}</Link></>}</>}</div>
      <div className="row noprint" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
        <span className={`pill ${d.status === 'paid' ? 'green' : d.status === 'sent' ? 'blue' : d.status === 'void' ? 'red' : ''}`}>{d.status[0].toUpperCase() + d.status.slice(1)}</span><EditedMark tbl="invoices" id={d.id} bump={d.updated_at} current={d} label={(vs: any[]) => vs.some(v => v.action === 'edit' && v.extra?.sent) ? 'Edited after sending' : 'Edited'} /><span className="sp" />
        {d.status !== 'void' && can(meta, 'billing') && <button className="btn ghost sm" onClick={() => setEd({ issue_date: d.issue_date, due_date: d.due_date, po: d.po, afe: d.afe, notes: d.notes })}>Edit</button>}
        <button className="btn ghost sm" onClick={() => print()}>Print / PDF</button>
        <a className="btn ghost sm" href={`/api/ops/invoices/export.csv?ids=${d.id}`}>Export CSV</a>
        {d.status === 'draft' && <button className="btn sm" disabled={!!busy} onClick={() => set('sent')}>Mark sent</button>}
        {d.status === 'sent' && <button className="btn sm" disabled={!!busy} onClick={() => set('paid')}>Mark paid</button>}
        {d.status !== 'void' && d.status !== 'paid' && <button className="btn ghost sm danger-t" disabled={!!busy} onClick={() => set('void')}>Void</button>}
      </div>
      {ed && <div className="sheet noprint" style={{ marginBottom: 12 }}><div className="sheet-b stack" role="form" aria-label="Edit invoice">
        {d.status !== 'draft' && <p className="small" style={{ margin: 0 }}>This invoice was sent. Your edit is saved as a new version, and the sent version stays in its history.</p>}
        <div className="row wrap" style={{ gap: 8 }}>
          <label className="small stack">Issued<input className="input sm" type="date" value={ed.issue_date} onChange={e => setEd({ ...ed, issue_date: e.target.value })} /></label>
          <label className="small stack">Due<input className="input sm" type="date" value={ed.due_date} onChange={e => setEd({ ...ed, due_date: e.target.value })} /></label>
          <label className="small stack">PO<input className="input sm" value={ed.po} onChange={e => setEd({ ...ed, po: e.target.value })} /></label>
          <label className="small stack">{ow('AFE', 'Reference')}<input className="input sm" value={ed.afe} onChange={e => setEd({ ...ed, afe: e.target.value })} /></label>
        </div>
        <label className="small stack">Notes<textarea className="input" rows={2} value={ed.notes} onChange={e => setEd({ ...ed, notes: e.target.value })} /></label>
        <p className="tiny mute" style={{ margin: 0 }}>{d.own_line ? 'The amount comes from the signed quote. To change it, void this one and draft another from the quote.' : <>The lines come from its {d.masters?.length ? 'approved master work orders' : 'tickets'}. To change a line, void the invoice, fix the {d.masters?.length ? 'master work order' : 'ticket'} and invoice it again.</>}</p>
        <div className="row" style={{ gap: 8 }}><button className="btn sm" onClick={saveEdit}>Save</button><button className="btn ghost sm" onClick={() => setEd(null)}>Cancel</button></div>
      </div></div>}
      {d.status === 'draft' && <TaxAsk onSaved={load} />}
      <InvoicePayments inv={d} pay={pay} reload={reloadPay} />
      <div className="sheet noprint" style={{ marginBottom: 12 }}><div className="sheet-b"><RecordFiles owner="invoice" id={d.id} note="office only: the PO, the signed work order, remittance" /></div></div>
      <div className="sheet invoice">
        <div className="inv-top"><div>{meta.settings.hasLogo && <img src="/api/ops/setup/logo" alt="" />}<b>{meta.settings.details?.legalName || d.company}</b>{meta.settings.details?.address && <div className="small mute" style={{ whiteSpace: 'pre-line' }}>{meta.settings.details.address}</div>}{(meta.settings.details?.phone || meta.settings.details?.email) && <div className="small mute">{[meta.settings.details?.phone, meta.settings.details?.email].filter(Boolean).join(' · ')}</div>}{meta.settings.details?.gst && <div className="small mute">{numbered(d.tax, meta.settings.details.gst)}</div>}</div><div className="inv-no"><div className="eyebrow">Invoice</div><h1 className="mono">{d.number}</h1></div></div>
        <div className="inv-meta"><div><div className="eyebrow">Bill to</div><b>{d.customer}</b>{d.billing_email && <div className="small mute">{d.billing_email}</div>}</div><dl className="facts"><dt>Issued</dt><dd>{d.issue_date}</dd><dt>Due</dt><dd>{d.due_date}{d.kind === 'deposit' ? ' · on receipt' : ` · Net ${d.terms_days}`}</dd>{d.po && <><dt>PO</dt><dd>{d.po}</dd></>}{d.afe && <><dt>reference</dt><dd>{d.afe}</dd></>}</dl></div>
        <table className="log inv-lines"><thead><tr><th>Work order · item</th><th className="n">Qty</th><th className="n">Rate</th><th className="n">Amount</th></tr></thead>
          <tbody>{d.own_line && <tr><td>{d.own_line.label}</td><td className="n">1</td><td className="n">{$(d.own_line.amount)}</td><td className="n">{$(d.own_line.amount)}</td></tr>}{(d.masters ?? []).map((m: any) => [
            <tr key={m.id}><td colSpan={4} className="grp"><Link to={`/projects/${m.project}/master/${m.work_date}/${m.shift}`}><b className="mono">{m.number}</b></Link> · {m.work_date} · {m.shift === 'night' ? 'night' : 'day'} shift · {m.project}<span className="mute"> · checked by {m.checked_by}, reviewed by {m.reviewed_by}, approved by {m.approved_by}</span></td></tr>,
            ...m.lines.map((l: any) => <tr key={l.id}><td>{l.label}{l.detail && <div className="tiny mute">{l.detail}</div>}</td><td className="n" style={{ whiteSpace: 'nowrap' }}>{l.qty} {l.uom}</td><td className="n">{l.rate == null ? <span className="tiny mute">on work order</span> : $(l.rate)}</td><td className="n">{$(l.amount)}</td></tr>),
            m.tickets.length > 0 && <tr key={`${m.id}-t`}><td colSpan={4} className="tiny mute">Work orders on this master work order: {m.tickets.map((x: any, i: number) => <span key={x.id}>{i > 0 && ', '}<Link to={`/tickets/${x.id}`} className="mono">{x.number}</Link></span>)}</td></tr>,
          ])}{d.tickets.map((tk: any) => [
            <tr key={tk.id}><td colSpan={4} className="grp"><Link to={`/tickets/${tk.id}`}><b className="mono">{tk.number}</b></Link> · {tk.work_date}{tk.unit_no && <> · {tk.unit_no}</>}{tk.job_number && <> · {tk.job_number}</>}{tk.lsd && <> · <span className="mono">{tk.lsd}</span></>}{tk.signed_name && <span className="mute"> · approved by {tk.signed_name}</span>}</td></tr>,
            ...tk.lines.map((l: any) => <tr key={l.id}><td>{l.label}</td><td className="n">{l.qty} {l.uom}</td><td className="n">{$(l.rate)}</td><td className="n">{$(l.amount)}</td></tr>),
          ])}</tbody></table>
        <div className="inv-tot">{d.credits?.length > 0 && <div><span>{d.tax.rate ? `Work before ${d.tax.name}` : 'Work'}</span><b>{$(d.subtotal + d.credits.reduce((n: number, x: any) => n + x.amount, 0))}</b></div>}{(d.credits ?? []).map((x: any) => <div key={x.id}><span>Less deposit, <Link to={`/invoices/${x.id}`}>{x.number}</Link></span><b>−{$(x.amount)}</b></div>)}<div><span>Subtotal</span><b>{$(d.subtotal)}</b></div>{d.tax.rate > 0 && <div><span>{d.own_line ? d.tax.name : `${taxLabel(d.tax)}${d.credits?.length ? ' of the work' : ''}`}</span><b>{$(d.gst)}</b></div>}<div className="grand"><span>Total due</span><b>{$(d.total)}</b></div><NotIn tax={d.tax} /></div>
        {d.own_line && <p className="small mute">This deposit comes off the invoice for the work.{d.tax.rate ? ` ${d.tax.name} is charged on that invoice.` : ''}</p>}
        <PrintPayLine inv={d} pay={pay} />
        {meta.settings.details?.terms && <p className="small" style={{ marginTop: 14, whiteSpace: 'pre-line' }}>{meta.settings.details.terms}</p>}
        {!meta.settings.details?.legalName && can(meta, 'admin') && <p className="small noprint" style={{ marginTop: 14 }}><Link to="/settings#company">Add your company's address, {taxNumber(d.tax).replace(/^Tax/, 'tax')} and payment terms</Link> so they print on every invoice.</p>}
      </div>
      <div style={{ maxWidth: 900, marginTop: 14 }}><Comments entity="invoice" id={d.id} /></div>
    </>
  );
}

// ---------------- price book ----------------
export function PriceBook() {
  const { meta } = useMeta();
  // The standard list is oilfield rates: offered only to companies that picked oilfield (product call, 2026-12-19).
  const oilfield = !!meta && vw().oil;
  const [d, setD] = useState<any>(null);
  const [cust, setCust] = useState('');
  const [edit, setEdit] = useState<any>(null);
  const [nr, setNr] = useState<any>(null);   // a new dated rate being added in the panel
  const load = () => api(`/api/ops/prices${cust ? `?customer=${cust}` : ''}`).then(x => { setD(x); setEdit((e: any) => e?.id ? { ...e, dated: x.items.find((i: any) => i.id === e.id)?.dated ?? [] } : e); }).catch(e => toastErr(e.message));
  useEffect(() => { load(); }, [cust]);
  if (!d || !meta) return <Skeleton rows={10} />;
  const billing = can(meta, 'billing');
  const rows = d.items.filter((i: any) => cust ? true : !i.customer_id);
  const special = (code: string) => d.items.find((i: any) => i.customer_id && i.code === code);
  async function save() {
    try { const { dated, rate_from, base_rate, ...body } = edit; await api('/api/ops/prices', { method: 'POST', json: { ...body, rate: base_rate ?? edit.rate } }); toast('Saved. New work orders use this rate.'); setEdit(null); load(); } catch (e: any) { toastErr(e.message); }
  }
  async function addDated() {
    try { await api(`/api/ops/prices/${edit.id}/rates`, { method: 'POST', json: nr }); toast(`From ${nr.effective_from}, new work orders start at ${sym()}${nr.rate}. Earlier work orders keep their rate.`); setNr(null); load(); } catch (e: any) { toastErr(e.message); }
  }
  async function takeBack(rid: string) {
    try { await api(`/api/ops/prices/${edit.id}/rates/${rid}`, { method: 'DELETE' }); toast('Rate change taken back.'); load(); } catch (e: any) { toastErr(e.message); }
  }
  async function standard() {
    try { const r = await api('/api/ops/prices/standard', { method: 'POST' }); toast(`${r.added} standard items added. Change each rate to yours before the first work order.`); load(); } catch (e: any) { toastErr(e.message); }
  }
  return (
    <>
      <div className="head"><div><h1>Price book</h1><p>Standard rates, with customer rates that override them (service agreement pricing). Work orders fill in from here; any line typed over gets flagged for the office.</p></div>{billing && <button className="btn" onClick={() => setEdit({ customer_id: cust, code: '', label: '', kind: 'equipment', uom: 'hr', rate: 0, unit_type: '' })}>+ Add {cust ? 'customer rate' : 'item'}</button>}</div>
      <div className="filters"><select className="select sm" style={{ width: 'auto', minWidth: 220 }} value={cust} onChange={e => setCust(e.target.value)}><option value="">Standard rates</option>{d.customers.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>{cust && <span className="small mute">Showing what this customer pays. Their own rates are marked.</span>}</div>
      {!cust && rows.length === 0 && <div className="sheet" style={{ marginBottom: 14 }}><div className="sheet-b stack small">
        <b>Your price book is empty.</b>
        <span className="mute">Work orders fill in their lines from here: one rate per unit type, plus labour, mileage, fees and materials. Add your own items with the button above{oilfield ? <>, or start from the standard list for your trade and change every rate to yours</> : null}.</span>
        {billing && oilfield && <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={standard}>Start from the standard list</button>}
      </div></div>}
      <div className="sheet scroll-x">
        <table className="log cards">
          <thead><tr><th>Code</th><th>Item</th><th>Type</th><th className="n">Rate</th><th /></tr></thead>
          <tbody>{(cust ? rows.filter((i: any) => i.customer_id || !special(i.code)) : rows).map((i: any) => (
            <tr key={i.id}><td className="mono small">{i.code}</td><td>{i.label} <EditedMark list tbl="price_items" id={i.id} bump={`${i.code}|${i.label}|${i.rate}|${i.kind}|${i.uom}`} onRestore={load} />{i.customer_id && <> <span className="pill blue">Customer rate</span></>}{i.unit_type && <div className="tiny mute">{meta.types.find(t => t.code === i.unit_type)?.label ?? i.unit_type}</div>}</td><td className="small">{KIND_LABEL[i.kind]}</td><td className="n">{$(i.rate)}<span className="tiny mute"> /{i.uom}</span>{i.rate_from && <div className="tiny mute">since {i.rate_from}</div>}{i.dated?.filter((x: any) => !x.past).map((x: any) => <div key={x.id} className="tiny" style={{ color: 'var(--ink-2)' }}>{$(x.rate)} from {x.effective_from}</div>)}</td>
              <td className="n">{billing && <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>{cust && !i.customer_id && <button className="btn ghost sm" onClick={() => setEdit({ ...i, id: undefined, customer_id: cust, label: i.label })}>Set customer rate</button>}<button className="btn ghost sm" onClick={() => setEdit({ ...i })}>Edit</button>{i.customer_id && <button className="btn ghost sm" onClick={async () => { await api(`/api/ops/prices/${i.id}`, { method: 'DELETE' }); load(); }}>Remove</button>}</div>}</td></tr>
          ))}</tbody>
        </table>
      </div>
      {edit && <>
        <div className="panel-back" onClick={() => setEdit(null)} />
        <div className="panel" role="dialog" aria-label="Price item">
          <div className="panel-h"><div><div className="eyebrow">{edit.customer_id ? `Rate for ${d.customers.find((c: any) => c.id === edit.customer_id)?.name}` : 'Standard rate'}</div><h2 className="row wrap">{edit.id ? 'Edit item' : 'New item'}{edit.id && <EditedMark tbl="price_items" id={edit.id} bump={`${edit.code}|${edit.label}|${edit.rate}`} onRestore={() => { setEdit(null); load(); }} />}</h2></div><button className="x" onClick={() => setEdit(null)}>×</button></div>
          <div className="panel-b">
            <div className="grid g2"><div className="field"><label>Code</label><input className="input" value={edit.code} disabled={!!edit.customer_id && !edit.id && !!edit.code} onChange={e => setEdit({ ...edit, code: e.target.value.toUpperCase() })} placeholder="Short code" /></div><div className="field"><label>Type</label><select className="select" value={edit.kind} onChange={e => setEdit({ ...edit, kind: e.target.value })}>{d.kinds.map((k: string) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></div></div>
            <div className="field"><label>Name</label><input className="input" value={edit.label} onChange={e => setEdit({ ...edit, label: e.target.value })} /></div>
            <div className="grid g2"><div className="field"><label>{edit.id && edit.dated?.length ? `Rate before any dated change (${sym().trim()})` : `Rate (${sym().trim()})`}</label><input className="input" inputMode="decimal" value={edit.id ? edit.base_rate ?? edit.rate : edit.rate} disabled={!!edit.rate_from} onChange={e => setEdit({ ...edit, rate: e.target.value, base_rate: e.target.value })} />{edit.rate_from && <div className="tiny mute">Changed on {edit.rate_from}. Add a dated rate below instead.</div>}</div><div className="field"><label>Per</label><select className="select" value={edit.uom} onChange={e => setEdit({ ...edit, uom: e.target.value })}>{d.uoms.map((u: string) => <option key={u}>{u}</option>)}</select></div></div>
            {edit.id && billing && <div className="field" role="group" aria-label="Rate changes">
              <label>Rate changes by date</label>
              <div className="tiny mute" style={{ marginBottom: 6 }}>New work orders dated on or after the date start at the new rate. Work orders before it keep the old one, so an MSA renewal or a January increase never rewrites last month.</div>
              {(edit.dated ?? []).length === 0 ? <div className="small mute">No dated changes. Every work order uses {$(Number(edit.base_rate ?? edit.rate))}/{edit.uom}.</div> : <table className="log dense"><tbody>
                <tr><td className="small mute">Before {edit.dated[0].effective_from}</td><td className="n">{$(Number(edit.base_rate ?? edit.rate))}</td><td /></tr>
                {edit.dated.map((x: any) => <tr key={x.id}><td className="small">From {x.effective_from}{x.note && <div className="tiny mute" style={{ whiteSpace: 'normal' }}>{x.note}</div>}<div className="tiny mute">{x.created_by}</div></td><td className="n">{$(x.rate)}</td><td className="n">{x.past ? <span className="tiny mute">In force</span> : <button className="btn ghost sm" onClick={() => takeBack(x.id)}>Take back</button>}</td></tr>)}
              </tbody></table>}
              {nr ? <div className="stack" style={{ gap: 8, marginTop: 8 }}>
                <div className="grid g2"><label className="small stack">New rate ({sym().trim()})<input className="input" inputMode="decimal" value={nr.rate} onChange={e => setNr({ ...nr, rate: e.target.value })} /></label><label className="small stack">Starts on<input className="input" type="date" value={nr.effective_from} onChange={e => setNr({ ...nr, effective_from: e.target.value })} /></label></div>
                <label className="small stack">Why (optional)<input className="input" value={nr.note} placeholder="2027 rate increase, MSA renewal" onChange={e => setNr({ ...nr, note: e.target.value })} /></label>
                <div className="row" style={{ gap: 8 }}><button className="btn sm" onClick={addDated} disabled={!nr.rate || !nr.effective_from}>Add rate change</button><button className="btn ghost sm" onClick={() => setNr(null)}>Cancel</button></div>
              </div> : <button className="btn ghost sm" style={{ marginTop: 8 }} onClick={() => setNr({ rate: '', effective_from: '', note: '' })}>+ Rate change from a date</button>}
            </div>}
            {['equipment', 'standby'].includes(edit.kind) && <div className="field"><label>Truck type it applies to</label><select className="select" value={edit.unit_type} onChange={e => setEdit({ ...edit, unit_type: e.target.value })}><option value="">Any</option>{meta.types.map(t => <option key={t.code} value={t.code}>{t.label}</option>)}</select><div className="tiny mute">Tickets for this truck type start with this line.</div></div>}
          </div>
          <div className="panel-f"><span className="sp" /><button className="btn ghost" onClick={() => setEdit(null)}>Cancel</button><button className="btn" onClick={save}>Save</button></div>
        </div>
      </>}
    </>
  );
}

// ---------------- public approval page (from the emailed link; no sign-in) ----------------
export function ApprovePage({ token }: { token: string }) {
  const [d, setD] = useState<any>(null); const [err, setErr] = useState('');
  const [name, setName] = useState(''); const [sig, setSig] = useState(''); const [mode, setMode] = useState<'' | 'dispute'>(''); const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false); const [done, setDone] = useState('');
  const base = `/api/approve/${encodeURIComponent(token)}`;
  useEffect(() => { fetch(base).then(async r => { const j: any = await r.json(); if (!r.ok) throw new Error(j.error); setMoney(j.currency); setD(j); }).catch(e => setErr(e.message)); }, []);
  async function submit(decision: 'approve' | 'dispute') {
    setBusy(true);
    try { const r = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision, name, reason, data: sig }) }); const j: any = await r.json(); if (!r.ok) throw new Error(j.error); setDone(decision); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  if (err) return <div className="auth-form" style={{ minHeight: '100%' }}><div className="box stack" style={{ textAlign: 'center' }}><img src="/logo.svg" alt="" style={{ width: 44, height: 44, borderRadius: 10, margin: '0 auto' }} /><h1 style={{ fontSize: 22 }}>{err}</h1><p className="mute">Ask the company that sent it for a new link.</p></div></div>;
  if (!d) return <div className="approve-wrap"><Skeleton rows={8} /></div>;
  const tk = d.ticket;
  return (
    <div className="approve-wrap">
      <div className="row" style={{ marginBottom: 16 }}><img src="/logo.svg" alt="" style={{ width: 28, height: 28, borderRadius: 6 }} /><b>{d.company}</b><span className="sp" /><span className="tiny mute">Work order approval</span></div>
      <div className="sheet">
        <div className="sheet-h"><div><h1 className="mono" style={{ fontSize: 22 }}>{tk.number}</h1><div className="small mute">{tk.customer} · {dayLabel(tk.work_date)}{tk.unit_no && ` · unit ${tk.unit_no}`}{tk.job_number && ` · job ${tk.job_number}`}</div></div><span className={`pill ${TONE[tk.status]}`}>{tk.status === 'submitted' ? 'Needs your approval' : tk.status_label}</span></div>
        <div className="sheet-b stack" style={{ gap: 10 }}>
          <dl className="facts">{tk.site && <><dt>Site</dt><dd className="mono">{tk.site}</dd></>}{tk.start_at && <><dt>On site</dt><dd>{hm(tk.start_at)}–{hm(tk.end_at)}</dd></>}{tk.po && <><dt>PO</dt><dd>{tk.po}</dd></>}{tk.afe && <><dt>reference</dt><dd>{tk.afe}</dd></>}{tk.crew.length > 0 && <><dt>Staff</dt><dd>{tk.crew.map((c: any) => c.name).join(', ')}</dd></>}</dl>
          {tk.description && <div className="small" style={{ whiteSpace: 'pre-wrap' }}>{tk.description}</div>}
        </div>
        <div className="sign-sum" style={{ margin: '0 16px 16px' }}>{tk.lines.map((l: any, i: number) => <div key={i}><span>{l.label}</span><span className="mute">{l.qty} {l.uom} × {$(l.rate)}</span><b>{$(l.amount)}</b></div>)}<TaxRow tax={tk.tax} gap amount={$(tk.gst)} /><div className="grand"><span>Total</span><span /><b>{$(tk.total)}</b></div><NotIn tax={tk.tax} /></div>
        {tk.photos.length > 0 && <div className="tphotos" style={{ padding: '0 16px 16px' }}>{tk.photos.map((p: string) => <a key={p} href={`${base}/photos/${p}`} target="_blank" rel="noreferrer"><img src={`${base}/photos/${p}`} alt="" loading="lazy" /></a>)}</div>}
      </div>
      {done ? <div className={`cf ${done === 'approve' ? 'ok' : 'warn'}`} style={{ marginTop: 14 }}><i>✓</i>{done === 'approve' ? `Approved. Thanks, ${name.split(' ')[0]}. ${d.company} has been told.` : `Sent back to ${d.company} with your note. They’ll fix it and send it again.`}</div>
        : tk.status !== 'submitted' ? <div className="cf ok" style={{ marginTop: 14 }}><i>✓</i>This work order is {tk.status_label.toLowerCase()}{tk.signed_name ? ` (${tk.signed_name})` : ''}. Nothing to do.</div>
        : <div className="sheet" style={{ marginTop: 14 }}><div className="sheet-b stack" style={{ gap: 12 }}>
          <div className="field"><label>Your name</label><input className="input" autoComplete="name" value={name} onChange={e => setName(e.target.value)} /></div>
          {mode === 'dispute' ? <div className="field"><label>What needs fixing?</label><textarea className="input" rows={3} value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. staff left site at 3:30, not 5:00" /></div> : <><SignaturePad onChange={setSig} /><div className="tiny mute">Signing is optional. Typing your name and approving is enough.</div></>}
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {mode === 'dispute' ? <><button className="btn ghost" onClick={() => setMode('')}>Back</button><span className="sp" /><button className="btn danger" disabled={busy || !name.trim() || !reason.trim()} onClick={() => submit('dispute')}>{busyLabel(busy, 'Send back with note', 'Sending')}</button></>
              : <><button className="btn ghost" onClick={() => setMode('dispute')}>Something’s wrong</button><span className="sp" /><button className="btn" disabled={busy || !name.trim()} onClick={() => submit('approve')}>{busyLabel(busy, `Approve ${$(tk.total)}`, 'Approving')}</button></>}
          </div>
        </div></div>}
      <p className="tiny mute" style={{ textAlign: 'center', marginTop: 18 }}>Sent with {PRODUCT}</p>
    </div>
  );
}

// ---------------- customer portal section ----------------
export function PortalTickets() {
  const [d, setD] = useState<any>(null); const [open, setOpen] = useState<string | null>(null); const [sel, setSel] = useState<Set<string>>(new Set()); const [busy, setBusy] = useState(false);
  const load = () => api('/api/ops/portal/tickets').then(setD).catch(() => setD({ tickets: [], invoices: [] }));
  useEffect(() => { load(); }, []);
  if (!d) return null;
  const waiting = d.tickets.filter((t: any) => t.status === 'submitted');
  async function batch() {
    const name = prompt('Your name, for the approval record'); if (!name) return;
    setBusy(true); try { const r = await api('/api/ops/portal/tickets/batch-approve', { method: 'POST', json: { ids: [...sel], name } }); toast(`${r.approved} approved.`); setSel(new Set()); load(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  return (
    <>
      <div className="sheet">
        <div className="sheet-h"><div><h2>Work orders</h2><div className="tiny mute">{waiting.length ? `${waiting.length} waiting for your approval` : 'Nothing waiting on you'}</div></div>{sel.size > 0 && <button className="btn sm" disabled={busy} onClick={batch}>{busyLabel(busy, `Approve ${sel.size}`, 'Approving')}</button>}</div>
        {d.tickets.length === 0 ? <div className="empty small">Work orders show here once the team sends them.</div> : (
          <table className="log dense"><tbody>{d.tickets.slice(0, 40).map((t: any) => (
            <tr key={t.id} className="click" onClick={() => setOpen(t.id)}>
              <td style={{ width: 28 }} onClick={e => e.stopPropagation()}>{t.status === 'submitted' && <input type="checkbox" aria-label={`Select ${t.number}`} checked={sel.has(t.id)} onChange={e => { const s = new Set(sel); e.target.checked ? s.add(t.id) : s.delete(t.id); setSel(s); }} />}</td>
              <td><b className="mono">{t.number}</b><div className="tiny mute">{t.work_date}{t.unit_no && ` · ${t.unit_no}`}{t.po && ` · ${t.po}`}</div></td>
              <td className="n">{$(t.total)}</td>
              <td><span className={`pill ${t.status === 'submitted' ? 'amber' : TONE[t.status]}`}>{t.status_label}</span></td>
            </tr>
          ))}</tbody></table>
        )}
      </div>
      {d.invoices.length > 0 && <div className="sheet"><div className="sheet-h"><h2>Invoices</h2></div><table className="log dense"><tbody>{d.invoices.map((i: any) => <tr key={i.id}><td><b className="mono">{i.number}</b><div className="tiny mute">{i.issue_date}{i.po && ` · ${i.po}`}</div></td><td className="small">Due {i.due_date}</td><td className="n">{$(i.total)}</td><td><span className={`pill ${i.status === 'paid' ? 'green' : 'blue'}`}>{i.status === 'paid' ? 'Paid' : 'Open'}</span>{i.pay_url && <div><a className="btn ghost sm" style={{ marginTop: 4 }} href={i.pay_url}>Pay online</a></div>}</td></tr>)}</tbody></table></div>}
      {open && <PortalTicket id={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); load(); }} />}
    </>
  );
}
function PortalTicket({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const { meta } = useMeta();
  const [tk, setTk] = useState<any>(null); const [name, setName] = useState(''); const [sig, setSig] = useState(''); const [reason, setReason] = useState(''); const [mode, setMode] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { api(`/api/ops/portal/tickets/${id}`).then(setTk).catch(e => toastErr(e.message)); }, [id]);
  async function go(path: string, json: any, msg: string) { setBusy(true); try { await api(`/api/ops/portal/tickets/${id}/${path}`, { method: 'POST', json }); toast(msg); onDone(); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } }
  return (
    <>
      <div className="panel-back" onClick={onClose} />
      <div className="panel" role="dialog" aria-label="Work order">
        <div className="panel-h"><div><div className="eyebrow">Work order from {meta?.company.name}</div><h2 className="mono">{tk?.number ?? '…'}</h2>{tk && <div className="tiny mute">{dayLabel(tk.work_date)}{tk.unit_no && ` · ${tk.unit_no}`}{tk.site && ` · ${tk.site}`}</div>}</div><button className="x" onClick={onClose}>×</button></div>
        <div className="panel-b">{!tk ? <Skeleton rows={6} /> : <>
          {tk.description && <div className="small">{tk.description}</div>}
          <div className="sign-sum">{tk.lines.map((l: any, i: number) => <div key={i}><span>{l.label}</span><span className="mute">{l.qty} {l.uom}</span><b>{$(l.amount)}</b></div>)}{tk.tax.rate > 0 && <div><span>{tk.tax.name}</span><span /><b>{$(tk.gst)}</b></div>}<div className="grand"><span>Total</span><span /><b>{$(tk.total)}</b></div><NotIn tax={tk.tax} /></div>
          {tk.photos.length > 0 && <div className="tphotos">{tk.photos.map((p: string) => <img key={p} src={`/api/ops/portal/tickets/${tk.id}/photos/${p}`} alt="" loading="lazy" />)}</div>}
          <Comments entity="ticket" id={tk.id} title="Questions about this work order" />
          {tk.status === 'submitted' ? <>
            <div className="field"><label>Your name</label><input className="input" value={name} onChange={e => setName(e.target.value)} /></div>
            {mode === 'dispute' ? <div className="field"><label>What needs fixing?</label><textarea className="input" rows={3} value={reason} onChange={e => setReason(e.target.value)} /></div> : <SignaturePad onChange={setSig} />}
          </> : <div className="cf ok"><i>✓</i>{tk.status_label}{tk.signed_name && ` · ${tk.signed_name}`}</div>}
        </>}</div>
        {tk?.status === 'submitted' && <div className="panel-f">{mode === 'dispute' ? <><button className="btn ghost" onClick={() => setMode('')}>Back</button><span className="sp" /><button className="btn danger" disabled={busy || !reason.trim()} onClick={() => go('dispute', { reason }, 'Sent back with your note.')}>Send back</button></> : <><button className="btn ghost" onClick={() => setMode('dispute')}>Something’s wrong</button><span className="sp" /><button className="btn" disabled={busy || !name.trim()} onClick={() => go('approve', { name, data: sig }, 'Approved. Thanks.')}>{busyLabel(busy, 'Approve', 'Approving')}</button></>}</div>}
      </div>
    </>
  );
}
