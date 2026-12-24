// In Ask: OSMO's browser, live, for the one person who opened it (worker/src/ops/livebrowser.ts). They watch, stop it, take it over
// and give it back. What they type goes straight to the page: it is sent without a repeat key and never kept here or on the server.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, apiRaw } from './api';
import { toastErr } from './ui';
import { AGENT } from '../../worker/src/brand';

export interface LiveStart { id: string; url: string; task: string }
interface Live extends LiveStart { status: 'ready' | 'starting' | 'open' | 'closed'; control: 'osmo' | 'person'; need: string; ask: null | { kind: 'press' | 'type' | 'open'; text: string; site?: string; roam?: string; n: number }; steps: { what: string; state: 'done' | 'asked' | 'no' }[]; answer: string; why: string; warn: string; roam: string }
/** The page's own size: a phone's when it was opened on one (live-page.ts), read from the shape of its picture. */
const DESK = [1280, 800], PHONE = [412, 732], EMPTY = '\u200b';
/** Never a browser's own address for an error or an empty page. */
const web = (u: string) => /^https?:\/\//i.test(u), place = (u: string) => { if (!web(u)) return ''; try { const x = new URL(u); return `${x.host.replace(/^www\./, '')}${x.pathname === '/' ? '' : x.pathname}`; } catch { return ''; } };
const SPECIAL = /^(Enter|Tab|Backspace|Delete|Escape|Home|End|PageUp|PageDown|Arrow(Up|Down|Left|Right))$/;

/** What the browser says of the page it is on: why there is none (dead), or that what came is a robot check (wall). */
interface At { url: string; dead: string; wall: boolean; boxes: number[][] }
const DEAD: Record<string, string> = { dropped: `The site closed the connection. Some sites do that to automated browsers, and ${AGENT} doesn’t hide that he is one. It should open in yours.`, slow: 'It took too long to answer.', reach: 'It could not be reached. The address may be wrong, or the site may be down.', cert: 'Its security certificate is not valid, so the browser stopped there.', site: `${AGENT} may not open this site: its rules forbid robots, or it is not on the owner’s list.`, other: 'The browser could not open it.' };

/** The picture as it arrives: each part is its length, then a JPEG; the top bit marks a line of JSON (the address), and 0 is a heartbeat. */
async function watch(id: string, signal: AbortSignal, frame: (b: Blob) => void, at: (a: At) => void) {
  const r = await apiRaw(`/api/ops/browser/${id}/watch`, { signal }); if (!r.ok || !r.body) throw new Error('closed');
  const rd = r.body.getReader(); let buf = new Uint8Array(0);
  for (;;) {
    const { done, value } = await rd.read(); if (done) return;
    const next = new Uint8Array(buf.length + value.length); next.set(buf); next.set(value, buf.length); buf = next;
    let last: Uint8Array | null = null;
    while (buf.length >= 4) {
      const head = new DataView(buf.buffer, buf.byteOffset, 4).getUint32(0), json = head >= 0x80000000, n = json ? head - 0x80000000 : head;
      if (n > 5_000_000) throw new Error('lost its place'); if (buf.length < 4 + n) break;
      const part = buf.slice(4, 4 + n); buf = buf.slice(4 + n);
      if (json) { try { const j = JSON.parse(new TextDecoder().decode(part)); at({ url: web(String(j.url ?? '')) ? j.url : '', dead: String(j.dead ?? ''), wall: j.wall === true, boxes: Array.isArray(j.boxes) ? j.boxes : [] }); } catch { /* the next one says it again */ } } else if (n) last = part;
    }
    if (last) frame(new Blob([last as BlobPart], { type: 'image/jpeg' }));   // only the newest: an older one would only show late
  }
}

