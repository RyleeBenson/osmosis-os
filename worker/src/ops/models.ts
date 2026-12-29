// The models people can switch between, and how far up each plan goes. Used by the server and the screens, so
// it holds no database code: seats.ts modelFor is the only place a pick turns into a model. Setup picks its own (wizard.ts).
import type { AiModel } from '../ai';
import type { Seat } from './seats';

export type Pick = 'luna' | 'sol' | 'astra';
export type Work = 'ask' | 'build' | 'film';
/** Smallest first: a plan covers everything up to its own. */
export const PICKS: Pick[] = ['luna', 'sol', 'astra'];
export const WORKS: Work[] = ['ask', 'build', 'film'];
export const PICK_NAME: Record<Pick, string> = { luna: 'Luna', sol: 'Sol', astra: 'Astra' };
export const WORK_NAME: Record<Work, string> = { ask: 'Asking', build: 'Building', film: 'Making films' };
/** The plan a model comes with. */
export const PICK_PLAN: Record<Pick, string> = { luna: 'Starter', sol: 'Pro', astra: 'Max' };
/** What someone picked by name is what answers first; its backup (ai.ts BACKUP) still finishes when it is full. */
export const PICK_MODEL: Record<Pick, AiModel> = { luna: 'sr-luna', sol: 'sr-sol', astra: 'sr-astra' };
const TOP: Record<Seat, Pick> = { crew: 'luna', staff: 'sol', lead: 'astra' };
const SIZE: Record<AiModel, Pick> = { 'sr-haiku': 'luna', 'sr-luna': 'luna', 'sr-sonnet': 'sol', 'sr-sol': 'sol', 'sr-opus': 'astra', 'sr-astra': 'astra' };
export const pickOf = (m: AiModel): Pick => SIZE[m];

/**
 * The one setting for building. 'best': tools and films start on Astra on every plan, and anyone can pick a smaller one. 'plan': building stops at the person's own plan, like asking does. BUILD_TOP=plan
 * switches it without a release.
 */
export const buildTop = (env: { BUILD_TOP?: string }): 'best' | 'plan' => env.BUILD_TOP === 'plan' ? 'plan' : 'best';
/** The best model plans a tool and checks it, the middle one builds it, on every plan (builder/crew.ts). BUILD_CREW=off, or a
 *  BUILDER_MODEL of our own choosing, puts one model back on the whole job without a release. Films keep the best one throughout. */
export const crewOn = (env: { BUILD_TOP?: string; BUILD_CREW?: string; BUILDER_MODEL?: string }) => env.BUILD_CREW !== 'off' && !env.BUILDER_MODEL && buildTop(env) === 'best';
/** The biggest model this plan covers for this kind of work. */
export const topFor = (env: { BUILD_TOP?: string }, work: Work, seat: Seat): Pick => work !== 'ask' && buildTop(env) === 'best' ? 'astra' : TOP[seat];
export const covers = (top: Pick, p: Pick) => PICKS.indexOf(p) <= PICKS.indexOf(top);
export const isPick = (v: unknown): v is Pick => PICKS.includes(v as Pick);
export const isWork = (v: unknown): v is Work => WORKS.includes(v as Work);

/** What a person's picker shows for one kind of work: every model up to top, and the one it starts on. */
export interface Choice { top: Pick; usual: Pick; start: Pick }
/** own: the company's own AI key answers (company-ai.ts), so these are its maker's names, and no plan holds anything back. */
export type Choices = Partial<Record<Work, Choice>> & { own?: Record<Pick, string>; /** Calculators, views, pages and lists: building too, made whole by one model (seats.ts modelFor). */ small?: Choice };
