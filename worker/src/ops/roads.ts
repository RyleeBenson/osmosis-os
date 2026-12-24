// OSS edition stub: regional Alberta 511 / DLS grid integration is not included in OSMOSIS OS.
import { Hono } from 'hono';
export function parseLsd(_raw: string): any { return null; }
export const fmtLsd = (_l: any) => '';
export async function lsdLocation(_l: any): Promise<any> { return null; }
export const roads = new Hono<any>();
roads.all('*', c => c.json({ error: 'Regional road reports are not included in OSMOSIS OS.' }, 404));
