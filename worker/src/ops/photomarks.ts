// What was seen in one photo, and which of two comes first. Apart from photocheck.ts because agent-changes.ts needs it without the routes.
import { createHash } from 'node:crypto';
export const PROBLEMS: Record<string, string> = {
  cut_off: 'part of it is cut off', too_dark: 'too dark to see it properly', too_bright: 'washed out by the light', blurry: 'blurry', people: 'people in the way', others: 'other things in the way or right behind it', reflection: 'reflections hide it',
  too_far: 'too far away', tilted: 'tilted', date_stamp: 'a date or words printed on it', small: 'too small to show large' };
export interface Mark { file: string; file_id: string; name: string; record_id: string; title: string; sure: 'sure' | 'likely' | 'unsure'; because: string; shows: string; shot: string; score: number; problems: string[]; fix: string; plate: boolean; face: boolean; filed: boolean }
/** Best first. Of two as good, the one with nothing wrong, then by name so the order never jumps about. */
export const best = (a: Mark, b: Mark) => b.score - a.score || a.problems.length - b.problems.length || a.name.localeCompare(b.name);
/** What to call a record a person has to recognise. A title that is only a number ("TV-110") gets the first words on the record beside it. */
export function calledBy(title: string, fields: { key: string; type: string }[], data: Record<string, unknown>): string {
  if (/[a-z]{3,}/i.test(String(title).replace(/^[A-Z]{1,5}(?=[-\s]?\d)/, ''))) return title; const more = fields.filter(f => f.type === 'text').map(f => String(data[f.key] ?? '').trim()).find(v => v !== title && /[a-z]{3,}/i.test(v) && v.length <= 80); return more ? `${title} ${more}` : title;
}

/** A picture sent with a question, and what was seen in it. key says which picture it is, so nothing else can be saved in its place. */
export interface SentPic { n: number; key: string; shows: string; shot: string; score: number; problems: string[]; fix: string; plate: boolean; face: boolean }
export const keyOf = (dataUrl: string) => createHash('sha256').update(dataUrl).digest('hex');
/** keys: the pictures that came with the question, in the order they were sent. */
export function sentPics(raw: unknown, keys: string[]): SentPic[] {
  const no = (m: string) => Object.assign(new Error(m), { status: 400 }), s = (x: unknown, n: number) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, n), out: SentPic[] = [], list = Array.isArray(raw) ? raw : [];
  if (list.length && !keys.length) throw no('No pictures came with this question. Ask the person to send them with it.');
  for (const [i, x] of list.slice(0, 40).entries()) {
    const n = Number((x as any)?.n), at = (x as any)?.key ? i : n - 1; if (!Number.isInteger(n) || !keys[at]) throw no(`There is no picture ${s((x as any)?.n, 10) || 'with no number'}: ${keys.length} came with the question, counted from 1.`); if (out.some(p => p.n === n)) continue;
    out.push({ n, key: keys[at], shows: s((x as any).shows, 160), shot: s((x as any).shot, 40).toLowerCase(), score: Math.min(5, Math.max(1, Math.round(Number((x as any).score) || 3))), problems: [...new Set((Array.isArray((x as any).problems) ? (x as any).problems : []).map(String).filter((k: string) => k in PROBLEMS))].slice(0, 3) as string[], fix: s((x as any).fix, 240), plate: (x as any).plate === true, face: (x as any).face === true });
  }
  return out;
}
/** On the card: each picture small, and the ones to take again in plain words. */
export function picsLine(pics: SentPic[]) {
  const poor = pics.filter(p => p.score < 3 || p.problems.length);
  return { label: pics.length === 1 ? 'Picture' : 'Pictures', to: `${pics.length} kept on the record, best first.${poor.length ? ` ${poor.map(p => `Picture ${p.n}${p.shot ? ` (${p.shot})` : ''}: ${p.problems.map(k => PROBLEMS[k]).join(', ') || 'a weak one'}.${p.fix ? ` ${p.fix.replace(/\.?$/, '.')}` : ''}`).join(' ')}` : ''}`, pics: pics.map(p => ({ src: `sent:${p.n}`, alt: p.shot || p.shows || `Picture ${p.n}` })) };
}
