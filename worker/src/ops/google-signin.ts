// A Google sign-in that Google no longer takes. Google gives the same refusal for someone removing OSMOSIS in their Google account, a changed
// password and a sign-in that ran out, so each one counts as removed: its owners are warned, and after 7 days it is disconnected with its copies
// (google-stops.ts does that part). Only Google's own refusal starts the days, never a timeout, an outage or a setting missing on our side.
import { ZONE_DEFAULT } from '../zones';
import type { Env } from '../env';
import { PRODUCT } from '../brand.ts';
import { addDays } from './rules';
import { localToday } from './sample';

export const STOP_DAYS = 7;
export type Kind = 'mail' | 'link';
export interface Stop { ref: string; company_id: string; kind: Kind; name: string; checked_at: string; stopped_at: string; by_date: string; warned_first: string; warned_last: string; ended_at: string }

export const dayWords = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-CA', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });
/** What the screen and the email say while there is still time. */
export const stopSays = (s: Pick<Stop, 'kind' | 'name' | 'by_date'>) => s.kind === 'mail'
  ? `Google stopped the sign-in for ${s.name}. That happens when someone removes ${PRODUCT} in their Google account, and also after a password change. Sign in again by ${dayWords(s.by_date)} to keep everything. If nobody does, ${PRODUCT} disconnects this mailbox and deletes the emails it copied from it and what it wrote from them. Jobs, customers and notes your team saved stay. This can’t be undone.`
  : `Google stopped the sign-in for ${s.name}. That happens when someone removes ${PRODUCT} in their Google account, and also when a sign-in runs out. Sign in again by ${dayWords(s.by_date)} to keep the link. If nobody does, ${PRODUCT} unlinks it and deletes the copies it kept from it. Records and files your team saved stay. This can’t be undone.`;
export const stopSubject = (s: Pick<Stop, 'kind' | 'name' | 'by_date'>) => s.kind === 'mail'
  ? `Sign in to Gmail again by ${dayWords(s.by_date)}, or its emails are deleted from ${PRODUCT}`
  : `Sign in to ${s.name === 'Google Drive and Calendar' ? 'Google Drive' : s.name} again by ${dayWords(s.by_date)}, or it will be unlinked`;
const endedSays = (s: Stop, tz: string) => `${s.kind === 'mail' ? 'Disconnected' : 'Unlinked'} on ${dayWords(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(s.ended_at)))}, because nobody signed in again. The copies ${PRODUCT} kept were deleted.`;

const failed = (what: string, ref: string) => (e: any) => { console.error(JSON.stringify({ level: 'ERROR', message: `google sign-in: ${what}`, ref, error: String(e?.message ?? e).slice(0, 200) })); return null; };
/** Google refused it. The first refusal starts the days; the next ones change nothing. */
export async function signinStopped(env: Env, s: Pick<Stop, 'ref' | 'company_id' | 'kind' | 'name'>) {
  const co = await env.DB.prepare('SELECT timezone FROM companies WHERE id=?').bind(s.company_id).first<{ timezone: string }>(), at = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO google_signins (ref,company_id,kind,name,checked_at,stopped_at,by_date) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT (ref) DO UPDATE SET name=excluded.name, stopped_at=excluded.stopped_at, by_date=excluded.by_date, warned_first='', warned_last='', ended_at='' WHERE google_signins.stopped_at='' OR google_signins.ended_at<>''`)
    .bind(s.ref, s.company_id, s.kind, s.name, at, at, addDays(localToday(co?.timezone ?? ZONE_DEFAULT), STOP_DAYS)).run().catch(failed('a stop was not written down', s.ref));
}
/** Someone signed in again, or Google takes it after all. */
export const signinWorks = async (env: Env, ref: string) => { await env.DB.prepare('DELETE FROM google_signins WHERE ref=?').bind(ref).run().catch(failed('a stop was not cleared', ref)); };

/** What a company's Connections page shows: sign-ins with days left, and the ones that ended in the last 30 days. */
export async function stopsFor(env: Env, company: string, kind: Kind, tz: string) {
  const all = (await env.DB.prepare("SELECT * FROM google_signins WHERE company_id=? AND kind=? AND stopped_at<>''").bind(company, kind).all<Stop>().catch(() => ({ results: [] as Stop[] }))).results;
  return { says: new Map(all.filter(s => !s.ended_at).map(s => [s.ref, stopSays(s)])), ended: all.filter(s => s.ended_at).map(s => ({ name: s.name, text: endedSays(s, tz) })) };
}
