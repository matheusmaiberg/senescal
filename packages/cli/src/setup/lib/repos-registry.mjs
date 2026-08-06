/**
 * setup/lib/repos-registry.mjs — Registro global de repos provisionados.
 *
 * Arquivo: ~/.prismanage/repos.json
 *
 * Rastreia quais repos já rodaram `setup run claude`, com a versão do prismanage
 * usada e data do último setup. Usado por:
 *   - `setup check repos` — lista repos + staleness
 *   - `setup update --all` — atualiza todos os repos desatualizados
 *
 * Schema:
 *   { version: 1, repos: { "<path-abs>": { owner, name, prismanage_version, last_setup } } }
 *
 * Write atômico (tmp+rename) — padrão phase-registry.mjs.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from 'node:fs';
import nodePath from 'node:path';
import { homedir } from 'node:os';
import { PACKAGE_ROOT } from '../../_engine/root.mjs';

/**
 * Resolve o diretório do registry.
 * Usa PRISMANAGE_HOME (env) se setado, senão ~/.prismanage.
 * PRISMANAGE_HOME permite teste isolado sem contaminar o registry real.
 * @returns {string}
 */
function resolveRegistryDir() {
  const home = process.env.PRISMANAGE_HOME || homedir();
  return nodePath.join(home, '.prismanage');
}

/**
 * Resolve o path do arquivo de registry.
 * @returns {string}
 */
function resolveRegistryFile() {
  return nodePath.join(resolveRegistryDir(), 'repos.json');
}

/**
 * Lê o registry de repos. Retorna { version, repos }.
 * Se o arquivo não existe, retorna estrutura vazia.
 * @returns {{ version: number, repos: Record<string, object> }}
 */
export function readReposRegistry() {
  const file = resolveRegistryFile();
  if (!existsSync(file)) {
    return { version: 1, repos: {} };
  }
  const raw = readFileSync(file, 'utf8');
  return JSON.parse(raw);
}

/**
 * Escreve o registry de repos (write atômico: tmp+rename).
 * @param {{ version: number, repos: Record<string, object> }} data
 */
export function writeReposRegistry(data) {
  const dir = resolveRegistryDir();
  const file = resolveRegistryFile();
  mkdirSync(dir, { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  renameSync(tmp, file);
}

/**
 * Registra/atualiza um repo no registry (upsert).
 * @param {string} repoPath — path absoluto do repo
 * @param {{ owner: string, name: string, prismanage_version: string }} metadata
 */
export function registerRepo(repoPath, metadata) {
  const data = readReposRegistry();
  data.repos[repoPath] = {
    owner: metadata.owner,
    name: metadata.name,
    prismanage_version: metadata.prismanage_version,
    last_setup: new Date().toISOString(),
  };
  writeReposRegistry(data);
}

/**
 * Lista todos os repos registrados.
 * @returns {Array<{ path: string, owner: string, name: string, prismanage_version: string, last_setup: string }>}
 */
export function listRegisteredRepos() {
  const data = readReposRegistry();
  return Object.entries(data.repos).map(([path, meta]) => ({
    path,
    owner: meta.owner,
    name: meta.name,
    prismanage_version: meta.prismanage_version,
    last_setup: meta.last_setup,
  }));
}

/**
 * Retorna repos com versão diferente da versão atual do CLI.
 * @param {string} currentVersion — versão atual do prismanage (ex.: "0.9.0")
 * @returns {Array<{ path: string, name: string, installed_version: string, current_version: string }>}
 */
export function getStaleRepos(currentVersion) {
  const repos = listRegisteredRepos();
  return repos
    .filter(r => r.prismanage_version !== currentVersion)
    .map(r => ({
      path: r.path,
      name: r.name,
      installed_version: r.prismanage_version,
      current_version: currentVersion,
    }));
}

/**
 * Path do arquivo de registry (para diagnóstico/testes).
 * @returns {string}
 */
export function reposRegistryPath() {
  return resolveRegistryFile();
}

/**
 * Retorna a versão atual do prismanage (lê package.json do PACKAGE_ROOT).
 * @returns {string|null}
 */
export function getCurrentVersion() {
  try {
    return JSON.parse(readFileSync(nodePath.join(PACKAGE_ROOT, 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
}
