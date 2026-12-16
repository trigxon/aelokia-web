/**
 * AELOKIA service worker.
 *
 * Strategy:
 * - App shell (same-origin static assets, immutable hashed filenames): cache-first.
 * - Navigation requests: network-first with cache fallback, so the SPA works
 *   offline once visited.
 * - Provider APIs (Audius, LRCLIB) are NEVER cached here — they must
 *   stay fresh and respect the providers' rate expectations.
 */

const VERSION = 'aelokia-v2';
const SHELL_CACHE = `${VERSION}-shell`;
const NAV_CACHE = `${VERSION}-nav`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(['/', '/favicon.svg', '/manifest.webmanifest']))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Only handle same-origin GETs. Provider APIs are always passed through.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(NAV_CACHE).then((c) => c.put('/', copy));
          return res;
        })
        .catch(() => caches.open(NAV_CACHE).then((c) => c.match('/')).then((r) => r ?? caches.open(SHELL_CACHE).then((c) => c.match('/'))),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icon-') || url.pathname === '/favicon.svg' || url.pathname === '/apple-touch-icon.png' || url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      caches.open(SHELL_CACHE).then((cache) =>
        cache.match(event.request).then(
          (hit) =>
            hit ??
            fetch(event.request).then((res) => {
              if (res.ok) cache.put(event.request, res.clone());
              return res;
            }),
        ),
      ),
    );
  }
});
