// Roads and addresses: find any legal subdivision's GPS point (official Alberta Township System grid), and road
// conditions, roadwork, closures and highway cameras from Alberta 511 along each vehicle's route today.
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { makeMap, setBase, maplibregl, type Base } from '../map';
import { Link, toast, Skeleton, toastErr } from '../ui';
import { useMeta, can } from '../ops';

export function RoadList({ r, compact }: { r: any; compact?: boolean }) {
  const bad = r.conditions.filter((c: any) => c.bad);
  const show = compact ? bad.slice(0, 4) : bad;
  const clear = r.conditions.filter((c: any) => !c.bad);
  return (
    <div className="roads">
      {clear.length > 0 && <div className="road"><span className="road-c">{clear[0].condition}</span><span className="small">{[...new Set(clear.map((c: any) => c.road))].join(', ')}</span></div>}
      {show.map((c: any, i: number) => <div key={i} className={`road ${c.bad ? 'bad' : ''}`}><span className="road-c">{c.condition}{c.also ? `, ${c.also}` : ''}</span><span className="small"><b>{c.road}</b> {c.where}</span>{c.visibility && c.visibility !== 'Good' && <span className="tiny mute">Visibility {c.visibility}</span>}</div>)}
      {r.events.slice(0, compact ? 2 : 8).map((e: any, i: number) => <div key={'e' + i} className="road rev"><span className="road-c">{String(e.type).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (x: string) => x.toUpperCase())}</span><span className="small">{e.details || e.what}</span></div>)}
      {!compact && r.cameras.length > 0 && <div className="small" style={{ marginTop: 6 }}>Cameras: {r.cameras.map((c: any, i: number) => <span key={i}>{i ? ' · ' : ''}<a href={c.url} target="_blank" rel="noreferrer">{c.where}</a></span>)}</div>}
      {r.conditions.length === 0 && r.events.length === 0 && <div className="small mute">No reports on this route.</div>}
      <div className="tiny mute" style={{ marginTop: 4 }}>Alberta 511 · updated {r.conditions[0]?.updated ?? 'today'}</div>
    </div>
  );
}

/** For a job page / day sheet stop. */
export function RoadReport({ jobId, compact }: { jobId: string; compact?: boolean }) {
  const [r, setR] = useState<any>(null); const [err, setErr] = useState('');
  useEffect(() => { api(`/api/ops/roads/report?job=${jobId}`).then(r => r.outside ? setErr('-') : r.unavailable ? setErr(r.unavailable) : setR(r)).catch(e => setErr(e.message)); }, [jobId]);
  if (err) return compact || err === '-' ? null : <div className="sheet"><div className="sheet-h"><h2>Road report</h2></div><div className="sheet-b small mute">{err}</div></div>;
  if (!r) return compact ? null : <div className="sheet"><div className="sheet-h"><h2>Road report</h2></div><Skeleton rows={2} /></div>;
  if (compact) return <div className={`road-mini ${r.alerts ? 'bad' : ''}`}><b>Roads:</b> {r.alerts ? `${r.alerts} alert${r.alerts > 1 ? 's' : ''}` : r.worst ?? 'no reports'}<RoadList r={r} compact /></div>;
  return <div className="sheet"><div className="sheet-h"><div><h2>Road report</h2><div className="tiny mute">{r.from} → {r.to}</div></div>{r.alerts > 0 ? <span className="pill amber">{r.alerts} alert{r.alerts > 1 ? 's' : ''}</span> : <span className="pill green">Clear</span>}</div><div className="sheet-b"><RoadList r={r} /></div></div>;
}

type Pt = { lat: number; lon: number };
type Hit = Pt & { lsd: string; directions: string; apple: string; yard?: (Pt & { name: string }) | null; sites: any[]; nearSites?: any[]; facilities: any[] };
const LIST_KEY = 'sr-lsd-list';
const ll = (p: Pt) => `${p.lat},${p.lon}`;
const gmaps = (h: Pt, from?: Pt | null) => `https://www.google.com/maps/dir/?api=1${from ? `&origin=${ll(from)}` : ''}&destination=${ll(h)}&travelmode=driving`;
const amaps = (h: Pt, from?: Pt | null) => `https://maps.apple.com/?${from ? `saddr=${ll(from)}&` : ''}daddr=${ll(h)}&dirflg=d`;
/** Google Maps takes an origin, up to 8 stops between and a destination in one link on every device (desktop-app: split
 *  "Directions to all" into legs of 10). Each leg after the first starts where the last one ended. */
function legs(list: Hit[]) {
  const out: { label: string; url: string }[] = []; const yard = list[0]?.yard ?? null;
  for (let i = 0; i < list.length; i += 9) {
    const chunk = list.slice(i, i + 9); const from = i === 0 ? yard : list[i - 1]; const dest = chunk.at(-1)!;
    const way = chunk.slice(0, -1).map(ll).join('|');
    out.push({ label: list.length <= 9 ? 'Directions to all' : `Stops ${i + 1} to ${i + chunk.length}`, url: `https://www.google.com/maps/dir/?api=1${from ? `&origin=${ll(from)}` : ''}&destination=${ll(dest)}${way ? `&waypoints=${encodeURIComponent(way)}` : ''}&travelmode=driving` });
  }
  return out;
}

