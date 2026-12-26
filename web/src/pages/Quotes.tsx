// Quotes: list, editor (one price or options, lines from the price book), send, what happens when it is signed; portal list.
// The customer's own page is QuoteSign.tsx.
import { cash0, roundTo } from '../../../worker/src/ops/currency';
import { EditedMark } from '../history';
import { placeTo } from '../place';
import { RecordFiles } from '../attach';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Link, useRoute, toast, Skeleton, NameLink, toastErr } from '../ui';
import { useMeta, can, dayLabel, typeLabel, startType, tw } from '../ops';
import { NotIn, TaxAsk, TaxMoved, TaxRow } from '../tax';
import { taxOn, type Tax } from '../../../worker/src/ops/tax';
import { poText, $, OptionPick, Priced, SignForm, firstOption, lengthOf, type Sign } from './QuoteSign';

const $0 = (n: number) => cash0(n ?? 0);
const TONE: Record<string, string> = { draft: '', sent: 'amber', accepted: 'green', declined: 'red', void: '', expired: '' };

export default function Quotes() {
  const { meta } = useMeta(); const { go } = useRoute();
  const [d, setD] = useState<any>(null), [f, setF] = useState('open'), [adding, setAdding] = useState(false);
  useEffect(() => { api('/api/ops/quotes').then(setD).catch(e => toastErr(e.message)); }, []);
  if (!meta) return null;
  const list = (d?.quotes ?? []).filter((q: any) => f === 'all' || (f === 'open' ? ['draft', 'sent'].includes(q.status) || (q.status === 'accepted' && !q.job_id) : q.status === f));
  return (
    <>
      <div className="head"><div><div className="eyebrow">{meta.company.name}</div><h1 style={{ marginTop: 6 }}>Quotes</h1><p>Built from the price book. Give one price or a few options. The customer compares and signs from a link, and you see when they open it.</p></div><button className="btn" onClick={() => setAdding(!adding)}>New quote</button></div>
      <TaxAsk />
      {adding && <NewQuote onDone={id => go(`/quotes/${id}`)} />}
      {d && <div className="grid g3 home-kpis">
        <div className="sheet stat"><div className="eyebrow">Waiting on customers</div><div className="v">{$0(d.totals.waiting)}</div><div className="d">{tw('incl. GST')}</div></div>
        <div className="sheet stat"><div className="eyebrow">Accepted, not booked</div><div className="v" style={{ color: d.totals.accepted_not_booked ? 'var(--amber)' : undefined }}>{$0(d.totals.accepted_not_booked)}</div><div className="d">make the job</div></div>
        <div className="sheet stat"><div className="eyebrow">Won · 90 days</div><div className="v">{$0(d.totals.won_90)}</div><div className="d">accepted quotes</div></div>
      </div>}
      <div className="filters" style={{ marginTop: 14 }}><div className="seg">{[['open', 'Open'], ['accepted', 'Accepted'], ['declined', 'Declined'], ['all', 'All']].map(([k, l]) => <button key={k} className={f === k ? 'on' : ''} onClick={() => setF(k)}>{l}</button>)}</div></div>
      <div className="sheet scroll-x">{!d ? <Skeleton rows={6} /> : !list.length ? <div className="empty">No quotes here.</div> : <table className="log cards"><thead><tr><th>Quote</th><th>Customer</th><th>Valid until</th><th>Status</th><th className="n">Total</th></tr></thead>
        <tbody>{list.map((q: any) => <tr key={q.id} className="click" onClick={() => go(`/quotes/${q.id}`)}><td><b className="mono">{q.number}</b><div className="tiny mute">{q.title}</div></td><td className="small">{q.customer_id ? <NameLink to={`/customers/${q.customer_id}`}>{q.customer}</NameLink> : q.customer}</td><td className="small">{q.valid_until}</td><td><span className={`pill ${TONE[q.status]}`}>{q.status === 'accepted' && !q.job_id ? 'Accepted · make the job' : q.status_label}</span>{q.job_number && <div className="tiny mute">{q.job_number}</div>}{q.status === 'sent' && (q.on_screen_now ? <div className="tiny" style={{ color: 'var(--green)' }}>On their screen now{q.looking_at ? `: ${q.looking_at}` : ''}</div> : <div className="tiny mute">{q.opened_times ? `Opened ${ago(q.last_opened)}` : 'Not opened yet'}</div>)}</td><td className="n"><b>{$(q.total)}</b>{q.options > 0 && <div className="tiny mute">{q.signed_option || `${q.options} options`}</div>}</td></tr>)}</tbody></table>}</div>
    </>
  );
}

