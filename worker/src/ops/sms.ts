// OSS edition stub: managed SMS messaging is part of OSMOSIS Cloud.
import { Hono } from 'hono';
export const smsRoutes = new Hono<any>();
smsRoutes.all('*', c => c.json({ error: 'SMS messaging is part of OSMOSIS Cloud.' }, 403));
