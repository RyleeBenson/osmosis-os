// OSMO draws before it builds (Rylee, 2026-12-24: keep pushing the look). A tool made only of CSS and simple shapes looks like a
// flat poster, so the maker can ask an image model for two things: a picture of the finished screen to build toward, which nobody
// else sees, and the objects, materials and places of the trade (a punch bag, planed boards), which go into the tool.
// A drawn picture is never somebody's own thing and never a person: the maker is told so, and the words in a tool stay real words.
// AI_DRAW names the deployment. Without it, or on a company's own AI key, a tool is built as before.
import type { Computer } from './computer';
import type { Given } from './given';
import { setAside, settle, release } from './spend';

/** Kept with the tool's own files, so carrying on or changing it later still has them. Only this file writes it. */
export const DRAWN_FILE = 'src/drawn.json';
/** The most in one build: designs to look at, and pictures to use. */
export const DESIGNS = 2, THINGS = 6;
type What = 'design' | 'thing' | 'place';
export interface Ask { what: What; title: string; prompt: string; shape: 'wide' | 'tall' | 'square'; /** A design drawn earlier in this build, to take this one out of. */ from?: string }

export const DRAW_TOOL = { name: 'draw', eager_input_streaming: true, description: `Have a picture drawn. design: the finished first screen, or the screen behind a press, for you alone to build toward. thing: one object of this trade on nothing (see-through), to stand in the tool. place: a wall, a floor, a bench, a view, to fill a large part of the screen behind real words. Things and places come back with a name (drawn1): list it in tool.json under "pictures" and show it with ops.photo. With from, a place or a thing is taken out of a design you already have (design1), so the tool gets the very light and material you are building toward. Up to ${DESIGNS} designs and ${THINGS} others; about a minute each, and several at once take no longer.`,
  input_schema: { type: 'object', additionalProperties: false, required: ['what', 'title', 'prompt', 'shape'], properties: {
    what: { type: 'string', enum: ['design', 'thing', 'place'] }, title: { type: 'string', description: 'A few words: what it is a picture of.' },
    prompt: { type: 'string', description: 'What is in the picture, as a photographer or a designer would brief it: the thing, its material and wear, where it stands, the light, the colours by name, what is left empty for words.' },
    shape: { type: 'string', enum: ['wide', 'tall', 'square'] }, from: { type: 'string', description: 'design1 or design2, for a place or a thing out of it. Leave out to draw it new.' } } } };

const SIZE = { wide: '1536x1024', tall: '1024x1536', square: '1024x1024' } as const;
/** Said with every request, so a picture can be used whatever the maker forgot to ask for. */
const FRAME: Record<What, string> = {
  design: 'A straight-on picture of a finished, shipping app that fills the whole picture edge to edge. No device, no browser bar, no background round it, no hands. Made by one of the best product designers alive: one unforgettable idea taken from the work itself, one enormous thing, calm round it, light and material you could touch, and plain at a glance what to press. Not a dashboard, no grid of cards, no table, no side menu, no icons in tinted squares. The bottom left corner is empty. The name of a typeface in the brief says how to letter and is never drawn as a word. Every word is large, crisp and spelled exactly as given; no other words anywhere, no slogan, no sign, no brand.',
  thing: 'One object alone on a fully transparent background. Straight on or slightly from above, the whole of it in view with a little room round it, true materials, soft light from the upper left. No ground, no shadow on a floor, no words, no logo, no person, no hand.',
  place: 'An empty place or surface, seen straight on, that will stand behind words: even light, one large calm stretch with nothing on it, true materials. No words, no numbers, no logo, no screen, no person, no animal.',
};
/** Said instead when it comes out of a design. */
const OUT_OF: Record<'thing' | 'place', string> = {
  thing: 'Take one object out of this picture and give it alone on a fully transparent background: the same object, the same material, wear and light, seen straight on, the whole of it in view with a little room round it, finished where something stood in front of it. No words or numbers on it, no ground, no shadow on a floor, no glow.',
  place: 'The same picture with its set empty: the same view, the same light, the same materials, everything at the same place and size. Every word, letter, number, button, label and tag is gone, and so is everything that stands for one record or one person; what was behind them is there instead, plain and unbroken. Nothing new is added.',
};
export const readAsk = (i: any): Ask => {
  const what = String(i?.what) as What, prompt = String(i?.prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, 3000), title = String(i?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!(what in FRAME)) throw new Error('what is design, thing or place.'); if (prompt.length < 20 || !title) throw new Error('Say what is in the picture, and give it a title.');
  return { what, title, prompt, shape: i?.shape in SIZE ? i.shape : 'wide', ...(what !== 'design' && typeof i?.from === 'string' && i.from.trim() ? { from: i.from.trim() } : {}) };
};

/** US dollars per million: words in, a picture in, a picture out (OpenAI's page for gpt-image-2.5-sunburst, read 2026-12-24). In millionths of a dollar a token. */
const IN = 5, SHOWN = 8, OUT = 30;
/** More than any one picture at these sizes has cost, set aside until the real number is back. */
const MOST = { high: 500_000, medium: 200_000 };

