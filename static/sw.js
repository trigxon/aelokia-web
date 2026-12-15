/**
 * AELOKIA service worker — offline app shell + smart asset caching.
 *
 * Strategy:
 *  - hashed /_app assets + fonts: cache-first (immutable)
 *  - navigations: network-first, fall back to cached shell (offline)
 *  - artwork images: stale-while-revalidate with an LRU cap (300 entries)
 *  - Audius / LRCLIB API calls: never cached (always live)
 */
const VERSION = 'aelokia-v1.0.0';
const SHELL_CACHE = `${VERSION}-shell`;
const ASSET_CACHE = `${VERSION}-assets`;
const IMAGE_CACHE = `${VERSION}-images`;
const IMAGE_LIMIT = 300;

self.addEventListener('install', (e) => {
	e.waitUntil(
		caches
			.open(SHELL_CACHE)
			.then((c) => c.addAll(['/', '/favicon.svg', '/manifest.webmanifest']))
			.catch(() => undefined)
			.then(() => self.skipWaiting())
	);
});

self.addEventListener('activate', (e) => {
	e.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)))
			)
			.then(() => self.clients.claim())
	);
});

async function trimCache(name, max) {
	const cache = await caches.open(name);
	const keys = await cache.keys();
	if (keys.length > max) {
		await Promise.all(keys.slice(0, keys.length - max).map((k) => cache.delete(k)));
	}
}

self.addEventListener('fetch', (e) => {
	const req = e.request;
	const url = new URL(req.url);

	// Only cache GET, same-origin app assets + artwork from Audius CDNs.
	const isSameOrigin = url.origin === self.location.origin;
	const isAppAsset = isSameOrigin && (url.pathname.startsWith('/_app/') || url.pathname.startsWith('/icons/'));
	const isImage =
		req.destination === 'image' &&
		(url.hostname.endsWith('.audius.co') || url.hostname.endsWith('.audius.openplayer.org') || url.hostname.endsWith('.monophonic.digital') || url.hostname.endsWith('.r2.cloudflarestorage.com') || url.hostname.endsWith('.cloudflarestorage.com'));
	const isFont = url.hostname.includes('fonts.gstatic.com');

	if (req.method !== 'GET') return;
	if (!isSameOrigin && !isImage && !isFont) return;

	// Never cache the Audius/LRCLIB JSON APIs — data must be live.
	if (
		url.hostname === 'api.audius.co' ||
		url.hostname === 'lrclib.net' ||
		url.hostname.includes('discoveryprovider') ||
		url.hostname.includes('audius-discovery')
	) {
		return;
	}

	// 1 — hashed assets & fonts: cache-first
	if (isAppAsset || isFont) {
		e.respondWith(
			caches.match(req).then(
				(hit) =>
					hit ||
					fetch(req).then((res) => {
						if (res.ok) {
							const clone = res.clone();
							caches.open(ASSET_CACHE).then((c) => c.put(req, clone));
						}
						return res;
					})
			)
		);
		return;
	}

	// 2 — artwork: stale-while-revalidate with LRU trim
	if (isImage) {
		e.respondWith(
			caches.open(IMAGE_CACHE).then(async (cache) => {
				const hit = await cache.match(req);
				const network = fetch(req)
					.then((res) => {
						if (res.ok) {
							cache.put(req, res.clone());
							trimCache(IMAGE_CACHE, IMAGE_LIMIT);
						}
						return res;
					})
					.catch(() => hit);
				return hit || network;
			})
		);
		return;
	}

	// 3 — navigations: network-first with offline shell fallback
	if (req.mode === 'navigate') {
		e.respondWith(
			fetch(req)
				.then((res) => {
					const clone = res.clone();
					caches.open(SHELL_CACHE).then((c) => c.put('/', clone));
					return res;
				})
				.catch(async () =>
					(await caches.match('/')) ||
					new Response('AELOKIA is offline', { status: 503, headers: { 'Content-Type': 'text/plain' } })
				)
		);
	}
});
