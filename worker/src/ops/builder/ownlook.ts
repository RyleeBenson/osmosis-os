// What a build reads of what the owner gave OSMO to design with (../ourlook.ts, where it is set). On its own because the builder's
// addresses import it, and ourlook.ts imports them.
import type { Context } from 'hono';
import type { Tenant } from '../tenant';
import { folderGiven, type Given } from './given';

export interface OurLook { photos?: string; likes?: string; feel?: string }
export const lookOf = (settings: any): OurLook => (settings?.ourLook && typeof settings.ourLook === 'object' ? settings.ourLook : {});
/** How they say it should feel, in one line. */
export const feelOf = (settings: any) => String(lookOf(settings).feel ?? '').replace(/\s+/g, ' ').trim().slice(0, 400);
/** As many as OSMO looks at well: more photos than this only make the choice harder, and each one is read by the AI. */
export const PHOTOS_MOST = 8, LIKES_MOST = 4;

/** The company's settings as they are now, not as they were when the page was asked for. */
export const fresh = async (c: Context<any>, t: Tenant) => { try { return JSON.parse((await c.env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first())?.settings || '{}'); } catch { return {}; } };
/** What a tool is made with, right now. had: what its earlier versions were given. Never stops a build. */
export async function kitFor(c: Context<any>, had: Given[] = []): Promise<{ photos: Given[]; likes: Given[] }> {
  const t = c.get('tenant') as Tenant;
  try { const l = lookOf(await fresh(c, t)); return { photos: await folderGiven(c, l.photos ?? '', 'picture', PHOTOS_MOST, had), likes: await folderGiven(c, l.likes ?? '', 'example', LIKES_MOST) }; }
  catch (e) { console.error('our look', e); return { photos: [], likes: [] }; }
}
