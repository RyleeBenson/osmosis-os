// Pictures the website maker has made (2026-12-23): scenery only, such as a workshop whose door opens. What is for sale is always the
// company's own photo: this never gets one of those to redraw, the second pair of eyes is told which pictures were made, and the owner
// is told too. A photo can be cut out of its background, which changes no part of what is in it (kit/site.mjs cut).
// Both are stored the moment they exist and listed in src/made.json, so a build that stopped, or the next version, still has them.
import type { Heard } from './sitefill';
import { leftFor, micro, release, setAside, settle, SpendStop } from './spend';

export const MADE_FILE = 'src/made.json';
/** say: what a made scene was asked for. of: the photo a cut-out came from. */
export interface Made { ref: string; small?: string; wide: number; high: number; say?: string; of?: string; /** A lifted picture that has something else in it, or a piece missing, and what (site.ts liftClean). */ other?: string; broken?: string; /** Glass made dark, because somebody sat behind it. */ dark?: true; /** Which way of lifting made it (site.ts LIFT). None: before 2026-12-24. */ way?: number; /** A recording found on the web (sounds.ts), and what is said beside it. */ heard?: Heard }
export const MADE_NAME = /^(scene|clean|cut|found)\d{1,3}$/;
export function madeOf(files: Record<string, string>): Record<string, Made> {
  try { const x = JSON.parse(files[MADE_FILE] ?? '{}'); return Object.fromEntries(Object.entries(x).filter(([k, v]: [string, any]) => MADE_NAME.test(k) && typeof v?.ref === 'string')) as Record<string, Made>; } catch { return {}; }
}
/** Sizes both edges of which are a multiple of 16, as the model needs. */
export const SHAPES = { wide: '2048x1152', tall: '1152x2048', square: '1536x1536' } as const;
// US dollars a million tokens: words in, pictures in, pictures out (developers.openai.com/api/docs/pricing, read 2026-12-23). A wide one is about 4 cents.
const WORDS = 5, SEEN = 8, OUT = 30, MOST = 0.35, TRIES = 4;
const RULES = 'It is scenery for a company\'s website. A real photograph in look, unless a drawing was asked for: true light, real materials, nothing glossy or dreamlike. No words, letters, numbers, signs, logos, watermarks or badges anywhere, and no people. Leave empty the space that is asked to be empty.';

/** One picture. from: one it made before, to change while the rest stays where it is. */
export async function makeScene(env: { AI_OPENAI_ENDPOINT: string; AI_KEY: string; PICTURE_MODEL?: string }, db: D1Database, month: string, build: string, i: { say: string; shape: keyof typeof SHAPES; from?: Uint8Array }, wait = (ms: number) => new Promise(r => setTimeout(r, ms))): Promise<Uint8Array> {
  const model = env.PICTURE_MODEL || 'sr-image', url = `${env.AI_OPENAI_ENDPOINT}/openai/v1/images`;
  const words = i.from ? `Change only this and keep everything else exactly where it is, the same camera, the same light: ${i.say}\n\n${RULES}` : `${i.say}\n\n${RULES}`;
  if (await leftFor(db, build) < micro(MOST)) throw new SpendStop(await leftFor(db, build));
  for (let n = 0; ; n++) {
    const hold = await setAside(db, month, build, 'ai', micro(MOST)); let r: Response;
    const ask = { model, prompt: words, size: SHAPES[i.shape], quality: 'high', output_format: 'jpeg', output_compression: '92', n: '1' };
    let body: BodyInit, type: Record<string, string> = {};
    if (i.from) { const f = new FormData(); for (const [k, v] of Object.entries(ask)) f.set(k, v); f.set('image', new Blob([i.from as any], { type: 'image/webp' }), 'scene.webp'); body = f; } else { type = { 'content-type': 'application/json' }; body = JSON.stringify({ ...ask, output_compression: 92, n: 1 }); }
    try { r = await fetch(`${url}/${i.from ? 'edits' : 'generations'}`, { method: 'POST', headers: { 'api-key': env.AI_KEY, ...type }, body, signal: AbortSignal.timeout(180_000) }); }
    catch { throw new Error('The picture could not be made: no answer. Try once more, or design it from their photos and type.'); }   // it may have run: what was set aside stays counted
    if (!r.ok) {
      const t = await r.text().catch(() => ''); await release(db, hold, `picture ${r.status}`);
      if ((r.status === 429 || r.status >= 500) && n + 1 < TRIES) { await wait(Math.min(60_000, Math.max(5_000, Number(r.headers.get('retry-after') ?? 20) * 1000))); continue; }
      if (r.status === 400 && /moderation|safety|content_policy/i.test(t)) throw new Error('That picture was refused. Describe a plain place, with no people and no brand.');
      throw new Error(r.status === 429 ? 'Pictures are busy right now. Carry on with their photos and type, and try again later in the build.' : 'Pictures can’t be made right now. Design it from their photos and type.');
    }
    const j = await r.json<any>().catch(() => null), u = j?.usage ?? {}, d = u.input_tokens_details ?? {}, b64 = j?.data?.[0]?.b64_json;
    await settle(db, hold, u.output_tokens ? Math.ceil((d.text_tokens ?? u.input_tokens ?? 0) * WORDS + (d.image_tokens ?? 0) * SEEN + u.output_tokens * OUT) : micro(MOST), `picture ${SHAPES[i.shape]}: in ${u.input_tokens ?? '?'}, out ${u.output_tokens ?? '?'}`);
    if (typeof b64 !== 'string') throw new Error('The picture came back empty. Try once more.');
    return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  }
}

