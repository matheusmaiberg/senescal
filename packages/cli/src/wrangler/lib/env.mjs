/**
 * wrangler/lib/env.mjs — Parser do app/wrangler.toml.
 *
 * Usa `smol-toml` (parser TOML real) para extrair as seções relevantes aos
 * comandos prismanage wrangler. Mantém compatibilidade com o shape antigo.
 */

import { readFileSync, statSync } from 'node:fs';
import nodePath from 'node:path';
import * as TOML from 'smol-toml';
import { memoizeSync } from '#lib/cache';

/**
 * @typedef {object} Binding
 * @property {string} binding
 * @property {string} id
 * @property {string} [preview_id]
 * @property {string} bucket_name
 * @property {string} [preview_bucket_name]
 */

/**
 * @typedef {object} Environment
 * @property {string} name
 * @property {Record<string, string>} vars
 * @property {Binding[]} kv
 * @property {Binding[]} r2
 */

/**
 * @typedef {object} WranglerConfig
 * @property {string} name
 * @property {string} pages_build_output_dir
 * @property {string} compatibility_date
 * @property {string} account_id
 * @property {Environment} production
 * @property {Environment} [preview]
 */

function normalizeBinding(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    binding: raw.binding ?? '',
    id: raw.id ?? '',
    preview_id: raw.preview_id,
    bucket_name: raw.bucket_name ?? '',
    preview_bucket_name: raw.preview_bucket_name,
  };
}

function normalizeEnv(raw, name) {
  const vars = raw?.vars ?? {};
  const kv = Array.isArray(raw?.kv_namespaces)
    ? raw.kv_namespaces.map(normalizeBinding).filter(Boolean)
    : [];
  const r2 = Array.isArray(raw?.r2_buckets)
    ? raw.r2_buckets.map(normalizeBinding).filter(Boolean)
    : [];
  return { name, vars, kv, r2 };
}

/**
 * Parser do wrangler.toml via smol-toml.
 * @param {string} tomlPath
 * @returns {WranglerConfig}
 */
function parseWranglerTomlRaw(tomlPath) {
  const raw = readFileSync(tomlPath, 'utf-8');
  const parsed = TOML.parse(raw);

  return {
    name: parsed.name ?? '',
    pages_build_output_dir: parsed.pages_build_output_dir ?? 'dist',
    compatibility_date: parsed.compatibility_date ?? '',
    account_id: parsed.account_id ?? '',
    production: normalizeEnv(parsed, 'production'),
    preview: parsed.env?.preview ? normalizeEnv(parsed.env.preview, 'preview') : undefined,
  };
}

/**
 * Parser cacheado do wrangler.toml. A chave de cache inclui o mtime do arquivo,
 * invalidando automaticamente quando o TOML é alterado.
 * @param {string} tomlPath
 * @returns {WranglerConfig}
 */
export const parseWranglerToml = memoizeSync(
  function parseWranglerToml(tomlPath) {
    return parseWranglerTomlRaw(tomlPath);
  },
  {
    ttlMs: 300000,
    keyFn: (tomlPath) => {
      try {
        return `${tomlPath}::${statSync(tomlPath).mtimeMs}`;
      } catch {
        return tomlPath;
      }
    },
  }
);

/**
 * Retorna o caminho canônico do wrangler.toml.
 * @param {string} appDir
 * @returns {string}
 */
export function wranglerTomlPath(appDir) {
  return nodePath.join(appDir, 'wrangler.toml');
}

/**
 * Lista os environments declarados no wrangler.toml.
 * @param {WranglerConfig} config
 * @returns {Environment[]}
 */
export function listEnvironments(config) {
  const envs = [config.production];
  if (config.preview) envs.push(config.preview);
  return envs;
}

/**
 * Determina o environment ativo a partir da branch git.
 * @param {string} branch
 * @returns {'production'|'preview'|'dev'}
 */
export function activeEnvFromBranch(branch) {
  if (!branch || branch === 'master' || branch === 'main') return 'production';
  if (branch === 'HEAD' || branch === 'detached') return 'dev';
  return 'preview';
}

/**
 * Deriva URLs canônicas de cada ambiente.
 * @param {WranglerConfig} config
 * @param {string} branch
 * @returns {{ production: string, preview: string, dev: string }}
 */
export function deriveUrls(config, branch) {
  const project = config.name;
  if (!project) {
    throw new Error('wrangler.toml sem name — não dá para derivar URLs de Pages');
  }
  const safeBranch = branch ? branch.replace(/[^a-zA-Z0-9_-]/g, '-') : '';
  return {
    production: `https://${project}.pages.dev`,
    preview: `https://${safeBranch ? `${safeBranch}.` : ''}${project}.pages.dev`,
    dev: 'http://localhost:8788',
  };
}

/**
 * Classifica vars em build-time (nome termina com _URL/_KEY ou contém PATH/ENDPOINT)
 * e runtime (demais).
 * @param {Record<string, string>} vars
 * @returns {{ buildTime: string[], runtime: string[] }}
 */
export function classifyVars(vars) {
  const buildTime = [];
  const runtime = [];
  for (const key of Object.keys(vars)) {
    const upper = key.toUpperCase();
    if (upper.endsWith('_URL') || upper.endsWith('_KEY') || upper.includes('PATH') || upper.includes('ENDPOINT')) {
      buildTime.push(key);
    } else {
      runtime.push(key);
    }
  }
  return { buildTime, runtime };
}
