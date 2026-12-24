// SAMPLE DATA for every company that is not oilfield, and the public demo (Rylee, 2026-12-18: nothing oilfield on
// public surfaces). A made-up instrument service company: Fairmeasure Instruments calibrates, repairs, sells and rents
// scales, gauges, probes, balances and meters for food plants, labs, water utilities, breweries, grain elevators and
// ready-mix plants around Edmonton and Calgary. Every name is invented; no oil, gas or energy anywhere in it.
// sample.ts and each feature's seeder read from here when the company is not oilfield (sampleKind below).
import { isOilfield } from './words';

export type SampleKind = 'oilfield' | 'service';
export const sampleKind = (s: { industry?: string; presentation?: boolean } | undefined): SampleKind => isOilfield(s) ? 'oilfield' : 'service';

export const SVC_NAME = 'Fairmeasure Instruments';

export const SVC_YARDS = [
  { id: 'ed', name: 'Edmonton shop and lab', address: 'Argyll Road industrial area, Edmonton, AB', lat: 53.5005, lon: -113.4425 },
  { id: 'cg', name: 'Calgary shop', address: 'Barlow Trail SE, Calgary, AB', lat: 50.9934, lon: -113.9862 },
];
export const svcYardOf = (lat: number) => lat < 52 ? 'cg' : 'ed';

const T = (code: string, label: string, licence_class: number, air_brake: number, tickets: string[], crew_size: number, powered: number, sort: number) => ({ code, label, licence_class, air_brake, tickets: JSON.stringify(tickets), crew_size, powered, sort });
export const SVC_TYPES = [
  T('van', 'Service van', 5, 0, ['Standard First Aid', 'WHMIS'], 1, 1, 10),
  T('scaletruck', 'Scale test truck', 3, 1, ['Standard First Aid', 'WHMIS', 'Boom Truck Operator'], 2, 1, 20),
  T('delivery', 'Delivery van', 5, 0, ['Standard First Aid'], 1, 1, 30),
  T('pickup', 'Pickup', 5, 0, [], 1, 1, 40),
  T('suv', 'Sales vehicle', 5, 0, [], 1, 1, 50),
  T('trailer', 'Test weight trailer', 5, 0, [], 0, 0, 90),
];
/** Starter types a real company of this kind gets (no tickets: what a person needs is the company's to say). */
export const SVC_STARTERS = SVC_TYPES.filter(t => t.code !== 'suv').map(t => ({ ...t, tickets: '[]' }));

// unit_no, type, yard, make, model, year, capacity
export const SVC_UNITS: [string, string, string, string, string, number, string][] = [
  ['SV-11', 'van', 'ed', 'Ford', 'Transit 250', 2024, 'Lab cart and 500 kg of class F1 weights'], ['SV-12', 'van', 'ed', 'Ford', 'Transit 250', 2023, 'Pressure and temperature kit'],
  ['SV-13', 'van', 'ed', 'Mercedes-Benz', 'Sprinter 2500', 2022, 'Balance kit, class E2 weights'], ['SV-14', 'van', 'ed', 'Ram', 'ProMaster 2500', 2021, 'Flow and electrical kit'],
  ['ST-21', 'scaletruck', 'ed', 'Freightliner', 'M2 106 · knuckle boom', 2022, '20,000 kg test weights'], ['ST-22', 'scaletruck', 'ed', 'International', 'MV · knuckle boom', 2019, '15,000 kg test weights'],
  ['TW-31', 'trailer', 'ed', 'Big Tex', '14GN', 2020, '5,000 kg test weights'], ['DV-41', 'delivery', 'ed', 'Ford', 'Transit 350', 2023, 'Rental and repair deliveries'],
  ['S-51', 'suv', 'ed', 'Ford', 'Explorer', 2025, ''], ['S-52', 'suv', 'ed', 'Ford', 'Explorer', 2025, ''], ['PU-61', 'pickup', 'ed', 'Ford', 'F-150', 2022, ''],
  ['SV-15', 'van', 'cg', 'Ford', 'Transit 250', 2024, 'Lab cart and 500 kg of class F1 weights'], ['SV-16', 'van', 'cg', 'Ford', 'Transit 250', 2022, 'Pressure and temperature kit'],
  ['ST-23', 'scaletruck', 'cg', 'Freightliner', 'M2 106 · knuckle boom', 2023, '20,000 kg test weights'], ['S-53', 'suv', 'cg', 'Toyota', 'Highlander', 2024, ''],
  ['PU-62', 'pickup', 'cg', 'Chevrolet', 'Silverado 1500', 2023, ''],
];
export const SVC_DAY_RATE: Record<string, number> = { van: 950, scaletruck: 2600, delivery: 450, pickup: 380, suv: 0, trailer: 180 };

