// OSS edition stub: live interactive browser requires ephemeral cloud sandboxes (OSMOSIS Cloud).
import { Hono } from 'hono';
export const liveOn = (_env: any, _company: string) => false;
export async function tidyLives(_env: any) {}
export const browser = new Hono<any>();
browser.all('*', c => c.json({ error: 'The live interactive browser is part of OSMOSIS Cloud.' }, 403));
