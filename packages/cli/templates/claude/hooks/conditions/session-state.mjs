/**
 * conditions/session-state.mjs — Estado da sessão via `prismanage agent check session`.
 *
 * Wrapper em volta do CLI prismanage. Fail-open: CLI ausente, timeout, JSON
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
 * Invoca `prismanage agent check session --json [flags]`.
 * @param {boolean} fast — se true, passa --fast (sem rede)
 * @returns {object|null}
 */
function checkSession(fast) {
  const sub = 'agent check session --json' + (fast ? ' --fast' : '');
  const r = spawnSync('prismanage ' + sub, { shell: true, encoding: 'utf8', timeout: 15000 });
  try {
    return JSON.parse(r.stdout).results[0];
  } catch {
    return null;
  }
}

// Cache module-level de checkSessionFast (TTL 5s). Evita 2× spawnSync quando
// dirty-tree e protected-branch disparam no mesmo PreToolUse.
let _fastCache = null;
let _fastCacheTime = 0;
const FAST_CACHE_TTL = 5000;

/** Versão fast (sem rede) — para PreToolUse. Cache com TTL de 5s. */
export function checkSessionFast() {
  if (_fastCache && (Date.now() - _fastCacheTime < FAST_CACHE_TTL)) {
    return _fastCache;
  }
  _fastCache = checkSession(true);
  _fastCacheTime = Date.now();
  return _fastCache;
}

/** Versão full (com fetch) — para SessionStart. */
export function checkSessionFull() {
  return checkSession(false);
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
 * Fix hint retornado pelo prismanage (sugestão de correção).
 * @param {object|null} session
 * @returns {string}
 */
export function getFixHint(session) {
  return session?.fix_hint || '';
}
