// OSS edition stub: managed phone call logs are part of OSMOSIS Cloud.
import { Hono } from 'hono';
export const maskPhone = (p: string) => p.length > 6 ? `${p.slice(0, p.length - 6)}••••${p.slice(-2)}` : '••••';
export async function callsToReturn(_env: any, _t: any, _guest = false): Promise<any[]> { return []; }
export const callRoutes = new Hono<any>();
callRoutes.get('/', c => c.json({ open: 0, calls: [], oss: true }));
callRoutes.all('*', c => c.json({ error: 'Managed phone lines are part of OSMOSIS Cloud.' }, 403));
