/**
 * conditions/session-identity.mjs — Identidade da sessão (persona, registry).
 *
 * Resolve a persona da sessão atual via registry de personas
 * (.prismanage/sessions.json), sem rede. Fail-open: qualquer erro → null.
 *
 * Também expõe: validação de session_id (regex anti-injeção) e helpers para
 * o session-guard (register, terminal-title).
 */

import { spawnSync } from 'node:child_process';

/**
 * Regex de validação de session_id. Claude Code envia UUID; validar evita
 * injeção no shell:true quando o id é interpolado em comandos.
 */
export const SESSION_ID_RE = /^[A-Za-z0-9_.-]{8,128}$/;

/**
 * Resolve a persona (role) da sessão atual via registry local.
 * @param {string} sessionId
 * @returns {string|null} — role (ex.: 'orquestrador'), ou null se desconhecida
 */
export function resolveSessionPersona(sessionId) {
  if (!sessionId || !SESSION_ID_RE.test(sessionId)) return null;
  const r = spawnSync('prismanage agent sync session list --json', {
    shell: true, encoding: 'utf8', timeout: 8000,
  });
  try {
    const sessions = JSON.parse(r.stdout).results?.[0]?.sessions ?? [];
    const found = sessions.find((s) => s.id === sessionId);
    return found?.persona ?? null;
  } catch {
    return null;
  }
}

/**
 * Registra a sessão no registry de personas (round-robin).
 * @param {string} sessionId
 * @param {string} [cwd]
 * @returns {object|null} — payload { persona, provider, session, reused } ou null
 */
export function registerIdentity(sessionId, cwd) {
  if (!sessionId || !SESSION_ID_RE.test(sessionId)) return null;
  let cmd = 'prismanage agent sync session register ' + sessionId + ' --json';
  if (cwd && !cwd.includes('"')) cmd += ' --worktree "' + cwd + '"';
  const r = spawnSync(cmd, { shell: true, encoding: 'utf8', timeout: 15000 });
  try {
    return JSON.parse(r.stdout).results[0];
  } catch {
    return null;
  }
}

/**
 * Remove a sessão do registry (SessionEnd).
 * @param {string} sessionId
 * @returns {boolean} — true se o spawn OK
 */
export function removeSession(sessionId) {
  if (!sessionId || !SESSION_ID_RE.test(sessionId)) return false;
  const r = spawnSync('prismanage agent sync session remove ' + sessionId + ' --json', {
    shell: true, encoding: 'utf8', timeout: 10000,
  });
  return r.status === 0;
}

/**
 * O CLI prismanage está disponível no PATH?
 * @returns {boolean}
 */
export function isPrismanageAvailable() {
  const r = spawnSync('prismanage --version', { shell: true, encoding: 'utf8', timeout: 5000 });
  if (r.error) return false;
  if (r.status !== 0 && !r.stdout) return false;
  return true;
}
