/**
 * lib/manage-config.mjs — Carrega a config do projeto (FONTE UNICA de verdade).
 *
 * Layout canônico (ordem de resolução por processo):
 *   1. <root>/.prismanage/config.json  (VERSIONADO — base do time)
 *      + <root>/.prismanage/config.local.json (GITIGNORADO — overrides por máquina)
 *      Merge profundo determinístico: objetos mesclam recursivamente;
 *      arrays e escalares do local SUBSTITUEM os da base.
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

// Nomes de arquivo canônico, local e legado.
const CANONICAL_FILENAME = nodePath.join('.prismanage', 'config.json');
const LOCAL_FILENAME     = nodePath.join('.prismanage', 'config.local.json');
const LEGACY_FILENAME    = 'manage.config.json';

// Warn de compat legada emitido no MÁXIMO 1x por processo.
let _legacyWarnEmitted = false;
// Warn "local sem base" emitido no MÁXIMO 1x por processo.
let _localWithoutBaseWarnEmitted = false;

/**
 * Merge profundo determinístico: objetos mesclam recursivamente;
 * arrays e escalares do `override` SUBSTITUEM os do `base` (nunca concatenam).
 * Campos presentes apenas na base são preservados.
 *
 * @param {Record<string, any>} base
 * @param {Record<string, any>} override
 * @returns {Record<string, any>}
 */
function deepMerge(base, override) {
  const result = { ...base };
  for (const [key, val] of Object.entries(override)) {
    const baseVal = base[key];
    if (
      val !== null &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      baseVal !== null &&
      typeof baseVal === 'object' &&
      !Array.isArray(baseVal)
    ) {
      // Ambos são objetos planos → mesclagem recursiva
      result[key] = deepMerge(baseVal, val);
    } else {
      // Array, escalar ou null → substituição total
      result[key] = val;
    }
  }
  return result;
}

/**
 * Resolve o caminho da config LAZY a cada chamada.
 * Retorna { path, localPath, legacy } onde:
 *   - path      = arquivo base (canônico ou legado)
 *   - localPath = .prismanage/config.local.json (pode não existir)
 *   - legacy    = true indica o arquivo legado
 *
 * @returns {{ path: string, localPath: string, legacy: boolean }}
 */
function resolveConfigPath() {
  const root = resolveProjectRoot();
  const canonical = nodePath.join(root, CANONICAL_FILENAME);
  const localPath = nodePath.join(root, LOCAL_FILENAME);
  if (fsSync.existsSync(canonical)) {
    return { path: canonical, localPath, legacy: false };
  }
  const legacy = nodePath.join(root, LEGACY_FILENAME);
  if (fsSync.existsSync(legacy)) {
    return { path: legacy, localPath, legacy: true };
  }
  // Ausente: aponta para o canônico (para que _root seja consistente)
  return { path: canonical, localPath, legacy: false };
}

let _cache      = null;
let _cacheMtime = null;
let _cachePath  = null;
// mtime do arquivo local — parte da chave de cache para invalidar quando o local muda.
let _cacheLocalMtime = null;

/**
 * Le (e cacheia) a config do projeto.
 *
 * Fail-soft: se o arquivo nao existir, retorna {} (objeto vazio) em vez de
 * lancar. Cacheia tambem o caso 'ausente'. O cache e invalidado por mtime E
 * por mudanca do caminho resolvido (chdir em testes muda o root → muda o path).
 *
 * Se .prismanage/config.local.json existir, aplica deepMerge(base, local):
 *   - objetos mesclam recursivamente
 *   - arrays e escalares do local SUBSTITUEM os da base
 * Local sem base: funciona (base = {}) com warn "config.local sem config base".
 *
 * @returns {Record<string, any>}
 * @throws {Error} apenas se o arquivo existir mas for JSON invalido / ilegivel.
 */