// name, position, yard, licence class, air brake, tickets beyond first aid and WHMIS
export const SVC_PEOPLE: [string, string, string, number, number, string[]][] = [
  ['Elena Torres', 'Calibration technician', 'ed', 5, 0, ['Fall Protection']], ['Sam Whitford', 'Calibration technician', 'ed', 5, 0, ['Fall Protection', 'Confined Space', 'Boom Truck Operator']],
  ['Andre Okafor', 'Scale technician', 'ed', 3, 1, ['Boom Truck Operator', 'Fall Protection']], ['Hannah Kowal', 'Scale technician', 'ed', 3, 1, ['Boom Truck Operator']],
  ['Luis Mendoza', 'Instrument technician', 'ed', 5, 0, ['Electrical Safety']], ['Grace Lindholm', 'Instrument technician', 'ed', 5, 0, ['Electrical Safety', 'Fall Protection']],
  ['Tyler Ng', 'Apprentice technician', 'ed', 5, 0, ['Boom Truck Operator']], ['Megan Fraser', 'Lab technician', 'ed', 5, 0, []], ['Owen Pritchard', 'Delivery driver', 'ed', 5, 0, []],
  ['Jordan Blake', 'Sales rep', 'ed', 5, 0, []], ['Priya Nair', 'Sales rep', 'ed', 5, 0, []],
  ['Nadia Rahman', 'Calibration technician', 'cg', 5, 0, ['Fall Protection']], ['Ben Achebe', 'Scale technician', 'cg', 3, 1, ['Boom Truck Operator']],
  ['Kevin Doucet', 'Instrument technician', 'cg', 5, 0, ['Electrical Safety']], ['Ava Sinclair', 'Apprentice technician', 'cg', 5, 0, ['Boom Truck Operator']], ['Marcus Webb', 'Sales rep', 'cg', 5, 0, []],
];
export const SVC_TICKET_LIFE: Record<string, number> = { 'Standard First Aid': 3, WHMIS: 1, 'Fall Protection': 3, 'Boom Truck Operator': 3, 'Electrical Safety': 3, 'Confined Space': 3 };

// name, service agreement, contact, contact role, sites [name, address, lat, lon]
export const SVC_CUSTOMERS: [string, string, string, string, [string, string, number, number][]][] = [
  ['Willow Creek Dairy', 'signed', 'Dana Whitlock', 'Plant manager', [['Processing plant', '76 Ave NW, Edmonton', 53.5126, -113.3871], ['Cold storage, Leduc', 'Leduc business park', 53.2689, -113.5521]]],
  ['Larkspur Medical Labs', 'signed', 'Farah Haddad', 'Quality lead', [['Main lab, Edmonton', '114 St NW, Edmonton', 53.5207, -113.5240], ['Calgary lab', '16 Ave NW, Calgary', 51.0677, -114.1318]]],
  ['Cedar Flats Water Services', 'signed', 'Grant Olsen', 'Operations supervisor', [['Water treatment plant', 'Range Road 232, Strathcona County', 53.5752, -113.2876], ['North reservoir pump station', 'Township Road 540', 53.6331, -113.4462]]],
  ['Bluestem Grain Co-op', 'signed', 'Mei Tanaka', 'Elevator manager', [['Elevator, Camrose', 'Highway 13, Camrose', 53.0201, -112.8279], ['Elevator, Vegreville', 'Highway 16A, Vegreville', 53.4931, -112.0522]]],
  ['Kestrel Ready-Mix', 'pending', 'Colin Byrne', 'Plant manager', [['Batch plant, Calgary', '114 Ave SE, Calgary', 50.9547, -113.9638], ['Batch plant, Airdrie', 'East Lake Blvd, Airdrie', 51.2850, -113.9898]]],
  ['Copperline Brewing', 'signed', 'Isla Romero', 'Head brewer', [['Brewhouse', '9 Ave SE, Calgary', 51.0425, -114.0296]]],
  ['Ridgeview Regional Landfill', 'none', 'Theo Martens', 'Scale house supervisor', [['Scale house', 'Range Road 252, Sturgeon County', 53.7101, -113.6158]]],
  ['Tamarack Paper Mill', 'signed', 'Owen Prescott', 'Instrument shop lead', [['Mill instrument shop', 'Township Road 663, Boyle', 54.5902, -112.8037]]],
];

