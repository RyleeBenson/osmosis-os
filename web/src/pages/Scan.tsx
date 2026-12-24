// Scan parts: the phone screen for taking a part off the shelf (Rylee, 2026-12-16). Point the camera at the part's label, say
// which unit or job it is for, press once. The unit and job stay picked, so the next part is one scan and one press.
// Server: worker/src/ops/parts.ts.
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { toast, toastErr, Skeleton, Link } from '../ui';
import { useMeta, can } from '../ops';
import { barcodeReader, readPicture } from '../barcode';
import { PRODUCT } from '../../../worker/src/brand';

// "2 Dig nozzle", "3 box of Gasket": nobody says "1 each of".
const count = (q: number, uom: string) => uom && uom !== 'each' ? `${q} ${uom} of ` : `${q} `;
type Took = { id: string; qty: number; item: string; uom: string; unit_no?: string; job_number?: string };
export default function Scan() {
  const { meta } = useMeta();
  const [s, setS] = useState<any>(null); const [err, setErr] = useState('');
  const [part, setPart] = useState<any>(null); const [unknown, setUnknown] = useState<any>(null); const [place, setPlace] = useState<any>(null);
  const [qty, setQty] = useState('1'); const [unit, setUnit] = useState(''); const [job, setJob] = useState(''); const [from, setFrom] = useState(''); const [note, setNote] = useState('');
  const [short, setShort] = useState(''); const [busy, setBusy] = useState(false); const [find, setFind] = useState('');
  const card = useRef<HTMLDivElement>(null), looking = useRef('');
  const load = () => api('/api/ops/parts/scan').then(x => { setS(x); if (x.jobs.filter((j: any) => j.mine).length === 1) setJob(v => v || x.jobs.find((j: any) => j.mine).id); }).catch(e => setErr(e.message));
  const open = (i: any) => { setPart(i); setUnknown(null); setPlace(null); setQty('1'); setFrom(i.from); setShort(''); setNote(''); setFind(''); setTimeout(() => card.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }), 60); };
  const look = async (code: string) => {
    if (!code.trim() || looking.current === code) return; looking.current = code;
    try {
      const r = await api(`/api/ops/parts/find?code=${encodeURIComponent(code)}`);
      if (r.kind === 'item') { navigator.vibrate?.(40); open(r.item); }
      else if (r.kind === 'unit') { navigator.vibrate?.(40); setUnit(r.unit.id); toast(`For ${r.unit.unit_no}.`); }
      else if (r.kind === 'place') { setPart(null); setUnknown(null); setPlace(r); }
      else if (r.kind === 'asset') toast(`That label is on ${r.asset.name}, not a part.`);
      else { setPart(null); setPlace(null); setUnknown(r); }
    } catch (e: any) { toastErr(e.message); } finally { setTimeout(() => { if (looking.current === code) looking.current = ''; }, 2500); }
  };
  useEffect(() => { load(); const c = new URLSearchParams(location.search).get('code'); if (c) { history.replaceState(null, '', '/scan'); look(c); } }, []);
  if (err) return <div className="empty"><h1>{err}</h1><Link to="/stock">Equipment and stock</Link></div>;
  if (!s || !meta) return <Skeleton rows={6} />;

  const take = async (anyway = false) => {
    setBusy(true); setShort('');
    try {
      const r = await api('/api/ops/parts/out', { method: 'POST', json: { item_id: part.id, qty, from, unit_id: unit, job_id: job, note, anyway } });
      toast(`${count(r.qty, part.uom)}${part.name} taken out for ${r.where}. ${r.item.total} left${r.item.low ? ', at or under the minimum' : ''}.`); setPart(null); load();
    } catch (e: any) { if (e.data?.short) setShort(e.message); else toastErr(e.message); } finally { setBusy(false); }
  };
  const undo = async (m: Took) => { try { await api(`/api/ops/parts/out/${m.id}/undo`, { method: 'POST', json: {} }); toast(`${count(m.qty, m.uom)}${m.item} put back.`); if (part) look(part.sku || part.code); load(); } catch (e: any) { toastErr(e.message); } };
  const link = async (item: any) => { try { const r = await api(`/api/ops/parts/items/${item.id}/barcode`, { method: 'POST', json: { barcode: unknown.code } }); toast(`That barcode now means ${item.name}.`); open(r.item); } catch (e: any) { toastErr(e.message); } };
  const n = Number(qty), q = find.trim().toLowerCase(), hits = q ? s.items.filter((i: any) => `${i.name} ${i.sku}`.toLowerCase().includes(q)).slice(0, 8) : [];
  const mine = s.jobs.filter((j: any) => j.mine), rest = s.jobs.filter((j: any) => !j.mine), opt = (j: any) => <option key={j.id} value={j.id}>{j.number} · {j.customer}</option>;
  const step = (d: number) => setQty(v => String(Math.max(1, Math.round(((Number(v) || 0) + d) * 100) / 100)));
  const search = (pick: (i: any) => void, label: string) => <div className="scan-find">
    <label className="small" htmlFor="scan-q">{label}</label>
    <form onSubmit={e => { e.preventDefault(); if (hits.length === 1) pick(hits[0]); else if (find.trim() && !unknown) look(find.trim()); }}><input id="scan-q" className="input" value={find} onChange={e => setFind(e.target.value)} placeholder="Name or number" autoComplete="off" enterKeyHint="search" /></form>
    {q && <div className="scan-hits">{hits.map((i: any) => <button key={i.id} type="button" onClick={() => pick(i)}><span><b>{i.name}</b><span className="tiny mute">{i.sku}</span></span><span className="small">{i.total} on hand</span></button>)}{!hits.length && <p className="small mute">Nothing by that name. Check the spelling, or ask the office to add it.</p>}</div>}
  </div>;
  const full = async (i: any) => { try { open((await api(`/api/ops/parts/find?id=${encodeURIComponent(i.id)}`)).item); } catch (e: any) { toastErr(e.message); } };

  return <div className="scan">
    <div className="scan-head"><h1>Scan parts</h1><Link to="/stock?tab=stock" className="btn ghost sm">All parts</Link></div>
    <Camera onCode={look} paused={!!part || !!unknown || !!place} />
    <div ref={card} aria-live="polite">
      {part && <div className="sheet"><div className="sheet-b stack" style={{ gap: 12 }}>
        <div className="scan-part"><div><h2>{part.name}</h2><div className="small mute">{part.sku}</div></div><div className="scan-on"><b>{part.total}</b><span className="tiny mute">{part.uom === 'each' ? '' : `${part.uom} `}on hand</span></div></div>
        <div className="scan-qty"><button type="button" className="btn ghost" aria-label="One less" onClick={() => step(-1)}>−</button><input className="input" aria-label="How many" inputMode="decimal" value={qty} onChange={e => { setQty(e.target.value); setShort(''); }} /><button type="button" className="btn ghost" aria-label="One more" onClick={() => step(1)}>+</button></div>
        <label className="small">Unit<select className="select" value={unit} onChange={e => setUnit(e.target.value)}><option value="">No unit</option>{s.units.map((u: any) => <option key={u.id} value={u.id}>{u.unit_no}</option>)}</select></label>
        <label className="small">Job<select className="select" value={job} onChange={e => setJob(e.target.value)}><option value="">No job</option>{mine.length > 0 && rest.length > 0 ? <><optgroup label="Yours today">{mine.map(opt)}</optgroup><optgroup label="Other jobs">{rest.map(opt)}</optgroup></> : s.jobs.map(opt)}</select></label>
        {part.stock.length > 1 && <label className="small">Taken from<select className="select" value={from} onChange={e => { setFrom(e.target.value); setShort(''); }}>{part.stock.map((x: any) => <option key={x.place_id} value={x.place_id}>{x.place}: {x.qty}</option>)}</select></label>}
        <label className="small">Note<input className="input" value={note} onChange={e => setNote(e.target.value)} placeholder="Optional" /></label>
        {short && <div className="scan-short" role="alert"><p>{short} If you have it in your hand, take it out anyway and the office will see the count needs fixing.</p><button type="button" className="btn ghost" disabled={busy} onClick={() => take(true)}>I have it, take it out</button></div>}
        <div className="row" style={{ gap: 8 }}><button type="button" className="btn primary big" style={{ flex: 1 }} disabled={busy || !(n > 0) || (!unit && !job)} onClick={() => take()}>{!unit && !job ? 'Pick a unit or a job' : busy ? 'Taking it out…' : `Take out ${n > 0 ? n : ''}`}</button><button type="button" className="btn ghost" onClick={() => setPart(null)}>Cancel</button></div>
      </div></div>}
      {unknown && <div className="sheet"><div className="sheet-b stack" style={{ gap: 10 }}>
        <div><h2>Not a label {PRODUCT} knows</h2><p className="small mute" style={{ margin: '4px 0 0' }}>It reads <span className="mono">{unknown.code}</span>.{unknown.can_link ? ` If it is the maker’s barcode, pick the part once and ${PRODUCT} remembers it.` : ' Find the part by name, and tell the office so they can link it.'}</p></div>
        {search(unknown.can_link ? link : full, unknown.can_link ? 'Which part is it?' : 'Find the part')}
        <button type="button" className="btn ghost" onClick={() => setUnknown(null)}>Scan again</button>
      </div></div>}
      {place && <div className="sheet"><div className="sheet-h"><h2>{place.place.name}</h2><button type="button" className="btn ghost sm" onClick={() => setPlace(null)}>Scan again</button></div>
        <div className="scan-hits" style={{ padding: '0 16px 14px' }}>{place.items.map((i: any) => <button key={i.id} type="button" onClick={() => full(i)}><span><b>{i.name}</b><span className="tiny mute">{i.sku}</span></span><span className="small">{i.qty} {i.uom}</span></button>)}{!place.items.length && <p className="small mute">Nothing is counted in here.</p>}</div></div>}
    </div>
    {!part && !unknown && !place && <div className="sheet"><div className="sheet-b">{search(full, 'No label? Find the part')}</div></div>}
    {s.recent.length > 0 && <div className="sheet"><div className="sheet-h"><h2>You took out</h2></div><div className="scan-recent">{s.recent.map((m: any) => <div key={m.id}><div><b>{count(m.qty, m.uom)}{m.item}</b><div className="tiny mute">{[m.unit_no, m.job_number].filter(Boolean).join(', ')} · {new Date(m.at).toLocaleString('en-CA', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</div></div><button type="button" className="btn ghost sm" aria-label={`Put back ${m.item}`} onClick={() => undo(m)}>Put back</button></div>)}</div></div>}
    {can(meta, 'fleet.write') && <p className="tiny mute">Print labels for parts under <Link to="/stock?tab=labels">Equipment and stock, Labels</Link>.</p>}
  </div>;
}

/** The live camera. It asks the first time it is started, stops when the screen is left, and rests while a part is open. */
function Camera({ onCode, paused }: { onCode: (code: string) => void; paused: boolean }) {
  const video = useRef<HTMLVideoElement>(null), stream = useRef<MediaStream | null>(null), cb = useRef(onCode), rest = useRef(paused); cb.current = onCode; rest.current = paused;
  const [on, setOn] = useState(false); const [why, setWhy] = useState(''); const [busy, setBusy] = useState(false);
  const stop = () => { stream.current?.getTracks().forEach(t => t.stop()); stream.current = null; setOn(false); };
  const start = async () => {
    setWhy(''); setBusy(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('none');
      const st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      stream.current = st; setOn(true); st.getVideoTracks()[0]?.addEventListener('ended', stop);
    } catch (e: any) { setWhy(e?.name === 'NotAllowedError' ? `The camera is blocked for ${PRODUCT}. Allow it in your browser’s settings for this site, or take a picture of the label.` : 'There is no camera here. Take a picture of the label, or find the part by name.'); } finally { setBusy(false); }
  };
  useEffect(() => { // already allowed: straight to the camera, no extra press
    (navigator.permissions?.query({ name: 'camera' as any }) ?? Promise.reject()).then(p => { if (p.state === 'granted') start(); }).catch(() => {});
    const hide = () => { if (document.hidden) stop(); }; document.addEventListener('visibilitychange', hide);
    return () => { document.removeEventListener('visibilitychange', hide); stop(); };
  }, []);
  useEffect(() => {
    const v = video.current; if (!on || !v) return; v.srcObject = stream.current; v.play().catch(() => {});
    let live = true, t = 0; let last = '', at = 0;
    barcodeReader().then(read => { const tick = async () => {
      if (!live) return;
      if (!rest.current && v.readyState >= 2 && v.videoWidth) { const code = await read(v, v.videoWidth, v.videoHeight).catch(() => ''); if (live && code && !rest.current && (code !== last || Date.now() - at > 3000)) { last = code; at = Date.now(); cb.current(code); } }
      t = window.setTimeout(tick, 160);
    }; tick(); }).catch(() => setWhy('The scanner did not load. Check your signal, or find the part by name.'));
    return () => { live = false; clearTimeout(t); };
  }, [on]);
  const picture = async (f?: File) => { if (!f) return; setWhy(''); try { const code = await readPicture(f); if (code) cb.current(code); else setWhy('No label could be read in that picture. Get closer and fill the frame with it.'); } catch { setWhy('That picture could not be opened.'); } };
  return <div className="scan-cam-wrap">
    <div className={`scan-cam ${on ? 'on' : ''} ${paused && on ? 'rest' : ''} ${paused && !on ? 'off' : ''}`}>
      {on ? <><video ref={video} muted playsInline aria-label="Camera" /><div className="scan-frame" aria-hidden="true" /><div className="scan-tip">{paused ? 'Camera resting' : 'Hold the label inside the frame'}</div></>
        : <div className="scan-idle"><p>Scan the label on the part or the barcode on its box.</p><button type="button" className="btn primary big" disabled={busy} onClick={start}>{busy ? 'Starting…' : 'Start the camera'}</button></div>}
    </div>
    {why && <p className="small" role="alert" style={{ margin: '8px 0 0' }}>{why}</p>}
    <div className="row" style={{ gap: 8, marginTop: 8 }}><label className="btn ghost sm" style={{ cursor: 'pointer' }}>Use a picture<input type="file" accept="image/*" capture="environment" className="sr-only" onChange={e => { picture(e.target.files?.[0]); e.target.value = ''; }} /></label>{on && <button type="button" className="btn ghost sm" onClick={stop}>Turn the camera off</button>}</div>
  </div>;
}
