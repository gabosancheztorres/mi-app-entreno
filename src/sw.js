// Service Worker — network-first para desarrollo, con fallback offline
const CACHE = 'entrenamiento-v3';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './storage.js',
  './app.js',
  './manifest.json'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== CACHE).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

// NETWORK-FIRST:
// 1) Intenta traer de la red (siempre lo más fresco en dev).
// 2) Si la red responde ok, guarda una copia actualizada en caché.
// 3) Si la red falla (offline o sin conexión), usa la caché.
// 4) Si tampoco hay caché, devuelve index.html como última red.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;

  e.respondWith(
    fetch(e.request)
      .then(res => {
        if (res && res.ok && e.request.url.startsWith(self.location.origin)) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, clone));
        }
        return res;
      })
      .catch(() =>
        caches.match(e.request).then(cached => cached || caches.match('./index.html'))
      )
  );
});