// OSS edition stub: managed SMS delivery is part of OSMOSIS Cloud.
import { Hono } from 'hono';
export const smsHooks = new Hono<any>();
export function e164(raw: string): string {
  const d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith('1')) return `+${d}`;
  return d.length >= 10 && d.length <= 15 ? `+${d}` : '';
}
export const smsConfigured = (_env: any) => false;
export async function sendSms(_env: any, _m: any): Promise<{ status: string; error?: string }> {
  return { status: 'logged', error: 'SMS is not configured in OSMOSIS OS.' };
}
export function onSmsReply(_kind: string, _h: (env: any, r: any) => any) {}
export async function notifyDispatch(_env: any, _companyId: string, _title: string, _body: string, _url: string) {}
