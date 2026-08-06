/**
 * agent/lib/registry-helper.mjs — Helper para hooks lerem o registry.
 *
 * Fornecer leitura lazy do registry para hooks contextuais.
 * Hooks não devem importar diretamente phase-registry.mjs (acoplamento).
 * Este helper é a interface pública para hooks.
 *
 * Uso em hooks:
 *   import { getCurrentPhase, suggestNextCommand } from '../../src/agent/lib/registry-helper.mjs';
 *   const phase = getCurrentPhase();
 *   if (phase) console.log(`Fase atual: ${phase}. Próximo: ${suggestNextCommand(phase)}`);
 */

import { readFileSync, existsSync } from 'node:fs';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCurrentSessionId, suggestNextCommand } from './phase-registry.mjs';

const __dirname = nodePath.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = nodePath.resolve(__dirname, '../../../../..');
const REGISTRY_DIR = nodePath.join(REPO_ROOT, '.prismanage', 'registry');

// Re-exporta para conveniência dos hooks
export { suggestNextCommand };

/**
 * Lê sessions.json do registry (sem cache — cada hook invocation é processo separado).
 * @returns {Object} sessions data
 */
function readSessions() {
  const path = nodePath.join(REGISTRY_DIR, 'sessions.json');
  if (!existsSync(path)) {
    return { version: 1, sessions: {} };
  }

  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return { version: 1, sessions: {} };
  }
}

/**
 * Retorna a fase atual da sessão (ou null se não houver sessão ativa).
 * @returns {string|null}
 */
export function getCurrentPhase() {
  const data = readSessions();
  const sessionId = getCurrentSessionId();
  const session = data.sessions[sessionId];
  return session ? session.phase : null;
}

/**
 * Retorna o tipo da sessão atual (issue, docs, chore).
 * @returns {string|null}
 */
export function getCurrentSessionType() {
  const data = readSessions();
  const sessionId = getCurrentSessionId();
  const session = data.sessions[sessionId];
  return session ? session.type : null;
}

/**
 * Retorna mensagem contextual para hooks baseada na fase atual.
 * @returns {string|null} mensagem ou null se não houver sessão
 */
export function getContextualMessage() {
  const phase = getCurrentPhase();
  if (!phase) return null;

  const next = suggestNextCommand(phase);
  return `Você está na fase "${phase}". Próximo comando sugerido: ${next}`;
}
