import { PRODUCT } from '../../worker/src/brand';
// Signing in to another service without leaving the conversation (Rylee, 2026-12-18: link Stripe, Calendly, Google and the
// rest right in setup, Ask and the builder). The service's own page opens in a small window of its own; when it sends the
// person back to Ops, that window tells the conversation what happened and closes, and the card carries on in place.
//
// The window always opens on an Ops page first (/link-wait), so the Mac app keeps it inside the app as one of its own
// windows, signed in as the same person. The sign-in itself happens on the service's page, never in Ops.
// The return is read from the address Ops already sends people back to (/connections?outside=…, /setup?mail=…), so
// nothing changes on the server: the window only knows it is a sign-in window because /link-wait marked it.

const MARK = 'sr-signin-window', CHANNEL = 'sr-signin', NOTE = 'sr-signin-note';

export interface SignInResult { outside?: string; mail?: string; id?: string; name?: string; provider?: string }

/** Is this window a sign-in window coming back to Ops? Then it reports and closes instead of showing the app. */
export function signInReturn(): SignInResult | null {
  let marked = false; try { marked = sessionStorage.getItem(MARK) === '1'; } catch { /* storage off: an ordinary window */ }
  if (!marked || location.pathname === '/link-wait') return null;
  const q = new URLSearchParams(location.search), r: SignInResult = {};
  for (const k of ['outside', 'mail', 'id', 'name', 'provider'] as const) { const v = q.get(k); if (v) r[k] = v.slice(0, 200); }
  if (!r.outside && !r.mail) return null;
  try { sessionStorage.removeItem(MARK); } catch { /* fine */ }
  const msg = { ...r, at: Date.now() };
  try { const b = new BroadcastChannel(CHANNEL); b.postMessage(msg); b.close(); } catch { /* older browsers: the note below */ }
  try { localStorage.setItem(NOTE, JSON.stringify(msg)); setTimeout(() => localStorage.removeItem(NOTE), 4000); } catch { /* fine */ }
  setTimeout(() => window.close(), 150);
  return r;
}

/** The page the window shows while it waits for the service's address, and after it comes back if it can't close itself. */
export function SignInWindow({ done }: { done?: SignInResult | null }) {
  if (!done) { try { sessionStorage.setItem(MARK, '1'); } catch { /* the window still works, it just won't close itself */ } }
  const ok = done && (done.outside === 'linked' || done.mail === 'connected');
  return <div className="signin-win" role="status">
    <img src="/logo.svg" width="36" height="36" alt="" />
    {!done ? <><b>Opening the sign-in page…</b><span>You sign in on the service’s own page. {PRODUCT} never sees your password.</span></>
      : <><b>{ok ? 'Signed in.' : 'Nothing was linked.'}</b><span>You can close this window and carry on in {PRODUCT}.</span><button className="btn sm" onClick={() => window.close()}>Close this window</button></>}
  </div>;
}

/** Open the sign-in window now (it has to open on the click itself, or the browser blocks it), then send it to the
 *  service's page once Ops has the address. Resolves with what the service sent back; null if they cancel. */
export function signInWindow(address: () => Promise<string | undefined>): { result: Promise<SignInResult | null>; cancel: () => void; reopen: () => void } {
  const w = 520, h = 680, left = Math.max(0, (screenX ?? 0) + ((outerWidth ?? w) - w) / 2), top = Math.max(0, (screenY ?? 0) + ((outerHeight ?? h) - h) / 2);
  const feat = `popup=yes,width=${w},height=${h},left=${Math.round(left)},top=${Math.round(top)}`;
  let win: Window | null = window.open('/link-wait', 'sr-signin', feat), go = '', finish: (r: SignInResult | null) => void = () => {}, fail: (e: unknown) => void = () => {};
  const result = new Promise<SignInResult | null>((res, rej) => { finish = res; fail = rej; });
  let chan: BroadcastChannel | null = null;
  const hear = (m: any) => { if (m && (m.outside || m.mail)) { stop(); finish(m); } };
  const onStore = (e: StorageEvent) => { if (e.key === NOTE && e.newValue) { try { hear(JSON.parse(e.newValue)); } catch { /* not ours */ } } };
  const stop = () => { try { chan?.close(); } catch { /* fine */ } removeEventListener('storage', onStore); };
  try { chan = new BroadcastChannel(CHANNEL); chan.onmessage = e => hear(e.data); } catch { /* storage event only */ }
  addEventListener('storage', onStore);
  // The window has to have shown /link-wait first: that page marks it as a sign-in window, so it closes itself on the way back.
  const ready = () => { try { return !!win && win.location.pathname === '/link-wait' && !!win.document.querySelector('.signin-win'); } catch { return false; } };
  const send = async () => {
    if (!win || win.closed) { location.href = go; return; }
    for (let i = 0; i < 60 && !ready() && !win.closed; i++) await new Promise(r => setTimeout(r, 50));
    try { win.sessionStorage.setItem(MARK, '1'); } catch { /* the page set it, or the window still closes by hand */ }
    try { win.location.replace(go); } catch { location.href = go; }
  };
  address().then(to => {
    if (!to) { win?.close(); stop(); finish(null); return; }
    // Popups blocked: the old way, in this window. The return address brings them back to the same place.
    go = to; send();
  }, e => { try { win?.close(); } catch { /* fine */ } stop(); fail(e); });
  return {
    result,
    cancel: () => { stop(); try { win?.close(); } catch { /* fine */ } finish(null); },
    reopen: () => { if (!go) return; win = window.open('/link-wait', 'sr-signin', feat); send(); win?.focus(); },
  };
}
