// Dashboards a person builds (docs/history/TIERS-PLAN.md). Inside a company: the company's own vehicles and people, plus market
// widgets (activity, operators, headlines, write-ups, share prices) the plan and role allow; outside a company, market only. Each widget reads an API that already
// checks plan, mode and role on the server; the builder only offers widgets the server says you can add.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, fmtInt, when } from '../api';
import { toast, Link, toastErr } from '../ui';
import { useMeta } from '../ops';
import { makeMap, maplibregl } from '../map';
import { AddViewButton, BuildToolButton, OwnView, useSavedViews } from '../ownviews';

interface Widget { id: string; type: string; title: string; size: 's' | 'm' | 'l'; settings: Record<string, string> }
interface Dash { id: string; name: string; mode: string; widgets: Widget[]; shared_role?: string | null; readOnly?: boolean }
interface CatalogItem { type: string; label: string; settings: string[]; view?: string }
interface DashData { mode: 'market' | 'team'; plan: string; max: number; canBuild: boolean; canShare: boolean; catalog: CatalogItem[]; dashboards: Dash[]; shared: Dash[]; suggested: Widget[] }

/** Close a panel with the Escape key. */
export function useEscape(onClose: () => void) {
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, [onClose]);
}

// Plain labels (Rylee's review, finding 1b: "what does location and only this state even mean?").
const SETTING_LABEL: Record<string, string> = { days: 'How far back', area: 'Only this area (town, field or address)', q: 'Only headlines about', symbols: 'Share prices to show (ticker symbols, comma separated)', yard: 'Which location', status: 'Show only' };
const STATUS_CHOICES: Record<string, [string, string][]> = {
  fleet: [['', 'Everything'], ['on a job', 'On a job'], ['booked later', 'Booked later today'], ['free', 'Free'], ['in the shop', 'In the shop']],
  people: [['', 'Everyone'], ['on shift', 'On shift now'], ['booked today', 'Booked today'], ['check-in overdue', 'Check-in overdue'], ['not booked', 'Not booked'], ['off', 'Off today']],
};
const DAYS_CHOICES: [string, string][] = [['', 'Last 7 days'], ['14', 'Last 14 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days']];
const STATE_PILL: Record<string, string> = { 'on a job': 'blue', 'booked later': '', free: 'green', 'in the shop': 'amber', 'on shift': 'blue', 'booked today': '', 'check-in overdue': 'red', 'done for the day': '', 'not booked': '', off: '' };

export default function Dashboards({ inExplore = false }: { inExplore?: boolean }) {
  const [d, setD] = useState<DashData | null>(null);
  const [err, setErr] = useState('');
  const [cur, setCur] = useState<string>('');
  const [edit, setEdit] = useState<Dash | null>(null);
  const [draft, setDraft] = useState<Dash | null>(null);   // what the editor has so far, shown live beside the panel
  const [hl, setHl] = useState<string | null>(null);        // the widget whose row the pointer is on in the editor
  const load = () => api<DashData>('/api/dash').then(x => { setD(x); setErr(''); setCur(c => c && [...x.dashboards, ...x.shared].some(y => y.id === c) ? c : (x.dashboards[0] ?? x.shared[0])?.id ?? ''); }).catch(e => setErr(e.message));
  useEffect(() => { load(); }, []);
  if (err) return <div className="sheet"><div className="empty"><h2 style={{ marginBottom: 6 }}>Dashboards</h2>{err}</div></div>;
  if (!d) return <div className="sheet"><div className="empty">Loading</div></div>;
  const all = [...d.dashboards, ...d.shared];
  const shown = all.find(x => x.id === cur) ?? null;
  const preview: Dash | null = (edit && draft) ?? shown ?? (d.suggested.length ? { id: '', name: 'Suggested', mode: d.mode, widgets: d.suggested } : null);

  async function save(x: Dash) {
    try {
      if (x.id) await api(`/api/dash/${x.id}`, { method: 'PUT', json: { name: x.name, widgets: x.widgets } });
      else { const r = await api('/api/dash', { method: 'POST', json: { mode: d!.mode, name: x.name, widgets: x.widgets } }); setCur(r.id); }
      setEdit(null); setDraft(null); toast('Dashboard saved.'); load();
    } catch (e: any) { toastErr(e.message); }
  }
  // A view made from here goes straight onto the dashboard on screen (or a first one, if only the suggestion is showing).
  const addView = (id: string, name: string) => {
    const base: Dash = shown && !shown.readOnly ? shown : { id: '', name: 'My dashboard', mode: d!.mode, widgets: d!.suggested };
    return save({ ...base, widgets: [...base.widgets, { id: `w${Date.now().toString(36)}`, type: 'own_view', title: name.slice(0, 60), size: 'l', settings: { view: id } }] });
  };
  async function remove(x: Dash) { if (!confirm(`Remove the dashboard "${x.name}"?`)) return; try { await api(`/api/dash/${x.id}`, { method: 'DELETE' }); setCur(''); load(); } catch (e: any) { toastErr(e.message); } }
  async function share(x: Dash, role: string | null) { try { await api(`/api/dash/${x.id}/share`, { method: 'POST', json: { role } }); toast(role ? `Everyone with the ${role} role now sees "${x.name}".` : 'No longer published.'); load(); } catch (e: any) { toastErr(e.message); } }

  return (
    <div className={`dash ${edit ? 'editing' : ''}`}>
      <div className="head">
        <div><h1>Dashboard</h1><p>{d.mode === 'team' ? 'Your vehicles, people and work, plus market activity if you use it. Pick what you see; everyone still sees only what their role allows.' : 'Facilities, activity, headlines and write-ups in one place.'}</p></div>
        <div className="row wrap">
          {all.length > 1 && <select className="input" aria-label="Pick a dashboard" value={cur} onChange={e => setCur(e.target.value)}>{all.map(x => <option key={x.id} value={x.id}>{x.name}{x.readOnly ? ' (published to you)' : ''}</option>)}</select>}
          {!edit && d.canBuild && d.mode === 'team' && <><AddViewButton onSaved={addView} /><BuildToolButton /></>}
          {!edit && d.canBuild && shown && !shown.readOnly && <button className="btn" onClick={() => setEdit(JSON.parse(JSON.stringify(shown)))}>Edit dashboard</button>}
          {!edit && d.canBuild && !shown && <button className="btn" onClick={() => setEdit({ id: '', name: 'My dashboard', mode: d.mode, widgets: JSON.parse(JSON.stringify(d.suggested)) })}>Edit dashboard</button>}
          {!edit && d.canBuild && shown && d.dashboards.length < (d.max ?? 20) && <button className="btn ghost" onClick={() => setEdit({ id: '', name: 'New dashboard', mode: d.mode, widgets: [] })}>New dashboard</button>}
        </div>
      </div>
      {!edit && <DashHistory cur={cur} bump={JSON.stringify(d.dashboards.map(x => [x.id, x.name, x.widgets.length]))} onRestored={id => { load(); if (id) setCur(id); }} />}
      {shown && d.canShare && !shown.readOnly && (
        <div className="row small mute dash-share">Published to: <select className="input sm" aria-label="Publish to a role" value={shown.shared_role ?? ''} onChange={e => share(shown, e.target.value || null)}><option value="">Only me</option><option value="dispatcher">Schedulers</option><option value="office">Office</option><option value="sales">Sales</option><option value="field">Staff</option></select></div>
      )}
      {!shown && !edit && d.suggested.length > 0 && <p className="small mute">{d.canBuild ? 'A suggested layout. Edit it to add, remove or move widgets, then save it.' : 'A suggested layout. In the demo nothing is saved.'}</p>}
      {!preview ? <div className="sheet"><div className="empty">No dashboard has been published to your role yet. An owner can publish one.</div></div> : (
        <div className="dash-grid">
          {preview.widgets.length ? preview.widgets.map(w => <WidgetCard key={w.id + w.type} w={w} hl={hl === w.id} />) : <div className="sheet"><div className="empty">No widgets yet. Edit to add some.</div></div>}
        </div>
      )}
      {edit && <Builder dash={edit} catalog={d.catalog} suggested={d.suggested} onHover={setHl} onDraft={setDraft} onCancel={() => { setEdit(null); setDraft(null); }} onSave={save} onRemove={edit.id ? () => { remove(edit); setEdit(null); setDraft(null); } : undefined} inExplore={inExplore} />}
    </div>
  );
}

