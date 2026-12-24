// The time a person tapped, sent by a phone that queued the tap while it had no signal (11-ios-app outbox).
// The server stores that time, not the time the request arrived, and keeps the arrival time beside it, so the office
// can see a tap that came in late. A missing time means "now" (the web app sends none).
import type { Context } from 'hono';
import { localToUtc } from './safety';

const fail = (msg: string, status = 400) => Object.assign(new Error(msg), { status });
const AHEAD_MS = 5 * 60_000; // a phone's clock a little ahead is fine; further is a wrong clock or a typed time

/** ISO UTC of the tap, or null when none was sent. An instant with Z or an offset is taken as is; a time with no zone
 *  is read in the company's timezone. Refused: unreadable, more than 5 minutes ahead, older than `backMs`. */
export function tapTime(raw: unknown, tz: string, backMs: number, older: string): string | null {
  if (raw == null || raw === '') return null;
  const s = String(raw).slice(0, 40);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) throw fail('Send the tap time as an ISO date and time.');
  const ms = /(Z|[+-]\d{2}:?\d{2})$/i.test(s) ? Date.parse(s) : Date.parse(localToUtc(s, tz));
  if (!Number.isFinite(ms)) throw fail('Send the tap time as an ISO date and time.');
  if (ms > Date.now() + AHEAD_MS) throw fail('That time has not happened yet. Check the phone\'s clock.');
  if (ms < Date.now() - backMs) throw fail(older);
  return new Date(Math.min(ms, Date.now())).toISOString();
}

/** "tapped 07:02, sent 47 min late" when a tap arrived more than 2 minutes after it was made; '' otherwise. */
export function lateNote(tapIso: string, arrivedIso: string, toLocal: (iso: string) => string) {
  const min = Math.round((Date.parse(arrivedIso) - Date.parse(tapIso)) / 60_000);
  if (min < 2) return '';
  const late = min < 120 ? `${min} min` : min < 48 * 60 ? `${Math.round(min / 6) / 10} h` : `${Math.round(min / 144) / 10} days`;
  return `tapped ${toLocal(tapIso).replace('T', ' ')}, sent ${late} late`;
}

/** Adds a line to this request's audit row (worker/src/ops/audit.ts reads it after the route runs). */
export const auditNote = (c: Context<any> | undefined, note: string) => { if (note && c) c.set('auditNote', note); };
