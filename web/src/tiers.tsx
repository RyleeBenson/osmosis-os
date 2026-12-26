// A person's AI tier: what they cost a month and which AI answers their everyday questions. It is picked apart from their role,
// and never decides what they may do. Server: worker/src/ops/seats.ts (tiers), billing.ts POST /preview (the cost shown here).
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { inCad } from './ops';

export const TIERS: [string, string, string][] = [
  ['crew', 'Starter', 'Quick, light AI for everyday questions'],
  ['staff', 'Pro', 'Stronger AI for longer office questions'],
  ['lead', 'Max', 'Our strongest AI for everyday questions'],
];
export const TIER_NOTE = 'Any role can be on any tier, and you can move people up or down whenever you like. Setup and building always use our strongest AI.';
export const tierName = (s: string) => TIERS.find(([k]) => k === s)?.[1] ?? s;
/** What a new person starts on until someone picks: only a suggestion, the same one as ROLE_SEAT on the server. */
export const SUGGESTED: Record<string, string> = { field: 'crew', supervisor: 'crew', dispatcher: 'staff', office: 'staff', sales: 'staff', manager: 'lead', owner: 'lead' };

export type Change = { id?: string; role?: string; seat?: string };
type Bill = { total: number; seats: { n: number }[] };
type Cost = { billed: boolean; now: Bill; next: Bill; diff: number; half_until: string; next_bill: string; part: number | null; when: string };
const money = (n: number) => `$${Math.abs(n).toLocaleString('en-CA', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const day = (s: string) => s ? new Date(s).toLocaleDateString('en-CA', { month: 'long', day: 'numeric' }) : '';

/** The bill after some changes, asked for again whenever they change. An answer to an older question is dropped. */
export function useCost(changes: Change[]) {
  const key = JSON.stringify(changes), [d, setD] = useState<{ key: string; cost: Cost | null; err: string }>({ key: '', cost: null, err: '' }), last = useRef('');
  useEffect(() => {
    last.current = key; if (key === '[]') return;
    const t = setTimeout(() => api('/api/ops/billing/preview', { method: 'POST', json: { changes: JSON.parse(key) } })
      .then(cost => { if (last.current === key) setD({ key, cost, err: '' }); }).catch((e: any) => { if (last.current === key) setD({ key, cost: null, err: e.message }); }), 150);
    return () => clearTimeout(t);
  }, [key]);
  return d.key === key ? d : { key, cost: null, err: '' };
}

/** The monthly cost in words. joins: people who are only invited, so it starts when they join. */
export function CostWords({ cost, err, joins }: { cost: Cost | null; err?: string; joins?: boolean }) {
  if (err) return <span className="err" style={{ margin: 0 }}>{err}</span>;
  if (!cost) return <span className="mute">Working out the monthly cost…</span>;
  if (!cost.billed) return <span>Service Road doesn’t bill this workspace here, so no bill changes.</span>;
  if (!cost.diff && !cost.part) return <span>Your bill stays at <b>{money(cost.next.total)} a month</b>{inCad()}.</span>;
  const half = cost.half_until ? ' at your half-price rate' : '', on = cost.next_bill ? `, ${day(cost.next_bill)}` : '';
  const people = (b: Bill) => b.seats.reduce((n, s) => n + s.n, 0), left = people(cost.next) < people(cost.now);
  const when = joins ? ' Each person is billed from the day they join.'
    : cost.when === 'no_card' ? ' Nothing is charged until a card is added.'
    : cost.when === 'free_days' ? ` You’re in your free days, so nothing is charged today. Your first bill${on} uses the new amount${cost.half_until ? ', at half price' : ''}.`
    : cost.when === 'next_bill' ? ` It starts with your next full bill${on}.`
    : cost.when === 'waits' ? ` The lower price starts with your next bill${on}. This month is already paid for, so nothing is refunded for it, and you keep its building until then.${left ? ' Someone new can take the place until then at no extra cost.' : ''}`
    : cost.when === 'part_month' && cost.part === 0 ? ' Nothing more is charged for this month, because you’ve already paid for it.'
    : cost.when === 'part_month' && cost.part ? ` About ${money(cost.part)} is added to your next bill${on}, for the rest of this month${half}.` : cost.when === 'unknown' ? ' Stripe did not answer just now, so the part for this month isn’t shown.' : '';
  return <span>{cost.diff ? <>Your bill goes from {money(cost.now.total)} to</> : 'Your bill stays at'} <b>{money(cost.next.total)} a month</b>{inCad()}.{when}</span>;
}

/** Tell the other cards on the page that the team, and so the bill, changed. */
export const teamChanged = () => window.dispatchEvent(new Event('sr:team'));
export function useTeamChanged(f: () => void) { const r = useRef(f); r.current = f; useEffect(() => { const h = () => r.current(); window.addEventListener('sr:team', h); return () => window.removeEventListener('sr:team', h); }, []); }
