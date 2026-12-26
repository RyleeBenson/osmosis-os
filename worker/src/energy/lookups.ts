// The energy pack's lookups for the assistant. The hosted edition has a few for oilfield service companies (public drilling
// and road data); this edition has none. A company of any other kind never hears of them in either.
// To add your own for a trade, push them here with `energy: 'field'`: only a company of that kind is offered them.
import type { Tool } from '../ask';

/** What the company may use of the pack: its market data too, or only what helps in the field. */
export type Energy = 'all' | 'field' | '';

export const ENERGY_TOOLS: Tool[] = [];
