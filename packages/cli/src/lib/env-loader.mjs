/**
 * lib/env-loader.mjs — Carregamento hierárquico de variáveis de ambiente.
 *
 * Resolve env de três fontes, em ordem de prioridade:
 *   1. process.env (shell / CI / IDE exportada explicitamente)
 *   2. .env global do prismanage (shared entre projetos)
 *   3. .env do projeto consumidor (fallback local)
 *
 * Também rastreia a origem vencedora de cada chave, para que comandos como
 * `agent check providers` e `setup check env` possam avisar de onde a variável
 * veio sem expor seu valor.
 */

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { PACKAGE_ROOT } from '../_engine/root.mjs';

export const ENV_SOURCES = Object.freeze({
  PROCESS: 'process',
  CLI_GLOBAL: 'cli-global',
  PROJECT: 'project',
});

/** Parser determinístico de .env (KEY=VALUE, sem expansão; # comenta). */
export function readDotEnv(root) {
  const path = join(root, '.env');
  if (!existsSync(path)) return {};
  const env = {};
  for (const line of readFileSync(path, 'utf-8').split(/\r?\n/)) {
    // 3 grupos alternados: "..." / '...' / sem-aspas (ate o # ou fim da linha).
    // Comentarios de linha inteira (`# foo`) nao casam porque nao tem KEY=.
    // Valores aspas preservam espaços internos (trim só no caso sem-aspas).
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#\n]*))\s*(?:#.*)?$/.exec(line);
    if (m) {
      env[m[1]] = m[2] ?? m[3] ?? (m[4] ?? '').trim();
    }
  }
  return env;
}

/** Resolve o caminho do .env global do prismanage, se existir. */
function resolveCliGlobalEnvPath() {
  const candidates = [];

  const explicitRoot = process.env.PRISMANAGE_CLI_ROOT;
  if (explicitRoot) candidates.push(join(explicitRoot, '.env'));

  candidates.push(join(homedir(), '.prismanage', '.env'));
  candidates.push(join(PACKAGE_ROOT, '.env'));

  for (const path of candidates) {
    if (existsSync(path)) return path;
  }
  return null;
}

/**
 * Carrega env de todas as fontes e injeta em process.env as camadas inferiores
 * (global e projeto) sem sobrescrever o que já existe em process.env.
 *
 * @param {string} [projectRoot] — raiz do projeto consumidor (default: process.env.PRISMANAGE_ROOT)
 * @returns {{ env: Record<string, string>, sources: Record<string, string>, files: { cliGlobal: string | null, project: string | null } }}
 */
// Cache da última carga, para que _engine/context.mjs e plugins possam consultar
// origens sem recalcular (módulo ESM é cacheado pelo Node).
let _lastSources = {};
let _lastFiles = { cliGlobal: null, project: null };

/** Zera o cache interno (útil em testes). */
export function resetLoadedEnvCache() {
  _lastSources = {};
  _lastFiles = { cliGlobal: null, project: null };
}

export function loadEnvHierarchy(projectRoot = process.env.PRISMANAGE_ROOT) {
  const env = {};
  const sources = {};
  const files = { cliGlobal: null, project: null };

  // 1. process.env (shell) — base de maior prioridade.
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && value !== '') {
      env[key] = value;
      sources[key] = ENV_SOURCES.PROCESS;
    }
  }

  // 2. .env global do prismanage — preenche chaves ausentes.
  const cliGlobalPath = resolveCliGlobalEnvPath();
  if (cliGlobalPath) {
    files.cliGlobal = cliGlobalPath;
    const cliEnv = readDotEnv(dirname(cliGlobalPath));
    for (const [key, value] of Object.entries(cliEnv)) {
      if (value !== '' && !(key in env)) {
        env[key] = value;
        sources[key] = ENV_SOURCES.CLI_GLOBAL;
        process.env[key] = value;
      }
    }
  }

  // 3. .env do projeto — preenche chaves ainda ausentes (fallback).
  if (projectRoot) {
    const projectDotEnvPath = join(projectRoot, '.env');
    if (existsSync(projectDotEnvPath)) {
      files.project = projectDotEnvPath;
      const projectEnv = readDotEnv(projectRoot);
      for (const [key, value] of Object.entries(projectEnv)) {
        if (value !== '' && !(key in env)) {
          env[key] = value;
          sources[key] = ENV_SOURCES.PROJECT;
          process.env[key] = value;
        }
      }
    }
  }

  _lastSources = sources;
  _lastFiles = files;
  return { env, sources, files };
}

/** Retorna as origens da última carga de loadEnvHierarchy(). */
export function getLoadedSources() {
  return _lastSources;
}

/** Retorna os arquivos .env encontrados na última carga. */
export function getLoadedFiles() {
  return _lastFiles;
}

/**
 * Retorna a origem de uma variável já carregada.
 *
 * @param {string} key
 * @param {Record<string, string>} sources
 * @returns {string | null}
 */
export function getEnvSource(key, sources = {}) {
  return sources[key] ?? null;
}

/**
 * Formata a origem de uma variável para exibição amigável.
 *
 * @param {string | null} source
 * @returns {string}
 */
export function formatEnvSource(source) {
  switch (source) {
    case ENV_SOURCES.PROCESS:
      return 'shell/env';
    case ENV_SOURCES.CLI_GLOBAL:
      return '.env global do prismanage';
    case ENV_SOURCES.PROJECT:
      return '.env do projeto';
    default:
      return 'ausente';
  }
}

/**
 * Retorna uma representação segura da origem de uma chave, sem expor valor.
 * Útil para logs e mensagens de erro de providers/IA.
 *
 * @param {string} key
 * @param {Record<string, string>} sources
 * @returns {{ present: boolean, source: string }}
 */
export function describeEnvKey(key, sources = {}) {
  const source = getEnvSource(key, sources);
  return {
    present: source !== null,
    source: formatEnvSource(source),
  };
}
