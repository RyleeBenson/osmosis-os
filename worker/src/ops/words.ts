// The words the AI and the screens use with a company. OSMOSIS is for any kind of business, built by talking to it, so
// nothing here or in a prompt may assume a trade. Say what a company does call its things (ownWords); never list words it
// must not use, because a banned word in a prompt is a word the model has just read (tests/what-the-ai-is-told.test.mjs).
// Pure data and pure functions: the server's prompts and the web app both read this file, so they can't disagree.

/** Kinds of work a company can say it does. The key picks starter unit types (sample.ts TYPES_BY_INDUSTRY); the owner's
 *  own profile words still describe the company to the AI. */
export const INDUSTRIES: [string, string][] = [
  ['media', 'Media and content: video, podcasts, social'], ['agency', 'Agency or professional services'], ['shop', 'Online store or retail'],
  ['hvac', 'Heating, cooling and ventilation'], ['trades', 'Plumbing, electrical and other trades'], ['construction', 'Construction and excavation'], ['landscaping', 'Landscaping and snow'],
  ['service', 'Service, repair and calibration'], ['trucking', 'Trucking and hauling'], ['rentals', 'Equipment rentals'], ['oilfield', 'Oilfield service'], ['general', 'Something else'],
];
type Kind = { industry?: string } | undefined;
/** What the company picked. Not picked means not known: no kind of work is ever assumed. */
export const kindOf = (s: Kind) => s?.industry || '';
export const isOilfield = (s: Kind) => kindOf(s) === 'oilfield';
/** Work done at a desk: no vehicles, yards or crews unless the company says otherwise. */
export const deskWork = (s: Kind) => ['media', 'agency', 'shop'].includes(kindOf(s));
/** Work people drive to, whether or not a vehicle is entered yet. */
export const roadWork = (s: Kind) => ['oilfield', 'hvac', 'trades', 'construction', 'landscaping', 'service', 'trucking'].includes(kindOf(s));

/** Things companies of each kind have built for themselves out of a conversation: examples for the AI, never facts. */
const MAKES: Record<string, string> = {
  media: 'a video and thumbnail tracker (views, click-through rate, which thumbnail won), a content calendar with who is on what, a sponsor deal board',
  agency: 'a project margin calculator, a retainer hours tracker, a client page where they approve work',
  shop: 'a product margin calculator with fees and shipping, a reorder board, a returns tracker',
  hvac: 'a furnace and AC maintenance plan tracker, a three-option replacement quote, a callback and warranty log',
  trades: 'a job margin calculator, a callback and warranty tracker, a three-option estimator',
  construction: 'a bid comparison, a change order log, a margin calculator for each job',
  landscaping: 'a season contract tracker, a per-visit margin calculator, a site photo log',
  trucking: 'a margin per load calculator, a detention time tracker, a page where carriers bid on loads',
  service: 'a calibration due-date tracker by customer, a repair turnaround board, a margin calculator for a service visit',
  rentals: 'a board of what is out and due back, a rate calculator, a damage log',
  oilfield: 'a standby tracker, a supplier comparison, a calculator for loads to empty a tank',
  general: 'a profit and margin calculator, a board of everything that is late, a log the whole team fills in',
};
export const makesFor = (s: Kind) => MAKES[kindOf(s)] ?? MAKES.general;

/** How everything the AI writes for a company should read. */
export const PLAIN = 'Write in plain everyday words, the way someone at this company would say it: short sentences, no emoji, no software words, no hype.';
/** What this company calls its things. Goes wherever an answer needs names for them. */
export function ownWords(s: Kind) {
  const own = 'Talk about the business they really run, in the words their own records use.', v = vocab(s);
  if (!roadWork(s)) return own;
  return `${own} This company calls its vehicles ${v.vehicles}, the record of finished work a ${v.workOrder}, qualifications ${v.certs}, the place it works from its ${v.yard} and the check before work a ${v.safetyCheck}.`;
}
/** A stored key as plain English, for facts handed to the AI: the tables were named years before the product was. */
const FACT: Record<string, string> = { trucks: 'vehicles', cvip: 'inspections_due', cvip_expiry: 'inspection_due', notTicketed: 'finished_not_written_up', fieldcap30: 'imported_revenue_30_days', fieldcapTickets: 'imported_work_orders', flhaRate30: 'safety_check_rate_30_days', missingFlha: 'working_with_no_safety_check', withCrew: 'with_staff', yard: 'location', yard_id: 'location_id', unit_kind: 'kind', afe: 'cost_reference' };
export const kindWord = (k: unknown) => k === 'truck' ? 'vehicle' : k;
/** Facts for the AI in plain words. What a company doesn't have is left out instead of handed over as an empty shell:
 *  a studio with no vehicles was told about its 0 trucks, 0 busy, 0 idle on every brief. */
export function plainFacts(v: any): any {
  if (Array.isArray(v)) return v.map(plainFacts);
  if (!v || typeof v !== 'object') return v;
  const none = v.trucks && typeof v.trucks === 'object' && v.trucks.total === 0;
  return Object.fromEntries(Object.entries(v).filter(([k, x]) => !(none && (k === 'trucks' || k === 'utilization')) && !(['lsd', 'afe'].includes(k) && !x) && !(k.startsWith('fieldcap') && !x))
    .map(([k, x]) => [FACT[k] ?? k, k === 'unit_kind' ? kindWord(x) : plainFacts(x)]));
}

