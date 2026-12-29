// A 3D scene OSMO makes (worker/src/ops/scenes): what he is doing, then the picture, and under it everything that can be done with it: say what to change,
// get it at full quality, have it move, download it. The same card in Ask and on the Scenes page. Every version stays; a change makes a new one.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { Link, toastErr } from './ui';
import { AGENT } from '../../worker/src/brand';

interface Version { n: number; ask: string; says: string; seconds: number; moves: boolean; full: boolean; film: boolean; blend: boolean; created_at: string; minutes?: number; drawing?: { status: string; says: string; going: boolean; again: boolean; ahead?: number; minutes?: number; done: number; of: number } }
export interface Scene { id: string; name: string; shape: 'wide' | 'tall' | 'square'; status: 'working' | 'ready' | 'stopped'; work: string; want: string; doing: string; why: string; live: number; films: boolean; versions: Version[] }
/** A guess at a wait, said as one: to the nearest five minutes, then to the half hour. */
export const roughly = (m: number) => m < 8 ? 'a few minutes' : m < 90 ? `about ${Math.round(m / 5) * 5} minutes` : `about ${Math.round(m / 30) / 2} hours`;
export const WHERE = 'Videos are drawn on a computer in the United States.';
const waits = (d: NonNullable<Version['drawing']>) => {
  const left = roughly(d.minutes ?? 45);
  if (d.status === 'drawing') return `${d.done} of ${d.of} frames, ${left} left. You can close this.`;
  if (d.status === 'starting') return `Ready in ${left}. You can close this.`;
  return d.ahead ? `${d.ahead === 1 ? '1 video is' : `${d.ahead} videos are`} ahead of it. Ready in ${left}. You can close this.` : `It’s next. It starts when a graphics card is free, then takes ${left}. You can close this.`;
};
/** Asked before the next one, once a day has used a lot (worker CHECK_USD). */
export function KeepGoing({ says, busy, yes, no }: { says: string; busy: boolean; yes: () => void; no: () => void }) {
  return <div className="sc-now small" role="alert"><span>{says}</span><button type="button" className="btn sm" disabled={busy} onClick={yes}>Keep going</button><button type="button" className="btn sm ghost" onClick={no}>Not now</button></div>;
}
const RATIO = { wide: '16 / 9', tall: '9 / 16', square: '1 / 1' };

