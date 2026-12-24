// OSS edition stub: managed phone line settings are part of OSMOSIS Cloud.
import { Hono } from 'hono';
export async function disconnectPhone(_env: any, _companyId: string) { return null; }
export const phoneRoutes = new Hono<any>();
phoneRoutes.all('*', c => c.json({ error: 'Managed phone lines are part of OSMOSIS Cloud.' }, 403));
