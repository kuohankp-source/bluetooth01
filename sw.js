// P15 價格貼紙快印 — offline cache.
// Bump CACHE_VERSION whenever index.html, the scripts or the assets below change.
const CACHE_VERSION = 'p15-v12';
const APP_SHELL = [
  './',
  './index.html',
  './stickers.js',
  './backend.js',
  './products.js',
  './scanner.js',
  './print-log.js',
  './batch.js',
  './reprice.js',
  './sku-list.js',
  './ear-list.js',
  './vendor/qrcode-generator-2.0.4.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];
// Third-party assets the page needs to render offline
const CDN_HOSTS = ['cdn.tailwindcss.com', 'unpkg.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_VERSION).then(c => c.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Product lookups must always be live; never cache them.
  if (url.hostname.endsWith('script.google.com') || url.hostname.endsWith('googleusercontent.com')) return;

  // The page itself: network first so updates show up, cached copy when offline.
  if (req.mode === 'navigate') {
    // Other pages (log.html, qr-test.html) are cached under their own name, never as the app's index.html.
    const isApp = url.pathname === new URL(self.registration.scope).pathname || url.pathname.endsWith('/index.html');
    const key = isApp ? './index.html' : url.pathname;
    event.respondWith(
      fetch(req)
        .then(res => {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then(c => c.put(key, copy));
          return res;
        })
        .catch(() => caches.match(key).then(hit => hit || caches.match('./index.html')))
    );
    return;
  }

  // The app's own scripts must match the page, so network first as well.
  if (url.origin === self.location.origin && url.pathname.endsWith('.js')) {
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then(c => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // Icons, manifest and CDN scripts/fonts: cache first, refresh in the background.
  const sameOrigin = url.origin === self.location.origin;
  if (sameOrigin || CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(
      caches.match(req).then(hit => {
        const net = fetch(req).then(res => {
          if (res && (res.ok || res.type === 'opaque')) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then(c => c.put(req, copy));
          }
          return res;
        }).catch(() => hit);
        return hit || net;
      })
    );
  }
});
