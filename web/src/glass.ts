// The bend at the edge of live glass (glass.css). Each piece gets an SVG filter made for its own size: what is behind it is
// blurred in the middle and, near the rim, pulled in and only lightly blurred, the way a thick edge of glass bends light.
// Only Chromium can run an SVG filter on what is behind an element. Safari and the Mac app (WebKit bug 245510) and Firefox
// can't, and @supports says yes in some that then draw nothing, so this asks for the engine by name. Everyone else keeps the
// plain blur from glass.css.
const LIVE = '.panel, .peek, .modal, .toast, .ask-fab, .tabbar';
const NS = 'http://www.w3.org/2000/svg';
type Brands = { brands?: { brand: string }[] };
const calm = ['(prefers-reduced-transparency: reduce)', '(prefers-contrast: more)'];

/** Red and green say which way and how far to look, blue how much of the bent picture to show. */
function lensMap(w: number, h: number, r: number, bezel: number) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d')!, im = x.createImageData(w, h), d = im.data;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const px = i + .5 - w / 2, py = j + .5 - h / 2, qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (h / 2 - r);
    const mx = Math.max(qx, 0), my = Math.max(qy, 0), out = Math.hypot(mx, my);
    const inside = r - out - Math.min(Math.max(qx, qy), 0);          // how far in from the edge
    let nx = 0, ny = 0;
    if (out > 0) { nx = mx / out * Math.sign(px); ny = my / out * Math.sign(py); } else if (qx > qy) nx = Math.sign(px); else ny = Math.sign(py);
    const t = Math.min(1, Math.max(0, 1 - inside / bezel)), k = t * t * (3 - 2 * t), o = (j * w + i) * 4;
    d[o] = 127.5 - 127.5 * nx * k; d[o + 1] = 127.5 - 127.5 * ny * k; d[o + 2] = 255 * Math.min(1, k * 1.5); d[o + 3] = 255;
  }
  x.putImageData(im, 0, 0); return c.toDataURL();
}

export function startGlass() {
  if (document.getElementById('glass-lenses')) return;          // Settings calls this again when glass goes back on
  const chromium = (navigator as { userAgentData?: Brands }).userAgentData?.brands?.some(b => b.brand === 'Chromium');
  if (!chromium || !matchMedia('(pointer: fine)').matches || calm.some(q => matchMedia(q).matches) || document.documentElement.dataset.glass === 'off') return;
  const svg = document.createElementNS(NS, 'svg'); svg.id = 'glass-lenses'; svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.setAttribute('aria-hidden', 'true'); svg.style.position = 'absolute'; document.body.appendChild(svg);
  const made = new Map<string, SVGFilterElement>();
  const fit = (el: HTMLElement) => {
    const w = el.offsetWidth, h = el.offsetHeight; if (w < 8 || h < 8) return;
    const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2), id = `lens-${w}-${h}-${Math.round(r)}`;
    if (!made.has(id)) {
      // A pane with text on it bends in a thin band only, so nothing sharp shows under the words.
      const bezel = Math.min(w > 200 && h > 200 ? 15 : 24, h * .42, w * .42), f = document.createElementNS(NS, 'filter');
      for (const [k, v] of Object.entries({ id, x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' })) f.setAttribute(k, String(v));
      f.innerHTML = `<feImage href="${lensMap(w, h, r, bezel)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="map"/>
        <feGaussianBlur in="SourceGraphic" stdDeviation="16" result="soft"/><feGaussianBlur in="SourceGraphic" stdDeviation="1.2" result="near"/>
        <feDisplacementMap in="near" in2="map" scale="${Math.round(bezel * 3.2)}" xChannelSelector="R" yChannelSelector="G" result="bent"/>
        <feColorMatrix in="map" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0" result="rim"/>
        <feComposite in="bent" in2="rim" operator="in" result="edge"/><feMerge><feMergeNode in="soft"/><feMergeNode in="edge"/></feMerge>`;
      svg.appendChild(f); made.set(id, f);
      if (made.size > 24) for (const [old, node] of made) if (old !== id && !document.querySelector(`[style*="#${old})"]`)) { node.remove(); made.delete(old); }   // sizes nothing on screen uses any more
    }
    el.style.setProperty('--lens', `url(#${id}) saturate(1.6)`);
  };
  const sizes = new ResizeObserver(es => { for (const e of es) fit(e.target as HTMLElement); }), known = new WeakSet<Element>();
  let due = 0;
  const look = () => { due = 0; for (const el of document.querySelectorAll<HTMLElement>(LIVE)) if (!known.has(el)) { known.add(el); sizes.observe(el); } };
  new MutationObserver(() => { due ||= requestAnimationFrame(look); }).observe(document.body, { childList: true, subtree: true });
  look();
}
