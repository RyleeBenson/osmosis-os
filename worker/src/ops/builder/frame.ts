// The walled-off page a built tool runs in. It is the same empty shell for every tool and holds nothing: the Ops screen
// around it hands it the tool's code, and the tool talks back only by messages (builder/kit/ops.ts).
// - `sandbox allow-scripts` with no same-origin: it can't read Ops' page, sign-in, cookies or storage.
// - `default-src 'none'`: no fetch, picture, video, frame, form or font from anywhere. Ops hands over what it fetched itself.
// - It can't send itself to another address: the Ops page only allows frames from Ops (frame-src in server/main.ts).
// - Words can't be turned into page code (trusted types): the one policy that may is used once, here, for the tool itself.
// - Video-call connections (no browser's content policy covers them yet) and the few other calls a content policy doesn't cover are taken away before the tool's code runs.
export const FRAME_POLICY = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:; font-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'; require-trusted-types-for 'script'; trusted-types ops; frame-ancestors 'self'";
export const FRAME_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tool</title></head><body><div id="root"></div><script>
(() => {
  const up = parent, gone = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'WebSocket', 'WebTransport', 'EventSource', 'Worker', 'SharedWorker', 'open'];
  for (const k of gone) { try { Object.defineProperty(window, k, { value: undefined, writable: false, configurable: false }); } catch {} }
  // No frames inside the frame (a fresh one would bring those calls back) and no links that look an address up early.
  const bad = n => n.nodeType === 1 && (/^(iframe|frame|object|embed|portal|fencedframe|base|meta)$/i.test(n.localName) || (n.localName === 'link' && !/^stylesheet$/i.test(n.rel)));
  const inserts = ['appendChild', 'insertBefore', 'replaceChild', 'append', 'prepend', 'before', 'after', 'replaceWith', 'replaceChildren', 'insertAdjacentElement', 'moveBefore', 'insertNode', 'surroundContents'];
  for (const o of [Node, Element, Document, DocumentFragment, CharacterData, DocumentType, Range].map(x => x.prototype)) for (const k of inserts) {
    if (!Object.prototype.hasOwnProperty.call(o, k)) continue;
    const real = o[k];
    Object.defineProperty(o, k, { writable: false, configurable: false, value: function (...a) { for (const n of a) if (n && n.nodeType && (bad(n) || (n.querySelectorAll && [...n.querySelectorAll('*')].some(bad)))) throw new Error('A tool cannot add that.'); return real.apply(this, a); } });
  }
  // A page made from a blob or written over this one would be a fresh start without any of the above. A video or a
  // photo Ops fetched is the one thing that may become an address here: whatever it is given is cut to a photo's or a video's type
  // first, so it can never open as a page. A photo keeps a photo's: Safari believes the label and drew nothing (2026-12-24).
  // The browser's own calls are held from before the tool's code runs, so changing them later changes nothing here.
  const make = URL.createObjectURL.bind(URL), cut = Blob.prototype.slice, run = Reflect.apply, type = Object.getOwnPropertyDescriptor(Blob.prototype, 'type').get;
  Object.defineProperty(URL, 'createObjectURL', { writable: false, configurable: false, value: b => { const t = run(type, b, []); return make(run(cut, b, [0, undefined, t === 'video/webm' || t === 'video/quicktime' || t === 'image/jpeg' || t === 'image/png' || t === 'image/webp' || t === 'image/gif' ? t : 'video/mp4'])); } });
  for (const [o, names] of [[Document.prototype, ['open', 'write', 'writeln', 'execCommand']]]) for (const k of names) { try { Object.defineProperty(o, k, { value: undefined, writable: false, configurable: false }); } catch {} }
  // The wall drops every form before the tool hears of it, so a Save button inside a form would do nothing. The tool is told
  // the form was sent; nothing is ever really sent anywhere (form-action 'none' and the sandbox both still hold).
  const told = (form, by) => { if ((by && by.formNoValidate) || form.noValidate || form.reportValidity()) form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: by || null })); };
  addEventListener('click', e => { const by = e.target instanceof Element && e.target.closest('button,input'); if (!by || e.defaultPrevented || by.disabled || !by.form || !/^(submit|image)$/.test(by.type)) return; e.preventDefault(); told(by.form, by); });
  Object.defineProperty(HTMLFormElement.prototype, 'requestSubmit', { writable: false, configurable: false, value: function (by) { told(this, by); } });
  const pass = window.trustedTypes ? trustedTypes.createPolicy('ops', { createScript: x => x }) : { createScript: x => x };
  let started = false;
  addEventListener('message', function first(e) {
    if (e.source !== up || !e.data || e.data.ops !== 0 || started) return;
    const d = e.data; document.documentElement.dataset.theme = d.theme === 'night' ? 'night' : 'paper';
    if (d.code === undefined) return;
    started = true;
    if (d.font) { try { const f = new FontFace('Inter Variable', d.font, { weight: '100 900' }); f.load().then(x => document.fonts.add(x)); } catch {} }
    const s = document.createElement('style'); s.textContent = String(d.css || '') + (d.full ? 'html,body{height:100%}#root{padding:0;max-width:none;min-height:100%}' : '#root{padding:2px 2px 8px;max-width:none}'); document.head.appendChild(s);   // full: the tool has the whole screen and scrolls itself
    const j = document.createElement('script'); j.textContent = pass.createScript(String(d.code)); document.body.appendChild(j);
    if (!d.full) new ResizeObserver(() => up.postMessage({ ops: 1, what: 'size', args: { height: Math.ceil(document.getElementById('root').getBoundingClientRect().height) } }, '*')).observe(document.getElementById('root'));
  });
  addEventListener('message', e => { if (e.source === up && e.data && e.data.ops === 0 && started) document.documentElement.dataset.theme = e.data.theme === 'night' ? 'night' : 'paper'; });
  addEventListener('error', e => up.postMessage({ ops: 1, what: 'error', args: { message: String(e.message).slice(0, 300) } }, '*'));
  up.postMessage({ ops: 1, what: 'hello', args: {} }, '*');
})();
</script></body></html>`;
export const frameResponse = () => new Response(FRAME_HTML, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': FRAME_POLICY, 'x-frame-options': 'SAMEORIGIN', 'x-dns-prefetch-control': 'off', 'referrer-policy': 'no-referrer', 'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=()', 'cache-control': 'no-cache' } });
