# Entreno: PWA instalable + APK de Android (Fase 1 MVP)

Configuración de build para la app de entrenamiento: PWA instalable con service worker y APK/AAB de Android con Capacitor 9. Sin Firebase ni Strava.

## Estructura

```
entreno/
├── src/                      ← archivos web (fuente). Aquí van los de los agentes 2, 3 y 4
│   ├── index.html            (Agente 2)  ← añadir el bloque de src/pwa-head.snippet.html
│   ├── styles.css, app.js    (Agente 2)
│   ├── storage.js            (capa de datos)
│   ├── timer/engine.js       (Agente 3)
│   ├── calculator.js, history.js (Agente 4)
│   ├── manifest.json         ← nuevo
│   ├── sw.js                 ← nuevo
│   ├── pwa.js                ← nuevo: registra el SW, aviso de versión, keep-awake, audio
│   ├── pwa-head.snippet.html ← lo que hay que pegar en <head> (no se publica)
│   └── icons/                ← 192, 512, 512 maskable, apple-touch, favicon (marcadores)
├── www/                      ← GENERADO por `npm run build` (webDir de Capacitor y carpeta a publicar)
├── assets/                   ← fuentes 1024/2732 px para iconos y splash de Android
├── android/                  ← GENERADO por `npx cap add android` (se sube al repo)
├── scripts/
│   ├── build.mjs             ← src → www, comprueba archivos, pone el hash de versión en sw.js
│   ├── serve.mjs             ← servidor local para probar la PWA
│   ├── gradle.mjs            ← lanza gradlew en Windows/macOS/Linux
│   ├── patch-android.mjs     ← añade la firma de release y la versión a build.gradle
│   └── make-placeholder-icons.py
├── capacitor.config.json
├── package.json
├── ci/debug.keystore         ← clave de debug fija para los APK de GitHub Actions
├── package-lock.json
└── .github/workflows/
    ├── android.yml           ← APK/AAB en la nube (sección 3 bis)
    └── pages.yml             ← despliegue opcional de la PWA a GitHub Pages
```

**Por qué `src/` → `www/`.** Capacitor copia una carpeta entera (`webDir`) dentro del APK, y GitHub Pages también publica una carpeta. `npm run build` genera `www/` sólo con los archivos de la app (sin `package.json`, `node_modules`, `android/`…), comprueba que no falte ninguno de los que precachea el service worker y calcula la versión de caché a partir del contenido. Así, si cambias cualquier archivo, la versión cambia sola.

## Requisitos

| Herramienta | Versión | Para qué |
|---|---|---|
| Node.js | **24 o superior** (lo exige `@capacitor/cli` 9) | scripts y Capacitor |
| Android Studio | reciente, con Android SDK 37 (compileSdk/targetSdk de Capacitor 9) | compilar y firmar |
| JDK | **21** (incluido en Android Studio) | Gradle |
| Teléfono | Android 8.0 (API 26) o superior | minSdk de Capacitor 9 |

## 1. Enlazar la PWA en index.html (único cambio en archivos de otros agentes)

Pega el contenido de `src/pwa-head.snippet.html` dentro de `<head>`:

```html
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0f172a">
<link rel="manifest" href="manifest.json">
<link rel="icon" type="image/png" sizes="32x32" href="icons/favicon-32.png">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<script src="pwa.js"></script>
```

`pwa.js` va **sin `defer` y antes de `timer/engine.js`**, para que vea el `AudioContext` del timer. Todas las rutas son relativas (sin `/` delante), para que la app funcione igual en `https://usuario.github.io/repo/`, en `http://localhost:8080/` y en Capacitor. `npm run build` avisa si index.html no carga `manifest.json` o `pwa.js`, si los carga en mal orden, o si usa rutas absolutas.

### Dos llamadas que tiene que añadir el timer (Agente 2/3)

Para mantener la pantalla encendida sólo mientras corre el timer:

```js
// al iniciar o reanudar el timer
window.PWA && PWA.keepAwake.request();
// al pausar, terminar o salir de la pantalla del timer
window.PWA && PWA.keepAwake.release();
```

El audio no necesita cambios: `pwa.js` registra cada `AudioContext` que se cree y lo reanuda en el primer toque o tecla y al volver a primer plano. Si se quiere asegurar, en el botón "Start" se puede llamar a `PWA.audio.unlock()`.