export function NewQuote({ customerId, opportunityId, onDone }: { customerId?: string; opportunityId?: string; onDone: (id: string) => void }) {
  const { meta } = useMeta();
  const [custs, setCusts] = useState<any[]>([]), [opps, setOpps] = useState<any[]>([]);
  const [who, setWho] = useState(customerId ? `c:${customerId}` : opportunityId ? `o:${opportunityId}` : ''), [title, setTitle] = useState(''), [type, setType] = useState(startType(meta?.types ?? [])), [qty, setQty] = useState(1), [hours, setHours] = useState(10), [busy, setBusy] = useState(false);
  useEffect(() => { if (!customerId && !opportunityId) { api('/api/ops/customers').then(r => setCusts(r.customers)).catch(() => {}); api('/api/ops/crm').then(r => setOpps(r.opportunities.filter((o: any) => !o.customer_id && !['won', 'lost'].includes(o.stage)))).catch(() => {}); } }, []);
  async function save() { setBusy(true); try { const r = await api('/api/ops/quotes', { method: 'POST', json: { customer_id: who.startsWith('c:') ? who.slice(2) : undefined, opportunity_id: who.startsWith('o:') ? who.slice(2) : undefined, title, needs: type ? [{ type, qty }] : [], hours } }); onDone(r.id); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); } }
  return (
    <div className="sheet" style={{ marginBottom: 14 }}><div className="sheet-b row wrap" style={{ gap: 8 }}>
      {!customerId && !opportunityId && <select className="input" style={{ flex: '1 1 200px' }} value={who} onChange={e => setWho(e.target.value)}><option value="">Customer or prospect…</option><optgroup label="Customers">{custs.map(c => <option key={c.id} value={`c:${c.id}`}>{c.name}</option>)}</optgroup>{opps.length > 0 && <optgroup label="Prospects">{opps.map(o => <option key={o.id} value={`o:${o.id}`}>{o.name}</option>)}</optgroup>}</select>}
      <input className="input" style={{ flex: '2 1 220px' }} placeholder="What's the work? e.g. Spring cleanup, 3 sites" value={title} onChange={e => setTitle(e.target.value)} />
      <select className="input" style={{ flex: '0 1 150px' }} value={type} onChange={e => setType(e.target.value)}>{(meta?.types ?? []).filter((t: any) => t.powered).map((t: any) => <option key={t.code} value={t.code}>{t.label}</option>)}</select>
      <input className="input mono" style={{ width: 64 }} type="number" min={1} value={qty} onChange={e => setQty(Number(e.target.value))} aria-label="How many" />
      <input className="input mono" style={{ width: 72 }} type="number" min={1} value={hours} onChange={e => setHours(Number(e.target.value))} aria-label="Hours" />
      <button className="btn primary" onClick={save} disabled={busy || !who || !title}>{busy ? 'Starting…' : 'Start quote'}</button>
      {type && <div className="tiny mute" style={{ width: '100%' }}>This starts the first line at your price for it. Add everything else next.</div>}
    </div></div>
  );
}

const ago = (s: string) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(s)) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : dayLabel(s.slice(0, 10), { month: 'short', day: 'numeric' }); };
const spell = (n: number) => n < 60 ? `${n} s` : `${Math.round(n / 60)} min`;
const sumOf = (lines: any[]) => roundTo(lines.reduce((n, l) => n + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0));
const withTax = (n: number, t: Tax) => roundTo(n + taxOn(n, t));

/** Opened by the customer, and what is on their screen right now. */
function Looks({ id, first, onChange }: { id: string; first: any; onChange: () => void }) {
  const [l, setL] = useState(first);
  useEffect(() => { setL(first); }, [first]);
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === 'visible') api(`/api/ops/quotes/${id}/looks`).then((r: any) => { setL(r); if (r.status !== 'sent') onChange(); }).catch(() => {}); }, 8000); return () => clearInterval(t); }, [id]);
  const most = Math.max(1, ...l.seconds.map((s: any) => s.seconds));
  return <div className="sheet"><div className="sheet-h"><h2>The customer</h2>{l.on_now && <span className="pill green">On screen now</span>}</div><div className="sheet-b stack" style={{ gap: 8 }} aria-live="polite">
    {!l.times ? <span className="small mute">Not opened yet. You get an alert the first time it is.</span> : <>
      <span className="small">{l.on_now && l.option ? <>Looking at <b>{l.option}</b> right now.</> : <>Last opened {ago(l.last_at)}{l.option ? <>, on <b>{l.option}</b></> : ''}.</>} Opened {l.times === 1 ? 'once' : `${l.times} times`}.</span>
      {l.seconds.map((s: any) => <div key={s.id} className="qo-time"><span className="small">{s.name}</span><span className="qo-bar"><i style={{ width: `${s.seconds / most * 100}%` }} /></span><span className="tiny mute">{s.seconds ? spell(s.seconds) : 'not yet'}</span></div>)}
    </>}
  </div></div>;
}

