import { useEffect, useMemo, useState } from 'react';
import { ops, type Me } from 'ops';
import { bricolage, unbounded, useFonts } from 'film/fonts';
useFonts(bricolage, unbounded);

interface Item { id: string; label: string; code: string; rate: number; uom: string; kind: string }
let coin = 'CAD';   // the company's own, once known
const money = (n: number) => n.toLocaleString('en-CA', { style: 'currency', currency: coin, currencyDisplay: 'narrowSymbol', ...(Number.isInteger(n) ? { minimumFractionDigits: 0 } : {}) });
const per = (u: string) => /^(each|ea|lot|item|)$/i.test(u) ? 'each' : /^(hr|hour)$/i.test(u) ? 'an hour' : `a ${u}`;

export default function App() {
  const [me, setMe] = useState<Me | null>(null), [items, setItems] = useState<Item[] | null>(null), [names, setNames] = useState<string[]>([]), [err, setErr] = useState('');
  const [qty, setQty] = useState<Record<string, number>>({}), [who, setWho] = useState(''), [title, setTitle] = useState(''), [find, setFind] = useState(''), [done, setDone] = useState<string | null>(null), [busy, setBusy] = useState(false), [sheet, setSheet] = useState(false);
  useEffect(() => {
    ops.me().then(m => { coin = m.currency ?? coin; setMe(m); }); ops.read('core:customers').then(r => setNames(r.map(x => String(x.name)))).catch(() => { /* typed by hand, then */ });
    ops.read('core:price_book').then(r => setItems(r.filter(x => (x.customer ?? 'Standard') === 'Standard' && Number(x.rate) > 0).map(x => ({ id: String(x.id), label: String(x.label), code: String(x.code ?? ''), rate: Number(x.rate), uom: String(x.uom ?? ''), kind: String(x.kind ?? '') })))).catch(e => { setErr(e.message); setItems([]); });
  }, []);
  const shown = useMemo(() => (items ?? []).filter(i => i.label.toLowerCase().includes(find.trim().toLowerCase())), [items, find]);
  const picked = (items ?? []).filter(i => qty[i.id]), total = picked.reduce((n, i) => n + i.rate * qty[i.id], 0), count = picked.reduce((n, i) => n + qty[i.id], 0);
  const add = (i: Item, n: number) => { setDone(null); setQty(q => { const v = Math.max(0, (q[i.id] ?? 0) + n), { [i.id]: _, ...rest } = q; return v ? { ...rest, [i.id]: v } : rest; }); };
  const make = async () => {
    setBusy(true); setErr('');
    try {
      const r = await ops.propose({ kind: 'add_quote', fields: { customer: who.trim(), title: title.trim() || picked.map(i => i.label).slice(0, 2).join(' and '), lines: picked.map(i => ({ item: i.label, qty: qty[i.id] })) } });
      if (r.saved) { setDone(r.opens ?? '/quotes'); setQty({}); setWho(''); setTitle(''); }
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  if (!me || !items) return <div className="shop" aria-busy="true" />;
  return <div className={`shop ${sheet ? 'up' : ''}`}>
    <main>
      <header><p>{me.company}</p>{items.length > 9 && <input type="search" aria-label="Find something" placeholder="Find something" value={find} onChange={e => setFind(e.target.value)} />}</header>
      {items.length === 0 ? <div className="none"><h1>What do you sell?</h1><p>Put your prices in the price book, or drop in the sheet you keep them on. They show up here, ready to quote.</p><button onClick={() => ops.open('/prices')}>Open the price book</button></div>
        : <ul>{shown.map(i => { const n = qty[i.id] ?? 0; return <li key={i.id} className={n ? 'in' : ''}>
          <button className="pick" onClick={() => add(i, 1)} aria-label={`Add ${i.label}, ${money(i.rate)} ${per(i.uom)}`}><span className="nm">{i.label}</span><span className="pr">{money(i.rate)}<small>{per(i.uom)}</small></span></button>
          {n > 0 && <div className="n"><button onClick={() => add(i, -1)} aria-label={`One less ${i.label}`}>−</button><b aria-live="polite">{n}</b><button onClick={() => add(i, 1)} aria-label={`One more ${i.label}`}>+</button></div>}
        </li>; })}{shown.length === 0 && <li className="miss">Nothing called that.</li>}</ul>}
    </main>
    <aside aria-label="The quote">
      <button className="grab" onClick={() => setSheet(!sheet)} aria-expanded={sheet}><span>{count ? `${count} picked` : 'Nothing picked'}</span><b>{money(total)}</b><span>{sheet ? 'Close' : 'See the quote'}</span></button>
      <div className="in">
        {done ? <div className="made"><h2>Quote made.</h2><p>It is a draft. Look it over, then send it.</p><button onClick={() => ops.open(done)}>Open the quote</button></div> : <>
          <p className="tot" aria-live="polite" style={{ '--n': money(total).length } as React.CSSProperties}>{money(total)}</p>
          {picked.length ? <ol>{picked.map(i => <li key={i.id}><span>{qty[i.id]} × {i.label}</span><b>{money(i.rate * qty[i.id])}</b></li>)}</ol> : <p className="hint">Tap anything on the list. The total grows as you go.</p>}</>}
        {!done && picked.length > 0 && <form onSubmit={e => { e.preventDefault(); make(); }}><label>Who is it for<input required list="cust" value={who} onChange={e => setWho(e.target.value)} /></label><datalist id="cust">{names.map(n => <option key={n} value={n} />)}</datalist><label>Call it<input maxLength={100} value={title} placeholder={picked.map(i => i.label).slice(0, 2).join(' and ')} onChange={e => setTitle(e.target.value)} /></label><button disabled={busy}>Make the quote</button></form>}
        {err && <p className="err" role="alert">{err}</p>}
        {picked.length > 0 && <p className="tax">Before tax</p>}
      </div>
    </aside>
  </div>;
}
