// Opens the built tool with made-up records and takes pictures. Run inside the jail:
//   node /kit/look.mjs '{"width":390,"role":"field","steps":[{"click":"Add"},{"fill":["Name","Boom"]}]}'
// Records come from /work/src/sample.json: { "read": { "core:jobs": [..] }, "drawers": { "offers": [..] } }, and made-up
// answers for what a tool uses outside Ops: "scan", "prices", "find" and "write".
import fs from 'node:fs';
const W = process.env.WORK_DIR || '/work', K_ = process.env.KIT_DIR || '/kit';   // the jail clears both, so these are for a Mac
if (!process.env.KIT_DIR) process.env.PLAYWRIGHT_BROWSERS_PATH = '/opt/browsers';   // the jail clears the settings
const { chromium } = await import('playwright');
const q = JSON.parse(process.argv[2] || '{}'), S = JSON.parse(fs.existsSync(`${W}/src/sample.json`) ? fs.readFileSync(`${W}/src/sample.json`, 'utf8') : '{}'), T = JSON.parse(fs.readFileSync(`${W}/src/tool.json`, 'utf8'));
const K = fs.existsSync(`${W}/src/takes.json`) ? JSON.parse(fs.readFileSync(`${W}/src/takes.json`, 'utf8')) : {};
const out = { errors: [], proposed: [], saved: 0, text: '', sideways: false };
const b = await chromium.launch({ executablePath: process.env.BROWSER_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
const p = await b.newPage({ viewport: { width: q.width || 1200, height: q.width && q.width <= 500 ? 844 : 900 }, reducedMotion: 'reduce' });
p.setDefaultTimeout(2500); const T0 = Date.now(), late = () => Date.now() - T0 > 40_000;   // the first picture is worth more than the rest: they stop here
p.on('console', m => { if (m.type() === 'error') out.errors.push(m.text().slice(0, 400)); }); p.on('pageerror', e => out.errors.push(String(e).slice(0, 400)));
const boxes = {}; for (const [k, v] of Object.entries(S.drawers ?? {})) boxes[k] = v.map((d, i) => ({ id: `s${i}`, data: d, by: i % 3 ? 'Another Person' : 'Sample Person', mine: i % 3 === 0, at: '2026-12-01T15:00:00Z' }));
let n = 0, pressed = false, wrote = 0;
// Some services (YouTube) don't let what they answer be saved. Their sample values are made up, so one that turns up in a save came from there.
// Ids are fine: that is how a person's own note finds its row. So are plain dates and small numbers, which anybody could have typed.
const theirs = { words: new Set(), numbers: new Set() };
const walk = (v, k, see) => { if (Array.isArray(v)) for (const x of v) walk(x, k, see); else if (v && typeof v === 'object') for (const [a, x] of Object.entries(v)) walk(x, a, see); else see(v, k); };
const wordy = s => s.length >= 6 && /\s|:\/\//.test(s), digits = v => typeof v === 'number' ? v : typeof v === 'string' && /^\s*[\d,]+(\.\d+)?\s*$/.test(v) ? Number(v.replace(/[,\s]/g, '')) : NaN;
for (const k of K.live ?? []) walk(S.feeds?.[k] ?? S.looks?.[k], '', (v, key) => { if (/(^id|Id|_id)s?$/.test(key)) return; const d = digits(v); if (d >= 100) theirs.numbers.add(d); else if (typeof v === 'string' && wordy(v)) theirs.words.add(v); });
const notTheirs = (x, how) => walk(x, '', (v, key) => { if (/(^id|Id|_id)s?$/.test(key)) return; const w = typeof v === 'string' && [...theirs.words].find(w => v.includes(w)), bad = w || (theirs.numbers.has(digits(v)) ? v : ''); if (bad) { const m = `${how} was given “${String(bad).slice(0, 80)}”, which came from a service that doesn't let its data be kept. Save only what the person wrote themselves, with the row's id, and read the rest live.`; out.errors.push(m); throw new Error(m); } });
await p.exposeFunction('__ops', async (what, a) => {
  if (what === 'me') return { name: 'Sample Person', role: q.role || 'owner', today: q.today || S.today || '2026-12-16', company: 'Sample Company', currency: S.currency || 'CAD', time: q.time || S.time || '14:20' };
  if (what === 'read') { if (!T.reads.includes(a.source)) throw new Error(`tool.json does not list ${a.source} under reads`); if (q.refuse?.includes(a.source)) throw new Error('Your role does not see that list.'); return q.empty ? [] : S.read?.[a.source] ?? []; }
  if (['list', 'save', 'remove'].includes(what) && !T.drawers.includes(a.drawer)) throw new Error(`tool.json does not list the drawer ${a.drawer}`);
  const box = boxes[a?.drawer] ??= [];
  if (what === 'list') return q.empty || (q.first && !out.saved) ? [] : box;
  if (what === 'save') { notTheirs(a.data, 'ops.save'); if (q.first && !out.saved) for (const k in boxes) boxes[k].length = 0; out.saved++; const r = { id: a.id ?? `n${++n}`, data: a.data, by: 'Sample Person', mine: true, at: new Date().toISOString() }, i = box.findIndex(x => x.id === a.id); if (i >= 0) box[i] = r; else box.unshift(r); return r; }
  if (what === 'remove') { boxes[a.drawer] = box.filter(x => x.id !== a.id); return { ok: true }; }
  if (what === 'propose') { if (!T.proposes.includes(a.kind)) throw new Error(`tool.json does not list ${a.kind} under proposes`); notTheirs(a, 'ops.propose'); out.proposed.push(a); return { saved: !q.sayNo }; }
  if (what === 'picture') { if (!(T.feeds ?? []).includes(a.name)) throw new Error(`tool.json does not list ${a.name} under feeds`); if (!JSON.stringify(S.feeds?.[a.name] ?? '').includes(JSON.stringify(String(a.url)))) throw new Error('That address is not in the feed.'); const h = [...String(a.url)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7); return q.empty || q.refuse?.includes(a.name) ? '' : `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="hsl(${h} 35% 45%)"/><circle cx="160" cy="90" r="34" fill="#fff8"/></svg>`)}`; }
  if (what === 'video' || what === 'keep') {
    const k = ['feeds', 'looks', 'sends'].find(k => (T[k] ?? []).includes(a.name)); if (!k) throw new Error(`tool.json does not list ${a.name} under feeds, looks or sends`);
    if (what === 'keep' && K.live?.includes(a.name)) { const m = `ops.keep can't save a picture or video from ${a.name}: that service doesn't let its data be kept.`; out.errors.push(m); throw new Error(m); }
    if (what === 'keep' && !(T.uses ?? []).includes('files')) throw new Error('tool.json does not list files under uses');
    if (!JSON.stringify(S[k]?.[a.name] ?? '').includes(String(a.url))) throw new Error(`That address is not in what ${a.name} answered.`);
    if (what === 'video') return { film: fs.readFileSync(`${K_}/sample.webm`).toString('base64') };
    out.proposed.push({ keep: a.title, from: a.name }); return q.sayNo ? { saved: false } : { saved: true, name: `${a.title}.mp4`, folder: 'Videos', opens: '/files' };
  }
  if (what === 'give') {
    if (!(T.sends ?? []).includes(a.name)) throw new Error(`tool.json does not list ${a.name} under sends`);
    if (K.sends?.[a.name] && !K.sends[a.name].properties?.file) { const m = `ops.give('${a.name}'): that one takes no file. Use ops.send.`; out.errors.push(m); throw new Error(m); }
    out.proposed.push({ give: a.name, what: a.what ?? '' }); if (q.sayNo) return { sent: false, said: '', data: null, file: null };
    if (S.sends?.[a.name] === undefined) throw new Error(`src/sample.json has nothing for ${a.name} under sends`);
    return { sent: true, said: 'Done.', data: S.sends[a.name], file: { name: a.kind === 'video' ? 'Shop floor.mp4' : 'Front counter.jpg', picture: a.kind === 'video' || a.kind === 'audio' ? '' : `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#7a8a94"/><circle cx="470" cy="110" r="44" fill="#d9c27a"/><path d="M0 360 220 170 360 290 450 220 640 360z" fill="#3e4a52"/></svg>')}` } };
  }
  if (what === 'feed' || what === 'look' || what === 'send') {
    const k = `${what}s`; if (!(T[k] ?? []).includes(a.name)) throw new Error(`tool.json does not list ${a.name} under ${k}`);
    const takes = K[k]?.[a.name]; if (takes) { const known = Object.keys(takes.properties ?? {}), gave = Object.keys(a.send ?? {}), miss = (takes.required ?? []).filter(x => a.send?.[x] === undefined || a.send[x] === ''), odd = known.length ? gave.filter(x => !known.includes(x)) : [];
      if (miss.length || odd.length) { const m = `ops.${what}('${a.name}') ${[miss.length && `is missing ${miss.join(', ')}`, odd.length && `was given ${odd.join(', ')}, which it does not take`].filter(Boolean).join(' and ')}. It takes ${known.join(', ') || 'nothing'}.`; out.errors.push(m); throw new Error(m); } }
    if (what === 'send') { out.proposed.push({ send: a.name, ...a.send }); return { sent: !q.sayNo, said: q.sayNo ? '' : 'Done.', data: q.sayNo ? null : S.sends?.[a.name] ?? null }; }
    const d = S[k]?.[a.name]; if (d === undefined) throw new Error(`src/sample.json has nothing for ${a.name} under ${k}`);
    if (q.refuse?.includes(a.name)) { if (what === 'look') throw new Error('Your role can’t use that service.'); return { data: null, at: '', from: 'The service', problem: 'The service could not be reached.' }; }
    const none = x => Array.isArray(x) ? [] : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, Array.isArray(v) ? [] : v])) : x;
    const data = q.empty ? none(d) : d; return what === 'look' ? data : { data, at: '2026-12-16T15:00:00Z', from: 'The service', problem: '' };
  }
  const use = { scan: 'scan', prices: 'prices', find: 'web', write: 'write' }[what];
  if (use) {
    if (!(T.uses ?? []).includes(use)) throw new Error(`tool.json does not list ${use} under uses`);
    if (q.refuse?.includes(use)) throw new Error('Your administrator has turned this off for your account. Type it in instead.');
    if (what === 'scan') return q.empty || q.sayNo ? { rows: [], unread: [], cancelled: !!q.sayNo } : { rows: S.scan?.rows ?? [], unread: S.scan?.unread ?? [], cancelled: false };
    if (what === 'write') {   // The same rules as the real one, so a mistake shows here and not at the first press.
      const bad = !String(a?.ask ?? '').trim() ? 'ops.write needs ask' : !pressed ? 'ops.write only works right after the person presses a button' : ++wrote > 6 ? 'ops.write was called more than 6 times for one press: ask for pieces in one call' : ''; if (bad) { out.errors.push(bad); throw new Error(bad); }
      const pieces = Object.fromEntries((a.pieces ?? []).map(x => [x.key, S.write?.pieces?.[x.key] ?? `A made-up text for ${x.label ?? x.key}.`])); return { text: a.pieces?.length ? Object.values(pieces).join('\n\n') : S.write?.text ?? 'A made-up text.', pieces };
    }
    if (what === 'find') return S.find ?? { answer: 'A made-up answer.', facts: [], sources: [] };
    return (a.symbols ?? []).map(x => S.prices?.[x.symbol] ? { symbol: x.symbol, note: 'From the web, so it can be delayed.', ...S.prices[x.symbol] } : { symbol: x.symbol, price: null, currency: '', as_of: '', source: '', url: '', note: 'No page stated a price for it. Type the price.' });
  }
  if (what === 'brand') return { company: 'Sample Company', logo: '', colours: '', fonts: '', tagline: '', describes: '', ...(fs.existsSync(`${W}/src/brand.json`) ? JSON.parse(fs.readFileSync(`${W}/src/brand.json`, 'utf8')) : {}) };
  if (what === 'file') {
    if (!(T.uses ?? []).includes('film') && !(T.pictures ?? []).includes(a.name)) { const m = `tool.json does not list ${a.name} under pictures`; out.errors.push(m); throw new Error(m); }
    if (q.refuse?.includes('file')) throw new Error('This video uses a file from Files that you can’t open, so it won’t play for you. Ask an owner to share it.');
    const l = `${W}/out/given/list.json`, x = fs.existsSync(l) ? JSON.parse(fs.readFileSync(l, 'utf8'))[a.name] : null; if (!x) throw new Error(`There is no file called ${a.name}.`);
    return { film: fs.readFileSync(`${W}/out/given/${x.file}`).toString('base64'), type: x.type };
  }
  if (what === 'keepFilm') { if (!(T.uses ?? []).includes('film')) throw new Error('tool.json does not list film under uses'); out.proposed.push({ keepFilm: a.title }); return q.sayNo ? { saved: false } : { saved: true, name: `${a.title}.mp4`, folder: 'Videos', opens: '/files' }; }
  if (what === 'open') return { ok: true };
  throw new Error(`Ops has no ${what}`);
});
// Browsers only play and make video on a page with a safe address. Answered here from memory: nothing listens and nothing goes out.
await p.route('http://localhost/', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
const show = async () => {
await p.goto('http://localhost/');
await p.setContent(`<!doctype html><html lang="en" data-theme="${q.night ? 'night' : 'paper'}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${fs.existsSync(`${W}/out/tool.css`) ? fs.readFileSync(`${W}/out/tool.css`, 'utf8') : ''}${T.full ? 'html,body{height:100%}#root{padding:0;max-width:none;min-height:100%}' : ''}</style></head><body><div id="root"></div></body></html>`);
await p.evaluate(() => { addEventListener('message', async e => { const d = e.data; if (!d || d.ops !== 1 || !d.what) return; try { let value = await window.__ops(d.what, d.args); if (d.what === 'video' || d.what === 'file') value = new Blob([Uint8Array.from(atob(value.film), c => c.charCodeAt(0))], { type: value.type ?? 'video/webm' }); postMessage({ ops: 2, id: d.id, value }, '*'); } catch (x) { postMessage({ ops: 2, id: d.id, error: String(x.message || x).replace(/^Error: /, '') }, '*'); } }); });
await p.addScriptTag({ content: fs.readFileSync(`${W}/out/tool.js`, 'utf8') });
await p.waitForTimeout(fs.existsSync(`${W}/out/given`) && ((T.uses ?? []).includes('film') || T.pictures?.length) ? 2500 : 400);
};
await show();
for (const s of q.steps ?? []) {
  if (s.click || s.text) { pressed = true; wrote = 0; }
  try {
    if (s.click) await p.getByRole(s.role || 'button', { name: s.click }).first().click({ timeout: 3000 });
    else if (s.text) await p.getByText(s.text).first().click({ timeout: 3000 });
    else if (s.fill) await p.getByLabel(s.fill[0]).first().fill(String(s.fill[1]), { timeout: 3000 });
    else if (s.choose) await p.getByLabel(s.choose[0]).first().selectOption(String(s.choose[1]), { timeout: 3000 });
  } catch (e) { out.errors.push(`step ${JSON.stringify(s)} failed: ${String(e.message).split('\n')[0]}`); break; }
  await p.waitForTimeout(200);
}
out.text = (await p.innerText('body')).slice(0, 5000);
out.sideways = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
out.bad = /\b(NaN|undefined|\[object Object\]|Invalid Date)\b/.exec(out.text)?.[0];
// Words left in the browser's own typeface look unfinished beside designed ones.
if (T.full) out.plain = await p.evaluate(() => {
  const w = document.createTreeWalker(document.getElementById('root'), NodeFilter.SHOW_TEXT); let plain = 0, all = 0, eg = '';
  while (w.nextNode()) { const s = w.currentNode.data.trim(), e = w.currentNode.parentElement; if (!s || !e || !e.getClientRects().length) continue; all += s.length; if (/^["']?(arial|helvetica|system-ui|-apple-system|sans-serif|serif|times|georgia|verdana|monospace|ui-|courier)/i.test(getComputedStyle(e).fontFamily)) { plain += s.length; eg ||= s.slice(0, 40); } }
  return all && plain / all > .1 ? `"${eg}"` : undefined;
});
// A word cut in two by a box too narrow for it: a stamp on a name read "CHECKE / D IN" (a gym, 2026-12-24).
out.split = await p.evaluate(() => {
  const w = document.createTreeWalker(document.getElementById('root'), NodeFilter.SHOW_TEXT), r = document.createRange();
  while (w.nextNode()) { const n = w.currentNode, e = n.parentElement; if (!e || !e.getClientRects().length || getComputedStyle(e).writingMode !== 'horizontal-tb') continue;
    for (const m of n.data.matchAll(/(?<![\p{L}\p{N}@./_-])\p{L}{3,16}(?![\p{L}\p{N}@/_-])/gu)) { r.setStart(n, m.index); r.setEnd(n, m.index + 1); const a = r.getBoundingClientRect(); r.setStart(n, m.index + m[0].length - 1); r.setEnd(n, m.index + m[0].length); const z = r.getBoundingClientRect(); if (a.height && z.height && z.top >= a.bottom - a.height * .3 && z.left < a.right + a.width) return m[0]; } }
});
// A screw, a pin or a dot set at a fixed place lies on a letter once the words wrap on a phone: a screw stood on the I of
// "Ironbark", a pin on "on file" (a gym and loaner hoses, 2026-12-24). Only small things on top: a bell behind an hour is the design.
if (T.full) out.over = await p.evaluate(() => {
  const root = document.getElementById('root'), px = v => parseFloat(v) || 0, clear = c => c === 'transparent' || /^rgba\(.*, 0\)$/.test(c), small = r => r.width >= 5 && r.height >= 5 && r.width <= 64 && r.height <= 64;
  const painted = s => s.backgroundImage !== 'none' || !clear(s.backgroundColor) || ['Top', 'Left'].some(k => px(s[`border${k}Width`]) && s[`border${k}Style`] !== 'none' && !clear(s[`border${k}Color`])), shown = s => s.display !== 'none' && s.visibility === 'visible' && +s.opacity > .2;
  const bits = [], y0 = scrollY;
  for (const e of root.querySelectorAll('*')) {
    if (bits.length > 600) break; if (e.closest('svg') && e.localName !== 'svg' || !e.getClientRects().length) continue; const s = getComputedStyle(e); if (!shown(s)) continue;
    if (['absolute', 'fixed'].includes(s.position) && !e.innerText?.trim() && !e.matches('button,a,input,select,textarea') && (e.matches('img,svg,canvas') || painted(s)) && small(e.getBoundingClientRect())) bits.push({ e, at: () => e.getBoundingClientRect() });
    for (const which of ['::before', '::after']) {
      const q = getComputedStyle(e, which); if (q.content === 'none' || q.content === 'normal' || q.position !== 'absolute' || +q.zIndex < 0 || !shown(q) || !painted(q) || /[\p{L}\p{N}]/u.test(q.content.replace(/^url\(.*\)$/, ''))) continue;
      const grow = q.boxSizing === 'border-box' ? [0, 0] : [px(q.borderLeftWidth) + px(q.borderRightWidth) + px(q.paddingLeft) + px(q.paddingRight), px(q.borderTopWidth) + px(q.borderBottomWidth) + px(q.paddingTop) + px(q.paddingBottom)], width = px(q.width) + grow[0], height = px(q.height) + grow[1]; if (!small({ width, height })) continue;
      let box = e; while (box !== document.documentElement && getComputedStyle(box).position === 'static' && getComputedStyle(box).transform === 'none') box = box.parentElement;
      const m = /matrix\(1, 0, 0, 1, ([-\d.]+), ([-\d.]+)\)/.exec(q.transform) ?? [0, 0, 0];
      bits.push({ e, drawn: true, at: () => { const b = box.getBoundingClientRect(), left = b.left + box.clientLeft + px(q.left) + px(q.marginLeft) + +m[1], top = b.top + box.clientTop + px(q.top) + px(q.marginTop) + +m[2]; return { left, top, right: left + width, bottom: top + height, width, height }; } });
    }
  }
  if (!bits.length) return;
  const st = document.createElement('style'); st.textContent = '#root *,#root *::before,#root *::after{pointer-events:auto!important}'; document.head.append(st);
  try {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), g = document.createRange();
    while (w.nextNode()) {
      const n = w.currentNode, e = n.parentElement; if (!n.data.trim() || !e || !e.getClientRects().length || !shown(getComputedStyle(e))) continue; g.selectNodeContents(n); const all = g.getBoundingClientRect();
      for (const b of bits) {
        const near = b.at(); if (near.right < all.left || near.left > all.right || near.bottom < all.top || near.top > all.bottom) continue;
        for (let i = 0; i < Math.min(n.data.length, 400); i++) {
          if (!/[\p{L}\p{N}]/u.test(n.data[i])) continue; g.setStart(n, i); g.setEnd(n, i + 1); let c = g.getBoundingClientRect(), o = b.at();
          const lies = () => { const l = Math.max(c.left, o.left), r = Math.min(c.right, o.right), t = Math.max(c.top + c.height * .2, o.top), z = Math.min(c.bottom - c.height * .18, o.bottom); return r - l >= 2 && z - t >= 2 && [(l + r) / 2, (t + z) / 2]; };
          let at = lies(); if (!at) continue; if (at[1] < 0 || at[1] > innerHeight) { scrollTo(0, scrollY + at[1] - innerHeight / 2); c = g.getBoundingClientRect(); o = b.at(); at = lies(); if (!at) continue; }
          const top = document.elementFromPoint(...at); if (!top) continue;
          if (b.drawn ? top === b.e : top === b.e || b.e.contains(top)) return e.innerText.trim().replace(/\s+/g, ' ').slice(0, 40);
        }
      }
    }
  } finally { st.remove(); scrollTo(0, y0); }
});
// A tool with the whole screen has Ops' back button over its bottom left corner: nothing to press or read may end up under it for good.
if (T.full) out.corner = await p.evaluate(async () => {
  const y = scrollY, words = e => [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && !e.closest('[aria-hidden=true]'); scrollTo(0, 1e6); await new Promise(r => requestAnimationFrame(r)); const H = innerHeight;
  const hit = [...document.querySelectorAll('#root *')].filter(e => e.matches('button,a,input,select,textarea,[role=button],[role=tab]') || words(e)).find(e => { const r = e.getBoundingClientRect(); if (!r.width || !r.height || r.left > 200 || r.right < 20 || r.bottom < H - 58 || r.top > H - 20) return false; const at = document.elementFromPoint(Math.max(r.left, 0) + Math.min(20, r.width / 2), Math.min(H - 14, Math.max(r.top + 2, (Math.max(r.top, H - 64) + Math.min(r.bottom, H - 14)) / 2))); return !!at && (e === at || e.contains(at)); });
  scrollTo(0, y); return hit ? (hit.innerText || hit.getAttribute('aria-label') || hit.localName).trim().split('\n')[0].slice(0, 60) : undefined;
});
// That button is in every picture, where people have it: left out, nobody saw it lying on a name (a gym, 2026-12-24).
const shoot = async o => {
  if (T.full) await p.evaluate(() => { if (document.getElementById('ops-back')) return; const b = document.createElement('div'); b.id = 'ops-back'; b.setAttribute('aria-hidden', 'true'); b.style.cssText = 'position:fixed;left:18px;bottom:18px;width:79px;height:46px;border-radius:23px;background:#fff;box-shadow:0 2px 12px #0003;z-index:2147483647;pointer-events:none;display:grid;place-items:center'; b.innerHTML = '<svg width="44" height="18" viewBox="0 0 44 18" fill="none" stroke="#111827" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3 4 9l6 6M33 11l4-4 4 4"/></svg>'; document.body.append(b); });
  await p.screenshot({ type: 'jpeg', quality: 70, ...o });
};
// whole: down to the end of the page, two screens at most. A screen behind a press was judged by its top half only (2026-12-24).
if (q.whole) { const v = p.viewportSize(), tall = await p.evaluate(() => { scrollTo(0, 0); return document.documentElement.scrollHeight; }); await p.setViewportSize({ width: v.width, height: Math.min(Math.max(tall, v.height), v.height * 2) }); await p.waitForTimeout(100); }
await shoot({ path: `${W}/out/look.jpg`, fullPage: false });
// What is left of the first screen with its top covered: a designed banner over a plain page looks designed until then.
if (q.first) { const v = p.viewportSize(); await shoot({ path: `${W}/out/below.jpg`, clip: { x: 0, y: Math.round(v.height * .34), width: v.width, height: Math.round(v.height * .66) } }); }
// A way between screens is a tab, or one of a few things in a <nav>. A <nav> of twelve clients is the work itself.
const WAYS = `const way = e => e.matches('[role=tab]') || !!e.closest('[role=tablist]') || !!e.closest('nav') && e.closest('nav').querySelectorAll('button,a').length <= 8;`;
// Every other screen as they find it: tour is how many of those to open and picture, each from a fresh start.
if (q.tour) {
  const at = '[role=tab], nav button, nav a', seen = new Set(); out.tour = [];
  const all = await p.locator(at).evaluateAll((l, W) => { const way = new Function('e', `${W} return way(e)`); return l.map((e, i) => ({ i, name: (e.innerText || '').trim().split('\n')[0].slice(0, 80), ok: way(e) && !!e.getClientRects().length && !(e.getAttribute('aria-selected') === 'true' || !!e.getAttribute('aria-current')?.replace('false', '') || e.getAttribute('aria-pressed') === 'true') })); }, WAYS);
  for (const x of all) {
    if (out.tour.length >= q.tour || late()) break; if (!x.ok || !/\p{L}/u.test(x.name) || seen.has(x.name)) continue; seen.add(x.name);
    try { await show(); await p.locator(at).nth(x.i).click({ timeout: 2000 }); await p.waitForTimeout(250); await p.evaluate(() => scrollTo(0, 0)); const file = `out/look-${out.tour.length + 2}.jpg`; await shoot({ path: `${W}/${file}` }); out.tour.push({ name: x.name, file }); } catch { continue; }
  }
}
// What is behind the first thing they would press, from a fresh start: one car, one client, one night. It is where most of the
// work is done, and it is the screen nobody looks at (a car hire, 2026-12-24). The largest thing to press that isn't a way between screens.
if (q.press && !late()) try {
  await show(); const like = 'button, a, [role=button]', before = await p.innerText('#root');
  const order = await p.locator(like).evaluateAll((l, W) => { const way = new Function('e', `${W} return way(e)`); return l.map((e, i) => { const r = e.getBoundingClientRect(); return { i, name: (e.innerText || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 60), size: r.width * r.height, ok: r.width >= 40 && r.height >= 32 && r.top >= innerHeight * .1 && r.top < innerHeight && r.height < innerHeight * .9 && !way(e) && !e.disabled }; }).filter(x => x.ok && /\p{L}/u.test(x.name)).sort((a, b) => b.size - a.size).slice(0, 4); }, WAYS);
  for (const { i, name } of order) {
    if (late()) break; try { await p.locator(like).nth(i).click({ timeout: 2000 }); } catch { continue; }
    await p.waitForTimeout(400); if (await p.innerText('#root') === before) continue;   // it only lit up: try the next one
    const v = p.viewportSize(), tall = await p.evaluate(() => { scrollTo(0, 0); return document.documentElement.scrollHeight; }); await p.setViewportSize({ width: v.width, height: Math.min(Math.max(tall, v.height), v.height * 2) }); await p.waitForTimeout(100);
    await shoot({ path: `${W}/out/pressed.jpg` }); out.pressed = { name, file: 'out/pressed.jpg' }; break;
  }
} catch { /* the pictures there are will do */ }
await b.close(); console.log(JSON.stringify(out));
