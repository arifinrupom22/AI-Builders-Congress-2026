/*
 * LearnSphere AI service worker.
 *
 * Only public application shell files are cached. API requests are never
 * handled by this worker: they can contain a learner's private material,
 * quizzes and plans, and a shared Cache Storage entry has no per-account
 * boundary. Offline study data is kept by the app in learner-scoped local
 * storage instead.
 */
const CACHE = 'learnsphere-shell-v2';
const CORE = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/logo-mark.png',
  '/icon-192.png',
  '/icon-512.png',
  '/favicon.svg',
];

async function precache() {
  const cache = await caches.open(CACHE);
  await cache.addAll(CORE);
  // Vite fingerprints the JS and CSS. Read them from the built shell so an
  // offline navigation works after the very first visit, not the second.
  try {
    const response = await fetch('/index.html', { cache: 'no-store' });
    if (!response.ok) return;
    const html = await response.clone().text();
    await cache.put('/index.html', response);
    const assets = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
      .map((match) => match[1])
      .filter((url) => url.startsWith('/assets/'));
    if (assets.length > 0) await cache.addAll(assets);
  } catch {
    // The next online visit fills the runtime cache instead.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Private API responses stay out of Cache Storage.
  if (url.pathname.startsWith('/api/')) return;

  // A navigation is network-first so a new deployment is picked up; the cached
  // shell is the fallback when the network is unavailable.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) caches.open(CACHE).then((cache) => cache.put('/index.html', response.clone()));
          return response;
        })
        .catch(() => caches.match('/index.html')),
    );
    return;
  }

  // Static assets are cache-first and refreshed in the background.
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) caches.open(CACHE).then((cache) => cache.put(request, response.clone()));
          return response;
        })
        .catch(() => cached);
      return cached ?? network;
    }),
  );
});
