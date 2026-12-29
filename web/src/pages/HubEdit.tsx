// Making the page your own (Rylee, 2026-12-24): the owner works on the page itself, not on a list of it. Every card is where it
// will be and how it will look. Drag one, or press it and the bar at the bottom has its size, colour, picture and place; with
// nothing pressed, the bar is about the whole page. Nothing is kept until Done.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, toastErr } from '../ui';
import { ACCENT_PRESETS, colsOf, CORNER, DENSITY, lay, PAPER, photoAt, place, SIZE, STYLE, TONE, useHubLook, usePaper, usePhotos } from '../hublook';
import type { Card } from '../../../worker/src/ops/hub';
import type { CardLook, PageLook } from '../../../worker/src/ops/page';
import { Cover, lookOf, type Cat } from './Hub';
import { Face } from './HubFace';

export interface Draft { cats: Cat[]; off: Card[]; look: PageLook }
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches, EASE = 'cubic-bezier(.22,1,.36,1)';
const sel = (ref: string) => document.querySelector<HTMLElement>(`[data-ref="${CSS.escape(ref)}"]`);
const Ico = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
/** What a size looks like: the card filled in on a small page. */
const SHAPE: Record<string, [number, number]> = { small: [8, 7], wide: [17, 7], big: [17, 15], full: [26, 7] };
const Shape = ({ s }: { s: string }) => <svg viewBox="0 0 26 15" aria-hidden="true"><rect width="26" height="15" rx="2.5" fill="currentColor" opacity=".16" /><rect width={SHAPE[s][0]} height={SHAPE[s][1]} rx="2.5" fill="currentColor" /></svg>;

