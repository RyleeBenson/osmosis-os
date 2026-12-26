// Site map: one satellite map for every location in a company's workspace. Its own sites, today's jobs, yards and the
// team's tags, searched by name or address. Pick anything for its panel: jobs and contacts there, and the team's notes
// (gate codes, access, hazards, photos). Oilfield companies also get public Alberta energy data (wells grouped into
// pads, facilities, recent spuds) and can search by LSD, UWI, licence or operator; the server sends it to nobody else.
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { makeMap, setBase, maplibregl, type Base } from '../map';
import { toast, Link, Icon, toastErr } from '../ui';
import { Comments } from './Team';
import { Directions } from '../place';
import { useMeta, oil as oilOn } from '../ops';
import { openAsk } from '../ask';
import { AddToRoute, RouteTab } from './Sites';
import { MapAsk, DrawnLayer, readDrawn, DRAW_EVENT, type Drawn } from '../mapask';
import { AGENT } from '../../../worker/src/brand';

type Kind = 'pad' | 'well' | 'fac' | 'lsd' | 'site' | 'yard' | 'pt';
const STATE_COLOR: Record<string, string> = { producing: '#2e9d5b', suspended: '#d9a323', drilling: '#e46b1f', licensed: '#3b82c4', abandoned: '#8d8a85' };
const STATE_LABEL: Record<string, string> = { producing: 'Producing', suspended: 'Suspended', drilling: 'Drilled, not yet producing', licensed: 'Licensed, not producing', abandoned: 'Abandoned' };
const FAC_GLYPH: Record<string, string> = { battery: 'B', compressor: 'C', plant: 'P', injection: 'I', meter: 'M', water: 'W', terminal: 'T', waste: 'X', facility: 'F' };
const FAC_LABEL: Record<string, string> = { battery: 'Battery', compressor: 'Compressor', plant: 'Gas plant', injection: 'Injection or disposal', meter: 'Meter or gathering', water: 'Water source', terminal: 'Terminal', waste: 'Waste', facility: 'Other' };
const LAYERS: [string, string][] = [['producing', 'Producing wells'], ['suspended', 'Suspended wells'], ['drilling', 'Drilled, not yet producing'], ['licensed', 'Licensed, not producing'], ['abandoned', 'Abandoned wells'], ['facilities', 'Facilities'], ['inactive', 'Inactive facilities too'], ['spuds', 'Rigs: wells spudded in the last 120 days']];
const OUR_LAYERS: [string, string][] = [['ours', 'Your sites'], ['jobs', "Today's jobs"], ['yards', 'Your yards'], ['tags', 'Imagery tags']];
const DEFAULT_SHOW = ['producing', 'suspended', 'drilling', 'licensed', 'facilities', 'spuds', 'ours', 'jobs', 'yards', 'tags'];
type Filters = { fac: string[]; minWells: number; op: string; since: string; km: number };
type Sort = 'dist' | 'op' | 'name';
// The one row of layer chips across the top of the map. Wells turns all four standing well states on or off together.
const WELL_STATES = ['producing', 'suspended', 'drilling', 'licensed'];
const CHIPS: [string, string, string[]][] = [['ours', 'Your sites', ['ours']], ['jobs', "Today's jobs", ['jobs']], ['yards', 'Yards', ['yards']], ['facilities', 'Facilities', ['facilities']], ['spuds', 'Rigs', ['spuds']], ['wells', 'Wells', WELL_STATES]];
const NO_FILTERS: Filters = { fac: [], minWells: 1, op: '', since: '', km: 0 };
const yearsAgo = (n: number) => { const d = new Date(); d.setFullYear(d.getFullYear() - n); return d.toISOString().slice(0, 10); };
const filterQuery = (f: Filters) => [f.fac.filter(k => k !== 'rig').length && `fac=${f.fac.filter(k => k !== 'rig').join(',')}`, f.minWells > 1 && `minWells=${f.minWells}`, f.op.trim().length >= 2 && `op=${encodeURIComponent(f.op.trim())}`, f.since && `since=${f.since}`, f.km && `km=${f.km}`].filter(Boolean).map(x => `&${x}`).join('');
const empty = { type: 'FeatureCollection', features: [] } as any;
const pt = (lon: number, lat: number, props: any) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: props });
const fmtDay = (d: string) => (d ? new Date(d.slice(0, 10) + 'T12:00:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) : '');

/** Draws each map icon the first time the map asks for it (styleimagemissing), at 2x for sharp edges. */
function drawIcon(id: string): { width: number; height: number; data: Uint8ClampedArray } | null {
  const [type, a, b] = id.split(':');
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
  if (type === 'pad') {
    const n = Number(b) || 1, s = n === 1 ? 14 : Math.min(30, 16 + Math.sqrt(n) * 3); size(s + 4);
    g.beginPath(); g.arc((s + 4) / 2, (s + 4) / 2, s / 2, 0, Math.PI * 2); g.fillStyle = STATE_COLOR[a] ?? '#777'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke();
    if (n > 1) label(n > 99 ? '99+' : String(n), (s + 4) / 2, (s + 4) / 2, n > 9 ? 9.5 : 11);
  } else if (type === 'fac') {
    size(22); g.globalAlpha = a === '1' ? 1 : 0.6; g.fillStyle = '#1d2129'; g.strokeStyle = '#fff'; g.lineWidth = 1.6;
    g.beginPath(); g.roundRect(2, 2, 18, 18, 4); g.fill(); g.stroke(); label(FAC_GLYPH[b] ?? 'F', 11, 11, 11, '#D4AF37');
  } else if (type === 'spud') {
    size(24); g.fillStyle = '#e46b1f'; g.strokeStyle = '#fff'; g.lineWidth = 1.6;
    g.beginPath(); g.moveTo(12, 2); g.lineTo(21, 21); g.lineTo(3, 21); g.closePath(); g.fill(); g.stroke();
    g.strokeStyle = '#fff'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(12, 6); g.lineTo(12, 19); g.moveTo(8.5, 14); g.lineTo(15.5, 14); g.stroke();
  } else if (type === 'ours') {
    size(26); g.fillStyle = '#755A16'; g.strokeStyle = '#fff'; g.lineWidth = 2;
    g.beginPath(); g.arc(13, 11, 8.5, Math.PI, 0); g.quadraticCurveTo(21.5, 17, 13, 24.5); g.quadraticCurveTo(4.5, 17, 4.5, 11); g.fill(); g.stroke();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(13, 11, 3.2, 0, Math.PI * 2); g.fill();
  } else if (type === 'job') {
    size(24); g.fillStyle = '#D4AF37'; g.strokeStyle = '#111'; g.lineWidth = 1.6;
    g.beginPath(); g.roundRect(2, 2, 20, 20, 5); g.fill(); g.stroke(); label('J', 12, 12, 12, '#111');
  } else if (type === 'yard') {
    size(26); g.fillStyle = '#141418'; g.strokeStyle = '#D4AF37'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(13, 2); g.lineTo(24, 11); g.lineTo(24, 24); g.lineTo(2, 24); g.lineTo(2, 11); g.closePath(); g.fill(); g.stroke(); label('Y', 13, 16, 11, '#D4AF37');
  } else if (type === 'tag') {
    size(22); g.fillStyle = a === '1' ? '#F2EEE8' : 'rgba(242,238,232,.35)'; g.strokeStyle = a === '1' ? '#111' : '#F2EEE8'; g.lineWidth = 1.6;
    if (a !== '1') g.setLineDash([2.5, 2]);
    g.beginPath(); g.moveTo(11, 2); g.lineTo(20, 11); g.lineTo(11, 20); g.lineTo(2, 11); g.closePath(); g.fill(); g.stroke();
  } else if (type === 'cl') {
    const n = Number(a) || 0, s = Math.min(54, 22 + Math.log10(n + 1) * 9); size(s + 4);
    g.beginPath(); g.arc((s + 4) / 2, (s + 4) / 2, s / 2, 0, Math.PI * 2); g.fillStyle = 'rgba(20,24,30,.82)'; g.fill(); g.lineWidth = 2; g.strokeStyle = b === 'f' ? '#D4AF37' : '#7fd1a0'; g.stroke();
    label(n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n), (s + 4) / 2, (s + 4) / 2, 11);
  } else return null;
  return { width: cv.width, height: cv.height, data: g.getImageData(0, 0, cv.width, cv.height).data };
}

export default function SiteMap() {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [base, setB] = useState<Base>('satellite');
  const [show, setShow] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('sitemapShow') ?? 'null') ?? DEFAULT_SHOW; } catch { return DEFAULT_SHOW; } });
  const showRef = useRef(show); showRef.current = show;
  const [q, setQ] = useState(''); const [hits, setHits] = useState<any[] | null>(null);
  const [sel, setSel] = useState<{ kind: Kind; id: string } | null>(() => { const p = new URLSearchParams(location.search); const k = p.get('kind') as Kind | null, id = p.get('id'); return k && id ? { kind: k, id } : null; });
  const [place, setPlace] = useState<any>(null); const [err, setErr] = useState('');
  const [count, setCount] = useState<{ zoom: number; pads: number; facilities: number; spuds: number; ours: number; clusters: number } | null>(null);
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
  const canRoute = !!meta?.permissions.includes('sites');
  // AER wells, facilities and rigs are oilfield data: other kinds of work see only their own sites, jobs, yards and tags.
  const ind = (meta?.settings as any)?.industry as string | undefined, oil = ind === 'oilfield';
  const OURS = OUR_LAYERS.map(([k]) => k);
  useEffect(() => { if (meta && !oil) setShow(s => (s.every(k => OURS.includes(k)) ? s : s.filter(k => OURS.includes(k)))); }, [meta, oil]);
  const [panel, setPanel] = useState<'layers' | 'find' | 'route'>(() => { const v = new URLSearchParams(location.search).get('panel'); return v === 'find' || v === 'route' ? v : 'layers'; });
  const panelRef = useRef(panel); panelRef.current = panel;
  useEffect(() => { if (meta && !oil && panel !== 'layers') setPanel('layers'); }, [meta, oil, panel]);
  const [sort, setSort] = useState<Sort>(() => (localStorage.getItem('sitemapSort') as Sort) || 'dist');
  const sortRef = useRef(sort); sortRef.current = sort;
  const [found, setFound] = useState<{ total: number; from: string; results: any[] } | null>(null);
  const [routeBump, setRouteBump] = useState(0);
  const [flt, setFlt] = useState<Filters>(() => { try { return { ...NO_FILTERS, ...JSON.parse(localStorage.getItem('sitemapFilters') ?? '{}') }; } catch { return NO_FILTERS; } });
  const fltRef = useRef(flt); fltRef.current = flt;
  const [tagsAt, setTagsAt] = useState(0); // bumps when a tag is added or confirmed, so the map redraws

  const seq = useRef(0);
  const load = async () => {
    const map = mapRef.current; if (!map) return;
    const mine = ++seq.current; // a slower, older answer must not replace the view you just moved to
    const b = map.getBounds(), z = Math.round(map.getZoom());
    try {
      const d = await api(`/api/ops/sitemap/features?bbox=${b.getWest().toFixed(4)},${b.getSouth().toFixed(4)},${b.getEast().toFixed(4)},${b.getNorth().toFixed(4)}&z=${z}&show=${showRef.current.join(',')}${filterQuery(fltRef.current)}`);
      if (mine !== seq.current) return;
      const set = (id: string, fs: any[]) => {
        // Draw every icon these features use before they reach the map, so each one is placed on the first pass.
        for (const f of fs) { const ic = f.properties.icon; if (!map.hasImage(ic)) { const img = drawIcon(ic); if (img) map.addImage(ic, img, { pixelRatio: 2 }); } }
        (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: fs } as any);
      };
      set('cl', d.clusters.flatMap((c: any) => [
        ...(c.wells ? [pt(c.lon, c.lat, { icon: `cl:${c.wells}:w`, n: c.wells, kind: 'cl' })] : []),
        ...(c.facilities && !c.wells ? [pt(c.lon, c.lat, { icon: `cl:${c.facilities}:f`, n: c.facilities, kind: 'cl' })] : []),
      ]));
      set('pads', d.pads.map((p: any) => pt(p.lon, p.lat, { icon: `pad:${p.state}:${Math.min(p.n, 100)}`, kind: 'pad', id: p.id, n: p.n })));
      set('fac', d.facilities.map((f: any) => pt(f.lon, f.lat, { icon: `fac:${f.active ? 1 : 0}:${f.kind}`, kind: 'fac', id: f.id })));
      set('spuds', d.spuds.filter((s: any) => s.lat != null).map((s: any) => pt(s.lon, s.lat, { icon: 'spud', kind: 'well', id: s.id, label: s.rig || '' })));
      set('ours', d.ours.filter((s: any) => s.lat != null).map((s: any) => pt(s.lon, s.lat, { icon: 'ours', kind: 'site', id: s.id })));
      set('jobs', (d.jobs ?? []).map((j: any) => pt(Number(j.lon) + 0.00025, Number(j.lat) + 0.00025, { icon: 'job', kind: 'site', id: j.site_id, label: j.number })));
      set('yards', (d.yards ?? []).map((y: any) => pt(Number(y.lon), Number(y.lat), { icon: 'yard', kind: 'yard', id: y.id, label: y.name })));
      set('tags', (d.tags ?? []).map((x: any) => pt(Number(x.lon), Number(x.lat), { icon: `tag:${x.confirmed ? 1 : 0}`, kind: 'pt', id: `${x.lat},${x.lon}`, label: x.confirmed ? x.tag : `${x.tag} (not confirmed)` })));
      if (panelRef.current === 'find') find();
      setCount({ zoom: z, pads: d.pads.length, facilities: d.facilities.length, spuds: d.spuds.length, ours: d.ours.length, clusters: d.clusters.reduce((a: number, c: any) => a + c.wells + c.facilities, 0) });
    } catch (e: any) { if (!/Move the map/.test(e.message)) toastErr(e.message); }
  };

  const fseq = useRef(0);
  const find = async () => {
    const map = mapRef.current; if (!map) return;
    const mine = ++fseq.current, b = map.getBounds(), f = fltRef.current;
    const kinds = f.fac.length ? `&fac=${f.fac.join(',')}` : '';
    try {
      const d = await api(`/api/ops/sitemap/facilities?bbox=${b.getWest().toFixed(4)},${b.getSouth().toFixed(4)},${b.getEast().toFixed(4)},${b.getNorth().toFixed(4)}${kinds}${f.op.trim().length >= 2 ? `&op=${encodeURIComponent(f.op.trim())}` : ''}${f.km ? `&km=${f.km}` : ''}&active=${showRef.current.includes('inactive') ? 0 : 1}&sort=${sortRef.current}`);
      if (mine === fseq.current) setFound(d);
    } catch (e: any) { if (!/Move the map/.test(e.message)) toastErr(e.message); }
  };

  useEffect(() => {
    const map = makeMap(el.current!, 'satellite');
    mapRef.current = map; map.scrollZoom.enable(); setMapObj(map);
    map.on('styleimagemissing', (e: any) => { const img = drawIcon(e.id); if (img && !map.hasImage(e.id)) map.addImage(e.id, img, { pixelRatio: 2 }); });
    map.on('load', () => {
      map.addSource('route', { type: 'geojson', data: empty });
      map.addLayer({ id: 'route', type: 'line', source: 'route', paint: { 'line-color': '#D4AF37', 'line-width': 4, 'line-opacity': 0.9 } });
      for (const id of ['lsd', 'cl', 'pads', 'fac', 'spuds', 'ours', 'jobs', 'yards', 'tags', 'sel']) map.addSource(id, { type: 'geojson', data: empty });
      map.addLayer({ id: 'lsd-fill', type: 'fill', source: 'lsd', paint: { 'fill-color': '#f2c14e', 'fill-opacity': 0.12 } });
      map.addLayer({ id: 'lsd-line', type: 'line', source: 'lsd', paint: { 'line-color': '#f2c14e', 'line-width': 2.5, 'line-dasharray': [2, 1] } });
      const sym = (id: string, extra: any = {}) => map.addLayer({ id, type: 'symbol', source: id, layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true, ...extra } });
      sym('cl'); sym('pads', { 'symbol-sort-key': ['get', 'n'] }); sym('fac'); sym('spuds'); sym('tags'); sym('yards'); sym('ours'); sym('jobs');
      // Names next to rigs, jobs, yards and tags once zoomed in. The raster style has no font glyphs, so each label is
      // drawn as a small picture (drawIcon 'lbl:'), made the first time the map asks for it.
      for (const id of ['spuds', 'tags', 'yards', 'jobs']) map.addLayer({ id: `${id}-lbl`, type: 'symbol', source: id, minzoom: 13, filter: ['!=', ['get', 'label'], ''], layout: { 'icon-image': ['concat', 'lbl:', ['get', 'label']], 'icon-anchor': 'top', 'icon-offset': [0, 13], 'icon-optional': true } });
      map.addLayer({ id: 'sel', type: 'circle', source: 'sel', paint: { 'circle-radius': 20, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
      for (const id of ['pads', 'fac', 'spuds', 'ours', 'jobs', 'yards', 'tags']) {
        map.on('click', id, (e: any) => { const p = e.features[0].properties; e.originalEvent.stopPropagation(); if (p.kind === 'pt') { const u = new URL(location.href); u.searchParams.set('label', String(p.label).replace(/ \(not confirmed\)$/, '')); history.replaceState(null, '', u.pathname + u.search); } setSel({ kind: p.kind, id: p.id }); });
        map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
        map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
      }
      map.on('click', 'cl', (e: any) => map.easeTo({ center: e.lngLat, zoom: Math.min(map.getZoom() + 2.5, 13) }));
      map.on('moveend', load); load();
      // Open around the company's own places, unless the link already points at one.
      const has = new URLSearchParams(location.search);
      if (!has.get('id') && !has.get('draw')) api('/api/ops/sitemap/start').then(s => { if (s.bounds && mapRef.current === map) map.fitBounds(s.bounds, { padding: 60, maxZoom: 12, animate: false }); }).catch(() => {});
    });
    return () => map.remove();
  }, []);
  useEffect(() => { const m = mapRef.current; if (m?.isStyleLoaded()) setBase(m, base); }, [base]);
  useEffect(() => { localStorage.setItem('sitemapShow', JSON.stringify(show)); load(); }, [show]);
  useEffect(() => { localStorage.setItem('sitemapSort', sort); if (panel === 'find') find(); }, [sort, panel]);
  useEffect(() => { const u = new URL(location.href); if (panel === 'layers') u.searchParams.delete('panel'); else u.searchParams.set('panel', panel); history.replaceState(null, '', u.pathname + u.search); }, [panel]);
  const routeLine = (coords: [number, number][] | null) => (mapRef.current?.getSource('route') as maplibregl.GeoJSONSource | undefined)?.setData(coords ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }] } as any : empty);
  useEffect(() => { localStorage.setItem('sitemapFilters', JSON.stringify(flt)); const id = setTimeout(load, 300); return () => clearTimeout(id); }, [flt, tagsAt]);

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
        (m.getSource('lsd') as maplibregl.GeoJSONSource)?.setData(p.corners ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[p.corners[0][0], p.corners[0][1]], [p.corners[1][0], p.corners[0][1]], [p.corners[1][0], p.corners[1][1]], [p.corners[0][0], p.corners[1][1]], [p.corners[0][0], p.corners[0][1]]]] } }] } as any : empty);
        const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
        const target = { center: [p.lon, p.lat] as [number, number], zoom: Math.max(m.getZoom(), p.kind === 'lsd' ? 15 : 15.5) };
        if (m.getCenter().distanceTo(new maplibregl.LngLat(p.lon, p.lat)) > 50 || m.getZoom() < 14) reduce ? m.jumpTo(target) : m.flyTo({ ...target, duration: 1800, essential: true });
      };
      if (map?.isStyleLoaded()) go(); else map?.once('load', go);
    }).catch(e => setErr(e.message));
  }, [sel?.kind, sel?.id]);

  async function search(e?: React.FormEvent) {
    e?.preventDefault(); if (q.trim().length < 2) return;
    try {
      const d = await api(`/api/ops/sitemap/search?q=${encodeURIComponent(q.trim())}`);
      setHits(d.results); if (oil) setPanel('find');
      if (d.results.length === 1 || d.results[0]?.kind === 'lsd') pick(d.results[0]);
      if (!d.results.length) toast(oil ? 'Nothing matches. Try an LSD like 10-09-053-13W5, a UWI, a licence, a facility or an operator.' : 'Nothing matches. Try one of your sites, or a full address.');
    } catch (err: any) { toastErr(err.message); }
  }
  function pick(h: any) {
    if (h.kind === 'licensee') { const b = h.bounds; mapRef.current?.fitBounds([b[0], b[1]], { padding: 40, maxZoom: 12 }); setFlt(f => ({ ...f, op: h.id })); setPanel('find'); toast(`Showing only ${h.label}. Clear it under Find.`); return; }
    setSel({ kind: h.kind, id: h.id });
  }
  const toggle = (k: string) => setShow(s => (s.includes(k) ? s.filter(x => x !== k) : [...s, k]));
  const chipOn = (keys: string[]) => keys.every(k => show.includes(k));
  const chip = (keys: string[]) => setShow(s => (keys.every(k => s.includes(k)) ? s.filter(x => !keys.includes(x)) : [...new Set([...s, ...keys])]));

  const hitList = hits && <section className="sm-hits" aria-label="Search results">
              <div className="row tiny mute" style={{ padding: '6px 0' }}><span>Search results for "{q}"</span><span className="sp" /><button className="linkish tiny" onClick={() => setHits(null)}>Clear</button></div>
              {hits.length === 0 ? <div className="small mute" style={{ padding: '6px 0' }}>Nothing matches that.</div> : hits.map((h, i) => (
                <button key={i} className={`fx-row sm-hit ${sel?.id === h.id ? 'on' : ''}`} onClick={() => pick(h)}>
                  <span><b>{h.label}</b><br /><span className="tiny mute">{h.sub}</span></span>
                  <span className="tiny mute">{({ lsd: 'LSD', well: 'Well', fac: 'Facility', site: 'Your site', licensee: 'Operator', yard: 'Your location', pt: 'Address' } as any)[h.kind]}</span>
                </button>))}
            </section>;

  return (
    <div className="fx sm-map">
      <div className="fx-map">
        <div ref={el} style={{ position: 'absolute', inset: 0 }} />
        <form className="fx-search" onSubmit={search} role="search">
          <input className="input" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={oil ? 'LSD, UWI, facility or your site' : 'Your site or an address'} aria-label="Search the map" autoCapitalize={oil ? 'characters' : 'off'} />
          <button className="btn">Find</button>
        </form>
        <div className="fx-ctl">
          <div className="seg">{(['satellite', 'hybrid', 'road'] as Base[]).map(b => <button key={b} className={base === b ? 'on' : ''} onClick={() => setB(b)}>{b[0].toUpperCase() + b.slice(1)}</button>)}</div>
          <button className="btn ghost sm fx-locate" onClick={() => navigator.geolocation?.getCurrentPosition(p => mapRef.current?.flyTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 13 }), () => toast('Location is off for this browser.'))} title="My location" aria-label="My location">{Icon.locate}</button>
        </div>
        <div className="sm-chiprow" role="group" aria-label="Show on the map">
          {CHIPS.filter(([k]) => oil || OURS.includes(k)).map(([k, label, keys]) => <button key={k} type="button" className="sm-lchip" aria-pressed={chipOn(keys)} onClick={() => chip(keys)}>
            <span className="sm-key">{k === 'ours' ? <i className="pin" /> : k === 'jobs' ? <i className="sq job">J</i> : k === 'yards' ? <i className="sq yard">Y</i> : k === 'facilities' ? <i className="sq">B</i> : k === 'spuds' ? <i className="tri" /> : <i style={{ background: STATE_COLOR.producing }} />}</span>{label}</button>)}
        </div>
        {drawn && <DrawnLayer map={mapObj} drawn={drawn} onClear={() => setDrawn(null)} />}
        {oil && count && count.zoom < 12 && <div className="fx-hint">Zoom in to see each pad and facility. Tap a number to zoom there.</div>}
      </div>

      <aside className="fx-side">
        {canAsk && <MapAsk onDrawn={setDrawn} busy={asking} setBusy={setAsking} />}
        {/* Other trades have one panel (On the map), so no tab bar. */}
        {oil && <div className="seg fx-tabs">
          <button className={panel === 'layers' ? 'on' : ''} onClick={() => setPanel('layers')}>On the map</button>
          <button className={panel === 'find' ? 'on' : ''} onClick={() => setPanel('find')}>Find{found ? ` · ${found.total > 100 ? '100+' : found.total}` : ''}</button>
          {canRoute && <button className={panel === 'route' ? 'on' : ''} onClick={() => setPanel('route')}>Route</button>}
        </div>}
        {panel === 'layers' ? (
          <div className="fx-list sm-layers">
            {!oil && hitList}
            {oil && count && count.zoom >= 12 && <div className="tiny mute">In view: {count.pads.toLocaleString('en-CA')} pads, {count.facilities.toLocaleString('en-CA')} facilities, {count.spuds} recent spuds, {count.ours} of your sites.</div>}
            {oil && <section className="sm-legend">
              {LAYERS.map(([k, label]) => (
                <label key={k} className="sm-layer">
                  <input type="checkbox" checked={show.includes(k)} onChange={() => toggle(k)} />
                  <span className="sm-key">{k in STATE_COLOR ? <i style={{ background: STATE_COLOR[k] }} /> : k === 'facilities' || k === 'inactive' ? <i className="sq">B</i> : k === 'spuds' ? <i className="tri" /> : <i className="pin" />}</span>
                  {label}
                </label>
              ))}
            </section>}
            <section className="sm-legend">
              <div className="tiny mute" style={{ marginBottom: 6 }}>Your operations</div>
              {OUR_LAYERS.map(([k, label]) => (
                <label key={k} className="sm-layer">
                  <input type="checkbox" checked={show.includes(k)} onChange={() => toggle(k)} />
                  <span className="sm-key">{k === 'ours' ? <i className="pin" /> : k === 'jobs' ? <i className="sq job">J</i> : k === 'yards' ? <i className="sq yard">Y</i> : <i className="dia" />}</span>
                  {label}
                </label>
              ))}
              <div className="tiny mute" style={{ marginTop: 4 }}>Imagery tags are what your team marked on the picture. A dashed tag is not confirmed yet.</div>
            </section>
            {oil && <><FiltersBox f={flt} set={setFlt} onFind={() => setPanel('find')} />
            <section className="sm-legend">
              <div className="tiny mute" style={{ marginBottom: 6 }}>Facility letters</div>
              <div className="sm-glyphs">{Object.entries(FAC_GLYPH).map(([k, g]) => <span key={k}><i className="sq">{g}</i>{FAC_LABEL[k]}</span>)}</div>
              <div className="tiny mute" style={{ marginTop: 8 }}>A pad's number is how many wells share that surface location. Rigs show where a well was spudded in the last 120 days, named with the rig from the spud report once you zoom in. There is no public live rig feed, so a rig may have moved on.</div>
            </section>
            <div className="tiny mute">Public data: AER ST37 wells, ST102 facilities, ST49 spuds, ST104 licensees; Alberta Township System grid. Imagery: Azure Maps.</div></>}
            {!oil && <div className="tiny mute">Imagery: Azure Maps.</div>}
          </div>
        ) : panel === 'route' ? (
          <RouteTab bump={routeBump} onPick={id => setSel({ kind: 'fac', id })} onLine={routeLine} />
        ) : (<>
          <Finder f={flt} set={setFlt} sort={sort} setSort={setSort} active={!show.includes('inactive')} setActive={v => setShow(s => v ? s.filter(x => x !== 'inactive') : [...s, 'inactive'])} />
          <div className="fx-list">
            {hitList}
            {found && found.total === 0 && <div className="tiny mute sm-count">Nothing in view matches. <button className="linkish tiny" onClick={() => { const m = mapRef.current; if (m) m.jumpTo({ zoom: Math.max(6, Math.min(10, m.getZoom() - 3)) }); }}>Zoom out</button> or loosen a filter.</div>}
            {found && found.total > 0 && <div className="tiny mute sm-count">{`${found.total > 100 ? `First 100 of ${(found as any).capped ? 'more than ' : ''}${found.total.toLocaleString('en-CA')}` : found.total} in view · distance from ${found.from === 'yards' ? 'your nearest yard' : 'the middle of the map (add a yard location in Settings to measure from it)'}`}</div>}
            {found?.results.map(r => (
              <button key={r.kind + r.id} className={`fx-card ${sel?.id === r.id ? 'on' : ''}`} onClick={() => setSel({ kind: r.kind === 'rig' ? 'well' : 'fac', id: r.id })}>
                <img src={`/api/sat?lat=${r.lat}&lon=${r.lon}&z=15`} alt="" loading="lazy" />
                <div className="fx-card-b">
                  <b>{r.name}</b>
                  <span>{r.operator}</span>
                  <span className="tiny mute">{r.kind === 'rig' ? 'Rig · ' : ''}{r.sub}{r.lsd ? ` · ${r.lsd}` : ''}{r.active ? '' : ' · inactive'}</span>
                  <span className="tiny"><span className="fx-km">{r.km} km</span>{r.from ? <span className="mute"> from {r.from}</span> : null}</span>
                </div>
              </button>))}
          </div>
        </>        )}
        {sel && <Panel canRoute={canRoute} onRouted={() => setRouteBump(n => n + 1)} place={place} err={err} onClose={() => setSel(null)} onPick={(k, id) => setSel({ kind: k, id })} onTagged={() => setTagsAt(n => n + 1)} />}
      </aside>
    </div>
  );
}

