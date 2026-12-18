/**
 * pwa.js — Integración PWA / Capacitor (Fase 1 MVP)
 * ─────────────────────────────────────────────────────────────
 * Cárgalo en <head> SIN defer y ANTES de timer/engine.js (ver README):
 *   <script src="pwa.js"></script>
 *
 * Hace cuatro cosas, sin tocar los datos (storage.js / localStorage):
 *
 * 1. Service worker
 *    · Navegador: registra ./sw.js sólo si 'serviceWorker' in navigator
 *      y el contexto es seguro (https o localhost).
 *    · Capacitor (APK): NO lo registra y da de baja cualquiera previo.
 *      Motivo: los archivos ya van dentro del APK (offline nativo) y un SW
 *      cache-first podría seguir sirviendo el JS de la versión anterior
 *      después de instalar un APK nuevo (mismo origen https://localhost).
 *      Las actualizaciones en Android llegan con el APK/AAB, no por el SW.
 *
 * 2. Aviso de versión nueva
 *    · Cuando sw.js avisa (SW_UPDATED) se emite el evento
 *      `pwa:update-available` en window ({ detail: { version } }).
 *    · Si nadie llama a event.preventDefault(), se muestra un aviso
 *      mínimo con botón "Actualizar". Nunca se recarga sola: la recarga
 *      la decide el usuario (PWA.applyUpdate()).
 *
 * 3. Pantalla encendida durante el timer
 *    · PWA.keepAwake.request() / PWA.keepAwake.release()
 *    · APK: plugin @capacitor-community/keep-awake (FLAG_KEEP_SCREEN_ON).
 *    · Navegador: Screen Wake Lock API, que se re-adquiere al volver a la
 *      pestaña (el navegador la suelta al ocultarse).
 *    · Si nada está disponible, no falla: devuelve false.
 *
 * 4. Web Audio en el WebView
 *    · Registra cada AudioContext que se cree (engine.js no cambia) y lo
 *      reanuda en el primer toque/tecla y al volver a primer plano, que es
 *      lo que exigen Chrome y el WebView de Android para que suene.
 *    · PWA.audio.unlock() lo fuerza a mano (p. ej. en el botón "Start").
 */
