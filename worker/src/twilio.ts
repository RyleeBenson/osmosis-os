// OSS edition stub: managed Twilio phone lines are part of OSMOSIS Cloud.
import { Hono } from 'hono';
export const twilioHooks = new Hono<any>();
export const twilioConfigured = (_env: any) => false;
export async function twilioSend(_env: any, _to: string, _body: string) { return { error: 'Telephony is not configured in OSS mode.' }; }
