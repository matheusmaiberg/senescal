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

const __dirname = nodePath.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = nodePath.resolve(__dirname, '../../../../..');
const REGISTRY_DIR = nodePath.join(REPO_ROOT, '.prismanage', 'registry');

/**
 * Lê sessions.json do registry (lazy, com cache).
 * @returns {Object} sessions data
 */
let cachedSessions = null;
function readSessionsCached() {
  if (cachedSessions) return cachedSessions;

  const path = nodePath.join(REGISTRY_DIR, 'sessions.json');
  if (!existsSync(path)) {
    cachedSessions = { version: 1, sessions: {} };
    return cachedSessions;
  }

  try {
    cachedSessions = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    cachedSessions = { version: 1, sessions: {} };
  }
  return cachedSessions;
}

/**
 * Resolve o sessionId atual (path do working dir).
 * @returns {string}
 */
function getCurrentSessionId() {
  return process.cwd().replace(/\\/g, '/').toLowerCase();
}

/**
 * Retorna a fase atual da sessão (ou null se não houver sessão ativa).
 * @returns {string|null}
 */
export function getCurrentPhase() {
  const data = readSessionsCached();
  const sessionId = getCurrentSessionId();
  const session = data.sessions[sessionId];
  return session ? session.phase : null;
}

/**
 * Retorna o tipo da sessão atual (issue, docs, chore).
 * @returns {string|null}
 */
export function getCurrentSessionType() {
  const data = readSessionsCached();
  const sessionId = getCurrentSessionId();
  const session = data.sessions[sessionId];
  return session ? session.type : null;
}

/**
 * Mapeia fase para próximo comando sugerido.
 * @param {string} phase
 * @returns {string}
 */
export function suggestNextCommand(phase) {
  const suggestions = {
    discover: 'prismanage github check context',
    context: 'prismanage github check queue',
    create: 'prismanage github make issue --title "..." --body-file ...',
    validate: 'prismanage github check playbook <N>',
    start: 'prismanage github sync start <N>',
    implement: 'implementador codifica (subagente)',
    gates: 'tsc --noEmit && pnpm test && prisma validate',
    commit: 'git add <arquivos> && git commit -m "..."',
    push: 'prismanage github sync push',
    pr: 'prismanage github sync pr "<substring>"',
    review: 'pr-reviewer revisa diff',
    done: 'prismanage github sync done "<substring>"',
  };
  return suggestions[phase] || 'N/A';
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

/**
 * Limpa o cache (útil para testes).
 */
export function clearCache() {
  cachedSessions = null;
}
