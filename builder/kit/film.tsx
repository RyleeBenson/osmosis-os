// Whole finished videos made in code: an ad, a trailer, an explainer. A film draws any moment of itself on a canvas from
// the time alone, so the same drawing plays on screen, is written to an MP4 frame by frame, and can be watched by the builder
// (watch.mjs). Everything happens in the person's own browser: no server, no upload, nothing to pay for each video.
import { useEffect, useRef, useState } from 'react';
import { AudioBufferSource, BlobSource, BufferTarget, CanvasSink, CanvasSource, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec, Input, MP4, Mp4OutputFormat, Output, QTFF, WEBM, WebMOutputFormat, type WrappedCanvas } from 'mediabunny';
import { ops } from 'ops';
import type { Font } from './fonts';

// ---------------- what a film is ----------------
export type ShapeName = 'tall' | 'wide';
/** The size a film is drawn in. Draw in these units; the kit scales them. */
export const SHAPES: Record<ShapeName, { w: number; h: number; says: string }> = { tall: { w: 1080, h: 1920, says: 'Tall, 9:16' }, wide: { w: 1920, h: 1080, says: 'Wide, 16:9' } };
export type G = CanvasRenderingContext2D;
export interface Stage {
  g: G; /** Seconds since the film began. */ t: number; w: number; h: number; /** True in 9:16. Lay each shape out by itself. */ tall: boolean;
  /** Seconds since this scene began. */ at: number; /** 0 to 1 through this scene. */ p: number; /** How long this scene is. */ len: number;
  /** A picture from film.pics, or null while it is missing. */ pic: (name: string) => CanvasImageSource & { width: number; height: number } | null;
  /** The frame of film.clips[name] that belongs to this moment, or null outside its time. */ clip: (name: string) => HTMLCanvasElement | OffscreenCanvas | null;
}
export interface Scene { name: string; from: number; to: number; /** What happens and what it causes next, in one sentence. */ says: string; draw: (s: Stage) => void }
/** A piece of video on the film's own time: shown from `from` to `to` (film seconds), starting `start` seconds into the clip. */
export interface Clip { video?: Blob | null; /** One of the owner's own files: 'video1'. */ file?: string; from: number; to: number; start?: number; speed?: number }
export interface Film {
  title: string; seconds: number; /** Colour behind everything. */ back: string;
  /** The story in one sentence, as a stranger would tell it after watching. */ story: string;
  /** In time order. They may overlap for a passage from one to the next; later ones draw on top. */ scenes: Scene[];
  /** Drawn over every scene, for something that lives through the whole film. */ over?: (s: Stage) => void;
  sound: (d: Desk) => void; fonts?: Font[]; /** name to data: address. */ pics?: Record<string, string>; clips?: Record<string, Clip>;
  /** The owner's own files the sound plays from: 'sound1', or 'video1' for what is heard in it. */ sounds?: string[]; /** Filled in by the kit. */ heard?: Record<string, AudioBuffer>;
  /** Frames a second in the video file: 30 or 60. */ fps?: 30 | 60;
  /** Only when they asked for this one shape and not the other: the room opens on it and makes that one. */ shape?: ShapeName;
}
export const film = (f: Film) => f;

// ---------------- motion ----------------
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export type Ease = (x: number) => number;
export const ease = {
  line: (x => x) as Ease, in: (x => x * x * x) as Ease, out: (x => 1 - (1 - x) ** 3) as Ease, both: (x => x < .5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2) as Ease,
  /** Fast away, long soft landing. */ snap: (x => x >= 1 ? 1 : 1 - 2 ** (-10 * x)) as Ease,
  /** Pulls back first, then goes. */ windup: (x => 2.7 * x ** 3 - 1.7 * x * x) as Ease,
  /** Goes a little past and settles. */ over: (x => 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2) as Ease,
};
/** From a to b between two moments, held before and after. */
export const go = (t: number, from: number, to: number, a = 0, b = 1, e: Ease = ease.both) => mix(a, b, e(clamp((t - from) / Math.max(1e-6, to - from))));
/** Through several values: [[0, 0], [1.2, 300], [2, 280, ease.out]]. The ease belongs to the way into that value. */
export const keys = (t: number, ks: [number, number, Ease?][]) => { if (t <= ks[0][0]) return ks[0][1]; for (let i = 1; i < ks.length; i++) if (t < ks[i][0]) return go(t, ks[i - 1][0], ks[i][0], ks[i - 1][1], ks[i][1], ks[i][2] ?? ease.both); return ks[ks.length - 1][1]; };
/** A push that settles like something with weight. x: seconds since the push. damp 1 has no bounce, 0.4 wobbles. */
export const spring = (x: number, o: { speed?: number; damp?: number } = {}) => { if (x <= 0) return 0; const w = (o.speed ?? 2.4) * Math.PI * 2, z = clamp(o.damp ?? .7, .05, 1); if (z >= 1) return 1 - Math.exp(-w * x) * (1 + w * x); const d = w * Math.sqrt(1 - z * z); return 1 - Math.exp(-z * w * x) * (Math.cos(d * x) + z * w / d * Math.sin(d * x)); };
/** The same number for the same seed, always: 0 to 1. Never Math.random or Date here, or frames would not match. */
export const rand = (seed: number) => { let x = Math.imul((seed * 1000 | 0) ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; };
/** Smooth wandering between -1 and 1, for breathing, drift and hand-held movement. */
export const drift = (t: number, seed = 0) => { const i = Math.floor(t), f = t - i, s = f * f * (3 - 2 * f); return mix(rand(i + seed * 57.3), rand(i + 1 + seed * 57.3), s) * 2 - 1; };
/** A colour part way between two #rrggbb colours. */
export const blend = (a: string, b: string, k: number) => { const n = (s: string) => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)), x = n(a), y = n(b); return `rgb(${x.map((v, i) => Math.round(mix(v, y[i], clamp(k)))).join(' ')})`; };

