// OSS edition stub: cloud custom tool & film builder requires ephemeral Azure sandboxes (OSMOSIS Cloud).
import { Hono } from 'hono';
export const builder = new Hono<any>();
builder.get('/tools', c => c.json({ on: false, oss: true, tools: [], builds: [] }));
builder.all('*', c => c.json({ error: 'Building custom tools and films in cloud sandboxes is part of OSMOSIS Cloud.' }, 403));
export const builderOn = (_env: any, _t: any) => false;
export function useApp(_app: any) {}
