// When overtime starts, by the province, territory or state people work in. It comes from what the owner picked, or from the
// company's own address. Where neither says, nothing is assumed: hours are counted, overtime isn't worked out, and payroll waits
// for the owner to choose. Shared with the web app.
//
// Read from the governments' own pages or their tables on 2026-12-26: BC, Ontario, Quebec, Nova Scotia, Prince Edward Island
// (44 since June 30, 2026), Manitoba and the Northwest Territories from each one's own page; the other provinces from two
// employer guides that agree (CFIB; TimeTrex, November 2026); the states from the U.S. Department of Labor's state table
// (dol.gov/agencies/whd/minimum-wage/state). A state with no rule of its own, or a looser one, follows the federal 40 hours.
export interface OvertimeRule { name: string; /** Hours in a day before overtime; 24 is no daily rule. */ daily: number; weekly: number; /** Hours in a day after which every hour is paid double. */ double?: number; /** What the owner should know that these numbers don't cover. */ note?: string }
export const NO_DAILY = 24;
const wk = (name: string, weekly: number, note?: string): OvertimeRule => ({ name, daily: NO_DAILY, weekly, note });
const day = (name: string, daily: number, weekly: number, note?: string, double?: number): OvertimeRule => ({ name, daily, weekly, note, double });

export const OVERTIME: Record<string, OvertimeRule> = {
  'CA-AB': day('Alberta', 8, 44),
  'CA-BC': day('British Columbia', 8, 40, undefined, 12),
  'CA-MB': day('Manitoba', 8, 40, 'Construction has its own rules.'),
  'CA-NB': wk('New Brunswick', 44),
  'CA-NL': wk('Newfoundland and Labrador', 40),
  'CA-NT': day('Northwest Territories', 8, 40),
  'CA-NS': wk('Nova Scotia', 48, 'Construction, property maintenance and transport are counted over two weeks instead.'),
  'CA-NU': day('Nunavut', 8, 40),
  'CA-ON': wk('Ontario', 44),
  'CA-PE': wk('Prince Edward Island', 44),
  'CA-QC': wk('Quebec', 40),
  'CA-SK': day('Saskatchewan', 8, 40, 'If your people work four 10-hour days, set the daily hours to 10.'),
  'CA-YT': day('Yukon', 8, 40),
  'CA-FED': day('Federally regulated work', 8, 40, 'For banks, airlines, telecoms, and trucking or rail across a border. Some drivers have their own hours.'),
  'US-AL': wk('Alabama', 40), 'US-AK': day('Alaska', 8, 40, 'The daily rule is for employers with four or more people.'), 'US-AZ': wk('Arizona', 40), 'US-AR': wk('Arkansas', 40),
  'US-CA': day('California', 8, 40, 'Work on a seventh day in a row has its own rate, which isn’t worked out here.', 12),
  'US-CO': day('Colorado', 12, 40), 'US-CT': wk('Connecticut', 40), 'US-DE': wk('Delaware', 40), 'US-DC': wk('District of Columbia', 40), 'US-FL': wk('Florida', 40), 'US-GA': wk('Georgia', 40),
  'US-HI': wk('Hawaii', 40), 'US-ID': wk('Idaho', 40), 'US-IL': wk('Illinois', 40), 'US-IN': wk('Indiana', 40), 'US-IA': wk('Iowa', 40), 'US-KS': wk('Kansas', 40),
  'US-KY': wk('Kentucky', 40, 'Work on a seventh day in a row has its own rate, which isn’t worked out here.'), 'US-LA': wk('Louisiana', 40), 'US-ME': wk('Maine', 40), 'US-MD': wk('Maryland', 40), 'US-MA': wk('Massachusetts', 40),
  'US-MI': wk('Michigan', 40), 'US-MN': wk('Minnesota', 40), 'US-MS': wk('Mississippi', 40), 'US-MO': wk('Missouri', 40), 'US-MT': wk('Montana', 40), 'US-NE': wk('Nebraska', 40),
  'US-NV': day('Nevada', 8, 40, 'The daily rule is only for people paid less than one and a half times the state minimum wage. If yours all earn more, set the daily hours to 24.'),
  'US-NH': wk('New Hampshire', 40), 'US-NJ': wk('New Jersey', 40), 'US-NM': wk('New Mexico', 40), 'US-NY': wk('New York', 40), 'US-NC': wk('North Carolina', 40), 'US-ND': wk('North Dakota', 40), 'US-OH': wk('Ohio', 40), 'US-OK': wk('Oklahoma', 40),
  'US-OR': wk('Oregon', 40, 'Some manufacturing and canning work also has a daily limit of 10 hours.'), 'US-PA': wk('Pennsylvania', 40), 'US-PR': day('Puerto Rico', 8, 40), 'US-RI': wk('Rhode Island', 40), 'US-SC': wk('South Carolina', 40), 'US-SD': wk('South Dakota', 40),
  'US-TN': wk('Tennessee', 40), 'US-TX': wk('Texas', 40), 'US-UT': wk('Utah', 40), 'US-VT': wk('Vermont', 40), 'US-VI': day('U.S. Virgin Islands', 8, 40), 'US-VA': wk('Virginia', 40), 'US-WA': wk('Washington', 40), 'US-WV': wk('West Virginia', 40), 'US-WI': wk('Wisconsin', 40), 'US-WY': wk('Wyoming', 40),
};
/** The places to choose from in one country, as [code, name]. */
export const overtimePlaces = (country: string): [string, string][] => Object.entries(OVERTIME).filter(([k]) => k.startsWith(`${country}-`)).map(([k, r]) => [k, r.name]);