export function LiveCard({ x, md }: { x: LiveStart; md: (s: string) => any }) {
  const [t, setT] = useState<Live | null>(null), [gone, setGone] = useState(''), [busy, setBusy] = useState(''), [big, setBig] = useState(false), [zoom, setZoom] = useState(false), [on, setOn] = useState<At>({ url: '', dead: '', wall: false, boxes: [] }), [seen, setSeen] = useState(false), [typing, setTyping] = useState(false), [all, setAll] = useState(false), [tall, setTall] = useState(false), [other, setOther] = useState(false), [W, H] = tall ? PHONE : DESK;
  const going = t?.status === 'starting' || t?.status === 'open', open = t?.status === 'open', yours = open && t?.control === 'person';
  const url = `/api/ops/browser/${x.id}`;
  useEffect(() => {
    let off = false, n = 0, h: ReturnType<typeof setTimeout>;
    const look = async () => { try { const r = await api<Live>(url); n = 0; if (off) return; setT(r); if (r.status === 'ready' || r.status === 'closed') return; } catch (e: any) { if (off) return; if (e.status === 404 || ++n > 8) { setGone(e.status === 404 ? 'This browser is no longer kept.' : 'Lost touch with the browser. It closes by itself.'); return; } } h = setTimeout(look, 900); };
    look(); return () => { off = true; clearTimeout(h); };
  }, [url, going]);

  // The picture. The last one is kept, so moving between small and large never shows an empty frame.
  const canvas = useRef<HTMLCanvasElement | null>(null), last = useRef<ImageBitmap | null>(null);
  const paint = useCallback(() => { const c = canvas.current, b = last.current; if (!c || !b) return; setTall(b.height > b.width); if (c.width !== b.width || c.height !== b.height) { c.width = b.width; c.height = b.height; } c.getContext('2d')?.drawImage(b, 0, 0); }, []);
  useEffect(paint, [tall, paint]);   // a new shape empties the canvas
  const hold = useCallback((c: HTMLCanvasElement | null) => { canvas.current = c; paint(); }, [paint]);
  useEffect(() => {
    if (!open) return; const stop = new AbortController(); let n = 0, came = 0, drawn = 0;
    (async () => { while (!stop.signal.aborted) { try { await watch(x.id, stop.signal, b => { const no = ++came; createImageBitmap(b).then(i => { if (stop.signal.aborted || no < drawn) return i.close(); drawn = no; last.current?.close(); last.current = i; n = 0; setSeen(true); paint(); }).catch(() => {}); }, setOn); } catch { /* joined again below */ } if (stop.signal.aborted) return; await new Promise(r => setTimeout(r, Math.min(4000, 300 * 2 ** n++))); } })();
    return () => stop.abort();
  }, [open, x.id, paint]);
  useEffect(() => () => { last.current?.close(); last.current = null; }, []);
  useEffect(() => { if (!open) { setBig(false); setZoom(false); } }, [open]);
  // His answer is under the small picture. One that comes while they are here is brought into view; an old one opened again is left where it is.
  const said = useRef<HTMLDivElement | null>(null), working = useRef(false);
  useEffect(() => { if (!t) return; if (!t.answer) { working.current = t.status !== 'ready'; return; } setBig(false); setZoom(false); if (working.current) { working.current = false; setTimeout(() => said.current?.scrollIntoView({ block: 'end', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }), 80); } }, [t?.answer, t?.status]);

  const call = async (what: string, path: string, json: unknown = {}) => { setBusy(what); try { setT(await api<Live>(`${url}${path}`, { method: 'POST', json })); setOther(false); return true; } catch (e: any) { if (/already have a browser open/.test(e.message)) setOther(true); else toastErr(e.message); return false; } finally { setBusy(''); } };
  // A new browser for the same job: nothing of the last one's picture or address is shown for it.
  const phone = () => matchMedia('(pointer: coarse) and (max-width: 600px)').matches;
  const again = async () => { last.current?.close(); last.current = null; setSeen(false); setOn({ url: '', dead: '', wall: false, boxes: [] }); setAll(false); await call('again', '/again', { phone: phone() }); };
  const take = async () => { if (await call('take', '/control', { who: 'person' })) { setBig(true); setTimeout(() => { if (matchMedia('(pointer: fine)').matches) keys.current?.focus({ preventScroll: true }); }, 60); } };

  // The person's own hands, sent in order, a few at a time.
  const queue = useRef<any[]>([]), sending = useRef(false), keys = useRef<HTMLTextAreaElement | null>(null);
  const flush = async () => { if (sending.current) return; sending.current = true; try { while (queue.current.length) { const list = queue.current.splice(0, 60); const r = await apiRaw(`${url}/hand`, { method: 'POST', json: { list } }); if (!r.ok) { queue.current = []; const d: any = await r.json().catch(() => ({})); toastErr(d.error ?? 'That did not reach the browser.'); } } } catch { queue.current = []; toastErr('That did not reach the browser.'); } finally { sending.current = false; } };
  const send = (a: any) => { const q = queue.current, l = q[q.length - 1]; if (a.m === 'move' && l?.m === 'move') { l.x = a.x; l.y = a.y; } else if (a.m === 'wheel' && l?.m === 'wheel') { l.x += a.x; l.y += a.y; } else if (a.m === 'text' && l?.m === 'text') l.t += a.t; else q.push(a); flush(); };
  const spot = (e: { clientX: number; clientY: number }) => { const r = canvas.current!.getBoundingClientRect(); return { x: Math.round((e.clientX - r.left) / r.width * W), y: Math.round((e.clientY - r.top) / r.height * H) }; };
  // A pointer press doesn't say if it is the second of a double click, so it is counted here.
  const press = useRef({ at: 0, x: 0, y: 0, n: 1 }), clicks = (e: React.PointerEvent) => { const l = press.current, again = Date.now() - l.at < 450 && Math.hypot(e.clientX - l.x, e.clientY - l.y) < 6; press.current = { at: Date.now(), x: e.clientX, y: e.clientY, n: again ? Math.min(3, l.n + 1) : 1 }; return press.current.n; };
  const finger = useRef<{ x: number; y: number; moved: boolean } | null>(null), port = useRef<HTMLDivElement | null>(null);
  const down = (e: React.PointerEvent) => { if (!yours) return; e.preventDefault(); (e.target as Element).setPointerCapture?.(e.pointerId); if (e.pointerType === 'touch') { finger.current = { x: e.clientX, y: e.clientY, moved: false }; return; } keys.current?.focus({ preventScroll: true }); if (e.button === 0) send({ m: 'down', ...spot(e), n: clicks(e) }); };
  const move = (e: React.PointerEvent) => { if (!yours) return; const f = finger.current; if (e.pointerType !== 'touch') { send({ m: 'move', ...spot(e) }); return; } if (!f) return;
    const dx = f.x - e.clientX, dy = f.y - e.clientY; if (!f.moved && Math.hypot(dx, dy) < 8) return; f.moved = true; f.x = e.clientX; f.y = e.clientY;
    // A finger moves the enlarged picture first, then the page itself.
    const p = port.current, was = p?.scrollTop ?? 0; if (p) { p.scrollLeft += dx; p.scrollTop += dy; } const left = dy - ((p?.scrollTop ?? 0) - was), r = canvas.current!.getBoundingClientRect(); if (Math.abs(left) >= 1) send({ m: 'wheel', x: 0, y: Math.round(left * H / r.height) }); };
  const up = (e: React.PointerEvent) => { if (!yours) return; if (e.pointerType === 'touch') { const f = finger.current; finger.current = null; if (f && !f.moved) { const s = spot(e); field.current = on.boxes.some(([x, y, w, h]) => s.x >= x - 6 && s.x <= x + w + 6 && s.y >= y - 6 && s.y <= y + h + 6); send({ m: 'move', ...s }); send({ m: 'down', ...s, n: 1 }); send({ m: 'up', ...s, n: 1 }); } return; } if (e.button === 0) send({ m: 'up', ...spot(e), n: press.current.n }); };
  // On a phone a tap on the picture would take the keyboard away, so the tap's own ending is stopped here; a tap on a text box brings the keyboard up.
  // Safari only allows that inside the touch itself, so it can't wait for the browser to answer.
  const field = useRef(false);
  useEffect(() => { const p = port.current; if (!p || !yours) return; const end = (e: TouchEvent) => { if (e.target !== canvas.current) return; e.preventDefault(); if (field.current) keys.current?.focus({ preventScroll: true }); field.current = false; }; p.addEventListener('touchend', end, { passive: false }); return () => p.removeEventListener('touchend', end); }, [yours, big]);
  // A page with nothing to type in, after a sign-in for one, gets the whole phone screen back.
  const none = !on.boxes.length; useEffect(() => { if (yours && none && matchMedia('(pointer: coarse)').matches) keys.current?.blur(); }, [yours, none]);
  // React adds wheel listeners that can't stop the panel from scrolling, so this one is added by hand.
  useEffect(() => { const p = port.current; if (!p || !yours) return; const w = (e: WheelEvent) => { e.preventDefault(); const k = e.deltaMode === 1 ? 30 : 1; send({ m: 'wheel', x: Math.round(e.deltaX * k), y: Math.round(e.deltaY * k) }); }; p.addEventListener('wheel', w, { passive: false }); return () => p.removeEventListener('wheel', w); }, [yours, big]);
  const key = (e: React.KeyboardEvent) => { if (!yours || e.nativeEvent.isComposing) return; e.stopPropagation(); const cmd = e.metaKey || e.ctrlKey;
    if (cmd && /^[acxzy]$/i.test(e.key)) { e.preventDefault(); send({ m: 'key', k: `Control+${e.key.toLowerCase()}` }); }
    else if (!cmd && SPECIAL.test(e.key)) { e.preventDefault(); send({ m: 'key', k: e.shiftKey && /^(Tab|Arrow|Home|End)/.test(e.key) ? `Shift+${e.key}` : e.key }); } };
  const typed = (el: HTMLTextAreaElement) => { const v = el.value; if (!v.includes(EMPTY) && !v) send({ m: 'key', k: 'Backspace' }); else { const s = v.replaceAll(EMPTY, ''); if (s) send({ m: 'text', t: s }); } el.value = EMPTY; el.setSelectionRange(1, 1); };

  if (gone && !t) return <div className="prop"><div className="small mute">{gone}</div></div>;
  if (!t) return <div className="prop"><span className="spinner" /></div>;
  const steps = t.steps, shown = all ? steps : steps.slice(-4), now = on.url || t.url, site = place(now), dead = open && on.dead && on.dead !== 'left' ? on.dead : '', wall = open && !dead && on.wall, a = t.ask;
  const own = (u: string, cls = 'ghost') => <a className={`btn sm ${cls}`} href={u} target="_blank" rel="noopener noreferrer">Open in my own browser</a>;
  const state = t.status === 'starting' ? 'Opening the browser' : t.status === 'closed' ? 'Browser closed' : yours ? 'You have the browser' : t.need || a ? `${AGENT} is waiting for you` : dead ? 'The page didn’t load' : t.answer ? 'Done. The browser is still open' : `${AGENT} is using the browser`;
  const asks = a && open && <div className="lv-ask" role="alertdialog" aria-label={`${AGENT} is asking`}><div className="small">{a.kind === 'type' ? <>{AGENT} wants to type this on <b>{site}</b>:<span className="lv-said">{a.text}</span></> : a.kind === 'open' ? <>{AGENT} wants to open <b>{a.text}</b>. Opening it may change something.</> : <>{AGENT} wants to press <b>{a.text}</b> on <b>{a.site || site}</b>. It may send, buy, book or save something.</>}</div>
    <div className="row" style={{ gap: 8 }}><button className="btn sm primary" disabled={!!busy} onClick={() => call('yes', '/answer', { yes: true, ask: a })}>{a.kind === 'type' ? 'Yes, type it' : a.kind === 'open' ? 'Yes, open it' : 'Yes, press it'}</button><button className="btn sm ghost" disabled={!!busy} onClick={() => call('no', '/answer', { yes: false, ask: a })}>No</button></div>
    {a.roam && <div className="lv-roam"><button className="btn sm ghost" disabled={!!busy} onClick={() => call('site', '/answer', { yes: true, site: true, ask: a })}>Let him open pages on {a.roam}</button><span className="tiny mute">For this job only. He still asks before he presses a button, types, sends, buys, saves or changes anything.</span></div>}</div>;
  const needs = open && !yours && t.need && <div className="lv-ask small" role="status">{t.need === 'signin' ? `This page wants a sign-in, a code or a card, so it isn’t shown to ${AGENT}. Take over, do that part, then give it back.` : `${t.need.replace(/[.\s]+$/, '')}. Take over, then give it back.`}</div>;
  const roams = open && t.roam && <div className="lv-roam on small"><span>{AGENT} can open pages on <b>{t.roam}</b> for this job.</span><button className="btn sm ghost" disabled={!!busy} onClick={() => call('roam', '/roam')}>Ask me again</button></div>;
  const screen = <div className={`lv ${big ? 'big' : ''}`}>
    <div className="lv-bar"><span className="lv-at" title={now}>{site}</span>
      <div className="lv-do">
        {open && (yours ? <><button className="btn sm ghost lv-touch" onClick={() => keys.current?.focus()}>Keyboard</button><button className="btn sm ghost" onClick={() => send({ m: 'back' })}>Back</button><button className="btn sm primary" disabled={!!busy} onClick={() => call('give', '/control', { who: 'osmo' })}>Give it back</button></> : !dead && <button className="btn sm primary" disabled={!!busy} onClick={take}>Take over</button>)}
        {open && big && <button className="btn sm ghost lv-touch" aria-pressed={zoom} onClick={() => setZoom(z => !z)}>{zoom ? 'Fit' : 'Zoom in'}</button>}
        {open && <button className="btn sm ghost" onClick={() => setBig(b => !b)}>{big ? 'Smaller' : 'Larger'}</button>}
        <button className={`btn sm ${t.answer ? 'ghost' : 'danger'}`} disabled={busy === 'close'} onClick={() => call('close', '/close')}>{t.answer ? 'Close browser' : 'Stop'}</button>
      </div></div>
    {big && t.warn && <div className="lk-warn lv-pad">A page here has words on it written to give an AI orders. {AGENT} was not shown them.</div>}
    {big && (asks || needs || roams) && <div className="lv-pad">{asks}{needs}{roams}</div>}
    {wall && <div className="lv-roam on small lv-pad" role="status"><span><b>{site}</b> is checking for robots and may not let this browser in.</span>{own(now)}</div>}
    <div className={`lv-port ${dead ? 'dead' : ''} ${yours ? 'yours' : ''} ${zoom ? 'zoom' : ''} ${typing ? 'typing' : ''} ${tall ? 'tall' : ''}`} ref={port}>
      <canvas ref={hold} width={W} height={H} role="img" aria-label={`The browser, on ${site}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { finger.current = null; }} onContextMenu={e => { if (yours) e.preventDefault(); }} />
      {dead && <div className="lv-dead" role="alert"><b>{site || 'That page'} {dead === 'site' ? 'can’t be opened here' : 'didn’t load'}</b><span className="small">{DEAD[dead] ?? DEAD.other}</span>
        <div className="row" style={{ gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>{dead !== 'site' && <button className="btn sm primary" disabled={!!busy} onClick={() => call('retry', '/retry')}>{busy === 'retry' ? 'Trying…' : 'Try again'}</button>}{web(now) && own(now, dead === 'site' ? 'primary' : 'ghost')}</div></div>}
      {!seen && !dead && <div className="lv-wait small mute"><span className="spinner" /> Opening, about ten seconds</div>}
      {yours && <textarea ref={el => { keys.current = el; if (el && !el.value) el.value = EMPTY; }} className="lv-keys" aria-label="Type into the browser" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} data-1p-ignore data-lpignore="true" onKeyDown={key} onKeyUp={e => e.stopPropagation()} onInput={e => { if (!(e.nativeEvent as InputEvent).isComposing) typed(e.currentTarget); }} onCompositionEnd={e => typed(e.currentTarget)} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} />}
    </div>
    <div className="lv-foot tiny mute">{yours ? `${AGENT} can’t see the page or what you type while you have it.` : open ? 'Only you can see this. It closes after five quiet minutes, or two after you leave.' : ''}</div>
  </div>;
  return <div className="prop lv-card" aria-label="Live browser">
    <div className="prop-h"><span className="eyebrow">{t.status === 'ready' ? 'A browser you can watch' : state}</span>{going && !yours && !a && !t.need && !t.answer && <span className="spinner" />}</div>
    {other && <div className="lv-ask small" role="alert">You already have a browser open, maybe on another screen. Opening this one closes it, and any sign-in in it.<div><button className="btn sm primary" disabled={!!busy} onClick={() => call('start', '/start', { phone: phone(), swap: true })}>{busy ? 'Opening…' : 'Close it and open this one'}</button></div></div>}
    {t.status === 'ready' && !other && <><div className="small">{AGENT} will start at <b>{place(t.url)}</b> and do this while you watch. You can take over at any moment.</div><div className="tiny mute">It asks you before it sends, buys, books or saves anything, and never sees a page where you sign in or pay.</div><div><button className="btn sm primary" disabled={!!busy} onClick={() => call('start', '/start', { phone: phone() })}>{busy ? 'Opening…' : 'Open the browser'}</button></div></>}
    {!big && asks}{!big && needs}{!big && roams}
    {going && (big ? createPortal(screen, document.body) : screen)}
    {t.warn && !big && <div className="lk-warn">A page here has words on it written to give an AI orders. {AGENT} was not shown them.</div>}
    {!!steps.length && <div className="pc-steps">{steps.length > shown.length && <button className="btn sm ghost" onClick={() => setAll(true)}>Show all {steps.length} steps</button>}{shown.map((s, i) => <div key={steps.length - shown.length + i} className={`pc-step small ${s.state === 'no' ? 'denied' : 'done'}`}><span aria-hidden="true">{s.state === 'no' ? '–' : '✓'}</span><span>{s.what}{s.state === 'asked' && /^(Typing|Pressing|Opening) /.test(s.what) ? ': you said yes' : s.state === 'no' && /^(Typing|Pressing|Opening) /.test(s.what) ? ': you said no' : ''}</span></div>)}</div>}
    {t.answer && <div className="pc-answer" role="status" ref={said}>{md(t.answer)}</div>}
    {t.status === 'closed' && t.why && <div className="small mute">{t.why}</div>}
    {t.status === 'closed' && <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}><button className="btn sm primary" disabled={!!busy} onClick={again}>{busy === 'again' ? 'Opening…' : 'Open it again'}</button>{web(t.url) && own(t.url)}</div>}
  </div>;
}