/** The address finder (finding 10): flies to the spot on a satellite map, keeps every address looked up this session until
 *  Reset, gives directions to one or all in Apple Maps or Google Maps, nearby sites, and the road report there. */
function LsdFinder({ meta }: { meta: any }) {
  const [q, setQ] = useState(''); const [busy, setBusy] = useState(false);
  const [list, setList] = useState<Hit[]>(() => { try { return JSON.parse(sessionStorage.getItem(LIST_KEY) || '[]'); } catch { return []; } });
  const [cur, setCur] = useState<string | null>(() => list.at(-1)?.lsd ?? null);
  const [road, setRoad] = useState<any>(null);
  const [base, setB] = useState<Base>('satellite');
  const el = useRef<HTMLDivElement>(null); const mapRef = useRef<maplibregl.Map | null>(null); const mks = useRef<maplibregl.Marker[]>([]);
  const hit = list.find(h => h.lsd === cur) ?? null;
  useEffect(() => { sessionStorage.setItem(LIST_KEY, JSON.stringify(list)); }, [list]);
  useEffect(() => {
    const map = makeMap(el.current!, 'satellite', hit ? [hit.lon, hit.lat] : [-116.2, 54.6], hit ? 14 : 5.6);
    mapRef.current = map; map.on('load', () => draw());
    return () => map.remove();
  }, []);
  useEffect(() => { const m = mapRef.current; if (m?.isStyleLoaded()) setBase(m, base); }, [base]);
  function draw() {
    const map = mapRef.current; if (!map) return;
    for (const m of mks.current) m.remove(); mks.current = [];
    list.forEach((h, i) => {
      const w = document.createElement('div');
      w.innerHTML = `<button type="button" class="stop-pin" aria-label="Stop ${i + 1}: ${h.lsd}">${i + 1}<span>${h.lsd}</span></button>`;
      w.firstElementChild!.addEventListener('click', () => setCur(h.lsd));
      mks.current.push(new maplibregl.Marker({ element: w }).setLngLat([h.lon, h.lat]).addTo(map));
    });
  }
  useEffect(() => { draw(); }, [list]);
  useEffect(() => {
    const map = mapRef.current; setRoad(null); if (!hit) return;
    map?.flyTo({ center: [hit.lon, hit.lat], zoom: 14.5, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1400 });
    api(`/api/ops/roads/report?lat=${hit.lat}&lon=${hit.lon}&label=${encodeURIComponent(hit.lsd)}`).then(r => setRoad(r)).catch(e => setRoad({ unavailable: e.message }));
  }, [cur]);
  async function find(v = q) {
    if (!v.trim()) return; setBusy(true);
    try { const h: Hit = await api(`/api/ops/roads/lsd?q=${encodeURIComponent(v)}`); setList(l => [...l.filter(x => x.lsd !== h.lsd), h]); setCur(h.lsd); setQ(''); }
    catch (e: any) { toastErr(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="sheet" style={{ marginBottom: 14 }}>
      <div className="sheet-h"><h2>LSD finder</h2><span className="tiny mute">Government of Alberta township grid (ATS v4.1)</span></div>
      <div className="sheet-b stack" style={{ gap: 12 }}>
        <div className="row" style={{ flexWrap: 'wrap' }}><input className="input" style={{ maxWidth: 340 }} value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === 'Enter' && find()} placeholder="10-09-053-13W5 or a UWI" aria-label="LSD, quarter or UWI" inputMode="text" autoCapitalize="characters" /><button className="btn" disabled={busy || !q.trim()} onClick={() => find()}>{busy ? 'Finding…' : 'Find'}</button></div>
        <div className="lsd-grid">
          <div className="lsd-map">
            <div ref={el} style={{ position: 'absolute', inset: 0 }} />
            <div className="map-ctl"><div className="seg" role="group" aria-label="Map type">{(['satellite', 'hybrid', 'road'] as Base[]).map(x => <button key={x} className={base === x ? 'on' : ''} aria-pressed={base === x} onClick={() => setB(x)}>{x[0].toUpperCase() + x.slice(1)}</button>)}</div></div>
          </div>
          <div className="stack" style={{ gap: 10 }}>
            {!list.length && <div className="small mute">Type an LSD to fly to it. Every one you find stays on the list and the map until you reset it, so you can get directions to all of them.</div>}
            {list.length > 0 && <div className="lsd-list">
              <div className="row" style={{ gap: 6 }}><b className="small">This session · {list.length}</b><span className="sp" />{list.length > 1 && legs(list).map(l => <a key={l.url} className="btn sm" href={l.url} target="_blank" rel="noreferrer">{l.label}</a>)}<button className="btn ghost sm" onClick={() => { setList([]); setCur(null); }}>Reset</button></div>
              {list.map((h, i) => <div key={h.lsd} className={`lsd-item ${h.lsd === cur ? 'on' : ''}`}><button className="linkbtn" onClick={() => setCur(h.lsd)}><span className="stop-n">{i + 1}</span> <b className="mono">{h.lsd}</b></button><span className="sp" /><button className="x" aria-label={`Remove ${h.lsd}`} onClick={() => { setList(l => l.filter(x => x.lsd !== h.lsd)); if (cur === h.lsd) setCur(null); }}>×</button></div>)}
            </div>}
            {hit && <div className="lsd-hit">
              <div><div className="eyebrow">LSD</div><b className="mono" style={{ fontSize: 20 }}>{hit.lsd}</b></div>
              {hit.yard && <div className="tiny mute">Directions from {hit.yard.name}</div>}
              <div><div className="eyebrow">GPS (centre)</div><b className="mono">{hit.lat.toFixed(5)}, {hit.lon.toFixed(5)}</b> <button className="linkbtn tiny" onClick={() => { navigator.clipboard.writeText(`${hit.lat.toFixed(5)}, ${hit.lon.toFixed(5)}`); toast('Copied.'); }}>Copy</button></div>
              <div className="row" style={{ flexWrap: 'wrap' }}><a className="btn sm" href={amaps(hit, hit.yard)} target="_blank" rel="noreferrer">Open in Apple Maps</a><a className="btn sm" href={gmaps(hit, hit.yard)} target="_blank" rel="noreferrer">Open in Google Maps</a>{can(meta, 'sitemap') && <Link className="btn ghost sm" to={`/sitemap?kind=lsd&id=${encodeURIComponent(hit.lsd)}`}>Open on the site map</Link>}</div>
              {hit.sites.length > 0 && <div className="small">Your sites here: {hit.sites.map((s: any, i: number) => <span key={s.id}>{i ? ' · ' : ''}<Link to={`/customers/${s.customer_id}`}>{s.customer} · {s.name}</Link></span>)}</div>}
              {(hit.nearSites?.length ?? 0) > 0 && <div className="small">Your sites nearby: {hit.nearSites!.map((s: any, i: number) => <span key={s.id}>{i ? ' · ' : ''}<Link to={`/customers/${s.customer_id}`}>{s.customer} · {s.name}</Link> <span className="mute">{s.km} km</span></span>)}</div>}
              {hit.facilities.length > 0 && <div className="small">Facilities nearby: {hit.facilities.slice(0, 5).map((f: any, i: number) => <span key={f.id}>{i ? ' · ' : ''}{can(meta, 'sitemap') ? <Link to={`/sitemap?kind=facility&id=${encodeURIComponent(f.id)}`}>{f.name}</Link> : f.name} <span className="mono mute">{f.lsd}</span></span>)}</div>}
              <div><div className="eyebrow" style={{ marginBottom: 4 }}>Road report{road?.from ? ` · from ${road.from}` : ''}</div>{!road ? <Skeleton rows={2} /> : road.unavailable ? <div className="small mute">{road.unavailable}</div> : <RoadList r={road} compact />}</div>
            </div>}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Roads() {
  const { meta } = useMeta();
  const [today, setToday] = useState<any>(null);
  useEffect(() => { api('/api/ops/roads/report').then(setToday).catch(e => setToday({ routes: [], error: e.message })); }, []);
  if (!meta) return null;
  return (
    <>
      <div className="head"><div><h1>Roads and LSDs</h1><p>Find any LSD on the map and get directions, and see road conditions, roadwork and closures on every route your trucks drive today.</p></div>{can(meta, 'customers.write') && <button className="btn ghost sm" onClick={async () => { try { const r = await api('/api/ops/roads/lsd/backfill', { method: 'POST' }); toast(`${r.filled} site${r.filled === 1 ? '' : 's'} got GPS from their LSD.`); } catch (e: any) { toastErr(e.message); } }}>Fill in missing site GPS</button>}</div>
      <LsdFinder meta={meta} />
      <div className="sheet">
        <div className="sheet-h"><div><h2>Today’s routes</h2><div className="tiny mute">Yard to site for every truck booked today · Alberta 511, the same source as AMA road reports</div></div></div>
        {!today ? <Skeleton rows={5} /> : today.routes.length === 0 ? <div className="empty small">{today.error || 'No booked jobs with a site location today.'}</div> : today.routes.map((r: any) => (
          <div key={r.job_id} className="route">
            <div className="row" style={{ gap: 8 }}><Link to={`/jobs/${r.job_id}`}><b className="mono">{r.number}</b></Link><span className="small">{r.customer}</span><span className="tiny mute">{r.yard} → <span className="mono">{r.lsd}</span></span><span className="sp" />{r.alerts > 0 ? <span className="pill amber">{r.alerts} alert{r.alerts > 1 ? 's' : ''}</span> : <span className="pill green">{r.worst ?? 'Clear'}</span>}</div>
            <RoadList r={r} compact />
          </div>
        ))}
      </div>
    </>
  );
}
