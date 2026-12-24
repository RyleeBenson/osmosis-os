// The way in to custom views from the screens people open every day (Rylee, 2026-12-16): an "Add a custom view" button on Home
// and on the Dashboard, the owner's switch in the same place, and the saved views drawn right there.
// The views themselves: pages/Custom.tsx and worker/src/ops/custom.ts.
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { Link } from './ui';
import { useMeta, can } from './ops';
import { Modal } from './pages/Projects';
import { ExpBadge, Terms, ViewDraft } from './pages/Custom';
import { ViewRender } from './viewrender';
import { PRODUCT } from '../../worker/src/brand';

export type SavedView = { id: string; name: string; status: string; category_id: string | null };
/** The saved views changed. With an id, that one is the view Home shows. */
export const viewsChanged = (show?: string) => { if (show) keepPick(show); dispatchEvent(new CustomEvent('own-views', { detail: show })); };
/** Put a saved view on this person's own dashboard: the first one they have, or a first one made from the suggested cards. */
export async function addToDashboard(id: string, name: string) {
  const d = await api('/api/dash'), mine = d.dashboards.find((x: any) => !x.readOnly);
  const widget = { id: `w${Date.now().toString(36)}`, type: 'own_view', title: name.slice(0, 60), size: 'l', settings: { view: id } };
  if (mine) await api(`/api/dash/${mine.id}`, { method: 'PUT', json: { name: mine.name, widgets: [...mine.widgets, widget] } });
  else await api('/api/dash', { method: 'POST', json: { mode: d.mode, name: 'My dashboard', widgets: [...d.suggested, widget] } });
}
/** The saved views this person can open, newest first. Null while loading; empty when they have none or the screen is not theirs. */
export function useSavedViews() {
  const { meta } = useMeta(); const may = can(meta, 'custom'); const [v, setV] = useState<SavedView[] | null>(null);
  useEffect(() => {
    if (!may) { setV([]); return; }
    const load = () => api('/api/ops/custom').then(r => setV(r.experimental.on ? r.views.filter((x: SavedView) => x.status === 'on') : [])).catch(() => setV([]));
    load(); addEventListener('own-views', load); return () => removeEventListener('own-views', load);
  }, [may]);
  return v;
}

export function AddViewButton({ onSaved, className = 'btn ghost' }: { onSaved?: (id: string, name: string) => void; className?: string }) {
  const { meta } = useMeta(); const [open, setOpen] = useState(false);
  if (!can(meta, 'custom.build')) return null;
  return <><button type="button" className={className} onClick={() => setOpen(true)}>Add a custom view</button>{open && <AddView onClose={() => setOpen(false)} onSaved={(id, name) => { setOpen(false); viewsChanged(); onSaved?.(id, name); }} />}</>;
}

/** Owners only, and only where the builder is on: the way in to having Ops build something new (/build). */
export function BuildToolButton() { const { meta } = useMeta(); return meta?.builder ? <Link to="/build" className="btn ghost">Build a tool</Link> : null; }

function AddView({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string, name: string) => void }) {
  const [d, setD] = useState<any>(null), [err, setErr] = useState('');
  const load = () => api('/api/ops/custom').then(setD).catch(e => setErr(e.message));
  useEffect(() => { load(); }, []);
  const x = d?.experimental, ready = x?.on && x.accepted === x.terms;
  if (d?.isOwner && !ready) return <Terms again={x.on} onClose={onClose} onOn={load} />;
  return <Modal title="Add a custom view" onClose={onClose}>
    {err ? <p className="small" role="alert">{err}</p> : !d ? <p className="small mute">Loading</p>
      : !ready ? <p className="small" style={{ margin: 0 }}>An owner turns custom views on once for the whole company. Ask an owner to press Add a custom view on their Home screen.</p>
        : <><ViewDraft shareable={d.shareable} onSaved={onSaved} /><p className="tiny mute" style={{ margin: 0 }}>Need a new list, a calculator or something else? <Link to="/custom">Build with {PRODUCT}</Link></p></>}
  </Modal>;
}

/** One saved view, drawn where it is asked for, from what this person can open. */
export function OwnView({ id }: { id: string }) {
  const [d, setD] = useState<any>(null), [err, setErr] = useState('');
  useEffect(() => { let live = true; setD(null); setErr(''); api(`/api/ops/custom/views/${encodeURIComponent(id)}`).then(r => live && setD(r)).catch(e => live && setErr(e.message)); return () => { live = false; }; }, [id]);
  if (err) return <p className="small mute" style={{ margin: 0 }}>{err}</p>;
  if (!d) return <p className="small mute" style={{ margin: 0 }}>Loading</p>;
  if (!d.experimental || d.view.status !== 'on') return <p className="small mute" style={{ margin: 0 }}>{d.experimental ? 'This view is turned off.' : 'Custom views are off for your company. An owner can turn them on.'}</p>;
  return <><ViewRender spec={d.view.spec} sources={d.sources} /><div className="own-foot"><ExpBadge /><Link to={`/custom/view/${id}`} className="small">Open the view</Link></div></>;
}

const KEY = 'home-view';
const readPick = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
const keepPick = (id: string) => { try { localStorage.setItem(KEY, id); } catch { /* this visit only */ } };
/** Home: one row naming every view across the company's records. Pick one and it is drawn under the row; this device remembers.
 *  Nothing is drawn until someone picks, so what needs a decision today stays near the top. A view just made is picked for them. */
export function HomeViews({ fresh }: { fresh?: string }) {
  const views = useSavedViews(), [pick, setPick] = useState(readPick), box = useRef<HTMLElement>(null);
  const set = (id: string) => { setPick(id); keepPick(id); };
  useEffect(() => { const f = (e: Event) => { const id = (e as CustomEvent).detail; if (id) setPick(id); }; addEventListener('own-views', f); return () => removeEventListener('own-views', f); }, []);
  const list = (views ?? []).filter(v => !v.category_id), there = !!fresh && list.some(v => v.id === fresh);
  useEffect(() => { if (!there) return; set(fresh!); requestAnimationFrame(() => box.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })); }, [there, fresh]);
  if (!list.length) return null;
  const on = list.find(v => v.id === pick);
  return <section className="sheet own-views" aria-label="Your views" ref={box}>
    <div className="own-row"><h2>Your views</h2>{list.slice(0, 8).map(v => <button key={v.id} type="button" className={`own-pick ${v.id === pick ? 'on' : ''}`} aria-pressed={v.id === pick} onClick={() => set(v.id === pick ? '' : v.id)}>{v.name}</button>)}{list.length > 8 && <Link to="/custom" className="small">All {list.length}</Link>}</div>
    {on && <div className="sheet-b own-drawn"><OwnView id={on.id} /></div>}
  </section>;
}
