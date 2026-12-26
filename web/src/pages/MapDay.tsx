// Map view of one day on the board: locations, every job site (red = urgent and unfilled, amber = needs units,
// ink = covered), a line from each vehicle's location (or its previous job) to where it's going, the vehicles themselves
// (live GPS when a telematics account is connected, otherwise where the board puts them), staff sharing their
// location, and each salesperson's planned stops. Satellite by default (DECISIONS, location map standard).
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { makeMap, setBase, maplibregl, type Base, homeView } from '../map';
import { hm, typeLabel, useMeta, can, type Board } from '../ops';

type Layer = 'trucks' | 'crew' | 'sales';
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const esc = (s: string) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export function MapDay({ b, yard, onJob }: { b: Board; yard: string; onJob: (id: string) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [gps, setGps] = useState<{ source: any; units: any[] } | null>(null);
  const markers = useRef(new Map<string, maplibregl.Marker>());
  const { meta } = useMeta();
  const [base, setB] = useState<Base>('satellite');
  const [show, setShow] = useState<Record<Layer, boolean>>({ trucks: true, crew: true, sales: true });
  const [crew, setCrew] = useState<any[] | null>(null);
  const [sales, setSales] = useState<any[] | null>(null);
  const crewMk = useRef(new Map<string, maplibregl.Marker>());
  const salesMk = useRef<maplibregl.Marker[]>([]);
  const [ready, setReady] = useState(false);
  const canCrew = can(meta, 'live.view'), canSales = can(meta, 'sites');
  // Staff on shift who share their location (owner and schedulers only), every 30 s.
  useEffect(() => {
    if (!canCrew) return; let alive = true;
    const tick = () => api('/api/ops/live').then(r => { if (alive) setCrew((r.people ?? []).filter((p: any) => p.lat != null)); }).catch(() => {});
    tick(); const iv = setInterval(tick, 30000);
    return () => { alive = false; clearInterval(iv); };
  }, [canCrew]);
  // Each salesperson's planned stops for the day.
  useEffect(() => { if (canSales) api(`/api/ops/sites/routes?day=${b.date}`).then(r => setSales(r.routes)).catch(() => setSales([])); }, [canSales, b.date]);
  // Live vehicle positions (telematics or the demo feed), refreshed every 5 s.
  useEffect(() => {
    let alive = true;
    const tick = () => api('/api/ops/gps').then(g => { if (alive) setGps(g); }).catch(() => {});
    tick(); const iv = setInterval(tick, 5000);
    return () => { alive = false; clearInterval(iv); };
  }, []);
  useEffect(() => {
    const map = mapRef.current; if (!map || !gps) return;
    const seen = new Set<string>();
    for (const u of show.trucks && b.date === b.today ? gps.units : []) {
      if (yard && b.units.find(x => x.id === u.unit_id)?.yard_id !== yard) continue;
      seen.add(u.unit_id);
      const cls = u.status === 'driving' ? 'driving' : u.status === 'on site' || u.status === 'booked' ? 'onsite' : u.status === 'at location' ? 'yard' : u.status === 'in shop' ? 'shop' : u.status === 'down' ? 'down' : u.status === 'repair' ? 'repair' : '';
      let mk = markers.current.get(u.unit_id);
      if (!mk) {
        const wrap = document.createElement('div');
        wrap.innerHTML = `<div class="truck-pin" data-peek="unit:${u.unit_id}"></div>`;
        mk = new maplibregl.Marker({ element: wrap }).setLngLat([u.lon, u.lat]).addTo(map);
        markers.current.set(u.unit_id, mk);
      }
      const pin = mk.getElement().firstElementChild as HTMLElement;
      pin.className = `truck-pin ${cls}`;
      pin.innerHTML = `${esc(u.unit_no.replace(/^([A-Z]+)-/, '$1'))}<span>${esc(u.unit_no)} · ${u.status === 'driving' ? `${Math.round(u.speed_kmh)} km/h` : esc(u.place ?? u.status)}</span>`;
      pin.setAttribute('aria-label', `${u.unit_no}, ${u.place ?? u.status}`);
      mk.setLngLat([u.lon, u.lat]);
    }
    for (const [id, mk] of markers.current) if (!seen.has(id)) { mk.remove(); markers.current.delete(id); }
  }, [gps, yard, show.trucks, ready, b.date, b.today]);

  // Staff pins: initials, name and what they're on in the label; opens the person.
  useEffect(() => {
    const map = mapRef.current; if (!map || !ready) return;
    const seen = new Set<string>();
    for (const p of show.crew && b.date === b.today ? crew ?? [] : []) {
      seen.add(p.person_id);
      let mk = crewMk.current.get(p.person_id);
      if (!mk) { const w = document.createElement('div'); w.innerHTML = `<button type="button" class="live-pin" data-peek="person:${esc(p.person_id)}"></button>`; mk = new maplibregl.Marker({ element: w }).setLngLat([p.lon, p.lat]).addTo(map); crewMk.current.set(p.person_id, mk); }
      const pin = mk.getElement().firstElementChild as HTMLElement;
      const stale = p.minutes != null && p.minutes > 15;
      pin.className = `live-pin${stale ? ' stale' : ''}`;
      pin.innerHTML = `${esc(initials(p.name))}<span>${esc(p.name)}${p.job ? ` · ${esc(p.job.number)}` : p.unit ? ` · ${esc(p.unit.unit_no)}` : ''}${p.local ? ` · ${esc(p.local)}` : ''}</span>`;
      pin.setAttribute('aria-label', `${p.name}${p.local ? `, last seen ${p.local}` : ''}`);
      mk.setLngLat([p.lon, p.lat]);
    }
    for (const [id, mk] of crewMk.current) if (!seen.has(id)) { mk.remove(); crewMk.current.delete(id); }
  }, [crew, show.crew, ready, b.date, b.today]);

  // Sales routes: a dashed line through each person's stops in order, numbered stops, the owner's name at the start.
  useEffect(() => {
    const map = mapRef.current; if (!map || !ready || !map.getSource('sales')) return;
    const routes = show.sales ? sales ?? [] : [];
    const lines = routes.filter(r => r.stops.length > 1).map(r => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: r.stops.map((x: any) => [x.lon, x.lat]) }, properties: { who: r.who } }));
    (map.getSource('sales') as maplibregl.GeoJSONSource).setData({ type: 'FeatureCollection', features: lines } as any);
    for (const m of salesMk.current) m.remove(); salesMk.current = [];
    for (const r of routes) r.stops.forEach((x: any, i: number) => {
      const w = document.createElement('div');
      w.innerHTML = `<a class="stop-pin${x.done ? ' done' : ''}" href="/sitemap?kind=facility&id=${encodeURIComponent(x.facility_id)}" aria-label="${esc(r.who)}, stop ${i + 1}: ${esc(x.name)}">${i + 1}<span>${esc(r.who)} · ${i + 1}. ${esc(x.name)}${x.operator ? ` · ${esc(x.operator)}` : ''}</span></a>`;
      salesMk.current.push(new maplibregl.Marker({ element: w }).setLngLat([x.lon, x.lat]).addTo(map));
    });
  }, [sales, show.sales, ready]);
  useEffect(() => { const m = mapRef.current; if (m && ready) setBase(m, base); }, [base, ready]);

  const data = () => {
    const units = new Map(b.units.map(u => [u.id, u]));
    const yards = new Map(b.yards.map(y => [y.id, y]));
    const jobs = b.jobs.filter(j => j.lat != null && (!yard || b.bookings.some(x => x.job_id === j.id && units.get(x.unit_id)?.yard_id === yard) || (!b.bookings.some(x => x.job_id === j.id))));
    const sites = jobs.map(j => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [j.lon, j.lat] }, properties: { id: j.id, state: j.open > 0 ? (j.priority === 'urgent' ? 'urgent' : 'open') : 'covered', label: `${j.req_start} ${j.number}${(j as any).site_from_customer ? " · customer's site" : ''}` } }));
    const lines: any[] = [];
    for (const u of b.units) {
      const mine = b.bookings.filter(x => x.unit_id === u.id && x.kind === 'job' && x.lat != null).sort((a, c) => a.start_at.localeCompare(c.start_at));
      if (!mine.length || (yard && u.yard_id !== yard)) continue;
      const y = yards.get(u.yard_id);
      let from: [number, number] | null = y?.lat != null ? [y.lon!, y.lat] : null;
      for (const x of mine) { const to: [number, number] = [x.lon!, x.lat!]; if (from) lines.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [from, to] }, properties: { unit: u.unit_no } }); from = to; }
    }
    const yardPts = b.yards.filter(y => y.lat != null && (!yard || y.id === yard)).map(y => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [y.lon, y.lat] }, properties: { name: `${y.name.replace(/ yard$/, '')} · ${b.units.filter(u => u.yard_id === y.id).length} trucks` } }));
    return { sites: { type: 'FeatureCollection', features: sites }, lines: { type: 'FeatureCollection', features: lines }, yards: { type: 'FeatureCollection', features: yardPts }, jobs };
  };

  useEffect(() => {
    const map = makeMap(el.current!, 'satellite', ...homeView());
    mapRef.current = map;
    map.scrollZoom.enable();
    map.on('load', () => {
      const d = data();
      map.addSource('lines', { type: 'geojson', data: d.lines as any });
      map.addLayer({ id: 'lines', type: 'line', source: 'lines', paint: { 'line-color': '#fffdf8', 'line-width': 2, 'line-opacity': 0.8, 'line-dasharray': [2, 1.5] } });
      map.addSource('sales', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } as any });
      map.addLayer({ id: 'sales', type: 'line', source: 'sales', paint: { 'line-color': '#D4AF37', 'line-width': 2.5, 'line-opacity': 0.9, 'line-dasharray': [1, 1.2] } });
      map.addSource('yards', { type: 'geojson', data: d.yards as any });
      map.addLayer({ id: 'yards', type: 'circle', source: 'yards', paint: { 'circle-radius': 9, 'circle-color': '#1d1b16', 'circle-stroke-color': '#fffdf8', 'circle-stroke-width': 3 } });
      // Location names as HTML labels (the raster style has no font glyphs for map text).
      for (const f of d.yards.features as any[]) { const div = document.createElement('div'); div.textContent = f.properties.name; div.style.cssText = 'font:600 11.5px var(--sans);background:#fffdf8;border:1px solid #e3ddcf;border-radius:4px;padding:1px 6px;transform:translateY(18px)'; new maplibregl.Marker({ element: div }).setLngLat(f.geometry.coordinates).addTo(map); }
      map.addSource('sites', { type: 'geojson', data: d.sites as any });
      map.addLayer({ id: 'sites', type: 'circle', source: 'sites', paint: { 'circle-radius': 8, 'circle-color': ['match', ['get', 'state'], 'urgent', '#a8432e', 'open', '#c9861f', '#4a4436'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
      map.on('click', 'sites', (e: any) => setSel(e.features[0].properties.id));
      map.on('mouseenter', 'sites', () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', 'sites', () => (map.getCanvas().style.cursor = ''));
      const pts = [...d.sites.features, ...d.yards.features].map((f: any) => f.geometry.coordinates as [number, number]);
      setReady(true);
      if (pts.length > 1) { const bb = pts.reduce((a, p) => [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[2], p[0]), Math.max(a[3], p[1])], [180, 90, -180, -90]); map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: { top: 110, bottom: 60, left: 60, right: 60 }, maxZoom: 10, duration: 0 }); }
    });
    return () => map.remove();
  }, []);
  useEffect(() => { // keep the map in step with live board updates
    const map = mapRef.current; if (!map || !map.isStyleLoaded() || !map.getSource('sites')) return;
    const d = data();
    (map.getSource('sites') as maplibregl.GeoJSONSource).setData(d.sites as any);
    (map.getSource('lines') as maplibregl.GeoJSONSource).setData(d.lines as any);
    (map.getSource('yards') as maplibregl.GeoJSONSource).setData(d.yards as any);
  }, [b, yard]);

  const j = sel ? b.jobs.find(x => x.id === sel) : null;
  const bks = j ? b.bookings.filter(x => x.job_id === j.id) : [];
  // Directions start at the location of the first vehicle booked on it (desktop-app ask: Apple Maps asks "Choose an origin" otherwise).
  const from = (() => { const u = bks.map(x => b.units.find(u => u.id === x.unit_id)).find(Boolean); const y = b.yards.find(y => y.id === (u?.yard_id ?? yard)) ?? (b.yards.length === 1 ? b.yards[0] : undefined); return y?.lat != null ? { lat: y.lat, lon: y.lon! } : null; })();
  const noCoords = b.jobs.filter(x => x.lat == null).length;
  return (
    <div className="mapday">
      <div ref={el} style={{ position: 'absolute', inset: 0 }} />
      <div className="map-tools">
        <div className="seg" role="group" aria-label="Map type">{(['satellite', 'road'] as Base[]).map(x => <button key={x} className={base === x ? 'on' : ''} aria-pressed={base === x} onClick={() => setB(x)}>{x === 'satellite' ? 'Satellite' : 'Road'}</button>)}</div>
        <div className="seg" role="group" aria-label="Show on the map">
          <button className={show.trucks ? 'on' : ''} aria-pressed={show.trucks} onClick={() => setShow(s => ({ ...s, trucks: !s.trucks }))}>Vehicles</button>
          {canCrew && <button className={show.crew ? 'on' : ''} aria-pressed={show.crew} onClick={() => setShow(s => ({ ...s, crew: !s.crew }))}>Staff{crew ? ` ${crew.length}` : ''}</button>}
          {canSales && <button className={show.sales ? 'on' : ''} aria-pressed={show.sales} onClick={() => setShow(s => ({ ...s, sales: !s.sales }))}>Sales routes{sales ? ` ${sales.length}` : ''}</button>}
        </div>
      </div>
      <div className="legend">
        {gps?.source && gps.source.status !== 'board' && <div style={{ fontWeight: 600 }}>Vehicles live · {gps.source.status === 'demo' ? 'demo GPS feed' : gps.source.provider} · <span style={{ color: 'var(--blue)' }}>driving</span> · <span style={{ color: 'var(--green)' }}>on site</span></div>}
        {gps?.source?.status === 'board' && <div><b>Vehicles where the board has them</b> · <span style={{ color: 'var(--green)' }}>on a job now</span> · at the location otherwise<div className="tiny mute">Live GPS is optional: connect Samsara, Geotab or Motive in Connections.</div></div>}
        <div><span className="dot" style={{ background: '#a8432e' }} /> Urgent, needs units</div><div><span className="dot" style={{ background: '#c9861f' }} /> Needs units or staff</div><div><span className="dot" style={{ background: '#4a4436' }} /> Covered</div><div><span className="dot" style={{ background: '#1d1b16', outline: '2px solid #fff' }} /> Location · dashed = vehicle's route</div>
        {canCrew && show.crew && <div><span className="dot" style={{ background: 'var(--accent-fill)' }} /> Staff sharing their location{crew && !crew.length ? ': nobody right now' : ''}</div>}
        {canSales && show.sales && <div><span className="dot" style={{ background: '#D4AF37' }} /> Sales stops planned for the day{sales && !sales.length ? ': none' : ''}</div>}
        {b.date !== b.today && <div className="mute">Vehicles and staff show on today's map only.</div>}
        {noCoords > 0 && <div className="mute">{noCoords} job{noCoords > 1 ? 's' : ''} without a site location</div>}
      </div>
      {j && (
        <div className="drawer" style={{ bottom: 'auto' }}>
          <div className="sheet-h"><div><b>{j.number} · {j.customer}</b><div className="tiny mute">{j.title}</div></div><button className="x" onClick={() => setSel(null)}>×</button></div>
          <div className="sheet-b small stack" style={{ gap: 6 }}>
            <div>{j.req_start}, {j.hours} h · <span className="mono">{j.lsd}</span></div>
            {(j as any).site_from_customer ? <div className="tiny mute">This job has no site. It is shown at {j.customer}'s only site{(j as any).site_name ? `, ${(j as any).site_name}` : ''}. Set the site on the job to be sure.</div> : null}
            <div className="needs">{j.needs.map(n => <span key={n.type} className={`need ${n.booked >= n.qty ? 'ok' : ''}`}>{typeLabel(b.types, n.type)} {n.booked}/{n.qty}</span>)}</div>
            {bks.map(x => <div key={x.id}><b className="mono">{b.units.find(u => u.id === x.unit_id)?.unit_no}</b> {hm(x.start_at)}–{hm(x.end_at)} · {x.crew.map(c => c.name).join(', ') || 'no staff'}</div>)}
            <div className="row"><button className="btn sm" onClick={() => onJob(j.id)}>Open job</button>{j.lat != null && <><a className="btn ghost sm" href={`https://maps.apple.com/?${from ? `saddr=${from.lat},${from.lon}&` : ''}daddr=${j.lat},${j.lon}&dirflg=d`} target="_blank" rel="noreferrer">Apple Maps</a><a className="btn ghost sm" href={`https://www.google.com/maps/dir/?api=1${from ? `&origin=${from.lat},${from.lon}` : ''}&destination=${j.lat},${j.lon}`} target="_blank" rel="noreferrer">Google Maps</a></>}</div>
          </div>
        </div>
      )}
    </div>
  );
}
