// OSS edition stub: bring your own OAuth app credentials in self-hosted mode.
import type { Env } from '../env';
export type SharedApp = 'youtube' | 'tiktok' | 'meta' | 'gcal' | 'cloudflare';
export interface SharedCreds { id: string; secret: string }
export const isShared = (_x: unknown): _x is SharedApp => false;
export const sharedService = (_a: SharedApp) => '';
export const sharedList = (_env: Env, _company: string): any[] => [];
export const sharedApp = (_env: Env, _app: SharedApp, _company: string): SharedCreds | null => null;
export const withShared = <T>(env: Env, company: string, v: T): T => { void env; void company; return v; };