// ---------------- drawing ----------------
/** Draw with the origin moved, turned and scaled; put back afterwards. */
export function at(g: G, o: { x?: number; y?: number; turn?: number; scale?: number; sx?: number; sy?: number; alpha?: number }, draw: () => void) {
  g.save(); g.translate(o.x ?? 0, o.y ?? 0); if (o.turn) g.rotate(o.turn); g.scale((o.scale ?? 1) * (o.sx ?? 1), (o.scale ?? 1) * (o.sy ?? 1)); if (o.alpha !== undefined) g.globalAlpha *= clamp(o.alpha);
  try { if ((o.scale ?? 1) !== 0 && o.alpha !== 0) draw(); } finally { g.restore(); }
}
/** A camera over a bigger world: x, y is the world point in the middle of the picture. */
export function camera(s: Stage, o: { x: number; y: number; zoom?: number; turn?: number }, draw: () => void) { const g = s.g; g.save(); g.translate(s.w / 2, s.h / 2); g.scale(o.zoom ?? 1, o.zoom ?? 1); g.rotate(-(o.turn ?? 0)); g.translate(-o.x, -o.y); try { draw(); } finally { g.restore(); } }
export interface Paint { fill?: string | CanvasGradient | CanvasPattern; line?: string | CanvasGradient; width?: number; cap?: CanvasLineCap; shadow?: { colour: string; blur: number; x?: number; y?: number } }
function lay(g: G, p: Paint, fill: () => void, line: () => void) {
  g.save(); if (p.shadow) { const k = Math.hypot(g.getTransform().a, g.getTransform().b); g.shadowColor = p.shadow.colour; g.shadowBlur = p.shadow.blur * k; g.shadowOffsetX = (p.shadow.x ?? 0) * k; g.shadowOffsetY = (p.shadow.y ?? 0) * k; }
  if (p.fill) { g.fillStyle = p.fill; fill(); g.shadowColor = 'transparent'; } if (p.line) { g.strokeStyle = p.line; g.lineWidth = p.width ?? 4; g.lineCap = p.cap ?? 'round'; g.lineJoin = 'round'; line(); } g.restore();
}
export function box(g: G, x: number, y: number, w: number, h: number, r: number, p: Paint) { const q = new Path2D(); q.roundRect(x, y, w, h, Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2))); lay(g, p, () => g.fill(q), () => g.stroke(q)); }
export function circle(g: G, x: number, y: number, r: number, p: Paint) { const q = new Path2D(); q.arc(x, y, Math.max(0, r), 0, Math.PI * 2); lay(g, p, () => g.fill(q), () => g.stroke(q)); }
const paths = new Map<string, { q: Path2D; long: number }>();
/** A shape written as an SVG path. drawn: 0 to 1 draws its line on, like a pen. */
export function path(g: G, d: string, p: Paint & { drawn?: number }) {
  let x = paths.get(d); if (!x) { const e = document.createElementNS('http://www.w3.org/2000/svg', 'path'); e.setAttribute('d', d); paths.set(d, x = { q: new Path2D(d), long: e.getTotalLength() }); }
  const k = clamp(p.drawn ?? 1); if (k <= 0 && !p.fill) return;
  lay(g, p, () => g.fill(x.q), () => { if (k < 1) { if (k <= 0) return; g.setLineDash([x.long * k, x.long * 2]); } g.stroke(x.q); });
}
/** A picture or clip that fills a box and keeps its proportions. */
export function cover(g: G, im: (CanvasImageSource & { width: any; height: any }) | null, x: number, y: number, w: number, h: number, o: { r?: number; zoom?: number; px?: number; py?: number } = {}) {
  if (!im) return; const iw = Number(im.width), ih = Number(im.height); if (!iw || !ih) return; const k = Math.max(w / iw, h / ih) * (o.zoom ?? 1), dw = iw * k, dh = ih * k, px = clamp(o.px ?? .5), py = clamp(o.py ?? .5);
  g.save(); g.beginPath(); g.roundRect(x, y, w, h, o.r ?? 0); g.clip();
  // Only the part that shows is drawn, so watch.mjs can tell what the box cuts off.
  if (dw >= w && dh >= h) g.drawImage(im, (dw - w) * px / k, (dh - h) * py / k, w / k, h / k, x, y, w, h); else g.drawImage(im, x + (w - dw) * px, y + (h - dh) * py, dw, dh); g.restore();
}
export interface Area { x: number; y: number; w: number; h: number }
/** The size a picture really has. The builder watches with smaller copies; the finished video has the original. */
const real = new WeakMap<object, { w: number; h: number }>();
/** The most a picture may be blown up before it looks soft: half again its own pixels. */
export const SHARP = 1.5;
/** A close-up of a screenshot or a document that never cuts a word: the whole picture stays in the frame and fades back while one
 *  part of it (as shares of the picture, 0 to 1) comes forward whole, as a card. k 0: only the picture. k 1: the card up front.
 *  Returns where the card is now, so words can go beside it. */
