// patch-android.mjs — ajusta android/app/build.gradle sin editarlo a mano.
//  · Añade (una sola vez) la firma de release leída de android/keystore.properties.
//    Si ese archivo no existe, el build de release queda sin firmar y el de debug no cambia.
//  · Opcional: --version-code N  --version-name X.Y.Z
// Es idempotente: se puede ejecutar en cada build (lo hace el workflow de GitHub Actions).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const FILE = 'android/app/build.gradle';
if (!existsSync(FILE)) { console.error(`✖ No existe ${FILE}. Ejecuta antes: npx cap add android`); process.exit(1); }

const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf(name); return i > -1 ? args[i + 1] : undefined; };
let g = readFileSync(FILE, 'utf8');
const MARK = '// [entreno] signing';

if (!g.includes(MARK)) {
  const loader = `${MARK}
def keystorePropsFile = rootProject.file("keystore.properties")
def keystoreProps = new Properties()
if (keystorePropsFile.exists()) {
    keystoreProps.load(new FileInputStream(keystorePropsFile))
}

`;
  const signing = `    signingConfigs {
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
            if (keystorePropsFile.exists()) {
                signingConfig signingConfigs.release
            }`;
  if (!/^android \{/m.test(g) || !/    buildTypes \{\n        release \{/.test(g)) {
    console.error('✖ build.gradle tiene un formato inesperado; añade la firma a mano (README, paso 5.2).');
    process.exit(1);
  }
  g = g.replace(/^android \{/m, loader + 'android {');
  g = g.replace(/    buildTypes \{\n        release \{/, signing);
  console.log('✔ Firma de release añadida a build.gradle');
}

const vc = arg('--version-code');
const vn = arg('--version-name');
if (vc) {
  if (!/^\d+$/.test(vc)) { console.error('✖ --version-code debe ser un entero'); process.exit(1); }
  g = g.replace(/versionCode \d+/, `versionCode ${vc}`);
}
if (vn) g = g.replace(/versionName "[^"]*"/, `versionName "${vn}"`);
if (vc || vn) console.log(`✔ versionCode ${vc ?? '(sin cambio)'} · versionName ${vn ?? '(sin cambio)'}`);

writeFileSync(FILE, g);
