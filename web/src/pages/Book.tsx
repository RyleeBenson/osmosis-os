// A company's public booking page: /book/<slug> (later <slug>.book.serviceroad.ca). No sign-in.
// Customers see what the company rents or sells, the prices and whether it's free on their dates, and send a REQUEST.
// A person at the company confirms it before anything is promised. Nothing is charged here.
import { setMoney } from '../ops';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { cad, prices } from './Rentals';
import { PRODUCT } from '../../../worker/src/brand';

const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
const fmtDay = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

export default function Book({ slug }: { slug: string }) {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [open, setOpen] = useState<string>('');
  const [done, setDone] = useState<any>(null);
  const load = (s = start, e = end) => api(`/api/book/${encodeURIComponent(slug)}${s ? `?start=${s}&end=${e || s}` : ''}`).then(x => { setMoney(x.currency); setD(x); setStart(x.start); setEnd(x.end); }).catch(e => setErr(e.message));
  useEffect(() => { load(); }, [slug]);
  useEffect(() => { if (d?.company) document.title = `${d.company} · Book equipment`; }, [d?.company]);
  if (err && !d) return <div className="book"><div className="book-wrap"><div className="empty"><h1>No booking page here</h1><p>{err}</p></div></div></div>;
  if (!d) return <div className="book"><div className="book-wrap"><p className="mute">Loading…</p></div></div>;
  if (done) return <div className="book"><div className="book-wrap">
    <header className="book-h"><h1>{d.company}</h1></header>
    <div className="sheet book-done"><div className="sheet-b">
      <h2>Request {done.number} sent</h2>
      <p>{d.company} has your request. Someone there will {done.kind === 'buy' ? '' : "check that it's free and "}call or email you to confirm. <b>Nothing is booked or charged until they confirm it.</b></p>
      {done.estimate?.total != null && <p className="small mute">Estimate from their listed prices: {cad(done.estimate.total)} ({done.estimate.note}), before tax. The final price is what they confirm with you.</p>}
      {!done.available && <p className="small">Heads up: it looked busy on those dates, so they may offer other dates.</p>}
      <button className="btn ghost" onClick={() => { setDone(null); setOpen(''); load(); }}>Back to the list</button>
    </div></div>
  </div></div>;
  // Vehicles first, supplies last; anything else the company named in between, A to Z.
  const ORDER = ['Vehicles', 'Trucks', 'Trailers', 'Tanks', 'Equipment', 'Tools'];
  const rank = (c: string) => c === 'Supplies' ? 99 : c === 'Other' ? 98 : ORDER.includes(c) ? ORDER.indexOf(c) : 50;
  const cats = ([...new Set(d.items.map((i: any) => i.category))] as string[]).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const days = Math.round((Date.parse(end + 'T12:00:00Z') - Date.parse(start + 'T12:00:00Z')) / 86400_000) + 1;
  return (
    <div className="book">
      <div className="book-wrap">
        <header className="book-h">
          <div><div className="eyebrow">Rent or buy</div><h1>{d.company}</h1><p className="mute" style={{ margin: 0 }}>Pick your dates, see what's free, and send a request. They confirm every booking with you before anything is promised.</p></div>
        </header>
        <div className="sheet book-dates">
          <div className="sheet-b row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div className="field"><label htmlFor="bk-start">From</label><input id="bk-start" className="input" type="date" min={d.today} value={start} onChange={e => { const s = e.target.value; const en = end < s ? s : end; setStart(s); setEnd(en); load(s, en); }} /></div>
            <div className="field"><label htmlFor="bk-end">To</label><input id="bk-end" className="input" type="date" min={start} value={end} onChange={e => { setEnd(e.target.value); load(start, e.target.value); }} /></div>
            <span className="small mute">{days} day{days === 1 ? '' : 's'}, {fmtDay(start)} to {fmtDay(end)}</span>
          </div>
        </div>
        {d.items.length === 0 && <div className="empty">Nothing is listed yet. Call {d.company} directly.</div>}
        {cats.map(cat => <section key={cat} className="book-cat">
          <h2>{cat}</h2>
          <div className="book-grid">{d.items.filter((i: any) => i.category === cat).map((i: any) => <div key={i.id} className={`sheet book-item ${open === i.id ? 'open' : ''}`}>
            <div className="sheet-b">
              <div className="row" style={{ alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                <h3>{i.name}</h3><span style={{ flex: 1 }} />
                {i.available ? <span className={`pill ${i.available.ok ? 'green' : 'amber'}`}>{i.available.word}</span> : i.in_stock && <span className={`pill ${i.in_stock.ok ? 'green' : 'amber'}`}>{i.in_stock.ok ? 'In stock' : i.in_stock.word}</span>}
              </div>
              {i.description && <p className="small" style={{ margin: '4px 0 8px' }}>{i.description}</p>}
              <div className="small">{i.rent && (prices(i) || 'Rent: price on request')}{i.rent && i.sell && <br />}{i.sell && (i.sale_price != null ? `Buy: ${cad(i.sale_price)} each` : 'Buy: price on request')}</div>
              {i.rent && i.estimate?.total != null && <div className="small mute" style={{ marginTop: 4 }}>For your dates: about {cad(i.estimate.total)} ({i.estimate.note}), before tax</div>}
              {open !== i.id && ((i.available ?? i.in_stock)?.ok !== false
                ? <button className="btn sm" style={{ marginTop: 10 }} onClick={() => setOpen(i.id)}>{i.rent ? 'Ask for this' : 'Ask to buy'}</button>
                : <button className="btn ghost sm" style={{ marginTop: 10 }} onClick={() => setOpen(i.id)}>Ask about other dates</button>)}
              {open === i.id && <RequestForm oil={!!d?.oil} slug={slug} item={i} start={start} end={end} today={d.today} onCancel={() => setOpen('')} onDone={setDone} />}
            </div>
          </div>)}</div>
        </section>)}
        <footer className="book-f tiny mute">Requests go straight to {d.company}. Booking page by {PRODUCT}.</footer>
      </div>
    </div>
  );
}

function RequestForm({ slug, item, start, end, today, onCancel, onDone, oil }: { oil?: boolean; slug: string; item: any; start: string; end: string; today: string; onCancel: () => void; onDone: (x: any) => void }) {
  const [f, setF] = useState<any>({ kind: item.rent ? 'rent' : 'buy', qty: 1, start_date: start, end_date: end, handoff: 'pickup', place: '', contact_name: '', contact_company: '', contact_phone: '', contact_email: '', message: '', website: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const id = (k: string) => `rq-${item.id}-${k}`;
  async function send(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr('');
    try { const r = await api(`/api/book/${encodeURIComponent(slug)}`, { method: 'POST', json: { ...f, rental_item_id: item.id, end_date: f.kind === 'buy' ? f.start_date : f.end_date } }); onDone({ ...r, kind: f.kind }); }
    catch (x: any) { setErr(x.message); setBusy(false); }
  }
  return <form className="stack book-form" onSubmit={send}>
    {item.rent && item.sell && <div className="seg" role="group" aria-label="Rent or buy"><button type="button" className={f.kind === 'rent' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'rent' })}>Rent</button><button type="button" className={f.kind === 'buy' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'buy' })}>Buy</button></div>}
    <div className="two">
      <div className="field"><label htmlFor={id('s')}>{f.kind === 'buy' ? 'Pick up or delivery on' : 'From'}</label><input id={id('s')} className="input" type="date" min={today} value={f.start_date} onChange={set('start_date')} required /></div>
      {f.kind === 'rent' ? <div className="field"><label htmlFor={id('e')}>Back on</label><input id={id('e')} className="input" type="date" min={f.start_date} value={f.end_date} onChange={set('end_date')} required /></div>
        : <div className="field"><label htmlFor={id('q')}>How many</label><input id={id('q')} className="input" type="number" min={1} max={99} value={f.qty} onChange={set('qty')} /></div>}
    </div>
    {f.kind === 'rent' && item.multiple && <div className="field"><label htmlFor={id('q2')}>How many</label><input id={id('q2')} className="input" type="number" min={1} max={99} value={f.qty} onChange={set('qty')} /></div>}
    <div className="two">
      <div className="field"><label htmlFor={id('n')}>Your name</label><input id={id('n')} className="input" autoComplete="name" value={f.contact_name} onChange={set('contact_name')} required /></div>
      <div className="field"><label htmlFor={id('c')}>Company (if any)</label><input id={id('c')} className="input" autoComplete="organization" value={f.contact_company} onChange={set('contact_company')} /></div>
    </div>
    <div className="two">
      <div className="field"><label htmlFor={id('p')}>Phone</label><input id={id('p')} className="input" type="tel" autoComplete="tel" value={f.contact_phone} onChange={set('contact_phone')} /></div>
      <div className="field"><label htmlFor={id('m')}>Email</label><input id={id('m')} className="input" type="email" autoComplete="email" value={f.contact_email} onChange={set('contact_email')} /></div>
    </div>
    <div className="seg" role="group" aria-label="Pickup or delivery"><button type="button" className={f.handoff === 'pickup' ? 'on' : ''} onClick={() => setF({ ...f, handoff: 'pickup' })}>I'll pick it up</button><button type="button" className={f.handoff === 'delivery' ? 'on' : ''} onClick={() => setF({ ...f, handoff: 'delivery' })}>Deliver it</button></div>
    {f.handoff === 'delivery' && <div className="field"><label htmlFor={id('w')}>Deliver to ({'site or address'})</label><input id={id('w')} className="input" value={f.place} onChange={set('place')} required /></div>}
    <div className="field"><label htmlFor={id('x')}>Anything they should know</label><textarea id={id('x')} className="input" rows={2} value={f.message} onChange={set('message')} /></div>
    <div aria-hidden="true" style={{ position: 'absolute', left: -9999, width: 1, height: 1, overflow: 'hidden' }}><label>Website<input tabIndex={-1} autoComplete="off" value={f.website} onChange={set('website')} /></label></div>
    {err && <div className="cf warn" role="alert"><i>!</i>{err}</div>}
    <p className="tiny mute" style={{ margin: 0 }}>This sends a request. {f.kind === 'buy' ? 'They' : "They check that it's free and"} confirm with you before anything is booked or charged.</p>
    <div className="row" style={{ gap: 8 }}><button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Send request'}</button><button type="button" className="btn ghost" onClick={onCancel}>Cancel</button></div>
  </form>;
}
