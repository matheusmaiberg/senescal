/**
 * lib/roster.mjs — Identidade VISUAL de núcleo por papel (fonte única).
 *
 * Dono de: color (chip do subagente), claudeAgent (basename do .md de spawn)
 * e kind (llm = subagente Claude Code; gate = nó determinístico sh()).
 * NÃO é dono de: modelo (github/lib/actors.mjs) nem nome/voz/credenciais
 * (agents.personas do config do projeto — ver lib/personas.mjs, cujo
 * invariante "núcleo sem nomes reais" este arquivo preserva).
 *
 * TG-03 (docs/especificacoes/personas-registry): `ROSTER` é uma PROJEÇÃO do
 * registro unificado `lib/roles.mjs` (`resolveRoles()`/`projectComplete()`),
 * não mais um frozen object independente. `humano` não tem `color` no
 * RoleSpec — por isso `buildRoster()` mantém só papéis com projeção COMPLETA
 * (os 3 campos presentes, via `projectComplete`), reproduzindo exatamente as
 * 6 chaves do frozen object pré-refactor.
 *
 * Camada 0: sem dependências internas além de `./roles.mjs` (também camada 0
 * — `resolveRoles()` sem `cfg` não lê config; importável sem config carregado).
 */

import { resolveRoles, projectComplete } from './roles.mjs';

/**
 * @typedef {object} RosterEntry
 * @property {string} color - cor do chip no frontmatter do agent .md
 * @property {string|null} claudeAgent - basename do .md em templates/claude/agents (null = sem subagente)
 * @property {'llm'|'gate'} kind - llm: subagente Claude Code; gate: nó determinístico
 */

const ROSTER_FIELDS = ['color', 'claudeAgent', 'kind'];

/**
 * Projeta `resolveRoles()` para os campos de identidade visual, mantendo só
 * os papéis cuja projeção tem os 3 campos presentes (`humano` não tem
 * `color` → fica de fora, igual ao frozen object pré-refactor). O predicado
 * de "projeção completa" vive em `roles.mjs` (`projectComplete`) — fonte
 * única, não reimplementado aqui.
 * @returns {Readonly<Record<string, Readonly<RosterEntry>>>}
 */
function buildRoster() {
  const complete = projectComplete(resolveRoles(), ROSTER_FIELDS);
  const out = {};
  for (const [role, picked] of Object.entries(complete)) {
    out[role] = Object.freeze(picked);
  }
  return Object.freeze(out);
}

/** @type {Readonly<Record<string, Readonly<RosterEntry>>>} */
export const ROSTER = buildRoster();

/**
 * @param {string} role
 * @returns {Readonly<RosterEntry>|null}
 */
export function getRosterEntry(role) {
  return Object.prototype.hasOwnProperty.call(ROSTER, role) ? ROSTER[role] : null;
}

/**
 * Papel dono de um agent .md (para o instalador casar template ↔ roster).
 * @param {string} claudeAgent - basename sem extensão (ex.: "pr-reviewer")
 * @returns {string|null}
 */
export function findRoleByClaudeAgent(claudeAgent) {
  if (claudeAgent == null) return null;
  for (const [role, entry] of Object.entries(ROSTER)) {
    if (entry.claudeAgent === claudeAgent) return role;
  }
  return null;
}
