/**
 * lib/manage-config.mjs — Carrega a config do projeto (FONTE UNICA de verdade).
 *
 * Layout canônico (ordem de resolução por processo):
 *   1. <root>/.prismanage/config.json  (NOVO — versionado)
 *   2. <root>/manage.config.json       (LEGADO — funciona, emite warn 1x/processo)
 *   3. ausente → retorna {} (fail-soft; consumidores fail-loud por campo)
 *
 * Todo modulo que precise de owner/repo/site/projeto deve ler daqui (ou de
 * ctx.config, que o engine popula com o mesmo objeto). Nao hardcode esses
 * valores em outro lugar.
 *
 * [FIX#2] O caminho do config NAO e mais fixo em SCRIPTS_DIR/manage.config.json.
 * Ele e resolvido via resolveProjectRoot() (mesmo resolver que o resto do
 * nucleo), avaliado LAZY dentro das funcoes — assim respeita o PRISMANAGE_ROOT
 * setado pelo bin e o chdir dos testes.
 *
 * Loader TOLERANTE: se o arquivo nao existir, retorna {} em vez de lancar. Os
 * consumidores fail-loud (github/lib/config.mjs) ja lancam mensagem clara
 * quando o campo especifico falta; o loader nao deve ser o ponto de throw.
 *
 * Hooks em .cjs nao conseguem importar ESM: leem o JSON direto.
 */

import nodePath from 'node:path';
import fsSync from 'node:fs';
import { resolveProjectRoot } from '../_engine/root.mjs';

// Nomes de arquivo canônico e legado.
const CANONICAL_FILENAME = nodePath.join('.prismanage', 'config.json');
const LEGACY_FILENAME    = 'manage.config.json';

// Warn de compat legada emitido no MÁXIMO 1x por processo.
let _legacyWarnEmitted = false;

/**
 * Resolve o caminho da config LAZY a cada chamada.
 * Retorna { path, legacy } onde legacy=true indica o arquivo legado.
 *
 * @returns {{ path: string, legacy: boolean }}
 */
function resolveConfigPath() {
  const root = resolveProjectRoot();
  const canonical = nodePath.join(root, CANONICAL_FILENAME);
  if (fsSync.existsSync(canonical)) {
    return { path: canonical, legacy: false };
  }
  const legacy = nodePath.join(root, LEGACY_FILENAME);
  if (fsSync.existsSync(legacy)) {
    return { path: legacy, legacy: true };
  }
  // Ausente: aponta para o canônico (para que _root seja consistente)
  return { path: canonical, legacy: false };
}

let _cache     = null;
let _cacheMtime = null;
let _cachePath  = null;

/**
 * Le (e cacheia) a config do projeto.
 *
 * Fail-soft: se o arquivo nao existir, retorna {} (objeto vazio) em vez de
 * lancar. Cacheia tambem o caso 'ausente'. O cache e invalidado por mtime E
 * por mudanca do caminho resolvido (chdir em testes muda o root → muda o path).
 *
 * @returns {Record<string, any>}
 * @throws {Error} apenas se o arquivo existir mas for JSON invalido / ilegivel.
 */
export function loadManageConfig() {
  const { path: CONFIG_PATH, legacy } = resolveConfigPath();

  const stat = fsSync.statSync(CONFIG_PATH, { throwIfNoEntry: false });

  // Arquivo ausente: retorna defaults minimos ({}) e cacheia o caso.
  if (!stat) {
    if (_cache !== null && _cachePath === CONFIG_PATH && _cacheMtime === null) {
      return _cache;
    }
    // O root é o dir PAI de .prismanage/ (ou raiz direta para legado)
    const root = legacy
      ? nodePath.dirname(CONFIG_PATH)
      : nodePath.dirname(nodePath.dirname(CONFIG_PATH));
    _cache = { _root: root };
    _cacheMtime = null;
    _cachePath = CONFIG_PATH;
    return _cache;
  }

  if (_cache !== null && _cachePath === CONFIG_PATH && _cacheMtime === stat.mtimeMs) {
    return _cache;
  }

  let raw;
  try {
    raw = fsSync.readFileSync(CONFIG_PATH, 'utf8');
  } catch (err) {
    throw new Error(`Nao foi possivel ler ${CONFIG_PATH}: ${err.message}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`JSON invalido em ${CONFIG_PATH}: ${err.message}`);
  }

  // Emite warn de compat legada UMA vez por processo.
  if (legacy && !_legacyWarnEmitted) {
    _legacyWarnEmitted = true;
    console.warn(
      `\x1b[33m[prismanage] config legada detectada em manage.config.json — ` +
      `rode: prismanage setup run migrate-config\x1b[0m`
    );
  }

  // Fonte-única do root: o root é o dir que contém o .prismanage/ (ou legado).
  // Para o canônico: .prismanage/config.json → dirname(dirname(path)) = root.
  // Para o legado: manage.config.json → dirname(path) = root.
  parsed._root = legacy
    ? nodePath.dirname(CONFIG_PATH)
    : nodePath.dirname(nodePath.dirname(CONFIG_PATH));

  _cache = parsed;
  _cacheMtime = stat.mtimeMs;
  _cachePath = CONFIG_PATH;
  return _cache;
}

/**
 * Invalida o cache em memoria. Util quando o arquivo e editado em runtime.
 * Tambem reseta o flag de warn legado para que testes possam verificar o warn.
 */
export function invalidateManageConfig() {
  _cache = null;
  _cacheMtime = null;
  _cachePath = null;
  _legacyWarnEmitted = false;
}

/**
 * Aplica um patch na config e grava (merge raso por bloco de topo).
 * Usado pelo dominio `setup` para persistir valores descobertos (ex.: IDs do
 * GitHub Project). Invalida o cache. Sempre le do disco antes de mesclar.
 * Grava no mesmo arquivo que foi carregado (canonical ou legado).
 *
 * @param {Record<string, any>} patch — ex.: { githubProject: { projectId: '...' } }
 * @returns {Record<string, any>} config resultante (ja gravado)
 */
export function updateManageConfig(patch) {
  const { path: CONFIG_PATH } = resolveConfigPath();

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
  _cachePath = CONFIG_PATH;
  return next;
}
