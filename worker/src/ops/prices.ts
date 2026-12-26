// What Ops costs. Nothing else in here, so the bill, the sign-up page and the phone line all say the same number.
import type { Seat } from './seats';

export const SEAT_PRICE: Record<Seat, number> = { crew: 29, staff: 129, lead: 399 };   // CAD a month, before GST
// No company minimum: a company pays for its seats and nothing else.
