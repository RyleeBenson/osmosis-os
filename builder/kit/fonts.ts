// Typefaces a film can use, each under the SIL Open Font License. Only the ones a tool imports go into it.
import anton_ from '@fontsource/anton/files/anton-latin-400-normal.woff2';
import bricolage_ from '@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2';
import space_ from '@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2';
import fraunces_ from '@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2';
import unbounded_ from '@fontsource-variable/unbounded/files/unbounded-latin-wght-normal.woff2';
import nunito_ from '@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2';
import caveat_ from '@fontsource-variable/caveat/files/caveat-latin-wght-normal.woff2';
import mono_ from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2';
export interface Font { name: string; file: string; /** Weights it has. */ range: string; /** Used when none is given. */ weight: number }
/** Tall and narrow, one weight: big loud headlines. */
export const anton: Font = { name: 'Film Anton', file: anton_, range: '400', weight: 400 };
/** Warm, a little odd, 200 to 800. */
export const bricolage: Font = { name: 'Film Bricolage', file: bricolage_, range: '200 800', weight: 700 };
/** Technical and clean, 300 to 700. */
export const space: Font = { name: 'Film Space', file: space_, range: '300 700', weight: 600 };
/** Soft old-style serif, 100 to 900. */
export const fraunces: Font = { name: 'Film Fraunces', file: fraunces_, range: '100 900', weight: 600 };
/** Wide and round, 200 to 900. */
export const unbounded: Font = { name: 'Film Unbounded', file: unbounded_, range: '200 900', weight: 700 };
/** Round and friendly, 200 to 1000. */
export const nunito: Font = { name: 'Film Nunito', file: nunito_, range: '200 1000', weight: 800 };
/** Handwriting, 400 to 700. */
export const caveat: Font = { name: 'Film Caveat', file: caveat_, range: '400 700', weight: 700 };
/** Code and small print, 100 to 800. */
export const mono: Font = { name: 'Film Mono', file: mono_, range: '100 800', weight: 500 };
/** Make typefaces ready for a tool's own stylesheet: useFonts(fraunces, nunito) once at the top of the file, then font-family: "Film Fraunces". */
export const useFonts = (...fonts: Font[]) => { for (const f of fonts) new FontFace(f.name, `url(${f.file})`, { weight: f.range, display: 'swap' }).load().then(x => document.fonts.add(x), () => { /* the next one in the list, then */ }); };