export const MADE_SAYS = `Pictures you can have made, and photos you can cut out:
- scene makes a photograph of a place: their kind of workshop, yard, counter, table, floor, light. It is scenery and nothing else. Never ask it for a thing they sell, their work, their people, their building as if it were the real one, or a sign with words: a buyer would be shown something that doesn't exist. Write what is seen, from where, the light, the materials and the colours, and which part to leave empty for their own photo. Ask for the shape you need: wide for a desk, and its own tall one for a phone.
- from changes one thing in a scene you already have and keeps the rest in place: "the door is rolled up; behind it the lit workshop". Two such pictures laid exactly over each other are how a door opens or the lights come on as somebody scrolls.
- cut lifts what their photos show off the background, with not a mark on it changed, so the real thing can stand in a scene or on plain colour. A photo taken in poor light is made lighter by one even amount (made_lighter). Before you write any page, ask for everything in the opening and the line-up in one go. Pick photos where the whole thing is in frame, sharp, and nothing stands in front of it. Look at the results: whole says it is all there; other names what came along and would not come off, broken what is missing: use another photo of it. One whose photos all end too soon still belongs in the line-up: let the side that is cut off run past the edge of the screen, very large, as a close shot. A photo with its own background still round it, laid on a scene, looks pasted on: never do that. Its shadow is already in the picture, drawn from where it touches the ground: add no other, no drop-shadow and no dark shape under it. Give it a size that fits the room and the same height of eye, and light a dark room for it, or it looks stuck on.
- Anything shown cut out also has its own whole, untouched photos on the site.
- They cost the owner a few cents each and take half a minute. One idea carried through with 2 to 6 of them beats a different scene in every section. They count as weight too: put the first one in the page, load the rest when near.
- Not every company needs one. If their own photos already make the opening, use those.`;
/** Said to the owner, whatever the maker says. */
export const madeSays = (made: Record<string, Made>, used: (k: string) => boolean) => { const g = Object.entries(made).filter(([k, m]) => m.dark && used(k)).length, dark = g ? [`In ${g === 1 ? 'one lifted picture' : `${g} lifted pictures`} the glass is darkened, because somebody was sitting behind it. The photo it came from is unchanged.`] : [], s = Object.entries(made).filter(([k]) => k.startsWith('scene') && used(k)); return s.length ? [`${s.length === 1 ? 'One picture is' : `${s.length} pictures are`} made by AI, as scenery: ${s.map(([, m]) => (m.say ?? '').replace(/\s+/g, ' ').slice(0, 90)).join('; ')}. ${s.length === 1 ? 'It is' : 'They are'} not a photo of your place. Everything you sell is shown in your own photos.`, ...dark] : dark; };