/** What Ops does when the customer signs. Each part takes the same permission as doing it by hand. */
function WhenSigned({ q, admin, onSave: save }: { q: any; admin: boolean; onSave: (v: any) => void }) {
  // The tick shows at once, and a second tick builds on the first; what the server kept replaces it when it answers.
  const [v, setV] = useState<any>(q.on_sign), onSave = (x: any) => { if (x) setV(x); save(x); };
  const { may, usual } = q.signs, [pct, setPct] = useState(v.deposit_pct || 25);
  useEffect(() => { setV(q.on_sign); }, [q]);
  useEffect(() => { if (v.deposit_pct) setPct(v.deposit_pct); }, [v.deposit_pct]);
  const can1 = (k: string) => may[k] || !!v[k] || !!usual[k], same = v.job === usual.job && v.hold === usual.hold && v.deposit_pct === usual.deposit_pct;
  const row = (k: string, on: boolean, label: string, why: string, set: (c: boolean) => void, extra?: any) => <div className="qo-agree"><input id={`on-${k}`} type="checkbox" checked={on} disabled={!can1(k) || k === 'deposit_pct' && !!q.no_deposit && !on} onChange={e => set(e.target.checked)} /><span><label htmlFor={`on-${k}`}><b>{label}</b></label>{extra}<span className="tiny mute" style={{ display: 'block' }}>{can1(k) ? why : "Your role can't turn this on."}</span></span></div>;
  return <div className="sheet"><div className="sheet-h"><h2>When it's signed</h2></div><div className="sheet-b stack" style={{ gap: 10 }}>
    {row('job', v.job, 'Make the job', 'Rates on the quote become this customer’s rates.', c => onSave({ ...v, job: c, hold: c && v.hold }))}
    {row('hold', v.hold, 'Hold free units', q.est_date ? 'Held for the quoted days, no staff. The office confirms.' : 'Needs a start day on the quote.', c => onSave({ ...v, hold: c, job: v.job || c }))}
    {row('deposit_pct', !!v.deposit_pct, 'Draft a deposit invoice', q.no_deposit || 'A draft you read and send. It comes off the final invoice.', c => onSave({ ...v, deposit_pct: c ? pct : 0 }), <> <input className="input sm mono" style={{ width: 58, display: 'inline-block' }} type="number" min={1} max={100} value={pct} aria-label="Deposit percent" disabled={!can1('deposit_pct')} onChange={e => setPct(Number(e.target.value))} onBlur={() => { const n = Math.min(100, Math.max(1, Math.round(pct) || 25)); setPct(n); if (v.deposit_pct && n !== v.deposit_pct) onSave({ ...v, deposit_pct: n }); }} /> %</>)}
    {admin && !same && <button className="qo-link" style={{ alignSelf: 'start' }} onClick={async () => { try { await api('/api/ops/settings', { method: 'PATCH', json: { quoteSign: v } }); toast('New quotes start with these.'); onSave(null); } catch (e: any) { toastErr(e.message); } }}>Start every new quote this way</button>}
  </div></div>;
}

/** After the yes: what was done, what couldn't be, and the button for whatever is left. */
function AfterSigned({ q, meta, busy, act }: { q: any; meta: any; busy: string; act: (k: string, b?: any) => void }) {
  const [pct, setPct] = useState(q.on_sign.deposit_pct || 25), steps: any[] = q.after_sign, held = steps.find(s => s.step === 'hold')?.ok;
  const o = q.options.find((x: any) => x.id === q.chosen), by = q.signed?.by;
  return <div className="sheet"><div className="sheet-h"><h2>Signed{o ? `: ${o.name}` : ''}</h2></div><div className="sheet-b stack" style={{ gap: 10 }}>
    <div className="small">{q.accepted_name}, {new Date(q.accepted_at).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}, {q.accepted_via === 'office' ? 'recorded by your office' : q.accepted_via === 'portal' ? 'in the customer portal' : 'from the link'}{q.po ? `. ${poText(q.po)}` : ''}</div>
    {q.signature && <img src={q.signature} alt={`Signature of ${q.accepted_name}`} style={{ maxWidth: 220, maxHeight: 80, background: '#fff', borderRadius: 6 }} />}
    {steps.map(s => <div key={s.step} className={`cf ${s.ok ? 'ok' : 'warn'}`}><i /><span>{s.text} {s.url && <Link to={s.url}>{s.step === 'deposit' ? 'Open the invoice' : 'Open the job'}</Link>}</span></div>)}
    {!q.job_id && can(meta, 'jobs.write') && <button className="btn primary" onClick={() => act('job')} disabled={!!busy}>{busy === 'job' ? 'Making…' : 'Make the job'}</button>}
    {q.job_id && !held && q.est_date && can(meta, 'book') && <button className="btn ghost" onClick={() => act('hold')} disabled={!!busy}>{busy === 'hold' ? 'Holding…' : 'Hold free units'}</button>}
    {!q.deposit && !q.no_deposit && q.customer_id && can(meta, 'billing') && <div className="row wrap" style={{ gap: 6 }}><button className="btn ghost" onClick={() => act('deposit', { pct })} disabled={!!busy}>{busy === 'deposit' ? 'Drafting…' : 'Draft a deposit invoice'}</button><input className="input sm mono" style={{ width: 62 }} type="number" min={1} max={100} value={pct} onChange={e => setPct(Number(e.target.value))} aria-label="Deposit percent" /><span className="small">%</span></div>}
    {by && <div className="tiny mute mono" style={{ overflowWrap: 'anywhere' }}>Record {q.signed.hash}</div>}
  </div></div>;
}

