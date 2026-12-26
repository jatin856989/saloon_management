// Offline shell, cached assets and push notifications.
const V = 'salon-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== V) await caches.delete(k);
  await self.clients.claim();
})()));

const area = (path) => (path.match(/^\/(s\/[^/]+|owner|admin)\//) || ['/'])[0];
async function networkFirst(req, key) {
  const cache = await caches.open(V);
  try {
    const res = await fetch(req, { signal: AbortSignal.timeout(8000) });
    if (res.ok) await cache.put(key, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(key);
    if (hit) return hit;
    throw err;
  }
}
const OFFLINE = '<!doctype html><meta name=viewport content="width=device-width"><title>Offline</title><body style="font:16px system-ui;display:grid;place-content:center;min-height:90vh;text-align:center"><h1>You are offline</h1><p>Check your connection, then try again.</p><p><a href="">Try again</a></p>';

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/media/')) {
    // These never change under the same name.
    e.respondWith((async () => {
      const cache = await caches.open(V);
      const hit = await cache.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) await cache.put(e.request, res.clone());
      return res;
    })());
  } else if (e.request.mode === 'navigate') {
    e.respondWith(networkFirst(e.request, area(url.pathname)).catch(() => new Response(OFFLINE, { headers: { 'content-type': 'text/html' } })));
  } else if (/^\/api\/s\/[^/]+$/.test(url.pathname)) {
    e.respondWith(networkFirst(e.request, url.pathname)); // the public salon page only, nothing private
  }
});

self.addEventListener('push', (e) => {
  const n = e.data ? e.data.json() : { title: 'Salon', body: '', url: '/' };
  const m = n.url.match(/^\/s\/[^/]+\//);
  e.waitUntil(self.registration.showNotification(n.title, { body: n.body, icon: `${m ? m[0] : '/'}icon-192.png`, data: { url: n.url } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data.url, location.origin);
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const same = open.find((c) => area(new URL(c.url).pathname) === area(url.pathname));
    if (same) { await same.focus(); return same.navigate(url.href); }
    return self.clients.openWindow(url.href);
  })());
});
