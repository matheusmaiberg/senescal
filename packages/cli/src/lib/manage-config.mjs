/**
 * lib/manage-config.mjs — Carrega o manage.config.json (FONTE UNICA de verdade).
 *
 * Todo modulo que precise de owner/repo/site/projeto deve ler daqui (ou de
 * ctx.config, que o engine popula com o mesmo arquivo). Nao hardcode esses
 * valores em outro lugar — foi o que causou o drift fimdatrilha vs vemprailhadomel.
 *
 * Hooks em .cjs nao conseguem importar ESM: leem o JSON direto via
 * require('../manage.config.json').
 */

import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import fsSync from 'node:fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = nodePath.dirname(__filename);

// src/lib/ -> src/ -> scripts/
const SCRIPTS_DIR = nodePath.resolve(__dirname, '..', '..');
const CONFIG_PATH = nodePath.join(SCRIPTS_DIR, 'manage.config.json');

let _cache = null;
let _cacheMtime = null;

/**
 * Le (e cacheia) o manage.config.json.
 * @returns {Record<string, any>}
 * @throws {Error} se o arquivo for invalido ou ausente.
 */
export function loadManageConfig() {
  const stat = fsSync.statSync(CONFIG_PATH, { throwIfNoEntry: false });
  if (!stat) {
    throw new Error(`Arquivo de configuracao nao encontrado: ${CONFIG_PATH}`);
  }
  if (_cache !== null && _cacheMtime === stat.mtimeMs) {
    return _cache;
  }

  let raw;
  try {
    raw = fsSync.readFileSync(CONFIG_PATH, 'utf8');
  } catch (err) {
    throw new Error(`Nao foi possivel ler ${CONFIG_PATH}: ${err.message}`);
  }

  try {
    _cache = JSON.parse(raw);
  } catch (err) {
    throw new Error(`JSON invalido em ${CONFIG_PATH}: ${err.message}`);
  }
  _cacheMtime = stat.mtimeMs;
  return _cache;
}

/**
 * Invalida o cache em memoria. Util quando o arquivo e editado em runtime.
 */
export function invalidateManageConfig() {
  _cache = null;
  _cacheMtime = null;
}

/**
 * Aplica um patch no manage.config.json e grava (merge raso por bloco de topo).
 * Usado pelo dominio `setup` para persistir valores descobertos (ex.: IDs do
 * GitHub Project). Invalida o cache. Sempre le do disco antes de mesclar.
 *
 * @param {Record<string, any>} patch — ex.: { githubProject: { projectId: '...' } }
 * @returns {Record<string, any>} config resultante (ja gravado)
 */
export function updateManageConfig(patch) {
  let current = {};
  try {
    current = JSON.parse(fsSync.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    current = {};
  }

  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    const isPlainObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
    next[key] = isPlainObj(value) && isPlainObj(current[key])
      ? { ...current[key], ...value }
      : value;
  }

  const tmpPath = `${CONFIG_PATH}.tmp`;
  fsSync.writeFileSync(tmpPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
  fsSync.renameSync(tmpPath, CONFIG_PATH);
  _cache = next;
  _cacheMtime = fsSync.statSync(CONFIG_PATH).mtimeMs;
  return next;
}
