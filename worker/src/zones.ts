// Every time zone a company can be in (2026-12-25: sign-up only listed Canada's nine). The names come from the runtime, so nothing
// here goes out of date. Browsers and Node spell a few differently (Asia/Kolkata, Asia/Calcutta): zoneOf gives this runtime's one.
/** When nobody has said where a company is. No place on earth is assumed. */
export const ZONE_DEFAULT = 'UTC';
/** The zone as this runtime spells it, or '' when it isn't one. An offset such as +04:00 is refused: it never changes its clocks. */
export function zoneOf(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : ''; if (!/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/.test(s) || s.length > 60) return '';
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: s }).resolvedOptions().timeZone; } catch { return ''; }
}
/** What the clock and the calendar say in a zone: the day (2026-12-26), the time (06:15) and the weekday (Mon). */
export function localTime(zone: string | null | undefined, at = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zoneOf(zone) || ZONE_DEFAULT, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' }).formatToParts(at).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, weekday: p.weekday.replace('.', '') };
}
/** Cities the zone list still has under an older name. */
const NOW: Record<string, string> = { Calcutta: 'Kolkata', Kiev: 'Kyiv', Saigon: 'Ho Chi Minh City', Rangoon: 'Yangon', Katmandu: 'Kathmandu', Godthab: 'Nuuk', 'St Johns': 'St. John’s' };
/** Where the city alone doesn't say who it covers. */
const COVERS: Record<string, string> = { Edmonton: 'Alberta', Vancouver: 'British Columbia', Regina: 'Saskatchewan', Winnipeg: 'Manitoba', Toronto: 'Ontario, Quebec', Halifax: 'Nova Scotia', 'St Johns': 'Newfoundland', Whitehorse: 'Yukon' };
export function zoneLabel(z: string): string {
  const [raw, ...up] = z.split('/').slice(1).reverse().map(x => x.replace(/_/g, ' ')); if (!raw) return z;
  let n = ''; try { n = new Intl.DateTimeFormat('en-CA', { timeZone: z, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find(p => p.type === 'timeZoneName')?.value ?? ''; } catch { /* the city will do */ }
  n = n.replace(/ \(.*\)$/, '').replace(/ Standard Time$/, ' Time'); if (/^(GMT|UTC)/.test(n)) n = '';
  const city = [NOW[raw] ?? raw, ...up].join(', ') + (COVERS[raw] ? ` (${COVERS[raw]})` : '');
  return !n || n.startsWith(raw) ? city : `${city}, ${n}`;
}
const PARTS: Record<string, string> = { America: 'Americas', Europe: 'Europe', Asia: 'Asia', Africa: 'Africa', Australia: 'Australia', Pacific: 'Pacific', Atlantic: 'Atlantic', Indian: 'Indian Ocean', Arctic: 'Arctic and Antarctica', Antarctica: 'Arctic and Antarctica' };
export interface Zone { value: string; label: string; part: string }
let all: Zone[] | null = null;
/** All of them, by part of the world and then by city. Kept: naming four hundred takes a moment. */
export function zones(): Zone[] {
  if (all) return all;
  let names: string[] = []; try { names = (Intl as any).supportedValuesOf('timeZone'); } catch { /* an older browser: the ones below and the person's own */ }
  if (!names.length) names = ['America/Edmonton', 'America/Vancouver', 'America/Regina', 'America/Winnipeg', 'America/Toronto', 'America/Halifax', 'America/St_Johns', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Europe/London', 'Europe/Paris', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland'];
  const order = [...new Set(Object.values(PARTS)), 'Other'];
  all = [...new Set([...names, 'UTC'])].map(z => ({ value: z, label: zoneLabel(z), part: PARTS[z.split('/')[0]] ?? 'Other' })).sort((a, b) => order.indexOf(a.part) - order.indexOf(b.part) || a.label.localeCompare(b.label, 'en'));
  return all;
}