// The editor (brand spec C, review finding 1b): a panel beside the live dashboard. Drag a widget by its handle (or Alt+arrow on
// the handle), pick a size shape, set filters written as sentences, remove with undo, add from a gallery. Save only when changed.
const KIND_LINE: Record<string, string> = {
  market_totals: 'Facilities, licences, spuds and rigs in numbers', operators: 'Which operators are busiest, by area', activity: 'New wells in the last 7 days',
  news: 'Oil and gas headlines', writeups: 'Short AI write-ups of an area or operator, with sources', stocks: 'Share prices you pick',
  fleet_map: 'Where every vehicle is on the map', fleet: 'Every vehicle, what it is doing and its job', people: 'Everyone, on shift or off, and where they are booked',
  journeys: 'Teams on a trip and their next check-in', board: "Today's jobs in start order", approvals: 'Work orders waiting on the customer',
  safety: 'Hazard assessments and open safety reports', revenue: 'Revenue, money owed and past due', own_view: 'A view your company made',
};
const SIZES: [Widget['size'], string][] = [['s', 'Third'], ['m', 'Half'], ['l', 'Full']];
const sameDash = (a: Dash, b: Dash) => JSON.stringify([a.name, a.widgets]) === JSON.stringify([b.name, b.widgets]);

/** The words a setting shows as, in the chip and on the widget's header. */
function settingWords(type: string, k: string, v: string | undefined) {
  if (k === 'status') return (STATUS_CHOICES[type] ?? []).find(([x]) => x === (v ?? ''))?.[1] ?? v ?? '';
  if (k === 'days') return DAYS_CHOICES.find(([x]) => x === (v ?? ''))?.[1] ?? `Last ${v} days`;
  if (k === 'yard') return v || 'All locations';
  if (k === 'area') return v || 'Anywhere';
  if (k === 'q') return v || 'anything';
  if (k === 'symbols') return v || 'the usual list';
  return v ?? '';
}
const CHIP_LEAD: Record<string, (type: string) => string> = { yard: t => t === 'people' ? 'People at' : 'Vehicles at', status: () => 'Showing', area: () => 'Area', days: () => '', q: () => 'Headlines about', symbols: () => 'Prices for' };

