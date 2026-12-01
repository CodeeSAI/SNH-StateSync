const appCache = 'resumepoint-shell-__CACHE_VERSION__';
const appFiles = /* __APP_ASSETS__ */ [];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(appCache).then(cache => cache.addAll(appFiles)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return;
  }
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(async () => {
      const cache = await caches.open(appCache);
      return await cache.match('/') ?? Response.error();
    }));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(caches.match(url.pathname).then(response => response ?? fetch(event.request)));
  }
});
