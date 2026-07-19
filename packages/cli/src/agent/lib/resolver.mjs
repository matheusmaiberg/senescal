/**
 * agent/lib/resolver.mjs — AssignmentResolver (TG-03, issue #173).
 *
 * Deriva a lista de "assignments" (quem está trabalhando, com qual persona,
 * em qual worktree) SEMPRE em runtime, cruzando três fontes:
 *
 *   1. `git worktree list` (via listSessions, fonte da verdade de QUAIS
 *      worktrees/sessões existem — ./worktree.mjs, já usado por
 *      `agent check list/status`). Path dinâmico, nunca hardcode (AC-015).
 *   2. `.prismanage/agents-state.json` (via ./state.mjs) — metadados que o
 *      git não sabe responder: qual persona a sessão assumiu, issue ativa,
 *      último heartbeat.
 *   3. Mailboxes (via ./mailbox.mjs) — sinal SUPLEMENTAR de atividade
 *      (timestamp da última mensagem do spoke), útil quando não há
 *      last_heartbeat explícito.
 *
 * NUNCA cacheia (AC-012): esta função não usa nenhuma forma de memoização —
 * cada chamada relê as 3 fontes do zero. Isso é deliberado: assignments
 * mudam a cada `git worktree add/remove` de outra sessão, e um cache aqui
 * ficaria stale exatamente no cenário que esta feature existe para resolver
 * (múltiplos agentes/spokes trabalhando em paralelo).
 *
 * Ports & adapters: este módulo só COMPÕE ./worktree.mjs + ./state.mjs +
 * ./mailbox.mjs — não abre nenhum arquivo/processo diretamente, o que o
 * mantém testável com fakes simples dos três (ver test/agent-resolver.test.mjs).
 */

import path from 'node:path';
import { listSessions } from './worktree.mjs';
import { readState } from './state.mjs';
import { lastActivity } from './mailbox.mjs';
import { resolvePersonasSource } from '#lib/agents-registry';

// Normaliza um path para comparação: git worktree list devolve paths com "/"
// (mesmo no Windows), enquanto path.join() no chamador (ex.: worktreePath())
// produz "\" — path.resolve() equaliza o separador; no Windows compara também
// case-insensitive (mesma convenção já usada em worktree.mjs listSessions).
const CASE_INSENSITIVE_PATHS = process.platform === 'win32';
function normPath(p) {
  if (!p) return null;
  const resolved = path.resolve(p);
  return CASE_INSENSITIVE_PATHS ? resolved.toLowerCase() : resolved;
}

/**
 * @typedef {object} Assignment
 * @property {string} id — id qualificado da sessão (`agent/<n>` | `claude/<n>`)
 * @property {string} name
 * @property {'prismanage'|'claude-code'} source
 * @property {string|null} path — worktree path (git worktree list)
 * @property {string|null} branch
 * @property {boolean} orphan
 * @property {string|null} session_id — do agents-state.json, se a sessão se registrou
 * @property {string|null} role — chave de persona assumida (agents-state.json)
 * @property {object|null} persona — objeto completo da persona (agents.json/config), se `role` existir no registro
 * @property {string|null} active_issue
 * @property {string|null} last_heartbeat
 * @property {string|null} mailbox_last_activity — última mensagem no mailbox do `role`
 */

/**
 * Resolve os assignments atuais. Nunca cacheia — recomputa das 3 fontes a
 * cada chamada (AC-012).
 *
 * @param {object} ctx
 * @returns {Assignment[]}
 */
export function resolveAssignments(ctx) {
  const sessions = listSessions(ctx); // ground truth: git worktree list
  const stateAgents = readState(ctx).agents ?? [];
  const { personas } = resolvePersonasSource(ctx.config);

  // Metadados efêmeros são casados por worktree_path (git worktree list é a
  // ground truth de "quais paths existem agora"; state.json é só metadado
  // complementar, nunca o inverso). Casamento por path NORMALIZADO (ver
  // normPath acima) — comparação crua quebraria no Windows (separador +
  // capitalização de drive letter divergentes entre as duas fontes).
  const metaByPath = new Map(
    stateAgents.filter((a) => a.worktree_path).map((a) => [normPath(a.worktree_path), a]),
  );

  return sessions.map((s) => {
    const meta = (s.path && metaByPath.get(normPath(s.path))) ?? null;
    const role = meta?.persona ?? null;
    return {
      id: s.id,
      name: s.name,
      source: s.source,
      path: s.path,
      branch: s.branch,
      orphan: !!s.orphan,
      session_id: meta?.session_id ?? null,
      role,
      persona: role ? (personas[role] ?? null) : null,
      active_issue: meta?.active_issue ?? null,
      last_heartbeat: meta?.last_heartbeat ?? null,
      mailbox_last_activity: role ? lastActivity(ctx, role) : null,
    };
  });
}

/**
 * Sinal de atividade mais recente de um assignment: o mais recente entre
 * `last_heartbeat` (explícito) e `mailbox_last_activity` (derivado). `null`
 * se nenhum dos dois existir.
 * @param {Assignment} assignment
 * @returns {string|null}
 */
export function lastSignal(assignment) {
  const candidates = [assignment.last_heartbeat, assignment.mailbox_last_activity].filter(Boolean);
  if (!candidates.length) return null;
  return candidates.sort().at(-1);
}

/**
 * Agrupa assignments por `role` (persona) e devolve só os grupos com 2+
 * sessões DIFERENTES assumindo o mesmo papel — colisão de nome (AC-016).
 * Assignments sem `role` (nenhuma persona assumida) são ignorados: colisão só
 * faz sentido quando duas sessões afirmam ser a MESMA persona.
 *
 * @param {Assignment[]} assignments
 * @returns {Array<{ role: string, sessions: Assignment[], active: Assignment }>}
 */
export function detectPersonaCollisions(assignments) {
  const byRole = new Map();
  for (const a of assignments) {
    if (!a.role) continue;
    if (!byRole.has(a.role)) byRole.set(a.role, []);
    byRole.get(a.role).push(a);
  }

  const collisions = [];
  for (const [role, group] of byRole) {
    if (group.length < 2) continue;
    // "Ativa" (AC-017): a de sinal de atividade mais recente; empate/sem
    // sinal nenhum → primeira da lista (determinístico, sem depender de Date.now()).
    const withSignal = group.map((a) => ({ a, signal: lastSignal(a) }));
    const withKnownSignal = withSignal.filter((x) => x.signal);
    const active = (withKnownSignal.length
      ? withKnownSignal.sort((x, y) => (x.signal < y.signal ? 1 : -1))[0]
      : withSignal[0]
    ).a;
    collisions.push({ role, sessions: group, active });
  }
  return collisions.sort((x, y) => x.role.localeCompare(y.role));
}
