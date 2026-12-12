// Service Worker do AGX (PWA).
// O servidor substitui __AGX_VERSION__ pela versão de version.json.
// Regras:
// - chamadas de API, /uploads e /version.json NUNCA são cacheadas;
// - o cache leva a versão no nome e caches antigos são removidos na ativação;
// - navegação é network-first para pegar HTML/JS novos após uma atualização.

const AGX_VERSION = '__AGX_VERSION__';
const CACHE_NAME = `agx-${AGX_VERSION}`;
const CACHE_PREFIX = 'agx-';
const ASSETS = [
  '/',
  '/index.html',
  '/glass.css',
  '/app.js',
  '/api.js',
  '/offline.js',
  '/export.js',
  '/manifest.json',
  '/icons/icon-192.svg',
  '/icons/icon-512.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(ASSETS.map(async (url) => {
      try {
        await cache.add(new Request(url, { cache: 'reload' }));
      } catch (error) {
        console.warn('[AGX SW] Falha ao cachear', url, error);
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Dados sempre vêm do servidor; nunca do cache.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/') || url.pathname === '/version.json') {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          const cache = await caches.open(CACHE_NAME);
          cache.put('/index.html', response.clone()).catch(() => {});
        }
        return response;
      } catch (_) {
        const cached = await caches.match('/index.html');
        if (cached) return cached;
        return new Response('AGX indisponível sem conexão.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }
    })());
    return;
  }

  event.respondWith((async () => {
    // JS/CSS: rede primeiro para nunca servir index novo com código velho.
    if (/\.(?:js|css)$/i.test(url.pathname)) {
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      } catch (_) {
        const cached = await caches.match(request, { cacheName: CACHE_NAME });
        if (cached) return cached;
        return new Response('', { status: 504, statusText: 'Sem conexão' });
      }
    }

    const cached = await caches.match(request, { cacheName: CACHE_NAME });
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response && response.ok) {
        const cache = await caches.open(CACHE_NAME);
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    } catch (_) {
      return new Response('', { status: 504, statusText: 'Sem conexão' });
    }
  })());
});