export function HubEdit({ d, set, picked, pick, done, stop, own }: { /** An owner: only they can put pictures in the company's folder. */ own: boolean; d: Draft; set: (f: (d: Draft) => Draft) => void; picked: string; pick: (ref: string) => void; done: () => Promise<unknown>; stop: () => void }) {
  const cols = colsOf(d.look), [say, setSay] = useState(''), [held, setHeld] = useState(''), [tab, setTab] = useState<'size' | 'style' | 'place'>('size'), was = useRef(new Map<string, DOMRect>()), drag = useRef<{ ref: string; x: number; y: number; dx: number; dy: number; over: string; at: number } | null>(null), latest = useRef(d); latest.current = d;
  usePaper(d.look.paper ?? '');
  useHubLook(d.look);
  useEffect(() => { setTab('size'); }, [picked]);
  const put = (ref: string, cat: string, at?: number) => set(o => {
    const c = [...o.cats.flatMap(x => x.cards), ...o.off].find(x => x.ref === ref); if (!c) return o;
    return { ...o, off: o.off.filter(x => x.ref !== ref), cats: o.cats.map(x => { const rest = x.cards.filter(y => y.ref !== ref); return x.id !== cat ? (rest.length === x.cards.length ? x : { ...x, cards: rest }) : { ...x, cards: at === undefined ? [...rest, c] : [...rest.slice(0, at), c, ...rest.slice(at)] }; }) };
  });
  const shift = (i: number, by: number) => set(o => { const n = [...o.cats], [x] = n.splice(i, 1); n.splice(i + by, 0, x); return { ...o, cats: n }; });

  // Whatever moves, moves there: each card slides from where it was. The one being dragged stays under the pointer.
  const follow = () => { const g = drag.current, el = g && sel(g.ref); if (!g || !el) return; el.style.translate = 'none'; const r = el.getBoundingClientRect(); el.style.translate = `${g.x - g.dx - r.left}px ${g.y - g.dy - r.top}px`; };
  useLayoutEffect(() => {
    const now = new Map<string, DOMRect>(); document.querySelectorAll<HTMLElement>('.hub.edit [data-ref]').forEach(el => {
      const ref = el.dataset.ref!; if (drag.current?.ref === ref) return; el.getAnimations().forEach(a => a.id === 'slide' && a.cancel());
      const r = el.getBoundingClientRect(), page = new DOMRect(r.left, r.top + scrollY, r.width, r.height), b = was.current.get(ref); now.set(ref, page);
      if (b && !calm() && (Math.abs(b.x - page.x) > 1 || Math.abs(b.y - page.y) > 1)) { const a = el.animate([{ translate: `${b.x - page.x}px ${b.y - page.y}px` }, { translate: '0 0' }], { duration: 320, easing: EASE }); a.id = 'slide'; }
    });
    was.current = now; follow();
  });

  const down = (e: React.PointerEvent, ref: string) => {
    if (e.button || !e.isPrimary) return;
    const el = e.currentTarget as HTMLElement, sx = e.clientX, sy = e.clientY, touch = e.pointerType === 'touch', id = e.pointerId; let raf = 0, hold = 0;
    const start = () => {
      const r = el.getBoundingClientRect(); drag.current = { ref, x: sx, y: sy, dx: sx - r.left, dy: sy - r.top, over: '', at: 0 }; setHeld(ref); document.documentElement.classList.add('dragging'); if (touch) navigator.vibrate?.(8);
      const roll = () => { const g = drag.current; if (!g) return; const v = g.y < 110 ? g.y - 110 : g.y > innerHeight - 190 ? g.y - innerHeight + 190 : 0; if (v) { scrollBy(0, v / 7); find(); follow(); } raf = requestAnimationFrame(roll); }; roll();
    };
    /** The card takes the place of whichever one the pointer is over. It has to leave that one before the two can change back. */
    const find = () => {
      const g = drag.current!, under = document.elementsFromPoint(g.x, g.y).map(x => x.closest<HTMLElement>('[data-ref]')).find(x => x && x.dataset.ref !== g.ref), t = under?.dataset.ref ?? '';
      if (t !== g.over && performance.now() - g.at > 180) {
        g.over = t; const cats = latest.current.cats, to = cats.find(x => x.cards.some(c => c.ref === t)); if (t && to) { g.at = performance.now(); put(g.ref, to.id, to.cards.findIndex(c => c.ref === t)); return; }
        if (!t) { const box = [...document.querySelectorAll<HTMLElement>('.hub.edit [data-cat]')].find(x => { const r = x.getBoundingClientRect(); return g.y >= r.top && g.y <= r.bottom; }), c = cats.find(x => x.id === box?.dataset.cat); if (c && !c.cards.some(x => x.ref === g.ref)) { g.at = performance.now(); put(g.ref, c.id); } }
      }
    };
    const move = (m: PointerEvent) => {
      if (m.pointerId !== id) return;
      if (!drag.current) { const far = Math.hypot(m.clientX - sx, m.clientY - sy); if (touch) { if (far > 9) end(); return; } if (far < 6) return; start(); }
      const g = drag.current!; g.x = m.clientX; g.y = m.clientY; find(); follow();
    };
    const still = (t: TouchEvent) => { if (drag.current) t.preventDefault(); }, up = () => { const g = drag.current; if (!g && performance.now()) { end(); return; } end(); };
    const end = () => {
      clearTimeout(hold); cancelAnimationFrame(raf); removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', end); removeEventListener('touchmove', still);
      const g = drag.current; if (!g) return; drag.current = null; document.documentElement.classList.remove('dragging'); setHeld('');
      const x = sel(ref); if (x) { const from = x.style.translate; x.style.translate = ''; if (!calm()) x.animate([{ translate: from }, { translate: '0 0' }], { duration: 300, easing: EASE }); }
      addEventListener('click', c => { c.stopPropagation(); c.preventDefault(); }, { capture: true, once: true }); setTimeout(() => pick(ref), 0);
    };
    if (touch) hold = window.setTimeout(start, 240);
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', end); addEventListener('touchmove', still, { passive: false });
  };
  useEffect(() => () => document.documentElement.classList.remove('dragging'), []);

  const card = d.cats.flatMap(x => x.cards).find(x => x.ref === picked), cat = d.cats.find(x => x.cards.some(c => c.ref === picked)), at = cat?.cards.findIndex(c => c.ref === picked) ?? -1;
  const now = card && lay(cat!.cards, cols, d.look.style).at[at].size;
  const change = (l: CardLook) => set(o => ({ ...o, cats: o.cats.map(x => ({ ...x, cards: x.cards.map(c => c.ref === picked ? { ...c, look: { ...c.look, ...l } } : c) })) }));
  const move = (to: string, i?: number) => { put(picked, to, i); const c = d.cats.find(x => x.id === to)!; setSay(`${card!.title}, ${i === undefined ? 'last' : `number ${i + 1}`} in ${c.name}`); };
  // A press, a new size or a new place can put the card behind the bar or off the screen: the page goes with it, to where it is about to land.
  useEffect(() => {
    const r = picked && !drag.current && was.current.get(picked), bar = document.querySelector<HTMLElement>('.dk'); if (!r || !bar) return;
    const top = scrollY + 84, end = scrollY + bar.offsetTop - 20, by = r.top < top || r.height > end - top ? r.top - top : Math.max(0, r.bottom - end);
    if (Math.abs(by) > 1) scrollBy({ top: by, behavior: calm() ? 'auto' : 'smooth' });
  }, [picked, cat?.id, at, now]);
  return <>
    {d.look.photo && <img className="hub-photo" src={photoAt(d.look.photo)} alt="" />}
    {d.cats.map((x, i) => { const l = lay(x.cards, cols, d.look.style); return <section key={x.id} className="hub-cat" data-cat={x.id} aria-label={x.name}>
      <div className="hub-h"><input className="hub-cat-name" value={x.name} maxLength={40} aria-label="Category name" onChange={e => set(o => ({ ...o, cats: o.cats.map(y => y.id === x.id ? { ...y, name: e.target.value } : y) }))} />
        <div className="hub-cat-do"><button aria-label={`Move ${x.name} up`} disabled={!i} onClick={() => shift(i, -1)}><Ico d="M6 15l6-6 6 6" /></button><button aria-label={`Move ${x.name} down`} disabled={i === d.cats.length - 1} onClick={() => shift(i, 1)}><Ico d="M6 9l6 6 6-6" /></button>
          {d.cats.length > 1 && <button className="word" onClick={() => set(o => { const to = o.cats[i ? i - 1 : 1].id; return { ...o, cats: o.cats.filter(y => y.id !== x.id).map(y => y.id === to ? { ...y, cards: [...y.cards, ...x.cards] } : y) }; })}>Remove</button>}</div></div>
      <div className={`hub-grid ${l.own}`}>{x.cards.map((c, n) => <div key={c.ref} data-ref={c.ref} role="button" tabIndex={0} aria-pressed={picked === c.ref} aria-label={`${c.title}, ${n + 1} of ${x.cards.length} in ${x.name}`} className={`hub-card ${c.kind} ${l.at[n].cls} ${picked === c.ref ? 'on' : ''} ${held === c.ref ? 'held' : ''}`} style={l.at[n].spot && place(l.at[n].spot!)}
        onPointerDown={e => down(e, c.ref)} onContextMenu={e => e.preventDefault()} onClick={() => pick(picked === c.ref ? '' : c.ref)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(picked === c.ref ? '' : c.ref); } }}>{d.look.style === 'illustrated' ? <><Cover c={c} style={d.look.style} /><span className="hub-name"><b>{c.title}</b></span></> : <Face c={c} style={d.look.style} spot={l.at[n].spot} />}</div>)}
        {!x.cards.length && <p className="hub-drop">Drag something here</p>}</div></section>; })}
    <footer className="hub-end"><button className="hub-cat-new" onClick={() => set(o => ({ ...o, cats: [...o.cats, { id: `hc-${crypto.randomUUID().slice(0, 8)}`, name: 'New category', cards: [] }] }))}>Build a category</button></footer>
    {d.off.length > 0 && <section className="hub-gone" aria-label="Taken off this page"><h3>Taken off this page</h3>{d.off.map(c => <button key={c.ref} onClick={() => { put(c.ref, d.cats[0].id); pick(c.ref); }}>{c.title}<span>Put it back</span></button>)}</section>}
    <p className="sr-only" role="status">{say}</p>
    <Dock on={picked || 'page'} label={card ? card.title : 'The whole page'} close={card ? () => pick('') : undefined} done={done} stop={stop}
      tabs={card && cat ? [['size', 'Size'], ['style', 'Style'], ['place', 'Place & Remove']] as const : [['style', 'Style'], ['size', 'Layout'], ['place', 'Cleanup']] as const}
      tab={tab} setTab={setTab}
      removeAction={card && cat ? () => { set(o => ({ ...o, cats: o.cats.map(y => ({ ...y, cards: y.cards.filter(z => z.ref !== card.ref) })), off: [...o.off, card] })); pick(''); } : undefined}>
      {card && cat ? <>
        <div className={`dk-grp ${tab === 'size' ? 'show' : ''}`}><Part name="Size"><div className="dk-sizes">{SIZE.map(([s, l]) => <button key={s} aria-label={l} title={l} aria-pressed={now === s} onClick={() => change({ size: card.look?.size === s ? undefined : s })}><Shape s={s} /><span>{l}</span></button>)}</div></Part></div>
        <div className={`dk-grp ${tab === 'style' ? 'show' : ''}`}>
          {!card.cover && card.kind !== 'build' && <Part name="Colour"><Tones now={card.look?.tone} own={lookOf({ ...card, look: undefined })} set={tone => change({ tone })} /></Part>}
          {own && card.kind !== 'build' && <Part name="Picture"><Photos key={card.ref} now={card.look?.photo} set={photo => change({ photo })} plain={card.cover ? 'The tool itself' : 'Workspace style'} /></Part>}
          {card.kind === 'tool' && <Part name="The tool itself"><Link className="dk-link" to={`${card.to}?change=1`}>Say how it should change</Link></Part>}
        </div>
        <div className={`dk-grp ${tab === 'place' ? 'show' : ''}`}><Part name="Place"><div className="dk-place"><button aria-label="Earlier" title="Earlier" disabled={!at} onClick={() => move(cat.id, at - 1)}><Ico d="M14.5 5.5L8 12l6.5 6.5" /></button><button aria-label="Later" title="Later" disabled={at === cat.cards.length - 1} onClick={() => move(cat.id, at + 1)}><Ico d="M9.5 5.5L16 12l-6.5 6.5" /></button>
          <select aria-label="Category" value={cat.id} onChange={e => move(e.target.value)}>{d.cats.map(y => <option key={y.id} value={y.id}>{y.name || 'No name'}</option>)}</select>
          <button className="word dk-rm" onClick={() => { set(o => ({ ...o, cats: o.cats.map(y => ({ ...y, cards: y.cards.filter(z => z.ref !== card.ref) })), off: [...o.off, card] })); pick(''); }}>Remove from Home</button></div></Part></div>
      </> : <>
        <div className={`dk-grp ${tab === 'style' ? 'show' : ''}`}>
          <Part name="Card style"><div className="dk-two dk-seg">{STYLE.map(([s, l, title]) => <button key={s} title={title} aria-pressed={(d.look.style ?? 'clean') === s} onClick={() => set(o => ({ ...o, look: { ...o.look, style: s } }))}>{l}</button>)}</div></Part>
          <Part name="Brand accent"><div className="dk-tones dk-accents">
            {ACCENT_PRESETS.map(([hex, l]) => <button key={hex} className="dk-accent" style={{ '--f': hex } as React.CSSProperties} aria-label={l} title={l} aria-pressed={(d.look.accent ?? '').toUpperCase() === hex.toUpperCase()} onClick={() => set(o => ({ ...o, look: { ...o.look, accent: hex === o.look.accent ? undefined : hex } }))} />)}
            <label className="dk-hex" title="Custom brand color"><input type="color" value={d.look.accent || '#1B2FC4'} onChange={e => set(o => ({ ...o, look: { ...o.look, accent: e.target.value.toUpperCase() } }))} aria-label="Custom brand color" /><span>Custom</span></label>
          </div></Part>
          <Part name="Page colour"><div className="dk-tones">{PAPER.map(([p, l]) => <button key={p} className="dk-paper" data-p={p || 'plain'} aria-label={l} title={l} aria-pressed={(d.look.paper ?? '') === p} onClick={() => set(o => ({ ...o, look: { ...o.look, paper: p || undefined } }))} />)}</div></Part>
        </div>
        <div className={`dk-grp ${tab === 'size' ? 'show' : ''}`}>
          <Part name="Cards"><div className="dk-two"><button aria-pressed={!d.look.cards} onClick={() => set(o => ({ ...o, look: { ...o.look, cards: undefined } }))}>Large</button><button aria-pressed={d.look.cards === 'small'} onClick={() => set(o => ({ ...o, look: { ...o.look, cards: 'small' } }))}>Small</button></div></Part>
          <Part name="Density"><div className="dk-two">{DENSITY.map(([den, l]) => <button key={den} aria-pressed={(d.look.density ?? 'comfortable') === den} onClick={() => set(o => ({ ...o, look: { ...o.look, density: den } }))}>{l}</button>)}</div></Part>
          <Part name="Corners"><div className="dk-two">{CORNER.map(([cor, l]) => <button key={cor} aria-pressed={(d.look.corners ?? 'round') === cor} onClick={() => set(o => ({ ...o, look: { ...o.look, corners: cor } }))}>{l}</button>)}</div></Part>
        </div>
        <div className={`dk-grp ${tab === 'place' ? 'show' : ''}`}>
          <Part name="Empty screens"><button className="dk-pill" onClick={() => set(o => {
            const empty = o.cats.flatMap(x => x.cards).filter(c => c.kind === 'screen' && c.count === 0);
            if (!empty.length) return { ...o, look: { ...o.look, hideEmpty: !o.look.hideEmpty } };
            const ids = new Set(empty.map(c => c.ref));
            return { ...o, look: { ...o.look, hideEmpty: true }, cats: o.cats.map(x => ({ ...x, cards: x.cards.filter(c => !ids.has(c.ref)) })), off: [...o.off, ...empty.filter(c => !o.off.some(z => z.ref === c.ref))] };
          })}>{d.look.hideEmpty ? 'Auto-hiding empty screens (On)' : 'Hide empty screens'}</button></Part>
          {own && <Part name="Header photo"><Photos now={d.look.photo} set={photo => set(o => ({ ...o, look: { ...o.look, photo } }))} plain="None" /></Part>}
        </div>
      </>}
    </Dock>
  </>;
}
const Part = ({ name, children }: { name: string; children: ReactNode }) => <div className="dk-part" role="group" aria-label={name}><span>{name}</span>{children}</div>;
/** Over everything, at the bottom, where a thumb is. Tabbed and wrapped on phones so zero controls ever clip off-screen. */
function Dock({ on, label, close, done, stop, tabs, tab, setTab, removeAction, children }: { on: string; label: string; close?: () => void; done: () => Promise<unknown>; stop: () => void; tabs: readonly (readonly ['size' | 'style' | 'place', string])[]; tab: 'size' | 'style' | 'place'; setTab: (t: 'size' | 'style' | 'place') => void; removeAction?: () => void; children: ReactNode }) {
  const [busy, setBusy] = useState(false), row = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!close) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [close]);
  useEffect(() => { row.current?.scrollTo(0, 0); }, [on, tab]);
  return createPortal(<aside className="dk" aria-label="Edit layout">
    <header>{close && <button className="dk-back" aria-label="Back to the whole page" onClick={close}><Ico d="M14.5 5.5L8 12l6.5 6.5" /></button>}<b key={label}>{label}</b>{!close && <span>Press a card to change it, or drag it</span>}{removeAction && <button className="btn ghost dk-top-rm" onClick={removeAction}>Remove</button>}<button className="btn ghost" onClick={stop}>Cancel</button><button className="btn primary" disabled={busy} onClick={async () => { setBusy(true); await done(); setBusy(false); }}>Done</button></header>
    <div className="dk-tabs" role="tablist" aria-label="Options">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
    <div className="dk-in" key={on === 'page' ? 'page' : 'card'} ref={row}>{children}</div>
  </aside>, document.body);
}
function Tones({ now, own, set }: { now?: string; own: string; set: (t?: any) => void }) {
  return <div className="dk-tones">{TONE.map(([t, l]) => <button key={t} className={`hc-art ${t}`} aria-label={l} title={l} aria-pressed={(now ?? own) === t} onClick={() => set(t === own ? undefined : t)} />)}</div>;
}
/** One of their own pictures in place of what we draw. */
function Photos({ now, set, plain }: { now?: string; set: (id?: string) => void; plain: string }) {
  const { photos, load, add } = usePhotos(), [open, setOpen] = useState(!!now), [busy, setBusy] = useState(false), file = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open && !photos) load().catch(e => toastErr(e.message)); }, [open]);
  if (!open) return <div className="dk-two"><button aria-pressed>{plain}</button><button aria-pressed={false} onClick={() => setOpen(true)}>One of yours</button></div>;
  return <div className="dk-pics"><button className="plain" aria-pressed={!now} onClick={() => set()}>{plain}</button>{photos?.map(p => <button key={p.id} aria-label={p.name} aria-pressed={now === p.id} onClick={() => set(p.id)}><img src={photoAt(p.id)} alt="" loading="lazy" /></button>)}
    <button className="plain" disabled={busy} onClick={() => file.current!.click()}>{busy ? 'Adding' : 'Add one'}</button>
    <input ref={file} type="file" accept="image/*" hidden onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setBusy(true); try { const id = await add(f); if (id) set(id); } catch (x: any) { toastErr(x.message); } finally { setBusy(false); } }} /></div>;
}
