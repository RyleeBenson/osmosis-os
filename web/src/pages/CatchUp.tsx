// "Catch me up" (Mac app review finding 12f): what one person did, or what the whole company did, over a chosen
// period. Every line is counted from the records and links to where it came from. The AI rundown is optional.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Link, toast, Skeleton, toastErr } from '../ui';
import { PRODUCT } from '../../../worker/src/brand';

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const back = (to: string, n: number) => day(new Date(new Date(to + 'T12:00:00').getTime() - (n - 1) * 86400_000));
const nice = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
const SPANS: [number, string][] = [[1, 'Today'], [7, '7 days'], [14, '14 days'], [30, '30 days']];

export function CatchUp() {
  const q = new URLSearchParams(location.search);
  const [person, setPerson] = useState(q.get('person') ?? ''); const [to, setTo] = useState(q.get('to') ?? ''); const [from, setFrom] = useState(q.get('from') ?? '');
  const [d, setD] = useState<any>(null); const [err, setErr] = useState(''); const [sum, setSum] = useState<{ busy: boolean; lines: string[] } | null>(null);
  useEffect(() => {
    setD(null); setErr(''); setSum(null);
    const p = new URLSearchParams(); if (person) p.set('person', person); if (from) p.set('from', from); if (to) p.set('to', to);
    history.replaceState(null, '', `/catch-up${p.toString() ? `?${p}` : ''}`);
    api(`/api/ops/catchup?${p}`).then(setD).catch(e => setErr(e.message));
  }, [person, from, to]);
  const span = d ? Math.round((Date.parse(d.to) - Date.parse(d.from)) / 86400_000) + 1 : 0;
  const pick = (n: number) => { const end = day(new Date()); setTo(end); setFrom(back(end, n)); };
  async function rundown() { setSum({ busy: true, lines: [] }); try { const r = await api('/api/ops/catchup/rundown', { method: 'POST', json: { person, from: d.from, to: d.to } }); setSum({ busy: false, lines: r.lines }); } catch (e: any) { toastErr(e.message); setSum(null); } }
  const personLink = (to: string) => { const m = to.match(/^\/catch-up\?person=([^&]+)/); return m ? decodeURIComponent(m[1]) : null; };
  return (
    <div className="cu">
      <div className="head">
        <div>
          <div className="eyebrow">Catch me up{d ? ` · ${d.company}` : ''}</div>
          <h1 style={{ marginTop: 6 }}>{d?.who ? d.who.name : d?.wide === false ? 'My work' : 'The whole company'}</h1>
          <p>{d ? `${nice(d.from)}${d.from !== d.to ? ` to ${nice(d.to)}` : ''}. Counted from what is recorded in ${PRODUCT}.` : 'Reading the records…'}</p>
        </div>
        <div className="row noprint" style={{ gap: 6 }}>{d && d.sections.length > 0 && <><button className="btn" onClick={rundown} disabled={!!sum?.busy}>{sum?.busy ? <><span className="spin" /> Summing up</> : 'Have the AI sum it up'}</button><button className="btn ghost" onClick={() => print()}>Print</button></>}</div>
      </div>

      <div className="cu-bar noprint">
        {d?.wide && <label className="cu-f"><span>Who</span><select className="input" value={person} onChange={e => setPerson(e.target.value)} aria-label="Who"><option value="">The whole company</option>{d.people.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        <div className="cu-f"><span>Period</span><div className="row wrap" style={{ gap: 6 }}>{SPANS.map(([n, label]) => <button key={n} className={`fchip ${d && span === n && d.to === day(new Date()) ? 'on' : ''}`} onClick={() => pick(n)}>{label}</button>)}</div></div>
        <label className="cu-f"><span>From</span><input type="date" className="input" value={d?.from ?? from} max={d?.to ?? to} onChange={e => e.target.value && setFrom(e.target.value)} /></label>
        <label className="cu-f"><span>To</span><input type="date" className="input" value={d?.to ?? to} max={day(new Date())} onChange={e => e.target.value && setTo(e.target.value)} /></label>
      </div>

      {err ? <div className="empty">{err}</div> : !d ? <div className="sheet" style={{ padding: 16 }}><Skeleton rows={8} /></div> : <>
        {sum && !sum.busy && <div className="sheet cu-sum"><div className="eyebrow">Rundown by the AI · check it against the list below</div><ul>{sum.lines.map((l, i) => <li key={i}>{l}</li>)}</ul></div>}
        <div className="cu-head">{d.head.map((h: any) => <div key={h.label}><span>{h.label}</span><b>{h.value}</b></div>)}</div>
        {d.sections.length === 0 && <div className="empty">Nothing is recorded for {d.who ? d.who.name : 'the company'} in this period. Try a longer period.</div>}
        {d.sections.map((s: any) => (
          <div key={s.title} className={`sheet cu-sec ${s.title === 'Needs a person' ? 'needs' : ''}`}>
            <div className="sheet-h"><h2>{s.title}</h2><span className="tiny mute">{s.lines.length + (s.more ?? 0)}</span></div>
            <ul className="cu-list">{s.lines.map((l: any, i: number) => { const pl = l.to ? personLink(l.to) : null; return (
              <li key={i} className={l.warn ? 'warn' : ''}>{l.when ? <span className="cu-t">{l.when}</span> : <span className="cu-t" />}<span className="cu-x">{pl ? <button className="linkbtn" onClick={() => { setPerson(pl); scrollTo(0, 0); }}>{l.text}</button> : l.to ? <Link to={l.to}>{l.text}</Link> : l.text}</span></li>); })}
              {s.more ? <li><span className="cu-t" /><span className="cu-x mute">and {s.more} more</span></li> : null}</ul>
          </div>))}
      </>}
    </div>
  );
}
