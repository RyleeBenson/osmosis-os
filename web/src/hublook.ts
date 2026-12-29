// How a page's cards sit when its owner has said how big they are (worker/src/ops/page.ts CardLook). Every card goes in the
// first place it fits, in the owner's order; a card nobody sized then widens over a gap beside it, so a row is never left open.
import { useEffect, useState } from 'react';
import { api } from './api';
import { sendFile } from './attach';
import { sized } from './lookkit';
import type { Card } from '../../worker/src/ops/hub';
import type { Corner, Density, PageLook, Paper, Size, Style, Tone } from '../../worker/src/ops/page';

export const TONE: [Tone, string][] = [['blue', 'Blue'], ['sky', 'Sky'], ['ink', 'Ink'], ['leaf', 'Leaf'], ['sand', 'Sand'], ['sun', 'Sun'], ['clay', 'Clay'], ['rose', 'Rose'], ['plum', 'Plum']];
export const PAPER: [Paper | '', string][] = [['', 'Plain'], ['mist', 'Mist'], ['cream', 'Cream'], ['mint', 'Mint'], ['blush', 'Blush'], ['stone', 'Stone']];
export const SIZE: [Size, string][] = [['small', 'Small'], ['wide', 'Wide'], ['big', 'Big'], ['full', 'Whole row']];
export const STYLE: [Style, string, string][] = [['clean', 'Clean UI', 'Crisp neutral cards with live previews and icons'], ['editorial', 'Editorial', 'Bold typography and minimal borders'], ['photo', 'Photo', 'Your own images fill the cards'], ['illustrated', 'Illustrated', 'Optional 3D object artwork pack']];
export const DENSITY: [Density, string][] = [['comfortable', 'Comfortable'], ['compact', 'Compact']];
export const CORNER: [Corner, string][] = [['round', 'Round'], ['crisp', 'Crisp'], ['square', 'Square']];
export const ACCENT_PRESETS: [string, string][] = [['#1B2FC4', 'Cobalt'], ['#0F172A', 'Slate'], ['#0F766E', 'Teal'], ['#15803D', 'Forest'], ['#B45309', 'Amber'], ['#9D174D', 'Berry']];

export interface Spot { cls: string; col: number; row: number; w: number; h: number }
type Sized = Pick<Card, 'cover' | 'look'>;
export function pack(xs: Sized[], cols: number): Spot[] {
  const taken: boolean[][] = [], free = (r: number, c: number, w: number, h: number) => { for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) if (taken[y]?.[x]) return false; return true; };
  const take = (s: Spot) => { for (let y = s.row; y < s.row + s.h; y++) { taken[y] ??= Array(cols).fill(false); for (let x = s.col; x < s.col + s.w; x++) taken[y][x] = true; } };
  const out = xs.map((x, i) => {
    const size = x.look?.size ?? (x.cover && !i && xs.length > 2 ? 'big' : 'small'), w = size === 'full' ? cols : size === 'small' ? 1 : 2, h = size === 'big' ? 2 : 1, s: Spot = { cls: '', col: 0, row: 0, w, h };
    for (let r = 0; ; r++) { const c = Array.from({ length: cols - w + 1 }, (_, k) => k).find(k => free(r, k, w, h)); if (c !== undefined) { s.row = r; s.col = c; break; } }
    take(s); return s;
  });
  // Only widen an explicitly-placed card into a gap beside a tall card; never balloon lone sparse cards into full-row banners.
  const whole = xs.map(x => x.look?.size ? x.look.size !== 'small' : !!x.cover);
  out.forEach((s, i) => { s.cls = `own ${s.h > 1 ? 'big' : ''} ${whole[i] ? 'p2' : 'p1'} ${whole[i] && (xs[i].cover || xs[i].look?.size === 'big') ? 'tall' : ''}`; });
  return out;
}
/** Keep every unsized card at a balanced, predictable width instead of stretching lone cards into giant empty banners.
 *  A lead built tool gets 2x2 only when it leads 3+ items; owners explicitly pick Wide / Big / Whole row for everything else. */
