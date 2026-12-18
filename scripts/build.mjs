// build.mjs — copia src/ → www/ (webDir de Capacitor y carpeta a publicar)
// · Comprueba que existen TODOS los archivos que precachea sw.js.
// · Comprueba que index.html enlaza manifest.json y pwa.js.
// · Sustituye __BUILD_HASH__ en www/sw.js por un hash del contenido, para
//   que cada cambio en la app sea una CACHE_VERSION nueva.
// Sin dependencias: sólo Node.
import { readFileSync, writeFileSync, existsSync, rmSync, cpSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const OUT = join(ROOT, 'www');
const EXCLUDE = new Set(['pwa-head.snippet.html']);

const errors = [];
const swSrc = readFileSync(join(SRC, 'sw.js'), 'utf8');
const listMatch = swSrc.match(/const PRECACHE = \[([\s\S]*?)\];/);
if (!listMatch) throw new Error('No encuentro el array PRECACHE en src/sw.js');
const precache = [...listMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

const files = precache.filter((p) => p !== './').map((p) => p.replace(/^\.\//, ''));
for (const f of files) {
  if (!existsSync(join(SRC, f))) errors.push(`Falta src/${f} (está en PRECACHE de sw.js)`);
}

const indexPath = join(SRC, 'index.html');
if (existsSync(indexPath)) {
  const html = readFileSync(indexPath, 'utf8');
  if (!/<link[^>]+rel=["']manifest["'][^>]*>/i.test(html)) errors.push('index.html no enlaza manifest.json (ver src/pwa-head.snippet.html)');
  if (!/<script[^>]+src=["'](\.\/)?pwa\.js["']/i.test(html)) errors.push('index.html no carga pwa.js (ver src/pwa-head.snippet.html)');
  const iPwa = html.search(/src=["'](\.\/)?pwa\.js/);
  const iEng = html.search(/src=["'](\.\/)?timer\/engine\.js/);
  if (iPwa > -1 && iEng > -1 && iPwa > iEng) errors.push('pwa.js debe cargarse ANTES que timer/engine.js');
  if (/src=["']\/(?!\/)/.test(html) || /href=["']\/(?!\/)/.test(html)) {
    console.warn('⚠ index.html usa rutas absolutas ("/…"): en GitHub Pages (/repo/) fallarán. Usa rutas relativas.');
  }
}

if (errors.length) {
  console.error('✖ Build cancelado:\n  - ' + errors.join('\n  - '));
  process.exit(1);
}

// Hash del contenido precacheado (más sw.js) → versión de caché.
const h = createHash('sha256');
for (const f of [...files, 'sw.js']) h.update(f).update(readFileSync(join(SRC, f)));
const hash = h.digest('hex').slice(0, 10);

rmSync(OUT, { recursive: true, force: true });
cpSync(SRC, OUT, {
  recursive: true,
  filter: (p) => !EXCLUDE.has(p.split(/[\\/]/).pop())
});
writeFileSync(join(OUT, 'sw.js'), swSrc.replace("'__BUILD_HASH__'", `'${hash}'`));
writeFileSync(join(OUT, '.nojekyll'), ''); // GitHub Pages: servir tal cual

console.log(`✔ www/ listo · ${files.length} archivos precacheados · CACHE_VERSION …-${hash}`);