export function lift(s: Stage, name: string, part: Area, k: number, o: { /** Where the whole picture sits. */ whole?: Area; /** The room the card may fill. */ to?: Area; r?: number; /** What it fades into. */ back?: string } = {}): Area | null {
  const im = s.pic(name); if (!im) return null; const g = s.g, iw = im.width, ih = im.height, own = real.get(im) ?? { w: iw, h: ih }, room: Area = { x: s.w * .05, y: s.h * .06, w: s.w * .9, h: s.h * .88 }, A = o.whole ?? room, B = o.to ?? room, q = clamp(k);
  const px = clamp(part.x), py = clamp(part.y), pw = clamp(part.w, .01, 1 - px), ph = clamp(part.h, .01, 1 - py), fit = Math.min(A.w / iw, A.h / ih), W = iw * fit, H = ih * fit, X = A.x + (A.w - W) / 2, Y = A.y + (A.h - H) / 2;
  const from = { x: X + W * px, y: Y + H * py, w: W * pw, h: H * ph }, w1 = Math.max(from.w, Math.min(B.w, B.h * from.w / from.h, own.w * pw * SHARP)), k1 = Math.min(1, B.w / w1, B.h / (w1 * from.h / from.w)), w = from.w * (w1 * k1 / from.w) ** q, h = w * from.h / from.w;
  const x = mix(from.x + from.w / 2, B.x + B.w / 2, q) - w / 2, y = mix(from.y + from.h / 2, B.y + B.h / 2, q) - h / 2, r = Math.min(o.r ?? 22, h / 2) * q;
  g.drawImage(im, X, Y, W, H); if (q <= 0) return from;
  g.save(); g.globalAlpha *= .9 * Math.min(1, q * 1.6); g.fillStyle = o.back ?? '#0b0b12'; g.fillRect(0, 0, s.w, s.h); g.restore();
  box(g, x, y, w, h, r, { fill: '#ffffff', shadow: { colour: `rgba(0,0,0,${.45 * q})`, blur: 60 * q, y: 24 * q } });
  g.save(); g.beginPath(); g.roundRect(x, y, w, h, r); g.clip(); g.drawImage(im, iw * px, ih * py, iw * pw, ih * ph, x, y, w, h); g.restore(); return { x, y, w, h };
}
export interface Type { x: number; y: number; size: number; font?: Font | string; weight?: number; fill?: string | CanvasGradient; align?: 'left' | 'center' | 'right'; /** Widest it may be. Longer words go on more lines; one long word gets smaller. */ max?: number; /** Line height as a share of size. */ line?: number; /** Space between letters as a share of size, such as -0.03. */ track?: number; outline?: { colour: string; width: number } }
const family = (f?: Font | string) => `"${typeof f === 'string' ? f : f?.name ?? 'Inter Variable'}", "Inter Variable", Inter, sans-serif`;
const setType = (g: G, o: Type, size: number) => { g.font = `${o.weight ?? (typeof o.font === 'object' ? o.font.weight : 600)} ${size}px ${family(o.font)}`; (g as any).letterSpacing = `${(o.track ?? 0) * size}px`; g.textBaseline = 'alphabetic'; };
function setLines(g: G, s: string, o: Type) {
  let size = o.size; setType(g, o, size); const words = s.split('\n').map(l => l.split(' ')), long = Math.max(...words.flat().map(w => g.measureText(w).width));
  if (o.max && long > o.max) { size *= o.max / long; setType(g, o, size); }
  const lines: string[] = []; for (const para of words) { let l = ''; for (const w of para) { const next = l ? `${l} ${w}` : w; if (o.max && l && g.measureText(next).width > o.max + .5) { lines.push(l); l = w; } else l = next; } lines.push(l); }
  return { size, lines, step: size * (o.line ?? 1.08) };
}
/** How big words will be, before drawing them. */
export function measure(g: G, s: string, o: Type) { g.save(); const l = setLines(g, s, o), w = Math.max(...l.lines.map(x => g.measureText(x).width)); g.restore(); return { w, h: l.size * .74 + (l.lines.length - 1) * l.step, size: l.size, lines: l.lines.length, step: l.step }; }
// The builder's own watching (watch.mjs) reads which words are up, where and how big.
const told = (g: G, s: string, x: number, y: number, w: number, h: number, size: number) => { const list = (globalThis as any).__words; if (!list || !s.trim()) return; const m = g.getTransform(), c = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([a, b]) => [m.a * a + m.c * b + m.e, m.b * a + m.d * b + m.f]), X = c.map(q => q[0]), Y = c.map(q => q[1]); list.push({ s: s.trim(), x: Math.min(...X), y: Math.min(...Y), w: Math.max(...X) - Math.min(...X), h: Math.max(...Y) - Math.min(...Y), size: size * Math.hypot(m.c, m.d), alpha: g.globalAlpha }); };
/** Words. y is the foot of the first line. Returns how tall the lot is. */
export function text(g: G, s: string, o: Type) { return letters(g, s, o); }
export interface LetterMove { x?: number; y?: number; turn?: number; scale?: number; alpha?: number; fill?: string }
/** Words whose letters (or whole words) each move by themselves: move(i, n) says how far from its place each one is. */
export function letters(g: G, s: string, o: Type, move?: (i: number, n: number) => LetterMove, by: 'letter' | 'word' = 'letter') {
  g.save(); const l = setLines(g, s, o), al = o.align ?? 'left'; g.textAlign = 'left'; let i = 0;
  const parts = l.lines.map(x => by === 'word' ? x.split(/(?<= )/) : [...x]), n = parts.flat().filter(x => x.trim()).length, wide = l.lines.map(x => g.measureText(x).width);
  const boxW = Math.max(...wide); let shown = 0;
  const put = (x: string, px: number, py: number, fill?: string) => { if (o.outline) { g.strokeStyle = o.outline.colour; g.lineWidth = o.outline.width * 2; g.lineJoin = 'round'; g.strokeText(x, px, py); } g.fillStyle = fill ?? o.fill ?? '#ffffff'; g.fillText(x, px, py); };
  const kit = (globalThis as any); kit.__kit = true;
  l.lines.forEach((ln, k) => {
    const x0 = o.x - (al === 'center' ? wide[k] / 2 : al === 'right' ? wide[k] : 0), y = o.y + k * l.step;
    if (!move) { put(ln, x0, y); return; }
    let run = ''; for (const c of parts[k]) {
      const x = x0 + g.measureText(run + c).width - g.measureText(c).width; run += c; if (!c.trim()) continue; const m = move(i++, n), w = g.measureText(c).width; if (m.alpha !== undefined && m.alpha <= 0 || m.scale === 0) continue; shown += m.alpha ?? 1;
      g.save(); g.translate(x + w / 2 + (m.x ?? 0), y - l.size * .35 + (m.y ?? 0)); if (m.turn) g.rotate(m.turn); if (m.scale !== undefined) g.scale(m.scale, m.scale); if (m.alpha !== undefined) g.globalAlpha *= clamp(m.alpha); put(c, -w / 2, l.size * .35, m.fill); g.restore();
    }
  });
  kit.__kit = false; const h = l.size * .74 + (l.lines.length - 1) * l.step, left = o.x - (al === 'center' ? boxW / 2 : al === 'right' ? boxW : 0);
  if (!move || shown > n * .6) told(g, l.lines.join(' '), left, o.y - l.size * .74, boxW, h, l.size);
  g.restore(); return { w: boxW, h, size: l.size, lines: l.lines.length };
}

