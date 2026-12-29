import { useEffect, useMemo, useState } from 'react';
import { ops, type Me, type Saved } from 'ops';
import { anton, bricolage, useFonts } from 'film/fonts';
useFonts(anton, bricolage);

const STAGES = ['New', 'Making', 'Ready', 'Gone'] as const;
const NEXT = ['Start it', 'It is ready', 'It has gone', ''];
type Stage = 0 | 1 | 2 | 3;
interface Order { customer: string; what: string; due: string; price: number | ''; note: string; stage: Stage }
const blank = (due: string): Order => ({ customer: '', what: '', due, price: '', note: '', stage: 0 });
const day = (d: string) => new Date(`${d}T12:00:00Z`);
const away = (d: string, today: string) => Math.round((+day(d) - +day(today)) / 864e5);
const big = (d: string, today: string) => { const n = away(d, today); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : day(d).toLocaleDateString('en-CA', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).replace('.', ''); };
let coin = 'CAD';   // the company's own, once known
const money = (n: number) => n.toLocaleString('en-CA', { style: 'currency', currency: coin, currencyDisplay: 'narrowSymbol', ...(Number.isInteger(n) ? { minimumFractionDigits: 0 } : {}) });

export default function App() {
  const [me, setMe] = useState<Me | null>(null), [rows, setRows] = useState<Saved[] | null>(null), [names, setNames] = useState<string[]>([]), [err, setErr] = useState('');
  const [open, setOpen] = useState<{ id?: string; o: Order } | null>(null), [gone, setGone] = useState(false), [busy, setBusy] = useState('');
  useEffect(() => { ops.me().then(m => { coin = m.currency ?? coin; setMe(m); }); ops.list('orders').then(setRows).catch(e => { setErr(e.message); setRows([]); }); ops.read('core:customers').then(r => setNames(r.map(x => String(x.name)))).catch(() => { /* names are typed by hand, then */ }); }, []);
  const today = me?.today ?? '';
  const live = useMemo(() => (rows ?? []).filter(r => r.data.stage < 3).sort((a, b) => String(a.data.due).localeCompare(String(b.data.due))), [rows]);
  const shown = gone ? (rows ?? []).filter(r => r.data.stage === 3).sort((a, b) => b.at.localeCompare(a.at)) : live;
  const put = (s: Saved) => setRows(x => [s, ...(x ?? []).filter(r => r.id !== s.id)]);
  const save = async (o: Order, id?: string) => { setErr(''); setBusy(id ?? 'new'); try { put(await ops.save('orders', { ...o }, id)); return true; } catch (e) { setErr((e as Error).message); return false; } finally { setBusy(''); } };
  if (!me || !rows) return <div className="wall" aria-busy="true" />;
  const late = live.filter(r => away(r.data.due, today) < 0).length, now = live.filter(r => away(r.data.due, today) === 0).length;
  return <div className="wall">
    <header>
      <h1><b>{live.length}</b><span>{live.length === 1 ? 'order' : 'orders'}<br />on the wall</span></h1>
      <p className="due">{late > 0 && <em>{late} late</em>}{now > 0 ? <strong>{now} due today</strong> : live.length > 0 && !late && <strong>Nothing due today</strong>}</p>
      <div className="acts">{(gone || rows.some(r => r.data.stage === 3)) && <button className="quiet" aria-pressed={gone} onClick={() => setGone(!gone)}>{gone ? 'Back to the wall' : 'What has gone'}</button>}<button className="hang" onClick={() => setOpen({ o: blank(today) })}>Hang an order</button></div>
    </header>
    {err && <p className="err" role="alert">{err}</p>}
    <div className="rail" aria-hidden="true" />
    {shown.length === 0 ? <button className="first" onClick={() => setOpen({ o: blank(today) })}><i aria-hidden="true" /><b>{gone ? 'Nothing has gone yet' : 'The wall is clear'}</b><span>{gone ? 'Orders you finish land here.' : 'Hang the first order. It stays up until it has gone out.'}</span></button>
      : <ul className="tickets">{shown.map((r, i) => { const o = r.data as Order, n = away(o.due, today), isLate = n < 0 && o.stage < 3; return <li key={r.id} className={`t s${o.stage} ${isLate ? 'late' : ''}`} style={{ '--tilt': `${[-.8, .5, -.3, .9, -.6][i % 5]}deg`, '--i': i } as React.CSSProperties}>
        <button className="face" onClick={() => setOpen({ id: r.id, o })} aria-label={`${o.customer}, ${o.what}, change this order`}>
          <span className="when">{big(o.due, today)}</span>
          <span className="who">{o.customer}</span><span className="what">{o.what}</span>{o.note && <span className="note">{o.note}</span>}
        </button>
        <div className="foot"><span className="stage">{isLate ? 'Late' : STAGES[o.stage]}</span>{o.price !== '' && <span className="price">{money(Number(o.price))}</span>}</div>
        {o.stage < 3 && <button className="on" disabled={busy === r.id} onClick={() => save({ ...o, stage: (o.stage + 1) as Stage }, r.id)}>{NEXT[o.stage]}</button>}
      </li>; })}</ul>}
    {open && <Card {...open} names={names} busy={!!busy} close={() => setOpen(null)} save={async o => { if (await save(o, open.id)) setOpen(null); }} drop={open.id ? async () => { try { await ops.remove('orders', open.id!); setRows(x => (x ?? []).filter(r => r.id !== open.id)); setOpen(null); } catch (e) { setErr((e as Error).message); setOpen(null); } } : undefined} />}
  </div>;
}

function Card({ id, o, names, busy, close, save, drop }: { id?: string; o: Order; names: string[]; busy: boolean; close: () => void; save: (o: Order) => void; drop?: () => void }) {
  const [x, setX] = useState(o), [sure, setSure] = useState(false), set = (p: Partial<Order>) => setX(v => ({ ...v, ...p }));
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [close]);
  return <div className="over" role="dialog" aria-modal="true" aria-label={id ? 'Change this order' : 'A new order'} onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <form className={`sheet s${x.stage}`} onSubmit={e => { e.preventDefault(); save({ ...x, customer: x.customer.trim(), what: x.what.trim(), price: x.price === '' ? '' : Number(x.price) }); }}>
      <label className="xl">Who is it for<input autoFocus required maxLength={80} list="names" value={x.customer} onChange={e => set({ customer: e.target.value })} /></label><datalist id="names">{names.map(n => <option key={n} value={n} />)}</datalist>
      <label>What they want<textarea required rows={2} maxLength={400} value={x.what} onChange={e => set({ what: e.target.value })} /></label>
      <div className="two"><label>Due<input type="date" required value={x.due} onChange={e => set({ due: e.target.value })} /></label><label>Price<input type="number" inputMode="decimal" min="0" step="0.01" value={x.price} onChange={e => set({ price: e.target.value === '' ? '' : Number(e.target.value) })} /></label></div>
      <label>Note<input maxLength={200} value={x.note} onChange={e => set({ note: e.target.value })} /></label>
      {id && <fieldset><legend>Where it is</legend>{STAGES.map((s, i) => <button type="button" key={s} aria-pressed={x.stage === i} onClick={() => set({ stage: i as Stage })}>{s}</button>)}</fieldset>}
      <div className="end"><button className="go" disabled={busy}>{id ? 'Save' : 'Hang it up'}</button><button type="button" onClick={close}>Close</button>{drop && <button type="button" className="drop" onClick={() => sure ? drop() : setSure(true)}>{sure ? 'Press again to take it down' : 'Take it down'}</button>}</div>
    </form></div>;
}
