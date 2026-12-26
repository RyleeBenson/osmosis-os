// One way to show a location anywhere in Ops (Location map standard, R2 deploy 3): the place opens the site map at that
// spot with its panel, and directions open Apple Maps or Google Maps starting at the nearest location (desktop-app ask).
import { useEffect, useState, type ReactNode } from 'react';
import { api } from './api';
import { Link } from './ui';

type Pt = { lat: number; lon: number };
type Yard = Pt & { id: string; name: string };
let yards: Promise<Yard[]> | null = null;
const loadYards = () => (yards ??= api('/api/ops/roads/yards').then(r => r.yards as Yard[]).catch(() => { yards = null; return []; }));
const near = (list: Yard[], p: Pt) => list.slice().sort((a, b) => Math.hypot(a.lat - p.lat, (a.lon - p.lon) * 0.6) - Math.hypot(b.lat - p.lat, (b.lon - p.lon) * 0.6))[0] ?? null;

/** The nearest location with a location, or null while loading or when no location has one. */
export function useNearestYard(p: Partial<Pt> | null | undefined) {
  const [y, setY] = useState<Yard | null>(null);
  useEffect(() => { if (p?.lat == null || p?.lon == null) return; let on = true; loadYards().then(l => on && setY(near(l, p as Pt))); return () => { on = false; }; }, [p?.lat, p?.lon]);
  return y;
}

const ll = (p: Pt) => `${p.lat},${p.lon}`;
export const appleDir = (to: Pt, from?: Pt | null) => `https://maps.apple.com/?${from ? `saddr=${ll(from)}&` : ''}daddr=${ll(to)}&dirflg=d`;
export const googleDir = (to: Pt, from?: Pt | null) => `https://www.google.com/maps/dir/?api=1${from ? `&origin=${ll(from)}` : ''}&destination=${ll(to)}&travelmode=driving`;

export type PlaceKind = 'site' | 'fac' | 'lsd' | 'pad' | 'well' | 'yard' | 'pt';
/** The site map opened on one place. */
export const placeTo = (kind: PlaceKind, id: string, label?: string) => `/sitemap?kind=${kind}&id=${encodeURIComponent(id)}${label ? `&label=${encodeURIComponent(label)}` : ''}`;

export function PlaceLink({ kind, id, label, className, children }: { kind: PlaceKind; id: string; label?: string; className?: string; children: ReactNode }) {
  return <Link className={className} to={placeTo(kind, id, label)}>{children}</Link>;
}

/** Apple Maps and Google Maps buttons, from the nearest location. */
export function Directions({ lat, lon, small, from }: Pt & { small?: boolean; from?: Pt | null }) {
  const y = useNearestYard(from ? null : { lat, lon });
  const o = from ?? y; const cls = small ? 'btn ghost sm' : 'btn sm';
  return (
    <span className="dir-btns" title={o && 'name' in o ? `Directions from ${(o as Yard).name}` : undefined}>
      <a className={cls} href={appleDir({ lat, lon }, o)} target="_blank" rel="noreferrer">Apple Maps</a>
      <a className={cls} href={googleDir({ lat, lon }, o)} target="_blank" rel="noreferrer">Google Maps</a>
    </span>
  );
}
