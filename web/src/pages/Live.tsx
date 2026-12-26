// Live location for owner and schedulers (worker/src/ops/live.ts): who is on shift, where their phone last was, the
// vehicle and job they're booked on. Only people who turned sharing on for the shift appear on the map.
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { homeView, makeMap, maplibregl } from '../map';
import { Link, Skeleton } from '../ui';
import { useMeta, can } from '../ops';
import { PRODUCT } from '../../../worker/src/brand';

interface P { person_id: string; name: string; onShift: boolean; sharing: boolean; at: string | null; local: string | null; minutes: number | null; lat: number | null; lon: number | null; accuracy: number | null; speed_kmh: number | null; status?: string; place?: string; unit: { id: string; unit_no: string; type: string } | null; job: { id: string; number: string; customer: string; site: string } | null; trail: [number, number][] }
interface D { demo: boolean; date: string; keepDays: number; staleMinutes: number; people: P[] }

const initials = (n: string) => n.split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase();
const ago = (m: number | null) => m == null ? '' : m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`;
const esc = (s: string) => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));

export default function Live() {
  const { meta } = useMeta();
  const [d, setD] = useState<D | null>(null);
  const [err, setErr] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markers = useRef(new Map<string, maplibregl.Marker>());
  const fitted = useRef(false);

  useEffect(() => {
    let alive = true;
    const tick = () => api('/api/ops/live').then(r => { if (alive) { setD(r); setErr(''); } }).catch(e => { if (alive) setErr(e.message); });
    tick(); const iv = setInterval(tick, 20_000);
    return () => { alive = false; clearInterval(iv); };
  }, []);

  useEffect(() => {
    if (!el.current || mapRef.current) return;
    const map = makeMap(el.current, 'road', ...homeView());
    map.on('load', () => {
      map.addSource('trails', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'trails', type: 'line', source: 'trails', paint: { 'line-color': '#b45309', 'line-width': 2, 'line-opacity': 0.5 } });
    });
    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; markers.current.clear(); };
  }, [d != null]);

  useEffect(() => {
    const map = mapRef.current; if (!map || !d) return;
    const shown = d.people.filter(p => p.lat != null && p.lon != null);
    const seen = new Set<string>();
    for (const p of shown) {
      seen.add(p.person_id);
      const stale = (p.minutes ?? 0) > d.staleMinutes;
      let mk = markers.current.get(p.person_id);
      if (!mk) {
        const wrap = document.createElement('div');
        wrap.innerHTML = '<button type="button" class="live-pin"></button>';
        wrap.firstElementChild!.addEventListener('click', () => setSel(p.person_id));
        mk = new maplibregl.Marker({ element: wrap }).setLngLat([p.lon!, p.lat!]).addTo(map);
        markers.current.set(p.person_id, mk);
      }
      const pin = mk.getElement().firstElementChild as HTMLElement;
      pin.className = `live-pin${stale ? ' stale' : ''}${sel === p.person_id ? ' on' : ''}`;
      pin.setAttribute('aria-label', `${p.name}${p.unit ? `, ${p.unit.unit_no}` : ''}, ${stale ? `last seen ${ago(p.minutes)}` : 'live'}`);
      pin.innerHTML = `${esc(initials(p.name))}<span>${esc(p.name)}${p.unit ? ` · ${esc(p.unit.unit_no)}` : ''}</span>`;
      mk.setLngLat([p.lon!, p.lat!]);
    }
    for (const [id, mk] of markers.current) if (!seen.has(id)) { mk.remove(); markers.current.delete(id); }
    const src = map.getSource('trails') as maplibregl.GeoJSONSource | undefined;
    src?.setData({ type: 'FeatureCollection', features: shown.filter(p => p.trail.length > 1).map(p => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: p.trail }, properties: {} })) } as any);
    if (!fitted.current && shown.length) {
      fitted.current = true;
      const b = new maplibregl.LngLatBounds(); shown.forEach(p => b.extend([p.lon!, p.lat!]));
      map.fitBounds(b, { padding: 60, maxZoom: 12, duration: 0 });
    }
  }, [d, sel]);

  function focus(p: P) {
    setSel(p.person_id);
    if (p.lat != null && p.lon != null) mapRef.current?.flyTo({ center: [p.lon, p.lat], zoom: 12, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 600 });
  }

  if (err && !d) return <div className="empty">{err}</div>;
  if (!d) return <Skeleton rows={8} />;
  const sharing = d.people.filter(p => p.sharing).length, onShift = d.people.filter(p => p.onShift).length;
  return (
    <div className="live-page">
      <div className="row wrap" style={{ justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
        <div>
          <h1 style={{ margin: 0 }}>Live location</h1>
          <div className="small mute">{d.demo ? 'Made-up teams, moving with the demo vehicles. ' : ''}{onShift} on shift · {sharing} sharing their location. Updates every 20 seconds.</div>
        </div>
        {can(meta, 'admin') && !d.demo && <Link to="/settings#live" className="btn ghost sm">Keep for {d.keepDays} day{d.keepDays === 1 ? '' : 's'}</Link>}
      </div>
      <div className="live-grid">
        <div ref={el} className="live-map" aria-label="Map of people on shift" />
        <div className="sheet live-list">
          <div className="sheet-h"><h2>On shift today</h2></div>
          <div className="sheet-b">
            {d.people.length === 0 && <p className="small mute" style={{ margin: 0 }}>Nobody has tapped Start day yet. When someone does, and turns on Share my location on My day, they show here.</p>}
            <ul className="live-people">
              {d.people.map(p => {
                const stale = (p.minutes ?? 0) > d.staleMinutes;
                return (
                  <li key={p.person_id} className={sel === p.person_id ? 'on' : ''}>
                    <button type="button" onClick={() => focus(p)} disabled={p.lat == null}>
                      <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                        <b>{p.name}</b>
                        {p.lat == null ? <span className="pill">{p.onShift ? 'Not sharing' : 'Off shift'}</span> : stale ? <span className="pill amber">Last seen {ago(p.minutes)}</span> : <span className="pill green">Live · {p.local}</span>}
                      </div>
                      <div className="small mute">
                        {[p.unit ? p.unit.unit_no : '', p.status ?? '', p.job ? `${p.job.number} · ${p.job.customer ?? ''}${p.job.site ? ` · ${p.job.site}` : ''}` : '', p.place && !p.job ? p.place : '', p.speed_kmh ? `${Math.round(p.speed_kmh)} km/h` : ''].filter(Boolean).join(' · ') || (p.lat == null ? (p.onShift ? 'On shift. Location sharing is off.' : 'Ended the day.') : 'Not booked on a job right now')}
                      </div>
                      {p.accuracy != null && p.accuracy > 200 && <div className="tiny mute">Rough position (within about {Math.round(p.accuracy)} m)</div>}
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="tiny mute" style={{ margin: '12px 0 0' }}>
              Each person turns sharing on for their own shift and can turn it off. It stops at End day, and a phone sends only while {PRODUCT} is open on its screen, so a locked phone shows as "last seen". Only owners and schedulers see this page. Positions are deleted after {d.keepDays} day{d.keepDays === 1 ? '' : 's'}.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
