// The time zone list, the same one at sign-up and in Settings (worker/src/zones.ts).
import { zoneLabel, zoneOf, zones, ZONE_DEFAULT } from '../../worker/src/zones';

/** The time zone this device is in. */
export const zoneHere = () => { try { return zoneOf(Intl.DateTimeFormat().resolvedOptions().timeZone) || ZONE_DEFAULT; } catch { return ZONE_DEFAULT; } };

export function ZonePick({ value, onChange, id }: { value: string; onChange: (z: string) => void; id?: string }) {
  const list = zones(), parts = [...new Set(list.map(z => z.part))];
  return <select id={id} className="select" value={value} onChange={e => onChange(e.target.value)}>
    {value && !list.some(z => z.value === value) && <option value={value}>{zoneLabel(value)}</option>}
    {parts.map(p => <optgroup key={p} label={p}>{list.filter(z => z.part === p).map(z => <option key={z.value} value={z.value}>{z.label}</option>)}</optgroup>)}
  </select>;
}