## 2. Instalar dependencias y probar la PWA

```bash
npm install
npm run build        # genera www/
npm run serve        # http://localhost:8080/  (build + servidor local)
```

`localhost` cuenta como contexto seguro, así que el service worker funciona sin https. Para probarlo en el móvil por la red local hace falta https: usa GitHub Pages (`.github/workflows/pages.yml`; en GitHub, Settings → Pages → Source: GitHub Actions) o la redirección de puertos de `chrome://inspect` → Port forwarding (8080 → localhost:8080).

## 3. Capacitor (Android), en orden

Desde cero estos son los comandos. Con este `package.json` y `capacitor.config.json` ya hechos, los pasos 3.1 a 3.3 se reducen a `npm install`.

```bash
# 3.1 Proyecto npm (sólo si empiezas sin package.json)
npm init -y

# 3.2 Capacitor + plugin para mantener la pantalla encendida
npm install @capacitor/core @capacitor/android @capacitor-community/keep-awake
npm install -D @capacitor/cli @capacitor/assets

# 3.3 Configuración (ya incluida en capacitor.config.json; si empiezas de cero):
npx cap init "Entreno" com.tuapp.entreno --web-dir www

# 3.4 Generar www/ y añadir la plataforma Android (crea la carpeta android/)
npm run build
npx cap add android

# 3.5 Iconos y splash de Android a partir de assets/
npm run assets

# 3.6 Copiar la web y los plugins al proyecto Android (repetir tras cada cambio)
npm run sync

# 3.7 Abrir en Android Studio
npm run android
```

**appId.** `com.tuapp.entreno` es provisional. Cámbialo **antes** de publicar en Google Play: después no se puede cambiar, y en el móvil cambiarlo crea otra app distinta (con su propio almacenamiento vacío). Hay que cambiarlo en `capacitor.config.json` y, si `android/` ya existe, en `android/app/build.gradle` (`namespace` y `applicationId`), o borrar `android/` y repetir 3.4.

`capacitor.config.json`:

```json
{
  "appId": "com.tuapp.entreno",
  "appName": "Entreno",
  "webDir": "www",
  "android": { "allowMixedContent": false },
  "plugins": {}
}
```

En Android Studio: espera a que termine "Gradle Sync", elige el móvil o un emulador arriba y pulsa ▶ Run.

### Service worker dentro de Capacitor: no se registra

`pwa.js` **no registra** el service worker cuando la app corre dentro de Capacitor (`Capacitor.isNativePlatform()`), y da de baja cualquiera que hubiera quedado. Motivos:

1. **No hace falta.** En el APK todos los archivos ya están en el teléfono (`android/app/src/main/assets/public`), así que la app funciona sin conexión sin SW.
2. **Causaría un conflicto real.** El origen en el APK es siempre `https://localhost`. Con un SW cache-first, al instalar un APK nuevo el SW podría seguir sirviendo el `app.js` de la versión anterior desde su caché. En Android las actualizaciones llegan con el APK/AAB, no con el SW.

En el navegador (GitHub Pages, localhost) sí se registra, sólo si `'serviceWorker' in navigator` y el contexto es seguro.

### Pantalla encendida y audio en el WebView

- **Pantalla:** en el APK, `PWA.keepAwake.request()` usa el plugin `@capacitor-community/keep-awake` (activa `FLAG_KEEP_SCREEN_ON` en la ventana; no necesita permisos). En el navegador usa la Screen Wake Lock API y la vuelve a pedir al volver a la pestaña, porque el navegador la suelta al ocultarse. El plugin se usa a través de `Capacitor.Plugins.KeepAwake`, sin bundler.
- **Audio:** Capacitor 9 ya configura el WebView con `setMediaPlaybackRequiresUserGesture(false)`. Aun así, Chrome y el WebView crean el `AudioContext` en estado `suspended` hasta un gesto del usuario; `pwa.js` lo reanuda en el primer toque y al volver a primer plano. Con la pantalla apagada o la app en segundo plano, Android puede pausar el WebView y el audio: por eso el keep-awake es necesario durante el timer.
- **Orientación:** `manifest.json` pide `portrait` (sólo afecta a la PWA instalada). En el APK no se bloquea la orientación en `AndroidManifest.xml`, para no romper `settings.forceLandscape` del timer.

