// Pages OSMO opened on the web, with a picture of each (worker/src/ops/looker.ts): as they come in, under the answer, and large.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from './api';
import { toastErr } from './ui';
import { AGENT } from '../../worker/src/brand';

export interface Shot { id: string; url: string; title: string; status: string; why: string; warn: string; frames?: { on: string; down: number }[] }
const pic = (s: Shot, which = 'top') => `/api/ops/looks/${s.id}/${which}`;
const place = (u: string) => { try { const x = new URL(u); return x.host.replace(/^www\./, '') + (x.pathname === '/' ? '' : x.pathname.replace(/\/$/, '')); } catch { return u; } };
const WARN = `This page has words on it written to give an AI orders. ${AGENT} was not shown them, and did not use this page.`;

function Frame({ s, open }: { s: Shot; open?: () => void }) {
  const [bad, setBad] = useState(false);
  const inside = s.status === 'done' ? bad ? <span className="lk-no">This picture is gone. They are kept 30 days.</span> : <img src={pic(s)} alt={`Screenshot of ${s.title || place(s.url)}`} loading="lazy" onError={() => setBad(true)} />
    : s.status === 'opening' ? <span className="lk-no"><span className="spinner" />Opening</span> : <span className="lk-no">{s.status === 'stopped' ? 'Stopped' : `This site ${s.why || 'did not open'}`}</span>;
  return <figure className={`lk ${s.status}`}>
    {open && !bad ? <button className="lk-pic" onClick={open} aria-label={`See ${s.title || place(s.url)} large`}>{inside}</button> : <div className="lk-pic">{inside}</div>}
    <figcaption>{s.title && <b title={s.title}>{s.title}</b>}<a href={s.url} target="_blank" rel="noopener noreferrer" title={s.url}>{place(s.url)}</a>{s.warn && <span className="lk-warn" role="note">{WARN}</span>}</figcaption>
  </figure>;
}

function Large({ list, at, set, close }: { list: Shot[]; at: number; set: (n: number) => void; close: () => void }) {
  const s = list[at], [see, setSee] = useState<'top' | 'all' | 'down'>('top'), box = useRef<HTMLDivElement>(null), shut = useRef<HTMLButtonElement>(null);
  const step = (n: number) => { set((at + n + list.length) % list.length); setSee('top'); };
  useEffect(() => { const was = document.activeElement as HTMLElement | null; shut.current?.focus(); return () => was?.focus?.(); }, []);
  useEffect(() => { box.current?.scrollTo(0, 0); }, [at, see]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); } else if (e.key === 'ArrowRight' && list.length > 1) step(1); else if (e.key === 'ArrowLeft' && list.length > 1) step(-1);
      else if (e.key === 'Tab') { const f = [...document.querySelectorAll<HTMLElement>('.lk-large button, .lk-large a')]; const i = f.indexOf(document.activeElement as HTMLElement); e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus(); }
    };
    document.addEventListener('keydown', key, true); return () => document.removeEventListener('keydown', key, true);
  });
  return createPortal(<div className="lk-large" role="dialog" aria-modal="true" aria-label={s.title || place(s.url)}>
    <div className="lk-bar"><div className="lk-who"><b>{s.title}</b><a href={s.url} target="_blank" rel="noopener noreferrer">{place(s.url)}</a></div>
      <div className="lk-do">{list.length > 1 && <><button className="btn sm ghost" onClick={() => step(-1)}>Back</button><span className="tiny mute">{at + 1} of {list.length}</span><button className="btn sm ghost" onClick={() => step(1)}>Next</button></>}
        {([['top', 'Top of the page'], ['all', 'Whole page'], ...(s.frames?.length ? [['down', 'Scrolling']] : [])] as ['top' | 'all' | 'down', string][]).map(([k, w]) => <button key={k} className="btn sm ghost" aria-pressed={see === k} onClick={() => setSee(k)}>{w}</button>)}<button ref={shut} className="btn sm ghost lk-shut" onClick={close}>Close</button></div></div>
    {s.warn && <div className="lk-warn" role="note">{WARN}</div>}
    <div className="lk-view" ref={box} onClick={e => { if (e.target === e.currentTarget) close(); }}>{see === 'down' ? <div className="lk-down">{['computer', 'phone'].map(on => { const mine = (s.frames ?? []).map((f, i) => ({ ...f, i })).filter(f => f.on === on); return mine.length > 0 && <section key={on}><h3>On a {on}</h3><div className={`lk-row ${on}`}>{mine.map(f => <figure key={f.i}><img src={pic(s, `f${f.i}`)} loading="lazy" alt={`${s.title || place(s.url)} on a ${on}, ${f.down}% of the way down`} /><figcaption>{f.down === 0 ? 'Top' : f.down >= 99 ? 'Bottom' : `${f.down}% down`}</figcaption></figure>)}</div></section>; })}</div>
      : <img key={`${s.id}${see}`} src={pic(s, see)} alt={`Screenshot of ${s.title || place(s.url)}`} />}</div>
  </div>, document.body);
}

/** Under the answer: what he looked at, each with its name and address. */
export function Looks({ list }: { list: Shot[] }) {
  const [at, setAt] = useState(-1);
  return <section className="lks" aria-label="Pages looked at"><div className="lks-g">{list.map((s, i) => <Frame key={s.id} s={s} open={() => setAt(i)} />)}</div>
    {at >= 0 && <Large list={list} at={at} set={setAt} close={() => setAt(-1)} />}</section>;
}

/** While he looks: each page as it opens, with Stop. */
export function Looking({ run }: { run: string }) {
  const [list, setList] = useState<Shot[]>([]), [stopping, setStopping] = useState(false);
  useEffect(() => {
    let off = false, t: ReturnType<typeof setTimeout>;
    const look = async () => { try { const r = await api(`/api/ops/looks/run/${run}`); if (!off) setList(r.looks ?? []); } catch { /* the answer still comes */ } if (!off) t = setTimeout(look, 1200); };
    look(); return () => { off = true; clearTimeout(t); };
  }, [run]);
  if (!list.length) return null;
  const going = list.some(s => s.status === 'opening'), done = list.filter(s => s.status === 'done').length;
  async function stop() { setStopping(true); try { await api(`/api/ops/outside/run/${run}/stop`, { method: 'POST', json: {} }); } catch (e: any) { toastErr(e.message); setStopping(false); } }
  return <div className="prop lks" role="status" aria-live="polite" aria-label="Pages being looked at">
    <div className="prop-h"><span className="eyebrow">{going ? `${AGENT} is opening ${list.length === 1 ? 'a page' : `${list.length} pages`}` : `Looked at ${done} page${done === 1 ? '' : 's'}`}</span></div>
    <div className="lks-g">{list.map(s => <Frame key={s.id} s={s} />)}</div>
    {going && <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 }}><button className="btn sm danger" disabled={stopping} onClick={stop}>{stopping ? 'Stopping…' : 'Stop'}</button><span className="tiny mute">Looking only. Nothing is typed, sent or bought.</span></div>}
  </div>;
}