type DrawEnv = { AI_DRAW?: string; AI_OPENAI_ENDPOINT: string; AI_KEY: string };
/** One picture, metered like every other step of a build. Returns the bytes in base64. */
export async function drawOne(env: DrawEnv, db: D1Database, month: string, build: string, a: Ask, design?: string): Promise<string> {
  const quality = a.what === 'thing' && !design ? 'medium' : 'high', clear = a.what === 'thing', most = MOST[quality];
  for (let go = 0; ; go++) {
    const hold = await setAside(db, month, build, 'ai', most); let r: Response, j: any;
    try {
      const words = `${design ? OUT_OF[a.what as 'thing' | 'place'] : FRAME[a.what]}\n\n${a.prompt}`, how: Record<string, string | number> = { model: env.AI_DRAW!, prompt: words, size: SIZE[a.shape], quality, n: 1, output_format: clear ? 'png' : 'jpeg', ...(clear ? { background: 'transparent' } : { output_compression: 90 }) };
      let body: string | FormData = JSON.stringify(how);
      if (design) { body = new FormData(); for (const [k, v] of Object.entries(how)) body.append(k, String(v)); body.append('image[]', new Blob([Uint8Array.from(atob(design), ch => ch.charCodeAt(0))], { type: 'image/jpeg' }), 'design.jpg'); }
      r = await fetch(`${env.AI_OPENAI_ENDPOINT}/openai/v1/images/${design ? 'edits' : 'generations'}?api-version=preview`, { method: 'POST', signal: AbortSignal.timeout(240_000), headers: { ...(design ? {} : { 'content-type': 'application/json' }), 'api-key': env.AI_KEY }, body });
      j = await r.json().catch(() => null);
    } catch { throw new Error('It could not be drawn just now. Carry on without it: draw it with CSS and SVG.'); }   // it may have run: what was set aside stays counted
    if (!r.ok) {
      await release(db, hold, `drawing ${r.status}`);
      if (r.status === 429 && go < 2) { await new Promise(res => setTimeout(res, Math.min(45_000, (Number(r.headers.get('retry-after')) || 15) * 1000))); continue; }
      const why = String(j?.error?.message ?? '').replace(/\s+/g, ' ').slice(0, 200);
      throw new Error(r.status === 400 ? `It would not draw that${why ? ` (${why})` : ''}. Ask for something else, or draw it with CSS and SVG.` : 'It could not be drawn just now. Carry on without it: draw it with CSS and SVG.');
    }
    const b = j?.data?.[0]?.b64_json, u = j?.usage ?? {}, seenIn = Number(u.input_tokens_details?.image_tokens) || 0, cost = Math.ceil((Number(u.input_tokens) || 0) * IN + seenIn * (SHOWN - IN) + (Number(u.output_tokens) || 0) * OUT) || most;
    await settle(db, hold, cost, `drawing, ${a.what}: in ${u.input_tokens ?? '?'}, out ${u.output_tokens ?? '?'}`);
    if (typeof b !== 'string' || !b) throw new Error('Nothing came back. Carry on without it.');
    return b;
  }
}

/** The pictures a tool already has. Written only by the server, but read with care all the same. */
export function drawnOf(files: Record<string, string>): Given[] {
  try { const x = JSON.parse(files[DRAWN_FILE] ?? '[]'); return Array.isArray(x) ? x.filter(g => /^drawn\d{1,3}$/.test(g?.name) && typeof g.ref === 'string').map(g => ({ name: g.name, kind: 'picture' as const, file: '', ref: g.ref, title: String(g.title ?? ''), mime: 'image/webp', size: Number(g.size) || 0 })) : []; } catch { return []; }
}
export const saysDrawn = (g: Given) => `${g.name}: drawn for this tool, ${JSON.stringify(g.title)}.`;

/** Put a drawn picture where the test pages find it, make it small enough for a phone, and keep it for good. */
export async function keepDrawn(pc: Computer, a: Ask, b64: string, had: Given[], keep: (dataUrl: string) => Promise<string>): Promise<{ given: Given; facts: any; sheet: string }> {
  let n = 1; while (had.some(g => g.name === `drawn${n}`)) n++; const name = `drawn${n}`;
  await pc.give(name, (async function* () { yield Uint8Array.from(atob(b64), ch => ch.charCodeAt(0)); })());
  const r = await pc.run(`node /kit/given.mjs ${name} picture`, 120), x = (() => { try { return JSON.parse(r.out.slice(r.out.lastIndexOf('\n{') + 1)); } catch { return null; } })();
  if (!x || x.error) throw new Error('It was drawn but could not be opened. Carry on without it.');
  const small = await pc.bytes(`out/given/${name}.webp`), ref = await keep(`data:image/webp;base64,${small}`);
  return { given: { name, kind: 'picture', file: '', ref, title: a.title, mime: 'image/webp', size: Math.floor(small.replace(/=+$/, '').length * 3 / 4) }, facts: x.facts, sheet: await pc.bytes(`out/given/${name}.jpg`) };
}
