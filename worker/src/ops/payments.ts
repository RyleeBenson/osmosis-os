// OSS edition stub: managed Stripe Connect payments are part of OSMOSIS Cloud.
import { Hono } from 'hono';

export const realEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !/\.invalid$|\.example$|@example\.com$/i.test(e);
export const payments = new Hono<any>();
payments.get('/', c => c.json({ on: false, oss: true, connected: false }));
payments.all('*', c => c.json({ error: 'Managed payment processing is part of OSMOSIS Cloud.' }, 404));
export const payLink = new Hono<any>();
payLink.all('*', c => c.text('Online payments are not enabled in this self-hosted instance.', 404));
export const stripeHooks = new Hono<any>();
stripeHooks.all('*', c => c.json({ error: 'Stripe webhooks are disabled in OSS mode.' }, 404));
