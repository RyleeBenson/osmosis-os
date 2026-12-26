// What the customer sees: the options to switch between, the price of each, and signing. Used by the link in the email
// (no sign-in) and by the customer portal, so both show and agree to the same thing (2026-12-16).
import { cash } from '../../../worker/src/ops/currency';
import { useEffect, useRef, useState } from 'react';
import { dayLabel, setMoney } from '../ops';
import { NotIn, TaxRow } from '../tax';
import { includingTax, type Tax } from '../../../worker/src/ops/tax';
import { toastErr } from '../ui';
import { SignaturePad } from './Tickets';
import { PRODUCT } from '../../../worker/src/brand';

/** 'PO 4471', never 'PO PO-4471'. */
export const poText = (s: string) => /^(po|afe)\b/i.test(s) ? s : `PO ${s}`;
export const $ = (n: number) => cash(n ?? 0);
export const lengthOf = (o: { days?: number; hours?: number }) => [o.days && o.days > 1 ? `${o.days} days` : '', o.hours ? `${o.hours} h a day` : ''].filter(Boolean).join(', ');
export interface Sign { name: string; po: string; data: string; option: string; seal: string; agree: boolean }
/** The option on screen first: the one signed, or the one suggested. */
const sp = (s: string) => s && ` ${s}`, withIt = (t: Tax) => t.rate ? `with ${t.name}` : t.rate == null ? 'before tax' : '';
export const firstOption = (q: any): string => q.chosen || (q.options.find((o: any) => o.best) ?? q.options[0])?.id || '';
const partOf = (q: any, id: string) => q.options.find((o: any) => o.id === id) ?? q;

