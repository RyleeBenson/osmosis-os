// How building works and what it costs: what an owner agrees to, shown on a plan and wherever else building can start.
import { buildingNotice, cash, has } from '../../worker/src/ops/builder/notice';
export { buildingNotice, cash };
export const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { month: 'long', day: 'numeric' });
export const cadShort = (n: number) => `$${n % 1 ? n.toFixed(2) : n}`;
export interface Trial { limit: number; used: number; left: number; open: boolean; first: string; firstOut: boolean; made: { id: string; name: string; live: boolean }[]; card: boolean }
export interface Pay { used: number; included: number; full: number; half: boolean; half_extra: boolean; waits: string; left: number; past: number; over: number; rate: number; rate_day: string; starts: string; ends: string; free_until: string; half_until: string; pays: 'card' | 'free' | 'trial' | 'no'; agreed: boolean; terms: string; /** This company can have a website built. */ sites: boolean; trial: Trial | null }
/** This month's building in one line: what is used and what is left. Worked out on the server. Only Plan and billing says it: nobody is
 *  told what one tool, change, website, scene or answer costs (Rylee, 2026-12-28; tests/no-prices.test.mjs). */
export const buildingSays = (p: Pay) => p.pays === 'no' ? (p.used > 0 ? `${cash(p.used)} of building this month. This workspace isn’t billed for it.` : '')
  : p.trial && p.pays !== 'card' ? (p.trial.used >= p.trial.limit ? `The ${cadShort(p.trial.limit)} CAD of custom building in your free days is used.` : `${cash(p.trial.used)} of the ${cadShort(p.trial.limit)} CAD of custom building in your free days is used.`)
  : p.past > 0 ? `${cash(p.used)} of building since ${dayOf(p.starts)}. ${p.over < p.past ? `${cash(p.past)} is past the ${cadShort(p.included)} ${has(p)}. Your first month is half price, so ${cash(p.over)} goes on your next bill.` : `${cash(p.over)} is past the ${cadShort(p.included)} ${has(p)} and goes on your next bill.`}`
  : `${cadShort(p.used)} used of the ${cadShort(p.included)} CAD ${has(p)}. ${cadShort(p.left)} left until ${dayOf(p.ends)}.`;
/** What the owner agrees to, once, before the first build. Change what is agreed, change BUILD_TERMS and SITE_TERMS in worker/src/ops/builder/overage.ts.
 *  On 2026-12-28 the examples of what one tool used came out. What is included, billed and shown stayed the same, so nobody is asked again. */
export function Terms({ p }: { p: Pay }) {
  return <section className="bd-terms" aria-label="How building works and what it costs"><h3>How building works and what it costs</h3><ul>
    {p.pays === 'no' ? <li><b>This workspace isn’t billed for building.</b></li> : <>
      {p.trial && p.pays !== 'card' && <li><b>Your free days come with {cadShort(p.trial.limit)} CAD of custom building, and your first tool always gets finished.</b> Setting up your company and everything ready-made don’t use it. Nothing you build in your free days is billed.</li>}
      <li><b>Your plan includes {cadShort(p.full)} CAD of building a month, the same as it costs.</b>{p.half && p.included !== p.full && ` Your first month is half price, so it includes ${cadShort(p.included)} CAD, the same as you pay.`} Your whole team shares it. It starts again when your plan renews, and what you don’t use doesn’t carry over. A website or a video uses more of it than a tool.</li>
      <li><b>Past that, you can keep building.</b> The extra goes on your next bill at what it costs us to run{p.half_extra && ', and at half that in your first month'}. That cost is in US dollars, turned into Canadian at the Bank of Canada’s published rate, {p.rate} on {dayOf(`${p.rate_day}T12:00:00`)}. There is no cap, so the amount is always shown on this page and in Plan and billing.</li>
      <li><b>If you move to a smaller plan part way through a month,</b> it starts with your next bill. You keep this month’s plan and its building until then, and nothing is refunded for this month.</li></>}
    <li>The AI is told what you ask for, what your company does, and the names of your lists and their fields. It builds and tests with made-up records, never with your customers, people or rates.{p.sites && ' A website is different: the AI reads the records and photos you pick to put on it.'}</li>
    <li><b>Apps are experimental.</b> They’re written by AI, use code libraries made by other people, and can use outside services you connect. Those libraries and services aren’t part of Service Road, and we don’t control them. An app can stop working when one of them changes.</li>
    <li>If an app uses a service you linked, the AI looks at what comes back from it while it plans. What the service charges goes to your own account there.</li>
    <li>In a finished tool, looking something up on the web or reading a photo uses the AI, and counts as building.</li>
    <li>The AI can get things wrong. Try the tool before you publish it, and check its numbers before you rely on them.</li>
  </ul><p className="tiny mute">You agree for your company. <a href="https://serviceroad.ca/terms" target="_blank" rel="noreferrer">Terms</a> and <a href="https://serviceroad.ca/privacy" target="_blank" rel="noreferrer">privacy</a></p></section>;
}
