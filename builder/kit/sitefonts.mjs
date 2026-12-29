// Typefaces a website can use, each under the SIL Open Font License, sent from the site itself so no visitor is reported to a
// font service. name: what the CSS calls it. files: [file, weights, style].
const V = '@fontsource-variable', v = (p, n, w, it, ax = 'wght') => [[`${V}/${p}/files/${p}-latin-${ax}-normal.woff2`, w, 'normal'], ...(it ? [[`${V}/${p}/files/${p}-latin-${ax}-italic.woff2`, w, 'italic']] : [])];
export const FONTS = {
  archivo: { name: 'Archivo', files: v('archivo', 0, '100 900', false, 'wdth'), stretch: '62% 125%', for: 'a grotesque that goes from tight to very wide (font-stretch 62% to 125%): machines, sport, trades' },
  bigshoulders: { name: 'Big Shoulders', files: v('big-shoulders', 0, '100 900'), for: 'tall signpainter capitals for huge short words' },
  barlow: { name: 'Barlow Condensed', files: ['400', '500', '600', '700'].map(w => [`@fontsource/barlow-condensed/files/barlow-condensed-latin-${w}-normal.woff2`, w, 'normal']), for: 'highway-sign narrow: numbers, specs, labels' },
  anton: { name: 'Anton', files: [['@fontsource/anton/files/anton-latin-400-normal.woff2', '400', 'normal']], for: 'one heavy narrow weight, poster headlines' },
  bodoni: { name: 'Bodoni Moda', files: v('bodoni-moda', 0, '400 900', true), for: 'high contrast fashion serif, large only' },
  playfair: { name: 'Playfair Display', files: v('playfair-display', 0, '400 900', true), for: 'classic display serif, large only' },
  instrument: { name: 'Instrument Serif', files: [['@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2', '400', 'normal'], ['@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2', '400', 'italic']], for: 'narrow elegant serif, one weight, large only' },
  newsreader: { name: 'Newsreader', files: v('newsreader', 0, '200 800', true), for: 'a reading serif with character, body and headings' },
  literata: { name: 'Literata', files: v('literata', 0, '200 900', true), for: 'a warm book serif for long reading' },
  fraunces: { name: 'Fraunces', files: v('fraunces', 0, '100 900'), for: 'soft old-style serif: food, craft, homes' },
  bricolage: { name: 'Bricolage Grotesque', files: v('bricolage-grotesque', 0, '200 800'), for: 'a warm sans, a little odd' },
  syne: { name: 'Syne', files: v('syne', 0, '400 800'), for: 'art-gallery sans, very wide when heavy' },
  unbounded: { name: 'Unbounded', files: v('unbounded', 0, '200 900'), for: 'wide and round, headings only' },
  space: { name: 'Space Grotesk', files: v('space-grotesk', 0, '300 700'), for: 'technical sans' },
  hanken: { name: 'Hanken Grotesk', files: v('hanken-grotesk', 0, '100 900', true), for: 'quiet clear sans for body text' },
  figtree: { name: 'Figtree', files: v('figtree', 0, '300 900', true), for: 'friendly clean sans for body text' },
  manrope: { name: 'Manrope', files: v('manrope', 0, '200 800'), for: 'modern geometric sans' },
  nunito: { name: 'Nunito', files: v('nunito', 0, '200 1000'), for: 'round and friendly: children, pets, care' },
  caveat: { name: 'Caveat', files: v('caveat', 0, '400 700'), for: 'handwriting, a few words at most' },
  mono: { name: 'JetBrains Mono', files: v('jetbrains-mono', 0, '100 800'), for: 'code, serial numbers, small print' },
};
export const cssFor = (keys, file) => keys.flatMap(k => FONTS[k].files.map(([f, w, s]) => `@font-face{font-family:"${FONTS[k].name}";src:url(/fonts/${file(f)}) format("woff2");font-weight:${w};font-style:${s};${FONTS[k].stretch ? `font-stretch:${FONTS[k].stretch};` : ''}font-display:swap}`)).join('\n');
