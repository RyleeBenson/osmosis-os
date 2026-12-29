// One thing at a time over the whole screen: building a tool, writing a skill, connecting something. It comes in and it goes
// out again, whichever way it is closed.
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export const stillness = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** What React has already taken off the page leaves it in view: a copy fades where it stood. */
export function leave(el: HTMLElement | null, ms = 200) {
  if (!el || stillness()) return; const top = el.scrollTop, x = el.cloneNode(true) as HTMLDivElement;
  x.classList.add('out'); x.inert = true; x.removeAttribute('role'); x.setAttribute('aria-hidden', 'true'); x.querySelectorAll('[id]').forEach(n => n.removeAttribute('id')); x.querySelectorAll('iframe').forEach(n => n.remove()); document.body.appendChild(x); x.scrollTop = top; setTimeout(() => x.remove(), ms);
}
export function Screen({ label, close, wide, style, children }: { style?: CSSProperties; label: string; close: () => void; wide?: boolean; children: ReactNode }) {
  const at = useRef<HTMLDivElement>(null), was = useRef(document.activeElement as HTMLElement | null), shut = useRef(close); shut.current = close;
  useEffect(() => {
    const el = at.current!; (el.querySelector<HTMLElement>('textarea,input:not([type=radio])') ?? el.querySelector<HTMLElement>('h2[tabindex]') ?? el).focus();
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') shut.current();
      if (e.key !== 'Tab') return; const f = [...el.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea,summary,a')].filter(x => x.offsetParent), i = f.indexOf(document.activeElement as HTMLElement); if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0]?.focus(); }
    };
    addEventListener('keydown', k); document.body.style.overflow = 'hidden'; return () => { removeEventListener('keydown', k); document.body.style.overflow = ''; leave(el); was.current?.focus(); };
  }, []);
  return createPortal(<div className={`mk ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={label} ref={at} tabIndex={-1} style={style}><button className="mk-x" onClick={close} aria-label="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button><div className="mk-in">{children}</div></div>, document.body);
}
