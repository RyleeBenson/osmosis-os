import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// Bundle MapLibre's web worker with the app (it does all GeoJSON work: route lines, dots).
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
maplibregl.setWorkerUrl(workerUrl);
import { inCanada } from './ops';

export type Base = 'road' | 'satellite' | 'hybrid';

/** Where a map opens before it has anything of the company's own to show: all of Canada for a Canadian company, else the world. */
export const homeView = (): [[number, number], number] => inCanada() ? [[-96, 57], 2.6] : [[10, 25], 1.2];
export function makeMap(el: HTMLElement, base: Base = 'road', center: [number, number] = homeView()[0], zoom = homeView()[1]) {
  const map = new maplibregl.Map({
    container: el, center, zoom, maxZoom: 18, attributionControl: false,
    style: {
      version: 8,
      sources: {
        road: { type: 'raster', tiles: [`${location.origin}/api/tiles/road/{z}/{x}/{y}`], tileSize: 256, attribution: '© Microsoft Azure Maps, © TomTom' },
        satellite: { type: 'raster', tiles: [`${location.origin}/api/tiles/satellite/{z}/{x}/{y}`], tileSize: 256, attribution: '© Microsoft Azure Maps, Imagery © Airbus, Maxar' },
        hybrid: { type: 'raster', tiles: [`${location.origin}/api/tiles/hybrid/{z}/{x}/{y}`], tileSize: 256 },
      },
      layers: [
        { id: 'road', type: 'raster', source: 'road', layout: { visibility: base === 'road' ? 'visible' : 'none' } },
        { id: 'satellite', type: 'raster', source: 'satellite', layout: { visibility: base !== 'road' ? 'visible' : 'none' } },
        { id: 'hybrid', type: 'raster', source: 'hybrid', layout: { visibility: base === 'hybrid' ? 'visible' : 'none' } },
      ],
    },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
  map.scrollZoom.disable(); el.addEventListener('click', () => map.scrollZoom.enable(), { once: true }); // page scrolls past the map until you click it
  const credit = new maplibregl.AttributionControl({ compact: true }); map.addControl(credit, 'bottom-right');
  // A server with no map key: pins still work, so say why there is nothing behind them.
  void fetch('/api/tiles/road/0/0/0').then(r => {
    if (r.headers.get('x-maps') !== 'off' || !el.isConnected) return;
    map.removeControl(credit);
    const note = document.createElement('p'); note.className = 'map-off'; note.textContent = 'No map picture: this server has no Azure Maps key (MAPS_KEY). Pins still open their records.'; el.appendChild(note);
  }).catch(() => {});
  return map;
}

export function setBase(map: maplibregl.Map, base: Base) {
  map.setLayoutProperty('road', 'visibility', base === 'road' ? 'visible' : 'none');
  map.setLayoutProperty('satellite', 'visibility', base !== 'road' ? 'visible' : 'none');
  map.setLayoutProperty('hybrid', 'visibility', base === 'hybrid' ? 'visible' : 'none');
}

export const COLORS = { route: '#c9861f' };
export { maplibregl };
