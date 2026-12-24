// The public demo company since 2026-12-18 (Rylee: nothing oilfield on public surfaces, the demo included): the made-up
// Fairmeasure Instruments, an instrument calibration, repair, sales and rental company in Edmonton and Calgary.
// demo.serviceroad.ca/try opens it (settings.guestDemo; demo.ts guestCompany). Northbound stays as it is, off /try.
// Run once on the server: `node dist/jobs.mjs service-demo` (SERVICE_DEMO_RELOAD=1 reloads its sample).
import type { Env } from '../env';
import { companyDb } from '../db/companies';
import { DEFAULT_SETTINGS, type Tenant } from './tenant';
import { SVC_NAME } from './sample-service';
import { localToday } from './sample';
import { addDays } from './rules';

export const SERVICE_DEMO_ID = 'fairmeasure-demo';
export const SERVICE_DEMO_OWNER = 'demo-fm-owner';
const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');

const PROFILE = {
  about: `${SVC_NAME} calibrates, repairs, sells and rents scales and measuring instruments for plants, labs, farms and municipalities, from shops in Edmonton and Calgary.`,
  services: 'On-site calibration in service vans, truck scale testing with boom trucks and certified test weights, lab calibration, load cell and gauge repair, instrument sales and rentals.',
  areas: 'Edmonton shop and lab (Edmonton, Leduc, Camrose, Vegreville, Boyle); Calgary shop (Calgary, Airdrie).',
  terms: 'Cert = calibration certificate. As found / as left = the reading before and after adjustment. Scale truck = boom truck with test weights. Corner test = weights on each corner of a scale deck.',
  customers: 'Willow Creek = Willow Creek Dairy. Larkspur = Larkspur Medical Labs. The landfill = Ridgeview Regional Landfill. The mill = Tamarack Paper Mill.',
  tone: 'Plain and exact. Numbers with units. No hype.',
};
const DETAILS = { legalName: `${SVC_NAME} Ltd.`, address: '11820 156 St NW, Edmonton, AB', phone: '780-555-0100', email: 'office@fairmeasure.example', terms: 'Net 30', website: 'fairmeasure.example' };

/** Makes the company if it isn't there, with Northbound's demo settings as the base, then loads its sample.
 *  Safe to run again: an existing company is left alone unless reload is set. */
export async function ensureServiceDemo(env: Env, reload = false) {
  if (!env.provisionSchema) throw new Error('Making a company needs the Azure server (Postgres).');
  let co = await env.DB.prepare('SELECT id, name, db_binding, timezone, settings FROM companies WHERE id=?').bind(SERVICE_DEMO_ID).first<any>();
  const at = new Date().toISOString();
  let made = false;
  if (!co) {
    // Northbound's settings carry the demo's switches (AI seats, experimental views, menu, quote signing); its own words do not come over.
    const nb = await env.DB.prepare(`SELECT settings FROM companies WHERE id='demo'`).first<any>();
    let base: any = {}; try { base = JSON.parse(nb?.settings || '{}'); } catch { /* none */ }
    for (const k of ['demoAnchor', 'booking', 'profile', 'brand', 'details', 'logo', 'industry', 'guestDemo', 'pay', 'wizard', 'setupHidden']) delete base[k];
    if (base.experimentalViews?.on) base.experimentalViews = { ...base.experimentalViews, by: 'Casey Morin' };
    const settings = { ...base, presentation: true, guestDemo: true, industry: 'service', menu: { hidden: ['/roads'], order: [] }, profile: PROFILE, details: DETAILS, setupHidden: true, teamLock: true };
    const schema = `co_${hex(6)}`;
    await env.provisionSchema(schema);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO companies (id,name,db_binding,timezone,settings,created_at,slug) VALUES (?,?,?,?,?,?,?)').bind(SERVICE_DEMO_ID, SVC_NAME, `schema:${schema}`, 'America/Edmonton', JSON.stringify(settings), at, 'fairmeasure'),
      env.DB.prepare(`INSERT INTO users (id,email,name,company,phone,role,created_at,is_test) VALUES (?,?,?,?,?,?,?,1) ON CONFLICT (id) DO NOTHING`).bind(SERVICE_DEMO_OWNER, 'owner@fairmeasure.serviceroad.invalid', 'Casey Morin', SVC_NAME, '', 'owner', at),
      env.DB.prepare('INSERT INTO memberships (user_id,company_id,role,created_at) VALUES (?,?,?,?)').bind(SERVICE_DEMO_OWNER, SERVICE_DEMO_ID, 'owner', at),
    ]);
    co = { id: SERVICE_DEMO_ID, name: SVC_NAME, db_binding: `schema:${schema}`, timezone: 'America/Edmonton', settings: JSON.stringify(settings) };
    made = true;
  }
  if (!made && !reload) return { id: co.id, made: false, loaded: false };
  const db = companyDb(env, co.db_binding);
  if (!db) throw new Error('No database for the demo company.');
  const t = { company: { id: co.id, name: co.name, timezone: co.timezone }, role: 'owner', personId: null, customerId: null, viewing: null, db, settings: { ...DEFAULT_SETTINGS, ...JSON.parse(co.settings) }, actor: 'Casey Morin' } as unknown as Tenant;
  const { loadFullSample } = await import('./routes');   // late: routes pulls in the whole app
  const r = await loadFullSample(t, env);
  // The roll starts counting from today.
  const s = JSON.parse((await env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(co.id).first<any>())?.settings || '{}');
  await env.DB.prepare('UPDATE companies SET settings=? WHERE id=?').bind(JSON.stringify({ ...s, demoAnchor: localToday(co.timezone || 'America/Edmonton') }), co.id).run();
  const lists = await seedOwnLists(env, co.id);
  return { id: co.id, made, loaded: true, sample: r, lists };
}

