// The words the AI uses with a company (Rylee, 2026-12-17: Ops is for any kind of business, built by talking to it;
// oilfield terms only for oilfield companies). Pure data and pure functions: the server's prompts and the web app's
// example questions both read this file, so they can't disagree.

/** Kinds of work a company can say it does. The key picks starter unit types (sample.ts TYPES_BY_INDUSTRY); the owner's
 *  own profile words still describe the company to the AI. */
export const INDUSTRIES: [string, string][] = [
  ['media', 'Media and content: video, podcasts, social'], ['agency', 'Agency or professional services'], ['shop', 'Online store or retail'],
  ['hvac', 'Heating, cooling and ventilation'], ['trades', 'Plumbing, electrical and other trades'], ['construction', 'Construction and excavation'], ['landscaping', 'Landscaping and snow'],
  ['service', 'Service, repair and calibration'], ['trucking', 'Trucking and hauling'], ['rentals', 'Equipment rentals'], ['oilfield', 'Oilfield service'], ['general', 'Something else'],
];
type Kind = { industry?: string; presentation?: boolean } | undefined;
/** The public demo company is an oilfield company whose setting was never filled in. */
export const kindOf = (s: Kind) => s?.industry || (s?.presentation ? 'oilfield' : '');
export const isOilfield = (s: Kind) => kindOf(s) === 'oilfield';
/** Work done at a desk: no vehicles, yards or crews unless the company says otherwise. */
export const deskWork = (s: Kind) => ['media', 'agency', 'shop'].includes(kindOf(s));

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
  oilfield: 'a standby tracker, a hauler comparison, a calculator for loads to empty a tank',
  general: 'a profit and margin calculator, a board of everything that is late, a log the whole team fills in',
};
export const makesFor = (s: Kind) => MAKES[kindOf(s)] ?? MAKES.general;

/** How everything the AI writes for a company should read. */
export const PLAIN = 'Write in plain everyday words, the way someone at this company would say it: short sentences, no emoji, no software words, no hype.';
/** What it must not assume. Goes wherever an answer could drift into another trade's words. */
export const NO_TRADE = 'Talk about the business they really run. Trucks, crews, yards, job sites, field tickets and safety tickets come up only when this company has them. Say people, team or staff, not crew, unless this company runs crews.';

/** First questions shown in Ask, for an owner of a company of this kind. */
export const STARTERS: Record<string, string[]> = {
  media: ['Build a video tracker with views, click-through rate and which thumbnail won', 'Make a content calendar the whole team can edit', 'Make a profit calculator for a video or a sponsor deal', 'Connect the tools we already use', 'What needs a decision from me today?'],
  agency: ['Make a margin calculator for our projects', 'Build a tracker for retainer hours, by client', 'Make a page where a client approves work', 'Connect the tools we already use', "Who hasn't paid us?"],
  shop: ['Make a margin calculator with fees and shipping', 'Build a board of what to reorder', 'Build a returns tracker', 'Connect the tools we already use', 'What needs a decision from me today?'],
  general: ['What needs a decision from me today?', 'Make a profit and margin calculator', 'Build a tracker for something we keep in a spreadsheet', 'Connect the tools we already use', "Who hasn't paid us?"],
};

/** The words screens and the brief use for a company's things, by its kind of work (studio, 2026-12-19: a heating company
 *  saw trucks, field tickets, hazard assessments, swampers and CVIP). Oilfield companies, and older companies that never
 *  picked a kind, keep the words Ops always used (`oil`). Pure, so the server and the web app say the same thing. */
export interface Vocab {
  oil: boolean; vehicle: string; vehicles: string; workOrder: string; workOrders: string; cert: string; certs: string;
  yard: string; yards: string; inspection: string; licence: string; safetyCheck: string; safetyChecks: string; checkIns: string; helper: string;
}
export function vocab(s: Kind): Vocab {
  const k = kindOf(s);
  // Oilfield words only for a company that picked oilfield; not said means plain business words (product call, 2026-12-19).
  if (k === 'oilfield') return { oil: true, vehicle: 'truck', vehicles: 'trucks', workOrder: 'field ticket', workOrders: 'field tickets', cert: 'ticket', certs: 'tickets', yard: 'yard', yards: 'yards', inspection: 'CVIP', licence: 'Licence class', safetyCheck: 'hazard assessment', safetyChecks: 'hazard assessments', checkIns: 'journey check-ins', helper: 'swamper' };
  const big = ['trucking', 'construction', 'landscaping'].includes(k);
  const vehicle = ['hvac', 'trades', 'service'].includes(k) ? 'van' : big ? 'truck' : 'vehicle';
  const yard = big ? 'yard' : deskWork(s) ? 'office' : 'shop';
  return { oil: false, vehicle, vehicles: vehicle + 's', workOrder: 'work order', workOrders: 'work orders', cert: 'certificate', certs: 'certificates', yard, yards: yard + 's', inspection: 'inspection', licence: "Driver's licence class", safetyCheck: 'safety check', safetyChecks: 'safety checks', checkIns: 'check-ins', helper: 'helper' };
}
export const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
/** A screen or menu name in this company's words: "Field tickets" is "Work orders" outside the oilfield. */
export function relabel(v: Vocab, label: string) {
  if (v.oil) return label;
  return label.replace(/\bField tickets\b/g, cap(v.workOrders)).replace(/\bField ticket\b/g, cap(v.workOrder)).replace(/\bfield tickets\b/g, v.workOrders)
    .replace(/\bCrew sheets\b/g, 'Day sheets').replace(/\byards and vehicles\b/, `${v.yards} and ${v.vehicles}`).replace(/\b(\d+) ticket(s?)\b/g, (_, n, pl) => `${n} ${v.workOrder}${pl}`).replace(/\bField and yard\b/g, v.yard === 'yard' ? 'Field and yard' : v.yard === 'office' ? 'Work' : 'Field and shop')
    .replace(/\bTickets, licences and inspections/, 'Certificates, licences and inspections').replace(/\bfix tickets from the field\b/, `fix ${v.workOrders} from the field`).replace(/\bApproved tickets into invoices\b/, `Approved ${v.workOrders} into invoices`).replace(/\bhazard assessments, incidents, journeys\b/, 'safety checks, incidents, check-ins');
}
