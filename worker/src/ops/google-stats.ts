// Google Analytics and Search Console in one sign-in, only ever to look (Rylee, 2026-12-28: our site's numbers inside OSMOSIS).
// The owner makes the app in a Google project of their own, in Personal mode, so Service Road's own Google app and its review are
// not involved. The card is in find-service.ts; this file is what is special about it.
//
// Read on Google's own pages, December 2026:
//  - Personal mode (support.google.com/cloud/answer/15544987): only the Google account that made it can sign in. No review, no
//    warning page, no 100-user cap, no 7-day end. It can't be turned into another kind of app later.
//  - Analytics Data API v1beta properties.runReport and Search Console searchAnalytics.query are both a POST that only reads.
//  - The rule from February 1, 2027 that AI goes through Google's own servers covers Workspace (Drive, Gmail, Calendar...), not these two.
import { PRODUCT } from '../brand.ts';

/** What the link is known by. The name on the card is what ties the two together. */
export const STATS = 'ganalytics', STATS_NAME = 'Google Analytics and Search Console';
const ANALYTICS = 'https://www.googleapis.com/auth/analytics.readonly', SEARCH = 'https://www.googleapis.com/auth/webmasters.readonly';
export const STATS_SCOPE = `${ANALYTICS} ${SEARCH}`;
/** Links that can only ever look, whatever level somebody asks for. */
export const looksOnly = (known: string) => known === STATS;

const OFF = /has not been used in project|it is disabled|SERVICE_DISABLED/i;
/** After signing in, one small question to each of the three services behind the card, so what was missed in Google is said now and
 *  not weeks later as an empty answer. Gives back what is wrong in plain words, or nothing. A sign-in that ended is thrown on. */
export async function statsCheck(granted: string, ask: (part: string, args: Record<string, unknown>) => Promise<any>): Promise<string> {
  const had = granted.split(/\s+/), left = [had.includes(ANALYTICS) ? '' : 'Google Analytics', had.includes(SEARCH) ? '' : 'Search Console'].filter(Boolean), out: string[] = [];
  if (left.length) out.push(`The box for ${left.join(' and ')} wasn’t ticked on Google’s page. Press Sign in again and tick every box.`);
  const off: string[] = [], tried = async (api: string, part: string, args: Record<string, unknown> = {}) => {
    try { return await ask(part, args); } catch (e: any) { if (e?.signin) throw e; if (OFF.test(String(e?.message))) off.push(api); else out.push(`${api} didn’t answer${!e?.ours || e.status >= 500 || e.status === 429 ? ' just now. Press Test it in a few minutes.' : `. ${String(e.message).slice(0, 300)}`}`); return null; }
  };
  if (had.includes(ANALYTICS)) {
    const d = await tried('Google Analytics Admin API', 'which_properties'), all = (d?.accountSummaries ?? []).flatMap((a: any) => a?.propertySummaries ?? []), id = /^properties\/(\d+)$/.exec(String(all[0]?.property ?? ''))?.[1];
    if (id) await tried('Google Analytics Data API', 'site_visits', { property: id, dateRanges: [{ startDate: 'yesterday', endDate: 'yesterday' }], metrics: [{ name: 'activeUsers' }], limit: 1 });
    else if (d) out.push('That Google account has no website in Google Analytics. Sign in with the account that opens it, or have it added there.');
  }
  if (had.includes(SEARCH)) { const d = await tried('Google Search Console API', 'which_sites'); if (d && !(d.siteEntry ?? []).length) out.push('That Google account has no website in Search Console. Sign in with the account that opens it, or have it added there.'); }
  if (off.length) out.unshift(`Turn on ${off.join(' and ')} in your Google project (APIs & Services, Library), wait a few minutes, then press Test it. ${PRODUCT} can’t read ${off.length > 1 ? 'them' : 'it'} until then.`);
  return out.join(' ');
}