const blank = (q: any) => ({ id: '', name: '', blurb: '', best: true, hours: q.hours, days: q.days, needs: q.needs, lines: q.lines });
export function QuotePage({ id }: { id: string }) {
  const { meta } = useMeta(); const { go } = useRoute();
  const [q, setQ] = useState<any>(null), [opts, setOpts] = useState<any[]>([]), [at, setAt] = useState(0), [dirty, setDirty] = useState(false), [busy, setBusy] = useState(''), [to, setTo] = useState(''), [yes, setYes] = useState<any>(null);
  const was = useRef(''), line = useRef<Promise<any>>(Promise.resolve()), unsaved = useRef(false);
  const take = (r: any, all = true) => { was.current = r.updated_at; setQ(r); if (!all) return; const o = r.options.length ? r.options : [blank(r)]; setOpts(o); setAt(i => r.chosen && q && !q.chosen ? Math.max(0, o.findIndex((x: any) => x.id === r.chosen)) : Math.min(i, o.length - 1)); unsaved.current = false; setDirty(false); };
  const load = (first = false) => api(`/api/ops/quotes/${id}`).then((r: any) => { take(r, !unsaved.current); if (first) { setTo(r.sent_to || r.contact_email || ''); setAt(Math.max(0, r.options.findIndex((o: any) => r.chosen ? o.id === r.chosen : o.best))); } }).catch(e => toastErr(e.message));
  useEffect(() => { unsaved.current = false; load(true); }, [id]);
  if (!q || !meta) return <Skeleton rows={8} />;
  const edit = ['draft', 'sent'].includes(q.status), cur = opts[at] ?? opts[0], multi = opts.length > 1, sub = sumOf(cur.lines);
  const put = (next: any[]) => { setOpts(next); unsaved.current = true; setDirty(true); };
  const set = (v: any) => put(opts.map((o, i) => i === at ? { ...o, ...v } : o));
  const setLine = (i: number, k: string, v: any) => set({ lines: cur.lines.map((l: any, j: number) => j === i ? { ...l, [k]: v } : l) });
  const cost = q.costs?.find((c: any) => c.id === (multi ? cur.id : '')) ?? null;
  // Saves go one after another, each built on the one before it, so leaving a field and pressing a button don't fight.
  const write = (b: any) => (line.current = line.current.catch(() => {}).then(async () => { const r: any = await api(`/api/ops/quotes/${id}`, { method: 'PATCH', json: { ...b, was: was.current } }); was.current = r.updated_at; }));
  async function patch(b: any) { try { await write(b); } catch (e: any) { toastErr(e.message); } load(); }
  const saveWork = async () => { await write(multi ? { options: opts } : { options: [], lines: cur.lines, needs: cur.needs, hours: cur.hours, days: cur.days }); unsaved.current = false; };
  async function act(kind: string, body?: any) {
    setBusy(kind);
    try {
      if (unsaved.current && edit) await saveWork(); else await line.current.catch(() => {});
      if (kind === 'send' || kind === 'link') { const r: any = await api(`/api/ops/quotes/${id}/send`, { method: 'POST', json: kind === 'link' ? { link_only: true } : { to } }); if (kind === 'link') await navigator.clipboard?.writeText(r.link).catch(() => {}); toast(r.emailed ? `Sent to ${r.to}` : 'The customer’s link is open. Copy it to share.'); }
      if (kind === 'job') { const r: any = await api(`/api/ops/quotes/${id}/job`, { method: 'POST' }); toast(r.rates?.length ? `Job ${r.number} made; customer rates set from the quote` : `Job ${r.number} made`); }
      if (kind === 'hold') { const r: any = await api(`/api/ops/quotes/${id}/hold`, { method: 'POST' }); (r.ok ? toast : toastErr)(r.text); }
      if (kind === 'deposit') { const r: any = await api(`/api/ops/quotes/${id}/deposit`, { method: 'POST', json: body }); toast(`Draft ${r.number} made. Read it, then send it.`); }
      if (kind === 'status') { await api(`/api/ops/quotes/${id}/status`, { method: 'POST', json: body }); setYes(null); }
      if (kind === 'tax') { await write({ tax: 'current' }); toast('Saved'); }
      if (kind === 'save') toast('Saved');
      await load();
    } catch (e: any) { toastErr(e.message); } finally { setBusy(''); }
  }
  const offer = () => { const one = { ...cur, id: '' }; put(['Good', 'Better', 'Best'].map((name, i) => ({ ...one, name, best: i === 1, lines: one.lines.map((l: any) => ({ ...l })), needs: one.needs.map((n: any) => ({ ...n })) }))); setAt(0); };
  const total = withTax(sub, q.tax), best = opts.find(o => o.best) ?? opts[0];
  return (
    <>
      <div className="ent-head">
        <div style={{ flex: 1, minWidth: 260 }}>
          <div className="crumb"><Link to="/quotes">Quotes</Link></div>
          <div className="row wrap"><h1 className="mono">{q.number}</h1><EditedMark tbl="quotes" id={q.id} bump={q.updated_at} current={q} onRestore={() => { unsaved.current = false; load(); }} /><span className={`pill ${TONE[q.status]}`}>{q.status_label}</span></div>
          <div className="mute small" style={{ marginTop: 4 }}>{q.customer_id ? <Link to={`/customers/${q.customer_id}`}>{q.customer}</Link> : <>{q.opportunity} (prospect)</>}{q.sent_at ? ` · sent ${dayLabel(q.sent_at.slice(0, 10), { month: 'short', day: 'numeric' })}${q.sent_to ? ` to ${q.sent_to}` : ' by link'}` : ''}{q.decline_reason ? ` · declined: ${q.decline_reason}` : ''}</div>
        </div>
        <div className="row wrap">
          {q.job_id && <Link to={`/jobs/${q.job_id}`} className="btn ghost">Job {q.job_number}</Link>}
          {q.deposit && can(meta, 'billing') && <Link to={`/invoices/${q.deposit.id}`} className="btn ghost">Deposit {q.deposit.number}</Link>}
          {q.status === 'sent' && <><button className="btn ghost sm" onClick={() => setYes({ name: '', option: best.id })}>Accepted by phone</button><button className="btn ghost sm" onClick={() => setYes({ no: true, reason: '' })}>Declined</button></>}
          {['draft', 'sent', 'expired'].includes(q.status) && <button className="btn ghost sm" onClick={() => confirm('Void this quote?') && act('status', { status: 'void' })}>Void</button>}
          {q.status === 'draft' && !q.job_id && can(meta, 'admin') && <button className="btn ghost sm" onClick={async () => { if (!confirm(`Remove ${q.number}? This is for a record added by mistake. One with history stays, and you will be told why.`)) return; try { await api(`/api/ops/quotes/${q.id}`, { method: 'DELETE' }); toast(`${q.number} removed.`); go('/quotes'); } catch (e: any) { toastErr(e.message); } }}>Remove</button>}
        </div>
      </div>
      {edit && <TaxAsk onSaved={load} />}
      {yes && <form className="sheet" style={{ marginBottom: 14 }} onSubmit={e => { e.preventDefault(); act('status', yes.no ? { status: 'declined', reason: yes.reason } : { status: 'accepted', name: yes.name, option: yes.option }); }}><div className="sheet-b row wrap" style={{ gap: 8 }}>
        {yes.no ? <input className="input" autoFocus style={{ flex: '1 1 240px' }} placeholder="Why did they decline?" aria-label="Why did they decline?" value={yes.reason} onChange={e => setYes({ ...yes, reason: e.target.value })} />
          : <><input className="input" autoFocus style={{ flex: '1 1 200px' }} placeholder="Who accepted it?" aria-label="Who accepted it?" value={yes.name} onChange={e => setYes({ ...yes, name: e.target.value })} />{multi && <select className="input" style={{ flex: '0 1 200px' }} aria-label="Which option" value={yes.option} onChange={e => setYes({ ...yes, option: e.target.value })}>{opts.map(o => <option key={o.id} value={o.id}>{o.name} · {$(withTax(sumOf(o.lines), q.tax))}</option>)}</select>}</>}
        <button className="btn primary" disabled={!!busy || dirty || !(yes.no ? yes.reason : yes.name).trim()}>{yes.no ? 'Record the no' : 'Record the yes'}</button><button type="button" className="btn ghost" onClick={() => setYes(null)}>Cancel</button>
        {dirty && <span className="tiny mute" style={{ width: '100%' }}>Save or undo your changes first, so it records what the customer saw.</span>}
      </div></form>}
      <div className="ent-grid">
        <div className="stack" style={{ gap: 14, minWidth: 0 }}>
          <div className="sheet">
            <div className="sheet-h"><h2>Work</h2></div>
            <div className="sheet-b stack" style={{ gap: 8 }}>
              <input key={`t${q.title}`} className="input" aria-label="Title" defaultValue={q.title} disabled={!edit} onBlur={e => e.target.value !== q.title && patch({ title: e.target.value })} />
              <textarea key={`s${q.scope}`} className="input" rows={3} aria-label="Scope" placeholder="Scope the customer will see" defaultValue={q.scope} disabled={!edit} onBlur={e => e.target.value !== q.scope && patch({ scope: e.target.value })} />
              <div className="row wrap" style={{ gap: 8 }}>
                <label className="field" style={{ margin: 0 }}><span className="tiny mute">Start</span><input className="input sm mono" type="date" defaultValue={q.est_date} disabled={!edit} onBlur={e => e.target.value !== q.est_date && patch({ est_date: e.target.value })} /></label>
                <label className="field" style={{ margin: 0 }}><span className="tiny mute">Valid until</span><input className="input sm mono" type="date" defaultValue={q.valid_until} disabled={!edit} onBlur={e => e.target.value !== q.valid_until && patch({ valid_until: e.target.value })} /></label>
                {q.sites.length > 0 && <label className="field" style={{ margin: 0 }}><span className="tiny mute">Site</span><select className="input sm" value={q.site_id ?? ''} disabled={!edit} onChange={e => patch({ site_id: e.target.value })}><option value="">None</option>{q.sites.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
                {q.site_id && <Link className="small" to={placeTo('site', q.site_id)}>On the map</Link>}
              </div>
            </div>
          </div>
          <div className="sheet">
            <div className="sheet-h" style={{ flexWrap: 'wrap' }}><h2>{multi ? 'Options' : 'Price'}</h2>{multi ? <div className="seg" role="tablist" aria-label="Options">{opts.map((o, i) => <button key={i} role="tab" aria-selected={i === at} className={i === at ? 'on' : ''} onClick={() => setAt(i)}>{o.name || `Option ${i + 1}`}{o.id && o.id === q.chosen ? ' (signed)' : ''}<span className="cnt">{$0(withTax(sumOf(o.lines), q.tax))}</span></button>)}</div> : edit && <button className="btn ghost sm" onClick={offer}>Offer options</button>}</div>
            <div className="sheet-b stack" style={{ gap: 10 }}>
              {multi && <>
                <div className="row wrap" style={{ gap: 8 }}><input className="input sm" style={{ flex: '0 1 170px' }} aria-label="Option name" value={cur.name} maxLength={300} disabled={!edit} onChange={e => set({ name: e.target.value })} /><input className="input sm" style={{ flex: '1 1 240px' }} aria-label="What the customer gets" placeholder="One line on what they get" value={cur.blurb} maxLength={1000} disabled={!edit} onChange={e => set({ blurb: e.target.value })} /></div>
                {edit && <div className="row wrap" style={{ gap: 12 }}><label className="row small" style={{ gap: 6 }}><input type="radio" name="best" checked={!!cur.best} onChange={() => put(opts.map((o, i) => ({ ...o, best: i === at })))} />Suggest this one</label><span className="sp" />
                  {opts.length < 4 && <button className="qo-link" onClick={() => { put([...opts, { ...cur, id: '', name: `Option ${opts.length + 1}`, best: false, lines: cur.lines.map((l: any) => ({ ...l })) }]); setAt(opts.length); }}>Add an option</button>}
                  <button className="qo-link" onClick={() => { const left = opts.filter((_, i) => i !== at); if (!left.some(o => o.best)) left[0] = { ...left[0], best: true }; put(left); setAt(0); }}>{opts.length === 2 ? `Drop ${cur.name || 'this'}, back to one price` : `Remove ${cur.name || 'this'}`}</button></div>}
              </>}
              <div className="row wrap" style={{ gap: 8, alignItems: 'end' }}>
                {cur.needs.map((n: any, i: number) => <span key={i} className="row" style={{ gap: 4 }}><input className="input sm mono" style={{ width: 54 }} type="number" min={1} aria-label="How many" value={n.qty} disabled={!edit} onChange={e => set({ needs: cur.needs.map((x: any, j: number) => j === i ? { ...x, qty: Math.max(1, Number(e.target.value)) } : x) })} /><span className="small">{typeLabel(meta.types, n.type)}</span>{edit && <button className="x" aria-label={`Remove ${typeLabel(meta.types, n.type)}`} onClick={() => set({ needs: cur.needs.filter((_: any, j: number) => j !== i) })}>×</button>}</span>)}
                {edit && <select className="input sm" aria-label="Add a unit" value="" onChange={e => e.target.value && set({ needs: [...cur.needs, { type: e.target.value, qty: 1 }] })}><option value="">Add a unit…</option>{(meta.types as any[]).filter(t => !cur.needs.some((n: any) => n.type === t.code)).map(t => <option key={t.code} value={t.code}>{t.label}</option>)}</select>}
                <label className="field" style={{ margin: 0 }}><span className="tiny mute">Hours a day</span><input className="input sm mono" style={{ width: 70 }} type="number" min={1} max={24} value={cur.hours} disabled={!edit} onChange={e => set({ hours: Number(e.target.value) })} /></label>
                <label className="field" style={{ margin: 0 }}><span className="tiny mute">Days</span><input className="input sm mono" style={{ width: 64 }} type="number" min={1} max={60} value={cur.days} disabled={!edit} onChange={e => set({ days: Number(e.target.value) })} /></label>
              </div>
            </div>
            <div className="scroll-x"><table className="log dense qo-lines"><thead><tr><th>Item</th><th className="n">Qty</th><th>Unit</th><th className="n">Rate</th><th className="n">Amount</th><th /></tr></thead>
              <tbody>{cur.lines.map((l: any, i: number) => <tr key={i}>
                <td><input className="input sm" aria-label="Item" value={l.label} disabled={!edit} onChange={e => setLine(i, 'label', e.target.value)} />{l.book_rate != null && Math.abs(l.book_rate - l.rate) > 0.005 && <div className="tiny" style={{ color: 'var(--amber)' }}>price book {$(l.book_rate)}</div>}{!l.code && <div className="tiny mute">not in the price book</div>}</td>
                <td className="n"><input className="input sm mono" aria-label="Quantity" style={{ width: 80, textAlign: 'right' }} type="number" value={l.qty} disabled={!edit} onChange={e => setLine(i, 'qty', e.target.value)} /></td>
                <td className="small">{l.uom}</td>
                <td className="n"><input className="input sm mono" aria-label="Rate" style={{ width: 90, textAlign: 'right' }} type="number" step="0.01" value={l.rate} disabled={!edit} onChange={e => setLine(i, 'rate', e.target.value)} /></td>
                <td className="n mono">{$((Number(l.qty) || 0) * (Number(l.rate) || 0))}</td>
                <td>{edit && <button className="x" aria-label={`Remove ${l.label}`} onClick={() => set({ lines: cur.lines.filter((_: any, j: number) => j !== i) })}>×</button>}</td></tr>)}</tbody></table></div>
            {edit && <div className="sheet-b row wrap" style={{ gap: 6, borderTop: '1px solid var(--rule-2)' }}>
              <select className="input sm" style={{ maxWidth: '100%' }} aria-label="Add from the price book" value="" onChange={e => { const p = q.book.find((x: any) => x.id === e.target.value); if (p) set({ lines: [...cur.lines, { price_item_id: p.id, code: p.code, label: p.label, kind: p.kind, uom: p.uom, qty: 1, rate: p.rate, book_rate: p.rate }] }); }}><option value="">Add from the price book…</option>{q.book.map((p: any) => <option key={p.id} value={p.id}>{p.label} · {$(p.rate)}/{p.uom}{p.special ? ' (their rate)' : ''}</option>)}</select>
              <button className="btn ghost sm" onClick={() => set({ lines: [...cur.lines, { price_item_id: null, code: '', label: '', kind: 'fee', uom: 'each', qty: 1, rate: 0, book_rate: null }] })}>Add another line</button>
              <span className="sp" />{dirty && <><button className="btn ghost sm" onClick={() => { unsaved.current = false; load(); }}>Undo</button><button className="btn sm" onClick={() => act('save')} disabled={!!busy}>{busy === 'save' ? 'Saving…' : 'Save changes'}</button></>}
            </div>}
            <div className="sign-sum" style={{ margin: '0 16px 16px' }}><div><span>Subtotal</span><span /><b>{$(sub)}</b></div><TaxRow tax={q.tax} gap amount={$(total - sub)} /><div className="grand"><span>Total</span><span /><b>{$(total)}</b></div><NotIn tax={q.tax} /></div>
            {edit && q.tax_now && <div className="sheet-b" style={{ borderTop: '1px solid var(--rule-2)' }}><TaxMoved was={q.tax} now={q.tax_now} onUse={() => act('tax')} /></div>}
            {cost && <div className="sheet-b small" style={{ borderTop: '1px solid var(--rule-2)' }}>{dirty ? <span className="mute">Save to work out the cost again.</span> : cost.missing.length ? <span className="mute">To see the cost and margin here, add {cost.missing.join(' and ')}.</span> : <><b>About {$0(cost.left)} left, {cost.pct}%</b> <span className="mute">after staff {$0(cost.labour)} and units {$0(cost.equipment)}. Fuel, materials and disposal are not counted. Only the owner and office see this.</span></>}</div>}
          </div>
        </div>
        <div className="stack" style={{ gap: 14, minWidth: 0 }}>
          {q.status === 'accepted' && <AfterSigned q={q} meta={meta} busy={busy} act={act} />}
          {q.status === 'sent' && <Looks id={id} first={q.looks} onChange={load} />}
          {edit && <div className="sheet"><div className="sheet-h"><h2>{q.status === 'sent' ? 'Send again' : 'Send to the customer'}</h2></div><div className="sheet-b stack" style={{ gap: 8 }}>
            {q.contacts.length > 0 && <select className="input" aria-label="Contact" value={q.contacts.find((k: any) => k.email === to)?.id ?? ''} onChange={e => { const k = q.contacts.find((x: any) => x.id === e.target.value); if (k) { setTo(k.email); patch({ contact_id: k.id }); } }}><option value="">Pick a contact…</option>{q.contacts.filter((k: any) => k.email).map((k: any) => <option key={k.id} value={k.id}>{k.name}{k.role ? ` · ${k.role}` : ''}</option>)}</select>}
            <input className="input" aria-label="Email" placeholder="email" value={to} onChange={e => setTo(e.target.value)} />
            <button className="btn primary" onClick={() => act('send')} disabled={!!busy || !to || opts.some(o => sumOf(o.lines) <= 0)}>{busy === 'send' ? 'Sending…' : multi ? `Send ${opts.length} options` : `Email ${$(total)}`}</button>
            {!q.link && <button className="btn ghost" onClick={() => act('link')} disabled={!!busy || opts.some(o => sumOf(o.lines) <= 0)}>Get a link to share instead</button>}
            <div className="tiny mute">They get a private link to {multi ? 'compare the options, ' : 'read it, '}sign or decline. You see when they open it. Customers also have it in their portal.</div>
          </div></div>}
          {edit && <WhenSigned q={q} admin={can(meta, 'admin')} onSave={v => v ? patch({ on_sign: v }) : load()} />}
          {q.link && q.status !== 'void' && <div className="sheet"><div className="sheet-h"><h2>Customer link</h2></div><div className="sheet-b stack" style={{ gap: 6 }}><input className="input mono sm" readOnly aria-label="Customer link" value={q.link} onFocus={e => e.target.select()} /><div className="row" style={{ gap: 6 }}><button className="btn ghost sm" onClick={() => { navigator.clipboard?.writeText(q.link); toast('Copied'); }}>Copy</button><a className="btn ghost sm" href={q.link} target="_blank" rel="noreferrer">See what they see</a></div></div></div>}
          <div className="sheet"><div className="sheet-b"><RecordFiles owner="quote" id={q.id} note="office only, not sent with the quote" /></div></div>
          <div className="sheet"><div className="sheet-h"><h2>Internal notes</h2></div><div className="sheet-b"><textarea key={`n${q.notes}`} className="input" rows={3} aria-label="Internal notes" placeholder="Never shown to the customer" defaultValue={q.notes} onBlur={e => e.target.value !== q.notes && patch({ notes: e.target.value })} disabled={!edit} /></div></div>
        </div>
      </div>
    </>
  );
}

/** Portal: the customer's quotes, signed the same way as from the link. */
export function PortalQuotes() {
  const { meta } = useMeta();
  const [d, setD] = useState<any>(null), [open, setOpen] = useState<string | null>(null), [pick, setPick] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false);
  const load = () => api('/api/ops/portal/quotes').then(setD).catch(() => setD({ quotes: [] }));
  useEffect(() => { load(); }, []);
  async function sign(id: string, s: Sign) { setBusy(true); try { await api(`/api/ops/portal/quotes/${id}/accept`, { method: 'POST', json: s }); toast('Signed. Thank you.'); } catch (e: any) { toastErr(e.message); } finally { setBusy(false); load(); } }
  if (!d || !d.quotes.length) return null;
  return (
    <div className="sheet" style={{ marginTop: 14 }}>
      <div className="sheet-h"><h2>Quotes</h2><span className="tiny mute">{d.quotes.filter((q: any) => q.status === 'sent').length} waiting for you</span></div>
      {d.quotes.map((q: any) => { const option = pick[q.id] ?? firstOption(q), waiting = q.status === 'sent', o = q.options.find((x: any) => x.id === q.chosen); return <div key={q.id}>
        <button className="hrow click" style={{ width: '100%', textAlign: 'left', background: 'none', border: 0, borderTop: '1px solid var(--rule-2)' }} aria-expanded={open === q.id} onClick={() => setOpen(open === q.id ? null : q.id)}><span><b className="small">{q.title}</b><span className="tiny mute" style={{ display: 'block' }}>{q.number}{q.site ? ` · ${q.site}` : ''} · {waiting ? `valid until ${q.valid_until}` : o ? `${o.name} option` : q.valid_until}</span></span><span style={{ textAlign: 'right' }}><span className="small mono" style={{ display: 'block' }}>{waiting && q.options.length ? `${q.options.length} options` : $(q.total)}</span><span className={`pill ${TONE[q.status]}`}>{waiting ? 'Needs your answer' : q.status_label}</span></span></button>
        {open === q.id && <div className="sheet-b stack" style={{ gap: 14, background: 'var(--paper)' }}>
          {q.scope && <div className="small" style={{ whiteSpace: 'pre-wrap' }}>{q.scope}</div>}
          <div className="small mute">{q.est_date ? `Starting ${dayLabel(q.est_date, { weekday: 'long', month: 'long', day: 'numeric' })}` : 'No start day yet'}{!q.options.length && lengthOf(q) ? ` · ${lengthOf(q)}` : ''}</div>
          <OptionPick q={q} value={option} onPick={waiting ? x => setPick({ ...pick, [q.id]: x }) : undefined} />
          <Priced q={q} option={option} />
          {waiting && <SignForm q={q} company={meta?.company.name ?? 'The company'} option={option} busy={busy} onSign={s => sign(q.id, s)} />}
          {q.status === 'accepted' && <div className="small">Signed by {q.accepted_name}{q.po ? `, ${poText(q.po)}` : ''}.</div>}
        </div>}
      </div>; })}
    </div>
  );
}
