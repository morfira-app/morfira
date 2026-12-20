/**
 * Service worker — the bare minimum, and deliberately no more.
 *
 * Chromium requires a service worker with `fetch` handling for "installable". This one passes every
 * request through: **no** cache.
 *
 * Why nothing is cached: this installation shows data that changes and permissions that change.
 * A cache that outlives a response may show the next person on the same device what they are not
 * allowed to see — the same lesson as with the attachment proxy (`Cache-Control: private`).
 * Offline capability is a cut of its own with its own trade-offs, not a by-product of installability.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {
  /* pass through — the browser does it itself if we do not respond */
});

/**
 * Web push (ADR 0576, prototype for spike V6): the message arrives end-to-end encrypted through the
 * vendor's push service; the browser has already decrypted it. It carries only title, text,
 * target and a `tag` — nothing is stored here. Every message is displayed visibly
 * (`userVisibleOnly`), otherwise the browser revokes the permission.
 */
self.addEventListener('push', (e) => {
  let n = { titel: 'Morfira', text: null, url: '/heute', tag: null };
  try {
    n = { ...n, ...(e.data ? e.data.json() : {}) };
  } catch {
    /* unreadable — display it anyway, so that the permission stays */
  }
  e.waitUntil(
    self.registration.showNotification(n.titel, {
      body: n.text || undefined,
      tag: n.tag || undefined,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      // Only paths of this instance — a foreign address from the message would not be opened.
      data: { url: typeof n.url === 'string' && n.url.startsWith('/') ? n.url : '/heute' },
    })
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const ziel = new URL(e.notification.data?.url || '/heute', self.location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((fenster) => {
      const offen = fenster.find((f) => f.url.startsWith(self.location.origin));
      if (offen) return offen.focus().then((f) => (f && 'navigate' in f ? f.navigate(ziel) : f));
      return self.clients.openWindow(ziel);
    })
  );
});
