// gradle.mjs — ejecuta el gradle wrapper de android/ en Windows, macOS y Linux.
// Uso: node scripts/gradle.mjs assembleDebug | assembleRelease | bundleRelease
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (!existsSync('android')) {
  console.error('✖ No existe android/. Ejecuta antes: npx cap add android');
  process.exit(1);
}
const win = process.platform === 'win32';
const cmd = win ? 'gradlew.bat' : './gradlew';
const r = spawnSync(cmd, process.argv.slice(2), { cwd: 'android', stdio: 'inherit', shell: win });
process.exit(r.status ?? 1);
