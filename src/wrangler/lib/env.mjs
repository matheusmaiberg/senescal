/**
 * wrangler/lib/env.mjs — Parser leve do app/wrangler.toml.
 *
 * Extrai as seções relevantes para os comandos prismanage wrangler.
 * Não é um parser TOML completo: cobre o subconjunto usado pelo projeto.
 */

import { readFileSync, statSync } from 'node:fs';
import nodePath from 'node:path';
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

/**
 * Normaliza aspas de valor TOML.
 * @param {string} raw
 * @returns {string}
 */
function unquote(raw) {
  const s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

/**
 * Extrai valor de uma linha `chave = valor`.
 * @param {string} line
 * @returns {string}
 */
function parseValue(line) {
  const eq = line.indexOf('=');
  if (eq === -1) return '';
  return unquote(line.slice(eq + 1));
}

/**
 * Parser focado no shape real do wrangler.toml do projeto.
 * Bindings são acumulados e finalizados ao encontrar nova seção/binding.
 * @param {string} tomlPath
 * @returns {WranglerConfig}
 */
function parseWranglerTomlRaw(tomlPath) {
  const raw = readFileSync(tomlPath, 'utf-8');
  const lines = raw.split(/\r?\n/);

  /** @type {WranglerConfig} */
  const config = {
    name: '',
    pages_build_output_dir: 'dist',
    compatibility_date: '',
    account_id: '',
    production: { name: 'production', vars: {}, kv: [], r2: [] },
  };

  let section = 'root'; // 'root' | 'vars' | 'kv' | 'r2' | 'env.preview.vars' | 'env.preview.kv' | 'env.preview.r2'
  /** @type {Binding|null} */
  let currentBinding = null;

  function flushBinding() {
    if (!currentBinding) return;
    if (section === 'kv' || section === 'env.preview.kv') {
      if (currentBinding.binding && currentBinding.id) {
        config.production.kv.push(currentBinding);
      }
    } else if (section === 'r2' || section === 'env.preview.r2') {
      if (currentBinding.binding && currentBinding.bucket_name) {
        config.production.r2.push(currentBinding);
      }
    }
    currentBinding = null;
  }

  function flushBindingEnvPreview() {
    if (!currentBinding || !config.preview) return;
    if (section === 'env.preview.kv') {
      if (currentBinding.binding && currentBinding.id) {
        config.preview.kv.push(currentBinding);
      }
    } else if (section === 'env.preview.r2') {
      if (currentBinding.binding && currentBinding.bucket_name) {
        config.preview.r2.push(currentBinding);
      }
    }
    currentBinding = null;
  }

  for (let line of lines) {
    // remove comentários inline (simplificado)
    const commentIdx = line.indexOf('#');
    if (commentIdx !== -1) line = line.slice(0, commentIdx);
    line = line.trim();
    if (!line) continue;

    // Seções
    if (line.startsWith('[')) {
      if (section === 'kv' || section === 'r2') flushBinding();
      else if (section.startsWith('env.preview.')) flushBindingEnvPreview();

      if (line === '[vars]') {
        section = 'vars';
      } else if (line.startsWith('[[kv_namespaces]]')) {
        section = 'kv';
        currentBinding = { binding: '', id: '' };
      } else if (line.startsWith('[[r2_buckets]]')) {
        section = 'r2';
        currentBinding = { binding: '', bucket_name: '' };
      } else if (line === '[env.preview.vars]') {
        section = 'env.preview.vars';
        ensurePreview(config);
      } else if (line.startsWith('[[env.preview.kv_namespaces]]')) {
        section = 'env.preview.kv';
        ensurePreview(config);
        currentBinding = { binding: '', id: '' };
      } else if (line.startsWith('[[env.preview.r2_buckets]]')) {
        section = 'env.preview.r2';
        ensurePreview(config);
        currentBinding = { binding: '', bucket_name: '' };
      } else {
        section = 'ignored';
      }
      continue;
    }

    // Pares chave=valor
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const value = parseValue(line);

    if (section === 'root') {
      if (key === 'name') config.name = value;
      else if (key === 'pages_build_output_dir') config.pages_build_output_dir = value;
      else if (key === 'compatibility_date') config.compatibility_date = value;
      else if (key === 'account_id') config.account_id = value;
    } else if (section === 'vars') {
      config.production.vars[key] = value;
    } else if (section === 'kv' && currentBinding) {
      if (key === 'binding') currentBinding.binding = value;
      else if (key === 'id') currentBinding.id = value;
    } else if (section === 'r2' && currentBinding) {
      if (key === 'binding') currentBinding.binding = value;
      else if (key === 'bucket_name') currentBinding.bucket_name = value;
    } else if (section === 'env.preview.vars') {
      config.preview.vars[key] = value;
    } else if (section === 'env.preview.kv' && currentBinding) {
      if (key === 'binding') currentBinding.binding = value;
      else if (key === 'id') currentBinding.id = value;
      else if (key === 'preview_id') currentBinding.preview_id = value;
    } else if (section === 'env.preview.r2' && currentBinding) {
      if (key === 'binding') currentBinding.binding = value;
      else if (key === 'bucket_name') currentBinding.bucket_name = value;
      else if (key === 'preview_bucket_name') currentBinding.preview_bucket_name = value;
    }
  }

  // Flush final
  if (section === 'kv' || section === 'r2') flushBinding();
  else if (section.startsWith('env.preview.')) flushBindingEnvPreview();

  return config;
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

function ensurePreview(config) {
  if (!config.preview) {
    config.preview = { name: 'preview', vars: {}, kv: [], r2: [] };
  }
}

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
  const project = config.name || 'fimdatrilha-website';
  const safeBranch = branch ? branch.replace(/[^a-zA-Z0-9_-]/g, '-') : '';
  return {
    production: `https://${project}.pages.dev`,
    preview: `https://${safeBranch ? `${safeBranch}.` : ''}${project}.pages.dev`,
    dev: 'http://localhost:8788',
  };
}

/**
 * Classifica vars em build-time (VITE_*) vs runtime.
 * @param {Record<string, string>} vars
 */
export function classifyVars(vars) {
  const buildTime = [];
  const runtime = [];
  for (const [k, v] of Object.entries(vars)) {
    if (k.startsWith('VITE_')) buildTime.push({ key: k, value: maskIfSecret(k, v) });
    else runtime.push({ key: k, value: maskIfSecret(k, v) });
  }
  return { buildTime, runtime };
}

const SECRET_PATTERNS = [/KEY/i, /TOKEN/i, /SECRET/i, /PASSWORD/i];

function maskIfSecret(key, value) {
  if (SECRET_PATTERNS.some((re) => re.test(key)) && typeof value === 'string' && value.length > 8) {
    return value.slice(0, 4) + '…' + value.slice(-4);
  }
  return value;
}
