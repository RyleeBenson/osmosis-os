// The AI drawing on the site map (2026-12-15). The owner asks in plain words ("show this week's jobs and idle vehicles"),
// Ask answers from the records with draw_on_map, and the layer it drew is checked here again (the same MapBlock rules a
// view uses) before anything is drawn. The rows are read with the viewer's own sign-in, so the map never shows more than
// the role can open. The layer is temporary: Clear takes it off and nothing is stored.
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { useMeta } from './ops';
import { useRoute, toastErr } from './ui';
import { maplibregl } from './map';
import { checkMapLayer, coreRows, corePath, type ViewSpec } from '../../worker/src/ops/viewspec';
import { pinLayers, placePins, layerLine, layerRows, LAYER, type PinLayer } from './viewrender';
import { AGENT } from '../../worker/src/brand';

export interface Drawn { spec: ViewSpec; headline?: string; question?: string }
export const DRAW_EVENT = 'sr-map-draw';

/** A layer from a link or another screen, checked before use. Anything that fails the check is ignored. */
export function readDrawn(raw: string | null | undefined): Drawn | null {
  if (!raw) return null;
  try { const d = JSON.parse(raw); return { spec: checkMapLayer(d.spec?.elements?.map ?? d.spec ?? d), headline: typeof d.headline === 'string' ? d.headline.slice(0, 300) : undefined, question: typeof d.question === 'string' ? d.question.slice(0, 300) : undefined }; }
  catch { return null; }
}
/** Send a drawn layer to the site map: straight onto it when it is open, or open it with the layer. */
export function showOnSiteMap(d: Drawn, go: (to: string) => void) {
  const payload = JSON.stringify({ spec: d.spec.elements.map, headline: d.headline, question: d.question });
  if (location.pathname === '/sitemap') { window.dispatchEvent(new CustomEvent(DRAW_EVENT, { detail: payload })); return; }
  go(`/sitemap?draw=${encodeURIComponent(payload)}`);
}

/** The ask box on the site map. */
export function MapAsk({ onDrawn, busy, setBusy }: { onDrawn: (d: Drawn) => void; busy: boolean; setBusy: (b: boolean) => void }) {
  const [q, setQ] = useState(''); const [said, setSaid] = useState('');
  const { meta } = useMeta();
  const types = (meta?.types ?? []).map(t => t.label.toLowerCase());
  const example = `Today's jobs and idle ${types[0] ? `${types[0]}s` : 'trucks'}`;
  async function ask(e?: React.FormEvent) {
    e?.preventDefault();
    const question = q.trim() || example; if (busy) return;
    setBusy(true); setSaid('');
    try {
      const r = await api('/api/ask', { method: 'POST', json: { question, on: 'sitemap' } });
      const headline = String(r.card?.headline ?? r.answer ?? '').replace(/\s*\[(?:E\d+|profile)(?:,\s*(?:E\d+|profile))*\]/g, '').replace(/\*\*/g, '').trim();
      const d = r.map ? readDrawn(JSON.stringify({ spec: r.map, headline, question })) : null;
      if (d) { onDrawn(d); setQ(''); } else setSaid(headline || 'Ask about where jobs or vehicles are, and the answer is drawn on the map.');
    } catch (er: any) { toastErr(er.message); }
    finally { setBusy(false); }
  }
  return <form className="sm-ask" onSubmit={ask} aria-label="Ask the map">
    <label className="eyebrow" htmlFor="sm-ask-q">Ask the map</label>
    <div className="row" style={{ gap: 6 }}>
      <input id="sm-ask-q" className="input" value={q} onChange={e => setQ(e.target.value)} placeholder={example} disabled={busy} />
      <button className="btn" disabled={busy}>{busy ? <span className="spinner light" /> : 'Show'}</button>
    </div>
    {busy ? <div className="tiny mute" role="status">Reading jobs and vehicles…</div> : said ? <div className="small sm-ask-said" role="status">{said}</div> : <div className="tiny mute">Jobs at their site and vehicles at their location. Pins open the record. Nothing is saved.</div>}
  </form>;
}

/** The drawn layer on the map: pins, a legend with what is on it and what has no place, and Clear. */
export function DrawnLayer({ map, drawn, onClear }: { map: maplibregl.Map | null; drawn: Drawn; onClear: () => void }) {
  const { meta } = useMeta();
  const { go } = useRoute();
  const p = drawn.spec.elements.map.props;
  const [rows, setRows] = useState<Record<string, Record<string, any>[] | null>>({});
  const [blocked, setBlocked] = useState<Record<string, string>>({});
  const pins = useRef<maplibregl.Marker[]>([]);
  const srcs = [p.source, p.also?.source].filter(Boolean) as string[];
  const key = JSON.stringify(p);
  useEffect(() => {
    if (!meta) return;
    setRows({}); setBlocked({});
    for (const src of new Set(srcs)) {
      const k = src.slice(5);
      api(corePath(k, meta.today)).then(got => setRows(r => ({ ...r, [src]: coreRows(k, got) })))
        .catch((e: any) => { setRows(r => ({ ...r, [src]: [] })); setBlocked(b => ({ ...b, [src]: e.status === 403 || e.status === 404 ? 'not open to your role' : e.message })); });
    }
  }, [key, !!meta]);
  const ready = srcs.every(s => rows[s]);
  const layers: PinLayer[] = ready ? pinLayers(p, layerRows(rows[p.source] ?? [], p.filter, meta?.today), p.also ? layerRows(rows[p.also.source] ?? [], p.also.filter, meta?.today) : [], s => blocked[s]) : [];
  const placedKey = layers.map(l => l.placed.map(r => r.id).join(',')).join('|');
  useEffect(() => {
    if (!map || !ready) return;
    pins.current.forEach(x => x.remove());
    const { markers, bounds } = placePins(map, layers, go, {}); pins.current = markers;
    const fit = () => { if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: { top: 90, bottom: 170, left: 48, right: 48 }, maxZoom: 12, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 400 }); };
    if (map.loaded()) fit(); else map.once('load', fit);
  }, [map, ready, placedKey]);
  useEffect(() => () => { pins.current.forEach(x => x.remove()); pins.current = []; }, []);
  const total = layers.reduce((n, l) => n + l.placed.length, 0);
  return <div className="sm-drawn" role="region" aria-label={`Drawn by ${AGENT}`}>
    <div className="row" style={{ alignItems: 'flex-start', gap: 8 }}>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="eyebrow">Drawn by {AGENT}{drawn.question ? ` · "${drawn.question}"` : ''}</div>
        <b className="sm-drawn-t">{p.title || 'Your layer'}</b>
      </div>
      <button className="btn ghost sm" onClick={onClear}>Clear</button>
    </div>
    {drawn.headline && <div className="small sm-drawn-h">{drawn.headline}</div>}
    {!ready ? <div className="tiny mute">Loading…</div> : <div className="vr-legend tiny">{layers.map(l => <span key={l.i}><i style={{ background: LAYER[l.i] }} />{layerLine(l)}</span>)}</div>}
    {ready && !total && <div className="tiny mute">{layers.some(l => l.rows.length) ? 'None of these have a place yet. Give the job a site with a location, or set the vehicle\'s location.' : 'Nothing matches right now.'}</div>}
  </div>;
}