const STAFF = ['dispatcher', 'office', 'sales', 'field', 'supervisor', 'manager'];
/** The demo's own lists (Layer 2) and one view, made through the app's own routes as the demo owner so every check and
 *  the history apply. A list that already exists by name is left as it is. */
const LISTS = [
  { name: 'Instruments for sale', description: 'Used and demo instruments we are selling, and who asked about them',
    visibility: 'shared', shared_roles: ['dispatcher', 'office', 'sales'],
    fields: [{ label: 'Item', type: 'text', required: true }, { label: 'Status', type: 'choice', options: ['For sale', 'On hold', 'Sold'] }, { label: 'Asking price', type: 'money' },
      { label: 'Condition', type: 'choice', options: ['Like new', 'Good', 'Needs work'] }, { label: 'Calibrated', type: 'date' }, { label: 'Who asked', type: 'text' }, { label: 'Notes', type: 'longtext' }],
    records: [
      { item: 'Bench scale, 150 kg x 0.02 kg', _days: { calibrated: -12 }, status: 'For sale', asking_price: 1450, condition: 'Like new', who_asked: 'Copperline Brewing', notes: 'Ex-rental, certificate goes with it.' },
      { item: 'Platform scale 5x5 ft, 2,500 kg', _days: { calibrated: -40 }, status: 'On hold', asking_price: 3900, condition: 'Good', who_asked: 'Willow Creek Dairy', notes: 'Holding until their capital approval at month end.' },
      { item: 'Pressure calibrator, 0 to 300 psi', _days: { calibrated: -6 }, status: 'For sale', asking_price: 5200, condition: 'Good', notes: 'Back from the lab with a fresh certificate.' },
      { item: 'Analytical balance, 220 g x 0.1 mg', _days: { calibrated: -21 }, status: 'For sale', asking_price: 2850, condition: 'Like new', who_asked: 'Larkspur Medical Labs' },
      { item: 'Crane scale, 5 t', _days: { calibrated: -75 }, status: 'Sold', asking_price: 2100, condition: 'Good', who_asked: 'Kestrel Ready-Mix' },
      { item: 'Hand-held pH meter kit', _days: { calibrated: -210 }, status: 'For sale', asking_price: 640, condition: 'Needs work', notes: 'New probe needed before it goes out.' },
      { item: 'Moisture analyzer', _days: { calibrated: -30 }, status: 'Sold', asking_price: 3300, condition: 'Good', who_asked: 'Bluestem Grain Co-op' },
    ] },
  { name: 'Loaner instruments', description: 'Instruments lent to customers while theirs is in the lab',
    visibility: 'shared', shared_roles: STAFF,
    fields: [{ label: 'Instrument', type: 'text', required: true }, { label: 'Tag number', type: 'text' }, { label: 'With', type: 'text' }, { label: 'Status', type: 'choice', options: ['Out', 'Back', 'Overdue'] }, { label: 'Due back', type: 'date' }, { label: 'Notes', type: 'longtext' }],
    records: [
      { instrument: 'Bench scale, 60 kg', _days: { due_back: 9 }, tag_number: 'FM-L-014', with: 'Copperline Brewing', status: 'Out', notes: 'While their floor scale is rebuilt.' },
      { instrument: 'Pressure gauge set', _days: { due_back: 4 }, tag_number: 'FM-L-022', with: 'Cedar Flats Water Services', status: 'Out' },
      { instrument: 'Digital thermometer, RTD', _days: { due_back: -3 }, tag_number: 'FM-L-031', with: 'Willow Creek Dairy', status: 'Back' },
      { instrument: 'Analytical balance, 120 g', _days: { due_back: -2 }, tag_number: 'FM-L-007', with: 'Larkspur Medical Labs', status: 'Overdue', notes: 'Theirs is back from the lab. Call to swap.' },
    ] },
  { name: 'Applicants', description: 'Resumes that come in by email or at the front desk',
    visibility: 'private_upward', shared_roles: [] as string[], keep_days: 365,
    fields: [{ label: 'Name', type: 'text', required: true }, { label: 'Phone', type: 'phone' }, { label: 'Email', type: 'email' },
      { label: 'Job wanted', type: 'choice', options: ['Calibration technician', 'Scale technician', 'Apprentice technician', 'Delivery driver'] }, { label: 'Tickets held', type: 'longtext' },
      { label: 'Stage', type: 'choice', options: ['New', 'Called', 'Interview booked', 'Hired', 'Not a fit'] }, { label: 'Notes', type: 'longtext' }],
    records: [
      { name: 'Riley Desjarlais', phone: '780-555-0142', email: 'riley.d@sample.example', job_wanted: 'Scale technician', tickets_held: 'Boom Truck Operator, First Aid', stage: 'Interview booked', notes: 'Three years on truck scales in Saskatchewan.' },
      { name: 'Tanner Ouellette', phone: '780-555-0177', email: 'tanner.o@sample.example', job_wanted: 'Apprentice technician', tickets_held: 'First Aid', stage: 'Called' },
      { name: 'Megan Sandquist', phone: '587-555-0109', email: 'megan.s@sample.example', job_wanted: 'Calibration technician', tickets_held: 'Electrical Safety, WHMIS', stage: 'New' },
    ] },
];
async function seedOwnLists(env: Env, companyId: string) {
  const { default: app } = await import('../index');
  const token = hex(32), hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))].map(b => b.toString(16).padStart(2, '0')).join('');
  await env.DB.prepare('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)').bind(hash, SERVICE_DEMO_OWNER, Date.now() + 15 * 60_000).run();
  const call = async (path: string, method = 'GET', json?: unknown) => {
    const r = await app.fetch(new Request(`https://demo.serviceroad.ca${path}`, { method, headers: { cookie: `sh_session=${token}`, 'x-company': companyId, 'content-type': 'application/json' }, body: json ? JSON.stringify(json) : undefined }), env as any, { waitUntil() {}, passThroughOnException() {} } as any);
    const b: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${b.error ?? ''}`);
    return b;
  };
  const done: string[] = [];
  const today = localToday('America/Edmonton');
  try {
    const have = (await call('/api/ops/custom')).categories as any[];
    const made: Record<string, { id: string; slug: string }> = {};
    for (const l of LISTS) {
      const found = have.find(x => x.name === l.name);
      if (found) { made[l.name] = found; continue; }
      const r = await call('/api/ops/custom/categories', 'POST', { name: l.name, description: l.description, fields: l.fields, visibility: l.visibility, shared_roles: l.shared_roles, keep_days: (l as any).keep_days ?? null, made_from: 'Fairmeasure sample' });
      // Dates are given as days from today (_days), so a reload is never months stale.
      for (const { _days, ...rec } of l.records as any[]) await call(`/api/ops/custom/categories/${r.id}/records`, 'POST', { data: { ...rec, ...Object.fromEntries(Object.entries(_days ?? {}).map(([k, n]) => [k, addDays(today, n as number)])) } });
      made[l.name] = { id: r.id, slug: r.slug }; done.push(`${l.name} (${l.records.length})`);
    }
    const ov = await call('/api/ops/custom');
    if (ov.experimental?.on) {
      const eq = made['Instruments for sale'], cat = await call(`/api/ops/custom/categories/${eq.slug}`), src = `cat:${eq.id}`;
      if (!cat.views.some((v: any) => v.name === 'For sale board')) {
        await call('/api/ops/custom/views', 'POST', { name: 'For sale board', category_id: eq.id, visibility: 'shared', shared_roles: ['dispatcher', 'office', 'sales'],
          asked: 'A board of the instruments we have for sale, with how many are for sale and the total asking price at the top.',
          spec: { root: 'r', elements: {
            r: { type: 'Stack', props: {}, children: ['h', 'n', 'g', 'f', 'k', 't'] },
            h: { type: 'Heading', props: { text: 'For sale board' }, children: [] },
            n: { type: 'Note', props: { text: 'What is for sale, on hold and sold, and who asked.' }, children: [] },
            g: { type: 'Grid', props: { columns: 3 }, children: ['k1', 'k2', 's'] },
            k1: { type: 'KpiCard', props: { label: 'For sale', source: src, measure: { op: 'count' }, filter: [{ field: 'status', is: 'For sale' }] }, children: [] },
            k2: { type: 'KpiCard', props: { label: 'Asking, for sale', source: src, measure: { op: 'sum', field: 'asking_price' }, filter: [{ field: 'status', is: 'For sale' }] }, children: [] },
            s: { type: 'StatusBadges', props: { source: src, field: 'status' }, children: [] },
            f: { type: 'FilterBar', props: { source: src, fields: ['status', 'condition'] }, children: [] },
            k: { type: 'KanbanList', props: { title: 'By status', source: src, groupBy: 'status', cardTitle: 'item', cardFields: ['asking_price', 'who_asked'] }, children: [] },
            t: { type: 'DataTable', props: { title: 'Everything', source: src, columns: ['item', 'status', 'asking_price', 'condition', 'who_asked'], sort: { field: 'asking_price', dir: 'desc' } }, children: [] },
          } } });
        done.push('For sale board view');
      }
    }
  } finally { await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(hash).run(); }
  return done;
}
