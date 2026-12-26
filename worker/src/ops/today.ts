import { ZONE_DEFAULT } from '../zones.ts';
/** Today in the company's own time zone, for a model prompt: a model has no clock, so a past date would read as "coming due". */
export function todayFor(t: { company: { timezone?: string | null } }, now = new Date()) {
  const tz = t.company.timezone || ZONE_DEFAULT;
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const long = new Intl.DateTimeFormat('en-CA', { timeZone: tz, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(now);
  return { ymd, long };
}
