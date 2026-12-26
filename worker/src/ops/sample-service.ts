// SAMPLE DATA: the one made-up company behind "Load sample data" and the public demo. Fairmeasure Instruments calibrates,
// repairs, sells and rents scales, gauges, probes, balances and meters for food plants, labs, water utilities, breweries,
// grain elevators and ready-mix plants, from a main shop and a second one a few hours away. Every name is invented.
// sample.ts and each feature's seeder read from here.
export const SVC_NAME = 'Fairmeasure Instruments';

export const SVC_YARDS = [
  { id: 'main', name: 'Hamilton shop and lab', address: 'Nebo Road, Hamilton, ON', lat: 43.1935, lon: -79.8385 },
  { id: 'second', name: 'Ottawa shop', address: 'Sheffield Road, Ottawa, ON', lat: 45.4012, lon: -75.6010 },
];
export const svcYardOf = (lon: number) => lon > -77 ? 'second' : 'main';

const T = (code: string, label: string, licence_class: number, air_brake: number, tickets: string[], crew_size: number, powered: number, sort: number) => ({ code, label, licence_class, air_brake, tickets: JSON.stringify(tickets), crew_size, powered, sort });
export const SVC_TYPES = [
  T('van', 'Service van', 5, 0, ['Standard First Aid', 'WHMIS'], 1, 1, 10),
  T('scaletruck', 'Scale test truck', 3, 1, ['Standard First Aid', 'WHMIS', 'Boom Truck Operator'], 2, 1, 20),
  T('delivery', 'Delivery van', 5, 0, ['Standard First Aid'], 1, 1, 30),
  T('pickup', 'Pickup', 5, 0, [], 1, 1, 40),
  T('suv', 'Sales vehicle', 5, 0, [], 1, 1, 50),
  T('trailer', 'Test weight trailer', 5, 0, [], 0, 0, 90),
];
/** Starter types a real company of this kind gets (no work orders: what a person needs is the company's to say). */
export const SVC_STARTERS = SVC_TYPES.filter(t => t.code !== 'suv').map(t => ({ ...t, tickets: '[]' }));

// unit_no, type, location, make, model, year, capacity
export const SVC_UNITS: [string, string, string, string, string, number, string][] = [
  ['SV-11', 'van', 'main', 'Ford', 'Transit 250', 2024, 'Lab cart and 500 kg of class F1 weights'], ['SV-12', 'van', 'main', 'Ford', 'Transit 250', 2023, 'Pressure and temperature kit'],
  ['SV-13', 'van', 'main', 'Mercedes-Benz', 'Sprinter 2500', 2022, 'Balance kit, class E2 weights'], ['SV-14', 'van', 'main', 'Ram', 'ProMaster 2500', 2021, 'Flow and electrical kit'],
  ['ST-21', 'scaletruck', 'main', 'Freightliner', 'M2 106 · knuckle boom', 2022, '20,000 kg test weights'], ['ST-22', 'scaletruck', 'main', 'International', 'MV · knuckle boom', 2019, '15,000 kg test weights'],
  ['TW-31', 'trailer', 'main', 'Big Tex', '14GN', 2020, '5,000 kg test weights'], ['DV-41', 'delivery', 'main', 'Ford', 'Transit 350', 2023, 'Rental and repair deliveries'],
  ['S-51', 'suv', 'main', 'Ford', 'Explorer', 2025, ''], ['S-52', 'suv', 'main', 'Ford', 'Explorer', 2025, ''], ['PU-61', 'pickup', 'main', 'Ford', 'F-150', 2022, ''],
  ['SV-15', 'van', 'second', 'Ford', 'Transit 250', 2024, 'Lab cart and 500 kg of class F1 weights'], ['SV-16', 'van', 'second', 'Ford', 'Transit 250', 2022, 'Pressure and temperature kit'],
  ['ST-23', 'scaletruck', 'second', 'Freightliner', 'M2 106 · knuckle boom', 2023, '20,000 kg test weights'], ['S-53', 'suv', 'second', 'Toyota', 'Highlander', 2024, ''],
  ['PU-62', 'pickup', 'second', 'Chevrolet', 'Silverado 1500', 2023, ''],
];
export const SVC_DAY_RATE: Record<string, number> = { van: 950, scaletruck: 2600, delivery: 450, pickup: 380, suv: 0, trailer: 180 };

