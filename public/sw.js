// Caches the app shell only, so the phone can reload mid-game without a signal.
// Never touches /api, board data, or card images.
const CACHE = 'boardcast-shell-v1';

async function cacheShell() {
  const cache = await caches.open(CACHE);
  const res = await fetch('/', { cache: 'no-store' });
  if (!res.ok) throw new Error('shell unavailable');
  const html = await res.clone().text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  await cache.addAll(assets);
  await cache.put('/', res);
}

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(cacheShell());
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return;
  if (e.request.mode === 'navigate') {
    e.respondWith((async () => {
      const cached = await caches.match('/');
      const live = fetch(e.request).then((r) => {
        if (!r.ok) throw new Error('bad shell');
        e.waitUntil(cacheShell().catch(() => {}));
        return r;
      });
      if (!cached) return live;
      const slow = new Promise((resolve) => setTimeout(() => resolve(cached), 3000));
      return Promise.race([live.catch(() => cached), slow]);
    })());
  } else if (url.pathname.startsWith('/assets/')) {
    e.respondWith((async () => {
      const hit = await caches.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) (await caches.open(CACHE)).put(e.request, res.clone());
      return res;
    })());
  }
});
