/**
 * lib/providers-toml.mjs — Auto-discovery de providers via TOML em
 * `~/.prismanage/providers/*.toml`.
 *
 * Camada 1 (user-local): lê arquivos TOML do diretório do usuário, valida o
 * schema canônico e devolve um objeto `{ [id]: Provider }` pronto para mergear
 * sobre o registry bundled. O id deriva do filename (ex.: `qwen.toml` → id
 * `'qwen'`). Um campo `id` explícito no TOML é ignorado (o filename manda).
 *
 * Schema canônico (campos obrigatórios):
 *   - `apiKeyEnv`  (string, regex /^[A-Z_]+$/) — NOME da env var (nunca o valor)
 *   - `models.default` (string) — model ID default da sessão
 *
 * Campos opcionais:
 *   - `protocol`      (string, default 'anthropic')
 *   - `baseUrl`       (string | null; omitido/null = endpoint oficial Anthropic)
 *   - `contextWindow` (number | null; omitido = deixa o CC decidir)
 *   - `models.opus|sonnet|haiku` (string | null; null = passthrough Claude nativo)
 *
 * Desacoplamento (desacoplamento-pragmatico.md §2.4): todo I/O de disco é via
 * FsPort (injeção funcional). O adapter default (`nodeFsAdapter`) usa `node:fs`;
 * testes passam mock via `opts.fs` (zero toque no filesystem real).
 *
 * Falha suave: erro de leitura/parse/validação → warning no stderr + provider
 * ignorado. Nunca trava o sistema.
 *
 * Cache: carrega UMA VEZ por processo (módulo ESM é singleton). Para testes,
 * use `clearProviderCache()` ou `loadUserProviders({ force: true })`.
 *
 * Camada 0: sem dependências internas (importável sem config carregado).
 */

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import * as TOML from 'smol-toml';

/**
 * Port FsPort — contrato de I/O de disco para discovery de providers.
 * Segue o dialeto do repo (desacoplamento-pragmatico.md §2.1): typedef + objeto,
 * sem classe. Adapter default: `nodeFsAdapter` (fs real). Testes injetam mock.
 * @typedef {object} FsPort
 * @property {(path: string) => string[]} readdirSync — lista entradas do diretório
 * @property {(path: string, encoding: string) => string} readFileSync — lê arquivo
 * @property {(path: string) => boolean} existsSync — verifica existência
 */

/**
 * Adapter padrão: fs real do Node.
 * @type {FsPort}
 */
const nodeFsAdapter = { readdirSync, readFileSync, existsSync };

const API_KEY_ENV_RE = /^[A-Z_]+$/;

/**
 * Resolve o diretório de providers do usuário.
 * @param {string} [home] — override p/ testes (default: os.homedir())
 * @returns {string}
 */
export function providersTomlDir(home = homedir()) {
  return join(home, '.prismanage', 'providers');
}

/**
 * Valida um provider parseado do TOML. Retorna array de erros (vazio = ok).
 * @param {string} id — id do provider (derivado do filename)
 * @param {object} raw — objeto parseado do TOML
 * @returns {string[]}
 */
export function validateProvider(id, raw) {
  const errs = [];
  if (!raw || typeof raw !== 'object') {
    errs.push(`${id}: TOML vazio ou não-objeto`);
    return errs;
  }
  if (typeof raw.apiKeyEnv !== 'string' || !API_KEY_ENV_RE.test(raw.apiKeyEnv)) {
    errs.push(`${id}: apiKeyEnv obrigatório (string matching /^[A-Z_]+$/)`);
  }
  const models = raw.models;
  if (!models || typeof models !== 'object' || typeof models.default !== 'string' || !models.default) {
    errs.push(`${id}: models.default obrigatório (string não-vazia)`);
  }
  if (raw.protocol !== undefined && typeof raw.protocol !== 'string') {
    errs.push(`${id}: protocol deve ser string`);
  }
  if (raw.baseUrl !== undefined && raw.baseUrl !== null && typeof raw.baseUrl !== 'string') {
    errs.push(`${id}: baseUrl deve ser string ou null`);
  }
  if (raw.contextWindow !== undefined && raw.contextWindow !== null && typeof raw.contextWindow !== 'number') {
    errs.push(`${id}: contextWindow deve ser number ou null`);
  }
  return errs;
}

/**
 * Normaliza um provider parseado+validado para o shape canônico do registry.
 * @param {string} id
 * @param {object} raw
 * @returns {import('./providers.mjs').Provider}
 */
function normalizeProvider(id, raw) {
  const models = raw.models || {};
  return Object.freeze({
    protocol: typeof raw.protocol === 'string' ? raw.protocol : 'anthropic',
    baseUrl: raw.baseUrl === undefined ? null : (raw.baseUrl ?? null),
    apiKeyEnv: raw.apiKeyEnv,
    contextWindow: raw.contextWindow === undefined ? null : (raw.contextWindow ?? null),
    models: Object.freeze({
      opus: models.opus ?? null,
      sonnet: models.sonnet ?? null,
      haiku: models.haiku ?? null,
      default: models.default ?? null,
    }),
  });
}

/**
 * Lê `~/.prismanage/providers/*.toml`, valida e retorna `{ [id]: Provider }`.
 * Falha suave: cada arquivo com erro emite warning no stderr e é pulado.
 * Diretório inexistente → retorna `{}` (sem erro).
 *
 * Cache: o resultado é cacheado na 1ª chamada (modulo singleton). Para forçar
 * reload (testes), use `clearProviderCache()` ou `loadUserProviders({ force: true })`.
 *
 * @param {object} [opts]
 * @param {string} [opts.home] — override p/ testes
 * @param {boolean} [opts.force] — ignora cache (p/ testes)
 * @param {FsPort} [opts.fs] — adapter de disco (default: nodeFsAdapter)
 * @returns {Record<string, import('./providers.mjs').Provider>}
 */
let _cached = null;
let _cachedHome = null;

export function loadUserProviders(opts = {}) {
  const home = opts.home ?? homedir();
  if (!opts.force && _cached && _cachedHome === home) return _cached;

  const fs = opts.fs ?? nodeFsAdapter;
  const dir = providersTomlDir(home);
  if (!fs.existsSync(dir)) {
    const empty = {};
    if (!opts.force) { _cached = empty; _cachedHome = home; }
    return empty;
  }

  let files;
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.toml'));
  } catch (err) {
    console.error(`[providers-toml] erro lendo diretório ${dir}: ${err.message}`);
    return {};
  }

  const out = {};
  for (const file of files) {
    const id = file.slice(0, -5); // strip .toml
    const path = join(dir, file);
    try {
      const raw = TOML.parse(fs.readFileSync(path, 'utf-8'));
      const errs = validateProvider(id, raw);
      if (errs.length > 0) {
        console.error(`[providers-toml] ${file} inválido — pulando:`);
        for (const e of errs) console.error(`  - ${e}`);
        continue;
      }
      out[id] = normalizeProvider(id, raw);
    } catch (err) {
      console.error(`[providers-toml] erro lendo ${file}: ${err.message}`);
    }
  }

  if (!opts.force) { _cached = out; _cachedHome = home; }
  return out;
}

/**
 * Limpa o cache de providers user-local (úsado por testes).
 */
export function clearProviderCache() {
  _cached = null;
  _cachedHome = null;
}
