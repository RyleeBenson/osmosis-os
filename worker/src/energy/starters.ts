// What an energy company can start from: its usual vehicles and the standard rates to change to its own. Offered only to a
// company that picked this kind of work; nobody else sees any of it.
import type { UnitType } from '../ops/rules';

export const ENERGY_TYPES: (UnitType & { sort: number })[] = [
  { code: 'vac', label: 'Vac truck', licence_class: 3, air_brake: 1, tickets: '["H2S Alive","Standard First Aid","TDG","WHMIS"]', crew_size: 1, powered: 1, sort: 10 },
  { code: 'hydrovac', label: 'Hydrovac', licence_class: 3, air_brake: 1, tickets: '["H2S Alive","Standard First Aid","Ground Disturbance 201","WHMIS"]', crew_size: 2, powered: 1, sort: 20 },
  { code: 'pressure', label: 'Pressure truck', licence_class: 3, air_brake: 1, tickets: '["H2S Alive","Standard First Aid","TDG"]', crew_size: 1, powered: 1, sort: 30 },
  { code: 'flushby', label: 'Flush-by unit', licence_class: 3, air_brake: 1, tickets: '["H2S Alive","Standard First Aid","WHMIS"]', crew_size: 2, powered: 1, sort: 40 },
  { code: 'picker', label: 'Picker truck', licence_class: 1, air_brake: 1, tickets: '["H2S Alive","Standard First Aid","Rigging & Signalling"]', crew_size: 2, powered: 1, sort: 50 },
  { code: 'tractor', label: 'Tractor', licence_class: 1, air_brake: 1, tickets: '["H2S Alive","Standard First Aid","TDG"]', crew_size: 1, powered: 1, sort: 60 },
  { code: 'pickup', label: 'Pickup', licence_class: 5, air_brake: 0, tickets: '[]', crew_size: 1, powered: 1, sort: 80 },
  { code: 'tank', label: 'Tank (400 bbl)', licence_class: 5, air_brake: 0, tickets: '[]', crew_size: 0, powered: 0, sort: 90 },
  { code: 'lighttower', label: 'Light tower', licence_class: 5, air_brake: 0, tickets: '[]', crew_size: 0, powered: 0, sort: 95 },
];

export const ENERGY_PRICES: [string, string, string, string, string, number][] = [
  // code, label, kind, unit_type, uom, rate
  ['VAC', 'Vac truck', 'equipment', 'vac', 'hr', 165], ['HYDROVAC', 'Hydrovac', 'equipment', 'hydrovac', 'hr', 235],
  ['PRESSURE', 'Pressure truck', 'equipment', 'pressure', 'hr', 175], ['FLUSHBY', 'Flush-by unit', 'equipment', 'flushby', 'hr', 185],
  ['PICKER', 'Picker truck', 'equipment', 'picker', 'hr', 195], ['TRACTOR', 'Tractor', 'equipment', 'tractor', 'hr', 160],
  ['PICKUP', 'Pickup', 'equipment', 'pickup', 'hr', 85], ['TANK', 'Tank (400 bbl)', 'equipment', 'tank', 'day', 85],
  ['LIGHT', 'Light tower', 'equipment', 'lighttower', 'day', 95],
  ['STBY-VAC', 'Standby: vac truck', 'standby', 'vac', 'hr', 125], ['STBY-HYDRO', 'Standby: hydrovac', 'standby', 'hydrovac', 'hr', 175],
  ['SWAMPER', 'Swamper', 'labour', '', 'hr', 68], ['SUPER', 'Supervisor', 'labour', '', 'hr', 95], ['OT', 'Overtime premium (per person)', 'labour', '', 'hr', 34],
  ['KM', 'Mileage (unit, round trip)', 'mileage', '', 'km', 2.4],
  ['H2S', 'Personal H2S monitor', 'fee', '', 'day', 45], ['ENV', 'Environmental and safety fee', 'fee', '', 'each', 35],
  ['DISPOSAL', 'Fluid disposal', 'material', '', 'm3', 38], ['PADS', 'Absorbent pads (bale)', 'material', '', 'each', 95],
];

/** What the team can mark on the satellite picture. */
export const ENERGY_TAGS = ['Tank', 'Pump jack', 'Wellhead', 'Flare stack', 'Separator or building', 'Pond or pit', 'Lease road', 'Gate', 'Power line', 'Pipeline marker', 'Other'];
