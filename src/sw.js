/**
 * sw.js — Service Worker de la PWA (Fase 1 MVP)
 * ─────────────────────────────────────────────────────────────
 * · Precache versionado de todos los archivos de la app.
 * · HTML (navegación): network-first → caché → index.html → página offline.
 * · Estáticos (JS, CSS, iconos, manifest): cache-first → red (y se guarda).
 * · skipWaiting + clients.claim. Cuando se activa una versión NUEVA
 *   (había una caché anterior) avisa a la UI con postMessage
 *   { type: 'SW_UPDATED', version }. NUNCA recarga la página por su cuenta.
 * · NO toca los datos del usuario: viven en localStorage (storage.js),
 *   que el SW ni puede leer ni borrar. Sólo se borran cachés con PREFIX.
 *
 * CACHE_VERSION: `npm run build` sustituye __BUILD_HASH__ por un hash del
 * contenido de los archivos precacheados, así cualquier cambio en la app
 * genera una versión nueva sin tener que acordarse de subirla a mano.
 * Si sirves `src/` sin build, la versión queda como "…-__BUILD_HASH__":
 * funciona, pero cambia APP_VERSION a mano si publicas así.
 *
 * Todas las rutas son relativas al scope del SW, así funciona igual en
 * GitHub Pages (/repo/), un servidor local (/) o cualquier subcarpeta.
 */
'use strict';

const APP_VERSION   = '1.0.0';
const BUILD_HASH    = '__BUILD_HASH__';
const PREFIX        = 'entreno-';
const CACHE_VERSION = `${PREFIX}v${APP_VERSION}-${BUILD_HASH}`;

/** Archivos de la app. `npm run build` falla si falta alguno. */
const PRECACHE = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './storage.js',
  './timer/engine.js',
  './calculator.js',
  './history.js',
  './pwa.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png'
];

const NETWORK_TIMEOUT_MS = 4000;   // en navegación: si la red tarda más, usa la caché

const scopeURL = (path) => new URL(path, self.registration.scope).href;
const INDEX_URL = () => scopeURL('./index.html');

// ───────────────────────────────────────────────────────────
// Install: precache completo (si un archivo falla, la versión no se instala
// y la anterior sigue funcionando).
// ───────────────────────────────────────────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    // cache: 'reload' evita que la caché HTTP del navegador nos dé archivos viejos.
    await cache.addAll(PRECACHE.map((p) => new Request(scopeURL(p), { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

// ───────────────────────────────────────────────────────────
// Activate: borra cachés viejas de ESTA app, toma control y avisa.
// ───────────────────────────────────────────────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const old = keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE_VERSION);
    await Promise.all(old.map((k) => caches.delete(k)));
    await self.clients.claim();

    // Sólo es "actualización" si había una versión anterior instalada.
    if (old.length > 0) {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      clients.forEach((c) => c.postMessage({ type: 'SW_UPDATED', version: CACHE_VERSION }));
    }
  })());
});

// ───────────────────────────────────────────────────────────
// Mensajes desde la página
// ───────────────────────────────────────────────────────────
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'GET_VERSION' && event.source) {
    event.source.postMessage({ type: 'SW_VERSION', version: CACHE_VERSION });
  }
});

// ───────────────────────────────────────────────────────────
// Fetch
// ───────────────────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Sólo nuestro origen y dentro del scope. Lo demás (CDNs, futuras APIs
  // de Firebase/Strava…) va directo a la red sin pasar por la caché.
  if (url.origin !== self.location.origin) return;
  if (!req.url.startsWith(self.registration.scope)) return;

  const isHTML = req.mode === 'navigate' ||
                 (req.headers.get('accept') || '').includes('text/html');

  event.respondWith(isHTML ? networkFirstHTML(event) : cacheFirst(req));
});

async function networkFirstHTML(event) {
  const req = event.request;
  const cache = await caches.open(CACHE_VERSION);
  try {
    const res = await withTimeout(fetch(req), NETWORK_TIMEOUT_MS);
    if (res && res.ok && res.type === 'basic') {
      event.waitUntil(cache.put(req, res.clone()));
    }
    return res;
  } catch (_) {
    const cached = await cache.match(req, { ignoreSearch: true }) ||
                   await cache.match(INDEX_URL()) ||
                   await caches.match(req, { ignoreSearch: true });
    return cached || offlineResponse();
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE_VERSION);
  const cached = await cache.match(req);
  if (cached) return cached;
  try {
    const res = await fetch(req);
    if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
    return res;
  } catch (err) {
    // Último recurso: cualquier caché de la app (p. ej. justo tras activar).
    const any = await caches.match(req);
    if (any) return any;
    throw err;
  }
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); },
                 (e) => { clearTimeout(t); reject(e); });
  });
}

function offlineResponse() {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sin conexión</title>
<style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:1rem}</style>
</head><body><div><h1>Sin conexión</h1><p>Abre la app una vez con conexión para poder usarla offline.</p>
<p><button onclick="location.reload()">Reintentar</button></p></div></body></html>`;
  return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}