function Chip({ w, k, onChange }: { w: Widget; k: string; onChange: (v: string) => void }) {
  const { meta } = useMeta();
  const v = w.settings[k] ?? '';
  const lead = CHIP_LEAD[k]?.(w.type) ?? (SETTING_LABEL[k] ?? k);
  const opts: [string, string][] | null = k === 'yard' ? [['', 'All locations'], ...(meta?.yards ?? []).map(y => [y.name, y.name] as [string, string])]
    : k === 'status' ? STATUS_CHOICES[w.type] ?? null : k === 'days' ? DAYS_CHOICES : null;
  if (k === 'yard' && (meta?.yards?.length ?? 0) < 2) return null;   // one location: nothing to choose
  const label = `${lead} ${settingWords(w.type, k, v)}`.trim();
  return (
    <label className={`dchip ${v ? 'set' : ''}`} title={SETTING_LABEL[k]}>
      {lead && <span className="dchip-l">{lead}</span>}
      {opts ? <select aria-label={`${w.title}: ${SETTING_LABEL[k] ?? k}, now ${label}`} value={v} onChange={e => onChange(e.target.value)}>{opts.map(([x, l]) => <option key={x} value={x}>{l}</option>)}</select>
        : <input aria-label={`${w.title}: ${SETTING_LABEL[k] ?? k}`} value={v} maxLength={300} placeholder={settingWords(w.type, k, '')} size={Math.max(8, Math.min(22, (v || settingWords(w.type, k, '')).length + 1))} onChange={e => onChange(e.target.value)} />}
      {opts && <svg className="dchip-c" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>}
    </label>
  );
}

