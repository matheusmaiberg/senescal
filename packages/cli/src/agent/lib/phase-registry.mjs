/**
 * agent/lib/phase-registry.mjs — Leitura/escrita do registry consolidado.
 *
 * Módulos novos (registry-*.mjs) substituem antigos (session-registry.mjs,
 * state.mjs, agents-registry.mjs). Esta é a camada de persistência (adapters)
 * para o registry em .prismanage/registry/.
 *
 * Princípios:
 * - ISP: cada função é responsável por UM domínio (sessions, worktrees, agents, milestones)
 * - Write atômico por arquivo (tmp+rename)
 * - Design sem atomicidade cross-file (cada arquivo self-contained)
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from 'node:fs';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = nodePath.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = nodePath.resolve(__dirname, '../../../../..');
const REGISTRY_DIR = nodePath.join(REPO_ROOT, '.prismanage', 'registry');

/**
 * @typedef {Object} Session
 * @property {string} id
 * @property {'issue'|'docs'|'chore'} type
 * @property {'discover'|'context'|'create'|'validate'|'start'|'implement'|'gates'|'commit'|'push'|'pr'|'review'|'done'} phase
 * @property {string} [worktreeId]
 * @property {string} [agentId]
 * @property {number} [milestoneId]
 * @property {number} [issueId]
 * @property {string} startedAt
 * @property {string} updatedAt
 * @property {Object} [metadata]
 */

/**
 * @typedef {Object} SessionsData
 * @property {number} version
 * @property {Object.<string, Session>} sessions
 */

/**
 * Lê sessions.json do registry.
 * @returns {SessionsData}
 */
export function readSessions() {
  const path = nodePath.join(REGISTRY_DIR, 'sessions.json');
  if (!existsSync(path)) {
    return { version: 1, sessions: {} };
  }
  const raw = readFileSync(path, 'utf8');
  return JSON.parse(raw);
}

/**
 * Escreve sessions.json no registry (write atômico: tmp+rename).
 * @param {SessionsData} data
 */
export function writeSessions(data) {
  mkdirSync(REGISTRY_DIR, { recursive: true });
  const path = nodePath.join(REGISTRY_DIR, 'sessions.json');
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  renameSync(tmp, path);
}

/**
 * Atualiza a fase de uma sessão no registry.
 * @param {string} sessionId
 * @param {'discover'|'context'|'create'|'validate'|'start'|'implement'|'gates'|'commit'|'push'|'pr'|'review'|'done'} phase
 * @param {Object} [metadata]
 */
export function setSessionPhase(sessionId, phase, metadata = {}) {
  const data = readSessions();
  const now = new Date().toISOString();

  if (!data.sessions[sessionId]) {
    data.sessions[sessionId] = {
      id: sessionId,
      type: 'issue',
      phase: 'discover',
      startedAt: now,
      updatedAt: now,
      metadata: {},
    };
  }

  data.sessions[sessionId].phase = phase;
  data.sessions[sessionId].updatedAt = now;
  if (Object.keys(metadata).length > 0) {
    data.sessions[sessionId].metadata = {
      ...data.sessions[sessionId].metadata,
      ...metadata,
    };
  }

  writeSessions(data);
}

/**
 * Lê a fase atual de uma sessão.
 * @param {string} sessionId
 * @returns {'discover'|'context'|'create'|'validate'|'start'|'implement'|'gates'|'commit'|'push'|'pr'|'review'|'done'|null}
 */
export function getSessionPhase(sessionId) {
  const data = readSessions();
  const session = data.sessions[sessionId];
  return session ? session.phase : null;
}

/**
 * Lista todas as sessões ativas.
 * @returns {Session[]}
 */
export function listSessions() {
  const data = readSessions();
  return Object.values(data.sessions);
}

/**
 * Enum de fases válidas (ordem importa).
 * Nota: "done" NÃO é fase — é estado final (quando review = approve + sync done).
 */
export const PHASES = [
  'discover',
  'context',
  'create',
  'validate',
  'start',
  'implement',
  'gates',
  'commit',
  'push',
  'pr',
  'review',
];

/**
 * Resolve o sessionId atual (path do working dir normalizado).
 * Função compartilhada para evitar duplicação entre phase.mjs e registry-helper.mjs.
 * @returns {string}
 */
export function getCurrentSessionId() {
  return process.cwd().replace(/\\/g, '/').toLowerCase();
}

/**
 * Mapeia fase para próximo comando sugerido.
 * Função compartilhada para evitar duplicação entre phase.mjs e registry-helper.mjs.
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
  };
  return suggestions[phase] || 'N/A';
}

/**
 * Retorna a próxima fase dado a fase atual.
 * @param {string} currentPhase
 * @returns {string|null} próxima fase ou null se já está na última
 */
export function getNextPhase(currentPhase) {
  const idx = PHASES.indexOf(currentPhase);
  if (idx === -1 || idx >= PHASES.length - 1) return null;
  return PHASES[idx + 1];
}

/**
 * Retorna a fase anterior dado a fase atual.
 * @param {string} currentPhase
 * @returns {string|null} fase anterior ou null se já está na primeira
 */
export function getPrevPhase(currentPhase) {
  const idx = PHASES.indexOf(currentPhase);
  if (idx <= 0) return null;
  return PHASES[idx - 1];
}

/**
 * Valida se uma fase é válida.
 * @param {string} phase
 * @returns {boolean}
 */
export function isValidPhase(phase) {
  return PHASES.includes(phase);
}