// title, unit needs, hours, crew per unit, scope
export const SVC_WORK: [string, { type: string; qty: number }[], number, number, string][] = [
  ['Truck scale calibration', [{ type: 'scaletruck', qty: 1 }], 6, 2, 'Annual calibration of the 24 m truck scale with 20,000 kg of test weights. As-found and as-left readings and a certificate the same day.'],
  ['Floor scale calibration', [{ type: 'van', qty: 1 }], 3, 1, 'Calibrate 4 floor scales on the shipping dock, tag each one and send the certificates.'],
  ['Pressure gauge calibration on site', [{ type: 'van', qty: 1 }], 5, 1, 'Calibrate 18 process pressure gauges against the deadweight tester, tag each one, replace any that fail.'],
  ['Temperature probe check, cold storage', [{ type: 'van', qty: 1 }], 4, 1, 'Check 12 temperature probes against the reference thermometer; adjust or replace and send certificates the same day.'],
  ['Lab balance calibration', [{ type: 'van', qty: 1 }], 4, 1, 'Calibrate 9 analytical and precision balances in the QC lab with class E2 weights.'],
  ['Load cell replacement', [{ type: 'van', qty: 1 }], 6, 2, 'Replace the failed load cell on the hopper scale, re-shim, corner-test and calibrate.'],
  ['Flow meter verification', [{ type: 'van', qty: 1 }], 5, 1, 'Verify 6 magnetic flow meters against the portable reference meter and log the readings.'],
  ['New platform scale install', [{ type: 'van', qty: 1 }, { type: 'trailer', qty: 1 }], 8, 2, 'Set and level a 1.5 x 2 m platform scale, wire the indicator, calibrate and certify.'],
  ['Truck scale reading heavy, repair', [{ type: 'scaletruck', qty: 1 }], 5, 2, 'Scale house reports the truck scale reading 400 kg heavy. Find the cause and recalibrate before the afternoon loads.'],
  ['Deliver rental balance and set up', [{ type: 'delivery', qty: 1 }], 3, 1, 'Deliver the loaner precision balance, level it and show the lab how it reads.'],
  ['Pick up torque wrenches for the lab', [{ type: 'pickup', qty: 1 }], 2, 1, 'Pick up 18 torque wrenches for calibration in our lab. Back to the customer within 5 days.'],
];
export const SVC_URGENT = 8;   // today's first job, flagged urgent

export const SVC_MAINT = [
  { unit: 'ST-22', start: 0, startT: '07:00', end: 3, endT: '12:00', note: 'Boom hydraulic hose and swivel' },
  { unit: 'SV-12', start: 3, startT: '07:00', end: 3, endT: '15:00', note: '90-day service' },
  { unit: 'ST-21', start: 6, startT: '07:00', end: 6, endT: '13:00', note: 'Test weight recertification' },
];
export const SVC_OFF = [
  { id: 'off-1', person: 'Kevin Doucet', start: 0, end: 1, reason: 'Days off' },
  { id: 'off-2', person: 'Grace Lindholm', start: 3, end: 6, reason: 'Holidays' },
  { id: 'off-3', person: 'Tyler Ng', start: 4, end: 4, reason: 'Medical appointment' },
];

/** The standard price list for a service company: the sample loads it; a real company chooses to start from it. */
export const SVC_PRICES: [string, string, string, string, string, number][] = [
  ['VAN', 'Service van and technician', 'equipment', 'van', 'hr', 135], ['SCALETRUCK', 'Scale test truck with weights', 'equipment', 'scaletruck', 'hr', 295],
  ['DELIVERY', 'Delivery van', 'equipment', 'delivery', 'hr', 85], ['PICKUP', 'Pickup', 'equipment', 'pickup', 'hr', 75], ['TRAILER', 'Test weight trailer', 'equipment', 'trailer', 'day', 180],
  ['TECH2', 'Second technician', 'labour', '', 'hr', 95], ['LABCAL', 'Lab calibration (per instrument)', 'labour', '', 'each', 85], ['OT', 'Overtime premium (per person)', 'labour', '', 'hr', 48],
  ['KM', 'Travel (round trip)', 'mileage', '', 'km', 1.15],
  ['CERT', 'Calibration certificate', 'fee', '', 'each', 25], ['RUSH', 'Same-day rush', 'fee', '', 'each', 150],
  ['LOADCELL', 'Load cell, 10 t stainless', 'material', '', 'each', 640], ['GAUGE', 'Pressure gauge, 100 mm', 'material', '', 'each', 78], ['PROBE', 'Temperature probe, RTD', 'material', '', 'each', 145],
];

export const SVC_SIGNERS = ['D. Whitlock', 'F. Haddad', 'G. Olsen', 'M. Tanaka', 'I. Romero'];
export const SVC_DISPUTE = 'Tech left at 1:30, ticket says 3:00. Please correct the hours.';
