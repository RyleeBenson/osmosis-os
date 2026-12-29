// OSS edition: removes commercial seat tiers; all AI runs on the self-hoster's own API key or local model.
import { Hono, type Context } from 'hono';
import type { Env, User } from '../env';
import type { AiModel } from '../ai';
import type { Tenant } from './tenant';
import type { Pick, Work } from './models';

export type Seat = 'crew' | 'staff' | 'lead';
export const SEATS: Seat[] = ['crew', 'staff', 'lead'];
export const SEAT_LABEL: Record<Seat, string> = { crew: 'Starter', staff: 'Pro', lead: 'Max' };
export const BUILD_MODEL = 'sr-opus' as const;
export const TOOL_MODEL = 'sr-haiku' as const;
export const TRIAL_USED = 'AI usage limit reached.';
export const TEAMS: [string, string][] = [['dispatch', 'Scheduling'], ['sales', 'Sales'], ['hr', 'HR'], ['operations', 'Operations'], ['marketing', 'Marketing']];
export const teamLabel = (k: string) => TEAMS.find(x => x[0] === k)?.[1] ?? k;
export interface Caps { crew: number | null; staff: number | null; lead: number | null; builds: number | null }
export const DEFAULT_CAPS: Caps = { crew: null, staff: null, lead: null, builds: null };
export const CAP_MAX = 100_000;
export interface SeatSettings { on: boolean; caps?: Partial<Caps>; by?: string; at?: string }
export interface SeatInfo { seat: Seat; teams: string[]; leads: string[]; caps: Caps; month: string }
export interface Held { on: boolean; model: AiModel; settle: (usd: number) => Promise<void>; release: () => Promise<void> }

export const seatSettings = (_s: unknown): SeatSettings => ({ on: false });
export const capsOf = (s: SeatSettings): Caps => ({ ...DEFAULT_CAPS, ...(s.caps ?? {}) });
export const tierRow = (row: any) => row;
export const seatForRole = (_role: string): Seat | null => null;
export const readSeat = (_v: unknown): Seat | undefined => undefined;
export const lowerFrom = async (_env: Env, _t: Tenant, _was: any, _seat?: Seat) => '';
export async function pinSeat(_db: D1Database, _id: string, _role: string, _actor: string, _seat?: Seat, _from = '') {}
export async function seatOf(_t: Tenant, _user: User): Promise<SeatInfo | null> { return null; }
export async function seatSummary(_env: Env, _db: D1Database, _co: { id: string; timezone: string; settings: unknown }) {
  return { counts: { crew: 0, staff: 0, lead: 0 }, questions: 0, builds: 0, agent: 0, usd: 0, month: '' };
}
export const resetsOn = (m: string) => `${m} (self-hosted)`;
export async function modelFor(_c: Context<any>, _work: Work, _asked?: unknown, _info?: SeatInfo | null, _small = false): Promise<{ model: AiModel; pick: Pick | '' }> {
  return { model: BUILD_MODEL, pick: '' };
}
const free = (model: AiModel): Held => ({ on: false, model, settle: async () => {}, release: async () => {} });
export async function holdBuild(_c: Context<any>, _asked?: unknown): Promise<Held> { return free(BUILD_MODEL); }
export async function holdQuestion(_c: Context<any>, _asked?: unknown): Promise<Held> { return free('sr-sol'); }
export async function holdOwnTier(_c: Context<any>, _asked?: unknown): Promise<Held> { return free('sr-sol'); }
export const draftModel = async (_c: Context<any>): Promise<AiModel> => 'sr-haiku';

export const seats = new Hono<any>();
seats.get('/models', c => c.json({}));
seats.get('/me', c => c.json({ on: false, oss: true }));
seats.get('/', c => c.json({ on: false, oss: true }));
seats.post('/use', c => c.json({ on: false }));
seats.post('/settle', c => c.json({ ok: true }));
