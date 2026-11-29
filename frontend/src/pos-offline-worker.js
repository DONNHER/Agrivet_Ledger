const PREFIX = 'argivit-pos-shell-';
const CACHE = PREFIX + VERSION;
const assetPaths = new Set(ASSETS.slice(1));

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })))
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith(PREFIX) && key !== CACHE)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Network-first with cached SPA shell fallback for all navigation routes
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, { signal: AbortSignal.timeout(4000) });
        if (response.ok || response.status < 500) {
          if (response.ok && url.pathname === '/') {
            const copy = response.clone();
            void caches.open(CACHE).then((cache) => cache.put('/', copy));
          }
          return response;
        }
      } catch {
        // The previously installed shell remains available during an outage.
      }
      return (await (await caches.open(CACHE)).match('/')) ?? Response.error();
    })());
    return;
  }

  // Cache-first for Vite content-hashed static assets & public media
  if (assetPaths.has(url.pathname) || url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(url.pathname);
      if (cached) return cached;
      const network = await fetch(request);
      if (network.ok) {
        void cache.put(url.pathname, network.clone());
      }
      return network;
    })());
  }
});
