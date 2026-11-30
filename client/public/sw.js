/* GuestFlow service worker — Web Push only (specs/guest-app/pwa-push-notifications.md §4.2).
 *
 * Deliberately has NO `fetch` handler: it never intercepts requests, so it cannot change how the app
 * loads or behaves. It only shows push notifications and handles clicks. Keeping it fetch-free is what
 * makes adding the SW safe for every user (push-enabled or not). */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data && typeof event.data.text === 'function' ? event.data.text() : '' };
  }
  const title = data.title || 'GuestFlow';
  const options = {
    body: data.body || '',
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    tag: data.tag || undefined,
    data: { url: data.url || '/' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  // specs/platforms/ical-date-change-auto-approval.md rule 10 — a platform page opens in a window of its own: the open GuestFlow tab is never navigated away.
  let external = false;
  try { external = new URL(url, self.location.origin).origin !== self.location.origin; } catch (e) { /* a relative path is ours */ }
  event.waitUntil((async () => {
    if (external) return self.clients.openWindow ? self.clients.openWindow(url) : undefined;
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const win of wins) {
      // Reuse an open GuestFlow tab when possible.
      if ('focus' in win) {
        try { if ('navigate' in win) await win.navigate(url); } catch (e) { /* cross-origin / unsupported */ }
        return win.focus();
      }
    }
    if (self.clients.openWindow) return self.clients.openWindow(url);
    return undefined;
  })());
});
