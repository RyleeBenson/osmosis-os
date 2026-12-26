// Settings, Company: the currency a company works in (worker/src/ops/currency.ts, companycurrency.ts). It can change only while
// nothing has gone out to anyone in it, and the server says what holds it. Nothing is ever converted.
import { useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { Skeleton, toast, toastErr } from './ui';
import { can, useMeta } from './ops';
import { cash, CODES, currencyName, plainName } from '../../worker/src/ops/currency';

export function CurrencyCard() {
  const { meta, reload } = useMeta(), admin = !!meta && can(meta, 'admin');
  const [d, setD] = useState<{ code: string; country: string; usual: string; held: string } | null>(null), [pick, setPick] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  // Read again when the time zone moves the company to another country, which can change it.
  useEffect(() => { if (admin) api('/api/ops/currency').then(x => { setD(x); setPick(x.code); setErr(''); }).catch(e => setErr(e.message)); }, [admin, meta?.company.id, meta?.company.timezone, meta?.currency]);
  const all = useMemo(() => CODES.map(c => ({ c, name: currencyName(c) })).sort((a, b) => a.name.localeCompare(b.name)), []);
  if (!admin) return null;
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { await api('/api/ops/settings', { method: 'PATCH', json: { currency: pick } }); toast(`Saved. Your quotes, work orders and invoices are in ${plainName(pick)}.`); reload(); }
    catch (x: any) { toastErr(x.message); api('/api/ops/currency').then(y => { setD(y); setPick(y.code); }).catch(() => 0); } finally { setBusy(false); }
  }
  return <div className="sheet" id="currency" style={{ scrollMarginTop: 64 }}><div className="sheet-h"><h2>Currency</h2><span className="tiny mute">for your prices, quotes and invoices</span></div><div className="sheet-b stack small" style={{ gap: 12 }}>
    {err ? <p className="mute" style={{ margin: 0 }}>{err}</p> : !d ? <Skeleton rows={2} /> : d.held ? <>
      <p style={{ margin: 0 }}>You work in <b>{plainName(d.code)}</b>, written {cash(1250, d.code)}.</p><p className="tiny mute" style={{ margin: 0 }}>{d.held}</p></>
      : <form className="stack" style={{ gap: 12, maxWidth: 620 }} onSubmit={save}>
        <label className="field"><span>Your company works in</span><select className="select" value={pick} onChange={e => setPick(e.target.value)}>
          <optgroup label={`Usual in ${d.country}`}><option value={d.usual}>{currencyName(d.usual)} ({d.usual})</option></optgroup>
          <optgroup label="All currencies">{all.filter(x => x.c !== d.usual).map(x => <option key={x.c} value={x.c}>{x.name} ({x.c})</option>)}</optgroup></select></label>
        {pick !== d.code && <p style={{ margin: 0 }}>Prices you already typed keep their numbers: {cash(1250, d.code)} becomes {cash(1250, pick)}. Nothing is converted, so check them after.</p>}
        <div className="row wrap" style={{ gap: 10 }}><button className="btn sm" disabled={busy || pick === d.code}>{busy ? 'Saving…' : 'Save'}</button><span className="tiny mute">You can change this until your first quote, work order or invoice goes out.</span></div>
      </form>}</div></div>;
}
