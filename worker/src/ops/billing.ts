// OSS edition stub: commercial seat billing is part of OSMOSIS Cloud.
import { Hono } from 'hono';
import type { Env, User } from '../env';

export const SEAT_PRICE = { crew: 0, staff: 0, lead: 0 };
export const OFFER = { days: 0, percent: 0 };
export const offerNow = (_env: Env) => ({ days: 0, percent: 0, through: '' });
export const mayPay = (_env: Env, _u: User) => false;
export async function billingStop(_env: Env, _t: any, _method: string, _path: string) { return null; }
export async function planBar(_env: Env, _companyId: string) { return null; }
export async function lockedCompanies(_env: Env): Promise<Set<string>> { return new Set(); }
export async function syncSeats(_env: Env, _companyId: string, _had?: any): Promise<string> { return ''; }
export async function syncAllSeats(_env: Env): Promise<number> { return 0; }
export async function stopBilling(_env: Env, _companyId: string) {}
export const billing = new Hono<any>();
billing.get('/', c => c.json({ on: false, oss: true, prices: SEAT_PRICE, offer: offerNow(c.env), can_pay: false }));
billing.all('*', c => c.json({ error: 'Managed billing is part of OSMOSIS Cloud.' }, 404));
