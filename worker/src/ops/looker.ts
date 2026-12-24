// OSS edition stub: cloud screenshot browser requires ephemeral sandboxes (OSMOSIS Cloud).
import { Hono } from 'hono';
export const lookReady = (_env: any) => false;
export const looks = new Hono<any>();
looks.get('/lately', c => c.json({ lately: false }));
looks.get('/run/:run', c => c.json({ looks: [] }));
looks.all('*', c => c.json({ error: 'Cloud page screenshots require OSMOSIS Cloud.' }, 403));