// Canadian postal codes start with a letter for the province. X is shared by two territories, which have the same rule.
const POSTAL: Record<string, string> = { A: 'NL', B: 'NS', C: 'PE', E: 'NB', G: 'QC', H: 'QC', J: 'QC', K: 'ON', L: 'ON', M: 'ON', N: 'ON', P: 'ON', R: 'MB', S: 'SK', T: 'AB', V: 'BC', X: 'NT', Y: 'YT' };
/** The province or state a company's own address names, or ''. Only a plain match counts: a postal or ZIP code with its province or
 *  state, or the name or two letters standing alone between commas. A town, a street or a time zone is never enough. */
export function placeInAddress(address: unknown, country: string): string {
  const s = String(address ?? '').replace(/\s+/g, ' ').trim(); if (!s || (country !== 'CA' && country !== 'US')) return '';
  const known = (code: string) => OVERTIME[`${country}-${code}`] ? `${country}-${code}` : '';
  if (country === 'CA') { const p = s.toUpperCase().match(/\b([ABCEGHJ-NPRSTVXY])\d[A-Z] ?\d[A-Z]\d\b/); if (p) return known(POSTAL[p[1]] ?? ''); }
  else { const z = s.match(/\b([A-Z]{2}),? \d{5}(?:-\d{4})?\b/); if (z && known(z[1])) return known(z[1]); }
  const parts = s.split(/[,\n]/).map(x => x.replace(/\b\d{5}(-\d{4})?\b/, '').trim()).filter(Boolean).slice(1);
  for (const x of parts.reverse()) {
    if (/^[A-Z]{2}$/.test(x) && known(x)) return known(x);
    const hit = Object.entries(OVERTIME).find(([k, r]) => k.startsWith(`${country}-`) && k !== 'CA-FED' && r.name.toLowerCase() === x.toLowerCase().replace('québec', 'quebec')); if (hit) return hit[0];
  }
  return '';
}
/** The rule in words: "over 8 h a day or 44 h a week". */
export const overtimeWords = (p: { otSet?: boolean; otDaily: number; otWeekly: number; otDouble?: number }) => p.otSet === false ? 'not worked out until an owner picks the province or state'
  : `over ${p.otDaily < NO_DAILY ? `${p.otDaily} h a day or ` : ''}${p.otWeekly} h a week${p.otDouble ? `, double after ${p.otDouble} h in a day` : ''}`;
