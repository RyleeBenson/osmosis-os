// Film mode: a display-only switch for recording the public demo. Open any page with ?film=1 (for example
// /try?film=1) and, for the rest of that browser tab's session, the demo hides the areas an ad can't show yet
// (company email, connections, calls, live location, sales, market, roads and addresses, and the site map). ?film=0 turns it off.
// It only works in a presentation (demo) company, changes no data and has no effect on a real company.
import type { Meta } from './ops';

const KEY = 'filmMode';
(() => {
  try {
    const q = new URLSearchParams(location.search).get('film');
    if (q === '1') sessionStorage.setItem(KEY, '1');
    else if (q === '0') sessionStorage.removeItem(KEY);
  } catch { /* storage blocked: film mode stays off */ }
})();

/** Paths film mode hides from the sidebar, the phone tab bar and More. /sales covers Pipeline and Market. */
const HIDDEN = /^\/(inbox|connections|calls|live|tasks|sales|map|operators|facilities|roads|sitemap)(\/|$)/;

export const filmOn = (meta: Meta | null | undefined) => {
  try { return !!(meta?.settings as any)?.presentation && sessionStorage.getItem(KEY) === '1'; } catch { return false; }
};
export const filmHides = (meta: Meta | null | undefined, to: string) => filmOn(meta) && HIDDEN.test(to);