function Builder({ dash, catalog: given, suggested, onCancel, onSave, onRemove, onDraft, onHover }: { dash: Dash; catalog: CatalogItem[]; suggested: Widget[]; onCancel: () => void; onSave: (d: Dash) => void; onRemove?: () => void; onDraft?: (d: Dash) => void; onHover?: (id: string | null) => void; inExplore?: boolean }) {
  const [x, setX0] = useState<Dash>(dash);
  const setX = (n: Dash) => { setX0(n); onDraft?.(n); };
  useEffect(() => { onDraft?.(dash); }, []);
  // Each saved view is its own tile to add.
  const mine = useSavedViews();
  const catalog = given.flatMap(c => c.type !== 'own_view' ? [c] : (mine ?? []).map(v => ({ ...c, label: v.name, view: v.id })));
  const [drag, setDrag] = useState<number | null>(null);
  // Long widget names wrap onto a second line instead of being cut off.
  const fit = (el: HTMLTextAreaElement | null) => { if (!el) return; el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 2}px`; };
  const [over, setOver] = useState<{ i: number; after: boolean } | null>(null);
  const [undo, setUndo] = useState<{ w: Widget; at: number } | null>(null);
  const [say, setSay] = useState('');
  const [preview, setPreview] = useState(false);   // phones: hide the panel to look at the dashboard
    const list = useRef<HTMLUListElement>(null);
  const changed = !sameDash(x, dash) || !dash.id;
  const close = () => { if (!sameDash(x, dash) && !confirm('Close without saving your changes?')) return; onHover?.(null); onCancel(); };
  useEscape(close);
  useEffect(() => { if (!undo) return; const t = setTimeout(() => setUndo(null), 6000); return () => clearTimeout(t); }, [undo]);
  const set = (i: number, patch: Partial<Widget>) => setX({ ...x, widgets: x.widgets.map((w, j) => j === i ? { ...w, ...patch } : w) });
  const moveTo = (from: number, to: number) => {
    const ws = [...x.widgets]; const [w] = ws.splice(from, 1); const at = Math.max(0, Math.min(ws.length, to)); ws.splice(at, 0, w); setX({ ...x, widgets: ws });
    setSay(`${w.title}, moved to position ${at + 1} of ${ws.length}`);
    return at;
  };
  const remove = (i: number) => { const w = x.widgets[i]; setX({ ...x, widgets: x.widgets.filter((_, j) => j !== i) }); setUndo({ w, at: i }); onHover?.(null); setSay(`Removed ${w.title}`); };
  const restore = () => { if (!undo) return; const ws = [...x.widgets]; ws.splice(Math.min(undo.at, ws.length), 0, undo.w); setX({ ...x, widgets: ws }); setSay(`${undo.w.title} is back`); setUndo(null); };
  const add = (c: CatalogItem, at?: number) => {
    const w: Widget = { id: `w${Date.now().toString(36)}`, type: c.type, title: c.label.slice(0, 60), size: c.type === 'fleet_map' || c.view ? 'l' : 'm', settings: c.view ? { view: c.view } : {} };
    const ws = [...x.widgets]; const pos = at == null ? ws.length : Math.max(0, Math.min(ws.length, at)); ws.splice(pos, 0, w);
    setX({ ...x, widgets: ws }); setSay(pos === ws.length - 1 ? `Added ${c.label} at the end` : `Added ${c.label} at position ${pos + 1} of ${ws.length}`);
    // Scroll the dashboard to it and outline it for a moment.
    setTimeout(() => { const el = document.querySelector(`[data-wid="${w.id}"]`); if (el) window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - 120), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); onHover?.(w.id); setTimeout(() => onHover?.(null), 1200); }, 60);
  };
  const keyMove = (e: React.KeyboardEvent, i: number) => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const to = moveTo(i, i + (e.key === 'ArrowUp' ? -1 : 1));
    requestAnimationFrame(() => (list.current?.querySelectorAll<HTMLButtonElement>('.dgrip')[to])?.focus());
  };
  // Mouse and touch drag with pointer events, not HTML5 drag and drop: WebKit (the Mac app) won't start an HTML5
  // drag from a button inside a draggable row, so reorder never dropped there. Same code in every browser.
  // Drag a row by its handle to reorder; drag a gallery tile onto the list to add it at that spot (a click still adds).
  const ptr = useRef<{ kind: 'move' | 'add'; i: number; c?: CatalogItem; x0: number; y0: number; live: boolean } | null>(null);
  const noClick = useRef(false);
  const [ghost, setGhost] = useState<{ label: string; x: number; y: number } | null>(null);
  const overAt = (x0: number, y: number, needInside: boolean) => {
    const box = list.current?.getBoundingClientRect(); if (!box) return null;
    if (needInside && (x0 < box.left - 24 || x0 > box.right + 24 || y < box.top - 40 || y > box.bottom + 40)) return null;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>(':scope > .drow') ?? [])];
    if (!rows.length) return { i: 0, after: false };
    for (let i = 0; i < rows.length; i++) { const r = rows[i].getBoundingClientRect(); if (y < r.top + r.height / 2) return { i, after: false }; }
    return { i: rows.length - 1, after: true };
  };
  const startPtr = (e: React.PointerEvent, kind: 'move' | 'add', i: number, c?: CatalogItem) => {
    if (e.button !== 0) return;
    if (kind === 'add' && e.pointerType === 'touch') return;   // tiles scroll on phones; tap adds
    if (kind === 'move') e.preventDefault();                    // no text selection while dragging a row
    ptr.current = { kind, i, c, x0: e.clientX, y0: e.clientY, live: false };
    const label = kind === 'move' ? x.widgets[i]?.title ?? '' : c?.label ?? '';
    const move = (ev: PointerEvent) => {
      const d = ptr.current; if (!d) return;
      if (!d.live) { if (Math.hypot(ev.clientX - d.x0, ev.clientY - d.y0) < 4) return; d.live = true; if (d.kind === 'move') setDrag(d.i); }
      ev.preventDefault();
      setGhost({ label, x: ev.clientX, y: ev.clientY });
      setOver(overAt(ev.clientX, ev.clientY, d.kind === 'add'));
    };
    const end = (ev: PointerEvent | KeyboardEvent, cancel = false) => {
      const d = ptr.current; ptr.current = null;
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', no); removeEventListener('keydown', esc, true);
      setGhost(null); setDrag(null); setOver(null);
      if (!d?.live) return;
      noClick.current = true; setTimeout(() => { noClick.current = false; }, 0);
      if (cancel || !('clientY' in ev)) return;
      const o = overAt(ev.clientX, ev.clientY, d.kind === 'add'); if (!o) return;
      let to = o.i + (o.after ? 1 : 0);
      if (d.kind === 'move') { if (d.i < to) to -= 1; if (to !== d.i) moveTo(d.i, to); }
      else if (d.c) add(d.c, to);
    };
    const up = (ev: PointerEvent) => end(ev);
    const no = (ev: PointerEvent) => end(ev, true);
    const esc = (ev: KeyboardEvent) => { if (ev.key === 'Escape' && ptr.current) { ev.stopPropagation(); end(ev, true); } };
    addEventListener('pointermove', move, { passive: false }); addEventListener('pointerup', up); addEventListener('pointercancel', no); addEventListener('keydown', esc, true);
  };
  // On the page body, so a moving ancestor can never pin it inside the content column.
  return createPortal(
    <div className={`panel dpanel ${preview ? 'peek' : ''}`} role="region" aria-label="Edit dashboard">
      <div className="panel-h"><h2>Edit dashboard</h2><span className="sp" /><button className="btn ghost sm dprev" onClick={() => setPreview(!preview)}>{preview ? 'Back to editing' : 'Preview'}</button><button className="x" aria-label="Close the editor" onClick={close}>×</button></div>
      <div className="panel-b">
        <div className="field"><label htmlFor="dname">Name</label><input id="dname" className="input" value={x.name} maxLength={300} onChange={e => setX({ ...x, name: e.target.value })} /></div>
        <div>
          <div className="eyebrow" style={{ marginBottom: 8 }}>On this dashboard</div>
          {x.widgets.length === 0 && <p className="small mute" style={{ margin: 0 }}>Nothing here yet. Add a widget below.</p>}
          <ul className="dlist" ref={list}>
            {x.widgets.map((w, i) => {
              const c = catalog.find(cc => cc.type === w.type);
              return (
                <li key={w.id} className={`drow ${drag === i ? 'drag' : ''} ${over?.i === i ? (over.after ? 'over-bot' : 'over-top') : ''}`}
                  onMouseEnter={() => onHover?.(w.id)} onMouseLeave={() => onHover?.(null)} onFocus={() => onHover?.(w.id)}>
                  <button type="button" className="dgrip" aria-label={`Move ${w.title}. Drag, or press Alt and the up or down arrow.`} aria-describedby="dgrip-help"
                    onPointerDown={e => { e.currentTarget.focus(); startPtr(e, 'move', i); }}
                    onClick={e => e.currentTarget.focus() /* WebKit doesn't focus a clicked button; Alt+Up/Down needs focus */} onKeyDown={e => keyMove(e, i)}>
                    <svg width="10" height="16" viewBox="0 0 10 16" aria-hidden="true"><g fill="currentColor"><circle cx="2.5" cy="3" r="1.3" /><circle cx="7.5" cy="3" r="1.3" /><circle cx="2.5" cy="8" r="1.3" /><circle cx="7.5" cy="8" r="1.3" /><circle cx="2.5" cy="13" r="1.3" /><circle cx="7.5" cy="13" r="1.3" /></g></svg>
                  </button>
                  <div className="drow-t">
                    <textarea className="dtitle" rows={1} aria-label={`Title of the ${c?.label ?? w.type} widget`} value={w.title} maxLength={300}
                      ref={fit} onInput={e => fit(e.currentTarget)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}
                      onChange={e => set(i, { title: e.target.value.replace(/\s*\n\s*/g, ' ') })} />
                    <span className="tiny mute">{c?.label ?? w.type}</span>
                    {(c?.settings ?? []).filter(k => k !== 'view').length > 0 && <div className="dchips">{(c?.settings ?? []).filter(k => k !== 'view').map(k => <Chip key={k} w={w} k={k} onChange={v => set(i, { settings: { ...w.settings, [k]: v } })} />)}</div>}
                  </div>
                  <div className="dsize" role="radiogroup" aria-label={`Size of ${w.title}`}>
                    {SIZES.map(([sz, name]) => <button key={sz} type="button" role="radio" aria-checked={w.size === sz} aria-label={name} title={name} className={w.size === sz ? 'on' : ''} onClick={() => set(i, { size: sz })}><i className={`dshape ${sz}`} /></button>)}
                  </div>
                  <button type="button" className="x drm" aria-label={`Remove ${w.title}`} title="Remove" onClick={() => remove(i)}>×</button>
                </li>
              );
            })}
          </ul>
          {ghost && <div className="dghost" style={{ left: ghost.x + 12, top: ghost.y + 8 }} aria-hidden="true">{ghost.label}</div>}
          <span id="dgrip-help" hidden>Press Alt and the up or down arrow to move it.</span>
          <div className="sr-only" aria-live="polite">{say}</div>
          {undo && <div className="dundo small" role="status">Removed {undo.w.title}<button className="linkbtn" onClick={restore}>Undo</button></div>}
        </div>
        <div>
          <div className="eyebrow" style={{ marginBottom: 8 }}>Add a widget</div>
          <div className="dgallery">
            {catalog.map(c => { const on = x.widgets.some(w => w.type === c.type && (!c.view || w.settings.view === c.view)); return (
              <button key={c.view ?? c.type} type="button" className={`dtile ${on ? 'on' : ''}`} disabled={on} title={on ? undefined : 'Click to add at the end, or drag it onto the list'}
                onPointerDown={e => !on && startPtr(e, 'add', -1, c)} onClick={() => { if (!noClick.current) add(c); }}>
                <span className={`dsketch ${c.type === 'fleet_map' ? 'map' : ['market_totals', 'revenue', 'safety'].includes(c.type) ? 'kpi' : 'rows'}`} aria-hidden="true"><i /><i /><i /></span>
                <b>{c.label}</b><span className="tiny mute">{on ? 'On this dashboard' : KIND_LINE[c.type] ?? ''}</span>
              </button>); })}
          </div>
        </div>
        {onRemove && <div><button className="linkbtn small" onClick={onRemove}>Remove this dashboard</button></div>}
      </div>
      <div className="panel-f">
        <button className="btn ghost" disabled={!suggested.length} onClick={() => setX({ ...x, widgets: suggested.map(w => ({ ...w, settings: { ...w.settings } })) })}>Reset to suggested</button>
        <span className="sp" />
        <button className="btn" disabled={!changed || !x.name.trim()} onClick={() => onSave(x)}>Save layout</button>
      </div>
    </div>, document.body);
}

// ---------- widgets ----------
// Every person, vehicle, job and customer a widget names opens its page (Rylee's review, finding 1a).
const JobLink = ({ j }: { j: { id?: string; number?: string } }) => j?.number ? (j.id ? <Link to={`/jobs/${j.id}`}>{j.number}</Link> : <>{j.number}</>) : null;
const CustLink = ({ id, name }: { id?: string; name?: string }) => name ? (id ? <Link to={`/customers/${id}`}>{name}</Link> : <>{name}</>) : null;
const Crew = ({ list }: { list: { id?: string; name: string }[] }) => list.length ? <>{list.map((c, i) => <span key={c.id ?? i}>{i ? ', ' : ''}{c.id ? <Link to={`/people/${c.id}`}>{c.name}</Link> : c.name}</span>)}</> : <span className="faint">None</span>;
function WidgetCard({ w, hl }: { w: Widget; hl?: boolean }) {
  // The header says what the widget is filtered to, in words ("Main shop · On a job").
  const filt = Object.entries(w.settings).filter(([k, v]) => v && k !== 'view').map(([k, v]) => settingWords(w.type, k, v)).join(' · ');
  return (
    <section className={`sheet dash-w ${w.size} ${hl ? 'hl' : ''}`} aria-label={w.title} data-wid={w.id}>
      <div className="sheet-h"><h2>{w.title}</h2>{filt && <span className="tiny mute">{filt}</span>}</div>
      <div className="dash-wb"><WidgetBody w={w} /></div>
    </section>
  );
}
function useData<T = any>(url: string | null) {
  const [s, setS] = useState<{ data?: T; err?: string }>({});
  useEffect(() => { if (!url) return; let live = true; api<T>(url).then(data => live && setS({ data })).catch(e => live && setS({ err: e.message })); return () => { live = false; }; }, [url]);
  return s;
}
// Team widgets all read one endpoint; share the request between them.
let teamCache: { at: number; p: Promise<any> } | null = null;
function useTeam() {
  const [s, setS] = useState<{ data?: any; err?: string }>({});
  useEffect(() => {
    if (!teamCache || Date.now() - teamCache.at > 20000) teamCache = { at: Date.now(), p: api('/api/ops/team-view') };
    let live = true; teamCache.p.then(data => live && setS({ data })).catch(e => { teamCache = null; live && setS({ err: e.message }); });
    return () => { live = false; };
  }, []);
  return s;
}
const Msg = ({ children }: { children: React.ReactNode }) => <div className="empty" style={{ padding: '20px 12px' }}>{children}</div>;
const match = (v: string | undefined, want?: string) => !want || String(v ?? '').toLowerCase().includes(want.toLowerCase());

function WidgetBody({ w }: { w: Widget }) {
  switch (w.type) {
    case 'market_totals': return <Totals />;
    case 'operators': return <OperatorsW days={w.settings.days} area={w.settings.area} />;
    case 'activity': return <ActivityW />;
    case 'news': return <NewsW q={w.settings.q} />;
    case 'writeups': return <WriteupsW />;
    case 'stocks': return <StocksW symbols={w.settings.symbols} />;
    case 'fleet_map': return <FleetMap yard={w.settings.yard} />;
    case 'fleet': return <FleetW yard={w.settings.yard} status={w.settings.status} />;
    case 'people': return <PeopleW yard={w.settings.yard} status={w.settings.status} />;
    case 'journeys': return <JourneysW />;
    case 'board': return <BoardW />;
    case 'approvals': return <ApprovalsW />;
    case 'safety': return <SafetyW />;
    case 'revenue': return <RevenueW />;
    case 'own_view': return <div className="own-w"><OwnView id={w.settings.view ?? ''} /></div>;
    default: return <Msg>This widget isn't available.</Msg>;
  }
}

function Totals() {
  const { data, err } = useData<any>('/api/explore/market'); if (err) return <Msg>{err}</Msg>; if (!data) return <Msg>Loading</Msg>;
  const t = data.totals;
  return <div className="dash-kpis">{[['Facilities', t.facilities], ['Licences, 7 days', t.licences7], ['Wells spudded, 7 days', t.spuds7], ['Rigs working', t.rigs7]].map(([k, v]) => <div key={k as string}><div className="eyebrow">{k}</div><b>{fmtInt(v as number)}</b></div>)}<div className="tiny faint" style={{ gridColumn: '1/-1' }}>{data.source}{t.updated ? ` · updated ${when(t.updated)}` : ''}</div></div>;
}
function OperatorsW({ days, area }: { days?: string; area?: string }) {
  const { data, err } = useData<any>(`/api/explore/market?days=${encodeURIComponent(days || '30')}${area ? `&area=${encodeURIComponent(area)}` : ''}`); if (err) return <Msg>{err}</Msg>; if (!data) return <Msg>Loading</Msg>;
  if (!data.operators?.length) return <Msg>No activity{area ? ` in ${area}` : ''} in the last {data.days} days.</Msg>;
  return <table className="log"><thead><tr><th>Operator</th><th className="n">Licences</th><th className="n">Spuds</th><th className="n">Rigs</th></tr></thead><tbody>{data.operators.slice(0, 10).map((o: any) => <tr key={o.operator}><td>{o.operator}</td><td className="n">{o.licences}</td><td className="n">{o.spuds}</td><td className="n">{o.rigs}</td></tr>)}</tbody></table>;
}
function ActivityW() {
  const { data, err } = useData<any>('/api/explore/market'); if (err) return <Msg>{err}</Msg>; if (!data) return <Msg>Loading</Msg>;
  if (!data.recent?.length) return <Msg>No new wells in the last 7 days.</Msg>;
  return <ul className="dash-list">{data.recent.slice(0, 10).map((r: any) => <li key={r.id + r.day}><b>{r.name}</b><span className="small mute">{r.operator} · {r.contractor} rig {r.rig} · {String(r.day).slice(0, 10)}</span></li>)}</ul>;
}
function NewsW({ q }: { q?: string }) {
  const { data, err } = useData<any>(`/api/explore/news${q ? `?q=${encodeURIComponent(q)}` : ''}`); if (err) return <Msg>{err}</Msg>; if (!data) return <Msg>Loading</Msg>;
  if (!data.news.length) return <Msg>No headlines{q ? ` with "${q}"` : ''} yet.</Msg>;
  return <ul className="dash-list">{data.news.slice(0, 8).map((n: any) => <li key={n.id}><a href={n.link} target="_blank" rel="noopener noreferrer">{n.title}</a><span className="tiny mute">{n.source} · {String(n.published_at).slice(0, 10)}</span></li>)}</ul>;
}
function WriteupsW() {
  const [n, setN] = useState(0);
  const { data, err } = useData<any>(`/api/explore/writeups?n=${n}`);
  const [f, setF] = useState({ kind: 'area', value: '' }); const [busy, setBusy] = useState(false);
  async function write(e: React.FormEvent) { e.preventDefault(); if (!f.value.trim()) return; setBusy(true); try { await api('/api/explore/writeup', { method: 'POST', json: f }); setN(n + 1); setF({ ...f, value: '' }); } catch (x: any) { toastErr(x.message); } finally { setBusy(false); } }
  if (err) return <Msg>{err}</Msg>;
  return <div className="stack" style={{ gap: 10 }}>
    <form className="row wrap" onSubmit={write}><select className="input sm" aria-label="Write about" value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}><option value="area">Area</option><option value="operator">Operator</option></select><input className="input sm" style={{ flex: 1, minWidth: 140 }} aria-label="Area or operator name" placeholder={f.kind === 'area' ? 'Drayton Valley, Pembina, 10-09-053-13W5' : 'Operator name'} value={f.value} onChange={e => setF({ ...f, value: e.target.value })} /><button className="btn sm" disabled={busy}>{busy ? 'Writing' : 'Write'}</button></form>
    {!data ? <Msg>Loading</Msg> : !data.writeups.length ? <p className="small mute" style={{ margin: 0 }}>No write-ups yet. Each one cites its public sources.</p> : data.writeups.slice(0, 3).map((x: any) => <Writeup key={x.id} x={x} />)}
  </div>;
}
export function Writeup({ x }: { x: any }) {
  return <article className="writeup"><b>{x.title}</b>{x.paragraphs.map((p: any, i: number) => <p key={i} className="small">{p.text} {p.cites.map((c: number) => <sup key={c}>[{c}]</sup>)}</p>)}
    <ol className="tiny mute">{x.sources.map((s: any) => <li key={s.n} value={s.n}>{s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.label}</a> : s.label}</li>)}</ol>
    <div className="tiny faint">AI draft from public records{x.created_at ? `, ${when(x.created_at)}` : ''}. Check the sources before you rely on it.</div></article>;
}
function StocksW({ symbols }: { symbols?: string }) {
  const { data, err } = useData<any>(`/api/explore/stocks${symbols ? `?symbols=${encodeURIComponent(symbols)}` : ''}`); if (err) return <Msg>{err}</Msg>; if (!data) return <Msg>Loading</Msg>;
  if (!data.connected) return <Msg>{data.note}</Msg>;
  return <table className="log"><thead><tr><th>Symbol</th><th className="n">Close</th><th className="n">Change</th><th>Day</th></tr></thead><tbody>{data.prices.map((p: any) => <tr key={p.symbol}><td>{p.symbol}</td><td className="n">{Number(p.close).toFixed(2)}</td><td className="n">{p.change_pct != null ? `${Number(p.change_pct).toFixed(1)}%` : ''}</td><td>{p.day}</td></tr>)}</tbody></table>;
}

function FleetMap({ yard }: { yard?: string }) {
  const { data, err } = useTeam(); const el = useRef<HTMLDivElement>(null);
  const trucks = useMemo(() => (data?.trucks ?? []).filter((t: any) => t.position && match(t.yard, yard)), [data, yard]);
  useEffect(() => {
    if (!el.current || !trucks.length) return;
    const map = makeMap(el.current, 'road', [trucks[0].position.lon, trucks[0].position.lat], 8);
    const b = new maplibregl.LngLatBounds();
    for (const t of trucks) {
      b.extend([t.position.lon, t.position.lat]);
      const dot = document.createElement('div'); dot.className = `truck-dot ${t.state.replace(/\W+/g, '-')}`; dot.title = `${t.unit_no}: ${t.state}`;
      new maplibregl.Marker({ element: dot }).setLngLat([t.position.lon, t.position.lat])
        .setPopup(new maplibregl.Popup({ offset: 10 }).setText(`${t.unit_no} · ${t.state}${t.job ? ` · ${t.job.number} ${t.job.customer ?? ''}` : ''}${t.crew.length ? ` · ${t.crew.map((c: any) => c.name).join(', ')}` : ''}`)).addTo(map);
    }
    map.on('load', () => map.fitBounds(b, { padding: 40, maxZoom: 11, duration: 0 }));
    return () => map.remove();
  }, [trucks]);
  if (err) return <Msg>{err}</Msg>; if (!data) return <Msg>Loading</Msg>;
  if (!trucks.length) return <Msg>No vehicle positions yet. Connect GPS, or positions come in as teams clock in.</Msg>;
  return <div><div ref={el} className="dash-map" role="img" aria-label={`Map of ${trucks.length} trucks`} /><div className="row wrap tiny mute" style={{ padding: '8px 12px' }}>{Object.entries(data.counts.trucks).map(([k, v]) => <span key={k}><span className={`truck-dot inline ${k.replace(/\W+/g, '-')}`} /> {k} {v as number}</span>)}</div></div>;
}
function FleetW({ yard, status }: { yard?: string; status?: string }) {
  const { data, err } = useTeam(); if (err) return <Msg>{err}</Msg>; if (!data) return <Msg>Loading</Msg>;
  const rows = data.trucks.filter((t: any) => match(t.yard, yard) && match(t.state, status));
  if (!rows.length) return <Msg>No vehicles match.</Msg>;
  return <div className="scroll-x"><table className="log"><thead><tr><th>Vehicle</th><th>Now</th><th>Job</th><th>Staff</th></tr></thead><tbody>{rows.map((t: any) => <tr key={t.id}><td><Link to={`/fleet/${t.id}`}><b>{t.unit_no}</b></Link><div className="tiny mute">{t.type} · {t.yard ?? ''}</div></td><td><span className={`pill ${STATE_PILL[t.state] ?? ''}`}>{t.state}</span></td><td className="small">{t.job ? <><JobLink j={t.job} /> <CustLink id={t.job.customer_id} name={t.job.customer} /><div className="tiny mute">{t.job.lsd ?? ''} {t.job.start?.slice(11, 16)}–{t.job.end?.slice(11, 16)}</div></> : <span className="faint">None</span>}</td><td className="small"><Crew list={t.crew} /></td></tr>)}</tbody></table></div>;
}
function PeopleW({ yard, status }: { yard?: string; status?: string }) {
  const { data, err } = useTeam(); if (err) return <Msg>{err}</Msg>; if (!data) return <Msg>Loading</Msg>;
  const order = ['check-in overdue', 'on shift', 'booked today', 'done for the day', 'not booked', 'off'];
  const rows = data.people.filter((p: any) => match(p.yard, yard) && match(p.state, status)).sort((a: any, b: any) => order.indexOf(a.state) - order.indexOf(b.state));
  if (!rows.length) return <Msg>No one matches.</Msg>;
  return <div className="scroll-x"><table className="log"><thead><tr><th>Person</th><th>Now</th><th>Today</th></tr></thead><tbody>{rows.map((p: any) => <tr key={p.id}><td><Link to={`/people/${p.id}`}><b>{p.name}</b></Link><div className="tiny mute">{p.position}{p.on_call ? ' · on call' : ''}</div></td><td><span className={`pill ${STATE_PILL[p.state] ?? ''}`}>{p.state}</span>{p.clock && <div className="tiny mute">{p.clock.action} {when(p.clock.at)}</div>}</td><td className="small">{p.today ? <>{p.today.unit_id ? <Link to={`/fleet/${p.today.unit_id}`}>{p.today.unit}</Link> : p.today.unit} · <JobLink j={{ id: p.today.job_id, number: p.today.job }} /> <CustLink id={p.today.customer_id} name={p.today.customer} /></> : <span className="faint">Not booked</span>}</td></tr>)}</tbody></table></div>;
}
function JourneysW() {
  const { data, err } = useTeam(); if (err) return <Msg>{err}</Msg>; if (!data) return <Msg>Loading</Msg>;
  const rows = data.people.filter((p: any) => p.journey).sort((a: any, b: any) => Number(b.journey.overdue) - Number(a.journey.overdue));
  if (!rows.length) return <Msg>No one is out on a trip right now.</Msg>;
  return <ul className="dash-list">{rows.map((p: any) => <li key={p.id}><b><Link to={`/people/${p.id}`}>{p.name}</Link> {p.journey.overdue && <span className="pill red">check-in overdue</span>}</b><span className="small mute">{p.journey.status.replace(/_/g, ' ')} · {p.journey.to}{p.journey.next_due_at ? ` · next check-in ${when(p.journey.next_due_at)}` : ''}</span></li>)}</ul>;
}
function BoardW() {
  const { data, err } = useTeam(); if (err) return <Msg>{err}</Msg>; if (!data) return <Msg>Loading</Msg>;
  const jobs = data.trucks.filter((t: any) => t.job).sort((a: any, b: any) => String(a.job.start).localeCompare(String(b.job.start)));
  if (!jobs.length) return <Msg>Nothing booked today.</Msg>;
  return <ul className="dash-list">{jobs.map((t: any) => <li key={t.id}><b>{t.job.start?.slice(11, 16)} {t.job.number ? <><JobLink j={t.job} /> · <CustLink id={t.job.customer_id} name={t.job.customer} /></> : (t.job.title || 'Booked, no job')}</b><span className="small mute"><Link to={`/fleet/${t.id}`}>{t.unit_no}</Link>{t.job.number && t.job.title ? ` · ${t.job.title}` : ''} · {t.crew.length ? <Crew list={t.crew} /> : 'no staff yet'}</span></li>)}</ul>;
}
function ApprovalsW() {
  const { data, err } = useData<any>('/api/ops/tickets?status=submitted'); if (err) return <Msg>{err}</Msg>; if (!data) return <Msg>Loading</Msg>;
  if (!data.tickets.length) return <Msg>No work orders waiting.</Msg>;
  return <ul className="dash-list">{data.tickets.slice(0, 8).map((t: any) => <li key={t.id}><Link to={`/tickets/${t.id}`}><b>{t.number}</b></Link><span className="small mute">{t.customer} · {t.unit_no ?? ''} · {t.work_date} · ${fmtInt(Math.round(t.total))}</span></li>)}{data.tickets.length > 8 && <li className="small mute">and {data.tickets.length - 8} more</li>}</ul>;
}
function SafetyW() {
  const { data, err } = useData<any>('/api/ops/safety/facts'); if (err) return <Msg>{err}</Msg>; if (!data) return <Msg>Loading</Msg>;
  return <div className="stack" style={{ gap: 8 }}><div className="dash-kpis"><div><div className="eyebrow">Hazard assessments, 30 days</div><b>{data.flhaRate30 ?? 0}%</b></div><div><div className="eyebrow">Open reports</div><b>{data.openReports?.length ?? 0}</b></div></div>
    <ul className="dash-list">{(data.openReports ?? []).slice(0, 5).map((r: any) => <li key={r.id}><Link to={`/safety/${r.id}`}><b>{r.number}</b></Link><span className="small mute">{r.title}</span></li>)}</ul></div>;
}
function RevenueW() {
  const { data, err } = useData<any>('/api/ops/finance/summary'); if (err) return <Msg>{err}</Msg>; if (!data) return <Msg>Loading</Msg>;
  const late = (data.ar?.aging ?? []).filter((a: any) => a.key !== 'current').reduce((n: number, a: any) => n + a.amount, 0);
  return <div className="dash-kpis"><div><div className="eyebrow">Revenue, {data.range.label.toLowerCase()}</div><b>${fmtInt(data.revenue.total)}</b></div><div><div className="eyebrow">Owed to us</div><b>${fmtInt(data.ar.total)}</b></div><div><div className="eyebrow">Past due</div><b>${fmtInt(late)}</b></div></div>;
}

// Every edit keeps the earlier version (Rylee, 2026-12-07): this dashboard's older layouts and the person's removed
// dashboards, each with Restore. Only the person's own dashboards; restoring keeps the layout it replaces.
function DashHistory({ cur, bump, onRestored }: { cur: string; bump: string; onRestored: (id: string) => void }) {
  const [vs, setVs] = useState<any[]>([]); const [open, setOpen] = useState(false);
  useEffect(() => { api('/api/dash/history').then((r: any) => setVs(r.versions ?? [])).catch(() => setVs([])); }, [bump]);
  const mine = vs.filter(v => (v.action === 'edit' && v.row_id === cur && v.exists) || (v.action === 'remove' && !v.exists));
  if (!mine.length) return null;
  const at = (s: string) => new Date(s).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  async function put(v: any) {
    if (!confirm(v.action === 'remove' ? `Bring back the dashboard "${v.name}"?` : `Put back the layout from ${at(v.at)}? The layout now is kept too.`)) return;
    try { const r: any = await api(`/api/dash/restore/${v.id}`, { method: 'POST' }); toast('Restored. The earlier version is kept.'); onRestored(r.id); } catch (e: any) { toastErr(e.message); }
  }
  return (
    <div className="dash-history small">
      <button className="linkish tiny" aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Hide older versions' : `Older versions and removed dashboards (${mine.length})`}</button>
      {open && <ol className="tiny">{mine.slice(0, 20).map(v => <li key={v.id}>{at(v.at)} · {v.action === 'remove' ? `Removed: ${v.name}` : `${v.name}, ${v.widgets} widget${v.widgets === 1 ? '' : 's'}`} <button className="linkish tiny" aria-label={v.action === 'remove' ? `Restore the dashboard ${v.name}` : `Restore the layout from ${at(v.at)}`} onClick={() => put(v)}>Restore</button></li>)}</ol>}
    </div>
  );
}
