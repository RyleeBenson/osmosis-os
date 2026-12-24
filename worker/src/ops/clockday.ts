// A crew day from the phone clock (Start day / End day). Rylee's rule (2026-12-13): after End day, Start day reopens the
// same day. The gap between End day and the restart is a stoppage: it is not paid, and the day's timeline and timesheet
// say it was reactivated, by whom and when. One day with stoppages, never two overlapping stretches.
export type Tap = { action: string; at: string; user_id?: string | null; created_at?: string };
export type Seg = { start: string; end: string; by: string };              // UTC ISO; end '' while still open
export type Stop = { from: string; to: string; by: string };               // End day .. the Start day that reopened it

/** An evening still open at midnight (an after-supper call-out) takes End day up to this long after it started. */
export const CARRY_MS = 16 * 3600_000;

export async function dayTaps(db: D1Database, personId: string, date: string): Promise<Tap[]> {
  return (await db.prepare(`SELECT action, at, user_id, created_at FROM observations WHERE kind='clock' AND person_id=? AND work_date=? AND action IN ('start','end') ORDER BY at`).bind(personId, date).all<any>()).results;
}
/** The stretches worked: each Start day to the End day after it. */
export function segments(taps: Tap[]): Seg[] {
  const out: Seg[] = [];
  for (const x of taps) {
    if (x.action === 'start') out.push({ start: x.at, end: '', by: x.user_id ?? '' });
    else if (x.action === 'end' && out.length && !out[out.length - 1].end) out[out.length - 1].end = x.at;
  }
  return out;
}
export function stoppages(taps: Tap[]): Stop[] {
  const s = segments(taps), out: Stop[] = [];
  for (let i = 1; i < s.length; i++) if (s[i - 1].end) out.push({ from: s[i - 1].end, to: s[i].start, by: s[i].by });
  return out;
}
export const openSegment = (taps: Tap[]) => { const s = segments(taps).at(-1); return s && !s.end ? s : null; };
/** Hours two local spans (YYYY-MM-DDTHH:MM) share. */
export function overlapH(a1: string, a2: string, b1: string, b2: string) {
  const s = a1 > b1 ? a1 : b1, e = a2 < b2 ? a2 : b2;
  return s && e && e > s ? (Date.parse(e + ':00Z') - Date.parse(s + ':00Z')) / 3600_000 : 0;
}
