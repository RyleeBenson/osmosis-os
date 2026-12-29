// The short menu on the server (screens.ts has the lists). Two jobs:
//   settleMenu   a screen that has real records in it comes onto the menu by itself, so a safety form a team member files or a
//                voicemail that lands is never sitting somewhere the owner can't see. A screen an owner took off stays off.
//   tidyMenus    the one-off move for companies that had the full menu: keep the core and everything they use, put the rest
//                under Add, and tell the owner (Home shows the list with a way to put it all back).
import type { Env } from '../env';
import { companyDb } from '../db/companies';
import { logEvent } from './timeline';
import { hasSample } from './sample';
import { SCREENS, MENU_CORE, INDUSTRY_SCREENS, menuAdd, menuHides, screenOf, shortMenu, type MenuPrefs } from './screens';
import { PRODUCT } from '../brand.ts';

// What counts as using a screen. `own` reads the company's own tables, `main` the shared ones (company id bound once).
const USED: Record<string, { own?: string; main?: string }> = {
  '/alerts': { own: 'SELECT 1 FROM alerts' },
  '/pages': { own: 'SELECT 1 FROM outside_pages' },
  '/capture': { own: 'SELECT 1 FROM captures' },
  '/records': { own: 'SELECT 1 FROM documents' },
  '/safety': { own: 'SELECT 1 FROM safety_forms UNION ALL SELECT 1 FROM journeys' },
  '/scan': { own: 'SELECT 1 FROM item_barcodes' },
  '/stock': { own: 'SELECT 1 FROM items UNION ALL SELECT 1 FROM assets' },
  '/calculators': { main: `SELECT 1 FROM calculators WHERE company_id=? AND status='approved'` },
  '/agents': { own: 'SELECT 1 FROM team_agents' },
  '/rentals': { own: 'SELECT 1 FROM rental_items UNION ALL SELECT 1 FROM rentals' },
  // Ops fills in draft timesheets from the board by itself. Only a day someone filled in or sent counts.
  '/timesheets': { own: `SELECT 1 FROM timesheets WHERE source<>'auto' OR status<>'draft'` },
  '/renewals': { own: 'SELECT 1 FROM renewals UNION ALL SELECT 1 FROM auditor_links' },
  '/live': { own: `SELECT 1 FROM live_sharing WHERE on_date<>''` },
  '/calls': { main: 'SELECT 1 FROM (SELECT company_id FROM calls UNION ALL SELECT company_id FROM phone_lines) z WHERE z.company_id=?' },
  '/inbox': { main: `SELECT 1 FROM mail_accounts WHERE company_id=? AND status<>'off'`, own: 'SELECT 1 FROM messages' },
  '/spend': { own: 'SELECT 1 FROM card_transactions UNION ALL SELECT 1 FROM costs' },
  '/scheduled': { own: 'SELECT 1 FROM report_schedules' },
  '/tasks': { own: 'SELECT 1 FROM tasks', main: `SELECT 1 FROM memberships WHERE company_id=? AND role='sales'` },
  '/sales/pipeline': { own: 'SELECT 1 FROM opportunities', main: `SELECT 1 FROM memberships WHERE company_id=? AND role='sales'` },
  '/quotes': { own: 'SELECT 1 FROM quotes' },
  '/ads': { own: 'SELECT 1 FROM ad_drafts' },
};

/** Which of these screens have something in them. */
export async function inUse(main: D1Database, own: D1Database, company: string, among: string[], used = USED) {
  const ask = async (db: D1Database, side: 'own' | 'main') => {
    const list = among.filter(to => used[to]?.[side]); if (!list.length) return [];
    const st = db.prepare(`SELECT ${list.map((to, i) => `EXISTS(${used[to][side]}) AS u${i}`).join(', ')}`);
    const r = await (side === 'main' ? st.bind(...list.map(() => company)) : st).first<any>();
    return list.filter((_, i) => !!r?.[`u${i}`]);
  };
  return [...new Set((await Promise.all([ask(own, 'own'), ask(main, 'main')])).flat())];
}

/** The screens a company works with today: what is on its menu, and for a company with the older full menu only the ones with something in them. */
export async function menuInUse(main: D1Database, t: Co): Promise<string[]> {
  const m = t.settings.menu as MenuPrefs, on = SCREENS.flatMap(x => x[1]).map(x => x.to).filter(to => to !== '/home' && !menuHides(m, to) && !t.settings.areasOff?.includes(screenOf(to)?.area));
  if (shortMenu(m)) return on;
  const used = await inUse(main, t.db, t.company.id, on, TIDY); return on.filter(to => used.includes(to) || MENU_CORE.includes(to));
}

