// Kept apart from sandbox.ts so the mail and text senders can read it without importing the rest of the app.
// Requests made by a practice workspace's owner run inside sandboxScope (sandbox.ts sandboxGuard), so the mail sender
// refuses them (email.ts), even from a route the guard doesn't name. Texts are refused by company in sms.ts, which
// covers the scheduled jobs too.
import { AsyncLocalStorage } from 'node:async_hooks';

export const sandboxScope = new AsyncLocalStorage<{ sandbox: true }>();
export const inSandboxRequest = () => !!sandboxScope.getStore()?.sandbox;
export const SANDBOX_NO_SEND = 'This practice workspace doesn’t send email or texts or connect outside accounts, and it is wiped a day after it was made. Book a walkthrough to set up your real company: serviceroad.ca';
export const isSandbox = (settings: unknown) => !!settings && (settings as any).sandbox === true;
/** The setup assistant's limits in a practice workspace (a real company's setup has no spend limit: wizard.ts). Rylee 2026-12-20: raised from $1 and 40
 *  turns so a practice run can read a whole computer folder (about 5 to 30 cents a file on Opus) and still build. Starts stay capped (5 a
 *  network, 50 a day, sandbox.ts), so the most one network can spend in a day is 5 x $15. */
export const SANDBOX_USD = 10, SANDBOX_TURNS = 200;
