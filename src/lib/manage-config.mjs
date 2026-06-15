/**
 * lib/manage-config.mjs — Carrega o manage.config.json (FONTE ÚNICA de verdade).
 *
 * Todo módulo que precise de owner/repo/site/projeto deve ler daqui (ou de
 * ctx.config, que o engine popula com o mesmo arquivo). Não hardcode esses
 * valores em outro lugar — foi o que causou o drift fimdatrilha vs vemprailhadomel.
 *
 * Hooks em .cjs não conseguem importar ESM: leem o JSON direto via
 * require('../manage.config.json').
 */

import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import fsSync from 'node:fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = nodePath.dirname(__filename);

// src/lib/ → src/ → scripts/
const SCRIPTS_DIR = nodePath.resolve(__dirname, '..', '..');
const CONFIG_PATH = nodePath.join(SCRIPTS_DIR, 'manage.config.json');

let _cache = null;

/**
 * Lê (e cacheia) o manage.config.json. Retorna {} se ausente/inválido.
 * @returns {Record<string, any>}
 */
export function loadManageConfig() {
  if (_cache !== null) return _cache;
  try {
    _cache = JSON.parse(fsSync.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    _cache = {};
  }
  return _cache;
}
