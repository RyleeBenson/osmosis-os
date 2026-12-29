// Which companies have Passwords (passwords.ts): PASSWORDS_COMPANIES, company ids or 'all'. Left out, nobody. Signing in through OSMO's
// browser is a second switch, PASSWORDS_FILL_COMPANIES, so keeping and sharing can be on without it. On its own so the company's own
// middleware (tenant.ts) can ask without loading the rest.
import type { Env } from '../env';
const has = (list: string | undefined, company: string) => { const on = String(list ?? '').split(',').map(x => x.trim()); return on.includes('all') || on.includes(company); };
export const passwordsOn = (env: Env, company: string) => !!env.MAIL_TOKEN_KEY && has(env.PASSWORDS_COMPANIES, company);
export const fillOn = (env: Env, company: string) => passwordsOn(env, company) && has(env.PASSWORDS_FILL_COMPANIES, company);