## 3 bis. Compilar el APK en la nube con GitHub Actions (sin Android Studio)

El workflow `.github/workflows/android.yml` hace en un servidor de GitHub lo mismo que los pasos 3 a 5: instala Node 24, JDK 21 y el SDK de Android, ejecuta `npm ci`, `node scripts/build.mjs`, `npx cap add android` (si `android/` no está en el repo), `npm run assets`, `npx cap sync android` y Gradle. No hace falta instalar nada en tu ordenador.

| Cuándo se ejecuta | Qué genera |
|---|---|
| Cada push a `main` | APK de **debug** |
| A mano: pestaña **Actions → Android APK → Run workflow** | APK de debug. Si marcas "release", también APK y AAB **firmados** |
| Al subir una etiqueta `v*` (p. ej. `git tag v1.0.1 && git push origin v1.0.1`) | APK de debug + APK y AAB de release firmados |

El `versionCode` es el número de ejecución del workflow (siempre sube solo) y el `versionName` es `version` de `package.json`.

### Paso 1: subir el proyecto a GitHub

Sube a un repositorio de GitHub (puede ser privado) todo el contenido de esta carpeta, **con los archivos de la app ya dentro de `src/`** (si falta alguno, el workflow se para en "Build web" y dice cuál). `package-lock.json` también tiene que ir, porque el workflow usa `npm ci`. `www/` y `node_modules/` no se suben (están en `.gitignore`). `android/` puede subirse o no: si no está, el workflow lo crea en cada ejecución.

### Paso 2: descargar el APK de debug

1. En el repo, pestaña **Actions** → ejecución "Android APK" más reciente (tarda unos 5–10 minutos; la primera, algo más).
2. Cuando tenga ✔ verde, abajo del todo, en **Artifacts**, pulsa `entreno-debug-…`. Se descarga un `.zip` con `app-debug.apk` dentro.
3. Pásalo al móvil (o descárgalo directamente desde el navegador del móvil con tu sesión de GitHub abierta), ábrelo y permite "Instalar apps desconocidas" para ese navegador o gestor de archivos cuando Android lo pida.

Los artefactos de debug se guardan 30 días y los de release, 90.

### Paso 3 (sólo para release): guardar el keystore en GitHub Secrets

Necesitas un keystore una sola vez. Si no tienes Android Studio, sirve el `keytool` que viene con cualquier Java (JDK 17+):

```bash
keytool -genkeypair -v -keystore entreno-release.jks -alias entreno \
  -keyalg RSA -keysize 2048 -validity 10000
```

Conviértelo a base64 (una sola línea):

```bash
# macOS / Linux
base64 -i entreno-release.jks | tr -d '\n' > keystore.b64        # macOS
base64 -w 0 entreno-release.jks > keystore.b64                    # Linux
# Windows (PowerShell)
[Convert]::ToBase64String([IO.File]::ReadAllBytes("entreno-release.jks")) | Out-File -Encoding ascii keystore.b64
```

En GitHub: **Settings → Secrets and variables → Actions → New repository secret**, crea estos cuatro:

| Secret | Valor |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | el contenido de `keystore.b64` |
| `ANDROID_KEYSTORE_PASSWORD` | contraseña del keystore |
| `ANDROID_KEY_ALIAS` | `entreno` (o el alias que usaste) |
| `ANDROID_KEY_PASSWORD` | contraseña de la clave (con `keytool` suele ser la misma) |

Luego borra `keystore.b64` y guarda `entreno-release.jks` y las contraseñas en un sitio seguro **fuera del repo**: si se pierden, no podrás publicar actualizaciones con la misma firma.

Para compilar el release: **Actions → Android APK → Run workflow**, marca "release", o sube una etiqueta `v1.0.1`. En **Artifacts** aparecerá `entreno-release-…` con `app-release.apk` (para instalar a mano) y `app-release.aab` (para Google Play). Si falta algún secret, el paso "Preparar keystore" falla diciendo cuál.

Seguridad: el workflow sólo lee los secrets en los pasos de release, escribe el keystore en una carpeta temporal del runner y lo borra al terminar. GitHub oculta los secrets en los logs. Los workflows lanzados desde forks no reciben secrets.

