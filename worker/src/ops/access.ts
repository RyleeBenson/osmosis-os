// The three levels an owner picks for a connection (Rylee, 2026-12-20). On its own: a linked tool (outside.ts) and people's own AI
// (own-ai.ts) both need them while loading, and each ends up importing the other.
import { AGENT } from '../brand.ts';

/** look: lookups only. change: lookups, and adding and changing after Confirm; nothing deleted, no money moved. full: everything the
 *  service offers, deleting and money included, every change after Confirm. '' is a tool linked before levels (as it was then);
 *  'pick' is one linked since, waiting for the owner to choose. Safety is the Confirm gate and the roles below, not a smaller level. */
export type Access = 'look' | 'change' | 'full';
export const ACCESS: Record<Access, { label: string; says: string }> = {
  look: { label: 'Look only', says: `${AGENT} and your apps can look things up. Nothing is added, changed or deleted.` },
  change: { label: 'Look and change', says: `${AGENT} can also add and change things, each one after a person reads it and presses Confirm. Nothing is deleted and no money moves.` },
  full: { label: 'Full access', says: 'Everything the service and your sign-in allow, deleting and money included. Every change still waits for a person to press Confirm.' },
};
export const isAccess = (x: unknown): x is Access => x === 'look' || x === 'change' || x === 'full';