export function loadManageConfig() {
  const { path: CONFIG_PATH, localPath: LOCAL_PATH, legacy } = resolveConfigPath();

  const stat      = fsSync.statSync(CONFIG_PATH,  { throwIfNoEntry: false });
  const localStat = fsSync.statSync(LOCAL_PATH,   { throwIfNoEntry: false });

  // Verificar cache: válido se path, mtime base E mtime local coincidem.
  const curLocalMtime = localStat ? localStat.mtimeMs : null;
  if (
    _cache !== null &&
    _cachePath === CONFIG_PATH &&
    _cacheMtime === (stat ? stat.mtimeMs : null) &&
    _cacheLocalMtime === curLocalMtime
  ) {
    return _cache;
  }

  // ── Carregar base ──────────────────────────────────────────────────────────

  let base = null; // null = arquivo ausente
  if (stat) {
    let raw;
    try {
      raw = fsSync.readFileSync(CONFIG_PATH, 'utf8');
    } catch (err) {
      throw new Error(`Nao foi possivel ler ${CONFIG_PATH}: ${err.message}`);
    }
    try {
      base = JSON.parse(raw);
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
  }

  // ── Carregar local (config.local.json) ────────────────────────────────────

  let local = null; // null = arquivo ausente
  if (localStat) {
    let rawLocal;
    try {
      rawLocal = fsSync.readFileSync(LOCAL_PATH, 'utf8');
    } catch (err) {
      throw new Error(`Nao foi possivel ler ${LOCAL_PATH}: ${err.message}`);
    }
    try {
      local = JSON.parse(rawLocal);
    } catch (err) {
      throw new Error(`JSON invalido em ${LOCAL_PATH}: ${err.message}`);
    }
    // Warn se local existe mas base não.
    if (base === null && !_localWithoutBaseWarnEmitted) {
      _localWithoutBaseWarnEmitted = true;
      console.warn(
        `\x1b[33m[prismanage] config.local.json encontrada sem config base — ` +
        `crie .prismanage/config.json para versionar as configuracoes do time\x1b[0m`
      );
    }
  }

  // ── Montar resultado ───────────────────────────────────────────────────────

  // Se nenhum arquivo existe: retorna defaults mínimos ({_root}).
  if (base === null && local === null) {
    // Ausente: aponta _root para o dir que seria pai de .prismanage/
    const root = nodePath.dirname(nodePath.dirname(CONFIG_PATH));
    _cache = { _root: root };
    _cacheMtime = null;
    _cachePath = CONFIG_PATH;
    _cacheLocalMtime = null;
    return _cache;
  }

  // Base efetiva: se só local existe, base = {}.
  const effectiveBase = base ?? {};

  // Fonte-única do root: derivado do arquivo BASE (não do local).
  // Para o canônico: .prismanage/config.json → dirname(dirname(path)) = root.
  // Para o legado: manage.config.json → dirname(path) = root.
  const root = legacy
    ? nodePath.dirname(CONFIG_PATH)
    : nodePath.dirname(nodePath.dirname(CONFIG_PATH));

  // Merge: local (se existir) sobrepõe base via deepMerge.
  let merged = local !== null ? deepMerge(effectiveBase, local) : { ...effectiveBase };

  // _root sempre derivado da base (não pode vir do local).
  merged._root = root;

  _cache = merged;
  _cacheMtime = stat ? stat.mtimeMs : null;
  _cachePath = CONFIG_PATH;
  _cacheLocalMtime = curLocalMtime;
  return _cache;
}

/**
 * Invalida o cache em memoria. Util quando o arquivo e editado em runtime.
 * Tambem reseta os flags de warn para que testes possam verificar o warn.
 */
export function invalidateManageConfig() {
  _cache = null;
  _cacheMtime = null;
  _cachePath = null;
  _cacheLocalMtime = null;
  _legacyWarnEmitted = false;
  _localWithoutBaseWarnEmitted = false;
}

/**
 * Aplica um patch na config e grava (merge raso por bloco de topo).
 * Usado pelo dominio `setup` para persistir valores descobertos (ex.: IDs do
 * GitHub Project). Invalida o cache. Sempre le do disco antes de mesclar.
 * Grava SEMPRE no arquivo BASE (canonical ou legado) — nunca no config.local.json.
 *
 * @param {Record<string, any>} patch — ex.: { githubProject: { projectId: '...' } }
 * @returns {Record<string, any>} config resultante (ja gravado)
 */
export function updateManageConfig(patch) {
  // Sempre grava na base (path), nunca no localPath.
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
  // Invalida em vez de popular: popular aqui deixava o cache BASE-only com
  // _cacheLocalMtime stale — os overrides de config.local.json sumiam
  // silenciosamente no mesmo processo (re-review #10 c2). O próximo load
  // refaz o merge base+local do zero.
  invalidateManageConfig();
  return next;
}