(function (global) {
  'use strict';

  const doc = global.document;
  const nav = global.navigator;

  // ───────────────────────────────────────────────────────────
  // Entorno
  // ───────────────────────────────────────────────────────────
  const Cap = global.Capacitor;
  const isNative = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
  const isSecure = global.isSecureContext ||
                   ['localhost', '127.0.0.1', '[::1]'].includes(global.location.hostname);

  function nativePlugin(name) {
    return (isNative && Cap.Plugins && Cap.Plugins[name]) || null;
  }

  // ───────────────────────────────────────────────────────────
  // 4. Web Audio: seguimiento y desbloqueo de AudioContext
  //    (se instala lo primero, antes de que engine.js cree el suyo)
  // ───────────────────────────────────────────────────────────
  const audioContexts = new Set();

  function wrapAudioContext(name) {
    const Orig = global[name];
    if (typeof Orig !== 'function' || Orig.__pwaWrapped) return;
    class Tracked extends Orig {
      constructor(...args) {
        super(...args);
        audioContexts.add(this);
      }
    }
    Tracked.__pwaWrapped = true;
    global[name] = Tracked;
  }
  wrapAudioContext('AudioContext');
  wrapAudioContext('webkitAudioContext');

  function unlockAudio() {
    const pending = [];
    audioContexts.forEach((ctx) => {
      if (ctx.state === 'closed') { audioContexts.delete(ctx); return; }
      if (ctx.state !== 'running') pending.push(ctx.resume().catch(() => {}));
    });
    return Promise.all(pending);
  }

  ['pointerdown', 'touchend', 'keydown'].forEach((type) => {
    global.addEventListener(type, unlockAudio, { capture: true, passive: true });
  });

  // ───────────────────────────────────────────────────────────
  // 3. Keep awake
  // ───────────────────────────────────────────────────────────
  let wantAwake = false;
  let wakeLock = null;

  async function acquireWebWakeLock() {
    if (!('wakeLock' in nav) || doc.visibilityState !== 'visible') return false;
    try {
      wakeLock = await nav.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
      return true;
    } catch (e) {
      console.warn('[pwa] Wake Lock no disponible:', e && e.message);
      return false;
    }
  }

  const keepAwake = {
    /** Mantiene la pantalla encendida (llamar al iniciar el timer). */
    async request() {
      wantAwake = true;
      const plugin = nativePlugin('KeepAwake');
      if (plugin) {
        try { await plugin.keepAwake(); return true; }
        catch (e) { console.warn('[pwa] KeepAwake nativo falló:', e); }
      }
      return wakeLock ? true : acquireWebWakeLock();
    },
    /** Permite que la pantalla se apague (llamar al pausar/terminar/salir). */
    async release() {
      wantAwake = false;
      const plugin = nativePlugin('KeepAwake');
      if (plugin) {
        try { await plugin.allowSleep(); } catch (_) { /* nada */ }
      }
      if (wakeLock) {
        try { await wakeLock.release(); } catch (_) { /* nada */ }
        wakeLock = null;
      }
      return true;
    },
    get active() { return wantAwake; },
    get supported() { return !!nativePlugin('KeepAwake') || 'wakeLock' in nav; }
  };

  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState !== 'visible') return;
    unlockAudio();
    // El navegador suelta el Wake Lock al ocultar la pestaña: re-adquirir.
    if (wantAwake && !wakeLock && !nativePlugin('KeepAwake')) acquireWebWakeLock();
  });

  // ───────────────────────────────────────────────────────────
  // 1 y 2. Service worker + aviso de actualización
  // ───────────────────────────────────────────────────────────
  let updateVersion = null;

  function showDefaultBanner(version) {
    if (!doc.body || doc.getElementById('pwa-update-banner')) return;
    const bar = doc.createElement('div');
    bar.id = 'pwa-update-banner';
    bar.setAttribute('role', 'status');
    bar.style.cssText = [
      'position:fixed', 'left:12px', 'right:12px',
      'bottom:calc(12px + env(safe-area-inset-bottom))', 'z-index:9999',
      'display:flex', 'gap:12px', 'align-items:center', 'justify-content:space-between',
      'padding:12px 16px', 'border-radius:12px', 'background:#1e293b', 'color:#f1f5f9',
      'font:14px/1.3 system-ui,sans-serif', 'box-shadow:0 6px 24px rgba(0,0,0,.35)'
    ].join(';');
    const msg = doc.createElement('span');
    msg.textContent = 'Hay una versión nueva de la app.';
    const later = doc.createElement('button');
    later.textContent = 'Luego';
    const go = doc.createElement('button');
    go.textContent = 'Actualizar';
    [later, go].forEach((b) => {
      b.style.cssText = 'border:0;border-radius:8px;padding:8px 12px;font:inherit;cursor:pointer';
    });
    go.style.background = '#22c55e';
    go.style.color = '#0f172a';
    later.style.background = 'transparent';
    later.style.color = '#cbd5e1';
    later.onclick = () => bar.remove();
    go.onclick = () => PWA.applyUpdate();
    const btns = doc.createElement('span');
    btns.append(later, go);
    bar.append(msg, btns);
    doc.body.appendChild(bar);
  }

  function notifyUpdate(version) {
    updateVersion = version || 'nueva';
    const evt = new CustomEvent('pwa:update-available', { detail: { version: updateVersion }, cancelable: true });
    const notCancelled = global.dispatchEvent(evt);
    if (notCancelled) {
      if (doc.body) showDefaultBanner(updateVersion);
      else doc.addEventListener('DOMContentLoaded', () => showDefaultBanner(updateVersion), { once: true });
    }
  }

  async function setupServiceWorker() {
    if (!('serviceWorker' in nav)) return;

    if (isNative) {
      // Dentro del APK: sin SW (ver cabecera). Limpia uno que hubiera quedado.
      try {
        const regs = await nav.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      } catch (_) { /* nada */ }
      return;
    }
    if (!isSecure) return;

    nav.serviceWorker.addEventListener('message', (e) => {
      const data = e.data || {};
      if (data.type === 'SW_UPDATED') notifyUpdate(data.version);
    });

    try {
      const reg = await nav.serviceWorker.register('./sw.js', { scope: './' });
      // Busca versión nueva al volver a la app (las PWA instaladas rara vez navegan).
      doc.addEventListener('visibilitychange', () => {
        if (doc.visibilityState === 'visible') reg.update().catch(() => {});
      });
    } catch (e) {
      console.warn('[pwa] No se pudo registrar el service worker:', e);
    }
  }

  // ───────────────────────────────────────────────────────────
  // Instalación (opcional para la UI): botón "Instalar app"
  // ───────────────────────────────────────────────────────────
  let deferredInstall = null;
  global.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstall = e;
    global.dispatchEvent(new CustomEvent('pwa:installable'));
  });
  global.addEventListener('appinstalled', () => { deferredInstall = null; });

  // ───────────────────────────────────────────────────────────
  // API pública
  // ───────────────────────────────────────────────────────────
  const PWA = {
    isNative,
    keepAwake,
    audio: {
      unlock: unlockAudio,
      get contexts() { return Array.from(audioContexts); }
    },
    /** Versión nueva pendiente (string) o null. */
    get updateAvailable() { return updateVersion; },
    /** Recarga para usar la versión nueva. Sólo cuando el usuario lo pide. */
    applyUpdate() { global.location.reload(); },
    /** true si el navegador ofrece instalar la app (Android/escritorio Chrome). */
    get canInstall() { return !!deferredInstall; },
    async install() {
      if (!deferredInstall) return false;
      deferredInstall.prompt();
      const choice = await deferredInstall.userChoice;
      deferredInstall = null;
      return choice && choice.outcome === 'accepted';
    }
  };

  global.PWA = PWA;

  if (doc.readyState === 'complete') setupServiceWorker();
  else global.addEventListener('load', setupServiceWorker, { once: true });

})(window);
