// Service worker: push notifications, and enough caching that the app opens and My day / tickets work with no signal.
const SHELL = 'sro-shell-v2', DATA = 'sro-data-v1';
// A new version waits until the page has loaded and says so (main.tsx). Taking over sooner stops the old version while it is
// still handing over the page's main file, and Safari and the Mac app then show a blank window (2026-12-23).
self.addEventListener('message', e => { if (e.data === 'take-over') self.skipWaiting(); });
self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(['/', '/logo.svg', '/icon-192.png']).catch(() => {}))); });
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (![SHELL, DATA].includes(k)) await caches.delete(k);
  await self.clients.claim();
})()));
// Reads the field needs offline: their day, meta, who they are, the tickets list.
const OFFLINE_API = /^\/api\/(me$|ops\/(meta|sheets|tickets(\?|$)|pretrip-items))/;
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method === 'POST' && req.url.endsWith('/api/auth/signout')) caches.delete(DATA);   // nothing of theirs left on a shared phone
  if (req.method !== 'GET') return;
  const url = new URL(req.url); if (url.origin !== location.origin) return;
  if (/^\/(oauth\/|mcp$|\.well-known\/)/.test(url.pathname)) return;   // an AI app's sign-in only passes through here: never kept as the app's page
  if (req.mode === 'navigate') {   // network first, the cached app when there's no signal
    e.respondWith(fetch(req).then(r => { const copy = r.clone(); caches.open(SHELL).then(c => c.put('/', copy)); return r; }).catch(() => caches.match('/')));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {   // hashed build files never change: cache first
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => { if (r.ok && !/html/.test(r.headers.get('content-type') || '')) { const copy = r.clone(); caches.open(SHELL).then(c => c.put(req, copy)); } return r; })));
    return;
  }
  if (OFFLINE_API.test(url.pathname + url.search) && !req.headers.get('x-view-as')) {
    e.respondWith(fetch(req).then(r => { if (r.ok) { const copy = r.clone(); caches.open(DATA).then(c => c.put(req, copy)); } return r; }).catch(() => caches.match(req).then(hit => hit || new Response(JSON.stringify({ error: 'No signal' }), { status: 503, headers: { 'content-type': 'application/json' } }))));
  }
});
self.addEventListener('push', event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { title: 'OSMOSIS', body: event.data && event.data.text() }; }
  event.waitUntil(self.registration.showNotification(d.title || 'OSMOSIS', {
    body: d.body || '', icon: '/icon-192.png', badge: '/icon-192.png', data: { url: d.url || '/' }, tag: d.url || 'sh',
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) { await c.navigate(url); return c.focus(); } }
    return self.clients.openWindow(url);
  })());
});
