// OSS edition stub: managed Aircall telephony is part of OSMOSIS Cloud.
import { Hono } from 'hono';
export const aircallHooks = new Hono<any>();
export const aircallConfigured = (_env: any) => false;
export async function aircallSend(_env: any, _to: string, _body: string) { return { error: 'Telephony is not configured in OSS mode.' }; }
export async function syncAircallCalls(_env: any) { return { added: 0 }; }