/** The choices, one tap each, with the price always in view. Arrow keys move between them like any set of radio buttons. */
export function OptionPick({ q, value, onPick }: { q: any; value: string; onPick?: (id: string) => void }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  if (!q.options.length) return null;
  const move = (e: React.KeyboardEvent, i: number) => { const by = ['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 0; if (!by || !onPick) return; e.preventDefault(); const next = q.options[(i + by + q.options.length) % q.options.length]; onPick(next.id); refs.current[next.id]?.focus(); };
  return (
    <div className="qo" role="radiogroup" aria-label="Options">
      {q.options.map((o: any, i: number) => <button key={o.id} ref={el => { refs.current[o.id] = el; }} type="button" role="radio" aria-checked={o.id === value} tabIndex={o.id === value ? 0 : -1} disabled={!onPick && o.id !== value} className={o.id === value ? 'on' : ''} onClick={() => onPick?.(o.id)} onKeyDown={e => move(e, i)}>
        <span className="qo-top"><b>{o.name}</b>{q.chosen === o.id ? <i>Signed</i> : o.best && !q.chosen && <i>Suggested</i>}</span>
        <span className="qo-price">{$(o.total)}</span><span className="tiny mute">{[withIt(q.tax), lengthOf(o)].filter(Boolean).join(' · ')}</span>
        {o.blurb && <span className="qo-blurb">{o.blurb}</span>}
      </button>)}
    </div>
  );
}
export function Priced({ q, option }: { q: any; option: string }) {
  const p = partOf(q, option);
  return <div className="sign-sum" aria-live="polite">{p.lines.map((l: any, i: number) => <div key={`${option}-${i}`}><span>{l.label}</span><span className="mute">{l.qty} {l.uom} × {$(l.rate)}</span><b>{$(l.amount)}</b></div>)}<TaxRow tax={q.tax} gap amount={$(p.gst)} /><div className="grand"><span>Total</span><span /><b>{$(p.total)}</b></div><NotIn tax={q.tax} /></div>;
}

/** Name, PO, a tick and the button. The typed name is the signature; drawing one is there for whoever wants it. */
export function SignForm({ q, company, option, busy, start = '', onSign, onDecline }: { q: any; company: string; option: string; busy: boolean; start?: string; onSign: (s: Sign) => void; onDecline?: (name: string, reason: string) => void }) {
  const [name, setName] = useState(start), [po, setPo] = useState(''), [data, setData] = useState(''), [draw, setDraw] = useState(false), [agree, setAgree] = useState(false), [no, setNo] = useState(false), [reason, setReason] = useState('');
  // A tick is for what was on screen when it was made. Switching options, or a changed quote, clears it.
  useEffect(() => { setAgree(false); }, [option, q.seal]);
  const p = partOf(q, option), dep = Math.round(p.subtotal * q.deposit_pct) / 100;
  if (no) return <div className="stack" style={{ gap: 12 }}>
    <label className="field"><span className="flabel">Your name</span><input className="input" autoComplete="name" value={name} onChange={e => setName(e.target.value)} /></label>
    <label className="field"><span className="flabel">Anything we should know? (optional)</span><textarea className="input" rows={3} value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. went with another contractor, timing" /></label>
    <div className="row wrap"><button type="button" className="btn ghost" onClick={() => setNo(false)}>Back</button><span className="sp" /><button type="button" className="btn danger" disabled={busy || !name.trim()} onClick={() => onDecline!(name, reason)}>Decline quote</button></div>
  </div>;
  return <form className="stack" style={{ gap: 12 }} onSubmit={e => { e.preventDefault(); if (!name.trim()) return toastErr('Type your name.'); if (!agree) return toastErr('Tick the box to say you accept this quote.'); onSign({ name: name.trim(), po, data: draw ? data : '', option, seal: q.seal, agree }); }}>
    <div className="qo-two"><label className="field"><span className="flabel">Your full name</span><input className="input" autoComplete="name" value={name} onChange={e => setName(e.target.value)} /></label>
      <label className="field"><span className="flabel">PO number (optional)</span><input className="input" value={po} onChange={e => setPo(e.target.value)} /></label></div>
    {draw ? <SignaturePad onChange={setData} /> : <button type="button" className="qo-link" style={{ alignSelf: 'start' }} onClick={() => setDraw(true)}>Draw a signature too</button>}
    {q.deposit_pct > 0 && <p className="small" style={{ margin: 0 }}>{company} asks for a {q.deposit_pct}% deposit, {$(dep)}. They'll send an invoice for it after you sign, and it comes off the final invoice.</p>}
    <label className="qo-agree"><input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} /><span>I accept {p.name ? <>the <b>{p.name}</b> option on </> : ''}this quote for {q.customer}: <b>{$(p.total)}</b>{sp(includingTax(q.tax))}. My typed name is my signature.</span></label>
    <div className="row wrap">{onDecline && <button type="button" className="btn ghost" onClick={() => setNo(true)}>Decline</button>}<span className="sp" /><button className="btn primary" disabled={busy || !name.trim() || !agree}>{busy ? 'Signing…' : `Sign ${p.name ? `${p.name}, ` : ''}${$(p.total)}`}</button></div>
  </form>;
}

const when = (s: string) => new Date(s).toLocaleString('en-CA', { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
/** The customer's copy once it is signed. */
export function Signed({ q, company }: { q: any; company: string }) {
  const o = q.options.find((x: any) => x.id === q.chosen);
  return <div className="sheet qo-signed"><div className="sheet-b stack" style={{ gap: 8 }}>
    <b style={{ fontSize: 16 }}>Signed by {q.accepted_name}</b>
    <div className="small">{o ? <>The {o.name} option, </> : ''}{$(q.total)}{sp(includingTax(q.tax))}. {when(q.accepted_at)}{q.po ? ` · ${poText(q.po)}` : ''}</div>
    {q.signature && <img src={q.signature} alt={`Signature of ${q.accepted_name}`} style={{ maxWidth: 240, maxHeight: 90, background: '#fff', borderRadius: 6 }} />}
    <div className="small">{company} has been told and will be in touch to confirm the day{q.deposit_pct > 0 ? ` and send the ${q.deposit_pct}% deposit invoice` : ''}.</div>
    <div className="row wrap noprint" style={{ gap: 10 }}><button className="btn ghost sm" onClick={() => print()}>Print or save a copy</button><span className="tiny mute">This link stays open as your copy.</span></div>
    {q.record && <div className="tiny mute mono" style={{ overflowWrap: 'anywhere' }}>Record {q.record.slice(0, 16)}</div>}
  </div></div>;
}

/** Tells the company which option is on screen. Only while the page is really in front, and nothing about who is looking. */
function useLook(url: string, on: boolean, option: string) {
  const s = useRef({ visit: '', option: '', at: 0, seconds: {} as Record<string, number> });
  const count = () => { const x = s.current, now = Date.now(); if (x.option && x.at) x.seconds[x.option] = (x.seconds[x.option] ?? 0) + Math.min(20, (now - x.at) / 1000); x.at = document.visibilityState === 'visible' ? now : 0; };
  const send = () => { count(); const x = s.current; fetch(url, { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ visit: x.visit, option: x.option, seconds: x.seconds }) }).catch(() => {}); };
  useEffect(() => {
    if (!on) return;
    s.current.visit ||= crypto.randomUUID();
    count(); s.current.option = option;
    const soon = setTimeout(send, 500);
    const every = setInterval(() => { if (document.visibilityState === 'visible') send(); }, 15_000);
    const seen = () => document.visibilityState === 'visible' ? send() : count();
    document.addEventListener('visibilitychange', seen);
    return () => { clearTimeout(soon); clearInterval(every); document.removeEventListener('visibilitychange', seen); };
  }, [on, option, url]);
}

/** The customer's page from the link (no sign-in). */
export function QuoteAccept({ token }: { token: string }) {
  const base = `/api/quote/${encodeURIComponent(token)}`;
  const [d, setD] = useState<any>(null), [err, setErr] = useState(''), [option, setOption] = useState(''), [busy, setBusy] = useState(false), [no, setNo] = useState(false), [fresh, setFresh] = useState(false);
  const load = () => fetch(base).then(async r => { const j: any = await r.json(); if (!r.ok) throw new Error(j.error); setMoney(j.currency); setD(j); setOption(o => j.quote.options.some((x: any) => x.id === o) && !j.quote.chosen ? o : firstOption(j.quote)); });
  useEffect(() => { load().catch(e => setErr(e.message)); }, []);
  useLook(`${base}/look`, d?.quote.status === 'sent' && !no, option);
  async function answer(body: any) {
    setBusy(true);
    try {
      const r = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), j: any = await r.json();
      if (j.code === 'changed') { await load(); setFresh(true); window.scrollTo({ top: 0 }); return; }
      if (!r.ok) throw new Error(j.error);
      if (body.decision === 'decline') setNo(true); else { setD({ ...d, quote: j.quote }); setOption(j.quote.chosen); window.scrollTo({ top: 0 }); }
    } catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  if (err) return <div className="auth-form" style={{ minHeight: '100%' }}><div className="box stack" style={{ textAlign: 'center' }}><img src="/logo.svg" alt="" style={{ width: 44, height: 44, borderRadius: 10, margin: '0 auto' }} /><h1 style={{ fontSize: 22 }}>{err}</h1><p className="mute">Ask the company that sent it for a new link.</p></div></div>;
  if (!d) return <div className="approve-wrap" aria-busy="true" />;
  const q = d.quote, open = q.status === 'sent' && !no, part = partOf(q, option);
  return (
    <div className={`approve-wrap${q.options.length ? ' wide' : ''}`}>
      <div className="row" style={{ marginBottom: 16 }}><b style={{ fontSize: 16 }}>{d.company}</b><span className="sp" /><span className="tiny mute mono">{q.number}</span></div>
      {fresh && open && <div className="cf warn" style={{ marginBottom: 12 }}><i />{d.company} changed this quote while you had it open. This is the latest version.</div>}
      {no && <div className="cf ok" style={{ marginBottom: 12 }}><i />Thanks for letting {d.company} know.</div>}
      {q.status === 'accepted' && <Signed q={q} company={d.company} />}
      <div className="sheet">
        <div className="sheet-b">
          <h1 style={{ fontSize: 24, margin: 0, overflowWrap: 'anywhere' }}>{q.title}</h1>
          <div className="small mute" style={{ marginTop: 4 }}>For {q.customer}{q.site ? ` · ${q.site}${q.lsd ? ` (${q.lsd})` : ''}` : ''}{q.est_date ? ` · starting ${dayLabel(q.est_date, { weekday: 'long', month: 'long', day: 'numeric' })}` : ''}{!q.options.length && lengthOf(q) ? ` · ${lengthOf(q)}` : ''}</div>
          <div className="small" style={{ marginTop: 4 }}>{open ? `Valid until ${dayLabel(q.valid_until, { month: 'long', day: 'numeric' })}` : q.status === 'accepted' ? '' : no ? 'Declined' : `This quote is ${q.status_label.toLowerCase()}.`}</div>
          {q.scope && <p style={{ whiteSpace: 'pre-wrap', margin: '12px 0 0' }}>{q.scope}</p>}
        </div>
        <div className="sheet-b stack" style={{ gap: 14, paddingTop: 0 }}>
          {q.options.length > 0 && <OptionPick q={q} value={option} onPick={open ? setOption : undefined} />}
          {part.name && <h2 style={{ margin: 0, fontSize: 15 }}>What's in {part.name}</h2>}
          <Priced q={q} option={option} />
        </div>
      </div>
      {open && <div className="sheet" style={{ marginTop: 14 }}><div className="sheet-h"><h2>Sign</h2></div><div className="sheet-b"><SignForm q={q} company={d.company} option={option} busy={busy} onSign={s => answer({ decision: 'accept', ...s })} onDecline={(name, reason) => answer({ decision: 'decline', name, reason })} /></div></div>}
      <p className="tiny mute" style={{ textAlign: 'center', marginTop: 18 }}>{open && `${d.company} can see when this page is open and which option you are looking at. `}Sent with {PRODUCT}</p>
    </div>
  );
}