/** First questions shown in Ask, for an owner of a company of this kind. */
export const STARTERS: Record<string, string[]> = {
  media: ['Build a video tracker with views, click-through rate and which thumbnail won', 'Make a content calendar the whole team can edit', 'Make a profit calculator for a video or a sponsor deal', 'Connect the tools we already use', 'What needs a decision from me today?'],
  agency: ['Make a margin calculator for our projects', 'Build a tracker for retainer hours, by client', 'Make a page where a client approves work', 'Connect the tools we already use', "Who hasn't paid us?"],
  shop: ['Make a margin calculator with fees and shipping', 'Build a board of what to reorder', 'Build a returns tracker', 'Connect the tools we already use', 'What needs a decision from me today?'],
  general: ['What needs a decision from me today?', 'Make a profit and margin calculator', 'Build a tracker for something we keep in a spreadsheet', 'Connect the tools we already use', "Who hasn't paid us?"],
};

/** The words screens and the brief use for a company's things, by its kind of work. Plain business words unless the
 *  company picked oilfield service, which has its own (`oil`). */
export interface Vocab {
  oil: boolean; vehicle: string; vehicles: string; workOrder: string; workOrders: string; cert: string; certs: string;
  yard: string; yards: string; inspection: string; licence: string; safetyCheck: string; safetyChecks: string; checkIns: string; helper: string;
}
export function vocab(s: Kind): Vocab {
  const k = kindOf(s);
  if (k === 'oilfield') return { oil: true, vehicle: 'truck', vehicles: 'trucks', workOrder: 'field ticket', workOrders: 'field tickets', cert: 'ticket', certs: 'tickets', yard: 'yard', yards: 'yards', inspection: 'CVIP', licence: 'Licence class', safetyCheck: 'hazard assessment', safetyChecks: 'hazard assessments', checkIns: 'journey check-ins', helper: 'swamper' };
  const big = ['trucking', 'construction', 'landscaping'].includes(k);
  const vehicle = ['hvac', 'trades', 'service'].includes(k) ? 'van' : big ? 'truck' : 'vehicle';
  const yard = big ? 'yard' : deskWork(s) ? 'office' : 'shop';
  return { oil: false, vehicle, vehicles: vehicle + 's', workOrder: 'work order', workOrders: 'work orders', cert: 'certificate', certs: 'certificates', yard, yards: yard + 's', inspection: 'inspection', licence: "Driver's licence class", safetyCheck: 'safety check', safetyChecks: 'safety checks', checkIns: 'check-ins', helper: 'helper' };
}
export const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
/** A line the app says about itself, in this company's words. Every line is written plainly ("work order", "vehicle",
 *  "safety check"); a company that picked oilfield service reads its own trade's names for them. Titles saved before
 *  December 2026 said "Field ticket" for everyone, so those are put right on the way out. */
export function relabel(v: Vocab, label: string) {
  if (!v.oil) return label.replace(/\bField ticket(s?)\b/g, 'Work order$1').replace(/\bfield ticket(s?)\b/g, 'work order$1');
  return OIL_NAMES.reduce((s, [plain, own]) => s.replace(plain, own), label);
}
const OIL_NAMES: [RegExp, string][] = [
  [/\bMaster work order(s?)\b/g, 'Master ticket$1'], [/\bWork order(s?)\b/g, 'Field ticket$1'], [/\bwork order(s?)\b/g, 'field ticket$1'], [/\bDay sheets\b/g, 'Crew sheets'],
  [/\bSafety checks\b/g, 'Hazard assessments'], [/\bsafety checks\b/g, 'hazard assessments'], [/\btrips and check-ins\b/g, 'journeys and check-ins'], [/\bCertificates\b/g, 'Tickets'], [/\bcertificates\b/g, 'tickets'],
  [/\bVehicles\b/g, 'Trucks'], [/\bvehicles\b/g, 'trucks'], [/\bvehicle\b/g, 'truck'], [/\bAssigned\b/g, 'Dispatched'],
];
/** The same line for a company nobody drives for: no vehicles, licences, fuel or directions. */
export const indoors = (s: string) => s.replace(/, licences(?=,)/g, '').replace(/, licences and inspections/g, ' and inspections').replace(/\bVehicles and machines\b/g, 'Equipment and machines').replace(/\bVehicles and equipment\b/g, 'Equipment')
  .replace(/, locations and vehicles\b/g, ' and locations').replace(/, places and vehicles\b/g, ' and places').replace(/\bjobs and vehicles\b/g, 'jobs').replace(/\bvehicle and job\b/g, 'job').replace(/\bFleet and staff lists\b/g, 'Staff lists').replace(/\bEmail, fuel cards, /g, 'Email, ')
  .replace(/\bFuel and card charges\b/g, 'Card charges').replace(/\bJobs, shop days, /g, 'Jobs, ').replace(/, staff and directions\b/g, ' and staff').replace(/, trips and check-ins/g, '').replace(/ and its vehicles\b/g, '');
/** A screen's line on this company's own page. */
export const lineFor = (s: Kind, line: string) => { const x = relabel(vocab(s), line); return roadWork(s) ? x : indoors(x); };
