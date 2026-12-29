// What is said about money where things are made: nothing, until it matters (Rylee, 2026-12-28: nobody is told what one tool, change,
// website, scene or answer costs). Shared with the web side, so Ask, the hub, the Tools page and scenes say the same words.
/** The part of the month's building these words need (overage.ts buildingOf). */
export interface Used { pays: string; half: boolean; included: number; left: number; past: number; over: number; trial: { limit: number; left: number } | null }
/** Every amount is in Canadian dollars, and says so. */
export const cash = (n: number) => `$${Number(n ?? 0).toFixed(2)} CAD`;
export const has = (p: { half: boolean }) => p.half ? 'your first month includes' : 'your plan includes';
/** Empty while there is plenty. Then that the included building is nearly used and that more is billed, so nobody meets it first on a
 *  bill. 'Nearly' leaves room for one ordinary tool, or a fifth on the larger plans. */
export const buildingNotice = (p?: Used | null): string => !p || p.pays === 'no' ? ''
  : p.trial && p.pays !== 'card' ? (p.trial.left <= 0 ? 'The building in your free days is used.' : p.trial.left <= p.trial.limit / 5 ? 'The building in your free days is nearly used up. Nothing you build in your free days is billed.' : '')
  : p.pays !== 'card' ? ''
  : p.past > 0 ? `You’re past the building ${has(p)}. ${cash(p.over)} goes on your next bill so far, and what you build from here is added to it.`
  : p.left <= Math.max(p.included / 5, Math.min(10, p.included / 2)) ? `The building ${has(p)} is nearly used up. You can keep going, and what goes past it is added to your next bill.` : '';
