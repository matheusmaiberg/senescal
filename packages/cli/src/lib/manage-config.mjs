/**
 * lib/manage-config.mjs — Carrega o manage.config.json (FONTE UNICA de verdade).
 *
 * Todo modulo que precise de owner/repo/site/projeto deve ler daqui (ou de
 * ctx.config, que o engine popula com o mesmo arquivo). Nao hardcode esses
 * valores em outro lugar — foi o que causou o drift de valores entre projetos consumidores.
 *
 * [FIX#2] O caminho do config NAO e mais fixo em SCRIPTS_DIR/manage.config.json.
 * Ele e resolvido via resolveProjectRoot() (mesmo resolver que o resto do
 * nucleo), avaliado LAZY dentro das funcoes — assim respeita o PRISMANAGE_ROOT
 * setado pelo bin e o chdir dos testes. No monorepo, o walk-up a partir de
 * packages/cli acha packages/cli/manage.config.json (fixture de dev), que e o
 * que os testes (issues.test/prismanage.test) leem.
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

/**
 * Caminho do manage.config.json, resolvido LAZY a cada chamada a partir do
 * root do projeto. Nao cachear o caminho no top-level: o bin seta
 * PRISMANAGE_ROOT e os testes fazem chdir depois deste modulo ser importado.
 * @returns {string}
 */
function configPath() {
  return nodePath.join(resolveProjectRoot(), 'manage.config.json');
}

let _cache = null;
let _cacheMtime = null;
let _cachePath = null;

/**
 * Le (e cacheia) o manage.config.json.
 *
 * Fail-soft: se o arquivo nao existir, retorna {} (objeto vazio) em vez de
 * lancar. Cacheia tambem o caso 'ausente'. O cache e invalidado por mtime E
 * por mudanca do caminho resolvido (chdir em testes muda o root → muda o path).
 *
 * @returns {Record<string, any>}
 * @throws {Error} apenas se o arquivo existir mas for JSON invalido / ilegivel.
 */
export function loadManageConfig() {
  const CONFIG_PATH = configPath();
  const stat = fsSync.statSync(CONFIG_PATH, { throwIfNoEntry: false });

  // Arquivo ausente: retorna defaults minimos ({}) e cacheia o caso.
  if (!stat) {
    if (_cache !== null && _cachePath === CONFIG_PATH && _cacheMtime === null) {
      return _cache;
    }
    _cache = { _root: nodePath.dirname(CONFIG_PATH) };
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
  // Fonte-única do root: quem lê o config (milestones, orchestrator) usa cfg._root
  // em vez de re-derivar via process.cwd(). O root é o dir que contém o config.
  parsed._root = nodePath.dirname(CONFIG_PATH);
  _cache = parsed;
  _cacheMtime = stat.mtimeMs;
  _cachePath = CONFIG_PATH;
  return _cache;
}

/**
 * Invalida o cache em memoria. Util quando o arquivo e editado em runtime.
 */
export function invalidateManageConfig() {
  _cache = null;
  _cacheMtime = null;
  _cachePath = null;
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
  const CONFIG_PATH = configPath();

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
