/**
 * conditions/session-identity.mjs — Identidade da sessão (persona, registry).
 *
 * Resolve a persona da sessão atual via registry de personas
 * (.prismanage/sessions.json), sem rede. Fail-open: qualquer erro → null.
 *
 * Também expõe: validação de session_id (regex anti-injeção) e helpers para
 * o session-guard (register, terminal-title).
 */

import fs from 'node:fs';
import nodePath from 'node:path';
import { spawnSync } from 'node:child_process';
import { mainWorktreePath } from './git-state.mjs';

/**
 * Regex de validação de session_id. Claude Code envia UUID; validar evita
 * injeção no shell:true quando o id é interpolado em comandos.
 */
export const SESSION_ID_RE = /^[A-Za-z0-9_.-]{8,128}$/;

/** Mesma regra de chave de phase-registry.getCurrentSessionId (DRY conceitual). */
export function normalizeCwdKey(cwd) {
  return String(cwd || '').replace(/\\/g, '/').toLowerCase();
}

/**
 * Resolve a persona da sessão pelo registry consolidado
 * (<mainWorktree>/.prismanage/registry/agents.json). Fail-open → null.
 * @param {string} cwd
 * @returns {{ role: string, personaName: string|null, provider: string|null, personaObj: object|null }|null}
 */
export function resolvePersonaFromRegistry(cwd) {
  const main = mainWorktreePath();
  if (!main || !cwd) return null;
  try {
    const file = nodePath.join(main, '.prismanage', 'registry', 'agents.json');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const entry = data.agents?.[normalizeCwdKey(cwd)];
    if (!entry || !entry.persona) return null;
    return {
      role: entry.persona,
      personaName: entry.personaName ?? null,
      provider: entry.provider ?? null,
      personaObj: data.personas?.[entry.persona] ?? null,
    };
  } catch {
    return null;
  }
}

/**
 * Resolve a persona (role) da sessão atual. Read-first: registry consolidado
 * (quando cwd informado); fallback legado via `agent sync session list`.
 * @param {string} sessionId
 * @param {string|null} [cwd]
 * @returns {string|null} — role (ex.: 'orquestrador'), ou null se desconhecida
 */
export function resolveSessionPersona(sessionId, cwd = null) {
  if (!sessionId || !SESSION_ID_RE.test(sessionId)) return null;
  if (cwd) {
    const reg = resolvePersonaFromRegistry(cwd);
    if (reg) return reg.role;
  }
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
