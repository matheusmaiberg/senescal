import { execSync } from 'node:child_process';
import fsPromises from 'node:fs/promises';
import nodePath from 'node:path';

const FRAMEWORKS = { vite: 'vite', next: 'next' };

/**
 * Lê package.json de appDir e detecta o framework pelo nome da dep.
 * @param {string} appDir — caminho absoluto para o diretório da app
 * @returns {Promise<'vite'|'next'>}
 */
export async function detectFramework(appDir) {
  const pkgPath = nodePath.join(appDir, 'package.json');
  const raw = await fsPromises.readFile(pkgPath, 'utf8');
  const pkg = JSON.parse(raw);
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  for (const key of Object.keys(FRAMEWORKS)) {
    if (key in deps) return key;
  }
  throw new Error(`Framework não reconhecido em ${pkgPath}. Esperado: ${Object.keys(FRAMEWORKS).join(', ')}`);
}

/**
 * Retorna o comando de build para o framework.
 * @param {'vite'|'next'} framework
 * @returns {string}
 */
export function frameworkBuildCmd(framework) {
  if (framework === 'vite') return 'tsc -b && vite build';
  if (framework === 'next') return 'next build';
  throw new Error(`Framework desconhecido: ${framework}`);
}

/**
 * Detecta o framework e executa o build com cwd=appDir.
 * @param {string} appDir
 * @param {{ dryRun?: boolean, log: object }} opts
 * @returns {Promise<{ ok: true, framework: string, cmd: string }|{ ok: true, dry_run: true }>}
 */
export async function runFrameworkBuild(appDir, { dryRun = false, log }) {
  const framework = await detectFramework(appDir);
  const cmd = frameworkBuildCmd(framework);

  if (dryRun) {
    log.info(`[dry-run] ${cmd}`);
    return { ok: true, dry_run: true };
  }

  execSync(cmd, { cwd: appDir, stdio: 'inherit' });
  return { ok: true, framework, cmd };
}
