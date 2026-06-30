import fsPromises from 'node:fs/promises';
import nodePath from 'node:path';
import { run } from './run.mjs';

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
 * Detecta o framework e executa o build com cwd=appDir.
 * @param {string} appDir
 * @param {{ dryRun?: boolean, log: object }} opts
 * @returns {Promise<{ ok: true, framework: string }|{ ok: true, dry_run: true }|{ ok: false, message: string }>}
 */
export async function runFrameworkBuild(appDir, { dryRun = false, log }) {
  const framework = await detectFramework(appDir);

  if (dryRun) {
    log.info(`[dry-run] build ${framework}`);
    return { ok: true, dry_run: true };
  }

  if (framework === 'vite') {
    const tsc = run('npx', ['--no-install', 'tsc', '-b'], { cwd: appDir, stdio: 'inherit' });
    if (!tsc.ok) {
      return { ok: false, message: `tsc falhou: ${tsc.stderr || tsc.stdout || 'erro desconhecido'}` };
    }
    const vite = run('npx', ['--no-install', 'vite', 'build'], { cwd: appDir, stdio: 'inherit' });
    if (!vite.ok) {
      return { ok: false, message: `vite build falhou: ${vite.stderr || vite.stdout || 'erro desconhecido'}` };
    }
    return { ok: true, framework };
  }

  if (framework === 'next') {
    const next = run('npx', ['--no-install', 'next', 'build'], { cwd: appDir, stdio: 'inherit' });
    if (!next.ok) {
      return { ok: false, message: `next build falhou: ${next.stderr || next.stdout || 'erro desconhecido'}` };
    }
    return { ok: true, framework };
  }

  throw new Error(`Framework desconhecido: ${framework}`);
}
