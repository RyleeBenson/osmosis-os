// OSS edition stub: public regional facility explorer is not included in OSMOSIS OS.
import { Hono } from 'hono';
export const explore = new Hono<any>();
export async function marketGuard(_c: any, next: () => Promise<void>) { await next(); }