// ---------------- sound ----------------
const hz = (n: number | string) => { if (typeof n === 'number') return n; const m = /^([A-G])([#b]?)(-?\d)$/.exec(n); if (!m) throw new Error(`"${n}" is not a note. Write C4, F#3 or Bb2.`); return 440 * 2 ** (({ C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 } as any)[m[1]] / 12 + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) / 12 + Number(m[3]) - 4); };
export interface Tone { at: number; /** 'C4' or a frequency. */ note: number | string; len: number; wave?: OscillatorType; gain?: number; attack?: number; release?: number; /** Low-pass, in Hz. */ cutoff?: number; /** Slide to this note. */ to?: number | string; /** -1 left to 1 right. */ pan?: number; /** Extra voices slightly apart, for width. */ wide?: number; /** 0 to 1 into the room. */ room?: number }
/** The sound desk. Everything is made here from nothing, placed at exact film seconds; the kit sets the loudness at the end. */
export class Desk {
  readonly out: GainNode; private wet: GainNode; private hiss: AudioBuffer;
  constructor(readonly ctx: OfflineAudioContext, readonly seconds: number, private heard: Record<string, AudioBuffer> = {}) {
    this.out = ctx.createGain(); this.out.connect(ctx.destination); this.wet = ctx.createGain(); const r = ctx.createConvolver(), im = ctx.createBuffer(2, ctx.sampleRate * 1.8, ctx.sampleRate); for (let c = 0; c < 2; c++) { const d = im.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (rand(i / 1000 + c * 9000) * 2 - 1) * (1 - i / d.length) ** 3; } r.buffer = im; this.wet.connect(r); const back = ctx.createGain(); back.gain.value = .35; r.connect(back); back.connect(this.out);
    this.hiss = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const h = this.hiss.getChannelData(0); for (let i = 0; i < h.length; i++) h[i] = rand(i / 1000 + 77) * 2 - 1;
  }
  private send(n: AudioNode, pan = 0, room = 0) { const p = this.ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); n.connect(p); p.connect(this.out); if (room) { const s = this.ctx.createGain(); s.gain.value = room; p.connect(s); s.connect(this.wet); } }
  private shape(at: number, len: number, gain: number, attack: number, release: number) { const g = this.ctx.createGain(), a = Math.max(0, at); g.gain.setValueAtTime(0, 0); g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(gain, a + attack); g.gain.setValueAtTime(gain, a + Math.max(attack, len)); g.gain.exponentialRampToValueAtTime(.0001, a + Math.max(attack, len) + release); return g; }
  tone(o: Tone) { const { ctx } = this, at = Math.max(0, o.at), rel = o.release ?? .15, n = 1 + Math.round(o.wide ?? 0), g = this.shape(at, o.len, (o.gain ?? .2) / Math.sqrt(n), o.attack ?? .008, rel); let last: AudioNode = g; if (o.cutoff) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.cutoff; g.connect(f); last = f; } for (let i = 0; i < n; i++) { const s = ctx.createOscillator(); s.type = o.wave ?? 'triangle'; s.frequency.setValueAtTime(hz(o.note), at); if (o.to !== undefined) s.frequency.exponentialRampToValueAtTime(hz(o.to), at + o.len); s.detune.value = n > 1 ? (i / (n - 1) - .5) * 24 : 0; s.connect(g); s.start(at); s.stop(at + o.len + rel + .05); } this.send(last, o.pan, o.room); }
  chord(notes: (number | string)[], o: Omit<Tone, 'note'>) { notes.forEach((note, i) => this.tone({ ...o, note, gain: (o.gain ?? .2) / Math.sqrt(notes.length), pan: (o.pan ?? 0) + (notes.length > 1 ? (i / (notes.length - 1) - .5) * .6 : 0) })); }
  /** Filtered noise: wind, cloth, a sweep. from and to are the filter's Hz. */
  noise(o: { at: number; len: number; gain?: number; from?: number; to?: number; kind?: BiquadFilterType; q?: number; attack?: number; release?: number; pan?: number; room?: number }) { const { ctx } = this, at = Math.max(0, o.at), s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = this.shape(at, o.len, o.gain ?? .2, o.attack ?? .005, o.release ?? .08); s.buffer = this.hiss; s.loop = true; f.type = o.kind ?? 'bandpass'; f.Q.value = o.q ?? 1; f.frequency.setValueAtTime(o.from ?? 2000, at); f.frequency.exponentialRampToValueAtTime(o.to ?? o.from ?? 2000, at + o.len); s.connect(f); f.connect(g); s.start(at, (at * 7.3) % 1.5); s.stop(at + o.len + (o.release ?? .08) + .05); this.send(g, o.pan, o.room); }
  kick(at: number, gain = .8) { this.tone({ at, note: 140, to: 42, len: .14, wave: 'sine', gain, attack: .002, release: .16 }); this.noise({ at, len: .008, gain: gain * .25, from: 3000 }); }
  snare(at: number, gain = .4) { this.noise({ at, len: .05, gain, from: 1900, q: .6, release: .14, room: .15 }); this.tone({ at, note: 210, to: 150, len: .05, gain: gain * .5, release: .08 }); }
  hat(at: number, gain = .12) { this.noise({ at, len: .015, gain, from: 8500, kind: 'highpass', release: .04 }); }
  /** Something flying past. The loudest point is at + len * 0.6. */
  whoosh(at: number, len = .5, gain = .3) { this.noise({ at, len: len * .6, gain, from: 300, to: 2600, q: .8, attack: len * .55, release: len * .4, pan: -.3, room: .2 }); }
  /** A heavy landing. */
  hit(at: number, gain = .8) { this.tone({ at, note: 95, to: 32, len: .3, wave: 'sine', gain, attack: .002, release: .5, room: .2 }); this.noise({ at, len: .03, gain: gain * .5, from: 900, q: .5, release: .2, room: .4 }); }
  tick(at: number, gain = .15) { this.noise({ at, len: .004, gain, from: 4200, q: 3, release: .02 }); }
  pop(at: number, gain = .3) { this.tone({ at, note: 320, to: 900, len: .045, wave: 'sine', gain, attack: .002, release: .05 }); }
  /** One of the owner's own recordings, named in film.sounds. from is where in the recording it starts; len is film seconds. */
  play(name: string, o: { at: number; len?: number; from?: number; gain?: number; speed?: number; fadeIn?: number; fadeOut?: number; pan?: number; room?: number }) {
    const b = this.heard[name]; if (!b) throw new Error(`There is no sound called "${name}". Name it in film.sounds first.`);
    const { ctx } = this, late = Math.max(0, -o.at), at = Math.max(0, o.at), speed = o.speed ?? 1, from = Math.max(0, o.from ?? 0) + late * speed, len = Math.min((o.len ?? Infinity) - late, (b.duration - from) / speed, this.seconds - at); if (!(len > 0)) return;
    const s = ctx.createBufferSource(), g = ctx.createGain(), gain = o.gain ?? .8, up = Math.min(len / 2, Math.max(.005, o.fadeIn ?? .01)), down = Math.min(len / 2, Math.max(.005, o.fadeOut ?? .05)); s.buffer = b; s.playbackRate.value = speed;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(gain, at + up); g.gain.setValueAtTime(gain, at + len - down); g.gain.linearRampToValueAtTime(0, at + len); s.connect(g); s.start(at, from); s.stop(at + len); this.send(g, o.pan, o.room);
  }
  /** Something building towards a moment. Ends at `to`. */
  rise(from: number, to: number, gain = .25) { this.noise({ at: from, len: to - from, gain, from: 200, to: 6000, q: 1.2, attack: (to - from) * .95, release: .03 }); this.tone({ at: from, note: 90, to: 360, len: to - from, wave: 'sawtooth', gain: gain * .3, attack: (to - from) * .9, release: .03, cutoff: 1400 }); }
}
/** Loudness the way broadcasters measure it (ITU-R BS.1770), in LUFS. -Infinity for silence. */
export function loudness(ch: Float32Array[], rate: number) {
  const K = ch.map(d => { const o = new Float64Array(d.length); let a1 = 0, a2 = 0, b1 = 0, b2 = 0, c1 = 0, c2 = 0, e1 = 0, e2 = 0; for (let i = 0; i < d.length; i++) { const x = d[i], y = 1.53512485958697 * x - 2.69169618940638 * a1 + 1.19839281085285 * a2 + 1.69065929318241 * b1 - .73248077421585 * b2; a2 = a1; a1 = x; b2 = b1; b1 = y; const z = y - 2 * c1 + c2 + 1.99004745483398 * e1 - .99007225036621 * e2; c2 = c1; c1 = y; e2 = e1; e1 = z; o[i] = z; } return o; });
  const n = Math.round(rate * .4), step = Math.round(rate * .1), p: number[] = []; for (let i = 0; i + n <= K[0].length; i += step) { let s = 0; for (const c of K) { let e = 0; for (let j = i; j < i + n; j++) e += c[j] * c[j]; s += e / n; } p.push(s); }
  const L = (x: number) => -.691 + 10 * Math.log10(x), mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length, a = p.filter(x => L(x) > -70); if (!a.length) return -Infinity; const gate = L(mean(a)) - 10, b = a.filter(x => L(x) > gate); return L(mean(b.length ? b : a));
}
/** The film's sound, finished: brought to -14 LUFS (what the social apps play at) with no peak over -1.5 dB. */
export async function soundOf(f: Film) {
  const ctx = new OfflineAudioContext(2, Math.ceil(f.seconds * 48000), 48000); f.sound(new Desk(ctx, f.seconds, f.heard)); const b = await ctx.startRendering(), ch = [b.getChannelData(0), b.getChannelData(1)], was = loudness(ch, 48000); let peak = 0; for (const c of ch) for (const v of c) peak = Math.max(peak, Math.abs(v));
  if (isFinite(was)) for (let go = 0; go < 3; go++) { const now = loudness(ch, 48000), k = 10 ** ((-14 - now) / 20), top = 10 ** (-1.5 / 20), look = 240, N = ch[0].length; if (go && Math.abs(now + 14) < .3) break;
    // One gain for both sides, turned down just before a peak and let back up slowly.
    const want = new Float32Array(N); for (let i = 0; i < N; i++) { const m = Math.max(Math.abs(ch[0][i]), Math.abs(ch[1][i])) * k; want[i] = m > top ? top / m : 1; }
    let g = 1; const low = new Float32Array(N), q: number[] = []; let head = 0; for (let i = N - 1; i >= 0; i--) { while (q.length > head && want[q[q.length - 1]] >= want[i]) q.pop(); q.push(i); if (q[head] > i + look) head++; low[i] = want[q[head]]; }
    for (let i = 0; i < N; i++) { g = low[i] < g ? Math.max(low[i], g - (g - low[i]) * .03 - 1 / look * (1 - low[i])) : Math.min(low[i], g + .00004); for (const c of ch) c[i] = clamp(c[i] * k * g, -top, top); } }
  return { buffer: b, before: { lufs: was, peak }, lufs: loudness(ch, 48000) };
}

// ---------------- the owner's own files ----------------
const OWN = /^picture\d+$/;
/** The files from the company's Files this film can't be shown without. */
export const needs = (f: Film) => [...new Set([...Object.entries(f.pics ?? {}).filter(([k, v]) => !v && OWN.test(k)).map(([k]) => k), ...Object.values(f.clips ?? {}).flatMap(c => c.file ? [c.file] : []), ...(f.sounds ?? [])])];
/** The film with those files in it. One that can't be had stops the film: it is never shown with a hole in it. */
export async function fill(f: Film, get: (name: string) => Promise<Blob>): Promise<Film> {
  const names = needs(f); if (!names.length) return f; const got = new Map(await Promise.all(names.map(async n => [n, await get(n)] as const)));
  const pics = { ...f.pics }, clips = { ...f.clips }, heard: Record<string, AudioBuffer> = {};
  for (const k of Object.keys(pics)) if (!pics[k] && OWN.test(k)) pics[k] = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error(`The picture "${k}" would not open.`)); r.readAsDataURL(got.get(k)!); });
  for (const [k, c] of Object.entries(clips)) if (c.file) clips[k] = { ...c, video: got.get(c.file)! };
  for (const n of f.sounds ?? []) { const b = await got.get(n)!.arrayBuffer(); try { heard[n] = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(b); } catch { throw new Error(`This browser can't play the sound in "${n}".`); } }
  return { ...f, pics, clips, heard };
}