type Co = { company: { id: string }; db: D1Database; settings: any };
/** Called with /meta. Adds the screens that came into use and saves that, unless the settings changed meanwhile (the next load tries again). */
export async function settleMenu(env: Env, t: Co, sample: boolean) {
  const m = t.settings.menu as MenuPrefs;
  if (!shortMenu(m) || t.settings.presentation || sample) return;
  const waiting = Object.keys(USED).filter(to => menuHides(m, to) && !m!.hidden?.includes(to) && !t.settings.areasOff?.includes(screenOf(to)?.area));
  if (!waiting.length) return;
  try {
    const now = await inUse(env.DB, t.db, t.company.id, waiting); if (!now.length) return;
    const row = await env.DB.prepare('SELECT settings FROM companies WHERE id=?').bind(t.company.id).first<any>();
    // Against the menu as saved now: another page loading at the same moment may have added these already.
    const cur = JSON.parse(row?.settings || '{}'), add = now.filter(to => menuHides(cur.menu, to) && !cur.menu?.hidden?.includes(to));
    if (!add.length || !shortMenu(cur.menu)) { t.settings.menu = cur.menu; return; }
    const menu = menuAdd(cur.menu, add);
    const r = await env.DB.prepare('UPDATE companies SET settings=? WHERE id=? AND settings=?').bind(JSON.stringify({ ...cur, menu }), t.company.id, row.settings).run();
    if (!r.meta.changes) return;
    t.settings.menu = menu;
    const names = add.map(to => screenOf(to)!.label);
    await logEvent(t.db, { kind: 'edit', actor: PRODUCT, title: `On the menu now: ${names.join(', ')}`, body: 'Added because there is something in it. An owner can take a screen off the menu in Settings.', links: [] });
  } catch (e) { console.error('menu settle', t.company.id, (e as Error).message); }   // the menu as saved still works
}

// Screens that keep no records of their own: an existing company keeps them when the records behind them are there.
const TIDY: typeof USED = { ...USED,
  '/finance': { own: 'SELECT 1 FROM invoices' },
  '/sitemap': { own: 'SELECT 1 FROM sites WHERE lat IS NOT NULL' },
  '/connections': { main: `SELECT 1 FROM mail_accounts WHERE company_id=? AND status<>'off'`, own: `SELECT 1 FROM connectors WHERE status='connected'` },
};

/** Move companies from the full menu to the short one. Run as `node dist/jobs.mjs tidy-menus`: it only reports, unless apply is set. */
export async function tidyMenus(env: Env, apply: boolean, only: string[] = []) {
  const rows = (await env.DB.prepare('SELECT id, db_binding, settings FROM companies ORDER BY created_at').all<any>()).results;
  const out: { id: string; did: string; keep?: string[]; moved?: string[] }[] = [];
  for (const co of rows) {
    if (only.length && !only.includes(co.id)) continue;
    let s: any; try { s = JSON.parse(co.settings || '{}'); } catch { out.push({ id: co.id, did: 'skipped: settings unreadable' }); continue; }
    const why = s.presentation ? 'demo' : s.shell === 'lifecycle' ? 'large-project menu' : shortMenu(s.menu) ? 'already short' : '';
    if (why) { out.push({ id: co.id, did: `skipped: ${why}` }); continue; }
    try {
      const db = companyDb(env, co.db_binding); if (!db) throw new Error('database not bound');
      const all = SCREENS.flatMap(x => x[1]).map(x => x.to), hidden: string[] = s.menu?.hidden ?? [];
      const seen = all.filter(to => !hidden.includes(to) && !MENU_CORE.includes(to) && !s.areasOff?.includes(screenOf(to)!.area));
      const used = new Set([...await inUse(env.DB, db, co.id, seen, TIDY), ...(INDUSTRY_SCREENS[s.industry] ?? []), ...(s.autoSheets ? ['/sheets'] : [])]);
      // Sample data fills every screen, so it says nothing about what they use: leave that company's menu alone.
      if (await hasSample(db)) { out.push({ id: co.id, did: 'skipped: sample data loaded' }); continue; }
      const keep = seen.filter(to => used.has(to)), moved = seen.filter(to => !used.has(to) && !(to === '/agents' && !s.aiSeats?.on));
      if (apply) {
        const r = await env.DB.prepare('UPDATE companies SET settings=? WHERE id=? AND settings=?').bind(JSON.stringify({ ...s, menu: { order: [], ...s.menu, hidden, on: keep, moved } }), co.id, co.settings).run();
        if (!r.meta.changes) throw new Error('settings changed while this ran; run it again');
      }
      out.push({ id: co.id, did: apply ? 'moved' : 'would move', keep, moved });
    } catch (e) { out.push({ id: co.id, did: `FAILED: ${(e as Error).message}` }); }
  }
  return out;
}
