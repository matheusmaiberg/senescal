/**
 * release/lib/targets/npm.mjs — Adaptador npm (implementa ReleaseTarget)
 *
 * Responsável por validar, versionar e publicar pacotes npm.
 * Nunca usa execSync/spawn diretamente — apenas sh() de github/lib/sh.mjs.
 */

import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';
import path from 'node:path';
import { sh } from '../../../github/lib/sh.mjs';

// Executável npm correto por plataforma
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

// ─── helpers internos ─────────────────────────────────────────────────────────

function readPackageJson(dir) {
  const pkgPath = join(dir, 'package.json');
  if (!existsSync(pkgPath)) throw new Error(`package.json não encontrado em ${dir}`);
  return JSON.parse(readFileSync(pkgPath, 'utf-8'));
}

function isValidSemver(v) {
  return typeof v === 'string' && /^\d+\.\d+\.\d+(?:[-+].+)?$/.test(v.trim());
}

// ─── adaptador npm ────────────────────────────────────────────────────────────

/**
 * Detecta automaticamente se o diretório é um pacote npm publicável.
 * Critério: tem package.json com (bin || main || exports) e SEM next ou vite como dep.
 *
 * @param {string} dir
 * @returns {boolean}
 */
function detect(dir) {
  const pkgPath = join(dir, 'package.json');
  if (!existsSync(pkgPath)) return false;

  let pkg;
  try {
    pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
  } catch {
    return false;
  }

  const hasEntry = !!(pkg.bin || pkg.main || pkg.exports);
  if (!hasEntry) return false;

  // Exclui projetos Next.js e Vite (não são pacotes npm puros)
  const allDeps = {
    ...pkg.dependencies,
    ...pkg.devDependencies,
    ...pkg.peerDependencies,
  };
  const hasNext = 'next' in allDeps;
  const hasVite = 'vite' in allDeps;

  return !hasNext && !hasVite;
}

/**
 * Valida TODOS os campos obrigatórios do package.json de uma vez.
 * Retorna array de strings descrevendo os problemas (vazio = ok).
 *
 * @param {string} dir
 * @returns {string[]}
 */
function validateManifest(dir) {
  let pkg;
  try {
    pkg = readPackageJson(dir);
  } catch (err) {
    return [`package.json ilegível: ${err.message}`];
  }

  const problems = [];

  if (!pkg.name || typeof pkg.name !== 'string') {
    problems.push('name ausente ou inválido');
  }

  if (!isValidSemver(pkg.version)) {
    problems.push(`version inválida: "${pkg.version}" — deve ser semver (ex.: 1.2.3)`);
  }

  if (!pkg.description || typeof pkg.description !== 'string' || !pkg.description.trim()) {
    problems.push('description ausente ou vazia');
  }

  if (!pkg.license || typeof pkg.license !== 'string' || !pkg.license.trim()) {
    problems.push('license ausente ou vazia');
  }

  if (!pkg.repository?.url || typeof pkg.repository.url !== 'string') {
    problems.push('repository.url ausente — adicione { "repository": { "url": "https://github.com/..." } }');
  }

  const hasEntry = !!(pkg.bin || pkg.main || pkg.exports);
  if (!hasEntry) {
    problems.push('nenhum ponto de entrada definido — adicione bin, main ou exports');
  }

  if (!pkg.engines?.node || typeof pkg.engines.node !== 'string') {
    problems.push('engines.node ausente — adicione { "engines": { "node": ">=20" } }');
  }

  if (!Array.isArray(pkg.files) || pkg.files.length === 0) {
    problems.push('files ausente ou vazio — liste os arquivos a publicar (ex.: ["dist", "bin"])');
  }

  if (pkg.private === true) {
    problems.push('private: true — remova para publicar');
  }

  return problems;
}

/**
 * Lê a versão atual do package.json.
 *
 * @param {string} dir
 * @returns {string}
 */
function readVersion(dir) {
  return readPackageJson(dir).version;
}

/**
 * Escreve a versão no package.json preservando formatação (2 espaços + \n final).
 *
 * @param {string} dir
 * @param {string} version
 */
function writeVersion(dir, version) {
  const pkgPath = join(dir, 'package.json');
  const pkg = readPackageJson(dir);
  pkg.version = version;
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf-8');
}

/**
 * Executa `npm run build` em `dir` se o script existir.
 * Caso contrário, loga que foi pulado (sem erro).
 *
 * @param {string} dir
 * @param {{ info: Function, warn: Function, error: Function, success: Function }} log
 */
function build(dir, log) {
  let pkg;
  try {
    pkg = readPackageJson(dir);
  } catch (err) {
    throw new Error(`Falha ao ler package.json para build: ${err.message}`);
  }

  if (!pkg.scripts?.build) {
    log.info('sem script build — pulado');
    return;
  }

  log.info('Executando npm run build…');
  sh(NPM, ['run', 'build'], { cwd: dir, timeout: 120_000 });
  log.success('build concluído');
}

/**
 * Publica o pacote no registry npm.
 *
 * Cria um userconfig temporário em os.tmpdir() para não tocar ~/.npmrc.
 * O arquivo é deletado no finally (mesmo em erro).
 *
 * @param {string} dir
 * @param {{
 *   version: string,
 *   channel: 'latest'|'next',
 *   npmToken: string,
 *   dryRun: boolean,
 *   log: object,
 * }} opts
 * @returns {{ published: boolean, registryUrl?: string }}
 */
function publish(dir, { version, channel, npmToken, dryRun, log }) {
  const tmpConfig = path.join(os.tmpdir(), `.npmrc-prismanage-${Date.now()}`);

  try {
    // Escreve userconfig temporário com o auth token
    writeFileSync(
      tmpConfig,
      `//registry.npmjs.org/:_authToken=${npmToken}\n`,
      { encoding: 'utf-8', mode: 0o600 }
    );

    const publishArgs = [
      'publish',
      '--access', 'public',
      '--tag', channel,
      '--userconfig', tmpConfig,
    ];

    if (dryRun) {
      publishArgs.push('--dry-run');
    }

    log.info(`Publicando v${version} no canal "${channel}"${dryRun ? ' (dry-run)' : ''}…`);
    sh(NPM, publishArgs, { cwd: dir, timeout: 120_000 });

    if (dryRun) {
      log.info('dry-run concluído — pacote NÃO publicado');
      return { published: false };
    }

    log.success(`Publicado no registry: https://www.npmjs.com/package/${readPackageJson(dir).name}`);
    return {
      published: true,
      registryUrl: `https://www.npmjs.com/package/${readPackageJson(dir).name}`,
    };
  } finally {
    // Garante remoção do arquivo temporário mesmo em caso de erro
    try {
      unlinkSync(tmpConfig);
    } catch {
      // ignora — pode não existir se writeFileSync falhou
    }
  }
}

// ─── export ───────────────────────────────────────────────────────────────────

export const npmTarget = {
  slug: 'npm',
  name: 'npm package',
  detect,
  validateManifest,
  readVersion,
  writeVersion,
  build,
  publish,
};
