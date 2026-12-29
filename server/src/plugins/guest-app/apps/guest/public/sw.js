/*
 * « Mon séjour » service worker (specs/guest-app/guest-app.md rules 21, 52).
 *
 * - The shell (the page, its hashed assets, the fonts, the icons, the default photo) is served from the cache and
 *   opens without network. The page is refreshed on every navigation; the same-name `/fonts`, `/img` and `/icons`
 *   files are stale-while-revalidate, so a release that changes one reaches the device; the hashed `/assets/*` are
 *   cache-first (a name is a content). The hashed files of earlier releases stay in the shell cache until VERSION
 *   changes — accepted (about 0.5-1 MB per release seen).
 * - The booklet and what a session reads to show it (`/me`, `/lodging`, `/booklet…`), and the « Pratique » places
 *   (`/places`, specs/guest-app/guest-app-local-amenities.md rule 9) and the « Le domaine » cards (`/estate`) are read from the network first and from the cache without it; the photos (`/uploads/…`) stale-while-revalidate: the
 *   booklet stays readable offline.
 * - Never cached: the shop, the slots, the quote, the orders, the gate, the sessions — they always need the
 *   network and the app says so (« Connexion nécessaire »).
 * - The data cache holds at most MAX_UPLOADS photos, the oldest dropped first, and is emptied on the page's
 *   `purge` message, sent once the device holds no stay any more: nothing personal stays offline. The shell stays.
 */
const VERSION = 'mon-sejour-v1';
const SHELL = `${VERSION}-shell`;
const DATA = `${VERSION}-data`;
const NEVER = /^\/public\/v1\/guest\/(shop|orders|gate|sessions)(\/|$|\?)/;
const BOOKLET = /^\/public\/v1\/guest\/(me|lodging|booklet|places|estate)(\/|$|\?)/;
const MAX_UPLOADS = 200;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(['/', '/fonts/marcellus-400.woff2', '/fonts/karla-variable.woff2', '/img/hero-domaine.jpg'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Every response of the server carries `Vary: Origin` and the page's own CORS-mode requests (bundle, CSS, fonts) send an Origin the worker's
// precache requests do not: shell lookups ignore Vary — a hashed name or a same-name public file does not change with the Origin.
const SHELL_MATCH = { ignoreVary: true };

// The first load ran before this worker controlled the page: the page hands over what it fetched, and the session reads it needs by name
// (a read still in flight when the worker takes the page is in nobody's list).
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'purge') { event.waitUntil(caches.delete(DATA)); return; }
  if (data.type !== 'warm' || !Array.isArray(data.urls)) return;
  event.waitUntil(Promise.all([
    caches.open(SHELL).then((cache) => Promise.all(urlsOf(data.urls, (p) => !p.startsWith('/public/') && !p.startsWith('/uploads/')).map((u) => cache.add(u).catch(() => null)))),
    // What a session reads to show the app (`/me`, `/lodging`, `/booklet…`, `/places`) was fetched before the worker controlled the page: it joins the data cache,
    // so the first visit already opens offline. Photos and the other `/public/` paths stay out.
    caches.open(DATA).then((cache) => Promise.all(urlsOf(data.urls, (p) => BOOKLET.test(p))
      .map((u) => cache.add(new Request(u, { headers: { Accept: 'application/json' }, credentials: 'same-origin' })).catch(() => null)))),
  ]));
});

const urlsOf = (urls, keep) => urls.filter((u) => { try { return keep(new URL(u).pathname); } catch { return false; } });

/** Keeps the newest MAX_UPLOADS photos of the data cache (Cache Storage lists keys in insertion order). */
async function capUploads(cache) {
  const uploads = (await cache.keys()).filter((r) => new URL(r.url).pathname.startsWith('/uploads/'));
  await Promise.all(uploads.slice(0, Math.max(0, uploads.length - MAX_UPLOADS)).map((r) => cache.delete(r)));
}

const offlineResponse = () => new Response(JSON.stringify({ error: { code: 'NETWORK', message: 'offline' } }), { status: 503, headers: { 'Content-Type': 'application/json' } });

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, cacheName === SHELL ? SHELL_MATCH : undefined);
  const network = fetch(request).then(async (response) => {
    // A full or refused cache never costs the guest the photo itself.
    if (response && response.ok) await cache.put(request, response.clone()).then(() => capUploads(cache)).catch(() => null);
    return response;
  }).catch(() => null);
  if (cached) { network.catch(() => null); return cached; }
  const fresh = await network;
  return fresh || offlineResponse();
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw new Error('offline');
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;
  if (NEVER.test(path)) return;
  if (BOOKLET.test(path)) { event.respondWith(networkFirst(request, DATA).catch(async () => (await caches.match(request)) || offlineResponse())); return; }
  // specs/guest-app/guest-app-estate-map.md rule 12 — videos are never kept on the device (their byte-range requests go to the network too).
  if (/^\/uploads\/.*\.(mp4|mov)$/i.test(path)) return;
  if (path.startsWith('/uploads/')) { event.respondWith(staleWhileRevalidate(request, DATA)); return; }
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(SHELL).then((cache) => cache.put('/', copy)).catch(() => null);
      }
      return response;
    }).catch(() => caches.match('/', SHELL_MATCH)));
    return;
  }
  if (path.startsWith('/fonts/') || path.startsWith('/img/') || path.startsWith('/icons/')) { event.respondWith(staleWhileRevalidate(request, SHELL)); return; }
  if (path.startsWith('/assets/')) {
    event.respondWith(caches.match(request, SHELL_MATCH).then((hit) => hit || fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(SHELL).then((cache) => cache.put(request, copy));
      }
      return response;
    })));
  }
});