**Importante sobre las firmas:** todos los APK de debug de Actions se firman con la misma clave de debug, `ci/debug.keystore` (no es secreta; contraseña `android`), así que cada APK de debug nuevo se instala encima del anterior y los datos se conservan. Lo mismo pasa con release encima de release. Pero debug y release llevan firmas distintas: pasar de uno a otro obliga a desinstalar, y eso **borra los datos**. Exporta antes el JSON.

La firma se añade a `android/app/build.gradle` con `scripts/patch-android.mjs` (lee `android/keystore.properties` si existe). Es lo mismo que el paso 5.2, pero automático. También puedes usarlo en local: `node scripts/patch-android.mjs`.

## 4. APK de debug

Opción A, Android Studio: **Build → Build App Bundle(s) / APK(s) → Build APK(s)**.

Opción B, terminal:

```bash
npm run apk:debug
# → android/app/build/outputs/apk/debug/app-debug.apk
```

El APK de debug va firmado con una clave de depuración automática: vale para probar, no para Google Play.

## 5. APK / AAB firmado de release

### 5.1 Crear el keystore (una sola vez, y guárdalo bien)

```bash
keytool -genkeypair -v -keystore entreno-release.jks -alias entreno \
  -keyalg RSA -keysize 2048 -validity 10000
```

Guarda `entreno-release.jks` y sus contraseñas fuera del repo (en un gestor de contraseñas, con copia). **Si lo pierdes, no podrás publicar actualizaciones de la app con la misma firma.** Con Google Play App Signing, esta clave es la de subida y Google puede restablecerla, pero igualmente guárdala.

### 5.2 Decirle a Gradle cómo firmar

Crea `android/keystore.properties` (ya está en `.gitignore`):

```properties
storeFile=/ruta/absoluta/entreno-release.jks
storePassword=TU_CONTRASEÑA
keyAlias=entreno
keyPassword=TU_CONTRASEÑA
```

En `android/app/build.gradle`, encima de `android {`:

```groovy
def keystorePropsFile = rootProject.file("keystore.properties")
def keystoreProps = new Properties()
if (keystorePropsFile.exists()) {
    keystoreProps.load(new FileInputStream(keystorePropsFile))
}
```

Y dentro de `android { … }`, sustituye el bloque `buildTypes` por:

```groovy
    signingConfigs {
        release {
            if (keystorePropsFile.exists()) {
                storeFile file(keystoreProps['storeFile'])
                storePassword keystoreProps['storePassword']
                keyAlias keystoreProps['keyAlias']
                keyPassword keystoreProps['keyPassword']
            }
        }
    }
    buildTypes {
        release {
            signingConfig signingConfigs.release
            minifyEnabled true
            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
        }
    }
```

### 5.3 Compilar

```bash
npm run apk:release   # → android/app/build/outputs/apk/release/app-release.apk  (instalar a mano)
npm run aab:release   # → android/app/build/outputs/bundle/release/app-release.aab (Google Play)
```

O en Android Studio: **Build → Generate Signed App Bundle or APK…**, que pide el keystore en un asistente y no necesita el paso 5.2. Otra alternativa sin tocar Gradle: `npx cap build android --keystorepath … --keystorepass … --keystorealias entreno --keystorealiaspass … --androidreleasetype APK`.

**Antes de cada versión nueva:** sube `versionCode` (entero, siempre mayor) y `versionName` en `android/app/build.gradle`, y `version` en `package.json`.

## 6. Probar en el móvil por USB

1. En el móvil: Ajustes → Información del teléfono → pulsa 7 veces "Número de compilación". Luego Ajustes → Sistema → Opciones de desarrollador → activa **Depuración USB**.
2. Conecta el cable y acepta "¿Permitir depuración USB?" en el móvil.
3. Comprueba que se ve: `adb devices` (adb está en `Android/Sdk/platform-tools`).
4. Instala y abre:
   - `npm run run:android` (pregunta el dispositivo), o
   - Android Studio → ▶ Run, o
   - `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`
5. Para depurar la web dentro del APK de debug: en Chrome del PC abre `chrome://inspect/#devices` → "inspect" bajo la app (consola, localStorage, red).

