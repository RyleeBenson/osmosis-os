// OSS edition stub: managed SMS delivery is part of OSMOSIS Cloud.
import { Hono } from 'hono';
export const smsHooks = new Hono<any>();
export { e164 } from './country';
import { countryOf, e164 } from './country';
/** A number the way it is dialled from anywhere, read the way people write it where the company is. */
export const phoneIn = (t: { company: { timezone: string } }, raw: unknown) => e164(raw, countryOf(t.company.timezone));
export const zoneFor = async (env: any, companyId: string) => String((await env.DB.prepare('SELECT timezone FROM companies WHERE id=?').bind(companyId).first())?.timezone ?? '');
export const smsConfigured = (_env: any) => false;
export async function sendSms(_env: any, _m: any): Promise<{ status: string; error?: string }> {
  return { status: 'logged', error: 'SMS is not configured in OSMOSIS OS.' };
}
export function onSmsReply(_kind: string, _h: (env: any, r: any) => any) {}
export async function notifyDispatch(_env: any, _companyId: string, _title: string, _body: string, _url: string) {}
