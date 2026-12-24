const CACHE_VERSION = 'homenotes-shell-v10';
const SHELL_FILES = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png', /* bundled assets */];

async function cacheCurrentShell() {
  const cache = await caches.open(CACHE_VERSION);
  const response = await fetch('/', { cache: 'no-store' });
  if (!response.ok) throw new Error('app shell unavailable');
  const html = await response.clone().text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(match => match[1]);
  // Do not activate a worker with a partial JS shell: the previous worker
  // may be the only way to open the local archive during a server outage.
  if (!assets.some(url => url.endsWith('.js'))) throw new Error('app script missing');
  await Promise.all([...new Set([...SHELL_FILES.slice(1), ...assets])].map(async url => {
    // Hashed names never change content, so reuse what the page just loaded.
    const asset = await fetch(url, { cache: url.startsWith('/assets/') ? 'default' : 'no-store' });
    if (!asset.ok) throw new Error('shell asset unavailable');
    await cache.put(url, asset);
  }));
  await cache.put('/', response);
}

self.addEventListener('install', event => {
  event.waitUntil(cacheCurrentShell().then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('homenotes-shell-') && key !== CACHE_VERSION).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(request, { signal: AbortSignal.timeout(8000) });
        if (fresh.status < 500) return fresh;
        return (await caches.match('/', { cacheName: CACHE_VERSION })) || fresh;
      } catch {
        return (await caches.match('/', { cacheName: CACHE_VERSION })) || Response.error();
      }
    })());
    return;
  }

  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/') || url.pathname === '/manifest.webmanifest') {
    event.respondWith((async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      const fresh = await fetch(request);
      if (fresh.ok) (await caches.open(CACHE_VERSION)).put(request, fresh.clone());
      return fresh;
    })());
  }
});
