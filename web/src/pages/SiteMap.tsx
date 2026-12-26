// Site map: one satellite map for every location in a company's workspace. Its own sites, today's jobs, its locations
// and the team's tags, searched by name or address. Pick anything for its panel: jobs and contacts there, and the team's
// notes (gate codes, access, hazards, photos).
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { makeMap, setBase, maplibregl, type Base } from '../map';
import { toast, Link, Icon, toastErr } from '../ui';
import { Comments } from './Team';
import { Directions } from '../place';
import { useMeta } from '../ops';
import { MapAsk, DrawnLayer, readDrawn, DRAW_EVENT, type Drawn } from '../mapask';

type Kind = 'site' | 'yard' | 'pt';
const LAYERS: [string, string][] = [['ours', 'Your sites'], ['jobs', "Today's jobs"], ['yards', 'Your locations'], ['tags', 'Imagery tags']];
const ALL = LAYERS.map(([k]) => k);
const Key = ({ k }: { k: string }) => <span className="sm-key">{k === 'ours' ? <i className="pin" /> : k === 'jobs' ? <i className="sq job">J</i> : k === 'yards' ? <i className="sq yard">L</i> : <i className="dia" />}</span>;
const empty = { type: 'FeatureCollection', features: [] } as any;
const pt = (lon: number, lat: number, props: any) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: props });
const fmtDay = (d: string) => (d ? new Date(d.slice(0, 10) + 'T12:00:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) : '');

/** Draws each map icon the first time the map asks for it (styleimagemissing), at 2x for sharp edges. */
function drawIcon(id: string): { width: number; height: number; data: Uint8ClampedArray } | null {
  const [type, a] = id.split(':');
  if (type === 'lbl') {
    const txt = id.slice(4).slice(0, 40), r2 = 2, c2 = document.createElement('canvas'), g2 = c2.getContext('2d')!;
    g2.font = '600 11px system-ui, -apple-system, sans-serif'; const w = Math.ceil(g2.measureText(txt).width) + 10;
    c2.width = w * r2; c2.height = 18 * r2; g2.scale(r2, r2);
    g2.fillStyle = 'rgba(10,10,12,.82)'; g2.beginPath(); g2.roundRect(0, 0, w, 18, 4); g2.fill();
    g2.font = '600 11px system-ui, -apple-system, sans-serif'; g2.fillStyle = '#F2EEE8'; g2.textBaseline = 'middle'; g2.fillText(txt, 5, 9.5);
    return { width: c2.width, height: c2.height, data: g2.getImageData(0, 0, c2.width, c2.height).data };
  }
  const r = 2, cv = document.createElement('canvas'), g = cv.getContext('2d')!;
  const size = (s: number) => { cv.width = cv.height = s * r; g.scale(r, r); };
  const label = (txt: string, x: number, y: number, px: number, color = '#fff') => { g.fillStyle = color; g.font = `700 ${px}px system-ui, -apple-system, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, x, y + 0.5); };
  if (type === 'ours') {
    size(26); g.fillStyle = '#755A16'; g.strokeStyle = '#fff'; g.lineWidth = 2;
    g.beginPath(); g.arc(13, 11, 8.5, Math.PI, 0); g.quadraticCurveTo(21.5, 17, 13, 24.5); g.quadraticCurveTo(4.5, 17, 4.5, 11); g.fill(); g.stroke();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(13, 11, 3.2, 0, Math.PI * 2); g.fill();
  } else if (type === 'job') {
    size(24); g.fillStyle = '#D4AF37'; g.strokeStyle = '#111'; g.lineWidth = 1.6;
    g.beginPath(); g.roundRect(2, 2, 20, 20, 5); g.fill(); g.stroke(); label('J', 12, 12, 12, '#111');
  } else if (type === 'yard') {
    size(26); g.fillStyle = '#141418'; g.strokeStyle = '#D4AF37'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(13, 2); g.lineTo(24, 11); g.lineTo(24, 24); g.lineTo(2, 24); g.lineTo(2, 11); g.closePath(); g.fill(); g.stroke(); label('L', 13, 16, 11, '#D4AF37');
  } else if (type === 'tag') {
    size(22); g.fillStyle = a === '1' ? '#F2EEE8' : 'rgba(242,238,232,.35)'; g.strokeStyle = a === '1' ? '#111' : '#F2EEE8'; g.lineWidth = 1.6;
    if (a !== '1') g.setLineDash([2.5, 2]);
    g.beginPath(); g.moveTo(11, 2); g.lineTo(20, 11); g.lineTo(11, 20); g.lineTo(2, 11); g.closePath(); g.fill(); g.stroke();
  } else return null;
  return { width: cv.width, height: cv.height, data: g.getImageData(0, 0, cv.width, cv.height).data };
}

export default function SiteMap() {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [base, setB] = useState<Base>('satellite');
  const [show, setShow] = useState<string[]>(() => { try { const v = JSON.parse(localStorage.getItem('sitemapShow') ?? 'null'); return Array.isArray(v) ? v.filter((k: string) => ALL.includes(k)) : ALL; } catch { return ALL; } });
  const showRef = useRef(show); showRef.current = show;
  const [q, setQ] = useState(''); const [hits, setHits] = useState<any[] | null>(null);
  const [sel, setSel] = useState<{ kind: Kind; id: string } | null>(() => { const p = new URLSearchParams(location.search); const k = p.get('kind') as Kind | null, id = p.get('id'); return k && id ? { kind: k, id } : null; });
  const [place, setPlace] = useState<any>(null); const [err, setErr] = useState('');
  const { meta } = useMeta();
  // Ask the map (2026-12-15): a layer the AI drew, from this screen's ask box, the Ask panel or a link (?draw=). Checked
  // before use; kept in the address so a reload keeps it; Clear takes it off. Nothing is stored.
  const [drawn, setDrawnState] = useState<Drawn | null>(() => readDrawn(new URLSearchParams(location.search).get('draw')));
  const [asking, setAsking] = useState(false);
  const [mapObj, setMapObj] = useState<maplibregl.Map | null>(null);
  const setDrawn = (d: Drawn | null) => {
    setDrawnState(d);
    const u = new URL(location.href);
    if (d) u.searchParams.set('draw', JSON.stringify({ spec: d.spec.elements.map, headline: d.headline, question: d.question })); else u.searchParams.delete('draw');
    history.replaceState(null, '', u.pathname + u.search);
  };
  useEffect(() => { const f = (e: Event) => { const d = readDrawn((e as CustomEvent).detail); if (d) setDrawn(d); }; addEventListener(DRAW_EVENT, f); return () => removeEventListener(DRAW_EVENT, f); }, []);
  const canAsk = !!meta && ['owner', 'dispatcher', 'office', 'sales', 'manager', 'supervisor'].includes(meta.role);
  const [tagsAt, setTagsAt] = useState(0); // bumps when a tag is added or confirmed, so the map redraws

  const seq = useRef(0);
  const load = async () => {
    const map = mapRef.current; if (!map) return;
    const mine = ++seq.current; // a slower, older answer must not replace the view you just moved to
    const b = map.getBounds(), z = Math.round(map.getZoom());
    try {
      const d = await api(`/api/ops/sitemap/features?bbox=${b.getWest().toFixed(4)},${b.getSouth().toFixed(4)},${b.getEast().toFixed(4)},${b.getNorth().toFixed(4)}&z=${z}&show=${showRef.current.join(',')}`);
      if (mine !== seq.current) return;
      const set = (id: string, fs: any[]) => {
        // Draw every icon these features use before they reach the map, so each one is placed on the first pass.
        for (const f of fs) { const ic = f.properties.icon; if (!map.hasImage(ic)) { const img = drawIcon(ic); if (img) map.addImage(ic, img, { pixelRatio: 2 }); } }
        (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: fs } as any);
      };
      set('ours', d.ours.filter((s: any) => s.lat != null).map((s: any) => pt(s.lon, s.lat, { icon: 'ours', kind: 'site', id: s.id })));
      set('jobs', (d.jobs ?? []).map((j: any) => pt(Number(j.lon) + 0.00025, Number(j.lat) + 0.00025, { icon: 'job', kind: 'site', id: j.site_id, label: j.number })));
      set('yards', (d.yards ?? []).map((y: any) => pt(Number(y.lon), Number(y.lat), { icon: 'yard', kind: 'yard', id: y.id, label: y.name })));
      set('tags', (d.tags ?? []).map((x: any) => pt(Number(x.lon), Number(x.lat), { icon: `tag:${x.confirmed ? 1 : 0}`, kind: 'pt', id: `${x.lat},${x.lon}`, label: x.confirmed ? x.tag : `${x.tag} (not confirmed)` })));
    } catch (e: any) { if (!/Move the map/.test(e.message)) toastErr(e.message); }
  };

  useEffect(() => {
    const map = makeMap(el.current!, 'satellite');
    mapRef.current = map; map.scrollZoom.enable(); setMapObj(map);
    map.on('styleimagemissing', (e: any) => { const img = drawIcon(e.id); if (img && !map.hasImage(e.id)) map.addImage(e.id, img, { pixelRatio: 2 }); });
    map.on('load', () => {
      for (const id of ['ours', 'jobs', 'yards', 'tags', 'sel']) map.addSource(id, { type: 'geojson', data: empty });
      const sym = (id: string) => map.addLayer({ id, type: 'symbol', source: id, layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
      sym('tags'); sym('yards'); sym('ours'); sym('jobs');
      // Names next to jobs, yards and tags once zoomed in. The raster style has no font glyphs, so each label is
      // drawn as a small picture (drawIcon 'lbl:'), made the first time the map asks for it.
      for (const id of ['tags', 'yards', 'jobs']) map.addLayer({ id: `${id}-lbl`, type: 'symbol', source: id, minzoom: 13, filter: ['!=', ['get', 'label'], ''], layout: { 'icon-image': ['concat', 'lbl:', ['get', 'label']], 'icon-anchor': 'top', 'icon-offset': [0, 13], 'icon-optional': true } });
      map.addLayer({ id: 'sel', type: 'circle', source: 'sel', paint: { 'circle-radius': 20, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
      for (const id of ['ours', 'jobs', 'yards', 'tags']) {
        map.on('click', id, (e: any) => { const p = e.features[0].properties; e.originalEvent.stopPropagation(); if (p.kind === 'pt') { const u = new URL(location.href); u.searchParams.set('label', String(p.label).replace(/ \(not confirmed\)$/, '')); history.replaceState(null, '', u.pathname + u.search); } setSel({ kind: p.kind, id: p.id }); });
        map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
        map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
      }
      map.on('moveend', load); load();
      // Open around the company's own places, unless the link already points at one.
      const has = new URLSearchParams(location.search);
      if (!has.get('id') && !has.get('draw')) api('/api/ops/sitemap/start').then(s => { if (s.bounds && mapRef.current === map) map.fitBounds(s.bounds, { padding: 60, maxZoom: 12, animate: false }); }).catch(() => {});
    });
    return () => map.remove();
  }, []);
  useEffect(() => { const m = mapRef.current; if (m?.isStyleLoaded()) setBase(m, base); }, [base]);
  useEffect(() => { localStorage.setItem('sitemapShow', JSON.stringify(show)); load(); }, [show]);
  useEffect(() => { load(); }, [tagsAt]);

  // the site panel
  useEffect(() => {
    const map = mapRef.current;
    const url = new URL(location.href);
    if (sel) { url.searchParams.set('kind', sel.kind); url.searchParams.set('id', sel.id); if (sel.kind !== 'pt') url.searchParams.delete('label'); } else { url.searchParams.delete('kind'); url.searchParams.delete('id'); url.searchParams.delete('label'); }
    history.replaceState(null, '', url.pathname + url.search);
    if (!sel) { setPlace(null); setErr(''); return; }
    setPlace(null); setErr('');
    api(`/api/ops/sitemap/place?kind=${sel.kind}&id=${encodeURIComponent(sel.id)}${new URLSearchParams(location.search).get('label') ? `&label=${encodeURIComponent(new URLSearchParams(location.search).get('label')!)}` : ''}`).then(p => {
      setPlace(p);
      const go = () => {
        const m = mapRef.current!; if (p.lat == null) return;
        (m.getSource('sel') as maplibregl.GeoJSONSource)?.setData({ type: 'FeatureCollection', features: [pt(p.lon, p.lat, {})] } as any);
        const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
        const target = { center: [p.lon, p.lat] as [number, number], zoom: Math.max(m.getZoom(), 15.5) };
        if (m.getCenter().distanceTo(new maplibregl.LngLat(p.lon, p.lat)) > 50 || m.getZoom() < 14) reduce ? m.jumpTo(target) : m.flyTo({ ...target, duration: 1800, essential: true });
      };
      if (map?.isStyleLoaded()) go(); else map?.once('load', go);
    }).catch(e => setErr(e.message));
  }, [sel?.kind, sel?.id]);

  async function search(e?: React.FormEvent) {
    e?.preventDefault(); if (q.trim().length < 2) return;
    try {
      const d = await api(`/api/ops/sitemap/search?q=${encodeURIComponent(q.trim())}`);
      setHits(d.results);
      if (d.results.length === 1) pick(d.results[0]);
      if (!d.results.length) toast('Nothing matches. Try one of your sites, or a full address.');
    } catch (err: any) { toastErr(err.message); }
  }
  const pick = (h: any) => setSel({ kind: h.kind, id: h.id });
  const toggle = (k: string) => setShow(s => (s.includes(k) ? s.filter(x => x !== k) : [...s, k]));

  const hitList = hits && <section className="sm-hits" aria-label="Search results">
              <div className="row tiny mute" style={{ padding: '6px 0' }}><span>Search results for "{q}"</span><span className="sp" /><button className="linkish tiny" onClick={() => setHits(null)}>Clear</button></div>
              {hits.length === 0 ? <div className="small mute" style={{ padding: '6px 0' }}>Nothing matches that.</div> : hits.map((h, i) => (
                <button key={i} className={`fx-row sm-hit ${sel?.id === h.id ? 'on' : ''}`} onClick={() => pick(h)}>
                  <span><b>{h.label}</b><br /><span className="tiny mute">{h.sub}</span></span>
                  <span className="tiny mute">{({ site: 'Your site', yard: 'Your location', pt: 'Address' } as any)[h.kind]}</span>
                </button>))}
            </section>;

  return (
    <div className="fx sm-map">
      <div className="fx-map">
        <div ref={el} style={{ position: 'absolute', inset: 0 }} />
        <form className="fx-search" onSubmit={search} role="search">
          <input className="input" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Your site or an address" aria-label="Search the map" autoCapitalize="off" />
          <button className="btn">Find</button>
        </form>
        <div className="fx-ctl">
          <div className="seg">{(['satellite', 'hybrid', 'road'] as Base[]).map(b => <button key={b} className={base === b ? 'on' : ''} onClick={() => setB(b)}>{b[0].toUpperCase() + b.slice(1)}</button>)}</div>
          <button className="btn ghost sm fx-locate" onClick={() => navigator.geolocation?.getCurrentPosition(p => mapRef.current?.flyTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 13 }), () => toast('Location is off for this browser.'))} title="My location" aria-label="My location">{Icon.locate}</button>
        </div>
        <div className="sm-chiprow" role="group" aria-label="Show on the map">
          {LAYERS.filter(([k]) => k !== 'tags').map(([k, label]) => <button key={k} type="button" className="sm-lchip" aria-pressed={show.includes(k)} onClick={() => toggle(k)}><Key k={k} />{label}</button>)}
        </div>
        {drawn && <DrawnLayer map={mapObj} drawn={drawn} onClear={() => setDrawn(null)} />}
      </div>

      <aside className="fx-side">
        {canAsk && <MapAsk onDrawn={setDrawn} busy={asking} setBusy={setAsking} />}
        <div className="fx-list sm-layers">
          {hitList}
          <section className="sm-legend">
            <div className="tiny mute" style={{ marginBottom: 6 }}>On the map</div>
            {LAYERS.map(([k, label]) => (
              <label key={k} className="sm-layer">
                <input type="checkbox" checked={show.includes(k)} onChange={() => toggle(k)} />
                <Key k={k} />
                {label}
              </label>
            ))}
            <div className="tiny mute" style={{ marginTop: 4 }}>Imagery tags are what your team marked on the picture. A dashed tag is not confirmed yet.</div>
          </section>
          <div className="tiny mute">Imagery: Azure Maps.</div>
        </div>
        {sel && <Panel place={place} err={err} onClose={() => setSel(null)} onTagged={() => setTagsAt(n => n + 1)} />}
      </aside>
    </div>
  );
}

function ImageryTags({ lat, lon, onTagged }: { lat: number; lon: number; onTagged: () => void }) {
  const [d, setD] = useState<{ kinds: string[]; tags: any[] } | null>(null);
  const [tag, setTag] = useState(''); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  const load = () => api(`/api/ops/sitemap/tags?lat=${lat}&lon=${lon}`).then(setD).catch(() => setD({ kinds: [], tags: [] }));
  useEffect(() => { load(); }, [lat, lon]);
  async function add(e: React.FormEvent) {
    e.preventDefault(); if (!tag) return; setBusy(true);
    try { await api('/api/ops/sitemap/tags', { method: 'POST', json: { lat, lon, tag, note } }); setTag(''); setNote(''); toast('Tagged. It shows as not confirmed until someone else confirms it.'); load(); onTagged(); }
    catch (err: any) { toastErr(err.message); } finally { setBusy(false); }
  }
  const act = async (url: string, method: string, msg: string) => { try { await api(url, { method }); toast(msg); load(); onTagged(); } catch (err: any) { toastErr(err.message); } };
  if (!d) return null;
  return (
    <section className="sm-tags">
      <h3>On the picture</h3>
      {d.tags.length === 0 ? <div className="small mute">Nobody has tagged anything here yet.</div> : d.tags.map(x => (
        <div key={x.id} className="fx-row">
          <span><b className="small">{x.tag}</b>{x.note && <span className="small"> · {x.note}</span>}<br /><span className="tiny mute">{x.confirmed ? `Confirmed by ${x.confirmedBy}` : 'Not confirmed'} · tagged by {x.by}{x.km > 0.05 ? ` · ${Math.round(x.km * 1000)} m away` : ''}</span></span>
          <span className="row" style={{ gap: 4 }}>
            {!x.confirmed && <button className="btn ghost sm" onClick={() => act(`/api/ops/sitemap/tags/${x.id}/confirm`, 'POST', 'Confirmed.')}>Confirm</button>}
            {x.mine && <button className="btn ghost sm" aria-label={`Remove ${x.tag}`} onClick={() => act(`/api/ops/sitemap/tags/${x.id}`, 'DELETE', 'Removed.')}>Remove</button>}
          </span>
        </div>
      ))}
      <form className="sm-tagform" onSubmit={add}>
        <label className="tiny mute" htmlFor="sm-tag">Tag what you see here</label>
        <div className="row" style={{ gap: 6 }}>
          <select id="sm-tag" className="select sm" value={tag} onChange={e => setTag(e.target.value)}><option value="">Pick one</option>{d.kinds.map(k => <option key={k}>{k}</option>)}</select>
          <input className="input sm" style={{ flex: 1, minWidth: 0 }} value={note} onChange={e => setNote(e.target.value)} placeholder="Note (optional)" aria-label="Note" maxLength={1000} />
          <button className="btn sm" disabled={!tag || busy}>Tag</button>
        </div>
      </form>
    </section>
  );
}

function Panel({ place: p, err, onClose, onTagged }: { place: any; err: string; onClose: () => void; onTagged: () => void }) {
  if (err) return <div className="fx-sheet" role="dialog" aria-label="Site"><button className="fx-close" onClick={onClose} aria-label="Close">×</button><p className="small" style={{ padding: '56px 20px' }}>{err}</p></div>;
  if (!p) return <div className="fx-sheet" role="dialog" aria-label="Loading site"><button className="fx-close" onClick={onClose} aria-label="Close">×</button><p className="mute small" style={{ padding: '56px 20px' }}>Loading…</p></div>;
  const gps = p.lat != null ? `${Number(p.lat).toFixed(5)}, ${Number(p.lon).toFixed(5)}` : '';
  const ours = p.ours ?? { sites: [], jobs: [], contacts: [] };
  return (
    <div className="fx-sheet" role="dialog" aria-label={p.title}>
      <div className="fx-hero">
        {p.lat != null && <img src={`/api/sat?lat=${p.lat}&lon=${p.lon}&z=16`} alt="" />}
        <button className="fx-close" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className="fx-body">
        <div>
          <div className="eyebrow">{({ site: 'Your site', yard: 'Your location', pt: 'Address' } as any)[p.kind]}</div>
          <h2>{p.title}</h2>
          {p.lsd && <div className="small mute">{p.lsd}</div>}
        </div>
        {gps && <div className="fx-actions">
          {p.lat != null && <Directions lat={Number(p.lat)} lon={Number(p.lon)} />}
          <button className="btn ghost" onClick={() => { navigator.clipboard?.writeText(gps); toast(`Copied ${gps}`); }}>Copy GPS</button>
        </div>}

        {ours.sites.length > 0 && <section>
          <h3>Your work here</h3>
          {ours.next && <div className="fx-note"><b>Next job</b><Link to={`/jobs/${ours.next.id}`}>{ours.next.number} · {ours.next.title} · {fmtDay(ours.next.req_date)} {ours.next.req_start}</Link></div>}
          {ours.sites.map((s: any) => <div key={s.id} className="fx-row"><span><b>{s.customer}</b> · {s.name}</span>{s.customer_id && <Link to={`/customers/${s.customer_id}`}>Customer</Link>}</div>)}
          {ours.sites.some((s: any) => s.access_notes) && <div className="small" style={{ marginTop: 6 }}><b>Access:</b> {ours.sites.map((s: any) => s.access_notes).filter(Boolean).join(' · ')}</div>}
          {ours.jobs.slice(0, 6).map((j: any) => <Link key={j.id} to={`/jobs/${j.id}`} className="fx-row"><span className="mono">{j.number}</span><span className="small">{j.title}</span><span className="tiny mute">{fmtDay(j.req_date)}</span></Link>)}
          {ours.contacts.length > 0 && <div style={{ marginTop: 8 }}>{ours.contacts.slice(0, 4).map((c: any) => <div key={c.id} className="fx-contact"><span className="sp"><b className="small">{c.name}</b> <span className="tiny mute">{c.role}</span></span>{c.phone && <a className="btn ghost sm" href={`tel:${c.phone}`}>Call</a>}</div>)}</div>}
        </section>}

        {p.kind === 'site' && p.site?.access_notes && ours.sites.length === 0 && <section><h3>Access</h3><div className="small">{p.site.access_notes}</div></section>}

        {p.lat != null && <ImageryTags lat={Number(p.lat)} lon={Number(p.lon)} onTagged={onTagged} />}
        {p.entity && <Comments entity={p.entity} id={p.id} title="Team notes" />}
      </div>
    </div>
  );
}
