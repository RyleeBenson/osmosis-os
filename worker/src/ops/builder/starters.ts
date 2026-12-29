// The ready-made tools a company can put on its page without waiting for a build (Rylee, 2026-12-23: "try our premade
// options"). Each is an ordinary built tool: same kit, same walled-off frame, same list of what it may touch, and OSMO can
// change it afterwards like one it made. They are made by hand in builder/starters and packed by scripts/pack-starters.mjs.
import type { Tenant } from '../tenant';
import type { User } from '../../env';
import { logEvent } from '../timeline';
import type { Touches } from './agent';
import packed from './starters.json';

interface Packed { hash: string; files: Record<string, string>; js: string; css: string }
const ALL = packed as unknown as Record<string, Packed>;
type About = Touches & { group: string; roles: string[] };
const about = new Map(Object.entries(ALL).map(([k, x]) => [k, JSON.parse(x.files['src/tool.json']) as About]));
const idOf = (key: string) => `bt-ready-${key}`;   // one of each in a company: adding it twice opens the one they have

export async function startersFor(t: Tenant) {
  const have = new Set((await t.db.prepare("SELECT id FROM builder_tools WHERE id LIKE 'bt-ready-%' AND status='on'").all<any>()).results.map(x => x.id));
  return [...about].map(([key, a]) => ({ key, name: a.name, about: a.about ?? '', group: a.group, tool: have.has(idOf(key)) ? idOf(key) : '' }));
}
/** What a card in the gallery draws: the tool with its made-up sample. */
export function starterCover(key: string) {
  const x = ALL[key], a = about.get(key); if (!x || !a) return null;
  return { full: !!a.full, uses: a.uses ?? [], code: x.js, css: x.css, sample: JSON.parse(x.files['src/sample.json'] ?? '{"read":{},"drawers":{}}') };
}
/** Add one to this company, published at once: it was checked before it shipped, and it only reads what each person already may. */
export async function installStarter(t: Tenant, user: User, key: string) {
  const x = ALL[key], { group, roles, ...touches } = about.get(key)!, id = idOf(key), vid = `bv-ready-${key}-${x.hash}`, now = new Date().toISOString();
  const summary = { does: [touches.about], try: [], assumed: [], left_out: [] };
  await t.db.prepare(`INSERT INTO builder_versions (id,tool_id,n,build_id,touches,summary,checks,files,js,css,created_at,published_at,published_by) VALUES (?,?,(SELECT COALESCE(MAX(n),0)+1 FROM builder_versions WHERE tool_id=?),'',?,?,'[]',?,?,?,?,?,?) ON CONFLICT DO NOTHING`)
    .bind(vid, id, id, JSON.stringify(touches), JSON.stringify(summary), JSON.stringify(x.files), x.js, x.css, now, now, t.actor).run();
  // Turned off before and added again: it comes back as they left it, with its records.
  await t.db.prepare(`INSERT INTO builder_tools (id,name,about,live_version,roles,status,created_by,created_at,updated_at) VALUES (?,?,?,?,?,'on',?,?,?) ON CONFLICT (id) DO UPDATE SET status='on', updated_at=excluded.updated_at`)
    .bind(id, touches.name, touches.about ?? '', vid, JSON.stringify(roles), t.actor, now, now).run();
  await logEvent(t.db, { kind: 'edit', actor: t.actor, title: `Added ${touches.name}`, body: 'One of the ready-made tools.', links: [] });
  return id;
}