export function SceneCard({ id, page, gone }: { id: string; page?: boolean; gone?: () => void }) {
  const [s, setS] = useState<Scene | null>(null), [lost, setLost] = useState(''), [at, setAt] = useState(0), [say, setSay] = useState(''), [busy, setBusy] = useState(''), [sure, setSure] = useState(false), [more, setMore] = useState<{ says: string; go: () => Promise<unknown> } | null>(null), box = useRef<HTMLTextAreaElement | null>(null);
  const url = `/api/ops/scenes/${id}`, going = !s || s.status === 'working' || s.versions.some(v => v.drawing?.going), newest = useRef(0);
  const load = useCallback(async () => {
    try { const { scene } = await api<{ scene: Scene }>(url), top = scene.versions.at(-1)?.n ?? 0; if (top > newest.current) { newest.current = top; setAt(scene.live); } setS(scene); setLost(''); }
    catch (e: any) { if (e.status === 404 || e.status === 403) setLost(e.status === 404 ? 'This scene was removed.' : e.message); }
  }, [url]);
  useEffect(() => { load(); if (!going) return; const h = setInterval(load, 2500); return () => clearInterval(h); }, [load, going]);
  const post = async (what: string, path: string, json: any = {}, then?: () => void): Promise<boolean> => { setBusy(what); setMore(null); try { await api(`${url}${path}`, { method: 'POST', json }); then?.(); await load(); return true; } catch (e: any) { if (e.data?.more) setMore({ says: e.message, go: () => post(what, path, { ...json, more: true }, then) }); else toastErr(e.message); return false; } finally { setBusy(''); } };
  if (lost) return <div className="prop"><div className="small mute">{lost}</div></div>;
  if (!s) return <div className="prop"><span className="spinner" /></div>;

  const working = s.status === 'working', v = s.versions.find(x => x.n === at) ?? s.versions.at(-1), file = (what: string) => `${url}/file/${v!.n}/${what}`, d = v?.drawing;
  const change = async () => { const ask = say.trim(); if (!ask || working) return; if (v && v.n !== s.live && !await post('use', '/use', { n: v.n })) return; await post('change', '/change', { ask }, () => setSay('')); };
  const moveIt = () => { setSay(t => t.trim() ? t : 'Make it move: '); box.current?.focus(); };
  const line = working ? <div className="sc-now small" role="status"><span className="spinner" /><span><b>{s.doing || 'Getting ready'}</b><span className="mute"> {s.work === 'full' ? 'About two minutes.' : 'Usually 5 to 10 minutes. You can close this: it keeps going.'}</span></span><button className="btn sm ghost" disabled={!!busy} onClick={() => post('stop', '/stop')}>Stop</button></div> : null;
  return <div className={`prop sc ${page ? 'page' : ''}`} aria-label={s.name || '3D scene'}>
    <div className="prop-h"><span className="eyebrow">3D scene</span>{!page && s.versions.length > 0 && <Link to={`/scenes/${s.id}`} className="tiny">Open</Link>}</div>
    {s.name && <div className="prop-what"><b>{s.name}</b></div>}
    {v ? <div className={`sc-pic ${s.shape}`} style={{ aspectRatio: RATIO[s.shape] }}>
      {v.film ? <video key={v.n} src={file('film')} poster={file('look')} controls loop muted playsInline preload="metadata" aria-label={`${s.name}, version ${v.n}, video`} />
        : <a href={file(v.full ? 'full' : 'look')} target="_blank" rel="noreferrer" aria-label="Open the picture on its own"><img key={v.n} src={file('look')} alt={v.says || s.name} /></a>}
    </div> : working ? <div className={`sc-pic sc-wait ${s.shape}`} style={{ aspectRatio: RATIO[s.shape] }}><span className="small">{AGENT} looks at every picture himself and fixes it before you see it.</span></div> : null}
    {line}
    {d && <div className="sc-now small" role="status">{d.going && <span className="spinner" />}<span><b>{d.says}</b>{d.going && <span className="mute"> {waits(d)}</span>}</span>{d.going ? !working && <button className="btn sm ghost" disabled={!!busy} onClick={() => post('stop', '/stop')}>Stop</button> : d.status === 'failed' && d.again && !working && <button className="btn sm" disabled={!!busy} onClick={() => post('film', '/film', { n: v!.n })}>Try again</button>}</div>}
    {!working && s.why && <div className="sc-now small" role="status"><span>{s.why}</span>{s.want && <button className="btn sm" disabled={!!busy} onClick={() => post('again', '/again')}>Try again</button>}</div>}
    {more && <KeepGoing says={more.says} busy={!!busy} yes={more.go} no={() => setMore(null)} />}
    {v?.says && <div className="small">{v.says}</div>}
    {s.versions.length > 1 && <div className="sc-old" role="group" aria-label="Versions">{s.versions.map(x => <button key={x.n} className={x.n === v?.n ? 'on' : ''} aria-pressed={x.n === v?.n} title={x.ask} onClick={() => setAt(x.n)}><img src={`${url}/file/${x.n}/look`} alt="" loading="lazy" style={{ aspectRatio: RATIO[s.shape] }} /><span className="tiny">{x.n}{x.n === s.live ? ', in use' : ''}</span></button>)}</div>}
    {v && v.n !== s.live && !working && <div className="row wrap" style={{ gap: 8 }}><button className="btn sm" disabled={!!busy} onClick={() => post('use', '/use', { n: v.n })}>Go back to this one</button><span className="tiny mute">The others stay here.</span></div>}
    {v && !working && <form className="sc-say" onSubmit={e => { e.preventDefault(); change(); }}>
      <textarea ref={box} className="input" rows={2} value={say} maxLength={4000} aria-label="What to change" placeholder="Say what to change: make it night, move the camera lower" onChange={e => setSay(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); change(); } }} />
      <button className="btn sm primary" disabled={!say.trim() || !!busy}>{busy === 'change' ? 'Starting…' : 'Change it'}</button></form>}
    {v && <div className="row wrap sc-do" style={{ gap: 8 }}>
      {!working && !v.full && !v.moves && <button className="btn sm" disabled={!!busy} onClick={() => post('full', '/full', { n: v.n })}>Full quality</button>}
      {!working && s.films && !v.moves && <button className="btn sm" disabled={!!busy} onClick={moveIt}>Make it move</button>}
      {!working && s.films && v.moves && !v.film && !d && <button className="btn sm" disabled={!!busy} onClick={() => post('film', '/film', { n: v.n })}>Make the video</button>}
      {v.film && <a className="btn sm" href={file('film')} download={`${s.name || 'Scene'} ${v.n}.mp4`}>Download video</a>}
      <a className="btn sm ghost" href={file(v.full ? 'full' : 'look')} download={`${s.name || 'Scene'} ${v.n}.${v.full ? 'png' : 'jpg'}`}>Download picture</a>
      {v.blend && <a className="btn sm ghost" href={file('blend')} download={`${s.name || 'Scene'} ${v.n}.blend`}>Blender file</a>}
    </div>}
    {v && !working && !d && v.moves && !v.film && s.films && <div className="tiny mute">The video takes {roughly(v.minutes ?? 45)} once it starts. {WHERE}</div>}
    {page && !working && <div className="row wrap" style={{ gap: 8, justifyContent: 'flex-end', alignItems: 'center' }}>{sure ? <span className="row wrap" style={{ gap: 8 }}><span className="small">Remove every version and file for good?</span><button className="btn sm danger" disabled={!!busy} onClick={async () => { if (await post('remove', '/remove')) gone?.(); }}>Remove</button><button className="btn sm ghost" onClick={() => setSure(false)}>Keep it</button></span> : <button className="btn sm ghost" onClick={() => setSure(true)}>Remove</button>}</div>}
  </div>;
}
