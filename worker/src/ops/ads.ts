// OSS edition stub: ad drafting studio is part of OSMOSIS Cloud.
import { Hono } from 'hono';
export const ads = new Hono<any>();
ads.all('*', c => c.json({ error: 'Ad Studio is part of OSMOSIS Cloud.' }, 404));
