const CACHE_NAME = 'foodtracker-v6';
const OFFLINE_URLS = ['/'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(OFFLINE_URLS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  // Don't cache API calls or non-200 responses
  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/api/')) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        // Only cache successful responses
        if (!response || response.status !== 200 || response.type === 'error') {
          return response;
        }
        const clone = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});

// Pushes carry no text. Fetch it from the app, so the push service never sees it.
// A notification must be shown either way, hence the generic fallback.
self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let alert = null;
    try {
      const res = await fetch('/api/push/latest', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (res.ok) alert = (await res.json()).alert;
    } catch {
      // Offline or signed out: fall through to the generic text.
    }
    await self.registration.showNotification(alert?.title ?? 'You have a reminder', {
      body: alert?.body ?? 'Open the app to see it.',
      icon: '/icon-192.png',
      tag: 'season',
      renotify: true,
      requireInteraction: !!alert?.urgent,
      data: { url: alert?.url ?? '/season' },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? '/season', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window' });
    for (const client of windows) {
      try {
        await client.focus();
        await client.navigate(url);
        return;
      } catch {
        // Not controllable: try the next one, then open a new window.
      }
    }
    await self.clients.openWindow(url);
  })());
});
