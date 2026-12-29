// OSS edition stub: no cloud building billing or overages in self-hosted mode.
// Custom tool builds run on your own hardware via BUILDER_DOCKER_IMAGE (no Stripe meter).
import type { Env, User } from '../../env';
import type { Tenant } from '../tenant';
import type { BillingRow, Counts } from '../billing';
import { sitesOn } from './siteson';

export const TRIAL_BUILD_CAD = 5;
export const trialBuildCad = (_env: Env) => 0;
export const FIRST_MONTH_BUILDING = 'paid' as 'paid' | 'full';
export const FIRST_MONTH_EXTRAS = 'half' as 'half' | 'cost';
export const BUILD_TERMS = 'oss-local-builder';
export const SITE_TERMS = 'oss-local-builder-sites';
export const termsFor = (env: Env, companyId: string) => sitesOn(env, companyId) ? SITE_TERMS : BUILD_TERMS;
export const centsOf = (cadMicro: number) => Math.round(cadMicro / 1e4);
export const dollars = (cadMicro: number) => centsOf(cadMicro) / 100;
export const hasAgreed = async (_env: Env, _companyId: string) => true;
export async function agree(_env: Env, _t: Tenant, _user: User) {}

export interface Period { company_id: string; start_at: string; end_at: string; plan_cents: number; included_cents: number; paid_cents: number }
export interface MonthNote { start: number; plan: number; included: number; paid: Counts }
export const planCents = (_sub: any) => 0;
export const spanOf = (_sub: any) => ({ start: 0, end: 0 });
export const halfMonth = (_halfUntil: string | undefined, _startAt: string) => false;
export const covers = (cents: number, _half: boolean) => cents;
export const noteText = (n: MonthNote) => [n.start, n.plan, n.included, n.paid.crew, n.paid.staff, n.paid.lead].join('|');
export const noteOf = (_sub: any): MonthNote | null => null;
export async function periodSeen(_env: Env, _companyId: string, _sub: any, _partMonth: boolean, _at = Date.now(), _halfUntil = '') {}
export async function usedSince(_env: Env, _companyId: string, _from: string) { return 0; }

export interface TrialBuild { limit: number; used: number; left: number; open: boolean; first: string; firstOut: boolean; made: { id: string; name: string; live: boolean }[]; card: boolean }
export async function trialBuild(_env: Env, _t: Tenant, _row?: BillingRow | null): Promise<TrialBuild | null> { return null; }
export const trialWords = (_x: TrialBuild) => '';
export function trialAllows(_x: TrialBuild | null, _b?: { tool_id: string; why: string; cad: number | string } | null): boolean { return true; }

export async function buildingOf(env: Env, t: Tenant) {
  return {
    used: 0, included: 0, full: 0, half: false, half_extra: false, waits: '', left: 0, past: 0, over: 0,
    rate: 1, rate_day: '', starts: '', ends: '', free_until: '', half_until: '',
    pays: 'no', agreed: true, terms: termsFor(env, t.company.id), sites: sitesOn(env, t.company.id), trial: null as TrialBuild | null,
  };
}

export async function billBuilding(_env: Env, _now = new Date()): Promise<number> { return 0; }