export function fit(xs: { cover?: string; look?: { size?: Size } }[], i: number) {
  if (xs.length === 4 && xs[0].cover && !xs.slice(1).some(x => x.cover)) return i ? 'r3' : 'lead';
  const sz = xs[i]?.look?.size;
  if (sz === 'big') return 'lead p2 tall';
  if (sz === 'full') return 'w3 p2';
  if (sz === 'wide') return 'w2 p2';
  if (xs[i]?.cover) return 'p2';
  return 'p1';
}
/** Laid out by the page itself until the owner has sized something in that category: the same on the page and while it is being changed.
 *  Only the drawn pictures (illustrated) keep one shape for every card; every other style goes by what is on them. */
export function lay(xs: Card[], cols: number, style: Style = 'clean'): { own: string; at: { cls: string; spot?: Spot; size: Size }[] } {
  if (style !== 'illustrated') return { own: `flow c${cols}`, at: flow(xs, cols).map((s, i) => ({ cls: s.cls, spot: s, size: xs[i].look?.size ?? (s.w >= cols ? 'full' : s.w > 1 ? s.h > 3 ? 'big' : 'wide' : 'small') })) };
  if (cols !== 3 || xs.some(x => x.look?.size)) return { own: `own c${cols}`, at: pack(xs, cols).map((s, i) => ({ cls: s.cls, spot: s, size: xs[i].look?.size ?? (s.h > 1 ? 'big' : s.w >= cols ? 'full' : s.w > 1 ? 'wide' : 'small') })) };
  return { own: '', at: xs.map((_, i) => { const cls = fit(xs, i); return { cls, size: /lead/.test(cls) ? 'big' : /w3/.test(cls) ? 'full' : /w2/.test(cls) ? 'wide' : 'small' }; }) };
}

// ---------------- a card is as tall as what is on it ----------------
// One step is a short card: a name and what it is for. Three rows of records take two, five rows or a tool take three.
export const picture = (c: Card) => c.kind === 'build' ? c.pic ?? '' : c.look?.photo || c.cover || '';
/** How many of its own records a card has to show. What is on a dashboard, and what a linked service can do, is said in a line. */
export const rowsOf = (c: Card) => ['dash', 'view', 'conn', 'build'].includes(c.kind) ? 0 : c.peek?.length ?? 0;
/** The rows that fit on a card this tall. */
export const room = (h: number) => h < 3 ? 3 : h === 3 ? 5 : Math.floor((h * 116 - 82) / 46);
function tall(c: Card, w: number) {
  const size = c.look?.size, n = rowsOf(c);
  if (picture(c)) return size === 'big' ? 6 : size === 'full' ? 4 : 3;
  if (n < 2) return 1;   // nothing in it, or one thing, takes one line whatever size it was given, and grows once there is more
  if (size === 'big') { let h = 2; while (h < 6 && room(h) < n) h++; return h; }
  return Math.ceil(n / w) <= 3 ? 2 : 3;
}
/** Every card in the first place it fits, in the owner's order. A tool that comes first, before others, is the large one, as tall as
 *  leaves the fewest holes beside it. */
export function flow(xs: Card[], cols: number): Spot[] {
  const lead = xs.length > 2 && xs[0].cover && !xs[0].look?.size ? 0 : xs.findIndex(x => x.look?.size === 'big' && !!picture(x));
  let best: Spot[] = [], least = Infinity;
  for (const h of lead < 0 ? [0] : [6, 5, 4, 3]) { const at = settle(xs, cols, lead, h), rows = Math.max(0, ...at.map(s => s.row + s.h)), holes = rows * cols - at.reduce((n, s) => n + s.w * s.h, 0); if (holes < least) { least = holes; best = at; } }
  return best;
}
function settle(xs: Card[], cols: number, lead: number, leadH: number): Spot[] {
  const taken = new Set<number>(), at = (r: number, c: number) => r * cols + c;
  const free = (r: number, c: number, w: number, h: number) => { if (c + w > cols) return false; for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) if (taken.has(at(y, x))) return false; return true; };
  const take = (r: number, c: number, w: number, h: number) => { for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) taken.add(at(y, x)); };
  const out = xs.map((x, i) => {
    const size = x.look?.size, w = Math.min(cols, i === lead ? 2 : size === 'full' ? cols : size === 'wide' || size === 'big' ? 2 : 1), h = i === lead ? leadH : tall(x, w);
    for (let r = 0; ; r++) for (let c = 0; c + w <= cols; c++) if (free(r, c, w, h)) { take(r, c, w, h); return { cls: '', row: r, col: c, w, h }; }
  });
  const end = Math.max(0, ...out.map(s => s.row + s.h));
  // What is left over goes to the cards that have more to show: a tool beside a gap widens over it, a longer list or a tool above one comes down.
  out.forEach((s, i) => { if (picture(xs[i]) && !xs[i].look?.size && s.w === 1 && free(s.row, s.col + 1, 1, s.h)) { take(s.row, s.col + 1, 1, s.h); s.w = 2; } });
  out.forEach((s, i) => { const most = picture(xs[i]) ? 2 : rowsOf(xs[i]) > room(s.h) * s.w ? 1 : 0; for (let k = 0; k < most && s.row + s.h < end && free(s.row + s.h, s.col, s.w, 1); k++) { take(s.row + s.h, s.col, s.w, 1); s.h++; } });
  out.forEach((s, i) => { s.cls = `${s.w > 1 ? 'hf-broad' : ''} ${picture(xs[i]) ? 'hf-seen' : rowsOf(xs[i]) > 1 ? 'hf-listed' : 'hf-brief'}`; });
  return out;
}
export const place = (s: Spot) => ({ '--gc': `${s.col + 1} / span ${s.w}`, '--gr': `${s.row + 1} / span ${s.h}` }) as React.CSSProperties;
export const colsOf = (l?: PageLook) => l?.cards === 'small' ? 4 : 3;
export const photoAt = (id: string) => `/api/ops/files/items/${id}/file`;