// ---------------- one frame ----------------
type Reader = { sink: CanvasSink; it: AsyncGenerator<WrappedCanvas, void, unknown> | null; now: WrappedCanvas | null; next: WrappedCanvas | null; from: number };
/** A film made ready: fonts, pictures and clips loaded. draw() is exact for any moment. */
export async function ready(f: Film, sizes: Record<string, { w: number; h: number }> = {}) {
  await Promise.all([...(f.fonts ?? []).map(async x => { if (![...document.fonts].some(y => y.family.replace(/"/g, '') === x.name && y.status === 'loaded')) document.fonts.add(await new FontFace(x.name, `url(${x.file})`, { weight: x.range }).load()); }), document.fonts.load('600 40px "Inter Variable"').catch(() => 0)]);
  const pics = new Map<string, HTMLImageElement>(), clips = new Map<string, Reader>(), now = new Map<string, HTMLCanvasElement | OffscreenCanvas>();
  await Promise.all(Object.entries(f.pics ?? {}).filter(([, v]) => v).map(async ([k, v]) => { const i = new Image(); i.src = v; try { await i.decode(); pics.set(k, i); if (sizes[k]) real.set(i, sizes[k]); (globalThis as any).__pics?.set(i, k); } catch { throw new Error(`The picture "${k}" would not open.`); } }));
  for (const [k, c] of Object.entries(f.clips ?? {})) { if (!c.video) continue; const tr = await new Input({ formats: [MP4, QTFF, WEBM], source: new BlobSource(c.video) }).getPrimaryVideoTrack(); if (!tr || !await tr.canDecode()) throw new Error(`This browser can't play the clip "${k}".`); clips.set(k, { sink: new CanvasSink(tr, { poolSize: 4 }), it: null, now: null, next: null, from: -1 }); }
  async function seek(r: Reader, t: number) {
    if (!r.it || t < r.from || (r.now && t > r.now.timestamp + 1.5)) { await r.it?.return(); r.it = r.sink.canvases(t); r.from = t; r.now = (await r.it.next()).value ?? null; r.next = (await r.it.next()).value ?? null; }
    while (r.next && r.next.timestamp <= t + 1e-4) { r.now = r.next; r.next = (await r.it.next()).value ?? null; } r.from = t; return r.now?.canvas ?? null;
  }
  const paint = (g: G, shape: ShapeName, t: number, scale: number) => {
    const { w, h } = SHAPES[shape], pic = (n: string) => pics.get(n) ?? null, clip = (n: string) => now.get(n) ?? null, base = { g, t, w, h, tall: shape === 'tall', pic, clip };
    g.reset(); g.scale(scale, scale); g.imageSmoothingQuality = 'high'; g.fillStyle = f.back; g.fillRect(0, 0, w, h);
    for (const s of f.scenes) if (t >= s.from && t < s.to) { g.save(); try { s.draw({ ...base, at: t - s.from, len: s.to - s.from, p: (t - s.from) / (s.to - s.from) }); } finally { g.restore(); } }
    if (f.over) { g.save(); try { f.over({ ...base, at: t, len: f.seconds, p: t / f.seconds }); } finally { g.restore(); } }
  };
  /** Draw the film at t seconds on a canvas of any size. */
  async function draw(c: HTMLCanvasElement, shape: ShapeName, t: number) {
    now.clear(); for (const [k, r] of clips) { const x = f.clips![k]; if (t < x.from || t >= x.to) continue; const v = await seek(r, (x.start ?? 0) + (t - x.from) * (x.speed ?? 1)); if (v) now.set(k, v); }
    paint(c.getContext('2d')!, shape, Math.min(t, f.seconds - 1e-4), c.width / SHAPES[shape].w);
  }
  /** The same with the smear a camera leaves on fast movement. Never across a cut. */
  let a: HTMLCanvasElement | null = null;
  async function smear(c: HTMLCanvasElement, shape: ShapeName, t: number, open: number, n: number) {
    await draw(c, shape, t); if (n < 2) return; a ??= document.createElement('canvas'); if (a.width !== c.width || a.height !== c.height) { a.width = c.width; a.height = c.height; } const edge = Math.min(f.seconds, ...f.scenes.flatMap(s => [s.from, s.to]).filter(x => x > t)), g = c.getContext('2d')!;
    for (let i = 1; i < n; i++) { paint(a.getContext('2d')!, shape, Math.min(t + open * i / n, edge - 1e-4), a.width / SHAPES[shape].w); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1 / (i + 1); g.drawImage(a, 0, 0); g.globalAlpha = 1; }
  }
  return { draw, smear, close: () => { for (const r of clips.values()) r.it?.return().catch(() => 0); } };
}

// ---------------- the video file ----------------
export interface Made { video: Blob; ext: 'mp4' | 'webm'; shape: ShapeName; seconds: number }
/** Write the whole film to a video file, exact to the frame. MP4 (H.264 and AAC) wherever the browser can, which is what the social apps want. */
export async function makeVideo(f: Film, shape: ShapeName, on: (share: number) => void = () => {}, stop?: AbortSignal): Promise<Made> {
  const { w, h } = SHAPES[shape], fps = f.fps ?? 30, n = Math.round(f.seconds * fps), bitrate = fps === 60 ? 16e6 : 12e6; if (typeof VideoEncoder === 'undefined') throw new Error('This browser can’t write a video file. Open it in Chrome, Edge or Safari on a computer.');
  const size = { width: w, height: h, bitrate }, ear = { numberOfChannels: 2, sampleRate: 48000, bitrate: 192_000 }; let v = await getFirstEncodableVideoCodec(['avc'], size), s = await getFirstEncodableAudioCodec(['aac'], ear); const mp4 = !!v && !!s;
  if (!mp4) { v = await getFirstEncodableVideoCodec(['vp9', 'vp8'], size); s = await getFirstEncodableAudioCodec(['opus'], ear); } if (!v || !s) throw new Error('This browser can’t write a video file with sound. Open it in Chrome, Edge or Safari on a computer.');
  const c = document.createElement('canvas'); c.width = w; c.height = h; const film = await ready(f), sound = await soundOf(f), target = new BufferTarget(), out = new Output({ format: mp4 ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(), target }), pic = new CanvasSource(c, { codec: v, bitrate, keyFrameInterval: 2 }), aud = new AudioBufferSource({ codec: s, bitrate: 192_000 });
  out.addVideoTrack(pic, { frameRate: fps }); out.addAudioTrack(aud); await out.start();
  try { await aud.add(sound.buffer); aud.close(); for (let i = 0; i < n; i++) { if (stop?.aborted) throw new Error('Stopped.'); await film.smear(c, shape, i / fps, .5 / fps, 4); await pic.add(i / fps, 1 / fps); if (i % 5 === 0) { on(i / n); await new Promise(r => setTimeout(r)); } } pic.close(); await out.finalize(); }
  catch (e) { await out.cancel().catch(() => 0); throw e; } finally { film.close(); }
  on(1); return { video: new Blob([target.buffer!], { type: mp4 ? 'video/mp4' : 'video/webm' }), ext: mp4 ? 'mp4' : 'webm', shape, seconds: f.seconds };
}

// ---------------- the screen ----------------
/** The whole screen for a finished film: watch it in both shapes, make the video file, save it. */
export function FilmRoom({ film: given, footage }: { film: Film; /** Where each clip in film.clips comes from: the linked tool's name and the address it answered with. */ footage?: Record<string, { name: string; url: string }> }) {
  const [f, setF] = useState<Film>(given), [whole, setWhole] = useState(!needs(given).length), [shut, setShut] = useState(''), [err, setErr] = useState(''), need = JSON.stringify(footage ?? {});
  // The owner's logo and the linked tool's clips are fetched here, so a film only says where they go.
  // The owner's own files come through Ops each time it is opened. Without every one of them nothing plays and nothing is made.
  useEffect(() => { let live = true; setF(given); setWhole(!needs(given).length); setShut(''); (async () => {
    let own: Film; try { own = await fill(given, ops.file); } catch (e: any) { if (live) setShut(e.message); return; }
    const pics = { ...own.pics }, clips = { ...own.clips }; if ('logo' in pics && !pics.logo) pics.logo = (await ops.brand()).logo;
    for (const [k, x] of Object.entries(footage ?? {})) if (clips[k] && x.url) clips[k] = { ...clips[k], video: await ops.footage(x.name, x.url) };
    if (live) { setF({ ...own, pics, clips }); setWhole(true); }
  })().catch(e => live && setErr(e.message)); return () => { live = false; }; }, [given, need]);
  const cv = useRef<HTMLCanvasElement>(null), kit = useRef<Awaited<ReturnType<typeof ready>> | null>(null), snd = useRef<AudioBuffer | null>(null), play = useRef<{ ctx: AudioContext; src: AudioBufferSourceNode } | null>(null), t = useRef(0), end = useRef<AbortController | null>(null);
  const [shape, setShape] = useState<ShapeName>(given.shape ?? 'tall'), [on, setOn] = useState(false), [pos, setPos] = useState(0), [state, setState] = useState<'load' | 'ok'>('load'), [making, setMaking] = useState<number | null>(null), [made, setMade] = useState<Partial<Record<ShapeName, Made>>>({}), [said, setSaid] = useState('');
  const { w, h } = SHAPES[shape], show = () => kit.current && cv.current ? kit.current.draw(cv.current, shape, t.current).catch(e => setErr(e.message)) : Promise.resolve();
  useEffect(() => { let live = true; setState('load'); setMade({}); if (!whole) return; ready(f).then(async k => { if (!live) return k.close(); kit.current = k; t.current = Math.min(f.seconds - .1, 1.5); setPos(t.current); await show(); snd.current = (await soundOf(f)).buffer; if (live) setState('ok'); }).catch(e => live && setErr(e.message)); return () => { live = false; end.current?.abort(); halt(); kit.current?.close(); kit.current = null; }; }, [f, whole]);
  useEffect(() => { show(); }, [shape]);
  const halt = () => { const p = play.current; play.current = null; if (p) { try { p.src.stop(); } catch { /* not started */ } p.ctx.close().catch(() => 0); } setOn(false); };
  const start = async () => {
    if (!snd.current || making !== null) return; if (t.current >= f.seconds - .15) t.current = 0; const ctx = new AudioContext(), src = ctx.createBufferSource(); src.buffer = snd.current; src.connect(ctx.destination); const from = t.current; await ctx.resume(); const t0 = ctx.currentTime + .05; src.start(t0, from); play.current = { ctx, src }; setOn(true); let tick = 0;
    const step = async () => { if (play.current?.ctx !== ctx) return; t.current = Math.max(from, from + ctx.currentTime - t0); if (t.current >= f.seconds) { t.current = f.seconds - .05; setPos(t.current); await show(); return halt(); } await show(); if (tick++ % 6 === 0) setPos(t.current); requestAnimationFrame(step); }; requestAnimationFrame(step);
  };
  const make = async (x: ShapeName) => { halt(); setErr(''); setSaid(''); setMaking(0); end.current = new AbortController(); try { const m = await makeVideo(f, x, setMaking, end.current.signal); setMade(o => ({ ...o, [x]: m })); } catch (e: any) { if (e.message !== 'Stopped.') setErr(e.message); } finally { setMaking(null); show(); } };
  const save = async (m: Made) => { setErr(''); try { const r = await ops.keepFilm(m.video, `${f.title}, ${m.shape}`); if (r.saved) setSaid(r.folder ? `Saved to ${r.folder} in Files.` : `${r.name} went to this device’s downloads.`); } catch (e: any) { setErr(e.message); } }, m = made[shape];
  if (shut) return <div className="card" role="alert"><b>This video can’t play here.</b><p style={{ margin: '6px 0 0' }}>{shut}</p></div>;
  return <div className="stack">
    {!given.shape && <div className="row" role="group" aria-label="Shape">{(Object.keys(SHAPES) as ShapeName[]).map(x => <button key={x} aria-pressed={shape === x} disabled={making !== null} style={shape === x ? { borderColor: 'var(--accent)', color: 'var(--accent)', fontWeight: 600 } : undefined} onClick={() => { setShape(x); setSaid(''); }}>{SHAPES[x].says}</button>)}</div>}
    <canvas ref={cv} width={w} height={h} role="img" aria-label={`${f.title}. ${f.story}`} style={{ display: 'block', margin: '12px auto 0', width: '100%', maxWidth: shape === 'tall' ? 380 : 1000, borderRadius: 12, background: f.back }} />
    <div className="row" style={{ flexWrap: 'nowrap' }}><button style={{ flexShrink: 0, minWidth: 88 }} disabled={state !== 'ok' || making !== null} onClick={() => on ? halt() : start()}>{state !== 'ok' && !err ? 'Loading…' : on ? 'Pause' : 'Play'}</button>
      <input type="range" aria-label="Place in the film" min={0} max={f.seconds} step={.05} value={pos} disabled={making !== null} style={{ padding: 0, accentColor: 'var(--accent)' }} onChange={e => { halt(); t.current = Number(e.target.value); setPos(t.current); show(); }} /><span className="small mute" style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{Math.floor(pos)} of {Math.round(f.seconds)} s</span></div>
    <div className="row">{making !== null ? <><span role="status">Making the video, {Math.round(making * 100)}%. Keep this open.</span><button onClick={() => end.current?.abort()}>Stop</button></> : m ? <><button className="primary" onClick={() => save(m)}>Save the {shape} video</button><span className="small mute">{m.ext.toUpperCase()}, {(m.video.size / 1e6).toFixed(1)} MB, {snd.current?.getChannelData(0).some(v => v !== 0) ? 'with sound' : 'no sound'}</span></> : <button className="primary" disabled={state !== 'ok'} onClick={() => make(shape)}>Make the {shape} video</button>}</div>
    {m?.ext === 'webm' && <p className="small mute">This browser wrote a WebM file. Some social apps only take MP4: make it in Chrome, Edge or Safari on a computer for that.</p>}
    {said && <p role="status">{said}</p>}{err && <p role="alert" style={{ color: 'var(--red)' }}>{err}</p>}
  </div>;
}
