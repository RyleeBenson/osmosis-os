// Google's terms for AI agents (in force February 1, 2027): nothing collected through its servers may be kept once the owner disconnects them.
// So unlinking Google Drive, Sheets or Calendar clears what Ops still holds from it. What a person saved (a record, a file) stays: it is the
// company's own. YouTube and TikTok are cleared the same way (their rules: social-keep.ts). Timed and texted questions never reach a linked tool (ask.ts, `via`), so their answers hold nothing from it.
import { wipeHeld, wipePrepared } from '../connectors/mail-wipe';
import { sigOf, type Feed } from './builder/linked';

/** Clears the link's copies, then takes the link off the list. The link goes last: if anything before it fails, it is still there to unlink again.
 *  stay: only the copies go, because the link carries on with another account. */
export async function wipeLink(main: D1Database, db: D1Database, company: string, link: string, name: string, stay = false) {
  // The last answer a built tool got from it, for every version of every tool.
  const rows = (await db.prepare('SELECT tool_id, touches FROM builder_versions WHERE POSITION(? IN touches)>0').bind(link).all<{ tool_id: string; touches: string }>()).results;
  const feeds = new Map(rows.flatMap(r => ((JSON.parse(r.touches).feeds ?? []) as Feed[]).filter(f => f.link === link).map(f => [`${r.tool_id}|${sigOf(f)}`, [r.tool_id, sigOf(f)]] as const)));
  await db.batch([...[...feeds.values()].map(x => db.prepare('DELETE FROM builder_feeds WHERE tool_id=? AND sig=?').bind(...x)), ...wipePrepared(db, stay ? `${name} was switched to another account` : `${name} was unlinked`)]);
  await main.batch([
    wipeHeld(main, company),
    // Who asked for what and when stays; what was asked, what was sent and what came back goes. An empty args also marks
    // a request still on its way, so what it brings back is not kept (close in outside.ts).
    main.prepare(`UPDATE outside_calls SET args='', result='' WHERE company_id=? AND link_id=?`).bind(company, link),
    main.prepare(`UPDATE own_ai_calls SET args='{}' WHERE company_id=? AND link_id=?`).bind(company, link),
    ...(stay ? [] : [main.prepare('DELETE FROM outside_tools WHERE id=? AND company_id=?').bind(link, company)]),
  ]);
}
