// Which country a company is in, and phone numbers as people there write them (2026-12-25: every number was read as Canadian or
// American, and addresses were only looked up in Canada). The country comes from the company's time zone, which every company has
// and picks from its own country's list; nobody is asked. The zones, the names and the dialling rules come from the runtime and
// from libphonenumber (Google's list, MIT), so none of it is kept by hand.
import { getCountries, getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/min';
import { zoneOf } from './zones.ts';

const HOME = 'CA';
let byZone: Map<string, string> | null = null;
/** The two-letter country of a time zone. Canada for one that names no country (UTC), as before. */
export function countryOf(zone: string | null | undefined): string {
  if (!byZone) {
    byZone = new Map();
    for (const c of getCountries()) try {
      // Node 22 has the list as a property, newer ones as a function.
      const l = new Intl.Locale(`und-${c}`) as any; for (const z of l.getTimeZones?.() ?? l.timeZones ?? []) if (!byZone.has(z)) byZone.set(z, c);
    } catch { /* a code this runtime doesn't know */ }
  }
  return byZone.get(zoneOf(zone)) ?? HOME;
}
let names: Intl.DisplayNames | null = null;
export const countryName = (c: string) => { try { return (names ??= new Intl.DisplayNames('en', { type: 'region' })).of(c) ?? c; } catch { return c; } };
export const dialOf = (c: string) => { try { return String(getCountryCallingCode(c as CountryCode)); } catch { return '1'; } };

/** Names people write at the end of an address that aren't the country's own. */
const ALSO: Record<string, string> = { uk: 'GB', 'u.k.': 'GB', england: 'GB', scotland: 'GB', wales: 'GB', 'northern ireland': 'GB', 'great britain': 'GB', usa: 'US', 'u.s.a.': 'US', us: 'US', 'u.s.': 'US', 'united states of america': 'US', uae: 'AE', turkey: 'TR', holland: 'NL', 'the netherlands': 'NL', 'czech republic': 'CZ' };
let byName: Map<string, string> | null = null;
/** The country an address ends with ("10 High St, Leeds, UK"), or ''. Only after a comma: "Georgia" and "Jordan" are also a state and a street. */
export function countryIn(address: string): string {
  if (!byName) { byName = new Map(Object.entries(ALSO)); for (const c of getCountries()) byName.set(countryName(c).toLowerCase(), c); }
  const last = address.split(/[,\n]/).map(x => x.trim()).filter(Boolean); if (last.length < 2) return '';
  const w = last[last.length - 1].toLowerCase(); return w === 'georgia' ? '' : byName.get(w) ?? '';
}

const parse = (s: string, c?: string) => { const x = parsePhoneNumberFromString(s, { defaultCountry: c as CountryCode, extract: false }); return x?.isPossible() ? x.ext ? '' : x.number : null; };
/** A phone number as the phone networks write it (+447700900123), read the way it is dialled in the company's own country. One that
 *  starts with + is read as the country it names. Returns '' if it can't be a number, or has an extension: neither can be texted. */
export function e164(raw: unknown, country: string = HOME): string {
  const s = String(raw ?? '').trim(), d = s.replace(/[^\d+]/g, ''), n = d.replace(/\D/g, ''); if (!n) return '';
  if (d.startsWith('+')) return /^\+1\d{10}$/.test(d) ? d : parse(s) ?? (/^\+\d{10,15}$/.test(d) ? d : '');
  // Canada, the United States and the islands that share their numbers: exactly ten digits, with or without the 1.
  if (dialOf(country) === '1') return n.length === 10 ? `+1${n}` : n.length === 11 && n.startsWith('1') ? `+${n}` : n.startsWith('011') ? parse(s, country) ?? '' : '';
  return parse(s, country) ?? '';
}
/** What to say when a number can't be read. `what` is the thing asked for: "your mobile". */
export const badPhone = (what: string, country: string) => dialOf(country) === '1'
  ? `Enter ${what} as a 10-digit phone number. For a number in another country, start with + and the country code.`
  : `Enter ${what} the way you dial it locally, or start with + and the country code.`;
/** What the screens need to ask for an address or a phone number the way it is written there. */
export const placeOf = (zone: string) => { const country = countryOf(zone); return { country, dial: dialOf(country) }; };

/** A text without the phone numbers from outside North America that its source holds too, however either is written: "+44 7700 900123"
 *  is the source's "07700 900123". Only the whole number counts as the same, so a changed digit stays in and is caught. */
export function lessPhones(text: string, source: string): string {
  const digits = source.replace(/\D/g, '');
  return text.replace(/(?:\+(?!1)|(?<![\d.,/-])0)\d[\d ()-]{6,18}\d/g, p => {
    const d = p.replace(/\D/g, ''), n = p.startsWith('+') ? parsePhoneNumberFromString(p, { extract: false })?.nationalNumber ?? '' : d.slice(1);
    return n.length >= 8 && digits.includes(n) ? ' ' : p;
  });
}
