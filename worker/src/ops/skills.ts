// How a company does something, in its own words: kept as saved documents (source 'skill'), added on Home or from what they
// gave at sign-up. By itself so that the tool builder can read them: hub.ts imports the builder.
import type { Tenant } from './tenant';
import { isShown } from './given';
export const MAX_SKILLS = 60, SKILL_MAX = 6000;
/** The skills this person may read: the ones for their role, and the ones they were given by name (given.ts). */
export async function skillRows(t: Tenant): Promise<any[]> {
  if (t.role === 'customer') return [];
  return (await t.db.prepare(`SELECT id, title, body, roles FROM documents WHERE source='skill' ORDER BY created_at`).all<any>()).results.filter(x => `,${x.roles},`.includes(`,${t.role},`) || isShown(t.given, `skill:${x.id}`));
}
/** For Ask: how this company wants things done, as far as this person's role may read. Names always, the words while they fit. */
export async function skillsFor(t: Tenant) {
  const rows = (await skillRows(t).catch(() => [] as any[])).slice(0, MAX_SKILLS);
  let room = 12_000; return rows.map(r => { const body = String(r.body), fits = body.length <= room; if (fits) room -= body.length; return { name: String(r.title), how: fits ? body : '' }; });
}
/** For a tool that is being planned or built. A tool is opened by many roles, so only what every role may read goes in, whole ones only. */
export async function waysFor(t: Tenant) { return (await skillsFor({ ...t, role: 'field', given: undefined })).filter(x => x.how); }