// name, position, location, licence class, air brake, work orders beyond first aid and WHMIS
export const SVC_PEOPLE: [string, string, string, number, number, string[]][] = [
  ['Elena Torres', 'Calibration technician', 'main', 5, 0, ['Fall Protection']], ['Sam Whitford', 'Calibration technician', 'main', 5, 0, ['Fall Protection', 'Confined Space', 'Boom Truck Operator']],
  ['Andre Okafor', 'Scale technician', 'main', 3, 1, ['Boom Truck Operator', 'Fall Protection']], ['Hannah Kowal', 'Scale technician', 'main', 3, 1, ['Boom Truck Operator']],
  ['Luis Mendoza', 'Instrument technician', 'main', 5, 0, ['Electrical Safety']], ['Grace Lindholm', 'Instrument technician', 'main', 5, 0, ['Electrical Safety', 'Fall Protection']],
  ['Tyler Ng', 'Apprentice technician', 'main', 5, 0, ['Boom Truck Operator']], ['Megan Fraser', 'Lab technician', 'main', 5, 0, []], ['Owen Pritchard', 'Delivery driver', 'main', 5, 0, []],
  ['Jordan Blake', 'Sales rep', 'main', 5, 0, []], ['Priya Nair', 'Sales rep', 'main', 5, 0, []],
  ['Nadia Rahman', 'Calibration technician', 'second', 5, 0, ['Fall Protection']], ['Ben Achebe', 'Scale technician', 'second', 3, 1, ['Boom Truck Operator']],
  ['Kevin Doucet', 'Instrument technician', 'second', 5, 0, ['Electrical Safety']], ['Ava Sinclair', 'Apprentice technician', 'second', 5, 0, ['Boom Truck Operator']], ['Marcus Webb', 'Sales rep', 'second', 5, 0, []],
];
export const SVC_TICKET_LIFE: Record<string, number> = { 'Standard First Aid': 3, WHMIS: 1, 'Fall Protection': 3, 'Boom Truck Operator': 3, 'Electrical Safety': 3, 'Confined Space': 3 };

// name, service agreement, contact, contact role, sites [name, address, lat, lon]
export const SVC_CUSTOMERS: [string, string, string, string, [string, string, number, number][]][] = [
  ['Willow Creek Dairy', 'signed', 'Dana Whitlock', 'Plant manager', [['Processing plant', 'Burlington Street, Hamilton', 43.2655, -79.8060], ['Cold storage, Burlington', 'Harvester Road, Burlington', 43.3590, -79.7790]]],
  ['Larkspur Medical Labs', 'signed', 'Farah Haddad', 'Quality lead', [['Main lab, Hamilton', 'Main Street West, Hamilton', 43.2582, -79.9170], ['Ottawa lab', 'Carling Avenue, Ottawa', 45.3930, -75.7200]]],
  ['Cedar Flats Water Services', 'signed', 'Grant Olsen', 'Operations supervisor', [['Water treatment plant', 'Woodward Avenue, Hamilton', 43.2535, -79.7750], ['North reservoir pump station', 'Highway 6, Flamborough', 43.3400, -79.9300]]],
  ['Bluestem Grain Co-op', 'signed', 'Mei Tanaka', 'Elevator manager', [['Elevator, Brantford', 'Highway 24, Brantford', 43.1700, -80.2300], ['Elevator, Woodstock', 'Highway 59, Woodstock', 43.1500, -80.7500]]],
  ['Kestrel Ready-Mix', 'pending', 'Colin Byrne', 'Plant manager', [['Batch plant, Ottawa', 'Hawthorne Road, Ottawa', 45.3760, -75.6100], ['Batch plant, Kanata', 'Carp Road, Kanata', 45.2900, -75.9700]]],
  ['Copperline Brewing', 'signed', 'Isla Romero', 'Head brewer', [['Brewhouse', 'City Centre Avenue, Ottawa', 45.4080, -75.7160]]],
  ['Ridgeview Regional Landfill', 'none', 'Theo Martens', 'Scale house supervisor', [['Scale house', 'Haldibrook Road, Hamilton', 43.1200, -79.8400]]],
  ['Tamarack Paper Mill', 'signed', 'Owen Prescott', 'Instrument shop lead', [['Mill instrument shop', 'Allanburg Road, Thorold', 43.0900, -79.2000]]],
];

// title, unit needs, hours, staff per unit, scope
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
