/*
 * Service Worker der Dokumentensuche (offline / App-Installation).
 * Bei JEDER Änderung an einer zwischengespeicherten Datei VERSION erhöhen –
 * gleiche Zahl wie VERSION in assets/common.js (siehe CLAUDE.md).
 */
const VERSION = 'v11';
const CACHE = 'dokumentensuche-' + VERSION;
const FILES = [
  './',
  './index.html',
  './about.html',
  './assets/style.css',
  './assets/common.js',
  './assets/native.js',
  './assets/app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(FILES.map(url => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('dokumentensuche-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // Cache zuerst; Query-Parameter (?lang=en) ignorieren
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(cached => cached || fetch(req).catch(() =>
      req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))
  );
});