Un APK de release **no se puede instalar encima de uno de debug** (firmas distintas). Habría que desinstalar, y eso **borra los datos**: exporta antes el JSON desde la app (`Storage.exportJSON`).

## 7. Iconos

Los iconos actuales son **marcadores de posición** (mancuerna verde sobre `#0f172a`), generados con `python3 scripts/make-placeholder-icons.py`. Para el arte final, sustituye con los mismos nombres y tamaños:

| Archivo | Tamaño | Uso |
|---|---|---|
| `src/icons/icon-192.png` | 192×192 | PWA |
| `src/icons/icon-512.png` | 512×512 | PWA, splash de la PWA |
| `src/icons/icon-512-maskable.png` | 512×512, fondo a sangre, logo dentro del círculo central del 80 % | PWA (Android lo recorta) |
| `src/icons/apple-touch-icon.png` | 180×180 | iOS "Añadir a inicio" |
| `src/icons/favicon-32.png` | 32×32 | pestaña del navegador |
| `assets/icon-only.png` | 1024×1024 | icono Android heredado |
| `assets/icon-foreground.png` | 1024×1024, transparente, logo dentro del 66 % central | icono adaptativo (capa delantera) |
| `assets/icon-background.png` | 1024×1024 | icono adaptativo (fondo) |
| `assets/splash.png` / `splash-dark.png` | 2732×2732, logo centrado pequeño | splash claro y oscuro |

Después: `npm run assets && npm run sync`. En Android 12+ el sistema muestra su propio splash con el icono de la app sobre el color de fondo; las imágenes `splash*.png` se usan en versiones anteriores.

## 8. Lista de comprobación

### PWA instalable
- [ ] `npm run build` termina con ✔ (no falta ningún archivo).
- [ ] Chrome DevTools → **Application → Manifest**: sin errores, se ven los 3 iconos (y el maskable con la vista "maskable").
- [ ] Application → **Service Workers**: `sw.js` "activated and is running".
- [ ] En Android Chrome aparece "Instalar app" y, instalada, abre a pantalla completa (`standalone`) en vertical.
- [ ] **Lighthouse:** desde Lighthouse 12 (Chrome 126, 2024) ya **no existe la categoría "PWA"**. La instalabilidad se comprueba en DevTools → Application → Manifest (sección "Installability"). Lighthouse sigue sirviendo para Performance, Accessibility y Best Practices.

### Funciona sin conexión
- [ ] Abre la app una vez con conexión. DevTools → Network → **Offline** → recarga: carga entera (HTML, CSS, JS, timer, iconos).
- [ ] Modo avión en el móvil con la PWA instalada: abre y funciona, timer con sonido incluido.
- [ ] APK: modo avión desde el primer arranque, funciona (no depende del SW).

### Los datos persisten tras actualizar la app
- [ ] PWA: guarda una sesión. Cambia cualquier archivo, `npm run build` y publica. Al volver a la app aparece "Hay una versión nueva" **sin recargar sola**. Pulsa "Actualizar": versión nueva y la sesión sigue ahí.
- [ ] Application → Cache Storage: sólo queda la caché `entreno-v…` actual (las viejas se borran).
- [ ] Application → Local Storage: `app_state_v1` intacto. El SW no puede leer ni borrar localStorage, y sólo borra cachés que empiezan por `entreno-`.
- [ ] APK: guarda una sesión. Sube `versionCode`, compila con **la misma firma** e instala encima (`adb install -r …`). La sesión sigue ahí.
- [ ] No cambies `appId`, `server.hostname` ni `server.androidScheme` en Capacitor: el origen (`https://localhost`) define dónde vive localStorage, y cambiarlo deja los datos "perdidos" en el origen anterior.
- [ ] GitHub Pages: todas las apps bajo `usuario.github.io` comparten localStorage (mismo origen). La clave `app_state_v1` podría chocar con otra app tuya en ese dominio; un dominio propio lo evita.

### Pantalla y audio
- [ ] Con el timer en marcha la pantalla no se apaga (en APK y en la PWA). Al pausar o terminar vuelve a apagarse normal.
- [ ] El primer pitido suena tras pulsar "Start" (sin tocar nada más), también tras volver de otra app.
