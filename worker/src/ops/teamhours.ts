// Hours for everyone together, counted here and not by the AI: asked for the hours this week it gave the two-week pay period's, under the
// wrong dates (2026-12-23). A week is the company's own pay week, seven days from the day its pay period starts.
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10), q = (n: number) => Math.round(n * 100) / 100;
export function teamHours(d: any): { everyone_hours?: number; weeks?: { from: string; to: string; this_week?: true; hours: number; people: number }[] } {
  const from = String(d?.period?.start ?? ''), end = String(d?.period?.end ?? ''); if (!/^\d{4}-\d\d-\d\d$/.test(from) || !/^\d{4}-\d\d-\d\d$/.test(end)) return {};
  const all = (d.people ?? []).flatMap((p: any, i: number) => Object.entries(p.days ?? {}).map(([day, x]: any) => ({ i, day, h: Number(x?.hours) || 0 }))).filter((x: any) => x.h > 0), weeks = [];
  for (let a = from; a <= end; a = plus(a, 7)) { const to = plus(a, 6) < end ? plus(a, 6) : end, mine = all.filter((x: any) => x.day >= a && x.day <= to);
    weeks.push({ from: a, to, ...(d.today >= a && d.today <= to ? { this_week: true as const } : {}), hours: q(mine.reduce((n: number, x: any) => n + x.h, 0)), people: new Set(mine.map((x: any) => x.i)).size }); }
  return { everyone_hours: q(all.reduce((n: number, x: any) => n + x.h, 0)), weeks };
}
