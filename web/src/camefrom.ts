// Where a sign-up came from: the prompt library, the demo, or anywhere else. One word, kept in this tab until the workspace is made,
// for the daily totals in worker/src/signup-counts.ts. It says nothing about who they are.
const KEY = 'sr-from';
export function rememberFrom() {
  try {
    if (location.pathname !== '/') return;
    const u = new URL(location.href), q = u.searchParams, src = q.get('src') === 'demo' ? 'demo' : q.get('prompt') && (q.get('src') === 'prompt-lib' || q.get('slug')) ? 'prompts' : '';
    if (!src) return;
    sessionStorage.setItem(KEY, src);
    if (src === 'demo') { q.delete('src'); history.replaceState(null, '', u.pathname + (q.toString() ? `?${q}` : '') + u.hash); }
  } catch { /* storage or history unavailable */ }
}
export const cameFrom = () => { try { return sessionStorage.getItem(KEY) ?? undefined; } catch { return undefined; } };
/** Back from the mail app in a new tab: the code screen brings it along. */
export const putFrom = (src?: string) => { try { if (src) sessionStorage.setItem(KEY, src); } catch { /* private mode */ } };