const FAC_KINDS = Object.keys(FAC_GLYPH);
/** Well filters on the "On the map" tab. Facility type, operator and distance live on Find, and apply to the map too. */
function FiltersBox({ f, set, onFind }: { f: Filters; set: (fn: (f: Filters) => Filters) => void; onFind: () => void }) {
  const on = f.minWells > 1 || !!f.since;
  const elsewhere = f.fac.length > 0 || f.op.trim().length >= 2 || f.km > 0;
  const up = (x: Partial<Filters>) => set(cur => ({ ...cur, ...x }));
  return (
    <section className="sm-legend sm-filters" aria-label="Filters">
      <div className="row" style={{ marginBottom: 6 }}><span className="tiny mute">Well filters</span><span className="sp" />{on && <button className="linkish tiny" onClick={() => up({ minWells: 1, since: '' })}>Clear filters</button>}</div>
      <div className="sm-frow">
        <div className="field"><label className="tiny mute" htmlFor="sm-pad">Pad size</label>
          <select id="sm-pad" className="select sm" value={f.minWells} onChange={e => up({ minWells: Number(e.target.value) })}>{[[1, 'Any'], [2, '2 or more wells'], [4, '4 or more'], [8, '8 or more']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div className="field"><label className="tiny mute" htmlFor="sm-since">Spudded</label>
          <select id="sm-since" className="select sm" value={f.since} onChange={e => up({ since: e.target.value })}><option value="">Any time</option><option value={yearsAgo(1)}>In the last year</option><option value={yearsAgo(3)}>In the last 3 years</option><option value={yearsAgo(10)}>In the last 10 years</option></select></div>
      </div>
      {f.since && <div className="tiny mute">Wells with no spud date are hidden while this is on.</div>}
      <div className="tiny mute" style={{ marginTop: 6 }}>{elsewhere ? <>Find filters are on and narrow the map too. <button className="linkish tiny" onClick={onFind}>See them</button></> : <>Facility type, operator and distance from your yards are on <button className="linkish tiny" onClick={onFind}>Find</button>.</>}</div>
    </section>
  );
}

/** The facility finder's filters and sort. They narrow the map as well, so the list and the map always agree. */
function Finder({ f, set, sort, setSort, active, setActive }: { f: Filters; set: (fn: (f: Filters) => Filters) => void; sort: Sort; setSort: (s: Sort) => void; active: boolean; setActive: (v: boolean) => void }) {
  const on = f.fac.length > 0 || f.op.trim().length >= 2 || f.km > 0;
  const up = (x: Partial<Filters>) => set(cur => ({ ...cur, ...x }));
  const kinds = [...FAC_KINDS, 'rig'];
  // On a phone the filters fold away behind one button, so the list gets the screen.
  const [open, setOpen] = useState(() => !matchMedia('(max-width: 900px)').matches);
  const n = f.fac.length + (f.op.trim().length >= 2 ? 1 : 0) + (f.km ? 1 : 0) + (active ? 0 : 1);
  if (!open) return (
    <section className="sm-find" aria-label="Find a facility">
      <div className="row" style={{ gap: 8 }}>
        <button className="btn ghost sm" aria-expanded={false} onClick={() => setOpen(true)}>Filters{n ? ` · ${n} on` : ''}</button>
        <span className="sp" />
        <select aria-label="Sort by" className="select sm" style={{ width: 'auto' }} value={sort} onChange={e => setSort(e.target.value as Sort)}><option value="dist">Nearest first</option><option value="op">Operator name</option><option value="name">Facility name</option></select>
      </div>
    </section>
  );
  return (
    <section className="sm-find" aria-label="Find a facility">
      <div className="sm-chips" role="group" aria-label="Facility type">{kinds.map(k => <button key={k} type="button" className={`chip ${f.fac.includes(k) ? 'on' : ''}`} aria-pressed={f.fac.includes(k)} onClick={() => up({ fac: f.fac.includes(k) ? f.fac.filter(x => x !== k) : [...f.fac, k] })}>{k === 'rig' ? 'Rigs' : FAC_LABEL[k]}</button>)}</div>
      <div className="sm-frow">
        <div className="field"><label className="tiny mute" htmlFor="sm-km">From your yards</label>
          <select id="sm-km" className="select sm" value={f.km} onChange={e => up({ km: Number(e.target.value) })}><option value={0}>Any distance</option>{[10, 25, 50, 100].map(k => <option key={k} value={k}>Within {k} km</option>)}</select></div>
        <div className="field"><label className="tiny mute" htmlFor="sm-sort">Sort by</label>
          <select id="sm-sort" className="select sm" value={sort} onChange={e => setSort(e.target.value as Sort)}><option value="dist">Distance</option><option value="op">Operator name</option><option value="name">Facility name</option></select></div>
      </div>
      <div className="field"><label className="tiny mute" htmlFor="sm-op">Operator</label>
        <input id="sm-op" className="input sm" value={f.op} onChange={e => up({ op: e.target.value })} placeholder="Start of the name, or pick one from search" /></div>
      <div className="row"><label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />Active only</label><span className="sp" />{on && <button className="linkish tiny" onClick={() => up({ fac: [], op: '', km: 0 })}>Clear filters</button>}<button className="linkish tiny sm-fold" onClick={() => setOpen(false)}>Done</button></div>
    </section>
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

function Panel({ place: p, err, onClose, onPick, onTagged, canRoute, onRouted }: { place: any; err: string; onClose: () => void; onPick: (k: Kind, id: string) => void; onTagged: () => void; canRoute: boolean; onRouted: () => void }) {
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
          <div className="eyebrow">{({ pad: p.summary?.wells > 1 ? 'Well pad' : 'Well', fac: p.facility?.kindLabel ?? 'Facility', lsd: 'Legal subdivision', site: 'Your site', yard: 'Your yard', pt: 'Location' } as any)[p.kind]}</div>
          <h2>{p.title}</h2>
          {p.lsd && p.kind !== 'lsd' && <div className="small mute"><button className="linkish mono" onClick={() => onPick('lsd', p.lsd)}>{p.lsd}</button></div>}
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

        {p.kind === 'pad' && <section>
          <h3>{p.summary.wells} well{p.summary.wells === 1 ? '' : 's'} on this {p.summary.wells === 1 ? 'location' : 'pad'}</h3>
          <div className="sm-counts">{Object.entries(p.summary.counts).map(([k, n]: any) => <span key={k}><i style={{ background: STATE_COLOR[k] }} />{n} {STATE_LABEL[k].toLowerCase()}</span>)}</div>
          {p.summary.fluid.length > 0 && <div className="small mute" style={{ marginTop: 4 }}>{p.summary.fluid.join(', ')}</div>}
          <div className="sm-wells">{p.wells.slice(0, 30).map((w: any) => (
            <div key={w.licence} className={`sm-well ${p.focus && (p.focus === w.licence || p.focus === w.uwi) ? 'on' : ''}`}>
              <i style={{ background: STATE_COLOR[w.state] }} />
              <span><b className="small">{w.name}</b><br />{w.uwi && <><span className="tiny mute mono">{w.uwi}</span> <span className="tiny mute">· licence {w.licence}</span><br /></>}<span className="tiny mute">{[w.mode || w.status, w.fluid, w.type, w.spud && `spud ${fmtDay(w.spud)}`, w.depth && `${w.depth.toLocaleString('en-CA')} m`].filter(Boolean).join(' · ')}</span></span>
            </div>))}
            {p.wells.length > 30 && <div className="tiny mute">and {p.wells.length - 30} more</div>}
          </div>
        </section>}

        {p.kind === 'fac' && <section>
          <h3>Facility</h3>
          <div className="fx-row"><span className="mute">Operator</span><b>{p.facility.operator}</b></div>
          <div className="fx-row"><span className="mute">Type</span><span>{p.facility.sub}</span></div>
          <div className="fx-row"><span className="mute">Status</span><span>{p.facility.status}</span></div>
          <div className="fx-row"><span className="mute">Facility ID</span><span className="mono">{p.facility.id}</span></div>
          <div className="fx-row"><span className="mute">Producing wells within 1 km</span><span>{p.summary.producingWithin1km}</span></div>
          {canRoute && <div style={{ marginTop: 10 }}><AddToRoute id={p.facility.id} onAdded={onRouted} /></div>}
          <button className="btn ghost sm" style={{ marginTop: 8 }} onClick={() => openAsk(`Tell me about ${p.title} (${p.facility.id}), operated by ${p.facility.operator}: what we've done there or nearby, who to call, and new drilling around it.`)}>{Icon.spark} Ask {AGENT}</button>
        </section>}

        {p.kind === 'lsd' && oilOn() && <section>
          <h3>Wells in this LSD</h3>
          {p.pads.length === 0 ? <div className="small mute">No standing wells on the current list.</div> : p.pads.map((x: any) => <button key={x.id} className="fx-row" onClick={() => onPick('pad', x.id)}><span>{x.n} well{x.n === 1 ? '' : 's'} · {x.licensee}</span><span className="tiny mute mono">{x.lsd}</span></button>)}
        </section>}

        {p.kind === 'site' && p.site?.access_notes && ours.sites.length === 0 && <section><h3>Access</h3><div className="small">{p.site.access_notes}</div></section>}

        {p.licensee && <section>
          <h3>Licensee head office</h3>
          <div className="small"><b>{p.licensee.name}</b></div>
          {p.licensee.address && <div className="small mute">{p.licensee.address}</div>}
          {p.licensee.phone && <a className="small" href={`tel:${p.licensee.phone}`}>{p.licensee.phone}</a>}
          <div className="tiny mute" style={{ marginTop: 4 }}>{p.licensee.source}</div>
        </section>}

        {(p.nearby?.facilities.length > 0 || p.nearby?.spuds.length > 0) && <section>
          <h3>Nearby</h3>
          {p.nearby.facilities.map((f: any) => <button key={f.id} className="fx-row" onClick={() => onPick('fac', f.id)}><span><i className="sq sm-inl">{FAC_GLYPH[f.kind]}</i>{f.name}</span><span className="tiny mute">{f.km} km</span></button>)}
          {p.nearby.spuds.map((s: any) => <button key={s.licence + s.day} className="fx-row" onClick={() => onPick('well', s.licence)}><span><i className="tri sm-inl" />Spud {fmtDay(s.day)} · {s.rig || s.licensee}</span><span className="tiny mute">{s.km} km</span></button>)}
        </section>}

        {p.lat != null && <ImageryTags lat={Number(p.lat)} lon={Number(p.lon)} onTagged={onTagged} />}
        {p.entity && <Comments entity={p.entity} id={p.id} title="Team notes" />}
        <div className="tiny mute">{(p.sources ?? []).length > 0 && <>Sources: {p.sources.join(' · ')}. </>}{oilOn() && <>Public data can be out of date; field contacts come from your customers and your team's notes.</>}</div>
      </div>
    </div>
  );
}
