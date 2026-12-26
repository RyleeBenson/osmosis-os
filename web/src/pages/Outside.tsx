// A page a company made for people outside it: /p/<company>/<page> (public) or /l/<key> (one person's private link).
// No sign-in. The server sends finished values only (worker/src/ops/pages.ts); this file draws them and sends answers back.
// The same body is drawn inside Ops as the preview, where Send does nothing.
import { setMoney } from '../ops';
import { signed } from '../../../worker/src/ops/currency';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { readAttachment, type Pending } from '../attach';
import { PRODUCT } from '../../../worker/src/brand';

const rid = () => { try { return crypto.randomUUID(); } catch { return `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`; } };
/** A field's value the way a person would write it. Links open only if they are real web addresses. */
/** A field's name without its own "(optional)": the form says that itself. */
const named = (l: string) => l.replace(/\s*\((optional|required)\)\s*$/i, '');
export function Val({ type, v }: { type: string; v: any }) {
  if (v === undefined || v === null || v === '') return <span className="mute">Not given</span>;
  if (type === 'money') return <span className="mono">{signed(Number(v))}</span>;
  if (type === 'number') return <span className="mono">{Number(v).toLocaleString('en-CA')}</span>;
  if (type === 'yesno') return <>{v === 'yes' ? 'Yes' : 'No'}</>;
  if (type === 'date') { const d = new Date(`${String(v).slice(0, 10)}T12:00:00`); return <>{isNaN(+d) ? String(v) : d.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</>; }
  if (type === 'link' && /^https?:\/\//i.test(String(v))) return <a href={String(v)} target="_blank" rel="noopener noreferrer nofollow">{String(v).replace(/^https?:\/\//i, '').slice(0, 60)}</a>;
  return <>{String(v)}</>;
}

/** `base` is the page's own API address. No base means a preview. */
export function PageBody({ page, base, onSent, onBusy }: { page: any; base?: string; onSent?: () => void; onBusy?: (typing: boolean) => void }) {
  const [pick, setPick] = useState<Record<string, string>>({});
  const visit = useRef(rid()), started = useRef(false), root = useRef<HTMLDivElement>(null);
  const note = (kind: string) => { if (base) api(`${base}/event`, { method: 'POST', json: { kind, visit: visit.current } }).catch(() => {}); };
  useEffect(() => { note('view'); }, [base]);
  const start = () => { onBusy?.(true); if (!started.current) { started.current = true; note('start'); } };
  const formFor = (list: string) => page.blocks.find((b: any) => b.type === 'form' && b.pick === list && !b.closed);
  return <div className="op-body" ref={root}>{page.blocks.map((b: any) => {
    const head = b.heading && <h2>{b.heading}</h2>;
    if (b.type === 'text') return <section key={b.id} className="op-text">{head}{String(b.body).split(/\n+/).map((x, i) => <p key={i}>{x}</p>)}</section>;
    if (b.type === 'facts') return <section key={b.id} className="sheet op-card">{head}<dl className="op-facts">{b.facts.map((f: any) => <div key={f.label}><dt>{f.label}</dt><dd><Val type={f.type} v={f.value} /></dd></div>)}</dl></section>;
    if (b.type === 'list') { const f = formFor(b.id); return <section key={b.id} className="op-list">{head}
      {!b.rows.length ? <div className="sheet op-card mute">{b.empty}</div> : <div className="op-rows" role={f ? 'radiogroup' : undefined} aria-label={f ? b.heading || 'Pick one' : undefined}>{b.rows.map((r: any, i: number) => {
        const [first, ...rest] = b.columns, on = !!r.id && pick[b.id] === r.id;
        const inner = <><b><Val type={first.type} v={r.values[first.key]} /></b>{rest.length > 0 && <span className="op-cells">{rest.map((c: any) => <span key={c.key}><i>{c.label}</i><Val type={c.type} v={r.values[c.key]} /></span>)}</span>}</>;
        return f && r.id ? <button key={r.id} type="button" role="radio" aria-checked={on} className={`sheet op-row ${on ? 'on' : ''}`} onClick={() => { setPick(p => ({ ...p, [b.id]: r.id })); start(); root.current?.querySelector(`[data-form="${f.id}"]`)?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }}>{inner}<span className="op-pick">{on ? 'Picked' : 'Pick this one'}</span></button>
          : <div key={r.id ?? i} className="sheet op-row">{inner}</div>;
      })}</div>}</section>; }
    const list = b.pick && page.blocks.find((x: any) => x.id === b.pick), row = list?.rows.find((r: any) => r.id === pick[b.pick]);
    return <section key={b.id} className="sheet op-card" data-form={b.id}>{head}{b.note && <p className="small mute">{b.note}</p>}
      {b.closed ? <div className="cf warn" role="status"><i>!</i><span><b>You can't send this yet.</b> {b.closed}.</span></div>
        : <Form b={b} solo={page.blocks.filter((x: any) => x.type === 'form').length === 1} base={base} visit={visit.current} pick={row?.id} picked={row && <Val type={list.columns[0].type} v={row.values[list.columns[0].key]} />} onStart={start} onSent={() => { onBusy?.(false); if (b.pick) setPick(p => ({ ...p, [b.pick]: '' })); onSent?.(); }} onFail={() => note('error')} />}
    </section>;
  })}</div>;
}

function Form({ b, solo, base, visit, pick, picked, onStart, onSent, onFail }: { b: any; solo: boolean; base?: string; visit: string; pick?: string; picked: any; onStart: () => void; onSent: () => void; onFail: () => void }) {
  const [vals, setVals] = useState<Record<string, string>>({}), [files, setFiles] = useState<Pending[]>([]), [site, setSite] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [thanks, setThanks] = useState('');
  const nonce = useRef(rid()), box = useRef<HTMLDivElement>(null);   // the same key on a retry, so a lost reply never sends it twice
  const set = (k: string, v: string) => { onStart(); setVals(x => ({ ...x, [k]: v })); };
  const id = (k: string) => `op-${b.id}-${k}`;
  useEffect(() => { if (thanks || err) box.current?.focus(); }, [thanks, err]);
  async function add(list: FileList | null) {
    onStart(); setErr(''); const room = b.files.max - files.length, got = [...(list ?? [])];
    if (got.length > room) setErr(`Up to ${b.files.max} file${b.files.max === 1 ? '' : 's'}. ${room > 0 ? `The first ${room} ${room === 1 ? 'was' : 'were'} added.` : 'Remove one first.'}`);
    for (const f of got.slice(0, Math.max(0, room))) try { const p = await readAttachment(f); setFiles(x => [...x, p]); } catch (e: any) { setErr(e.message); }
  }
  async function send(e: React.FormEvent) {
    e.preventDefault(); setErr('');
    if (b.pick && !pick) return setErr('Pick one from the list above first.');
    if (b.files?.required && !files.length) return setErr(`${b.files.label} is required.`);
    if (!base) return setErr('This is a preview, so nothing is sent.');
    setBusy(true);
    try {
      const r = await api(base, { method: 'POST', json: { form: b.id, values: vals, pick, files: files.map(f => ({ kind: f.kind, data: f.data, name: f.name })), nonce: nonce.current, visit, website: site } });
      nonce.current = rid(); setVals({}); setFiles([]); setThanks(r.thanks); onSent();
    } catch (x: any) { if (!x.status) { onFail(); setErr('That did not go through. Check your signal and press Send again. What you typed is still here, and it will not be sent twice.'); } else setErr(x.message); }
    finally { setBusy(false); }
  }
  if (thanks) return <div ref={box} tabIndex={-1} className="op-thanks" role="status"><b>Sent.</b> {thanks}{!b.waits && <div><button type="button" className="btn ghost sm" onClick={() => setThanks('')}>Send another</button></div>}</div>;
  return <form className="stack op-form" onSubmit={send}>
    {b.pick && <div className={`op-picked ${picked ? 'on' : ''}`}>{picked ? <>For <b>{picked}</b></> : 'Pick one from the list above first.'}</div>}
    <div className="op-fields">{b.fields.map((f: any) => { const p = { id: id(f.key), required: f.required, value: vals[f.key] ?? '', onChange: (e: any) => set(f.key, e.target.value) };
      return <div key={f.key} className={`field ${f.type === 'longtext' ? 'wide' : ''}`}><label htmlFor={id(f.key)}>{named(f.label)}{!f.required && <span className="mute"> (optional)</span>}</label>
        {f.type === 'longtext' ? <textarea className="input" rows={4} maxLength={100000} {...p} />
          : f.type === 'choice' ? <select className="select" {...p}><option value="">Choose</option>{(f.options ?? []).map((o: string) => <option key={o}>{o}</option>)}</select>
          : f.type === 'yesno' ? <select className="select" {...p}><option value="">Choose</option><option value="yes">Yes</option><option value="no">No</option></select>
          : f.type === 'number' || f.type === 'money' ? <input className="input mono" inputMode="decimal" {...p} onChange={e => set(f.key, e.target.value.replace(/[^0-9.,\-$]/g, ''))} />
          : <input className="input" maxLength={f.type === 'link' ? 500 : 200} type={f.type === 'date' ? 'date' : f.type === 'email' ? 'email' : f.type === 'phone' ? 'tel' : f.type === 'link' ? 'url' : 'text'} autoComplete={f.type === 'email' ? 'email' : f.type === 'phone' ? 'tel' : undefined} placeholder={f.type === 'link' ? 'https://' : undefined} {...p} />}</div>; })}
    </div>
    {b.files && <div className="field"><label htmlFor={id('files')}>{named(b.files.label)}{!b.files.required && <span className="mute"> (optional)</span>}</label>
      {files.map(f => <div key={f.key} className="op-file">{f.thumb ? <img src={f.thumb} alt="" /> : <span className="mono tiny">PDF</span>}<span>{f.name}</span><button type="button" className="linkish small" onClick={() => setFiles(x => x.filter(y => y.key !== f.key))} aria-label={`Remove ${f.name}`}>Remove</button></div>)}
      {files.length < b.files.max && <label className="btn op-add" htmlFor={id('files')}>{files.length ? 'Add another' : 'Take a photo or choose a file'}<input id={id('files')} type="file" accept="image/*,application/pdf" multiple={b.files.max > 1} onChange={e => { const el = e.target; add(el.files).finally(() => { el.value = ''; }); }} /></label>}
      <span className="tiny mute">{b.files.max === 1 ? 'One photo or PDF.' : `Photos or PDFs, up to ${b.files.max}.`}</span></div>}
    <div aria-hidden="true" style={{ position: 'absolute', left: -9999, width: 1, height: 1, overflow: 'hidden' }}><label>Website<input tabIndex={-1} autoComplete="off" value={site} onChange={e => setSite(e.target.value)} /></label></div>
    {err && <div ref={box} tabIndex={-1} className="cf warn" role="alert"><i>!</i>{err}</div>}
    {b.waits && <p className="tiny mute" style={{ margin: 0 }}>Someone checks this before the record changes.</p>}
    <button className={`btn op-send ${b.waits && !solo ? '' : 'primary'}`} disabled={busy}>{busy ? 'Sending…' : b.button}</button>
  </form>;
}

export default function Outside({ base }: { base: string }) {
  const [d, setD] = useState<any>(null), [err, setErr] = useState(''), typing = useRef(false);
  const load = () => api(base).then(x => { setMoney(x.currency); setD(x); setErr(''); }).catch(e => setErr(e.status ? e.message : 'This page did not load. Check your signal and try again.'));
  useEffect(() => { load();
    // Someone who comes back to the tab sees today's status, unless they are part way through a form.
    const back = () => { if (document.visibilityState === 'visible' && !typing.current) load(); }; document.addEventListener('visibilitychange', back);
    // A private link can carry an arrival time, so it keeps up while it is open.
    const iv = base.includes('/link/') ? setInterval(back, 120_000) : 0;
    return () => { document.removeEventListener('visibilitychange', back); clearInterval(iv); }; }, [base]);
  useEffect(() => { if (d) document.title = `${d.page.heading} · ${d.company}`; }, [d]);
  useEffect(() => { if (!base.includes('/link/')) return; const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex,nofollow'; document.head.appendChild(m); return () => { document.head.removeChild(m); }; }, [base]);
  if (!d) return <main className="book op"><div className="book-wrap">{err ? <div className="sheet op-card" role="alert"><h1>Can't open this page</h1><p>{err}</p><button className="btn" onClick={load}>Try again</button></div> : <p className="mute">Loading…</p>}</div></main>;
  return <main className="book op"><div className="book-wrap">
    <header className="book-h"><div className="eyebrow">{d.company}</div><h1>{d.page.heading}</h1>{d.page.about && <p className="op-about">{d.page.about}</p>}{d.page.intro && <p className="mute">{d.page.intro}</p>}</header>
    {d.done ? <div className="sheet op-card" role="status"><b>This has been answered.</b> {d.company} has it. If you need to change something, contact them for a new link.</div>
      : <PageBody page={d.page} base={base} onBusy={t => { typing.current = t; }} onSent={() => {}} />}
    <footer className="book-f tiny mute">{d.company} made this page with {PRODUCT}.{(d.page.blocks ?? []).some((x: any) => x.type === 'form') && ` What you send goes to ${d.company}.`}</footer>
  </div></main>;
}
