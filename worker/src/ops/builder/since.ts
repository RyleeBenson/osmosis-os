// The changes an owner has had made to a tool since its first plan (2026-12-27). A change is built from the newest version's code, but the
// plan on it is still the first one. With only the newest request beside it, the maker and the lead went by the first plan wherever the
// two differed, and took out what an earlier change had put in. So every change carries the ones before it, and the later one holds.

/** What was asked for in each change that made a version of this tool, oldest first. Read from the versions, so tools from before this have it too. */
export async function changesSo(db: D1Database, tool: string): Promise<string[]> {
  const rows = (await db.prepare('SELECT b.plan FROM builder_versions v JOIN builder_builds b ON b.id=v.build_id WHERE v.tool_id=? ORDER BY v.n').bind(tool).all<any>()).results;
  return rows.map(r => { try { const p = JSON.parse(r.plan || '{}'); return p.photos_of ? '' : String(p.wants ?? '').trim(); } catch { return ''; } }).filter(Boolean);
}
/** What was asked for after the first plan, for whoever makes or judges a change. '' for a new tool. */
export const askedSince = (since: string[] | undefined, wants = '') => `${since?.length ? `\n\nChanges they asked for after that, oldest first. Each was built and is part of the tool now:\n${since.map((x, i) => `${i + 1}. ${x}`).join('\n')}\nWhere two of these disagree, or one disagrees with the plan, the later one holds. Keep every one of them${wants ? ', unless what they want now says otherwise' : ''}.` : ''}${wants ? `\n\nWhat they want now: ${wants}` : ''}`;
/** All of it in their words, for a rule that only asks whether they ever mentioned something. */
export const everWanted = (since: string[] | undefined, wants = '') => [...(since ?? []), wants].filter(Boolean).join('\n');
/** Long words cut in the middle, never at the end: the newest thing they asked for is last. */
export const bothEnds = (s: string, most: number) => s.length <= most ? s : `${s.slice(0, Math.floor(most / 2))}\n[some of it is left out here]\n${s.slice(-Math.floor(most / 2))}`;
