// OSS edition: self-hosted instances run on your own hardware with no hosted seat or storage caps.
import type { Env } from '../env';

export const FREE = { people: 0, mb: 0 };
export const freeOpen = (_env: Env) => true;
export const inPlan = (what: string) => `${what} is part of OSMOSIS Cloud (managed hosting and sandboxes).`;
export const FREE_WORDS = ['Self-hosted open source (AGPLv3)', 'No seat or file cap on your server', 'Bring your own API key or run without AI'];
export const FREE_LINE = 'Self-hosted OSMOSIS OS workspace. Add your own OpenAI or Anthropic key in Settings, Your AI key to enable AI features.';
export async function peopleIn(env: Env, company: string, but = '') {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM memberships WHERE company_id=? AND role<>'customer' AND user_id<>?").bind(company, but).first<any>();
  return Number(r?.n ?? 0);
}
export async function roomForPerson(_env: Env, _company: string, _email: string) {}
export async function roomForFile(_env: Env, _db: D1Database, _company: string, _bytes: number) {}
