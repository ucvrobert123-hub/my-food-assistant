/* My Assistant PWA service worker.
   Keep this file limited to caching/network behaviour. UI and planner code
   belongs in index.html / zero-cooking.js, never in the service worker. */
const CACHE_NAME = 'my-assistant-shell-v7';
const SHELL_FILES = ['./', './index.html', './manifest.json', './zero-cooking.js'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Do not fail installation if GitHub Pages has not published an optional asset yet.
    await Promise.all(SHELL_FILES.map(async path => {
      try { await cache.add(new Request(new URL(path, self.registration.scope), { cache: 'reload' })); }
      catch (error) { /* A later navigation/fetch can populate this resource. */ }
    }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // Remove both the current shell cache prefix and legacy v5 cache names.
    await Promise.all(keys
      .filter(key => key !== CACHE_NAME && (key.startsWith('my-assistant-shell-') || key.startsWith('my-assistant-v')))
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          try {
            const cache = await caches.open(CACHE_NAME);
            await cache.put(new URL('./index.html', self.registration.scope), response.clone());
          } catch (cacheError) { /* Network response is still usable if caching fails. */ }
        }
        return response;
      } catch (error) {
        const cached = await caches.match(request) || await caches.match(new URL('./index.html', self.registration.scope));
        return cached || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response && response.ok) {
        try {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        } catch (cacheError) { /* Serve the network response even if storage is unavailable. */ }
      }
      return response;
    } catch (error) {
      return Response.error();
    }
  })());
});