/** The colour of the page behind the cards, on every screen that has none of its own. */
export function usePaper(paper: string | undefined) {
  // The page and the panel that changes it both say one ('' is plain): the last to speak wins, and what was there before comes back after it.
  useEffect(() => { if (paper === undefined) return; const mine = { paper }; papers.push(mine); show(); return () => { papers.splice(papers.indexOf(mine), 1); show(); }; }, [paper]);
}
const papers: { paper: string }[] = [], show = () => { const h = document.documentElement, x = papers[papers.length - 1]; if (x?.paper) h.dataset.paper = x.paper; else delete h.dataset.paper; };

/** Apply the company's unified visual design tokens (style, accent hex, density, corners) across the workspace. */
export function useHubLook(look?: PageLook) {
  useEffect(() => {
    const h = document.documentElement;
    const style = look?.style ?? 'clean';
    const density = look?.density ?? 'comfortable';
    const corners = look?.corners ?? 'round';
    const accent = look?.accent && /^#[0-9a-f]{6}$/i.test(look.accent) ? look.accent : '';
    h.dataset.hubStyle = style;
    h.dataset.density = density;
    h.dataset.corners = corners;
    if (accent) {
      h.dataset.accent = '';
      h.style.setProperty('--ws-accent', accent);
      h.style.setProperty('--accent', accent);
      h.style.setProperty('--g-tint', accent);
    } else {
      delete h.dataset.accent;
      h.style.removeProperty('--ws-accent');
      h.style.removeProperty('--accent');
      h.style.removeProperty('--g-tint');
    }
    return () => {
      delete h.dataset.hubStyle;
      delete h.dataset.density;
      delete h.dataset.corners;
      delete h.dataset.accent;
      h.style.removeProperty('--ws-accent');
      h.style.removeProperty('--accent');
      h.style.removeProperty('--g-tint');
    };
  }, [look?.style, look?.density, look?.corners, look?.accent]);
}

/** The company's own pictures, from the folder the whole team can open (worker/src/ops/ourlook.ts). */
export function usePhotos() {
  const [photos, setPhotos] = useState<{ id: string; name: string }[] | null>(null), load = () => api('/api/ops/our-look').then(x => { setPhotos(x.photos); return x.photos as { id: string; name: string }[]; });
  const add = async (f: File) => { const { id } = await api<{ id: string }>('/api/ops/our-look/folder', { method: 'POST', json: { kind: 'photos' } }); await putPicture(id, f); return (await load())[0]?.id; };
  return { photos, load, add };
}
/** A picture into one of our folders, no larger than a screen will ever show it. */
export async function putPicture(folder: string, f: File) {
  const b = await sized(f, 2400), name = `${f.name.replace(/\.[a-z0-9]{1,5}$/i, '') || 'Picture'}.${b.type === 'image/png' ? 'png' : 'jpg'}`, up = await sendFile(new File([b], name, { type: b.type }), () => true, () => {});
  await api(`/api/ops/files/folders/${folder}/files`, { method: 'POST', json: { files: [{ kind: 'file', upload: up, name }] } });
}
