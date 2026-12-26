// The energy pack's safety lists: hazards, gear, checks and talks for oilfield work (H2S, lease roads, buried lines). Only a
// company whose kind of work is oilfield service gets them; everyone else gets the plain lists in ops/safety.ts.
import { truckKind } from '../ops/unitneeds';

// hazard → the controls a team usually puts in place (pre-filled, editable)
const HAZARDS: [string, string][] = [
  ['H2S / sour gas', 'Personal H2S monitors on and bump tested; wind direction checked; muster point upwind'],
  ['Buried lines / ground disturbance', 'Locates and crossing agreement on site; expose by hydrovac or hand near lines; ground disturbance supervisor present'],
  ['Overhead power lines', 'Spotter; keep 7 m clear; boom down while moving'],
  ['Pressure / stored energy', 'Isolate, bleed off and lock out; confirm zero pressure before opening'],
  ['Flammable atmosphere / static', 'Bond and ground the vehicle; LEL check; no ignition sources'],
  ['Hot or hazardous fluids', 'Face shield and gloves; check fluid temperature; stay clear of the discharge'],
  ['Hoses, fittings and pinch points', 'Whip checks on hoses; inspect fittings; hands clear of pinch points'],
  ['Confined space', 'Entry permit; gas test; attendant posted; rescue plan before entry'],
  ['Open excavation', 'Barricade the hole; no one in the hole without sloping or shoring'],
  ['Backing and spotting', 'Walk-around first; spotter when backing; horn before reversing'],
  ['Lease road traffic', '30 km/h on lease roads; lights on; radio calls at blind corners'],
  ['Slips, trips and ice', 'Three-point contact; ice cleats or sand; clear walkways'],
  ['Cold or severe weather', 'Cold weather gear; warm-up breaks; forecast checked'],
  ['Noise', 'Hearing protection near pumps and blowers'],
  ['Chemicals / hydrocarbons', 'SDS reviewed; nitrile gloves; spill kit ready'],
  ['Lifting and manual handling', 'Two-person lift or mechanical aid; keep the load close'],
  ['Working alone / remote site', 'Trip check-in set; phone or radio coverage checked'],
  ['Fatigue', 'Hours checked; breaks taken; speak up if not fit for duty'],
  ['Wildlife', 'Bear spray in the vehicle; make noise; stay near the vehicle'],
];
const PPE = ['Hard hat', 'Safety glasses', 'FR coveralls', 'Steel-toe boots', 'Gloves', 'Hearing protection', 'H2S monitor', 'Face shield', 'Hi-vis', 'SCBA / SABA', 'Fall protection'];
const CHECKS = [
  'Operator’s safe work permit received and reviewed',
  'Line locates / ground disturbance permit on site (if digging)',
  'H2S monitors bump tested today',
  'Muster point and wind direction known',
  'Emergency plan reviewed: site address, nearest hospital, 911 / STARS',
  'Fire extinguisher, first aid and spill kit on the vehicle',
  'Everyone is fit for duty',
  'Everyone knows they can stop work if it’s unsafe',
];
const TOPICS = ['H2S awareness and bump testing', 'Backing and spotting', 'Ground disturbance and locates', 'Cold weather and frostbite', 'Hose and fitting failures', 'Lease road driving', 'Spill response', 'Fatigue and hours of service', 'Stop work authority', 'Static and bonding at tanks'];
export const ENERGY_SAFETY = { hazards: HAZARDS, ppe: PPE, checks: CHECKS, topics: TOPICS };

/** Two checks a pre-trip carries on top of the plain ones: the pump system on a unit that has one, and the gas monitor. */
export const ENERGY_PRETRIP = { pump: 'Vac / pump system and hoses', monitor: 'H2S monitor (bump tested)' };

/** Hazards a team is likely to face, from the unit type and the words on the job and site. */
export function energyHazards(unitType: string, text: string) {
  const kind = truckKind(unitType);
  const out = new Set<string>(['Backing and spotting', 'Lease road traffic', 'Hoses, fittings and pinch points', 'Slips, trips and ice']);
  if (/sour|h2s|battery|well|tank|separator|wellsite/.test(text) || ['vac', 'flushby', 'pressure'].includes(kind)) out.add('H2S / sour gas');
  if (kind === 'hydrovac' || /excavat|daylight|locate|dig|expos|pipeline|line/.test(text)) { out.add('Buried lines / ground disturbance'); out.add('Open excavation'); }
  if (kind === 'pressure' || /pressure|test|flush|bleed/.test(text)) out.add('Pressure / stored energy');
  if (['vac', 'flushby'].includes(kind) || /tank|crude|oil|condensate|fluid|emulsion/.test(text)) { out.add('Flammable atmosphere / static'); out.add('Chemicals / hydrocarbons'); }
  if (/spill|release/.test(text)) out.add('Chemicals / hydrocarbons');
  if (/power|overhead|line/.test(text) || kind === 'picker') out.add('Overhead power lines');
  if (/confined|vessel|entry/.test(text)) out.add('Confined space');
  if (/remote|lone|alone/.test(text)) out.add('Working alone / remote site');
  return HAZARDS.filter(([h]) => out.has(h)).map(([hazard, controls]) => ({ hazard, controls, risk: 'low' }));
}
