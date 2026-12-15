/**
 * conditions/session-state.mjs — Estado da sessão via `senescal agent check session`.
 *
 * Wrapper em volta do CLI senescal. Fail-open: CLI ausente, timeout, JSON
 * inválido → retorna null (caller decide se permite ou não).
 *
 * Duas variantes:
 *   - checkSessionFast() — sem rede (--fast), para PreToolUse (hot path)
 *   - checkSessionFull() — com fetch, para SessionStart (once per session)
 *
 * Resultado canônico (quando OK):
 *   { ok: boolean, signals: { dirty, isMain, onProtected, behind, detached, branch }, message, fix_hint }
 */

import { spawnSync } from 'node:child_process';

/**
 * Invoca `senescal agent check session --json [flags]`.
 * @param {boolean} fast — se true, passa --fast (sem rede)
 * @param {string} [cwd] — diretório da operação a avaliar (worktree isolada,
 *   não o cwd do processo do hook). Só repassado ao spawn quando string
 *   não-vazia; cwd inválido/inexistente → spawn sem stdout válido →
 *   JSON.parse falha → null (fail-open, nada lança).
 * @returns {object|null}
 */
function checkSession(fast, cwd) {
  const sub = 'agent check session --json' + (fast ? ' --fast' : '');
  const opts = { shell: true, encoding: 'utf8', timeout: 15000 };
  if (typeof cwd === 'string' && cwd !== '') opts.cwd = cwd;
  const r = spawnSync('senescal ' + sub, opts);
  try {
    return JSON.parse(r.stdout).results[0];
  } catch {
    return null;
  }
}

// Cache module-level de checkSessionFast (TTL 5s, chaveado por cwd). Evita
// 2× spawnSync quando dirty-tree e protected-branch disparam no mesmo
// PreToolUse sobre o mesmo cwd, sem servir o resultado de um cwd p/ outro
// (a árvore avaliada é a do cwd repassado, não a do processo do hook).
const _fastCache = new Map();
const FAST_CACHE_TTL = 5000;

/** Versão fast (sem rede) — para PreToolUse. Cache com TTL de 5s por cwd. */
export function checkSessionFast(cwd) {
  const key = typeof cwd === 'string' && cwd !== '' ? cwd : '';
  const cached = _fastCache.get(key);
  if (cached && (Date.now() - cached.time < FAST_CACHE_TTL)) {
    return cached.result;
  }
  const result = checkSession(true, cwd);
  _fastCache.set(key, { result, time: Date.now() });
  return result;
}

/** Versão full (com fetch) — para SessionStart. */
export function checkSessionFull(cwd) {
  return checkSession(false, cwd);
}

/**
 * A sessão é o working dir principal? (não é worktree isolada)
 * @param {object|null} session — output de checkSession
 * @returns {boolean}
 */
export function isMainWorktree(session) {
  return session?.signals?.isMain === true;
}

/**
 * A árvore do working dir principal está suja?
 * @param {object|null} session
 * @returns {boolean}
 */
export function isDirty(session) {
  return session?.signals?.dirty === true;
}

/**
 * A sessão está numa branch protegida?
 * @param {object|null} session
 * @returns {boolean}
 */
export function isOnProtected(session) {
  return session?.signals?.onProtected === true;
}

/**
 * A sessão está atrás da integração (behind > 0)?
 * @param {object|null} session
 * @returns {boolean}
 */
export function isBehind(session) {
  return (session?.signals?.behind ?? 0) > 0;
}

/**
 * A sessão NÃO está detached no topo da branch?
 * @param {object|null} session
 * @returns {boolean}
 */
export function isNotDetached(session) {
  return session?.signals?.detached === false;
}

/**
 * Nome da branch atual da sessão.
 * @param {object|null} session
 * @returns {string}
 */
export function getBranch(session) {
  return session?.signals?.branch || '';
}

/**
 * Fix hint retornado pelo senescal (sugestão de correção).
 * @param {object|null} session
 * @returns {string}
 */
export function getFixHint(session) {
  return session?.fix_hint || '';
}
