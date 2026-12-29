// A card opens into its screen, and the screen closes back into its card (Rylee, 2026-12-24: every small animation in the
// same style). The browser takes a picture of the page before and after (View Transitions) and one is uncovered from where
// the card stands. Without that, or with motion turned down, the page simply changes.
import { flushSync } from 'react-dom';
import { stillness } from './screen';

interface Opened { ref: string; to: string; y: number }
let next: HTMLElement | null = null, last: Opened | null = null;
const EASE = 'cubic-bezier(.32,.72,0,1)', card = (ref: string) => document.querySelector<HTMLElement>(`[data-card="${CSS.escape(ref)}"] > :first-child`), home = (p: string) => p === '/' || p === '/home';
/** Said by a card as it is pressed, just before the page changes. */
export const fromCard = (el: HTMLElement | null) => { next = el; };
/** Resolves once a card has finished opening. Safari draws that movement on the same thread a tool starts on, so a tool that
    starts in the middle of it makes it stutter: the tool waits the half second. */
let opening: Promise<unknown> = Promise.resolve();
export const opened = () => Promise.race([opening, new Promise(r => setTimeout(r, 900))]);
/** As much of the page as the card covers, with its own corners. */
const windowOf = (el: HTMLElement) => { const r = el.getBoundingClientRect(), w = document.documentElement.clientWidth, h = innerHeight; return r.bottom < 0 || r.top > h ? null : `inset(${Math.max(0, r.top)}px ${Math.max(0, w - r.right)}px ${Math.max(0, h - r.bottom)}px ${Math.max(0, r.left)}px round ${getComputedStyle(el).borderTopLeftRadius})`; };

/** Every change of page goes through here. already: the browser has shown the way back itself (a swipe on a phone). */
export function turn(to: string, update: () => void, already = false) {
  const el = next, was = last, path = to.split(/[?#]/)[0]; next = null;
  if (el) {
    last = { ref: el.closest<HTMLElement>('[data-card]')?.dataset.card ?? '', to: path, y: scrollY };
    return play('open', () => windowOf(el), update);
  }
  delete document.documentElement.dataset.opened;   // an ordinary change: the page comes in by itself again
  if (!home(path)) return update();
  last = null; if (!was) return update();
  // Back to the page as it was left, at the card it was opened from.
  const back = () => { flushSync(update); scrollTo(0, was.y); };
  return already ? back() : play('shut', () => { const x = card(was.ref); return x && windowOf(x); }, back);
}
function play(way: 'open' | 'shut', at: () => string | null, update: () => void) {
  const start = (document as any).startViewTransition?.bind(document); if (!start || stillness()) return update();
  const root = document.documentElement; let from = way === 'open' ? at() : null; root.dataset.turn = way; root.dataset.opened = '';
  const t = start(() => { flushSync(update); if (way === 'shut') from = at(); });
  if (way === 'open') opening = t.finished.catch(() => {});
  t.ready.then(() => {
    const whole = 'inset(0px 0px 0px 0px round 0px)', to = { duration: way === 'open' ? 460 : 380, easing: EASE, fill: 'both' as const };
    if (from) root.animate({ clipPath: way === 'open' ? [from, whole] : [whole, from] }, { ...to, pseudoElement: `::view-transition-${way === 'open' ? 'new' : 'old'}(root)` });
    root.animate({ opacity: way === 'open' ? [0, 1] : [1, 1, 0] }, { ...to, duration: way === 'open' ? 180 : 380, pseudoElement: `::view-transition-${way === 'open' ? 'new' : 'old'}(root)` });
  }).catch(() => {});
  t.finished.finally(() => { delete root.dataset.turn; });
}
