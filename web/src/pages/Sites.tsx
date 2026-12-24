// Site-visit routes (2026-12-07): the Facilities screen was folded into the Site map, which now finds facilities.
// What stays here is the route for a day: add a facility, see who else plans to visit it, put the stops in the best
// driving order and open it in Google Maps. The Site map shows this as its Route tab and puts "Add to route" on a
// facility's panel. The day map (MapDay) still reads the same routes.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { toast, toastErr } from '../ui';
import { openAsk } from '../ask';
import { AGENT } from '../../../worker/src/brand';

const fmtDay = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
export const todayStr = () => new Date().toLocaleDateString('en-CA');
const gmaps = (stops: { lat: number; lon: number }[]) => `https://www.google.com/maps/dir/${stops.map(s => `${s.lat},${s.lon}`).join('/')}`;

export async function addToRoute(id: string, day: string) {
  try { await api('/api/ops/sites/route', { method: 'POST', json: { facility_id: id, day } }); toast(`Added to your route for ${fmtDay(day)}.`); return true; }
  catch (e: any) { toastErr(e.message); return false; }
}

/** "Add to route" for one facility, with the day to visit. */
export function AddToRoute({ id, onAdded }: { id: string; onAdded?: () => void }) {
  const [day, setDay] = useState(todayStr());
  return (
    <div className="fx-addroute">
      <input className="input sm" type="date" value={day} onChange={e => setDay(e.target.value)} aria-label="Day to visit" />
      <button className="btn sm" onClick={async () => { if (await addToRoute(id, day)) onAdded?.(); }}>Add to route</button>
    </div>
  );
}

/** The route for a day. `bump` reloads it after something was added; `onPick` opens a stop on the map. */
export function RouteTab({ bump, onPick, onLine }: { bump: number; onPick: (facilityId: string) => void; onLine: (coords: [number, number][] | null) => void }) {
  const [day, setDay] = useState(todayStr());
  const [route, setRoute] = useState<any>(null);
  const [plan, setPlan] = useState<any>(null);
  const load = () => api(`/api/ops/sites/route?day=${day}`).then(setRoute).catch(e => toastErr(e.message));
  useEffect(() => { load(); setPlan(null); }, [day, bump]);
  useEffect(() => { onLine(plan?.geometry ?? null); }, [plan]);
  useEffect(() => () => onLine(null), []);
  async function remove(id: string) { await api(`/api/ops/sites/route/${id}`, { method: 'DELETE' }).catch(e => toastErr(e.message)); load(); setPlan(null); }
  async function optimize() {
    try { const p = await api('/api/ops/sites/route/optimize', { method: 'POST', json: { day } }); setPlan(p); load(); toast(`Best order: ${p.totalKm} km, about ${Math.round(p.totalMinutes / 60 * 10) / 10} h driving from ${p.from}.`); } catch (e: any) { toastErr(e.message); }
  }
  return (
    <div className="fx-route">
      <div className="row" style={{ gap: 8 }}><input className="input sm" type="date" value={day} onChange={e => setDay(e.target.value)} aria-label="Route day" /><span className="sp" />
        <button className="btn sm" disabled={(route?.stops?.length ?? 0) < 2} onClick={optimize}>Best order</button></div>
      {plan && <p className="small" style={{ margin: 0 }}><b>{plan.totalKm} km</b> · about {Math.round(plan.totalMinutes / 6) / 10} h driving, from and back to {plan.from}</p>}
      <ol className="fx-stops">
        {route?.stops?.map((s: any, i: number) => (
          <li key={s.id}>
            <span className="fx-n">{i + 1}</span>
            <button className="fx-stop-b" onClick={() => onPick(s.facility_id)}><b>{s.name}</b><span className="tiny mute">{s.operator_name} · {s.lsd}</span>
              {s.alsoPlanned?.length > 0 && <span className="fx-flag">Also on {s.alsoPlanned.map((o: any) => `${o.who.split(' ')[0]}’s (${fmtDay(o.day)})`).join(', ')} route</span>}</button>
            <button className="btn ghost sm" onClick={() => remove(s.id)} aria-label={`Remove ${s.name}`}>Remove</button>
          </li>))}
      </ol>
      {route && !route.stops?.length && <p className="mute small">Nothing planned for {fmtDay(day)}. Open a facility and tap Add to route.</p>}
      {route?.stops?.length > 0 && <div className="row wrap" style={{ gap: 8 }}>
        <a className="btn sm" href={gmaps(route.stops)} target="_blank" rel="noreferrer">Open in Google Maps</a>
        <button className="btn ghost sm" onClick={() => openAsk(`Plan my site visits for ${fmtDay(day)}: ${route.stops.map((s: any) => `${s.name} (${s.lsd})`).join('; ')}. Who should I talk to at each, what have we done there, and what's new nearby?`)}>Ask {AGENT} to brief me</button>
      </div>}
    </div>
  );
}
