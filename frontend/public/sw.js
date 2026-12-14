/* Lanner service worker — installable PWA shell.
   Navigations: network-first, cached shell fallback (offline boot).
   Static assets: cache-as-served (stale-while-revalidate).
   API calls are NEVER intercepted or cached. */
const CACHE = 'lanner-shell-v2'; // bump on every deploy so old shells are purged on activate
const SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon-180.png',
  '/art/lanner-logo.webp',
  '/art/lanner-scenery-1.webp',
  '/art/lanner-scenery-2.webp',
  '/art/lanner-scenery-3.webp',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    // Precache the hashed JS/CSS the shell references — including lazily
    // imported chunks, found by walking chunk references — so the very
    // first offline reload already boots.
    try {
      const html = await (await fetch('/index.html', { cache: 'reload' })).text();
      const seen = new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]));
      const queue = [...seen].filter((u) => u.endsWith('.js'));
      while (queue.length && seen.size < 80) {
        const js = queue.shift();
        try {
          const code = await (await fetch(js)).text();
          for (const m of code.matchAll(/["'`](\/?assets\/[A-Za-z0-9_.-]+\.(?:js|css))["'`]/g)) {
            const u = m[1].startsWith('/') ? m[1] : '/' + m[1];
            if (!seen.has(u)) { seen.add(u); if (u.endsWith('.js')) queue.push(u); }
          }
          for (const m of code.matchAll(/["'`]([A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.js)["'`]/g)) {
            const u = '/assets/' + m[1];
            if (!seen.has(u)) { seen.add(u); queue.push(u); }
          }
        } catch { /* one missing chunk must not fail install */ }
      }
      await Promise.allSettled([...seen].map((u) => cache.add(u)));
    } catch { /* shell alone still boots the fallback */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Never intercept API calls.
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await Promise.race([
          fetch(request, { cache: 'no-cache' }),
          new Promise((_, reject) => setTimeout(reject, 3000)),
        ]);
        const cache = await caches.open(CACHE);
        cache.put('/index.html', fresh.clone());
        return fresh;
      } catch {
        const cache = await caches.open(CACHE);
        return (await cache.match('/index.html', { ignoreVary: true }))
          || (await cache.match('/', { ignoreVary: true }))
          || Response.error();
      }
    })());
    return;
  }

  const isStatic = ['script', 'style', 'image', 'font', 'manifest'].includes(request.destination)
    || url.pathname.startsWith('/assets/')
    || url.pathname.startsWith('/art/');
  const isFontHost = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (!isStatic && !isFontHost) return;
  if (url.origin !== self.location.origin && !isFontHost) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request, { ignoreVary: true });
    const network = fetch(request).then((res) => {
      if (res.ok || res.type === 'opaque') cache.put(request, res.clone());
      return res;
    }).catch(() => cached);
    return cached || network;
  })());
});
